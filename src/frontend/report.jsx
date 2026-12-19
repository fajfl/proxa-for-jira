import React, { useState } from "react";
import ForgeReconciler, {
  Stack, Inline, Heading, Text, Textfield, Label, LoadingButton, Button, DynamicTable, Lozenge, SectionMessage, Tabs, TabList, Tab, TabPanel, Link,
} from "@forge/react";
import { invoke } from "@forge/bridge";
import { KindsDonut, addKinds, kindsText, errorText, sharedCredentials, SharedTable } from "./common.jsx";

function useScan(resolverName) {
  const [state, setState] = useState({ rows: [], totals: {}, scanned: 0, next: null, done: false, error: null, loading: false });
  const scan = async (args, append) => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const r = await invoke(resolverName, args);
      setState((s) => {
        const base = append ? s : { rows: [], totals: {}, scanned: 0 };
        const hits = r.rows.filter((x) => x.secretsWithheld > 0);
        return {
          rows: [...base.rows, ...hits],
          totals: hits.reduce((t, x) => addKinds(t, x.byKind), base.totals),
          scanned: base.scanned + r.scanned,
          next: r.nextPageToken ?? r.cursor ?? null,
          done: true, loading: false, error: null,
        };
      });
    } catch (e) { setState((s) => ({ ...s, loading: false, error: errorText(e) })); }
  };
  return [state, scan];
}

function Shared({ rows }) {
  const shared = sharedCredentials(rows);
  if (!shared.length) return null;
  return (
    <Stack space="space.100">
      <Heading size="small">{`${shared.length} credential(s) pasted in more than one place`}</Heading>
      <Text>Matched by fingerprint, so Proxa knows they are the same value without showing it. Rotate these first.</Text>
      <SharedTable shared={shared} />
    </Stack>
  );
}

const summaryLine = (s, noun) => `${s.rows.length} of ${s.scanned} ${noun} contain credentials that Proxa hides from AI agents.`;

function JiraTab() {
  const [jql, setJql] = useState("updated >= -30d order by updated DESC");
  const [s, scan] = useScan("scanJira");
  const head = { cells: ["Issue", "Summary (as agents see it)", "Secrets", "Where", "Status"].map((c, i) => ({ key: `h${i}`, content: c })) };
  const rows = s.rows.map((r) => ({
    key: r.key,
    cells: [
      { key: "k", content: <Link href={`/browse/${r.key}`}>{r.key}</Link> },
      { key: "s", content: <Text>{r.summary}</Text> },
      { key: "n", content: <Lozenge appearance="removed">{`${r.secretsWithheld}`}</Lozenge> },
      { key: "w", content: <Text>{r.fields.join(", ")}</Text> },
      { key: "t", content: <Text>{r.status ?? "-"}</Text> },
    ],
  }));
  return (
    <Stack space="space.200">
      <Label labelFor="jql">JQL to scan</Label>
      <Inline space="space.100" alignBlock="end">
        <Textfield id="jql" value={jql} onChange={(e) => setJql(e.target.value)} width={480} />
        <LoadingButton appearance="primary" isLoading={s.loading && !s.rows.length} onClick={() => scan({ jql })}>Scan</LoadingButton>
      </Inline>
      {s.error && <SectionMessage appearance="error"><Text>{s.error}</Text></SectionMessage>}
      {s.done && <Text>{summaryLine(s, "issues")}</Text>}
      {s.done && <KindsDonut totals={s.totals} title="Hidden credentials by type" />}
      <Shared rows={s.rows.map((r) => ({ ref: r.key, credentials: r.credentials }))} />
      {s.rows.length > 0 && <DynamicTable head={head} rows={rows} rowsPerPage={20} />}
      {s.next && <LoadingButton isLoading={s.loading} onClick={() => scan({ jql, nextPageToken: s.next }, true)}>Scan the next 50 issues</LoadingButton>}
    </Stack>
  );
}

function ConfluenceTab() {
  const [s, scan] = useScan("scanConfluence");
  const head = { cells: ["Page", "Secrets", "Types", "Last updated"].map((c, i) => ({ key: `h${i}`, content: c })) };
  const rows = s.rows.map((r) => ({
    key: r.id,
    cells: [
      { key: "p", content: <Text>{`${r.title} (${r.id})`}</Text> },
      { key: "n", content: <Lozenge appearance="removed">{`${r.secretsWithheld}`}</Lozenge> },
      { key: "k", content: <Text>{kindsText(r.byKind)}</Text> },
      { key: "u", content: <Text>{r.updated ?? "-"}</Text> },
    ],
  }));
  return (
    <Stack space="space.200">
      <Text>Scans the most recently changed Confluence pages you can read, 25 at a time.</Text>
      <Inline><LoadingButton appearance="primary" isLoading={s.loading && !s.rows.length} onClick={() => scan({})}>Scan Confluence</LoadingButton></Inline>
      {s.error && <SectionMessage appearance="error"><Text>{s.error}</Text></SectionMessage>}
      {s.done && <Text>{summaryLine(s, "pages")}</Text>}
      {s.done && <KindsDonut totals={s.totals} title="Hidden credentials by type" />}
      <Shared rows={s.rows.map((r) => ({ ref: `${r.title} (${r.id})`, credentials: r.credentials }))} />
      {s.rows.length > 0 && <DynamicTable head={head} rows={rows} rowsPerPage={20} />}
      {s.next && <LoadingButton isLoading={s.loading} onClick={() => scan({ cursor: s.next }, true)}>Scan the next 25 pages</LoadingButton>}
    </Stack>
  );
}

function App() {
  return (
    <Stack space="space.300">
      <Text>Find credentials that people pasted into Jira and Confluence before an AI agent reads them. Results use your own permissions and show only placeholders and counts.</Text>
      <Tabs id="proxa-report">
        <TabList><Tab>Jira issues</Tab><Tab>Confluence pages</Tab></TabList>
        <TabPanel><JiraTab /></TabPanel>
        <TabPanel><ConfluenceTab /></TabPanel>
      </Tabs>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
