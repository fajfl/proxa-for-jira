# Proxa for Jira

**Draft replies with AI while keeping detected sensitive details out of the prompt.**

Support tickets are full of names, phone numbers, cards, addresses and sometimes passwords. Proxa is a Forge app that lets any AI
draft the answer from placeholders such as `[NAME1]` and `[CARD1]`, puts the real details back in Jira, and waits for a person to
confirm before anything is posted.

## The flow

1. **Preview:** the panel "Proxa - private AI replies" shows the real ticket and the AI's version side by side with one switch.
   Anything detection missed can be hidden by hand.
2. **Draft:** Ask Rovo, an MCP client, or copy the text into another AI.
3. **Restore:** real details return. Passwords and keys never do. Cards, IDs and accounts return as their last four characters.
4. **Change or send:** ask for another round, or confirm and post as a reply or an internal note.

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
For credentials: keyed fingerprints (HMAC-SHA256), places and dates, never values.
The AI access log keeps the user's account id, tool, ticket and counts (90 days by default, 1 to 365). Once a week Proxa reports the account ids it stores to Atlassian and erases closed accounts. Full policy: [docs/PRIVACY.md](docs/PRIVACY.md).


## How a reply moves through Proxa

![Masked ticket preview in Jira](media/02-Preview.jpg)

Jira ticket → Forge detection and manual review → masked prompt → MCP or Rovo draft → Jira review → human confirmation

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
