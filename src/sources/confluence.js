import { adfToText, mentionNames } from "../core/adf.js";
import { hideCustomers } from "../core/customer-chat.js";
import { RedactionSession } from "../core/redact.js";
import { proxaNotice } from "../core/render.js";
import { sightingsFrom } from "../core/sightings.js";

export const MAX_PAGE_COMMENTS = 20;

/** Accepts a numeric page id or a Confluence page URL (.../pages/123456/Title). */
export function normalizePageId(raw) {
  const s = String(raw ?? "").trim();
  const fromUrl = s.match(/\/pages\/(\d+)/) ?? s.match(/[?&]pageId=(\d+)/);
  const id = fromUrl ? fromUrl[1] : s;
  if (!/^\d{1,20}$/.test(id)) throw new Error(`"${raw}" is not a Confluence page id or page URL.`);
  return id;
}

function parseAdfValue(body) {
  const v = body?.atlas_doc_format?.value;
  if (!v) return null;
  try { return typeof v === "string" ? JSON.parse(v) : v; } catch { return null; }
}

/** `confluence` adapter: { getJson(path), postJson(path, body) } on requestConfluence. */
export async function fetchPage(confluence, pageId) {
  const id = normalizePageId(pageId);
  const page = await confluence.getJson(`/wiki/api/v2/pages/${id}?body-format=atlas_doc_format`);
  let comments = [];
  try {
    const res = await confluence.getJson(`/wiki/api/v2/pages/${id}/footer-comments?body-format=atlas_doc_format&limit=${MAX_PAGE_COMMENTS}`);
    comments = res?.results ?? [];
  } catch { /* comments are optional */ }
  return { page, comments };
}

/** `customers: false` skips the model, for reports that show people only counts and titles they can already read. */
export async function buildSafePage({ page, comments }, compiled, { customers = true } = {}) {
  const s = new RedactionSession(compiled);
  const safe = {
    id: String(page.id),
    title: s.redact(page.title ?? "", "title"),
    status: page.status ?? null,
    spaceId: page.spaceId ?? null,
    version: page.version?.number ?? null,
    updated: page.version?.createdAt ?? null,
    body: s.redact(adfToText(parseAdfValue(page.body)), "body"),
    comments: comments.map((c, i) => ({ id: c.id, created: c.version?.createdAt ?? null, body: s.redact(adfToText(parseAdfValue(c.body)), `comment ${i + 1}`) })),
  };
  const blocked = Boolean(compiled?.blockOnPrivateKey && s.hasPrivateKey);
  let customerDetails = 0;
  // Confluence gives author ids, not names, so people are found by mentions and by how they introduce themselves.
  if (customers) {
  const names = [page, ...comments].flatMap((x) => mentionNames(parseAdfValue(x.body)));
  const { texts, hidden } = await hideCustomers([safe.title, safe.body, ...safe.comments.map((c) => c.body)], names);
  [safe.title, safe.body] = texts;
  safe.comments.forEach((c, i) => { c.body = texts[i + 2]; });
  customerDetails = hidden;
  }
  const authors = { title: page.authorId ?? null, body: page.version?.authorId ?? page.authorId ?? null };
  comments.forEach((c, i) => { authors[`comment ${i + 1}`] = c.version?.authorId ?? c.authorId ?? null; });
  return { safe, summary: { ...s.agentSummary(), customerDetails }, findings: s.findings, blocked, authors };
}

export function renderPageForAgent({ safe, summary, blocked }, { seen } = {}) {
  const lines = [`Confluence page ${safe.id}: ${safe.title}`, `Status: ${safe.status ?? "-"} | Version: ${safe.version ?? "-"} | Last updated: ${safe.updated ?? "-"}`];
  if (!blocked) {
    lines.push("", "Content:", safe.body || "(empty)");
    if (safe.comments.length) {
      lines.push("", `Footer comments (${safe.comments.length}):`);
      safe.comments.forEach((c, i) => lines.push(`[${i + 1}] (${c.created ?? "?"}): ${c.body}`));
    }
  }
  lines.push("", proxaNotice(summary, { blocked, seen }));
  return lines.join("\n");
}

/** CQL search; excerpts are redacted too because they can carry secrets. */
export async function searchPages(confluence, cql, limit = 10, compiled) {
  const n = Math.max(1, Math.min(Number(limit) || 10, 25));
  const q = String(cql ?? "").trim() || "type = page order by lastmodified desc";
  const res = await confluence.getJson(`/wiki/rest/api/search?cql=${encodeURIComponent(q)}&limit=${n}`);
  const rows = (res?.results ?? []).filter((r) => r.content?.id).map((r) => {
    const s = new RedactionSession(compiled);
    const title = s.redact(r.content.title ?? r.title ?? "", "title");
    const excerpt = s.redact(String(r.excerpt ?? "").replace(/@@@(end)?hl@@@/g, ""), "excerpt");
    return { id: String(r.content.id), title, excerpt, type: r.content.type, secretsInExcerpt: s.agentSummary().secretsWithheld };
  });
  const { texts } = await hideCustomers(rows.flatMap((r) => [r.title, r.excerpt]), []);
  return rows.map((r, i) => ({ ...r, title: texts[i * 2], excerpt: texts[i * 2 + 1] }));
}

/** Exposure report for Confluence: one page of recently modified pages with full bodies. */
export async function scanPages(confluence, { cursor } = {}, compiled) {
  const path = `/wiki/api/v2/pages?body-format=atlas_doc_format&limit=25&sort=-modified-date${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
  const res = await confluence.getJson(path);
  const rows = await Promise.all((res?.results ?? []).map(async (page) => {
    const v = await buildSafePage({ page, comments: [] }, compiled, { customers: false });
    return {
      id: v.safe.id, title: v.safe.title, updated: v.safe.updated, secretsWithheld: v.summary.secretsWithheld, byKind: v.summary.byKind,
      credentials: v.summary.credentials.map(({ placeholder, kind, fp, hint, fields }) => ({ placeholder, kind, fp, hint, fields })),
      sightings: sightingsFrom(v.findings, { ref: `page ${v.safe.id}`, product: "confluence", authors: v.authors }),
    };
  }));
  const next = res?._links?.next ? new URLSearchParams(res._links.next.split("?")[1] ?? "").get("cursor") : null;
  return { rows, scanned: rows.length, cursor: next, isLast: !next };
}
