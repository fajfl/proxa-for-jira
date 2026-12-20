// One resolver for every UI Kit module: Jira issue panel, Proxa exposure report (global page),
// Proxa admin page and the Confluence "What AI sees" byline action.
import { applyPreference } from "../order-preference.js";
import { ticketMasks, protect } from "../ticket-masks.js";
import resolverModule from "@forge/resolver";
import { forgeJira, forgeConfluence, isJiraAdmin } from "../platform/forge-api.js";
import { createStore, forgeKv } from "../platform/store.js";
import { compilePolicy, validatePolicy, KINDS } from "../core/policy.js";
import { redactText } from "../core/redact.js";
import * as jiraSrc from "../sources/jira.js";
import * as confSrc from "../sources/confluence.js";
import { describeMask, loadContext, recordSightings } from "../tools.js";
import * as support from "../support.js";
import { sightingsFrom } from "../core/sightings.js";

// @forge/resolver is CommonJS and this package is ESM, so the class sits one level down, on .default.
const Resolver = resolverModule.default ?? resolverModule;
const resolver = new Resolver();
const store = async () => createStore(await forgeKv());
const loadCtx = async () => loadContext({ store: await store() });
const compiled = async () => (await loadCtx()).compiled;

// The viewer can already see the item, so findings carry a masked hint (first 4 chars + length) to help them find each one.
const panelFindings = (findings, seen) => findings.map(({ field, kind, rule, placeholder, preview, fp, hint }) => ({
  field, kind, rule, placeholder, preview, fp, hint, otherPlaces: (fp && seen?.get(fp)?.otherPlaces) || 0,
}));

resolver.define("issueView", async ({ context }) => {
  const key = context?.extension?.issue?.key;
  const { policy, compiled: c } = await loadCtx();
  const data = await jiraSrc.fetchIssue(forgeJira(), key);
  const shared = await ticketMasks(await store(), data.issue);
  const view = await jiraSrc.buildSafeIssue(data, c);
  const rules = await applyPreference(await store(), context.accountId, data.issue, shared, jiraSrc.renderIssueForAgent(view));
  const seen = await recordSightings(await store(), sightingsFrom(view.findings, { ref: view.safe.key, product: "jira", authors: view.authors }), policy);
  return { key, summary: view.summary, blocked: view.blocked, findings: panelFindings(view.findings, seen), agentText: protect(jiraSrc.renderIssueForAgent(view, { seen }), rules) };
});

resolver.define("maskIssue", async ({ payload, context }) => {
  const key = context?.extension?.issue?.key;
  const policy = await compiled();
  // The rotation task has to be created first: after masking, the values it lists are gone from the issue.
  let rotation = null;
  if (payload?.withRotation) {
    rotation = await jiraSrc.createRotationTask(forgeJira(), key, policy);
    if (rotation.created) await (await store()).appendAudit({ tool: "create-rotation-task", product: "jira", via: "panel", actor: context?.accountId ?? null, target: rotation.key, title: rotation.summary, secretsWithheld: rotation.credentials, byKind: {}, write: true }).catch(() => {});
  }
  const r = await jiraSrc.maskIssue(forgeJira(), key, policy);
  await (await store()).appendAudit({ tool: "mask-issue-secrets", product: "jira", via: "panel", actor: context?.accountId ?? null, target: r.key, title: `masked: ${r.maskedFields.join(", ") || "nothing"}`, secretsWithheld: r.summary.secretsWithheld, byKind: r.summary.byKind, write: true }).catch(() => {});
  const rotated = rotation?.created ? ` Created ${rotation.key} to track rotating them.` : "";
  return { ...r, rotation, message: describeMask(r) + rotated };
});

resolver.define("createRotation", async ({ context }) => {
  const r = await jiraSrc.createRotationTask(forgeJira(), context?.extension?.issue?.key, await compiled());
  if (r.created) await (await store()).appendAudit({ tool: "create-rotation-task", product: "jira", via: "panel", actor: context?.accountId ?? null, target: r.key, title: r.summary, secretsWithheld: r.credentials, byKind: {}, write: true }).catch(() => {});
  return r;
});

// Support chat. The real ticket text lives in the panel; see support.js for what is stored.
const chatDeps = async (context) => ({ jira: forgeJira(), store: await store(), actor: context?.accountId ?? null, via: "panel" });
const issueKeyOf = (context) => context?.extension?.issue?.key;
resolver.define("chatOpen", async ({ context }) => support.openChat(await chatDeps(context), issueKeyOf(context)));
resolver.define("chatPreview", async ({ payload, context }) => support.previewChat(await chatDeps(context), payload?.chat, issueKeyOf(context), payload?.orderMask));
resolver.define("chatStart", async ({ payload, context }) => support.startChat(await chatDeps(context), issueKeyOf(context), payload?.chat, payload?.allowMcp === true));
resolver.define("chatReply", async ({ payload, context }) => support.readReply(await chatDeps(context), issueKeyOf(context), payload));
resolver.define("chatPost", async ({ payload, context }) => support.postReply(await chatDeps(context), issueKeyOf(context), payload));

// Scans feed the fingerprint index; the sightings themselves (with author ids) are not sent to the browser.
async function scanned(result, policy) {
  await recordSightings(await store(), result.rows.flatMap((r) => r.sightings), policy);
  return { ...result, rows: result.rows.map(({ sightings, ...row }) => row) };
}

resolver.define("scanJira", async ({ payload }) => {
  const { policy, compiled: c } = await loadCtx();
  return scanned(await jiraSrc.scanIssues(forgeJira(), { jql: payload?.jql, nextPageToken: payload?.nextPageToken }, c), policy);
});

resolver.define("scanConfluence", async ({ payload }) => {
  const { policy, compiled: c } = await loadCtx();
  return scanned(await confSrc.scanPages(forgeConfluence(), { cursor: payload?.cursor }, c), policy);
});

resolver.define("pageView", async ({ context }) => {
  const id = context?.extension?.content?.id;
  const { policy, compiled: c } = await loadCtx();
  const view = await confSrc.buildSafePage(await confSrc.fetchPage(forgeConfluence(), id), c);
  const seen = await recordSightings(await store(), sightingsFrom(view.findings, { ref: `page ${view.safe.id}`, product: "confluence", authors: view.authors }), policy);
  return { id: view.safe.id, title: view.safe.title, summary: view.summary, blocked: view.blocked, findings: panelFindings(view.findings, seen), agentText: confSrc.renderPageForAgent(view, { seen }) };
});

// Admin only: the policy and the AI access log. The admin page is shown only to Jira admins;
// the check here also stops anyone calling these resolvers from another module.
async function requireAdmin() {
  if (!(await isJiraAdmin())) throw new Error("Only Jira administrators can view or change Proxa settings.");
}

resolver.define("getAdmin", async () => {
  await requireAdmin();
  const s = await store();
  return { policy: await s.getPolicy(), kinds: KINDS, audit: await s.listAudit({ limit: 25 }), repeated: await s.listRepeated() };
});

resolver.define("listAudit", async ({ payload }) => {
  await requireAdmin();
  return (await store()).listAudit({ limit: 25, cursor: payload?.cursor });
});

resolver.define("savePolicy", async ({ payload, context }) => {
  await requireAdmin();
  return (await store()).setPolicy(payload?.policy, context?.accountId ?? null);
});

/** Lets an admin try a draft policy on sample text before saving it. Sample text is not stored. */
resolver.define("previewPolicy", async ({ payload }) => {
  await requireAdmin();
  const { policy, errors } = validatePolicy(payload?.policy);
  const { text, summary } = redactText(String(payload?.text ?? "").slice(0, 5000), compilePolicy(policy));
  return { text, summary, errors };
});

export const handler = resolver.getDefinitions();
