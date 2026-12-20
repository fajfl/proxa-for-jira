import test from "node:test";
import assert from "node:assert/strict";
import { makeDeps } from "./helpers.js";
import { previewChat, startChat } from "../src/support.js";
import { getSafeIssue, searchSafeIssues } from "../src/tools.js";
const context = "Refund for order 48213 has not arrived";
const chat = { context, question: "Draft a reply", manual: ["48213"] };
function setup(){
  return makeDeps({issues:["SUP-1","SUP-2"].map((key,i)=>({issue:{key,id:String(i+10),fields:{summary:context,labels:["48213"],description:"Order 48213"}},comments:[]}))});
}
test("Hide it protects panel, Rovo and MCP across users without editing the ticket", async () => {
  const d=setup();
  assert.match(await getSafeIssue(d,{issueKey:"SUP-1"}),/48213/);
  const preview=await previewChat(d,chat,"SUP-1");
  assert.equal(preview.protectedTicket,true);
  assert.match(preview.context,/OTHER1/);
  for(const via of ["mcp","rovo"]){
    const user={...d,via,actor:"second"};
    const r=await startChat(user,"SUP-1",{...chat,manual:[]});
    assert.equal(r.protectedTicket,true);
    assert.doesNotMatch(r.prompt,/48213/);
    assert.doesNotMatch(await getSafeIssue(user,{issueKey:"SUP-1"}),/48213/);
    const rows=await searchSafeIssues(user,{});
    assert.doesNotMatch(rows.split("\n")[0],/48213/);
    assert.match(rows.split("\n")[1],/48213/);
  }
  assert.equal(d.jira.byKey["SUP-1"].issue.fields.summary,context);
  d.kv.getSecret=async()=>{throw Error("unavailable")};
  assert.match(await searchSafeIssues(d,{}),/Cannot verify/);
  await assert.rejects(startChat(d,"SUP-1",chat),/Cannot verify/);
});
test("concurrent edits keep both rules",async()=>{
 const d=setup();
 await Promise.all(["48213","Refund"].map(v=>previewChat(d,{...chat,manual:[v]},"SUP-1")));
 assert.doesNotMatch(await getSafeIssue(d,{issueKey:"SUP-1"}),/48213|Refund/);
});
test("a failed save cannot confirm a preview or expose the selected text in an error",async()=>{
 const d=setup();
 d.kv.setSecret=async()=>{throw Error("48213")};
 await assert.rejects(previewChat(d,chat,"SUP-1"),e=> /Cannot verify/.test(e.message) && !e.message.includes("48213"));
});
test("shared masks cover embedded references and full-width digits after reopening",async()=>{
 const d=setup();
 await previewChat(d,chat,"SUP-1");
 d.jira.byKey["SUP-1"].issue.fields.summary="ABC４８２１３X";
 const fresh={question:"Draft a reply",context:"ABC48213X"};
 assert.doesNotMatch((await startChat(d,"SUP-1",fresh)).prompt,/48213/);
 assert.doesNotMatch(await getSafeIssue(d,{issueKey:"SUP-1"}),/４８２１３/);
});
test("personal order preference is explicit, reversible and scoped to the user and project",async()=>{
 const d=setup();
 const next={context:"Refund for order 73921. Amount USD 35000.",question:"Draft a reply"};
 d.jira.byKey["SUP-2"].issue.fields.summary=next.context;
 const first=await previewChat(d,chat,"SUP-1");
 assert.ok(first.suggestOrderMask && !first.orderMask);
 assert.match((await startChat(d,"SUP-2",next)).prompt,/73921/);
 await previewChat(d,chat,"SUP-1",true);
 const result=await startChat(d,"SUP-2",next);
 assert.match(result.prompt,/35000/);
 assert.doesNotMatch(result.prompt,/73921|Request id|proxa-save-reply-draft/);
 const {readReply}=await import("../src/support.js");
 const restored=await readReply(d,"SUP-2",{chat:next,requestId:result.requestId,pasted:"I will check order [OTHER1]."});
 assert.match(restored.reply,/73921/);
 assert.doesNotMatch(await getSafeIssue(d,{issueKey:"SUP-2"}),/73921/);
 assert.doesNotMatch(await searchSafeIssues(d,{}),/73921/);
 assert.match(await getSafeIssue({...d,actor:"second"},{issueKey:"SUP-2"}),/73921/);
 assert.deepEqual(await d.store.readCategories(d.actor,"OTHER"),[]);
 assert.doesNotMatch((await startChat(d,"SUP-2",{...next,context:"訂單編號：73921"})).prompt,/73921/);
 await previewChat(d,next,"SUP-2",false);
 assert.match((await startChat(d,"SUP-2",next)).prompt,/73921/);
 assert.doesNotMatch(await getSafeIssue(d,{issueKey:"SUP-1"}),/48213/);
});
test("protected requests default to copy only, with explicit MCP draft return",async()=>{
 const d=setup();
 await previewChat(d,chat,"SUP-1");
 const {saveReplyDraft,readReply}=await import("../src/support.js");
 const plain=await startChat(d,"SUP-1",chat);
 assert.match(await saveReplyDraft(d,{requestId:plain.requestId,reply:"test"}),/Nothing was saved/);
 const mcp=await startChat(d,"SUP-1",chat,true);
 assert.match(mcp.prompt,/proxa-save-reply-draft/);
 assert.doesNotMatch(mcp.prompt,/48213/);
 const reply=await saveReplyDraft(d,{requestId:mcp.requestId,reply:"Checking [OTHER1]"});
 assert.match(reply,/Draft saved/);
 assert.doesNotMatch(reply,/SUP-1|48213/);
 assert.equal((await readReply(d,"SUP-1",{chat,requestId:mcp.requestId})).reply,"Checking 48213");
});
import { suggestCategories } from "../src/core/preferences.js";
test("personal preference confirmation saves categories only and applies across Proxa tools", async()=>{
 const d=setup();
 const instruction="以後幫我隱藏所有供應商的報價和內部專案代號";
 const ids=suggestCategories(instruction);
 assert.deepEqual(ids,["quote","project"]);
 assert.deepEqual(suggestCategories("Keep project codes but hide vendor quotes"),[]);
 assert.deepEqual(suggestCategories("Hide supplier quotes and project codes"),ids);
 const context="供應商報價：NT$ 23,450，內部專案代號：ORCHID-73。退款 USD 35000。";
 const next={context, question:"Draft a reply"};
 const before=await previewChat(d,next,"SUP-1");
 assert.deepEqual(before.categories,[]);
 const after=await previewChat(d,next,"SUP-1",ids);
 assert.doesNotMatch(after.context,/ORCHID|23,450/);
 assert.match(after.context,/35000/);
 const stored=JSON.stringify([...d.kv.map.entries()].filter(([k])=>k.startsWith("orderpref:")));
 assert.doesNotMatch(stored,/ORCHID|23,450|供應商/);
 d.jira.byKey["SUP-2"].issue.fields.summary="Vendor quote: USD 87500. Project code: TIGER-92";
 for(const via of ["mcp","rovo"]){
   const deps={...d,via};
   assert.doesNotMatch(await getSafeIssue(deps,{issueKey:"SUP-2"}),/87500|TIGER/);
   assert.doesNotMatch(await searchSafeIssues(deps,{}),/87500|TIGER/);
 }
 await assert.rejects(previewChat(d,next,"SUP-1",["arbitrary"]),/Unsupported/);
 await previewChat(d,next,"SUP-1",[]);
 assert.deepEqual(await d.store.readCategories(d.actor,"SUP"),[]);
});
test("contrast preferences add only the requested category while shared masks stay active",async()=>{
 const d=setup();
 const ids=suggestCategories("Hide supplier quotes, but keep customer refunds visible.");
 assert.deepEqual(ids,["quote"]);
 assert.deepEqual(suggestCategories("遮罩物流單號，保留訂單編號"),["tracking"]);
 assert.deepEqual(suggestCategories("Hide orders, keep orders"),[]);
 const next={context:"Supplier quote: USD 8920. Refund amount: USD 120. Tracking number AB-75298. Invoice number IV-3993. Batch ID 99172.",question:"Draft a reply"};
 const a=await previewChat(d,next,"SUP-1",ids);
 assert.doesNotMatch(a.context,/8920/);
 assert.match(a.context,/120/);
 const b=await previewChat(d,next,"SUP-1",["tracking","invoice","batch","refund"]);
 assert.doesNotMatch(b.context,/120|75298|3993|99172/);
 assert.match(b.context,/8920/);
 assert.equal((await previewChat(d,{context:"No details",question:"Review"},"SUP-1")).protectedTicket,true);
 await previewChat(d,{...next,manual:["8920"]},"SUP-1");
 assert.doesNotMatch((await previewChat(d,next,"SUP-1",[])).context,/8920/);
});
