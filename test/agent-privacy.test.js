// Every tool that hands Jira or Confluence text to an AI agent hides customer details, not only credentials.
import test from "node:test";
import assert from "node:assert/strict";
import * as tools from "../src/tools.js";
import { makeDeps } from "./helpers.js";

const doc = (...content) => ({ type: "doc", version: 1, content: [{ type: "paragraph", content }] });
const t = (text) => ({ type: "text", text });
const issue = {
  issue: { key: "SUP-1", fields: {
    summary: "Refund for Emma Johnson", reporter: { displayName: "Emma Johnson" }, assignee: { displayName: "Sam Agent" },
    description: doc(t("Call (415) 555-0132 or emma@example.com. Card 4111 1111 1111 1111. password: hunter2fake")),
  } },
  comments: [{ author: { displayName: "Sam Agent" }, body: doc({ type: "mention", attrs: { text: "@Priya Nair" } }, t(" please check. Priya knows Emma.")) }],
};
const REAL = ["Emma", "Johnson", "Sam", "Priya", "Nair", "555-0132", "emma@example.com", "4111", "hunter2fake"];
const clean = (out) => { for (const v of REAL) assert.ok(!out.includes(v), `agent saw ${v} in:\n${out}`); };

test("reading one issue gives an agent placeholders only", async () => {
  const deps = makeDeps({ issues: [issue] });
  const out = await tools.getSafeIssue(deps, { issueKey: "SUP-1" });
  clean(out);
  assert.match(out, /\[PHONE1\]/);
  assert.match(out, /\[REDACTED:PASSWORD#1\]/);
  assert.match(out, /customer detail\(s\) replaced/);
  clean(JSON.stringify([...deps.kv.map]));
});

test("search results hide names too", async () => {
  const out = await tools.searchSafeIssues(makeDeps({ issues: [issue] }), { jql: "project = SUP" });
  assert.match(out, /SUP-1/);
  clean(out);
});

test("the text checker hides customer details", async () => {
  clean(await tools.redactTextTool(makeDeps({}), { text: "My name is Emma Johnson, call (415) 555-0132." }));
});

test("a name given only in the ticket body is hidden in the search result's title", async () => {
  const i = { issue: { key: "SUP-2", fields: { summary: "Noah Lee cannot log in", reporter: { displayName: "Inbox" }, description: doc(t("My name is Noah Lee. Please help.")) } }, comments: [] };
  assert.doesNotMatch(await tools.searchSafeIssues(makeDeps({ issues: [i] }), { jql: "x" }), /Noah|Lee/);
});
