// Forge function handlers referenced by manifest.yml (rovo:mcp tools and rovo:agent actions).
import { privacy } from "@forge/api";
import { forgeJira, forgeConfluence } from "./platform/forge-api.js";
import { createStore, forgeKv } from "./platform/store.js";
import * as tools from "./tools.js";
import * as support from "./support.js";

async function deps(context, via) {
  return { jira: forgeJira(), confluence: forgeConfluence(), store: createStore(await forgeKv()), actor: context?.principal?.accountId ?? null, via };
}
// Rovo passes the action inputs as the payload and invocation details in context.
const VIA = "rovo";

export const getSafeIssue = async (payload, context) => tools.getSafeIssue(await deps(context, VIA), payload);
export const searchSafeIssues = async (payload, context) => tools.searchSafeIssues(await deps(context, VIA), payload);
export const getSafePage = async (payload, context) => tools.getSafePage(await deps(context, VIA), payload);
export const searchSafePages = async (payload, context) => tools.searchSafePages(await deps(context, VIA), payload);
export const redactText = async (payload, context) => tools.redactTextTool(await deps(context, VIA), payload);
export const maskIssueSecrets = async (payload, context) => tools.maskIssueSecrets(await deps(context, VIA), payload);
export const createRotationTask = async (payload, context) => tools.createRotationTaskTool(await deps(context, VIA), payload);
export const saveReplyDraft = async (payload, context) => support.saveReplyDraft(await deps(context, VIA), payload);

// Scheduled weekly (manifest scheduledTrigger): report stored account IDs, erase closed ones.
export const weeklyPrivacy = async () => {
  const r = await createStore(await forgeKv()).forgetClosedAccounts(privacy.reportPersonalData);
  console.log(`weekly privacy: reported ${r.reported} accounts, erased ${r.erased}`); // counts only, never IDs
  return r;
};
