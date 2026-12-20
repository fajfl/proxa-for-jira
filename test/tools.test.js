import test from "node:test";
import assert from "node:assert/strict";
import * as tools from "../src/tools.js";
import { buildSafeIssue } from "../src/sources/jira.js";
import { adfToText } from "../src/core/adf.js";
import { compilePolicy } from "../src/core/policy.js";
import { FAKE, DEV_128, SUP_42, CLEAN_7, OPS_9 } from "./fixtures/synthetic.js";
import { leaks, makeDeps } from "./helpers.js";

const C = compilePolicy();

test("agent view of DEV-128 keeps the bug details and leaks no secret", async () => {
  const out = await tools.getSafeIssue(makeDeps({ issues: [DEV_128] }), { issueKey: "dev-128" });
  assert.deepEqual(leaks(out), []);
  assert.match(out, /FATAL: password authentication failed/);
  assert.match(out, /DB_HOST=db\.staging\.internal/);
  assert.match(out, /3f2a9c1e-7b4d-4e8f-9a0b-1c2d3e4f5a6b/); // build id kept
  assert.match(out, /9f8e7d6c5b4a39281706f5e4d3c2b1a098765432/); // commit SHA kept
  assert.match(out, /postgres:\/\/app:\[REDACTED:PASSWORD#\d\]@db\.staging\.internal:5432\/orders/);
  assert.match(out, /Proxa: \d+ secret value\(s\) withheld/);
});

test("issue URL works as a key", async () => {
  const out = await tools.getSafeIssue(makeDeps({ issues: [DEV_128] }), { issueKey: "https://acme.atlassian.net/browse/DEV-128?focused=1" });
  assert.match(out, /^DEV-128: /);
});

test("same value gets the same placeholder across description and comments", async () => {
  const { safe } = await buildSafeIssue({ issue: DEV_128.issue, comments: DEV_128.comments }, C);
  const ph = safe.description.match(/DB_PASSWORD=(\[REDACTED:PASSWORD#\d+\])/)[1];
  assert.ok(safe.comments[1].body.includes(ph));
});

test("summary counts distinct values, findings count occurrences", async () => {
  const { summary, findings } = await buildSafeIssue({ issue: DEV_128.issue, comments: DEV_128.comments }, C);
  assert.equal(summary.secretsWithheld, 5); // db pw, api key, pg uri password, github, aws
  assert.equal(findings.length, 6); // db pw appears twice
  assert.deepEqual(summary.byKind, { PASSWORD: 2, API_KEY: 2, CLOUD_KEY: 1 });
});

test("panel findings carry only a masked hint", async () => {
  const { findings } = await buildSafeIssue({ issue: DEV_128.issue, comments: DEV_128.comments }, C);
  for (const f of findings) assert.match(f.preview, /^.{1,4}… \(\d+ chars\)$/);
});

test("SUP-42 mixed Chinese/English support ticket", async () => {
  const out = await tools.getSafeIssue(makeDeps({ issues: [SUP_42] }), { issueKey: "SUP-42" });
  assert.deepEqual(leaks(out), []);
  assert.match(out, /客戶說後台登入失敗/);
  assert.match(out, /Assignee: Unassigned/);
});

test("clean issue passes through unchanged", async () => {
  const out = await tools.getSafeIssue(makeDeps({ issues: [CLEAN_7] }), { issueKey: "WEB-7" });
  assert.match(out, /no credentials detected/);
  assert.ok(out.includes(adfToText(CLEAN_7.issue.fields.description)));
});

test("private key: content withheld from agents by default", async () => {
  const out = await tools.getSafeIssue(makeDeps({ issues: [OPS_9] }), { issueKey: "OPS-9" });
  assert.deepEqual(leaks(out), []);
  assert.match(out, /contains a private key/);
  assert.doesNotMatch(out, /Key used by the old build agents/);
});

test("bad key and missing issue return a readable error, never throw", async () => {
  assert.match(await tools.getSafeIssue(makeDeps(), { issueKey: "not a key" }), /not a Jira issue key/);
  assert.match(await tools.getSafeIssue(makeDeps(), { issueKey: "DEV-1" }), /not found/i);
});

test("search marks issues with secrets (comments included) and leaks nothing", async () => {
  const deps = makeDeps({ issues: [DEV_128, SUP_42, CLEAN_7] });
  const out = await tools.searchSafeIssues(deps, { jql: "order by updated DESC", maxResults: 99 });
  assert.deepEqual(leaks(out), []);
  assert.match(out, /DEV-128 .*withheld 5 secret/);
  assert.match(out, /WEB-7 \[To Do\] Button alignment off on pricing page\n/);
  assert.equal(deps.jira.calls[0][2].maxResults, 25);
});

test("redact-text tool cleans a draft comment", async () => {
  const out = await tools.redactTextTool(makeDeps(), { text: `Retry with token ${FAKE.github} please` });
  assert.deepEqual(leaks(out), []);
  assert.match(out, /\[REDACTED:API_KEY#1\]/);
});

test("every agent read is logged with counts and no values", async () => {
  const deps = makeDeps({ issues: [DEV_128] });
  await tools.getSafeIssue(deps, { issueKey: "DEV-128" });
  await tools.searchSafeIssues(deps, { jql: "project = DEV" });
  const { entries } = await deps.store.listAudit();
  assert.equal(entries.length, 2);
  assert.equal(entries[1].tool, "get-safe-issue"); // newest first
  assert.equal(entries[1].target, "DEV-128");
  assert.equal(entries[1].secretsWithheld, 5);
  assert.equal(entries[1].actor, "557058:test-user");
  assert.deepEqual(leaks(JSON.stringify(entries)), []);
});

test("audit can be turned off, and unavailable mask storage blocks Jira reads", async () => {
  const off = makeDeps({ issues: [DEV_128], policy: { auditAgentReads: false } });
  await tools.getSafeIssue(off, { issueKey: "DEV-128" });
  assert.equal((await off.store.listAudit()).entries.length, 0);

  const broken = makeDeps({ issues: [DEV_128] });
  broken.store = { getPolicy: async () => { throw new Error("kvs down"); }, appendAudit: async () => { throw new Error("kvs down"); } };
  assert.match(await tools.getSafeIssue(broken, { issueKey: "DEV-128" }), /Cannot verify shared masks/);
});
