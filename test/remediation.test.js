import test from "node:test";
import assert from "node:assert/strict";
import * as tools from "../src/tools.js";
import { maskIssue, createRotationTask } from "../src/sources/jira.js";
import { maskAdf } from "../src/core/adf-mask.js";
import { RedactionSession } from "../src/core/redact.js";
import { compilePolicy } from "../src/core/policy.js";
import { adfToText } from "../src/core/adf.js";
import { fakeJira } from "./fake-jira.js";
import { FAKE, DEV_128, CLEAN_7 } from "./fixtures/synthetic.js";
import { leaks, makeDeps } from "./helpers.js";

const C = compilePolicy();

test("mask replaces secrets in description and comments, keeps everything else", async () => {
  const jira = fakeJira([DEV_128]);
  const r = await maskIssue(jira, "DEV-128", C);
  assert.deepEqual(r.failed, []);
  assert.deepEqual(r.maskedFields, ["description", "comment 1", "comment 2"]);
  const item = jira.byKey["DEV-128"];
  const all = adfToText(item.issue.fields.description) + item.comments.map((c) => adfToText(c.body)).join("\n");
  assert.deepEqual(leaks(all), []);
  assert.match(all, /DB_HOST=db\.staging\.internal/);
  assert.equal(item.issue.fields.description.content[2].type, "codeBlock"); // structure kept
});

test("mask uses the same placeholder for the same value everywhere", async () => {
  const jira = fakeJira([DEV_128]);
  await maskIssue(jira, "DEV-128", C);
  const item = jira.byKey["DEV-128"];
  const ph = adfToText(item.issue.fields.description).match(/DB_PASSWORD=(\[REDACTED:PASSWORD#\d\])/)[1];
  assert.ok(adfToText(item.comments[1].body).includes(ph));
});

test("mask on a clean issue changes nothing", async () => {
  const jira = fakeJira([CLEAN_7]);
  const r = await maskIssue(jira, "WEB-7", C);
  assert.deepEqual(r.maskedFields, []);
  assert.equal(jira.calls.filter((c) => c[0] === "PUT").length, 0);
});

test("mask reports fields Jira refused instead of failing silently", async () => {
  const r = await maskIssue(fakeJira([DEV_128], { failPut: true }), "DEV-128", C);
  assert.equal(r.maskedFields.length, 0);
  assert.equal(r.failed.length, 3);
  assert.match(tools.describeMask(r), /Could not update/);
});

test("a secret split across formatting is reported as remaining", () => {
  const doc = { type: "doc", version: 1, content: [{ type: "paragraph", content: [
    { type: "text", text: `token ${FAKE.github.slice(0, 10)}` }, { type: "text", text: FAKE.github.slice(10), marks: [{ type: "strong" }] },
  ] }] };
  const r = maskAdf(doc, new RedactionSession(C), "description");
  assert.equal(r.remaining, 1);
});

test("rotation task lists placeholders and locations, never values, and links back", async () => {
  const jira = fakeJira([DEV_128]);
  const r = await createRotationTask(jira, "DEV-128", C);
  assert.equal(r.created, true);
  assert.equal(r.credentials, 5);
  const created = jira.byKey[r.key].issue.fields;
  assert.deepEqual(created.issuetype, { id: "10002" });
  assert.deepEqual(created.labels, ["proxa-rotation"]);
  assert.deepEqual(leaks(JSON.stringify(created)), []);
  assert.match(adfToText(created.description), /\[REDACTED:CLOUD_KEY#1\] \(CLOUD_KEY, aws_access_key\) in comment 1/);
  assert.ok(jira.calls.some((c) => c[1] === "/rest/api/3/issueLink"));
});

test("rotation task is not created for a clean issue", async () => {
  const r = await createRotationTask(fakeJira([CLEAN_7]), "WEB-7", C);
  assert.equal(r.created, false);
});

test("agent write actions are logged as writes", async () => {
  const deps = makeDeps({ issues: [DEV_128] });
  assert.match(await tools.createRotationTaskTool(deps, { issueKey: "DEV-128" }), /^Created DEV-\d+: Rotate 5/);
  assert.match(await tools.maskIssueSecrets(deps, { issueKey: "DEV-128" }), /Masked 5 credential\(s\) in DEV-128.*must still be rotated/);
  const { entries } = await deps.store.listAudit();
  assert.deepEqual(entries.map((e) => [e.tool, e.write]), [["mask-issue-secrets", true], ["create-rotation-task", true]]);
});

test("masked issue scans clean afterwards (placeholders are never flagged)", async () => {
  const jira = fakeJira([DEV_128]);
  await maskIssue(jira, "DEV-128", C);
  const again = await maskIssue(jira, "DEV-128", C);
  assert.equal(again.summary.secretsWithheld, 0);
  assert.deepEqual(again.maskedFields, []);
});
