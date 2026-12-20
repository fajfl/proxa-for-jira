import { applyPreference } from "../order-preference.js";
import { ticketMasks, protect } from "../ticket-masks.js";
import { adfToText, mentionNames } from "../core/adf.js";
import { hideCustomers } from "../core/customer-chat.js";
import { maskAdf } from "../core/adf-mask.js";
import { RedactionSession } from "../core/redact.js";
import { proxaNotice } from "../core/render.js";
import { sightingsFrom } from "../core/sightings.js";

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,254}-\d+$/;
export const MAX_COMMENTS = 20;
export const SCAN_PAGE_SIZE = 50;

export function normalizeIssueKey(raw) {
  const key = String(raw ?? "").trim().toUpperCase().replace(/^.*\/BROWSE\//, "").replace(/[?#].*$/, "");
  if (!ISSUE_KEY.test(key)) throw new Error(`"${raw}" is not a Jira issue key (expected something like DEV-128).`);
  return key;
}

/**
 * `jira` adapter: { getJson(path), postJson(path, body), putJson(path, body) }.
 * Production wires it to @forge/api asUser().requestJira (platform/forge-api.js); tests pass a fake.
 */
export async function fetchIssue(jira, issueKey) {
  const key = normalizeIssueKey(issueKey);
  const fields = "summary,status,issuetype,priority,assignee,reporter,labels,description,created,updated,project";
  const issue = await jira.getJson(`/rest/api/3/issue/${key}?fields=${fields}`);
  const comments = await jira.getJson(`/rest/api/3/issue/${key}/comment?maxResults=${MAX_COMMENTS}&orderBy=-created`);
  return { issue, comments: (comments?.comments ?? []).slice().reverse() };
}

/** Builds the redacted view. Raw values leave only through findings[].preview, which the Jira panel shows to its (already authorized) viewer. */
export async function buildSafeIssue({ issue, comments }, compiled) {
  const s = new RedactionSession(compiled);
  s.reserve([issue, comments]);
  const f = issue.fields ?? {};
  const safe = {
    key: issue.key,
    summary: s.redact(f.summary ?? "", "summary"),
    status: f.status?.name ?? null,
    type: f.issuetype?.name ?? null,
    priority: f.priority?.name ?? null,
    assignee: f.assignee?.displayName ?? "Unassigned",
    reporter: f.reporter?.displayName ?? null,
    labels: f.labels ?? [],
    created: f.created ?? null,
    updated: f.updated ?? null,
    description: s.redact(adfToText(f.description), "description"),
    comments: comments.map((c, i) => ({
      id: c.id,
      author: c.author?.displayName ?? "unknown",
      created: c.created ?? null,
      body: s.redact(adfToText(c.body), `comment ${i + 1}`),
    })),
  };
  const blocked = Boolean(compiled?.blockOnPrivateKey && s.hasPrivateKey);
  // Agents also get no customer details. Every person on the issue is hidden, so names match across all fields.
  const { texts, hidden } = await hideCustomers([safe.summary, safe.description, safe.assignee, safe.reporter ?? "", ...safe.comments.flatMap((c) => [c.author, c.body])], peopleOn(issue, comments));
  [safe.summary, safe.description, safe.assignee] = texts;
  if (safe.reporter) safe.reporter = texts[3];
  safe.comments.forEach((c, i) => { c.author = texts[4 + i * 2]; c.body = texts[5 + i * 2]; });
  return { safe, summary: { ...s.agentSummary(), customerDetails: hidden }, findings: s.findings, blocked, authors: issueAuthors(f, comments) };
}

/** Names of everyone on the issue: reporter, assignee, comment authors and people mentioned. */
export function peopleOn(issue, comments = []) {
  const f = issue.fields ?? {};
  const names = [f.reporter?.displayName, f.assignee?.displayName, ...comments.map((c) => c.author?.displayName), ...[f.description, ...comments.map((c) => c.body)].flatMap(mentionNames)];
  return [...new Set(names.filter(Boolean))];
}

/** Who wrote each field, so the sightings index can say who pasted a credential (account id only, never a name). */
function issueAuthors(f, comments) {
  const who = (u) => u?.accountId ?? null;
  const authors = { summary: who(f.reporter), description: who(f.reporter) };
  comments.forEach((c, i) => { authors[`comment ${i + 1}`] = who(c.author); });
  return authors;
}

export function renderIssueForAgent({ safe, summary, blocked }, { seen } = {}) {
  const lines = [
    `${safe.key}: ${safe.summary}`,
    `Type: ${safe.type ?? "-"} | Status: ${safe.status ?? "-"} | Priority: ${safe.priority ?? "-"} | Assignee: ${safe.assignee} | Reporter: ${safe.reporter ?? "-"}`,
  ];
  if (safe.labels.length) lines.push(`Labels: ${safe.labels.join(", ")}`);
  if (!blocked) {
    lines.push("", "Description:", safe.description || "(empty)");
    if (safe.comments.length) {
      lines.push("", `Comments (oldest first, last ${safe.comments.length}):`);
      safe.comments.forEach((c, i) => lines.push(`[${i + 1}] ${c.author} (${c.created ?? "?"}): ${c.body}`));
    }
  }
  lines.push("", proxaNotice(summary, { blocked, seen }));
  return lines.join("\n");
}

/** Agent search: redacted summaries plus how many secrets each issue holds (summary, description and comments). */
export async function searchIssues(jira, jql, maxResults = 10, compiled, store, actor) {
  const limit = clamp(maxResults, 1, 25, 10);
  const res = await jira.postJson("/rest/api/3/search/jql", {
    jql: String(jql ?? "").trim() || "order by updated DESC",
    maxResults: limit,
    fields: ["summary", "status", "description", "comment", "reporter"],
  });
  const issues = res?.issues ?? [];
  const rows = issues.map((issue) => scanIssueRow(issue, compiled));
  // One pass over all summaries, so [NAME1] is the same person in every row. The bodies are read only to learn who introduces themselves there.
  const bodies = issues.flatMap((i) => [i.fields?.description, ...(i.fields?.comment?.comments ?? []).map((c) => c.body)]).map(adfToText);
  const { texts } = await hideCustomers([...rows.map((r) => r.summary), ...bodies], issues.flatMap((i) => peopleOn(i, i.fields?.comment?.comments)));
  return Promise.all(rows.map(async (r, i) => {
    const rules = await applyPreference(store, actor, issues[i], await ticketMasks(store, issues[i]), texts[i]);
    if (!rules.manual.length && !rules.withheld.length) return { ...r, summary: texts[i] };
    return { ...r, key: protect(r.key, rules), status: protect(r.status ?? "-", rules), summary: protect(texts[i], rules), credentials: [] };
  }));
}

/** Exposure report: one page of a JQL scan. Rows carry counts and redacted summaries only. */
export async function scanIssues(jira, { jql, nextPageToken } = {}, compiled) {
  const body = {
    jql: String(jql ?? "").trim() || "updated >= -30d order by updated DESC",
    maxResults: SCAN_PAGE_SIZE,
    fields: ["summary", "status", "description", "comment", "assignee", "updated", "reporter"],
  };
  if (nextPageToken) body.nextPageToken = nextPageToken;
  const res = await jira.postJson("/rest/api/3/search/jql", body);
  const rows = (res?.issues ?? []).map((issue) => scanIssueRow(issue, compiled));
  return { rows, scanned: rows.length, nextPageToken: res?.nextPageToken ?? null, isLast: res?.isLast ?? !res?.nextPageToken };
}

function scanIssueRow(issue, compiled) {
  const s = new RedactionSession(compiled);
  const f = issue.fields ?? {};
  const comments = f.comment?.comments ?? [];
  const summary = s.redact(f.summary ?? "", "summary");
  s.redact(adfToText(f.description), "description");
  comments.forEach((c, i) => s.redact(adfToText(c.body), `comment ${i + 1}`));
  const agg = s.agentSummary();
  return {
    key: issue.key, summary, status: f.status?.name ?? null, assignee: f.assignee?.displayName ?? null, updated: f.updated ?? null,
    secretsWithheld: agg.secretsWithheld, byKind: agg.byKind,
    fields: [...new Set(s.findings.map((x) => x.field))],
    credentials: agg.credentials.map(({ placeholder, kind, fp, hint, fields }) => ({ placeholder, kind, fp, hint, fields })),
    sightings: sightingsFrom(s.findings, { ref: issue.key, product: "jira", authors: issueAuthors(f, comments) }),
  };
}

/**
 * Remediation: replace secrets in the issue's summary, description and comments with placeholders.
 * Runs as the clicking user, so Jira enforces their edit permissions. Jira's change history keeps old versions,
 * which is why the result always recommends rotation.
 */
export async function maskIssue(jira, issueKey, compiled) {
  const key = normalizeIssueKey(issueKey);
  const issue = await jira.getJson(`/rest/api/3/issue/${key}?fields=summary,description`);
  const comments = (await jira.getJson(`/rest/api/3/issue/${key}/comment?maxResults=100`))?.comments ?? [];
  const s = new RedactionSession(compiled);
  s.reserve([issue, comments]);
  const result = { key, maskedFields: [], failed: [], remaining: 0 };

  const fields = {};
  const summary = issue.fields?.summary ?? "";
  const safeSummary = s.redact(summary, "summary");
  if (safeSummary !== summary) fields.summary = safeSummary;
  const d = maskAdf(issue.fields?.description, s, "description");
  if (d.changed) fields.description = d.doc;
  result.remaining += d.remaining;
  if (Object.keys(fields).length) {
    try { await jira.putJson(`/rest/api/3/issue/${key}`, { fields }); result.maskedFields.push(...Object.keys(fields)); }
    catch (e) { result.failed.push({ field: "issue fields", reason: e.message }); }
  }
  for (const [i, c] of comments.entries()) {
    const m = maskAdf(c.body, s, `comment ${i + 1}`);
    result.remaining += m.remaining;
    if (!m.changed) continue;
    try { await jira.putJson(`/rest/api/3/issue/${key}/comment/${encodeURIComponent(c.id)}`, { body: m.doc, ...(c.visibility && { visibility: c.visibility }) }); result.maskedFields.push(`comment ${i + 1}`); }
    catch (e) { result.failed.push({ field: `comment ${i + 1}`, reason: e.message }); }
  }
  result.summary = s.agentSummary();
  return result;
}

/** Remediation: create a linked task that tells the owner which credentials to rotate. No values are copied. */
export async function createRotationTask(jira, issueKey, compiled) {
  const key = normalizeIssueKey(issueKey);
  const data = await fetchIssue(jira, key);
  const view = await buildSafeIssue(data, compiled);
  if (!view.summary.secretsWithheld) return { created: false, reason: `${key} has no detected credentials.` };
  const projectKey = data.issue.fields?.project?.key ?? key.split("-")[0];
  const distinct = new Map();
  for (const f of view.findings) if (!distinct.has(f.placeholder)) distinct.set(f.placeholder, { ...f, where: new Set() });
  for (const f of view.findings) distinct.get(f.placeholder).where.add(f.field);

  const p = (text) => ({ type: "paragraph", content: [{ type: "text", text }] });
  const description = {
    type: "doc", version: 1,
    content: [
      p(`Proxa found ${distinct.size} credential(s) in ${key}. Rotate each one, then remove it from the issue (or use "Mask secrets" in the Proxa panel).`),
      { type: "bulletList", content: [...distinct.values()].map((f) => ({ type: "listItem", content: [p(`${f.placeholder} (${f.kind}, ${f.rule}) in ${[...f.where].join(", ")}${f.hint ? `, key id ${f.hint}` : ""}${f.fp ? `, fingerprint fp:${f.fp}` : ""}`)] })) },
      p("A fingerprint is the same for the same credential anywhere on this site. The Proxa admin page lists every other place it was seen."),
      p("Values are not copied here. Jira keeps old versions in the issue history, so masking alone does not make a leaked credential safe."),
    ],
  };
  const summary = `Rotate ${distinct.size} exposed credential(s) found in ${key}`;
  const issuetype = await pickTaskType(jira, projectKey);
  const created = await jira.postJson("/rest/api/3/issue", {
    fields: { project: { key: projectKey }, issuetype, summary, description, labels: ["proxa-rotation"] },
  });
  try {
    await jira.postJson("/rest/api/3/issueLink", { type: { name: "Relates" }, inwardIssue: { key: created.key }, outwardIssue: { key } });
  } catch { /* link type may not exist; the task still references the issue in its text */ }
  return { created: true, key: created.key, summary, credentials: distinct.size };
}

async function pickTaskType(jira, projectKey) {
  try {
    const meta = await jira.getJson(`/rest/api/3/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes`);
    const types = (meta?.issueTypes ?? meta?.values ?? []).filter((t) => !t.subtask);
    const task = types.find((t) => /^task$/i.test(t.name)) ?? types[0];
    if (task) return { id: String(task.id) };
  } catch { /* fall through */ }
  return { name: "Task" };
}

function clamp(v, min, max, dflt) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(Math.trunc(n), max)) : dflt;
}
