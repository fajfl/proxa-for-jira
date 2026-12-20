// Support chat steps behind the Jira panel, plus the tool an AI calls to hand its draft back.
// The panel keeps the real text (`chat` = { context, names, question, manual, draft }) and sends it with every step, so Proxa
// stores only a request id, a hash of the masked text and the AI's draft, which holds placeholders.
import { createHash, randomBytes } from "node:crypto";
import { adfToText } from "./core/adf.js";
import { buildPrompt, findPlaceholders, maskConversation, restore } from "./core/customer-chat.js";
import { clip, findPersonal } from "./core/pii-model.js";
import { fetchIssue, normalizeIssueKey, peopleOn } from "./sources/jira.js";
import { applyPreference } from "./order-preference.js";
import { ticketMasks, protect } from "./ticket-masks.js";
import { audit, loadContext } from "./tools.js";

const MAX_INPUT = 100_000, MAX_DRAFT = 20_000, MAX_CONTEXT = 12_000;
const hash = (texts) => createHash("sha256").update(JSON.stringify(texts)).digest("hex");
const list = (v) => (Array.isArray(v) ? v.slice(0, 200).map(String) : []);

/** The real ticket text and the people on it, for the support agent's own screen. */
export async function openChat(deps, issueKey) {
  const { issue, comments } = await fetchIssue(deps.jira, issueKey);
  const f = issue.fields ?? {};
  const reporter = f.reporter?.displayName ?? null;
  const lines = [`Summary: ${f.summary ?? ""}`, `Reported by: ${reporter ?? "unknown"}`, "", adfToText(f.description) || "(no description)"];
  for (const c of comments) lines.push("", `Comment by ${c.author?.displayName ?? "unknown"}:`, adfToText(c.body));
  return {
    key: issue.key, context: lines.join("\n"),
    names: peopleOn(issue, comments),
    isServiceDesk: f.project?.projectTypeKey === "service_desk",
  };
}

async function maskChat(deps, chat, key, save = false, choice) {
  let preferences = {};
  let protectedTicket = false;
  if (key) {
    const issue = await deps.jira.getJson('/rest/api/3/issue/' + normalizeIssueKey(key) + '?fields=summary');
    const shared = await ticketMasks(deps.store, issue, save ? chat : null);
    const rules = await applyPreference(deps.store, deps.actor, issue, shared, [chat?.context, chat?.question, chat?.draft].join("\n"), choice);
    preferences = { categories: rules.categories, orderMask: rules.enabled, suggestOrderMask: rules.suggested, matched: rules.matched };
    protectedTicket = !!(rules.categories.length || rules.manual.length || rules.withheld.length || chat?.manual?.length || chat?.withheld?.length);
    chat = { ...chat, manual: [...new Set([...rules.manual, ...list(chat?.manual)])], withheld: [...new Set([...rules.withheld, ...list(chat?.withheld)])] };
  }
  const { policy, compiled } = await loadContext(deps);
  const texts = [String(chat?.context ?? ""), String(chat?.question ?? ""), String(chat?.draft ?? "")];
  if (texts.join("").length > MAX_INPUT) throw new Error("This ticket is too long for Proxa to mask. Shorten the text.");
  // The question and the draft come first, so a long ticket never costs them their check.
  const [question, draft, context0] = clip([texts[1], texts[2], texts[0]]);
  texts.splice(0, 3, context0, question, draft);
  const candidates = new Set();
  const m = maskConversation(texts, { compiled, personal: await findPersonal(texts, candidates), names: list(chat?.names), manual: list(chat?.manual), withheld: list(chat?.withheld) });
  // Catch literal selections embedded in longer IDs that token-boundary rules skip.
  if (protectedTicket) m.texts = m.texts.map(text => protect(text, chat));
  // Cut after masking: cutting first could split a phone number or key so that it is no longer recognized.
  const context = m.texts[0].length > MAX_CONTEXT ? `${m.texts[0].slice(0, MAX_CONTEXT)}\n(ticket shortened)` : m.texts[0];
  const visible = [context, m.texts[1], m.texts[2]].join("\n").replace(/\[[A-Z_]+(?::[A-Z_]+#)?\d+\]/g, "");
  // Short operational references create frequent false alarms. Keep them in the
  // preview, but skip the extra prompt unless there is a sensitive label nearby.
  const review = [...candidates].filter(value => {
    if (!visible.includes(value)) return false;
    if (!/^[A-Z]{1,5}-\d{1,6}\.?$/.test(value)) return true;
    return visible.split(value).slice(0, -1).some(part =>
      /password|passcode|patient|member|account|credential|密碼|帳號|證號|病歷/i.test(part.slice(-36)));
  }).slice(0, 5);
  return { m, policy, context, review, preferences, protectedTicket, question: m.texts[1], draft: m.texts[2], blocked: Boolean(compiled.blockOnPrivateKey && m.items.some((i) => i.kind === "PRIVATE_KEY")) };
}

export async function previewChat(deps, chat, key, choice) {
  const { m, context, question, draft, blocked, review, protectedTicket, preferences } = await maskChat(deps, chat, key, true, choice);
  // The support agent can already read the ticket, so the panel may show what each placeholder comes back as.
  const items = m.items.map((i) => ({ ...i, comesBackAs: m.values.get(i.placeholder) ?? null }));
  return { ...preferences, context, question, draft, items, blocked, review, protectedTicket };
}

/** Creates the request and returns the masked prompt. Nothing is sent to an AI from here. */
export async function startChat(deps, issueKey, chat, allowMcp = false) {
  const { m, policy, context, question, draft, blocked, protectedTicket } = await maskChat(deps, chat, issueKey);
  if (blocked) throw new Error("This ticket contains a private key. Remove and rotate it before using AI on this ticket.");
  if (!question.trim()) throw new Error("Write what the reply should do first.");
  const key = normalizeIssueKey(issueKey), requestId = randomBytes(16).toString("hex");
  const copyOnly = protectedTicket && allowMcp !== true;
  await deps.store.saveChat(requestId, { copyOnly, protectedTicket, issueKey: key, actor: deps.actor ?? null, hash: hash(m.texts), draft: null, version: 0 });
  const byKind = {};
  for (const i of m.items) byKind[i.kind] = (byKind[i.kind] ?? 0) + 1;
  await audit(deps, policy, { tool: "support-chat", product: "jira", target: key, title: "masked ticket prepared for an AI reply", secretsWithheld: m.items.length, byKind });
  return { requestId, protectedTicket, copyOnly, prompt: buildPrompt({ context, question, draft, requestId: copyOnly ? null : requestId }) };
}

async function ownRequest(deps, requestId) {
  const id = String(requestId ?? "").trim();
  const req = /^[0-9a-f]{32}$/.test(id) ? await deps.store.getChat(id) : null;
  // Same message for "not yours" and "does not exist", so ids cannot be probed.
  if (!req || req.actor !== (deps.actor ?? null)) throw new Error("This reply request was not found or has expired. Start again from the Proxa panel.");
  return { id, req };
}

/** Agent and MCP tool: stores the AI's draft for the panel. It changes nothing in Jira. */
export async function saveReplyDraft(deps, payload) {
  try {
    const { id, req } = await ownRequest(deps, payload?.requestId);
    if (req.copyOnly) return "This request only accepts a pasted reply. Nothing was saved.";
    const draft = String(payload?.reply ?? "").trim();
    if (!draft) return "The reply is empty. Nothing was saved.";
    if (draft.length > MAX_DRAFT) return `The reply is too long (limit ${MAX_DRAFT} characters). Nothing was saved.`;
    await deps.store.saveChat(id, { ...req, draft, version: req.version + 1 });
    if (req.protectedTicket) return "Draft saved for review. Nothing was posted.";
    return `Draft saved for ${req.issueKey}. The support agent can now review it in the Proxa panel. Nothing was posted to the ticket.`;
  } catch (e) { return `Proxa could not save the draft: ${e?.message ?? e}`; }
}

/** The AI's saved draft, or text the support agent pasted back (`pasted`), with the customer's details put back. */
export async function readReply(deps, issueKey, { requestId, chat, pasted, after = 0 } = {}) {
  const { req } = await ownRequest(deps, requestId);
  if (req.issueKey !== normalizeIssueKey(issueKey)) throw new Error("This reply belongs to another ticket.");
  const aiText = pasted ?? (req.version > after ? req.draft : null);
  if (!aiText) return { ready: false };
  const { m } = await maskChat(deps, chat, issueKey);
  // Other text or a changed policy would number people differently and could put the wrong person in the reply.
  if (hash(m.texts) !== req.hash) throw new Error("The ticket text or Proxa settings changed since this request. Start again.");
  const { text, unknown } = restore(String(aiText).slice(0, MAX_DRAFT), m);
  return { ready: true, version: req.version, aiText: String(aiText).slice(0, MAX_DRAFT), reply: text, unknown };
}

/** Posts the reply the support agent approved, as that person. */
export async function postReply(deps, issueKey, { text, internal } = {}) {
  text = String(text ?? "").trim();
  if (!text) throw new Error("The reply is empty.");
  const left = findPlaceholders(text);
  if (left.length) throw new Error(`Replace or remove these placeholders before posting: ${left.join(", ")}`);
  const key = normalizeIssueKey(issueKey);
  const body = { type: "doc", version: 1, content: text.split(/\n{2,}/).map((para) => ({
    type: "paragraph",
    content: para.split("\n").flatMap((line, i) => [...(i ? [{ type: "hardBreak" }] : []), ...(line ? [{ type: "text", text: line }] : [])]),
  })) };
  await deps.jira.postJson(`/rest/api/3/issue/${key}/comment`, { body, ...(internal && { properties: [{ key: "sd.public.comment", value: { internal: true } }] }) });
  const { policy } = await loadContext(deps);
  await audit(deps, policy, { tool: "support-chat", product: "jira", target: key, title: internal ? "internal note posted" : "reply posted", secretsWithheld: 0, byKind: {}, write: true });
  return { key, internal: Boolean(internal) };
}
