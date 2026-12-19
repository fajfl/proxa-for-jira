import test from "node:test";
import assert from "node:assert/strict";
import { createStore, memoryKv } from "../src/platform/store.js";
import { scanIssues } from "../src/sources/jira.js";
import { compilePolicy } from "../src/core/policy.js";
import { fakeJira } from "./fake-jira.js";
import { DEV_128, SUP_42, CLEAN_7 } from "./fixtures/synthetic.js";
import { leaks } from "./helpers.js";

test("audit log is newest first and pages with a cursor", async () => {
  const s = createStore(memoryKv());
  for (let i = 0; i < 30; i++) await s.appendAudit({ tool: "t", n: i }, 90, 1_700_000_000_000 + i * 1000);
  const p1 = await s.listAudit({ limit: 25 });
  assert.equal(p1.entries.length, 25);
  assert.equal(p1.entries[0].n, 29);
  const p2 = await s.listAudit({ limit: 25, cursor: p1.cursor });
  assert.deepEqual(p2.entries.map((e) => e.n), [4, 3, 2, 1, 0]);
  assert.equal(p2.cursor, null);
});

test("unset policy falls back to defaults", async () => {
  const p = await createStore(memoryKv()).getPolicy();
  assert.equal(p.auditRetentionDays, 90);
});

test("exposure scan returns counts and redacted summaries only", async () => {
  const r = await scanIssues(fakeJira([DEV_128, SUP_42, CLEAN_7]), {}, compilePolicy());
  assert.deepEqual(r.rows.map((x) => [x.key, x.secretsWithheld]), [["DEV-128", 5], ["SUP-42", 3], ["WEB-7", 0]]);
  assert.deepEqual(r.rows[0].fields, ["description", "comment 1", "comment 2"]);
  assert.deepEqual(leaks(JSON.stringify(r)), []);
  assert.equal(r.isLast, true);
});

test("weekly privacy job erases closed accounts and keeps the rest", async () => {
  const kv = memoryKv();
  const s = createStore(kv);
  await s.setPolicy({}, "gone");
  await s.appendAudit({ tool: "t", actor: "gone" });
  await s.appendAudit({ tool: "t", actor: "stays" });
  await s.saveChat("r1", { actor: "gone" });
  await s.recordSightings([{ fp: "f1", kind: "k", ref: "A-1", field: "description", by: "gone" }, { fp: "f1", kind: "k", ref: "A-2", field: "description", by: "stays" }]);
  let asked;
  const r = await s.forgetClosedAccounts(async (accounts) => { asked = accounts; return [{ accountId: "gone", status: "closed" }, { accountId: "stays", status: "updated" }]; });
  assert.deepEqual(asked.map((a) => a.accountId).sort(), ["gone", "stays"]);
  assert.ok(asked.every((a) => !Number.isNaN(Date.parse(a.updatedAt))));
  assert.deepEqual(r, { reported: 2, erased: 1 });
  assert.equal(JSON.stringify([...kv.map.values()]).includes("gone"), false);
  assert.equal((await s.listAudit()).entries.length, 1);
  assert.deepEqual((await kv.get("fp:f1")).locations.map((l) => l.by), [null, "stays"]);
});
