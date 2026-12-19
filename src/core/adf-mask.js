// Rewrites an ADF document so that secrets in its text nodes are replaced by Proxa placeholders.
// Used by the "mask secrets in place" remediation. Returns a new document; the input is not modified.
import { adfToText } from "./adf.js";
import { detect } from "./detector.js";

const CARDS = new Set(["inlineCard", "blockCard", "embedCard"]);

export function maskAdf(doc, session, field) {
  if (!doc || typeof doc !== "object") return { doc, changed: 0, remaining: 0 };
  let changed = 0;
  const visit = (node) => {
    if (!node || typeof node !== "object") return node;
    if (node.type === "text" && typeof node.text === "string") {
      const masked = session.redact(node.text, field);
      // A link keeps its target in a mark, so a secret in the URL survives there unless the link is dropped too.
      const marks = node.marks?.filter((m) => m.type !== "link" || session.redact(m.attrs?.href, field) === (m.attrs?.href ?? ""));
      if (masked === node.text && marks?.length === node.marks?.length) return node;
      changed++;
      return { ...node, text: masked, ...(marks && { marks }) };
    }
    if (CARDS.has(node.type) && node.attrs?.url) {
      const masked = session.redact(node.attrs.url, field);
      if (masked === node.attrs.url) return node;
      changed++;
      const text = { type: "text", text: masked };
      return node.type === "inlineCard" ? text : { type: "paragraph", content: [text] };
    }
    if (Array.isArray(node.content)) return { ...node, content: node.content.map(visit) };
    return node;
  };
  const out = visit(doc);
  // Secrets split across text nodes (for example half bold) are not masked node by node; report them.
  const remaining = detect(adfToText(out), session.compiled).filter((s) => !/^\[REDACTED:/.test(adfToText(out).slice(s.start, s.end))).length;
  return { doc: out, changed, remaining };
}
