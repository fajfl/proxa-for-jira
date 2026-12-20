import { labels, suggestCategories } from "../core/preferences.js";
import React, { useEffect, useState } from "react";
import ForgeReconciler, {
  Stack, Inline, Text, Strong, Heading, SectionMessage, Toggle, Label, CodeBlock, Spinner, Button, ButtonGroup, LoadingButton,
  TextArea, Textfield, DynamicTable, Code, Modal, ModalHeader, ModalTitle, ModalBody, ModalFooter, ModalTransition,
} from "@forge/react";
import { invoke, rovo } from "@forge/bridge";
import { errorText } from "./common.jsx";

const AGENT = { type: "forge", agentKey: "proxa-safe-triage-agent", agentName: "Proxa Safe Triage" };
const POLL_MS = 3000;
const FIRST_TASK = "Draft a reply to the customer.";

/** What each placeholder stands for. Only the support agent sees this, never the AI. */
const Placeholders = ({ items }) => (
  <DynamicTable
    head={{ cells: [{ key: "ai", content: "The AI gets" }, { key: "you", content: "Your reply gets" }] }}
    rows={items.map((i) => ({ key: i.placeholder, cells: [
      { key: "ai", content: <Code>{i.placeholder}</Code> },
      { key: "you", content: <Text>{i.comesBackAs ?? "Nothing. Passwords and keys are never put back."}</Text> },
    ] }))}
  />
);

function App() {
  const [editing, setEditing] = useState(false);
  const [instruction, setInstruction] = useState("");
  const proposed = suggestCategories(instruction);
  const [ticket, setTicket] = useState(null);
  const [hasRovo, setHasRovo] = useState(false);
  const [question, setQuestion] = useState(FIRST_TASK);
  const [manual, setManual] = useState([]);
  const [withheld, setWithheld] = useState([]);
  const [draft, setDraft] = useState(""); // the reply the AI is asked to change
  const [showReal, setShowReal] = useState(false);
  const [missed, setMissed] = useState("");
  const [preview, setPreview] = useState(null);
  const [request, setRequest] = useState(null); // { requestId, prompt, chat }
  const [showPrompt, setShowPrompt] = useState(false);
  const [pasted, setPasted] = useState("");
  const [answer, setAnswer] = useState(null); // { version, aiText, reply, unknown }
  const [reply, setReply] = useState("");
  const [showAi, setShowAi] = useState(false);
  const [confirm, setConfirm] = useState(null); // "internal" | "reply"
  const [busy, setBusy] = useState(null);
  const [notice, setNotice] = useState(null);
  const [fatal, setFatal] = useState(null);

  useEffect(() => {
    invoke("chatOpen").then(setTicket).catch((e) => setFatal(errorText(e)));
    rovo.isEnabled().then(setHasRovo).catch(() => setHasRovo(false));
  }, []);

  const run = async (name, fn) => {
    setBusy(name); setNotice(null);
    try { await fn(); } catch (e) { setNotice({ appearance: "error", text: errorText(e) }); } finally { setBusy(null); }
  };
  const show = (r) => { setAnswer(r); setReply(r.reply); };

  // An AI that can call the Proxa tool hands its draft back by itself. Later versions are offered, so edits are never overwritten.
  useEffect(() => {
    if (!request || request.copyOnly || answer) return undefined;
    let live = true;
    const t = setInterval(() => {
      invoke("chatReply", { requestId: request.requestId, chat: request.chat })
        .then((r) => { if (live && r.ready) show(r); })
        .catch((e) => { if (live) { clearInterval(t); setNotice({ appearance: "error", text: errorText(e) }); } });
    }, POLL_MS);
    return () => { live = false; clearInterval(t); };
  }, [request, answer]);

  if (fatal) return <SectionMessage appearance="error" title="Proxa could not read this ticket"><Text>{fatal}</Text></SectionMessage>;
  if (!ticket) return <Spinner label="Opening this ticket" />;

  const chat = { context: ticket.context, names: ticket.names, question, manual, withheld, draft };
  const check = (next = chat, orderMask) => run("preview", async () => {
    setPreview(null);
    setShowReal(false);
    setPreview(await invoke("chatPreview", { chat: next, orderMask }));
    setEditing(false); setInstruction("");
  });
  const hideSuggestions = () => {
    const next = [...new Set([...withheld, ...preview.review])];
    setWithheld(next);
    check({ ...chat, withheld: next });
  };
  const addMissed = () => {
    const next = [...manual, missed.trim()];
    setManual(next); setMissed("");
    check({ ...chat, manual: next });
  };
  const start = (withRovo, allowMcp = false) => run(withRovo ? "rovo" : "copy", async () => {
    const r = await invoke("chatStart", { chat, allowMcp });
    if (withRovo && r.protectedTicket) throw new Error("This ticket has shared masks. Preview again and use a separate AI without Jira access.");
    setRequest({ ...r, chat }); setShowPrompt(!withRovo);
    if (withRovo) await rovo.open({ ...AGENT, prompt: r.prompt });
  });
  const restorePasted = () => run("paste", async () => show(await invoke("chatReply", { requestId: request.requestId, chat: request.chat, pasted })));
  const checkNewer = () => run("newer", async () => {
    const r = await invoke("chatReply", { requestId: request.requestId, chat: request.chat, after: answer.version });
    if (r.ready) show(r); else setNotice({ appearance: "information", text: "The AI has not saved a newer draft." });
  });
  const startRound = (nextDraft, task) => { setDraft(nextDraft); setQuestion(task); setPreview(null); setRequest(null); setAnswer(null); setReply(""); setPasted(""); setShowAi(false); setShowReal(false); };
  const reset = () => startRound("", FIRST_TASK);
  const post = () => run("post", async () => {
    const r = await invoke("chatPost", { text: reply, internal: confirm === "internal" });
    reset();
    setTicket(await invoke("chatOpen")); // the next draft should know about this comment
    setNotice({ appearance: "success", text: r.internal ? "Internal note added." : "Reply posted." });
  }).finally(() => setConfirm(null));

  return (
    <Stack space="space.200">
      {notice && <SectionMessage appearance={notice.appearance}><Text>{notice.text}</Text></SectionMessage>}

      {!request && (
        <Stack space="space.100">
          <Label labelFor="question">{draft ? "What should the AI change?" : "What should the reply do?"}</Label>
          <TextArea id="question" value={question} isDisabled={Boolean(busy)} minimumRows={3} onChange={(e) => { setQuestion(e.target.value); setPreview(null); }} />
          {!preview && (
            <ButtonGroup label="Prepare">
              <LoadingButton appearance="primary" isLoading={busy === "preview"} isDisabled={!question.trim()} onClick={() => check()}>Preview what the AI gets</LoadingButton>
              {draft && <Button appearance="subtle" onClick={reset}>Start over</Button>}
            </ButtonGroup>
          )}
        </Stack>
      )}

      {preview && !request && (
        <Stack space="space.150">
          <Heading size="small">{showReal ? "What you see" : "What the AI gets"}</Heading>
          <Inline space="space.100" alignBlock="center">
            <Toggle id="show-real" isChecked={showReal} onChange={() => setShowReal(!showReal)} />
            <Label labelFor="show-real">Show the real ticket</Label>
          </Inline>
          {preview.blocked && <SectionMessage appearance="error" title="This ticket contains a private key"><Text>Remove it and rotate the key before using AI on this ticket.</Text></SectionMessage>}
          <CodeBlock text={[(showReal ? chat : preview).question, (showReal ? chat : preview).draft, (showReal ? chat : preview).context].filter(Boolean).join("\n\n")} language="text" shouldWrapLongLines />
          {preview.items.length > 0 && <Placeholders items={preview.items} />}
          {preview.review?.length > 0 && (
            <SectionMessage appearance="warning" title="Check these details before sharing">
              <Text>{preview.review.map(v => v.length > 5 ? "…" + v.slice(-3) : "•••").join(", ")}. These will stay hidden in the reply if you choose to hide them.</Text>
              <Button isDisabled={Boolean(busy)} onClick={hideSuggestions}>Hide suggestions</Button>
            </SectionMessage>
          )}
          <Text>Check for missed names, passwords and personal details before sharing.</Text>
          <Text>{preview.protectedTicket ? "Proxa masks are active for this ticket. Other Jira tools can still read the original. Use a separate AI without Jira access." : "Hide it saves the selected text in Forge secret storage for future Proxa reads of this ticket."}</Text>
          {(preview.suggestOrderMask || preview.orderMask) && (
            <Inline space="space.100" alignBlock="center">
              <Toggle id="mask-orders" isChecked={preview.orderMask} isDisabled={Boolean(busy)} onChange={() => check(chat, !preview.orderMask)} />
              <Label labelFor="mask-orders">Always hide labeled order numbers for me in this project</Label>
            </Inline>
          )}
          <Button appearance="subtle" onClick={() => { setEditing(!editing); setInstruction(""); }}>
            {editing ? "Cancel" : "My masking preferences"}
          </Button>
          {!!preview.categories?.length && <Text>My project defaults: {preview.categories.map(c => labels[c]).join(", ")}. {preview.matched ? `${preview.matched} matching values found.` : "No labeled matches. Check the preview for unlabeled values."}</Text>}
          {editing && (
            <Stack space="space.100">
              <Label labelFor="preference">What should Proxa hide? Use categories only, without customer data.</Label>
              <Textfield id="preference" value={instruction} onChange={e => setInstruction(e.target.value)} />
              <Text>Try “Hide supplier quotes, but keep refunds”. Only matching labels are added. Existing masks always apply.</Text>
              <Text>Supported labels: {Object.values(labels).join(", ")}. Check for other formats before sharing.</Text>
              {!!instruction.trim() && !proposed.length && <Text>No clear match. Nothing will change.</Text>}
              {!!proposed.length && <Button isDisabled={!!busy} onClick={() => check(chat, [...new Set([...preview.categories, ...proposed])])}>Always hide: {proposed.map(c => labels[c]).join(", ")}</Button>}
              {preview.categories.map(c => <Button key={c} isDisabled={!!busy} onClick={() => check(chat, preview.categories.filter(id => id !== c))}>Remove preference: {labels[c]}</Button>)}
            </Stack>
          )}
          <Label labelFor="missed">Still see something private? Copy it here to hide it.</Label>
          <Inline space="space.100">
            <Textfield id="missed" value={missed} onChange={(e) => setMissed(e.target.value)} />
            <Button isDisabled={missed.trim().length < 2 || Boolean(busy)} onClick={addMissed}>Hide it</Button>
          </Inline>
          {missed.trim() && <Text>Choose Hide it or clear the field before continuing.</Text>}
          <ButtonGroup label="Ask an AI">
            {hasRovo && !preview.protectedTicket && <LoadingButton appearance="primary" isLoading={busy === "rovo"} isDisabled={editing || preview.blocked || !!missed.trim() || Boolean(busy)} onClick={() => start(true)}>Ask Rovo</LoadingButton>}
            <LoadingButton appearance={hasRovo && !preview.protectedTicket ? "default" : "primary"} isLoading={busy === "copy"} isDisabled={editing || preview.blocked || !!missed.trim() || Boolean(busy)} onClick={() => start(false)}>{preview.protectedTicket ? "Prepare masked copy" : "Use another AI"}</LoadingButton>
            {preview.protectedTicket && <Button isDisabled={editing || preview.blocked || !!missed.trim() || Boolean(busy)} onClick={() => start(false, true)}>Use MCP draft return</Button>}
          </ButtonGroup>
        </Stack>
      )}

      {request && !answer && (
        <Stack space="space.150">
          {request.copyOnly ? <Text>Copy the masked text into a fresh chat without Jira access. Paste the draft below.</Text> :
          <Inline space="space.100" alignBlock="center"><Spinner size="small" label="Waiting for the draft" /><Text>Waiting for the draft. It appears here when the AI saves it with the Proxa tool.</Text></Inline>}
          <Inline space="space.100" alignBlock="center">
            <Toggle id="show-prompt" isChecked={showPrompt} onChange={() => setShowPrompt(!showPrompt)} />
            <Label labelFor="show-prompt">Show the text to copy into your AI</Label>
          </Inline>
          {showPrompt && <TextArea aria-label="Text to copy into your AI" value={request.prompt} isReadOnly minimumRows={8} maxHeight="320px" />}
          <Label labelFor="pasted">Or paste the AI's answer here</Label>
          <TextArea id="pasted" value={pasted} minimumRows={3} onChange={(e) => setPasted(e.target.value)} />
          <ButtonGroup label="Draft options">
            <LoadingButton isLoading={busy === "paste"} isDisabled={!pasted.trim() || Boolean(busy)} onClick={restorePasted}>Put customer details back</LoadingButton>
            <Button appearance="subtle" onClick={reset}>Start over</Button>
          </ButtonGroup>
        </Stack>
      )}

      {answer && (
        <Stack space="space.150">
          <Heading size="small">Review the reply</Heading>
          {answer.unknown.length > 0 && (
            <SectionMessage appearance="warning" title="The AI made up these placeholders"><Text>{answer.unknown.join(", ")}. Replace or remove them before posting.</Text></SectionMessage>
          )}
          <TextArea aria-label="Reply" value={reply} minimumRows={12} maxHeight="400px" onChange={(e) => setReply(e.target.value)} />
          <Inline space="space.100" alignBlock="center">
            <Toggle id="show-ai" isChecked={showAi} onChange={() => setShowAi(!showAi)} />
            <Label labelFor="show-ai">Show what the AI wrote</Label>
          </Inline>
          {showAi && <CodeBlock text={answer.aiText} language="text" shouldWrapLongLines />}
          <ButtonGroup label="Post the reply">
            <Button appearance="primary" isDisabled={!reply.trim() || Boolean(busy)} onClick={() => setConfirm("reply")}>{ticket.isServiceDesk ? "Reply to customer" : "Add as comment"}</Button>
            {ticket.isServiceDesk && <Button isDisabled={!reply.trim() || Boolean(busy)} onClick={() => setConfirm("internal")}>Add internal note</Button>}
            {!request.copyOnly && <LoadingButton appearance="subtle" isLoading={busy === "newer"} isDisabled={Boolean(busy)} onClick={checkNewer}>Get newer draft</LoadingButton>}
            <Button appearance="subtle" isDisabled={!reply.trim() || Boolean(busy)} onClick={() => startRound(reply, "")}>Ask for a change</Button>
            <Button appearance="subtle" onClick={reset}>Start over</Button>
          </ButtonGroup>
        </Stack>
      )}

      <ModalTransition>
        {confirm && (
          <Modal onClose={() => setConfirm(null)}>
            <ModalHeader><ModalTitle>{confirm === "internal" ? "Add this internal note?" : ticket.isServiceDesk ? "Send this reply to the customer?" : "Add this comment?"}</ModalTitle></ModalHeader>
            <ModalBody>
              <Stack space="space.100">
                <Text><Strong>{ticket.key}:</Strong>{confirm === "reply" && ticket.isServiceDesk ? " The customer can see it and may get an email." : " It is posted under your name."}</Text>
                <CodeBlock text={reply} language="text" shouldWrapLongLines />
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setConfirm(null)}>Cancel</Button>
              <LoadingButton appearance="primary" isLoading={busy === "post"} onClick={post}>{confirm === "internal" ? "Add note" : ticket.isServiceDesk ? "Send reply" : "Add comment"}</LoadingButton>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
