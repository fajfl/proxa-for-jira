// Proxa secret detector for Proxa for Jira.
// Ported from Proxa's rule detector (rule_detector_v07, JS port in prod-browser/ext/detector.js):
// hard rules + delimited password fields + entropy fallback near credential words.
// Additions for Jira: rule names on every finding, Atlassian API tokens, overlapping-span merge.

const CRED_CTX = /(密碼|帳密|帳號|帳\/密|口令|金鑰|密鑰|登入|驗證碼|通關|權杖|password|passwd|pwd|passphrase|secret|token|api[_-]?key|access[_-]?key|credential|id\/pw|user\/pass|pw\b|login)/i;
const POLICY_DOC = /(定期更換|不可共用|不得外洩|禁止寫在|密碼原則|密碼規範|密碼強度|複雜度要求|password policy|must be rotated|do not share|never commit|example only)/i;
const DUMMY = new Set(["example", "placeholder", "changeme", "your_password", "your_api_key", "xxxx", "xxxxxxxx",
  "****", "********", "none", "null", "true", "false", "redacted", "<secret>", "[redacted]"]);
const FIXED_Q = new Set(["什麼", "什麼呢", "多少", "多少呢", "哪個", "哪一個", "哪組", "哪一組", "哪裡", "幾號"]);

// [rule name, kind, regex, capture group]
const HARD = [
  ["pem_private_key", "PRIVATE_KEY", /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----[\s\S]{10,4000}?-----END (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g, 0],
  ["aws_access_key", "CLOUD_KEY", /\b(?:AKIA|ASIA|AIDA)[0-9A-Z]{16}\b/g, 0],
  ["atlassian_api_token", "API_KEY", /\bAT(?:ATT|CTT)[A-Za-z0-9_=-]{40,}/g, 0],
  ["github_token", "API_KEY", /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, 0],
  ["openai_or_stripe_key", "API_KEY", /\b(?:sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}|rk_live_[A-Za-z0-9]{16,})\b/g, 0],
  ["google_api_key", "API_KEY", /\bAIza[0-9A-Za-z_-]{30,}/g, 0],
  ["stripe_key", "API_KEY", /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, 0],
  ["slack_token", "API_KEY", /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g, 0],
  ["jwt_token", "JWT", /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, 0],
  // Jira change: redact only the password part of a connection string, so agents still see user, host and database.
  ["db_uri_with_password", "PASSWORD", /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|amqp|mssql):\/\/[^\s:/@]+:([^\s/@]{3,})@[^\s/]+/g, 1],
  ["url_query_secret", "API_KEY", /(?:[?&](?:token|access_token|api_key|apikey|secret|password|pwd|auth)=)([^\s&'"<>]{6,})/gi, 1],
  ["bearer_header", "API_KEY", /\bBearer\s+([A-Za-z0-9._~+/=-]{16,})\b/g, 1],
  ["zh_slash_cred_pair", "PASSWORD", /(?:帳\s*\/\s*密|帳密|ID\s*\/\s*PW|user\s*\/\s*pass)\s*(?:\n\s*)?[:：=]\s*([^\s，。；,\n]{2,40}\/[^\s，。；,\n]{2,40})/gi, 1],
  ["labeled_password_value", "PASSWORD", /(?:密碼|密鑰|口令|password|passwd|pwd|passphrase|secret(?:_key)?|api[ _-]?key|token)\s*(?:\n\s*)?(?:[:：=]|為|是)\s*['"`]?([A-Za-z0-9!@#$%^&*._~+/\-]{4,64})['"`]?/gi, 1],
  ["prefixed_key", "API_KEY", /\b(?:api|sk|pk|ak|tok|key)_(?:[a-z]{2,8}_)?(?=[A-Za-z]*\d)(?=\d*[A-Za-z])[A-Za-z0-9]{12,}\b/g, 0],
  // "demo_key_FAKE_rose_710": a word called key, secret or token with parts joined by underscores and a digit.
  ["named_key", "API_KEY", /(?<![Pp][Aa][Ss][Ss][A-Za-z_]{0,12}\s{0,3}[=:：]\s{0,3}["']?)\b(?=[A-Za-z_]*\d)(?:[A-Za-z0-9]+_)*(?:key|token|secret)_(?:[A-Za-z0-9]+_)*[A-Za-z0-9]{2,}\b(?!["']?\s*[:=：])/g, 0],
  // Upper case, lower case, digit and symbol in one word is a password, whatever the sentence says.
  ["password_shape", "PASSWORD", /(?<![^\s"'`(「:：])(?=[^\s]{0,63}[a-z])(?=[^\s]{0,63}[A-Z])(?=[^\s]{0,63}\d)(?=[A-Za-z0-9._-]{2,60}[!@#$%^&*])(?![^\s]{0,63}@[A-Za-z0-9-]+\.)(?!https?:)([A-Za-z0-9!@#$%^&*._-]{7,63}[A-Za-z0-9!@#$%^&*])(?![A-Za-z0-9/=])/g, 1],
  // No colon: "my password Maple2026! stopped working", "key abc123...". The value must mix letters and digits, and not be an error code.
  ["password_in_sentence", "PASSWORD", /(?:\b(?:[Pp]assword|PASSWORD|[Pp]asswd|[Pp]wd|PWD|[Pp]asscode|[Pp]assphrase)|密碼|口令)\s*(?:is|was|of)?\s+['"`]?(?![A-Z]+[_-][A-Z0-9_-]+\b)(?=[^\s]*\d)(?=[^\s]*[A-Za-z])([^\s,;，。；、'"`<>()\[\]]{5,63}[^\s,;，。；、'"`<>()\[\].?:])/g, 1],
  ["key_in_sentence", "API_KEY", /(?:\b(?:key|token)|金鑰|權杖)\s*(?:is|was)?\s+['"`]?(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[a-z])([A-Za-z0-9_-]{16,})/g, 1],
];
const DELIMITED = /(?:密碼|密鑰|通行碼|口令|通關密語|passphrase|password)[^\s，。；,、:：\n「」『』"]{0,6}?(?:[:：]|為|是)[ \t]*(?:[「『"]([^」』"\n]{2,40})[」』"]|([^\s，。；,、！？!?「」『』"<>]{2,40})(?=[。，；,、！？!?\n]|$))/gi;
const ENTROPY_TOK = /(?<![A-Za-z0-9+/_-])([A-Za-z0-9+/_-]{16,128}={0,2})(?![A-Za-z0-9+/_-])/g;
const HEX_DIGEST = /^(?:[0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{64})$/i; // git SHAs, MD5/SHA-256 checksums
const KEY_LABEL = /(key|token|secret|金鑰)/i;
const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const withIndices = (re) => new RegExp(re.source, re.flags.includes("d") ? re.flags : re.flags + "d");

export function entropy(s) {
  const n = {};
  for (const c of s) n[c] = (n[c] || 0) + 1;
  return -Object.values(n).reduce((a, k) => a + (k / s.length) * Math.log2(k / s.length), 0);
}

// Kind priority when overlapping spans are merged (most specific first).
const KIND_RANK = ["PRIVATE_KEY", "CUSTOM", "CLOUD_KEY", "JWT", "API_KEY", "PASSWORD", "SECRET"];
// Kinds not listed (customer data, see customer-chat.js) rank last, so a span that touches a secret stays a secret.
const rank = (kind) => (KIND_RANK.indexOf(kind) + 1) || KIND_RANK.length + 1;

export function mergeSpans(spans) {
  const sorted = [...spans].sort((a, b) => a.start - b.start || b.end - a.end);
  const out = [];
  for (const sp of sorted) {
    const last = out[out.length - 1];
    if (last && sp.start < last.end) {
      if (sp.end > last.end) last.end = sp.end;
      if (rank(sp.kind) < rank(last.kind)) { last.kind = sp.kind; last.rule = sp.rule; }
    } else {
      out.push({ ...sp });
    }
  }
  return out;
}

/**
 * Returns merged findings: [{start, end, kind, rule}] with UTF-16 offsets.
 * `compiled` (from core/policy.js compilePolicy) adds custom patterns, an allowlist and disabled kinds.
 */
// Admin patterns are untrusted, and even simple ones like [a-z]+-\d{6} slow down quadratically on long runs.
// Running them on overlapping windows caps the cost per window; a match up to OVERLAP chars long is never split.
const WINDOW = 1024, OVERLAP = 256;
export function* windows(text) {
  if (text.length <= WINDOW) { yield [0, text]; return; }
  for (let at = 0; at < text.length; at += WINDOW - OVERLAP) {
    yield [at, text.slice(at, at + WINDOW)];
    if (at + WINDOW >= text.length) return;
  }
}

const PLACEHOLDER = /^\[REDACTED:[A-Z_]+#\d+\]$/;

export function detect(text, compiled) {
  if (!text) return [];
  const spans = detectBuiltIn(text);
  if (compiled) {
    for (const cp of compiled.custom) {
      const seen = new Set();
      for (const [offset, chunk] of windows(text)) {
        cp.re.lastIndex = 0;
        for (const m of chunk.matchAll(cp.re)) {
          if (!m[0]) continue;
          const [s, e] = m.indices[1] ?? m.indices[0];
          const id = `${offset + s}:${offset + e}`;
          if (seen.has(id)) continue;
          seen.add(id);
          spans.push({ start: offset + s, end: offset + e, kind: cp.kind, rule: `custom:${cp.name}` });
        }
      }
    }
  }
  // A Proxa placeholder is never a secret, so already-masked text stays stable when it is scanned again.
  const real = spans.filter((s) => !PLACEHOLDER.test(text.slice(s.start, s.end)));
  const kept = compiled
    ? real.filter((s) => !compiled.disabled.has(s.kind) && !compiled.allow.has(text.slice(s.start, s.end)))
    : real;
  return mergeSpans(kept);
}

function detectBuiltIn(text) {
  const spans = [];
  const policy = POLICY_DOC.test(text);
  // A change request can expose both values. Never put either in the reversible customer map.
  const change = /(?:\b(?:password|passcode|passphrase|pwd)\s+from\s+|(?:密碼|口令)\s*(?:從|由)\s*)["'「]?([^\s"'「」，。；,;]{3,96}?)["'」]?(?:\s+to\s+|\s*(?:改為|改成|換成|變成)\s*)["'「]?([^\s"'「」，。；,;]{3,96})(?=$|[\s"'」，。；,;])/gid;
  for (const m of text.matchAll(change)) {
    if (policy && m.slice(1).every(v => /^\d+$/.test(v))) continue;
    for (const [start, end] of m.indices.slice(1)) {
      spans.push({ start, end, kind: "PASSWORD", rule: "password_change" });
    }
  }
  // A segmented code directly labelled as a password may resemble an issue key.
  for (const m of text.matchAll(/\b(?:password|passcode|pwd)\s+(?:(?:is|was)\s+)?(?!ERR(?:OR)?[-_])([A-Z]{2,16}(?:[-_][A-Z0-9]{2,16}){2,5})(?![\w-])/gid)) {
    if (!/\d/.test(m[1])) continue;
    const [start, end] = m.indices[1];
    spans.push({ start, end, kind: "PASSWORD", rule: "segmented_password" });
  }
  for (const [rule, kind, re, g] of HARD) {
    for (const m of text.matchAll(withIndices(re))) {
      if (!m.indices[g]) continue;
      const [start, end] = m.indices[g];
      const val = text.slice(start, end);
      if (DUMMY.has(val.toLowerCase().replace(/^['"`]+|['"`]+$/g, ""))) continue;
      if (rule === "labeled_password_value" && policy && val.length < 6) continue;
      // A labelled value is an API key when its label says key/token/secret, otherwise a password.
      const label = rule === "labeled_password_value" ? text.slice(m.index, start) : "";
      spans.push({ start, end, kind: label && KEY_LABEL.test(label) ? "API_KEY" : kind, rule });
    }
  }
  for (const m of text.matchAll(withIndices(DELIMITED))) {
    const g = m[1] !== undefined ? 1 : 2;
    const [start, end] = m.indices[g];
    const val = text.slice(start, end).trim();
    if (DUMMY.has(val.toLowerCase()) || (policy && val.length < 6)) continue;
    if (g === 2 && /[是為]$/.test(text.slice(0, start).trimEnd()) && FIXED_Q.has(text.slice(start, end))
        && ["", "？", "?", "\n"].includes(text.slice(end, end + 1))) continue;
    spans.push({ start, end, kind: "PASSWORD", rule: "delimited_password_field" });
  }
  if (CRED_CTX.test(text) && !policy) {
    for (const m of text.matchAll(ENTROPY_TOK)) {
      const tok = m[1], start = m.index, end = start + tok.length;
      if (DUMMY.has(tok.toLowerCase()) || UUID.test(tok) || HEX_DIGEST.test(tok)) continue;
      if (entropy(tok) >= 3.8 && !spans.some((s) => s.start <= start && end <= s.end)) {
        spans.push({ start, end, kind: "SECRET", rule: "high_entropy_near_credential" });
      }
    }
  }
  return spans;
}
