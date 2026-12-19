import { makeFingerprinter } from "./fingerprint.js";
// Admin policy: what Proxa redacts and how it treats AI reads. Stored in Forge KVS (see platform/store.js).

export const KINDS = ["PRIVATE_KEY", "CLOUD_KEY", "API_KEY", "JWT", "PASSWORD", "SECRET", "CUSTOM"];

export const DEFAULT_POLICY = Object.freeze({
  version: 1,
  disabledKinds: [],        // kinds not redacted, e.g. ["SECRET"] to turn off the entropy fallback
  customPatterns: [],       // [{ name, pattern, flags, kind }]
  allowlist: [],            // exact values never redacted (published test keys, sample tokens)
  blockOnPrivateKey: true,  // agents get only metadata when an item contains a private key
  auditAgentReads: true,
  auditRetentionDays: 90,
});

const LIMITS = { patterns: 20, patternLength: 200, allowlist: 100, allowlistLength: 200, nameLength: 40 };
// Nested quantifiers like (a+)+ or (\w*)* are the classic catastrophic-backtracking shape.
const NESTED_QUANTIFIER = /\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)[+*{]/;

/** Validates untrusted admin input. Returns { policy, errors }; policy is always usable. */
export function validatePolicy(input) {
  const errors = [];
  const p = { ...DEFAULT_POLICY, disabledKinds: [], customPatterns: [], allowlist: [] };
  if (!input || typeof input !== "object") return { policy: p, errors };

  if (Array.isArray(input.disabledKinds)) {
    p.disabledKinds = [...new Set(input.disabledKinds.filter((k) => KINDS.includes(k)))];
  }
  if (Array.isArray(input.customPatterns)) {
    input.customPatterns.slice(0, LIMITS.patterns).forEach((cp, i) => {
      const name = String(cp?.name ?? "").trim().slice(0, LIMITS.nameLength) || `custom_${i + 1}`;
      const pattern = String(cp?.pattern ?? "");
      const flags = String(cp?.flags ?? "").replace(/[^ims]/g, "");
      const kind = KINDS.includes(cp?.kind) ? cp.kind : "CUSTOM";
      const err = checkPattern(pattern, flags);
      if (err) errors.push(`Pattern "${name}": ${err}`);
      else p.customPatterns.push({ name, pattern, flags, kind });
    });
    if (input.customPatterns.length > LIMITS.patterns) errors.push(`Only the first ${LIMITS.patterns} custom patterns are kept.`);
  }
  if (Array.isArray(input.allowlist)) {
    p.allowlist = [...new Set(input.allowlist.map((v) => String(v).trim()).filter((v) => v && v.length <= LIMITS.allowlistLength))].slice(0, LIMITS.allowlist);
  }
  if (typeof input.blockOnPrivateKey === "boolean") p.blockOnPrivateKey = input.blockOnPrivateKey;
  if (typeof input.auditAgentReads === "boolean") p.auditAgentReads = input.auditAgentReads;
  const days = Number(input.auditRetentionDays);
  if (Number.isInteger(days) && days >= 1 && days <= 365) p.auditRetentionDays = days;
  else if (input.auditRetentionDays !== undefined) errors.push("Audit retention must be 1 to 365 days.");
  return { policy: p, errors };
}

function checkPattern(pattern, flags) {
  if (!pattern) return "is empty";
  if (pattern.length > LIMITS.patternLength) return `is longer than ${LIMITS.patternLength} characters`;
  if (NESTED_QUANTIFIER.test(pattern)) return "has nested quantifiers like (a+)+, which can make scanning very slow";
  let re;
  try { re = new RegExp(pattern, flags + "g"); } catch (e) { return `is not a valid regular expression (${e.message})`; }
  if (re.test("")) return "matches empty text";
  return null;
}

/** Turns a validated policy into what the detector needs. */
export function compilePolicy(policy = DEFAULT_POLICY, { fingerprintKey } = {}) {
  return {
    fingerprint: makeFingerprinter(fingerprintKey),
    disabled: new Set(policy.disabledKinds ?? []),
    allow: new Set(policy.allowlist ?? []),
    custom: (policy.customPatterns ?? []).map((cp) => ({ ...cp, re: new RegExp(cp.pattern, (cp.flags ?? "") + "gd") })),
    blockOnPrivateKey: policy.blockOnPrivateKey !== false,
  };
}
