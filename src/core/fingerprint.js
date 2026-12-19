// Fingerprints let Proxa recognise the same credential across issues and pages without keeping its value.
// HMAC-SHA256 with a per-installation key that never leaves Forge storage: a bare SHA of a short password
// could be brute-forced offline, an HMAC cannot without the key.
import { createHmac } from "node:crypto";

export const FP_LENGTH = 12; // 48 bits: no realistic collisions within one site's credentials

export function makeFingerprinter(key) {
  if (!key) return null;
  return (value) => createHmac("sha256", key).update(value, "utf8").digest("hex").slice(0, FP_LENGTH);
}

/**
 * Human-checkable hint that is not itself a secret. Only for AWS access key IDs (AKIA/ASIA...), which AWS shows in the
 * console and which grant nothing without the secret access key. Every other kind gets no hint.
 */
export function publicHint(value, kind) {
  if (kind === "CLOUD_KEY" && /^(AKIA|ASIA)[A-Z0-9]{16}$/.test(value)) return `${value.slice(0, 4)}…${value.slice(-4)}`;
  return null;
}
