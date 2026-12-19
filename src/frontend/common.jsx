import React from "react";
import { DynamicTable, Lozenge, Text, Code, DonutChart } from "@forge/react";

const KIND_LOOK = { PRIVATE_KEY: "removed", CLOUD_KEY: "removed", API_KEY: "moved", JWT: "moved", PASSWORD: "inprogress", SECRET: "new", CUSTOM: "default" };
export const KindLozenge = ({ kind }) => <Lozenge appearance={KIND_LOOK[kind] ?? "default"}>{kind}</Lozenge>;

export const kindsText = (byKind = {}) => Object.entries(byKind).map(([k, n]) => `${n} ${k}`).join(", ");

/** Findings table for a human who can already see the item: masked hint only (first 4 chars + length). */
export function FindingsTable({ findings }) {
  const head = { cells: [{ key: "kind", content: "Type" }, { key: "where", content: "Where" }, { key: "agent", content: "AI agents see" }, { key: "hint", content: "Value hint" }, { key: "fp", content: "Fingerprint" }, { key: "also", content: "Also found in" }] };
  const rows = findings.map((f, i) => ({
    key: `f${i}`,
    cells: [
      { key: "kind", content: <KindLozenge kind={f.kind} /> },
      { key: "where", content: <Text>{f.field}</Text> },
      { key: "agent", content: <Code>{f.placeholder}</Code> },
      { key: "hint", content: <Text>{f.hint ?? f.preview}</Text> },
      { key: "fp", content: f.fp ? <Code>{`fp:${f.fp}`}</Code> : <Text>-</Text> },
      { key: "also", content: f.otherPlaces ? <Lozenge appearance="removed">{`${f.otherPlaces} other place(s)`}</Lozenge> : <Text>only here</Text> },
    ],
  }));
  return <DynamicTable head={head} rows={rows} rowsPerPage={10} />;
}

/** Donut of withheld secrets by kind across scanned items. */
export function KindsDonut({ totals, title }) {
  const data = Object.entries(totals).map(([kind, count]) => ({ kind, count }));
  if (!data.length) return null;
  return <DonutChart data={data} colorAccessor="kind" valueAccessor="count" labelAccessor="kind" title={title} height={260} />;
}

export function addKinds(totals, byKind = {}) {
  const out = { ...totals };
  for (const [k, n] of Object.entries(byKind)) out[k] = (out[k] ?? 0) + n;
  return out;
}

export const errorText = (e) => String(e?.message ?? e).replace(/^Error:\s*/, "");

/** Credentials that appear in more than one scanned item, grouped by fingerprint. items: [{ ref, credentials }]. */
export function sharedCredentials(items) {
  const byFp = new Map();
  for (const it of items) for (const c of it.credentials ?? []) {
    if (!c.fp) continue;
    const e = byFp.get(c.fp) ?? byFp.set(c.fp, { fp: c.fp, kind: c.kind, hint: c.hint ?? null, refs: [] }).get(c.fp);
    if (!e.refs.includes(it.ref)) e.refs.push(it.ref);
  }
  return [...byFp.values()].filter((e) => e.refs.length > 1).sort((a, b) => b.refs.length - a.refs.length);
}

export function SharedTable({ shared }) {
  if (!shared.length) return null;
  const head = { cells: ["Same credential", "Type", "Found in"].map((c, i) => ({ key: `h${i}`, content: c })) };
  const rows = shared.map((x) => ({
    key: x.fp,
    cells: [
      { key: "fp", content: <Code>{`fp:${x.fp}${x.hint ? ` (${x.hint})` : ""}`}</Code> },
      { key: "k", content: <KindLozenge kind={x.kind} /> },
      { key: "r", content: <Text>{x.refs.join(", ")}</Text> },
    ],
  }));
  return <DynamicTable head={head} rows={rows} rowsPerPage={10} />;
}
