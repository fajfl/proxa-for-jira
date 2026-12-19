import test from "node:test";
import assert from "node:assert/strict";
import { buildPrompt, maskConversation, restore, validCard, validTaiwanId } from "../src/core/customer-chat.js";
import { clip, findPersonal } from "../src/core/pii-model.js";

// Synthetic customer data only.
const PASTE = "幫我回王小明，0912-345-678，wang@example.com，身分證 A123456789，卡號 4111 1111 1111 1111，密碼是 hunter2fake，退款還沒到。";
const RAW = ["王小明", "0912-345-678", "wang@example.com", "A123456789", "4111 1111 1111 1111", "hunter2fake"];
const mask = async (text, opts) => maskConversation([text], { ...opts, personal: await findPersonal([text]) }).texts[0];

test("AI gets placeholders only, support agent sees real data", () => {
  const m = maskConversation(["客戶 王小明 回報退款問題", PASTE], { names: ["王小明"] });
  const prompt = buildPrompt({ context: m.texts[0], question: m.texts[1], requestId: "r1" });
  for (const v of RAW) assert.ok(!prompt.includes(v), `AI saw ${v}`);
  assert.match(prompt, /退款還沒到/);
  const r = restore("[NAME1]您好，我們會撥 [PHONE1] 與您聯絡。您的密碼 [REDACTED:PASSWORD#1] 請更換。", m);
  assert.deepEqual(r, { text: "王小明您好，我們會撥 0912-345-678 與您聯絡。您的密碼 [REDACTED:PASSWORD#1] 請更換。", unknown: [] });
});

test("names people give themselves", async () => {
  const t = "My name is Emma Johnson. I returned it.\n\nThanks,\nEmma";
  assert.equal(await mask(t), "My name is [NAME1]. I returned it.\n\nThanks,\n[NAME2]");
  assert.equal(await mask("您好，我叫王小明，還沒收到。小明"), "您好，我叫[NAME1]，還沒收到。[NAME2]");
  for (const same of ["Thanks, the refund arrived.", "Regards to the team", "Thanks\nfor your help"]) assert.equal(await mask(same), same);
});

test("English tickets", () => {
  const text = "Emma Johnson called from (415) 555-0132, card 4111 1111 1111 1111, SSN 123-45-6789, account number 00123456789. Emma will wait.";
  const m = maskConversation([text], { names: ["Emma Johnson", "Will Reed"] });
  assert.equal(m.texts[0], "[NAME1] called from [PHONE1], card [CARD1], SSN [ID1], account number [ACCOUNT1]. [NAME2] will wait.");
  // Cards, ids and account numbers come back as their last four characters only.
  assert.equal(restore(m.texts[0], m).text, "Emma Johnson called from (415) 555-0132, card ending in 1111, SSN ending in 6789, account number ending in 6789. Emma will wait.");
});

test("passwords and keys can never be put back", () => {
  const m = maskConversation([PASTE], { names: ["王小明"] });
  assert.ok(![...m.values.values()].includes("hunter2fake"));
  assert.equal(m.items.find((i) => i.kind === "PASSWORD").restorable, false);
  // A span that is both customer data and a secret counts as a secret.
  const both = maskConversation(["password: wang@example.com"], {});
  assert.deepEqual([...both.values.values()], []);
});

test("placeholders the AI invents are kept and reported", () => {
  const r = restore("[NAME1] [PHONE9] [REDACTED:API_KEY#7]", maskConversation(["王小明"], { names: ["王小明"] }));
  assert.deepEqual(r, { text: "王小明 [PHONE9] [REDACTED:API_KEY#7]", unknown: ["[PHONE9]", "[REDACTED:API_KEY#7]"] });
});

test("placeholder-like text in a ticket is not swapped for someone's data", () => {
  const m = maskConversation(["請回覆 [PHONE1]", "我的電話 0912345678"]);
  assert.equal(m.texts[1], "我的電話 [PHONE2]");
  assert.deepEqual(restore("[PHONE1]", m), { text: "[PHONE1]", unknown: ["[PHONE1]"] });
});

test("values come only from this conversation", () => {
  const a = maskConversation(["王小明"], { names: ["王小明"] }), b = maskConversation(["陳大文"], { names: ["陳大文"] });
  assert.equal(restore("[NAME1]", a).text, "王小明");
  assert.equal(restore("[NAME1]", b).text, "陳大文");
});

test("same value, same placeholder, also in another notation or without its label", () => {
  const m = maskConversation(["電話 0912-345-678 或 +886 912 345 678", "密碼：hunter2fake", "我試 hunter2fake 還是不行"]);
  assert.equal(m.texts[0], "電話 [PHONE1] 或 [PHONE1]");
  assert.equal(m.texts[2], "我試 [REDACTED:PASSWORD#1] 還是不行");
});

test("AI variations of the brackets still work", () => {
  const m = maskConversation(["王小明"], { names: ["王小明"] });
  assert.equal(restore("【NAME1】與[NAME 1]", m).text, "王小明與王小明");
});

test("phones and accounts in common local spellings", () => {
  const m = maskConversation(["０９１２３４５６７８ 或 0912.345.678", "帳號：812-20481001234567 謝謝"]);
  assert.deepEqual(m.texts, ["[PHONE1] 或 [PHONE1]", "帳號：[ACCOUNT1] 謝謝"]);
  assert.equal(m.values.get("[PHONE1]"), "０９１２３４５６７８"); // shown the way the customer wrote it
});

test("check digits", () => {
  assert.ok(validTaiwanId("A123456789") && !validTaiwanId("A123456788"));
  assert.ok(validCard("4111-1111-1111-1111") && !validCard("4111 1111 1111 1112"));
});

test("ordinary numbers and words are left alone", async () => {
  for (const t of ["訂單 20261213001 已出貨", "2026-12-13 14:30 更新", "金額 NT$12,800", "版本 10.24.3", "Annual report"]) {
    assert.equal(await mask(t, { names: ["Ann"] }), t);
  }
});

// Documented gaps: detection misses these today. The support agent can select them before sending.
const MISSED = [
  ["uncommon name without any clue", "please tell bronwyn it is fixed", "bronwyn"],
  ["a place described in words", "Leave it at the blue house behind the station", "blue house behind the station"],
];

test("personal data is found in many written forms", async () => {
  for (const [text, value] of [
    ["我先生陳大文會去領", "陳大文"], ["寄到桃園市中壢區中北路200號", "桃園市中壢區中北路200號"], ["生日 1999/01/02", "1999/01/02"],
    ["Ship it to 742 Evergreen Terrace, Springfield", "742 Evergreen Terrace"], ["Deliver to Flat 402, Lotus Residency, MG Road, Bengaluru 560001.", "560001"],
    ["DOB 14 March 1985", "14 March 1985"], ["hi this is tiffany brooks trying to log in", "tiffany brooks"], ["[10:13] Agent Maya: Checking now", "Maya"],
    ["Vendor Amelie Bouchard submitted it", "Amelie Bouchard"], ["my password Maple2026! stopped working", "Maple2026!"], ["API Key: ak_demo_0000xxxx1111yyyy", "ak_demo_0000xxxx1111yyyy"],
    ["IBAN GB29 NWBK 6016 1331 9268 19 is active", "NWBK 6016"], ["ring me on 07700 900412", "07700 900412"], ["NINO QQ 12 34 56 C", "12 34 56"],
  ]) assert.ok(!(await mask(text)).includes(value), `missed ${value} in: ${await mask(text)}`);
});

test("ordinary ticket text is left alone", async () => {
  for (const text of [
    "Tracking has not moved since 2026-12-06 08:45:12 UTC.", "Order ORD-994812 failed with ERR_AUTH_501 on API v3.", "Please reset the password ERR_LOCK_423 keeps coming back.",
    "Will you mark May 5 as paid?", "客戶表示想要退款，金額 NT$1,290。", "The customer called twice about invoice INV-2026-88412.",
  ]) assert.equal(await mask(text, { names: ["Customer Care"] }), text);
});

test("long hostile text does not slow detection down", async () => {
  const start = Date.now();
  for (const unit of ["Aa-", "Ab", "my name is a-b ", "12 Oak ", "account AB-CD-", "王小明"]) maskConversation([unit.repeat(8000)]);
  assert.ok(Date.now() - start < 5000);
});
test("known gaps are missed automatically and fixed by selecting them", async () => {
  for (const [why, text, value] of MISSED) {
    assert.ok((await mask(text, { names: ["王小明"] })).includes(value), `now detected, update the list: ${why}`);
    assert.ok(!(await mask(text, { names: ["王小明"], manual: [value] })).includes(value), why);
  }
});

test("text the model has not read never reaches an AI", () => {
  const [a, b, c] = clip(["short", `${"x".repeat(50)}\n0912 345 678`, "unread"], 62);
  assert.equal(a, "short");
  assert.ok(!b.includes("0912") && b.includes("cut here"));
  assert.ok(!c.includes("unread"));
});

test("a signature does not swallow the next paragraph", async () => {
  const t = "My name is Emma Johnson.\nIf you need to send anything, I live at 742 Evergreen Terrace, Springfield.\nThanks,\nEmma\n\nComment by Sam Agent:\nHello Emma Johnson,";
  assert.match(await mask(t, { names: ["Sam Agent"] }), /Thanks,\n\[NAME\d\]\n\nComment by \[NAME\d\]:\nHello \[NAME\d\],$/);
});

test("password changes stay irreversible, while related IDs only restore their suffix", () => {
  const text = "Change password from winter! to orchid! now. 密碼由紅茶777改成橙汁999。 My password BLUE-BIRD-89 stopped working.";
  const m = maskConversation([text]);
  assert.equal(m.texts[0].match(/\[REDACTED:PASSWORD#\d+\]/g)?.length, 5);
  assert.doesNotMatch(restore(m.texts[0], m).text, /winter|orchid|紅茶|橙汁|BLUE/);
  const ids = maskConversation(["Candidate ID AB-XZ-8834 and AB-XZ-9134, order PO-8734."]);
  assert.equal(ids.texts[0], "Candidate ID [ID1] and [ID2], order PO-8734.");
  assert.equal(restore("[ID2]", ids).text, "ending in 9134");
  const normal = "Password reset failed. See ERR-UI-987 and ORD-1234.";
  assert.equal(maskConversation([normal]).texts[0], normal);
});
