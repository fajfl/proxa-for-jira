import React, { useEffect, useState } from "react";
import ForgeReconciler, { Stack, Text, SectionMessage, CodeBlock, Spinner, Button, Heading } from "@forge/react";
import { invoke, view as forgeView } from "@forge/bridge";
import { FindingsTable, kindsText, errorText } from "./common.jsx";

function App() {
  const [page, setPage] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { invoke("pageView").then(setPage).catch((e) => setError(errorText(e))); }, []);

  if (error) return <SectionMessage appearance="error" title="Proxa could not read this page"><Text>{error}</Text></SectionMessage>;
  if (!page) return <Spinner label="Checking this page" />;
  const n = page.summary.secretsWithheld;
  return (
    <Stack space="space.200">
      <Heading size="medium">What AI agents see on this page</Heading>
      {page.blocked ? (
        <SectionMessage appearance="error" title="Private key found: AI agents get no content from this page"><Text>Remove the key from the page and rotate it.</Text></SectionMessage>
      ) : n ? (
        <SectionMessage appearance="warning" title={`${n} credential(s) hidden from AI agents`}><Text>{kindsText(page.summary.byKind)}. Edit the page to remove them, and rotate each one.</Text></SectionMessage>
      ) : (
        <SectionMessage appearance="success" title="No credentials found"><Text>Customer details are still replaced with placeholders for AI agents.</Text></SectionMessage>
      )}
      {n > 0 && <FindingsTable findings={page.findings} />}
      <CodeBlock text={page.agentText} language="text" shouldWrapLongLines />
      <Button onClick={() => forgeView.close()}>Close</Button>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
