import React, { useEffect, useState } from "react";
import ForgeReconciler, {
  Stack, Inline, Text, SectionMessage, Toggle, Label, CodeBlock, Spinner, Button, ButtonGroup, LoadingButton, Checkbox,
  Modal, ModalHeader, ModalTitle, ModalBody, ModalFooter, ModalTransition,
} from "@forge/react";
import { invoke } from "@forge/bridge";
import { FindingsTable, kindsText, errorText } from "./common.jsx";

function App() {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [showAgent, setShowAgent] = useState(false);
  const [confirmMask, setConfirmMask] = useState(false);
  const [busy, setBusy] = useState(null);
  const [notice, setNotice] = useState(null);
  const [withRotation, setWithRotation] = useState(true);

  const load = () => invoke("issueView").then(setView).catch((e) => setError(errorText(e)));
  useEffect(() => { load(); }, []);

  const run = async (name, label) => {
    setBusy(name); setNotice(null);
    try {
      const r = await invoke(name, name === "maskIssue" ? { withRotation } : {});
      if (name === "maskIssue") setNotice({ appearance: r.failed?.length ? "warning" : "success", text: r.message });
      else setNotice(r.created ? { appearance: "success", text: `Created ${r.key}: ${r.summary}` } : { appearance: "information", text: r.reason });
      await load();
    } catch (e) {
      setNotice({ appearance: "error", text: `${label} failed: ${errorText(e)}` });
    } finally { setBusy(null); setConfirmMask(false); }
  };

  if (error) return <SectionMessage appearance="error" title="Proxa could not read this issue"><Text>{error}</Text></SectionMessage>;
  if (!view) return <Spinner label="Checking this issue" />;
  const n = view.summary.secretsWithheld;

  return (
    <Stack space="space.200">
      {notice && <SectionMessage appearance={notice.appearance}><Text>{notice.text}</Text></SectionMessage>}
      {view.blocked ? (
        <SectionMessage appearance="error" title="Private key found: AI agents get no content from this issue">
          <Text>Remove the key from the issue and rotate it. Until then Proxa gives agents only the issue's title and status.</Text>
        </SectionMessage>
      ) : n ? (
        <SectionMessage appearance="warning" title={`${n} credential(s) hidden from AI agents`}>
          <Text>{kindsText(view.summary.byKind)}. Rovo agents and MCP clients using Proxa see placeholders instead of these values.</Text>
        </SectionMessage>
      ) : (
        <SectionMessage appearance="success" title="No credentials found"><Text>Customer details are still replaced with placeholders for AI agents.</Text></SectionMessage>
      )}
      {n > 0 && <FindingsTable findings={view.findings} />}
      {n > 0 && (
        <ButtonGroup label="Fix this issue">
          <Button appearance="primary" onClick={() => setConfirmMask(true)} isDisabled={Boolean(busy)}>Mask secrets in this issue</Button>
          <LoadingButton isLoading={busy === "createRotation"} onClick={() => run("createRotation", "Creating the rotation task")} isDisabled={Boolean(busy)}>Create rotation task</LoadingButton>
        </ButtonGroup>
      )}
      <Inline space="space.100" alignBlock="center">
        <Toggle id="agent-view" isChecked={showAgent} onChange={() => setShowAgent(!showAgent)} />
        <Label labelFor="agent-view">Show exactly what an AI agent receives</Label>
      </Inline>
      {showAgent && <CodeBlock text={view.agentText} language="text" shouldWrapLongLines />}
      <ModalTransition>
        {confirmMask && (
          <Modal onClose={() => setConfirmMask(false)}>
            <ModalHeader><ModalTitle>Mask {n} credential(s) in {view.key}?</ModalTitle></ModalHeader>
            <ModalBody>
              <Text>Proxa replaces each value in the summary, description and comments with its placeholder, using your Jira permissions.</Text>
              <Text>Jira keeps old versions in the issue history, so rotate these credentials as well.</Text>
              <Checkbox name="rotation" label="First create a Jira task listing which credentials to rotate" isChecked={withRotation} onChange={() => setWithRotation(!withRotation)} />
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setConfirmMask(false)}>Cancel</Button>
              <LoadingButton appearance="warning" isLoading={busy === "maskIssue"} onClick={() => run("maskIssue", "Masking")}>Mask secrets</LoadingButton>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
