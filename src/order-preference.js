import { halfWidth } from "./core/customer-chat.js";

// Only approved categories are stored. Never save a sample order in preferences.
export function ordersIn(text) {
  const refs = /(?:\b(?:order|purchase)(?:[ -]+(?:number|reference|ref|id|no\.?))?|訂單(?:號碼|編號|號)?|订单(?:号码|编号|号)?)\s*(?:is\s+|為|是)?[:：#＃-]?\s*([A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)*)(?![A-Za-z0-9_-])/gi;
  return [...new Set([...halfWidth(text).matchAll(refs)].map(m => m[1]).filter(v => v.length >= 3 && /[0-9]/.test(v)))];
}
import { labels } from "./core/preferences.js";

function matchedValues(text, categories) {
  const t = halfWidth(text);
  const values = categories.includes("order") ? ordersIn(t) : [];
  const refs = {
    tracking: /(?:物流單號|物流单号|追蹤碼|運單號|\b(?:tracking|waybill)\b(?:[ -]+(?:number|no\.?|id|code))?)[ \t]*(?:is\s+|為|是)?[:：#-]?[ \t]*([a-z0-9]+(?:[-_][a-z0-9]+)*)/gi,
    batch: /(?:批號|批号|\b(?:batch|lot)\b(?:[ -]+(?:number|no\.?|id))?)[ \t]*(?:is\s+|為|是)?[:：#-]?[ \t]*([a-z0-9]+(?:[-_][a-z0-9]+)*)/gi,
    invoice: /(?:發票號碼|发票号码|發票號|发票号|\binvoice\b(?:[ -]+(?:number|no\.?|id))?)[ \t]*(?:is\s+|為|是)?[:：#-]?[ \t]*([a-z0-9]+(?:[-_][a-z0-9]+)*)/gi,
  };
  for (const [id, pattern] of Object.entries(refs)) {
    if (categories.includes(id)) for (const m of t.matchAll(pattern)) if (/\d/.test(m[1])) values.push(m[1]);
  }
  if (categories.includes("refund")) {
    const re = /(?:退款|\brefund(?: amount)?\b)[ \t]*(?:金額|金额|為|为|是|is|of)?[ \t]*[:：=]?[ \t]*((?:(?:USD|TWD|EUR|NT\$|US\$|[$€£¥])[ \t]*)?\d+(?:,\d{3})*(?:\.\d+)?(?:[ \t]*(?:元|萬|万|USD|TWD|EUR))?)/gi;
    for (const m of t.matchAll(re)) values.push(m[1]);
  }
  if (categories.includes("quote")) {
    const re = /(?:報價|报价|\b(?:quote|quotation|supplier price|vendor price)\b)[ \t]*(?:金額|金额|為|为|是|is|of)?[ \t]*[:：=]?[ \t]*((?:(?:USD|TWD|EUR|NT\$|US\$|[$€£¥])[ \t]*)?\d[\d,]*(?:\.\d+)?(?:[ \t]*(?:元|萬|万|USD|TWD|EUR))?)/gi;
    for (const m of t.matchAll(re)) values.push(m[1]);
  }
  if (categories.includes("project")) {
    const re = /(?:專案(?:代號|代碼|編號)|项目(?:代号|代码|编号)|\bproject[ -](?:code|codename|id)\b)[ \t]*(?:為|为|是|is\b)?[ \t]*[:：=#]?[ \t]*([a-z0-9]+(?:[-_.][a-z0-9]+)*|[\u4e00-\u9fff]{2,12})/gi;
    for (const m of t.matchAll(re)) values.push(m[1]);
  }
  return [...new Set(values.filter(v => v.length >= 2))];
}

export async function applyPreference(store, actor, issue, rules, text, choice) {
  const project = issue.key.split("-")[0];
  const suggested = ordersIn(text).some(v => rules.manual.some(raw => halfWidth(raw) === v));
  let categories = actor ? await store.readCategories(actor, project) : [];
  if (choice !== undefined) {
    if (!actor) throw Error("Sign in to change personal masks.");
    if (typeof choice === "boolean") {
      if (choice && !suggested) throw Error("Choose a labeled order number first.");
      categories = choice ? [...new Set([...categories, "order"])] : categories.filter(c => c !== "order");
    } else {
      if (!Array.isArray(choice) || choice.some(c => typeof c !== "string" || !Object.hasOwn(labels,c))) throw Error("Unsupported masking preference.");
      categories = [...new Set(choice)];
    }
    await store.setCategories(actor, project, categories);
  }
  const values = matchedValues(text, categories);
  return { ...rules, categories, suggested: !!actor && suggested, enabled: categories.includes("order"), matched: values.length,
    manual: [...new Set([...rules.manual, ...values])] };
}
