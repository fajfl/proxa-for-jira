import test from "node:test";
import assert from "node:assert/strict";
import { detect } from "../src/core/detector.js";
import { FAKE, PG_URI } from "./fixtures/synthetic.js";

const vals = (text) => detect(text).map((s) => text.slice(s.start, s.end));

test("finds .env style credentials", () => {
  const t = `DB_PASSWORD=${FAKE.dbPassword}\nAPI_KEY=${FAKE.apiKey}`;
  assert.deepEqual(vals(t), [FAKE.dbPassword, FAKE.apiKey]);
});

test("finds vendor tokens", () => {
  for (const v of [FAKE.github, FAKE.aws, FAKE.atlassian, FAKE.jwt]) {
    assert.ok(vals(`value ${v} end`).includes(v), v.slice(0, 6));
  }
});

test("connection string: only the password is redacted, host and database stay", () => {
  const t = `DATABASE_URL=${PG_URI}`;
  assert.deepEqual(vals(t), ["FakePw_2026"]);
});

test("labelled API keys are typed API_KEY, passwords PASSWORD", () => {
  assert.deepEqual(detect(`API_KEY=${FAKE.apiKey}`).map((s) => s.kind), ["API_KEY"]);
  assert.deepEqual(detect(`DB_PASSWORD=${FAKE.dbPassword}`).map((s) => s.kind), ["PASSWORD"]);
});

test("Chinese labelled password", () => {
  assert.ok(vals(`帳號 admin，密碼：${FAKE.zhPassword}`).includes(FAKE.zhPassword));
});

test("does not flag placeholders, UUIDs, commit hashes, URLs or policy text", () => {
  assert.deepEqual(detect("password: changeme"), []);
  assert.deepEqual(detect("Build 3f2a9c1e-7b4d-4e8f-9a0b-1c2d3e4f5a6b token login"), []);
  assert.deepEqual(detect("commit 9f8e7d6c5b4a39281706f5e4d3c2b1a098765432 fixed the build"), []);
  assert.deepEqual(detect("see https://example.com/pricing?ref=footer"), []);
  assert.deepEqual(detect("Password policy: passwords must be rotated every 90 days. Example: password: abc1"), []);
  assert.deepEqual(detect("密碼是什麼？"), []);
});
