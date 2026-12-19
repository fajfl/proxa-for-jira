// Turns findings into sightings for the fingerprint index: where a credential was seen and who wrote that field.
// Carries fingerprints, kinds and public hints only, never values or previews.
export function sightingsFrom(findings, { ref, product, authors = {} }) {
  const seen = new Set();
  const out = [];
  for (const f of findings) {
    if (!f.fp) continue;
    const id = `${f.fp}|${f.field}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ fp: f.fp, kind: f.kind, hint: f.hint ?? null, ref, product, field: f.field, by: authors[f.field] ?? null });
  }
  return out;
}
