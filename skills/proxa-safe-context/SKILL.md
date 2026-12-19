---
name: proxa-safe-context
description: Read Jira issues and Confluence pages through Proxa so passwords, keys and customer details are replaced with placeholders before the model sees them. Use it whenever a user asks to summarize, triage or search Jira or Confluence content, check a draft for secrets, or clean up a leaked credential.
allowed-tools: proxa-get-safe-issue proxa-search-safe-issues proxa-get-safe-page proxa-search-safe-pages proxa-redact-text proxa-mask-issue-secrets proxa-create-rotation-task proxa-save-reply-draft
---

# Proxa safe context

Proxa gives you Jira and Confluence content with every credential replaced by a placeholder such as
`[REDACTED:API_KEY#1]`. The same value always gets the same placeholder inside one item, so you can still say
"the key in the description is the same one pasted in comment 2".

## Which action to use

- One Jira issue (key like DEV-128 or an issue URL): `proxa-get-safe-issue`.
- Find issues (JQL): `proxa-search-safe-issues`. Rows end with how many secrets Proxa withheld and their types.
- One Confluence page (page id or page URL): `proxa-get-safe-page`.
- Find pages (CQL): `proxa-search-safe-pages`.
- Before suggesting any comment, reply or snippet that might carry a credential: `proxa-redact-text`, then use its output.
- Clean up an issue: `proxa-mask-issue-secrets` (edits the issue) and `proxa-create-rotation-task` (creates a Jira task).
  Only use these after the user asks for that exact issue to be cleaned up. Say what will change first.
  Create the rotation task before masking: once an issue is masked, Proxa no longer sees the values it needs to list.
- Draft a customer reply from a prompt that has a Proxa request id: write it with the placeholders (`[NAME1]`, `[PHONE1]`)
  unchanged, use only the text in the prompt, then call `proxa-save-reply-draft`. A person reviews and posts it.

Always read through these actions rather than any other Jira or Confluence tool, so the content you see is redacted.

## How to read the results

- A placeholder is not missing data. Refer to it by name ("rotate [REDACTED:CLOUD_KEY#1]").
- Customer details come back as `[NAME1]`, `[PHONE1]`, `[EMAIL1]`, `[ID1]`, `[CARD1]` or `[ACCOUNT1]`. They are numbered per
  result, so `[NAME1]` in one issue is not `[NAME1]` in another. Never ask the user who is behind one.
- "Withheld credentials" lists each placeholder with its fingerprint (`fp:…`). The same fingerprint means the same
  value, across items too. "also found in N other place(s) on this site" means it was pasted elsewhere: say so and
  recommend rotating it once and cleaning every place. A `key id AKIA…` hint is the public part of an AWS key and fine to quote.
- Never ask the user to paste, reveal or confirm a value Proxa withheld, and never try to reconstruct one.
- If the result says the item contains a private key and its content is withheld, tell the user which item it is and
  recommend the owner removes and rotates the key. Do not try to read it another way.
- Masking does not make a credential safe: Jira keeps old versions in the issue history. Always recommend rotation.

## Errors

- "not a Jira issue key" or "not a Confluence page id": ask the user for the key, id or URL.
- "Not found ... or you do not have permission": Proxa reads with the user's own permissions; say so plainly.
- "Could not update": the user lacks edit permission on that field; list what was and was not masked.
