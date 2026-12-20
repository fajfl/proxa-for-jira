// Shared UI vocabulary. Only confirmed category IDs cross the bridge.
export const labels = {
  order: "Order numbers",
  quote: "Supplier quote amounts",
  project: "Internal project codes",
  tracking: "Tracking numbers",
  refund: "Refund amounts",
  batch: "Batch numbers",
  invoice: "Invoice numbers",
};
export function suggestCategories(input) {
  const parts = input.trim().toLowerCase().replace(/[。.!！]+$/, "").split(/\s*[,，;；]?\s*(?:但保留|保留|\b(?:but\s+)?keep\b)\s*/);
  if (parts.length > 2) return [];
  const text = parts[0];
  if (!text || /不要|不用|除了|排除|保留|取消|別|别|不遮|不隱藏|不隐藏|\b(?:not|except|keep|never|without|disable|remove|exclude|unless|don't|dont)\b/.test(text)) return [];
  const ids = [];
  if (/訂單|订单|\border(?:s| numbers?| ids?)?\b/.test(text)) ids.push("order");
  if (/報價|报价|\b(?:quotes?|quotations?|vendor pricing|supplier pricing)\b/.test(text)) ids.push("quote");
  if (/專案代[號码碼]|项目代[号碼码]|项目编号|專案編號|\bproject (?:codes?|ids?|codenames?)\b/.test(text)) ids.push("project");
  if (/物流單號|物流单号|追蹤碼|運單號|\b(?:tracking|waybill) (?:numbers?|ids?|codes?)\b/.test(text)) ids.push("tracking");
  if (/退款|\brefunds?\b/.test(text)) ids.push("refund");
  if (/批號|批号|\b(?:batch|lot) (?:numbers?|ids?)\b/.test(text)) ids.push("batch");
  if (/發票號|发票号|\binvoice (?:numbers?|ids?)\b/.test(text)) ids.push("invoice");
  if (parts.length === 2) {
    if (!parts[1] || /遮|隱藏|隐藏|\b(?:hide|mask|redact)\b/.test(parts[1])) return [];
    const preserve = suggestCategories(parts[1]);
    if (!preserve.length || preserve.some(id => ids.includes(id))) return [];
  }
  return ids;
}
