// Tool logic shared by the Rovo MCP server, the Rovo agent and the UI. Pure: every dependency is passed in,
// so the same code runs in Forge and in tests. Tools return text for agents and never throw.
import { compilePolicy, DEFAULT_POLICY } from "./core/policy.js";
import { applyPreference } from "./order-preference.js";
import { ticketMasks, protect } from "./ticket-masks.js";
import { hideCustomers } from "./core/customer-chat.js";
import { redactText } from "./core/redact.js";
import { proxaNotice, kindsLine } from "./core/render.js";
import { sightingsFrom } from "./core/sightings.js";
import * as jiraSrc from "./sources/jira.js";
import * as confSrc from "./sources/confluence.js";

/** deps: { jira, confluence, store, actor, via } — via is "rovo-agent" | "mcp" | "ui". */
async function loadPolicy(deps) {
  try { return (await deps.store?.getPolicy()) ?? { ...DEFAULT_POLICY }; } catch { return { ...DEFAULT_POLICY }; }
}

/** Policy plus the installation's fingerprint key. Without a store (or if it fails) Proxa still redacts, just without fingerprints. */
export async function loadContext(deps) {
  const policy = await loadPolicy(deps);
  let fingerprintKey = null;
  try { fingerprintKey = (await deps.store?.getFingerprintKey?.()) ?? null; } catch { /* fingerprints are optional */ }
  return { policy, compiled: compilePolicy(policy, { fingerprintKey }) };
}

/** Adds this item's credentials to the fingerprint index and returns how many other places each was seen. */
export async function recordSightings(store, sightings, policy) {
  if (!store?.recordSightings || !sightings.length) return new Map();
  try { return await store.recordSightings(sightings, policy.auditRetentionDays); } catch { return new Map(); }
}

/** Records one AI read or write. A failure to log never breaks the tool. */
export async function audit(deps, policy, entry) {
  if (!deps.store || policy.auditAgentReads === false) return;
  try {
    await deps.store.appendAudit({ actor: deps.actor ?? null, via: deps.via ?? "agent", ...entry }, policy.auditRetentionDays);
  } catch { /* logging is best effort */ }
}

const fail = (what, e) => `Proxa could not ${what}: ${e?.message ?? e}`;

export async function getSafeIssue(deps, payload) {
  const { policy, compiled } = await loadContext(deps);
  try {
    const data = await jiraSrc.fetchIssue(deps.jira, payload?.issueKey);
    const view = await jiraSrc.buildSafeIssue(data, compiled);
    const shared = await ticketMasks(deps.store, data.issue);
    const rules = await applyPreference(deps.store, deps.actor, data.issue, shared, jiraSrc.renderIssueForAgent(view));
    view.safe.summary = protect(view.safe.summary, rules);
    const seen = await recordSightings(deps.store, sightingsFrom(view.findings, { ref: view.safe.key, product: "jira", authors: view.authors }), policy);
    await audit(deps, policy, { tool: "get-safe-issue", product: "jira", target: view.safe.key, title: view.safe.summary, secretsWithheld: view.summary.secretsWithheld, byKind: view.summary.byKind, fingerprints: fps(view.summary), blocked: view.blocked });
    return protect(jiraSrc.renderIssueForAgent(view, { seen }), rules);
  } catch (e) { return fail("read the issue", e); }
}

export async function searchSafeIssues(deps, payload) {
  const { policy, compiled } = await loadContext(deps);
  try {
    const rows = await jiraSrc.searchIssues(deps.jira, payload?.jql, payload?.maxResults, compiled, deps.store, deps.actor);
    const withheld = rows.reduce((n, r) => n + r.secretsWithheld, 0);
    await recordSightings(deps.store, rows.flatMap((r) => r.sightings), policy);
    await audit(deps, policy, { tool: "search-safe-issues", product: "jira", target: "Jira search", title: `${rows.length} issue(s)`, secretsWithheld: withheld, byKind: {} });
    if (!rows.length) return "No issues matched.";
    const lines = rows.map((r) => `${r.key} [${r.status ?? "-"}] ${r.summary}${r.secretsWithheld ? ` (Proxa withheld ${r.secretsWithheld} secret value(s): ${kindsLine(r.byKind)})` : ""}`);
    const shared = sharedCredentials(rows.map((r) => ({ ref: r.key, credentials: r.credentials })));
    if (shared.length) lines.push("", "Same credential in several of these results:", ...shared.map((x) => `- fp:${x.fp} ${x.kind}${x.hint ? ` (key id ${x.hint})` : ""} in ${x.refs.join(", ")}`));
    return `${lines.join("\n")}\nUse proxa-get-safe-issue with a key to read one issue in full (redacted).`;
  } catch (e) { return fail("run the Jira search", e); }
}

export async function getSafePage(deps, payload) {
  const { policy, compiled } = await loadContext(deps);
  try {
    const view = await confSrc.buildSafePage(await confSrc.fetchPage(deps.confluence, payload?.pageId), compiled);
    const seen = await recordSightings(deps.store, sightingsFrom(view.findings, { ref: `page ${view.safe.id}`, product: "confluence", authors: view.authors }), policy);
    await audit(deps, policy, { tool: "get-safe-page", product: "confluence", target: `page ${view.safe.id}`, title: view.safe.title, secretsWithheld: view.summary.secretsWithheld, byKind: view.summary.byKind, fingerprints: fps(view.summary), blocked: view.blocked });
    return confSrc.renderPageForAgent(view, { seen });
  } catch (e) { return fail("read the Confluence page", e); }
}

export async function searchSafePages(deps, payload) {
  const { policy, compiled } = await loadContext(deps);
  try {
    const rows = await confSrc.searchPages(deps.confluence, payload?.cql, payload?.limit, compiled);
    await audit(deps, policy, { tool: "search-safe-pages", product: "confluence", target: `CQL: ${String(payload?.cql ?? "(recent)").slice(0, 200)}`, title: `${rows.length} page(s)`, secretsWithheld: rows.reduce((n, r) => n + r.secretsInExcerpt, 0), byKind: {} });
    if (!rows.length) return "No pages matched.";
    const lines = rows.map((r) => `page ${r.id} "${r.title}": ${r.excerpt || "(no excerpt)"}`);
    return `${lines.join("\n")}\nUse proxa-get-safe-page with a page id to read one page in full (redacted).`;
  } catch (e) { return fail("run the Confluence search", e); }
}

export async function redactTextTool(deps, payload) {
  const { policy, compiled } = await loadContext(deps);
  const text = String(payload?.text ?? "");
  if (!text) return "Nothing to check.";
  const { text: safe, summary } = redactText(text, compiled);
  await audit(deps, policy, { tool: "redact-text", product: "text", target: "draft text", title: "", secretsWithheld: summary.secretsWithheld, byKind: summary.byKind });
  const { texts, hidden } = await hideCustomers([safe], []);
  return `${texts[0]}\n\n${proxaNotice({ ...summary, customerDetails: hidden })}`;
}

export async function maskIssueSecrets(deps, payload) {
  const { policy, compiled } = await loadContext(deps);
  try {
    const r = await jiraSrc.maskIssue(deps.jira, payload?.issueKey, compiled);
    await audit(deps, policy, { tool: "mask-issue-secrets", product: "jira", target: r.key, title: `masked: ${r.maskedFields.join(", ") || "nothing"}`, secretsWithheld: r.summary.secretsWithheld, byKind: r.summary.byKind, write: true });
    return describeMask(r);
  } catch (e) { return fail("mask the issue", e); }
}

export function describeMask(r) {
  if (!r.summary.secretsWithheld) return `${r.key} has no detected credentials. Nothing changed.`;
  const parts = [`Masked ${r.summary.secretsWithheld} credential(s) in ${r.key} (${r.maskedFields.join(", ") || "no fields changed"}).`];
  if (r.failed.length) parts.push(`Could not update: ${r.failed.map((f) => `${f.field} (${f.reason})`).join("; ")}.`);
  if (r.remaining) parts.push(`${r.remaining} value(s) span formatting and need a manual edit.`);
  parts.push("Jira keeps old versions in the issue history, so the exposed credentials must still be rotated.");
  return parts.join(" ");
}

export async function createRotationTaskTool(deps, payload) {
  const { policy, compiled } = await loadContext(deps);
  try {
    const r = await jiraSrc.createRotationTask(deps.jira, payload?.issueKey, compiled);
    if (!r.created) return r.reason;
    await audit(deps, policy, { tool: "create-rotation-task", product: "jira", target: r.key, title: r.summary, secretsWithheld: r.credentials, byKind: {}, write: true });
    return `Created ${r.key}: ${r.summary}. It lists placeholders and locations only, never values.`;
  } catch (e) { return fail("create the rotation task", e); }
}

const fps = (summary) => (summary.credentials ?? []).map((c) => c.fp).filter(Boolean);

/** Credentials (by fingerprint) that appear in more than one of the given items. items: [{ ref, credentials }]. */
export function sharedCredentials(items) {
  const byFp = new Map();
  for (const it of items) for (const c of it.credentials ?? []) {
    if (!c.fp) continue;
    const e = byFp.get(c.fp) ?? byFp.set(c.fp, { fp: c.fp, kind: c.kind, hint: c.hint ?? null, refs: [] }).get(c.fp);
    if (!e.refs.includes(it.ref)) e.refs.push(it.ref);
  }
  return [...byFp.values()].filter((e) => e.refs.length > 1).sort((a, b) => b.refs.length - a.refs.length);
}
