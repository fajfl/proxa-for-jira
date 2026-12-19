import test from "node:test";
import assert from "node:assert/strict";
import { maskAdf } from "../src/core/adf-mask.js";
import { RedactionSession } from "../src/core/redact.js";
import { compilePolicy } from "../src/core/policy.js";
import { maskIssue } from "../src/sources/jira.js";
import { fakeJira } from "./fake-jira.js";
import { DEV_128 } from "./fixtures/synthetic.js";

test("a secret inside a link target or smart link is removed too", () => {
  const value = "FAKEtoken1234567890", url = `https://api.test/x?token=${value}`;
  const doc = { type: "doc", version: 1, content: [
    { type: "paragraph", content: [
      { type: "text", text: "log", marks: [{ type: "strong" }, { type: "link", attrs: { href: url } }] },
      { type: "text", text: "docs", marks: [{ type: "link", attrs: { href: "https://ok.test/" } }] },
      { type: "inlineCard", attrs: { url } }] },
    { type: "blockCard", attrs: { url } }] };
  const r = maskAdf(doc, new RedactionSession(), "description");
  assert.equal(r.changed, 3);
  assert.ok(!JSON.stringify(r.doc).includes(value));
  const [log, docs] = r.doc.content[0].content;
  assert.deepEqual(log.marks, [{ type: "strong" }]);
  assert.equal(docs.marks.length, 1);
});

test("a new secret does not reuse the placeholder of an earlier one", () => {
  const s = new RedactionSession(compilePolicy());
  s.reserve(["password: [REDACTED:PASSWORD#2]"]);
  assert.match(s.redact("password: another_fake_9", "comment"), /\[REDACTED:PASSWORD#3\]/);
});

test("masking a restricted comment keeps it restricted", async () => {
  const jira = fakeJira([DEV_128]);
  const visibility = { type: "role", value: "Administrators" };
  jira.byKey["DEV-128"].comments[0].visibility = visibility;
  await maskIssue(jira, "DEV-128", compilePolicy());
  const puts = jira.calls.filter((c) => c[0] === "PUT" && c[1].includes("/comment/"));
  assert.ok(puts.some((c) => c[2].visibility?.value === visibility.value));
});
