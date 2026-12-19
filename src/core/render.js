// Text that agents receive. Never contains raw values or masked hints.

/** seen: optional Map fingerprint -> { otherPlaces } from the sightings index. */
export function proxaNotice(summary, options) {
  const customer = summary.customerDetails
    ? `\nProxa: ${summary.customerDetails} customer detail(s) replaced with placeholders like [NAME1] or [PHONE1]. Each stands for the same person or value within this result only. Use the placeholders as they are and never guess or ask for the real values.`
    : "";
  return credentialNotice(summary, options) + customer;
}

function credentialNotice(summary, { blocked = false, seen } = {}) {
  const lines = [];
  if (blocked) {
    lines.push("Proxa: this item contains a private key, so its content is withheld from AI agents by policy. "
      + "Tell the user which item it is and suggest the owner removes the key and rotates it.");
  } else if (!summary.secretsWithheld) {
    return "Proxa: no credentials detected in this content.";
  } else {
    lines.push(`Proxa: ${summary.secretsWithheld} secret value(s) withheld (${kindsLine(summary.byKind)}). Placeholders like [REDACTED:API_KEY#1] stand for the same value everywhere in this item. `
      + "Do not ask the user to paste these values; if a credential must be rotated or checked, name the placeholder and let the owner do it.");
  }
  const creds = summary.credentials ?? [];
  if (creds.length) {
    lines.push("Withheld credentials:");
    for (const c of creds) lines.push(`- ${credentialLine(c, seen)}`);
    if (creds.some((c) => c.fp)) lines.push("A fingerprint identifies the same credential across Jira and Confluence without revealing it.");
  }
  return lines.join("\n");
}

export function credentialLine(c, seen) {
  const parts = [`${c.placeholder} ${c.kind}`];
  if (c.hint) parts.push(`key id ${c.hint}`);
  if (c.fields?.length) parts.push(`in ${c.fields.join(", ")}`);
  if (c.fp) parts.push(`fingerprint fp:${c.fp}`);
  const other = c.fp && seen?.get(c.fp)?.otherPlaces;
  if (other) parts.push(`also found in ${other} other place(s) on this site`);
  return parts.join(", ");
}

export function kindsLine(byKind) {
  return Object.entries(byKind).map(([k, n]) => `${n} ${k}`).join(", ");
}
