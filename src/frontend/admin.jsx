import React, { useEffect, useState } from "react";
import ForgeReconciler, {
  Stack, Inline, Heading, Text, SectionMessage, Spinner, Tabs, TabList, Tab, TabPanel, DynamicTable, User, Lozenge,
  Checkbox, Toggle, Label, Textfield, TextArea, Button, LoadingButton, CodeBlock, HelperMessage,
} from "@forge/react";
import { invoke } from "@forge/bridge";
import { kindsText, errorText, KindLozenge } from "./common.jsx";

const KIND_HELP = {
  PRIVATE_KEY: "PEM private keys", CLOUD_KEY: "AWS access keys", API_KEY: "API keys and tokens (GitHub, Atlassian, Slack, Stripe...)",
  JWT: "JSON Web Tokens", PASSWORD: "Passwords in .env lines, connection strings and 密碼/password labels",
  SECRET: "Random-looking values next to credential words", CUSTOM: "Your own patterns below",
};

const toLines = (s) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const patternsToText = (ps) => ps.map((p) => `${p.name} | ${p.pattern}`).join("\n");
const textToPatterns = (s) => toLines(s).map((line, i) => {
  const at = line.indexOf("|");
  return at < 0 ? { name: `custom_${i + 1}`, pattern: line } : { name: line.slice(0, at).trim(), pattern: line.slice(at + 1).trim() };
});

function AuditLog({ initial }) {
  const [log, setLog] = useState(initial);
  const [loading, setLoading] = useState(false);
  const more = async () => {
    setLoading(true);
    try { const r = await invoke("listAudit", { cursor: log.cursor }); setLog({ entries: [...log.entries, ...r.entries], cursor: r.cursor }); }
    finally { setLoading(false); }
  };
  const head = { cells: ["When", "Who", "Tool", "From", "Item", "Credentials withheld"].map((c, i) => ({ key: `h${i}`, content: c })) };
  const rows = log.entries.map((e, i) => ({
    key: `a${i}`,
    cells: [
      { key: "at", content: <Text>{e.at?.replace("T", " ").slice(0, 19)}</Text> },
      { key: "who", content: e.actor ? <User accountId={e.actor} /> : <Text>unknown</Text> },
      { key: "tool", content: <Inline space="space.050"><Text>{e.tool}</Text>{e.write && <Lozenge appearance="moved">write</Lozenge>}</Inline> },
      { key: "via", content: <Text>{e.via}</Text> },
      { key: "item", content: <Text>{e.target}{e.title ? `: ${e.title}` : ""}</Text> },
      { key: "n", content: e.blocked ? <Lozenge appearance="removed">blocked</Lozenge> : <Text>{e.secretsWithheld ? `${e.secretsWithheld}${Object.keys(e.byKind ?? {}).length ? ` (${kindsText(e.byKind)})` : ""}` : "0"}</Text> },
    ],
  }));
  return (
    <Stack space="space.200">
      <Text>Every time a Rovo agent or MCP client reads through Proxa, or someone masks an issue, Proxa writes a line here. Values are never logged.</Text>
      <DynamicTable head={head} rows={rows} emptyView="No AI reads yet." />
      {log.cursor && <LoadingButton isLoading={loading} onClick={more}>Load older entries</LoadingButton>}
    </Stack>
  );
}

/** Credentials seen in more than one Jira issue or Confluence page, with where, when and who pasted them. */
function Repeated({ list }) {
  if (!list.length) return <Text>No credential has been seen in more than one place yet. Proxa builds this list as agents read and people scan.</Text>;
  const head = { cells: ["Fingerprint", "Type", "Places", "First seen", "Where and who"].map((c, i) => ({ key: `h${i}`, content: c })) };
  const rows = list.map((r) => ({
    key: r.fp,
    cells: [
      { key: "fp", content: <Text>{`fp:${r.fp}${r.hint ? ` (${r.hint})` : ""}`}</Text> },
      { key: "k", content: <KindLozenge kind={r.kind} /> },
      { key: "n", content: <Lozenge appearance="removed">{`${r.places}`}</Lozenge> },
      { key: "first", content: <Text>{r.firstSeen?.slice(0, 10)}</Text> },
      { key: "where", content: (
        <Stack space="space.050">
          {r.locations.map((l, i) => (
            <Inline key={i} space="space.050" alignBlock="center">
              <Text>{`${l.ref} (${l.field})`}</Text>
              {l.by && /^[0-9a-f:-]{10,}$/i.test(l.by) ? <User accountId={l.by} /> : <Text>{l.by ?? ""}</Text>}
            </Inline>
          ))}
        </Stack>
      ) },
    ],
  }));
  return (
    <Stack space="space.200">
      <Text>The same credential in several places usually means it was shared by copy and paste. Rotate it once and clean every place listed.</Text>
      <DynamicTable head={head} rows={rows} rowsPerPage={20} />
    </Stack>
  );
}

function PolicyEditor({ initial, kinds }) {
  const [disabled, setDisabled] = useState(new Set(initial.disabledKinds));
  const [block, setBlock] = useState(initial.blockOnPrivateKey);
  const [audit, setAudit] = useState(initial.auditAgentReads);
  const [days, setDays] = useState(String(initial.auditRetentionDays));
  const [allow, setAllow] = useState(initial.allowlist.join("\n"));
  const [patterns, setPatterns] = useState(patternsToText(initial.customPatterns));
  const [sample, setSample] = useState("DB_PASSWORD=demo_secret_123\nTicket token ACME-AB12CD34EF56");
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [saving, setSaving] = useState(false);

  const draft = () => ({
    disabledKinds: [...disabled], blockOnPrivateKey: block, auditAgentReads: audit, auditRetentionDays: Number(days),
    allowlist: toLines(allow), customPatterns: textToPatterns(patterns),
  });
  const toggleKind = (k) => { const s = new Set(disabled); s.has(k) ? s.delete(k) : s.add(k); setDisabled(s); };
  const test = async () => setPreview(await invoke("previewPolicy", { policy: draft(), text: sample }));
  const save = async () => {
    setSaving(true);
    try { setResult(await invoke("savePolicy", { policy: draft() })); }
    catch (e) { setResult({ ok: false, errors: [errorText(e)] }); }
    finally { setSaving(false); }
  };

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading size="small">What Proxa hides from AI agents</Heading>
        {kinds.map((k) => <Checkbox key={k} name={k} label={`${k}: ${KIND_HELP[k] ?? ""}`} isChecked={!disabled.has(k)} onChange={() => toggleKind(k)} />)}
      </Stack>
      <Inline space="space.100" alignBlock="center">
        <Toggle id="block" isChecked={block} onChange={() => setBlock(!block)} />
        <Label labelFor="block">When an item contains a private key, give agents no content from it at all</Label>
      </Inline>
      <Stack space="space.050">
        <Label labelFor="patterns">Your own patterns, one per line as name | regular expression</Label>
        <TextArea id="patterns" value={patterns} onChange={(e) => setPatterns(e.target.value)} placeholder="acme_token | ACME-[A-Z0-9]{12}" />
        <HelperMessage>Use a capture group to hide only part of a match, for example PIN:\s*(\d{4,8}). Up to 20 patterns.</HelperMessage>
      </Stack>
      <Stack space="space.050">
        <Label labelFor="allow">Values never hidden, one per line (published sample keys, test tokens)</Label>
        <TextArea id="allow" value={allow} onChange={(e) => setAllow(e.target.value)} />
      </Stack>
      <Inline space="space.100" alignBlock="center">
        <Toggle id="audit" isChecked={audit} onChange={() => setAudit(!audit)} />
        <Label labelFor="audit">Log AI reads</Label>
        <Textfield id="days" value={days} onChange={(e) => setDays(e.target.value)} width={80} />
        <Text>days kept</Text>
      </Inline>
      <Stack space="space.100">
        <Heading size="small">Try it before saving</Heading>
        <TextArea id="sample" value={sample} onChange={(e) => setSample(e.target.value)} />
        <Inline><Button onClick={test}>Test on this text</Button></Inline>
        {preview && <CodeBlock text={preview.text} language="text" shouldWrapLongLines />}
        {preview?.errors?.length > 0 && <SectionMessage appearance="warning"><Text>{preview.errors.join(" ")}</Text></SectionMessage>}
      </Stack>
      <Inline><LoadingButton appearance="primary" isLoading={saving} onClick={save}>Save policy</LoadingButton></Inline>
      {result && (result.ok
        ? <SectionMessage appearance="success"><Text>Saved. New agent reads use this policy right away.</Text></SectionMessage>
        : <SectionMessage appearance="error" title="Not saved"><Text>{result.errors.join(" ")}</Text></SectionMessage>)}
    </Stack>
  );
}

function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { invoke("getAdmin").then(setData).catch((e) => setError(errorText(e))); }, []);
  if (error) return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (!data) return <Spinner label="Loading Proxa settings" />;
  return (
    <Stack space="space.300">
      <Tabs id="proxa-admin">
        <TabList><Tab>AI access log</Tab><Tab>Repeated credentials</Tab><Tab>Redaction policy</Tab></TabList>
        <TabPanel><AuditLog initial={data.audit} /></TabPanel>
        <TabPanel><Repeated list={data.repeated ?? []} /></TabPanel>
        <TabPanel><PolicyEditor initial={data.policy} kinds={data.kinds} /></TabPanel>
      </Tabs>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
