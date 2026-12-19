import test from "node:test";
import assert from "node:assert/strict";
import * as tools from "../src/tools.js";
import { normalizePageId, scanPages } from "../src/sources/confluence.js";
import { compilePolicy } from "../src/core/policy.js";
import { fakeConfluence } from "./fake-confluence.js";
import { RUNBOOK_PAGE, RUNBOOK_COMMENTS, CLEAN_PAGE } from "./fixtures/synthetic.js";
import { leaks, makeDeps } from "./helpers.js";

const deps = () => makeDeps({ pages: [RUNBOOK_PAGE, CLEAN_PAGE], comments: { 65601: RUNBOOK_COMMENTS } });

test("page id from id or URL", () => {
  assert.equal(normalizePageId("65601"), "65601");
  assert.equal(normalizePageId("https://acme.atlassian.net/wiki/spaces/OPS/pages/65601/Staging+runbook"), "65601");
  assert.equal(normalizePageId("https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=65601"), "65601");
  assert.throws(() => normalizePageId("../../admin"), /not a Confluence page id/);
});

test("agent view of a runbook page keeps instructions, withholds credentials", async () => {
  const out = await tools.getSafePage(deps(), { pageId: "65601" });
  assert.deepEqual(leaks(out), []);
  assert.match(out, /Use the shared staging account/);
  assert.match(out, /db\.staging\.internal:5432\/orders/);
  assert.match(out, /Footer comments \(1\)/);
  assert.match(out, /Proxa: 3 secret value\(s\) withheld/);
});

test("clean page passes through", async () => {
  assert.match(await tools.getSafePage(deps(), { pageId: "65602" }), /no credentials detected/);
});

test("CQL search redacts excerpts", async () => {
  const d = deps();
  const out = await tools.searchSafePages(d, { cql: "space = OPS" });
  assert.deepEqual(leaks(out), []);
  assert.match(out, /page 65601 "Staging runbook: database access"/);
  assert.match(d.confluence.calls[0][1], /cql=space%20%3D%20OPS/);
});

test("exposure scan pages through Confluence with a cursor", async () => {
  const c = fakeConfluence([RUNBOOK_PAGE, CLEAN_PAGE]);
  const first = await scanPages(c, {}, compilePolicy());
  assert.equal(first.rows[0].secretsWithheld, 2);
  assert.equal(first.isLast, false);
  const second = await scanPages(c, { cursor: first.cursor }, compilePolicy());
  assert.equal(second.rows[0].id, "65602");
  assert.equal(second.isLast, true);
});

test("missing page gives a readable error", async () => {
  assert.match(await tools.getSafePage(deps(), { pageId: "1" }), /could not read the Confluence page: Not found/);
});
