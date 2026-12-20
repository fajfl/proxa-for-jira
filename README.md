# Proxa for Jira

**Draft replies with AI while keeping detected sensitive details out of the prompt.**

Support tickets are full of names, phone numbers, cards, addresses and sometimes passwords. Proxa is a Forge app that lets any AI
draft the answer from placeholders such as `[NAME1]` and `[CARD1]`, puts the real details back in Jira, and waits for a person to
confirm before anything is posted.

## The flow

1. **Preview** the masked ticket in the Proxa panel. Switch to the original to check for missed details.
2. **Hide it** saves a selection for that issue. Future reads through Proxa in the same installation apply the mask, including MCP reads by another user. Jira retains the original.
3. **Choose a draft path.** On protected tickets, prepare a masked copy for manual paste or choose **Use MCP draft return**. Copy the masked prompt and request ID to an assistant without independent Jira access. Ask Rovo is available only on eligible, unprotected tickets.
4. **Review** the draft in Jira. The panel restores names and limits cards, IDs and accounts to their last four characters. Detected passwords and keys stay hidden. Only a human can confirm posting in the panel.

## Try the second read

Use a fictional issue titled `Refund for order 48213 has not arrived`. Read it with `proxa-get-safe-issue`, then select **Hide it** for `48213` in the Jira panel. Read the same issue again through Proxa. The MCP summary now shows `[HIDDEN]`. The panel can use a restorable placeholder such as `[OTHER1]` for review. The MCP tools cannot reverse it.

Under **My masking preferences**, try `Hide order numbers, but keep refunds`. Confirm the suggested category to apply it to your future tickets in this project. Seven categories support labeled formats in English and Chinese. A keep instruction never removes an existing mask. Turning off a personal default leaves ticket-specific masks in place.

## Surfaces

| Module | What it does |
|---|---|
| `jira:issuePanel` "private AI replies" | The flow above. |
| `rovo:mcp` "Proxa safe context" | `proxa-get-safe-issue`, `proxa-search-safe-issues`, `proxa-get-safe-page`, `proxa-search-safe-pages`, `proxa-redact-text` mask detected sensitive values. `proxa-save-reply-draft` hands a draft back to the panel. No tool turns a placeholder back into a value. |
| `rovo:agent` + `rovo:skill` | "Proxa Safe Triage" and the reusable skill `proxa-safe-context` work through the same tools. |
| `jira:issuePanel` "what AI agents see" | Pasted credentials, with masking in place and a rotation task. |
| `jira:globalPage` | Exposure report: scan a JQL query or recent Confluence pages for credentials. |
| `jira:adminPage` | AI access log, repeated credentials, redaction policy. |
| `confluence:contentAction` | "What AI agents see" for a Confluence page. |

## What is stored

Forge storage only, no egress. For a reply: a request id, the ticket key, the account id, a hash of the masked text and the AI's draft
with placeholders, for one day. The map between placeholders and people is rebuilt from the ticket each time and never stored or logged.
Credential tracking stores keyed fingerprints, places and dates. Separately, **Hide it** and **Hide suggestions** save selected text in Forge secret storage by issue. These selections have no automatic expiry or in-app removal. Use fictional data for the demo. Personal preferences store category IDs, account ID and update time, without the instruction or example.
The AI access log keeps the user's account id, tool, ticket and counts (90 days by default, 1 to 365). Once a week Proxa reports the account ids it stores to Atlassian and erases closed accounts. Full policy: [docs/PRIVACY.md](docs/PRIVACY.md).


## How a reply moves through Proxa

![Masked ticket preview in Jira](media/02-Preview.jpg)

Jira ticket → Forge detection and manual review → masked prompt → draft → Jira review → human confirmation

The panel rebuilds the mapping from the original ticket. The AI can draft a response without needing a tool to look up the customer behind a placeholder.

## Layout

```
manifest.yml                 all Forge modules
src/support.js               reply flow: open, preview, start, draft, restore, post
src/core/customer-chat.js    placeholders: mask a conversation, restore an answer, build the prompt
src/core/pii-model.js        finds people and addresses with a 15 MB model that runs inside the Forge function
src/core/people.js           personal details with a fixed format or a label, and the forms of a known name
models/pii-large/            the model: newmean-pii-large, Apache-2.0, powered by newmean.ai (see NOTICE)
src/core/                    credential detector, redaction, ADF, policy, fingerprints
src/sources/                 Jira and Confluence: fetch, safe views, search, scan, mask, rotation task
src/tools.js, src/handlers.js  tools shared by MCP, agent and skill
src/resolvers/index.js       resolver for the UI Kit modules
src/frontend/                panels, report, admin page, Confluence page action
skills/proxa-safe-context/   Rovo skill (SKILL.md)
test/                        node:test suite, fictional data only
```

## Develop

```bash
npm ci
npm test
forge register && forge deploy
forge install --product jira --site <site> && forge install --product confluence --site <site>
```

## Limits

- Proxa protects what goes through Proxa. AI features that read Jira directly still see the original ticket.
- Detection can miss things: some first names used alone, places described in words, passwords that nothing marks as one.
  In the panel a person reviews the AI's version before it leaves. An AI reading through MCP has no such check.
- One call reads up to 16,000 characters. Longer text is cut before it reaches an AI, and says so.
- Masking a credential never replaces rotating it: Jira keeps old versions in the issue history.
- `rovo:mcp` and `rovo:skill` are Preview Forge features.
