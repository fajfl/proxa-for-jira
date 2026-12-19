import { detect } from "./detector.js";
import { publicHint } from "./fingerprint.js";

/**
 * A redaction session gives every distinct secret value one stable placeholder
 * ([REDACTED:API_KEY#1]) across all fields of one issue, so an agent can still say
 * "the same key appears in the description and comment 2" without seeing it.
 */
export class RedactionSession {
  /** @param compiled optional result of compilePolicy() */
  constructor(compiled) {
    this.compiled = compiled;
    this.byValue = new Map(); // value -> placeholder
    this.counters = {};
    this.findings = []; // {field, kind, rule, placeholder, preview, fp, hint}
    this.meta = new Map(); // placeholder -> {fp, hint}
  }

  /** Continues numbering after placeholders already in `content`, so a new secret never reuses an old one's placeholder. */
  reserve(content) {
    for (const [, kind, n] of JSON.stringify(content ?? "").matchAll(/\[REDACTED:([A-Z_]+)#(\d+)\]/g)) {
      this.counters[kind] = Math.max(this.counters[kind] || 0, Number(n));
    }
  }

  placeholderFor(value, kind) {
    if (this.byValue.has(value)) return this.byValue.get(value);
    this.counters[kind] = (this.counters[kind] || 0) + 1;
    const ph = `[REDACTED:${kind}#${this.counters[kind]}]`;
    this.byValue.set(value, ph);
    this.meta.set(ph, { fp: this.compiled?.fingerprint ? this.compiled.fingerprint(value) : null, hint: publicHint(value, kind) });
    return ph;
  }

  /** Redacts one field. Returns the safe text. */
  redact(text, field) {
    if (!text) return text ?? "";
    const spans = detect(text, this.compiled);
    let out = "";
    let pos = 0;
    for (const sp of spans) {
      const value = text.slice(sp.start, sp.end);
      const ph = this.placeholderFor(value, sp.kind);
      this.findings.push({ field, kind: sp.kind, rule: sp.rule, placeholder: ph, preview: maskPreview(value), ...this.meta.get(ph) });
      out += text.slice(pos, sp.start) + ph;
      pos = sp.end;
    }
    return out + text.slice(pos);
  }

  get hasPrivateKey() { return this.findings.some((f) => f.kind === "PRIVATE_KEY"); }

  /** Summary safe to give an AI agent: kinds, counts, fingerprints and public hints, never values or previews. */
  agentSummary() {
    const distinct = new Map();
    for (const f of this.findings) {
      if (!distinct.has(f.placeholder)) distinct.set(f.placeholder, { placeholder: f.placeholder, kind: f.kind, fp: f.fp ?? null, hint: f.hint ?? null, fields: [] });
      const c = distinct.get(f.placeholder);
      if (!c.fields.includes(f.field)) c.fields.push(f.field);
    }
    const byKind = {};
    for (const c of distinct.values()) byKind[c.kind] = (byKind[c.kind] || 0) + 1;
    return { secretsWithheld: distinct.size, occurrences: this.findings.length, byKind, credentials: [...distinct.values()] };
  }
}

/** Human-facing hint: first 4 chars + length. Only shown in the Jira panel, never to agents. */
export function maskPreview(value) {
  const head = value.slice(0, 4);
  return `${head}… (${value.length} chars)`;
}

export function redactText(text, compiled) {
  const s = new RedactionSession(compiled);
  const safe = s.redact(text, "text");
  return { text: safe, summary: s.agentSummary(), findings: s.findings };
}
