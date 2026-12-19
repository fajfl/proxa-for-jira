# Proxa for Jira: Privacy Policy

Last updated: 16 December 2026

Proxa for Jira is made by an individual developer. It replaces customer details and credentials in Jira and Confluence content with placeholders before an AI reads it.

## Where data is processed
Proxa runs entirely on Atlassian Forge. It has no servers of its own and sends no data to the developer or to any outside service. The model that finds names runs inside the app.

## What Proxa reads
Jira issues, comments and Confluence pages that the signed-in user may already see, when that user or their AI tool asks for them.

## What Proxa stores
Everything is kept in Forge storage for your installation.

| Data | Kept for |
|---|---|
| Reply request: issue key, the user's Atlassian account ID, a hash of the masked text, and the AI's draft as it was received | 1 day |
| AI access log: the user's account ID, time, tool, issue key or page ID, masked title, search query, counts | 90 days by default; an admin can choose 1 to 365 |
| Credential records: a keyed fingerprint, type, location, date, the author of the content and, for AWS access keys only, the key ID | Same as the log |
| Settings: your redaction policy and the account ID of the admin who last changed it | Until uninstalled |

Proxa does not store the list that links placeholders to real people, and does not store passwords or secret keys. Detection can miss details, so a masked title, a search query or a draft may still contain personal data.

## AI tools
Proxa does not choose or run the AI. If you use Rovo or connect another AI tool, that provider receives the masked text under its own terms. Users should check the text before sharing it.

## Deletion
Expired records are deleted automatically. Once a week, Proxa reports the account IDs it stores to Atlassian and erases those of closed accounts. After you uninstall Proxa, Atlassian deletes its stored data under the Forge data policy.
