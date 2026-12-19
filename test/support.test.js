// The whole support flow: open the ticket, AI gets placeholders, draft comes back, support agent posts the real reply.
import test from "node:test";
import assert from "node:assert/strict";
import * as support from "../src/support.js";
import { makeDeps } from "./helpers.js";

const doc = (text) => ({ type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const ticket = (key, name, phone) => ({
  issue: { key, fields: { summary: `Refund for ${name}`, reporter: { displayName: name }, project: { projectTypeKey: "service_desk" }, description: doc(`Please call ${phone}. password: hunter2fake`) } },
  comments: [{ author: { displayName: "Sam Agent" }, body: doc("Asked billing.") }],
});
const setup = async () => {
  const deps = makeDeps({ issues: [ticket("SUP-1", "Emma Johnson", "(415) 555-0132"), ticket("SUP-2", "Noah Lee", "(628) 555-0177")] });
  const open = await support.openChat(deps, "SUP-1");
  const chat = { context: open.context, names: open.names, question: "Tell Emma the refund is on its way.", manual: [] };
  return { deps, open, chat, ...(await support.startChat(deps, "SUP-1", chat)) };
};
const REAL = ["Emma", "Johnson", "555-0132", "hunter2fake", "Sam Agent"];

test("support flow end to end", async () => {
  const { deps, open, chat, requestId, prompt } = await setup();
  assert.equal(open.isServiceDesk, true);
  for (const v of REAL) assert.ok(!prompt.includes(v), `AI saw ${v}`);
  assert.deepEqual(await support.readReply(deps, "SUP-1", { requestId, chat }), { ready: false });

  assert.match(await support.saveReplyDraft(deps, { requestId, reply: "Hi [NAME1],\n\nWe will call [PHONE1]. Ref [PHONE7]" }), /Draft saved for SUP-1/);
  const r = await support.readReply(deps, "SUP-1", { requestId, chat });
  assert.equal(r.reply, "Hi Emma Johnson,\n\nWe will call (415) 555-0132. Ref [PHONE7]");
  assert.deepEqual(r.unknown, ["[PHONE7]"]);
  assert.equal((await support.readReply(deps, "SUP-1", { requestId, chat, after: r.version })).ready, false);

  await assert.rejects(support.postReply(deps, "SUP-1", { text: r.reply }), /\[PHONE7\]/);
  await support.postReply(deps, "SUP-1", { text: "Hi Emma,\nrefund sent.", internal: true });
  const posted = deps.jira.calls.findLast(([m, p]) => m === "POST" && p.endsWith("/SUP-1/comment"))[2];
  assert.equal(posted.properties[0].value.internal, true);
  assert.match(JSON.stringify(posted.body), /Hi Emma,/);

  // Storage and access log hold no real customer data.
  const stored = JSON.stringify([...deps.kv.map]);
  for (const v of REAL) assert.ok(!stored.includes(v), `stored ${v}`);
});

test("text pasted back from another AI is restored too", async () => {
  const { deps, chat, requestId } = await setup();
  assert.equal((await support.readReply(deps, "SUP-1", { requestId, chat, pasted: "Hi [NAME2]" })).reply, "Hi Sam Agent");
});

test("a draft cannot cross tickets, people or changed text", async () => {
  const { deps, chat, requestId } = await setup();
  await support.saveReplyDraft(deps, { requestId, reply: "Hi [NAME1]" });
  await assert.rejects(support.readReply(deps, "SUP-2", { requestId, chat }), /another ticket/);
  await assert.rejects(support.readReply(deps, "SUP-1", { requestId, chat: { ...chat, names: ["Noah Lee", ...chat.names], context: `Noah Lee ${chat.context}` } }), /changed/);
  const other = { ...deps, actor: "someone-else" };
  assert.match(await support.saveReplyDraft(other, { requestId, reply: "x" }), /not found/);
  await assert.rejects(support.readReply(other, "SUP-1", { requestId, chat }), /not found/);
  assert.match(await support.saveReplyDraft(deps, { requestId: "policy", reply: "x" }), /not found/);
});

test("a ticket with a private key is not prepared for an AI", async () => {
  const deps = makeDeps({ issues: [ticket("SUP-1", "Emma Johnson", "1")], policy: { blockOnPrivateKey: true } });
  const chat = { context: "-----BEGIN RSA PRIVATE KEY-----\nMIIfakefakefake\n-----END RSA PRIVATE KEY-----", question: "help", names: [], manual: [] };
  assert.equal((await support.previewChat(deps, chat)).blocked, true);
  await assert.rejects(support.startChat(deps, "SUP-1", chat), /private key/);
});

test("asking for a change sends the current reply masked, with the same placeholders", async () => {
  const deps = makeDeps({ issues: [ticket("SUP-1", "Emma Johnson", "(415) 555-0132")] });
  const open = await support.openChat(deps, "SUP-1");
  const context = `${open.context}\nMy card is 4111 1111 1111 1111.`;
  const chat = { context, names: open.names, question: "Make it shorter.", manual: [], draft: "Hi Emma Johnson, we refunded your card ending in 1111 and will call (415) 555-0132." };
  const { requestId, prompt } = await support.startChat(deps, "SUP-1", chat);
  assert.match(prompt, /Current draft to change:\nHi \[NAME1\], we refunded your card \[CARD1\] and will call \[PHONE1\]\./);
  const r = await support.readReply(deps, "SUP-1", { requestId, chat, pasted: "Hi [NAME1], refunded to your card [CARD1]." });
  assert.equal(r.reply, "Hi Emma Johnson, refunded to your card ending in 1111.");
});

test("review suggestions stay local and one click withholds the entire selection across turns", async () => {
  const { deps } = await setup();
  const chat = { names: ["Bakery Orders"], context: "Cake inscription pulled from an older order\nCaller Farid Venn spelled out the new inscription as “Bravo, Laleh!” and says the preview looked right. The pickup slip for BA-4908 still says “Bravo, Farid!” Can the decorator check before the 14:30 pickup?", question: "Draft a reply to the customer." };
  const preview = await support.previewChat(deps, chat);
  const withheld = preview.review;
  assert.ok(withheld.some(v => v.includes("Laleh")));
  const revised = { ...chat, withheld };
  const next = await support.previewChat(deps, revised);
  assert.doesNotMatch(next.context, /Laleh/);
  assert.ok(!next.review.some(value => withheld.includes(value)));
  const {requestId, prompt} = await support.startChat(deps, "SUP-1", revised);
  assert.doesNotMatch(prompt, /Laleh/);
  const result = await support.readReply(deps, "SUP-1", { requestId, chat: revised, pasted: next.context });
  assert.doesNotMatch(result.reply, /Laleh/);
});

test("context prevents returning a PIN, passphrase or temporary access code as customer data", async () => {
  const question = "Draft a reply to the customer.";
  for (const [context, value] of [
    ["The gate PIN is 7731. Ring the doorbell.", "7731"],
    ["My new passphrase is winter orchard blue. I cannot log in.", "winter orchard blue"],
    ["臨時通關碼為 751324，請勿外流。", "751324"],
  ]) {
    const preview = await support.previewChat(makeDeps(), { context, question });
    assert.ok(!preview.context.includes(value));
    assert.ok(preview.items.some(i => i.kind === "PASSWORD" && i.comesBackAs === null));
  }
});
