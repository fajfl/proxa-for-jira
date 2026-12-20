// Policy and AI-access log, kept in the app's own Forge storage on Atlassian's side.
// `kv` adapter: { get(key), set(key, value, ttlDays?), list(prefix, limit, cursor) -> {results:[{key,value}], nextCursor},
//                 delete(key), getSecret(key), setSecret(key, value) }.
import { randomBytes, createHash } from "node:crypto";
import { DEFAULT_POLICY, validatePolicy } from "../core/policy.js";

const prefKey = (actor, project) => "orderpref:" + createHash("sha256").update(JSON.stringify([actor, project])).digest("hex");
const POLICY_KEY = "policy";
const FP_KEY_SECRET = "fingerprint-key";
const FP_PREFIX = "fp:";
const MAX_LOCATIONS = 25;
const CHAT_PREFIX = "chat:";
const CHAT_DAYS = 1;
const AUDIT_PREFIX = "audit:";
const MAX_TS = 9_999_999_999_999;

export function createStore(kv) {
  let lastTs = 0; // keeps entries written in the same millisecond in order
  return {
    async readCategories(actor, project) {
      const pref = await kv.get(prefKey(actor, project));
      return pref?.categories ?? (pref?.enabled ? ["order"] : []);
    },
    async setCategories(actor, project, categories) {
      const key = prefKey(actor, project);
      if (categories.length) await kv.set(key, { actor, categories, at: new Date().toISOString() });
      else await kv.delete(key);
    },
    async getPolicy() {
      const stored = await kv.get(POLICY_KEY);
      if (!stored) return { ...DEFAULT_POLICY };
      const { policy } = validatePolicy(stored);
      return policy;
    },
    async setPolicy(input, actor) {
      const { policy, errors } = validatePolicy(input);
      if (errors.length) return { ok: false, errors };
      await kv.set(POLICY_KEY, { ...policy, updatedAt: new Date().toISOString(), updatedBy: actor ?? null });
      return { ok: true, policy };
    },
    /** Newest entries sort first because the key holds an inverted timestamp. */
    async appendAudit(entry, retentionDays = DEFAULT_POLICY.auditRetentionDays, now = Date.now()) {
      now = Math.max(now, lastTs + 1);
      lastTs = now;
      const key = `${AUDIT_PREFIX}${String(MAX_TS - now).padStart(13, "0")}:${Math.random().toString(36).slice(2, 8)}`;
      await kv.set(key, { ...entry, at: new Date(now).toISOString() }, retentionDays);
      return key;
    },
    /** Per-installation HMAC key for fingerprints. Created on first use; kept as a Forge secret, never returned to the UI. */
    async getFingerprintKey() {
      let key = await kv.getSecret(FP_KEY_SECRET);
      if (!key) {
        key = randomBytes(32).toString("hex");
        await kv.setSecret(FP_KEY_SECRET, key);
      }
      return key;
    },
    /**
     * Records where each fingerprinted credential was seen. sightings: [{ fp, kind, hint, ref, product, field, by }].
     * Returns Map fp -> { otherPlaces, places } where otherPlaces counts distinct items other than `ref`.
     */
    async recordSightings(sightings, retentionDays = DEFAULT_POLICY.auditRetentionDays, now = Date.now()) {
      const byFp = new Map();
      for (const s of sightings) if (s.fp) (byFp.get(s.fp) ?? byFp.set(s.fp, []).get(s.fp)).push(s);
      const out = new Map();
      for (const [fp, list] of byFp) {
        const rec = (await kv.get(FP_PREFIX + fp)) ?? { fp, kind: list[0].kind, hint: list[0].hint ?? null, firstSeen: new Date(now).toISOString(), locations: [] };
        let changed = false;
        for (const s of list) {
          if (rec.locations.some((l) => l.ref === s.ref && l.field === s.field)) continue;
          rec.locations.push({ ref: s.ref, product: s.product, field: s.field, by: s.by ?? null, at: new Date(now).toISOString() });
          changed = true;
        }
        if (rec.locations.length > MAX_LOCATIONS) rec.locations = rec.locations.slice(-MAX_LOCATIONS);
        rec.lastSeen = new Date(now).toISOString();
        if (changed) await kv.set(FP_PREFIX + fp, rec, retentionDays);
        const refs = new Set(rec.locations.map((l) => l.ref));
        out.set(fp, { otherPlaces: [...refs].filter((r) => r !== list[0].ref).length, places: refs.size });
      }
      return out;
    },
    /** One support-chat request: hash of the masked text and the AI's draft with placeholders. Never real customer data from Proxa. */
    // Append-only secret slots. Conditional writes prevent concurrent agents losing a rule.
    readMaskSlot: (ref, i) => kv.getSecret('mask:v1:' + ref + ':' + i),
    addMaskSlot: (ref, i, rules) => kv.setSecret('mask:v1:' + ref + ':' + i, rules, { keyPolicy: 'FAIL_IF_EXISTS' }),
    getChat: (id) => kv.get(CHAT_PREFIX + id),
    saveChat: (id, request) => kv.set(CHAT_PREFIX + id, request, CHAT_DAYS),
    /** Admin view: credentials seen in more than one item, most widespread first. */
    async listRepeated({ limit = 100 } = {}) {
      const res = await kv.list(FP_PREFIX, Math.max(1, Math.min(limit, 100)));
      return (res?.results ?? []).map((r) => r.value)
        .map((v) => ({ ...v, places: new Set(v.locations.map((l) => l.ref)).size }))
        .filter((v) => v.places > 1)
        .sort((a, b) => b.places - a.places);
    },
    /**
     * Weekly privacy job. Reports every account ID Proxa stores (settings, audit log, reply requests, credential
     * sightings) through `report` (privacy.reportPersonalData) and erases those Atlassian says are closed.
     * Nothing else about a person is stored, so "updated" accounts need no change.
     */
    async forgetClosedAccounts(report) {
      const seen = new Map(); // accountId -> latest time we stored it
      const note = (id, at) => { if (id && !(seen.get(id) >= at)) seen.set(id, at ?? new Date(0).toISOString()); };
      const stored = await kv.get(POLICY_KEY);
      note(stored?.updatedBy, stored?.updatedAt);
      const records = [];
      for (const prefix of [AUDIT_PREFIX, CHAT_PREFIX, FP_PREFIX, "orderpref:"]) {
        let cursor;
        do {
          const res = await kv.list(prefix, 100, cursor);
          records.push(...(res?.results ?? []));
          cursor = res?.nextCursor;
        } while (cursor);
      }
      for (const { key, value } of records) {
        if (key.startsWith(FP_PREFIX)) for (const l of value.locations ?? []) note(l.by, l.at);
        else note(value.actor, value.at);
      }
      const updates = await report([...seen].map(([accountId, updatedAt]) => ({ accountId, updatedAt })));
      const closed = new Set(updates.filter((u) => u.status === "closed").map((u) => u.accountId));
      if (closed.size) {
        if (closed.has(stored?.updatedBy)) await kv.set(POLICY_KEY, { ...stored, updatedBy: null });
        const days = stored ? validatePolicy(stored).policy.auditRetentionDays : DEFAULT_POLICY.auditRetentionDays;
        for (const { key, value } of records) {
          if (!key.startsWith(FP_PREFIX)) { if (closed.has(value.actor)) await kv.delete(key); continue; }
          if (!value.locations?.some((l) => closed.has(l.by))) continue;
          // ponytail: rewriting restarts this record's retention clock; fine for a rare weekly cleanup.
          await kv.set(key, { ...value, locations: value.locations.map((l) => (closed.has(l.by) ? { ...l, by: null } : l)) }, days);
        }
      }
      return { reported: seen.size, erased: closed.size };
    },
    async listAudit({ limit = 25, cursor } = {}) {
      const n = Math.max(1, Math.min(Number(limit) || 25, 100));
      const res = await kv.list(AUDIT_PREFIX, n, cursor);
      return { entries: (res?.results ?? []).map((r) => r.value), cursor: res?.nextCursor ?? null };
    },
  };
}

/** Forge KVS adapter. Imported lazily so tests never load @forge/kvs. */
export async function forgeKv() {
  const { kvs, WhereConditions } = await import("@forge/kvs");
  return {
    get: (key) => kvs.get(key),
    delete: (key) => kvs.delete(key),
    getSecret: (key) => kvs.getSecret(key),
    setSecret: (key, value, opts) => kvs.setSecret(key, value, opts),
    set: (key, value, ttlDays) => (ttlDays ? kvs.set(key, value, { ttl: { value: ttlDays, unit: "DAYS" } }) : kvs.set(key, value)),
    async list(prefix, limit, cursor) {
      let q = kvs.query().where("key", WhereConditions.beginsWith(prefix)).limit(limit);
      if (cursor) q = q.cursor(cursor);
      return q.getMany();
    },
  };
}

/** In-memory adapter for tests and the local demo. */
export function memoryKv() {
  const map = new Map();
  return {
    map,
    async get(key) { return map.get(key); },
    async delete(key) { map.delete(key); },
    async getSecret(key) { return map.get(`secret:${key}`); },
    async setSecret(key, value, opts) {
      if (opts?.keyPolicy === "FAIL_IF_EXISTS" && map.has("secret:" + key)) throw new Error("Conflict");
      map.set(`secret:${key}`, value); },
    async set(key, value) { map.set(key, structuredClone(value)); },
    async list(prefix, limit, cursor) {
      const keys = [...map.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = cursor ? keys.indexOf(cursor) + 1 : 0;
      const page = keys.slice(start, start + limit);
      const nextCursor = start + limit < keys.length ? page[page.length - 1] : undefined;
      return { results: page.map((key) => ({ key, value: map.get(key) })), nextCursor };
    },
  };
}
