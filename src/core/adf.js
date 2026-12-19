// Atlassian Document Format (Jira REST v3 rich text) -> plain text.
const BLOCK = new Set(["paragraph", "heading", "codeBlock", "blockquote", "panel", "tableRow", "rule", "mediaSingle", "expand", "nestedExpand", "decisionItem", "taskItem"]);

export function adfToText(node) {
  if (node == null) return "";
  if (typeof node === "string") return node;
  const parts = [];
  walk(node, parts);
  return parts.join("").replace(/\n{3,}/g, "\n\n").trim();
}

/** Names of people mentioned in a document ("@Emma Johnson"). */
export function mentionNames(node) {
  if (!node || typeof node !== "object") return [];
  if (node.type === "mention") return [String(node.attrs?.text ?? "").replace(/^@/, "")].filter(Boolean);
  return (node.content ?? []).flatMap(mentionNames);
}

function walk(n, out) {
  if (!n || typeof n !== "object") return;
  switch (n.type) {
    case "text": out.push(n.text ?? ""); return;
    case "hardBreak": out.push("\n"); return;
    case "mention": out.push(n.attrs?.text ?? "@user"); return;
    case "emoji": out.push(n.attrs?.text ?? n.attrs?.shortName ?? ""); return;
    case "inlineCard": case "blockCard": case "embedCard": out.push(n.attrs?.url ?? ""); if (n.type !== "inlineCard") out.push("\n"); return;
    case "date": out.push(n.attrs?.timestamp ? new Date(Number(n.attrs.timestamp)).toISOString().slice(0, 10) : ""); return;
    case "status": out.push(`[${n.attrs?.text ?? ""}]`); return;
    case "rule": out.push("\n---\n"); return;
    case "listItem": out.push("- "); break;
    case "tableCell": case "tableHeader": break;
    default: break;
  }
  const kids = Array.isArray(n.content) ? n.content : [];
  if (n.type === "codeBlock") out.push("```\n");
  kids.forEach((k, i) => {
    walk(k, out);
    if ((n.type === "tableRow") && i < kids.length - 1) out.push(" | ");
  });
  if (n.type === "codeBlock") out.push("\n```");
  if (BLOCK.has(n.type)) out.push("\n");
}
