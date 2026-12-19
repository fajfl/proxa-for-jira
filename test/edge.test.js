import test from "node:test";
import assert from "node:assert/strict";
import { detect } from "../src/core/detector.js";
import { redactText } from "../src/core/redact.js";
import { adfToText } from "../src/core/adf.js";
import { validatePolicy, compilePolicy } from "../src/core/policy.js";
import { buildSafeIssue } from "../src/sources/jira.js";
import { FAKE } from "./fixtures/synthetic.js";

test("empty and missing content", async () => {
  assert.deepEqual(detect(""), []);
  assert.equal(adfToText(null), "");
  const v = await buildSafeIssue({ issue: { key: "X-1", fields: {} }, comments: [] }, compilePolicy());
  assert.equal(v.summary.secretsWithheld, 0);
  assert.equal(v.safe.assignee, "Unassigned");
});

test("a 300 KB log with secrets scans quickly", () => {
  const line = `2026-12-11 INFO request ok id=3f2a9c1e-7b4d-4e8f-9a0b-1c2d3e4f5a6b path=/api/v1/orders\n`;
  const text = line.repeat(3500) + `export API_KEY=${FAKE.apiKey}\n` + line.repeat(100);
  const t0 = performance.now();
  const r = redactText(text, compilePolicy());
  assert.ok(performance.now() - t0 < 2000, "should finish well under 2 s");
  assert.equal(r.summary.secretsWithheld, 1);
});

test("custom patterns stay fast on hostile input", () => {
  const { policy } = validatePolicy({ customPatterns: [{ name: "id", pattern: "[a-z]+-[0-9]{6}" }] });
  const t0 = performance.now();
  redactText("a".repeat(100000) + "!", compilePolicy(policy));
  assert.ok(performance.now() - t0 < 1000);
});

test("placeholder-looking text written by a person is not counted as a secret", () => {
  assert.deepEqual(detect("password=[REDACTED:PASSWORD#1]"), []);
});

test("full-width colon and Chinese labels", () => {
  const r = redactText(`資料庫密碼：${FAKE.zhPassword}`, compilePolicy());
  assert.ok(!r.text.includes(FAKE.zhPassword));
});

test("case-insensitive custom pattern flag", () => {
  const { policy } = validatePolicy({ customPatterns: [{ name: "acme", pattern: "acme-[a-z0-9]{8}", flags: "i" }] });
  assert.match(redactText("token ACME-AB12CD34", compilePolicy(policy)).text, /\[REDACTED:CUSTOM#1\]/);
});
