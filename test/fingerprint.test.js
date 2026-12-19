import test from "node:test";
import assert from "node:assert/strict";
import * as tools from "../src/tools.js";
import { makeFingerprinter, publicHint } from "../src/core/fingerprint.js";
import { compilePolicy } from "../src/core/policy.js";
import { buildSafeIssue } from "../src/sources/jira.js";
import { FAKE, DEV_128, RUNBOOK_PAGE, RUNBOOK_COMMENTS } from "./fixtures/synthetic.js";
import { leaks, makeDeps } from "./helpers.js";

const doc = (text) => ({ type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const OPS_12 = {
  issue: { key: "OPS-12", fields: { summary: "Nightly backup job uses wrong token", status: { name: "To Do" }, issuetype: { name: "Task" },
    reporter: { displayName: "Sam Wu" }, description: doc(`The backup script still has GITHUB_TOKEN=${FAKE.github} hard-coded.`) } },
  comments: [],
};

test("fingerprints are stable for one key and differ across keys", () => {
  const a = makeFingerprinter("site-key-a"), b = makeFingerprinter("site-key-b");
  assert.equal(a(FAKE.aws), a(FAKE.aws));
  assert.match(a(FAKE.aws), /^[0-9a-f]{12}$/);
  assert.notEqual(a(FAKE.aws), b(FAKE.aws));
  assert.notEqual(a(FAKE.aws), a(FAKE.github));
  assert.equal(makeFingerprinter(""), null);
});

test("only a non-secret AWS key id prefix is shown as a hint", () => {
  assert.equal(publicHint(FAKE.aws, "CLOUD_KEY"), "AKIA…0000");
  assert.equal(publicHint(FAKE.github, "API_KEY"), null);
  assert.equal(publicHint(FAKE.dbPassword, "PASSWORD"), null);
});

test("no fingerprint is produced without a site key", async () => {
  const { summary } = await buildSafeIssue({ issue: DEV_128.issue, comments: DEV_128.comments }, compilePolicy());
  assert.ok(summary.credentials.every((c) => !c.fp));
});

test("the same database password in a Jira issue and a Confluence page is recognised", async () => {
  const deps = makeDeps({ issues: [DEV_128], pages: [RUNBOOK_PAGE], comments: { [RUNBOOK_PAGE.id]: RUNBOOK_COMMENTS } });
  const first = await tools.getSafeIssue(deps, { issueKey: "DEV-128" });
  assert.match(first, /fingerprint fp:[0-9a-f]{12}/);
  assert.match(first, /key id AKIA…0000/);
  const page = await tools.getSafePage(deps, { pageId: RUNBOOK_PAGE.id });
  assert.match(page, /also found in 1 other place\(s\) on this site/);
  const again = await tools.getSafeIssue(deps, { issueKey: "DEV-128" });
  assert.match(again, /also found in 1 other place\(s\) on this site/);
  for (const out of [first, page, again]) assert.deepEqual(leaks(out), []);

  const repeated = await deps.store.listRepeated();
  assert.ok(repeated.length >= 1);
  const refs = repeated.flatMap((r) => r.locations.map((l) => l.ref));
  assert.ok(refs.includes("DEV-128") && refs.includes(`page ${RUNBOOK_PAGE.id}`));
  assert.ok(repeated[0].firstSeen && repeated[0].locations[0].by);
});

test("the sightings index stores fingerprints, never values", async () => {
  const deps = makeDeps({ issues: [DEV_128], pages: [RUNBOOK_PAGE], comments: { [RUNBOOK_PAGE.id]: RUNBOOK_COMMENTS } });
  await tools.getSafeIssue(deps, { issueKey: "DEV-128" });
  await tools.getSafePage(deps, { pageId: RUNBOOK_PAGE.id });
  const stored = JSON.stringify([...deps.kv.map.entries()].filter(([k]) => !k.startsWith("secret:")));
  assert.deepEqual(leaks(stored), []);
  assert.ok([...deps.kv.map.keys()].some((k) => k.startsWith("fp:")));
});

test("the site key is created once and reused", async () => {
  const deps = makeDeps();
  const k1 = await deps.store.getFingerprintKey();
  const k2 = await deps.store.getFingerprintKey();
  assert.equal(k1, k2);
  assert.match(k1, /^[0-9a-f]{64}$/);
});

test("search lists credentials shared by several results", async () => {
  const deps = makeDeps({ issues: [DEV_128, OPS_12] });
  const out = await tools.searchSafeIssues(deps, { jql: "order by updated DESC" });
  assert.match(out, /Same credential in several of these results/);
  assert.match(out, /DEV-128/);
  assert.match(out, /OPS-12/);
  assert.deepEqual(leaks(out), []);
});
