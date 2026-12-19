import test from "node:test";
import assert from "node:assert/strict";
import { validatePolicy, compilePolicy, DEFAULT_POLICY } from "../src/core/policy.js";
import { redactText } from "../src/core/redact.js";
import * as tools from "../src/tools.js";
import { FAKE, DEV_128, OPS_9 } from "./fixtures/synthetic.js";
import { makeDeps } from "./helpers.js";

test("defaults are valid", () => {
  const { policy, errors } = validatePolicy(DEFAULT_POLICY);
  assert.deepEqual(errors, []);
  assert.equal(policy.blockOnPrivateKey, true);
});

test("custom pattern redacts an internal ticket-system token", () => {
  const { policy, errors } = validatePolicy({ customPatterns: [{ name: "acme_token", pattern: "ACME-[A-Z0-9]{12}" }] });
  assert.deepEqual(errors, []);
  const r = redactText("use ACME-AB12CD34EF56 for the sandbox", compilePolicy(policy));
  assert.equal(r.text, "use [REDACTED:CUSTOM#1] for the sandbox");
  assert.equal(r.findings[0].rule, "custom:acme_token");
});

test("custom pattern with a capture group redacts only the group", () => {
  const { policy } = validatePolicy({ customPatterns: [{ name: "pin", pattern: "PIN:\\s*(\\d{4,8})" }] });
  assert.equal(redactText("door PIN: 482910 today", compilePolicy(policy)).text, "door PIN: [REDACTED:CUSTOM#1] today");
});

test("unsafe or broken patterns are rejected with a reason", () => {
  const { policy, errors } = validatePolicy({ customPatterns: [
    { name: "redos", pattern: "(a+)+$" },
    { name: "broken", pattern: "([a-z" },
    { name: "empty", pattern: "x*" },
    { name: "ok", pattern: "OK-\\d+" },
  ] });
  assert.equal(errors.length, 3);
  assert.deepEqual(policy.customPatterns.map((p) => p.name), ["ok"]);
});

test("allowlist keeps a published sample key visible", () => {
  const { policy } = validatePolicy({ allowlist: [FAKE.github] });
  const r = redactText(`sample ${FAKE.github} and real ${FAKE.aws}`, compilePolicy(policy));
  assert.ok(r.text.includes(FAKE.github));
  assert.ok(!r.text.includes(FAKE.aws));
});

test("disabled kind is not redacted", () => {
  const { policy } = validatePolicy({ disabledKinds: ["CLOUD_KEY", "NOT_A_KIND"] });
  assert.deepEqual(policy.disabledKinds, ["CLOUD_KEY"]);
  assert.ok(redactText(`aws ${FAKE.aws}`, compilePolicy(policy)).text.includes(FAKE.aws));
});

test("retention outside 1-365 days is rejected", () => {
  assert.equal(validatePolicy({ auditRetentionDays: 0 }).errors.length, 1);
  assert.equal(validatePolicy({ auditRetentionDays: 400 }).errors.length, 1);
  assert.equal(validatePolicy({ auditRetentionDays: 30 }).policy.auditRetentionDays, 30);
});

test("blockOnPrivateKey off: agent sees the item with the key redacted", async () => {
  const out = await tools.getSafeIssue(makeDeps({ issues: [OPS_9], policy: { blockOnPrivateKey: false } }), { issueKey: "OPS-9" });
  assert.match(out, /Key used by the old build agents/);
  assert.match(out, /\[REDACTED:PRIVATE_KEY#1\]/);
});

test("stored policy is applied to agent reads", async () => {
  const deps = makeDeps({ issues: [DEV_128] });
  const saved = await deps.store.setPolicy({ allowlist: [FAKE.apiKey] }, "admin-1");
  assert.equal(saved.ok, true);
  const out = await tools.getSafeIssue(deps, { issueKey: "DEV-128" });
  assert.ok(out.includes(`API_KEY=${FAKE.apiKey}`));
});

test("invalid policy is not saved", async () => {
  const deps = makeDeps();
  const r = await deps.store.setPolicy({ customPatterns: [{ name: "bad", pattern: "(" }] });
  assert.equal(r.ok, false);
  assert.equal(deps.kv.map.has("policy"), false);
});
