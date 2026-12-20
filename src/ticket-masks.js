import { halfWidth } from "./core/customer-chat.js";
// Shared within one Forge installation. Never return stored strings to the panel.
const MAX_SLOTS = 32;
const refFor = issue => issue.id ? 'id-' + issue.id : issue.key;
const clean = values => [...new Set((values ?? []).map(v => String(v).trim()).filter(v => v.length >= 2))];
export async function ticketMasks(store, issue, input) {
  try {
    const ref = refFor(issue);
    if (!ref) throw Error();
    const manual = new Set(), withheld = new Set();
    for (let i = 0; i <= MAX_SLOTS; i++) {
      let slot = await store.readMaskSlot(ref, i);
      if (slot == null) {
        const add = {
          manual: clean(input?.manual).filter(v => !manual.has(v) && !withheld.has(v)),
          withheld: clean(input?.withheld).filter(v => !withheld.has(v)),
        };
        if (!add.manual.length && !add.withheld.length)
          return { manual: [...manual].filter(v => !withheld.has(v)), withheld: [...withheld] };
        if (i === MAX_SLOTS || manual.size + withheld.size + add.manual.length + add.withheld.length > 200 || JSON.stringify(add).length > 8000) throw Error();
        try { await store.addMaskSlot(ref, i, add); }
        catch { /* A concurrent writer may have taken this slot. Read it before retrying. */ }
        slot = await store.readMaskSlot(ref, i);
        if (slot == null) throw Error();
      }
      if (!Array.isArray(slot.manual) || !Array.isArray(slot.withheld)) throw Error();
      for (const v of slot.manual) manual.add(v);
      for (const v of slot.withheld) withheld.add(v);
      if (manual.size + withheld.size > 200) throw Error();
    }
    throw Error();
  } catch {
    throw new Error("Cannot verify shared masks. No ticket content released. Retry from the panel.");
  }
}

// Apply last, including metadata, comments and credential hints. Never expose a rule list.
export function protect(text, rules) {
  let out = text;
  const values = [...rules.withheld, ...rules.manual].filter(v => v.length >= 2).sort((a,b) => b.length - a.length);
  for (const v of values) {
    const needle = halfWidth(v);
    if (!needle) throw Error("Invalid shared mask.");
    const normalized = halfWidth(out);
    let pos = 0, next = "", index;
    while ((index = normalized.indexOf(needle, pos)) >= 0) {
      next += out.slice(pos, index) + "[HIDDEN]";
      pos = index + needle.length;
    }
    if (pos) out = next + out.slice(pos);
  }
  return out;
}
