// A 15 MB open model (newmean-pii-large, Apache-2.0) that runs inside the Forge function. It finds people and other personal
// details by reading the sentence; detector.js and customer-chat.js cover what has a fixed format. No text leaves Forge.
import { readFile } from "node:fs/promises";
import { createRedactor } from "@newmean-ai/pii";

const DIR = "models/pii-large/"; // shipped with the app through app.package.extraFiles
// ID_NUMBER and SECRET can include ordinary order/build numbers. Offer these for review separately.
const KIND = {
  PERSON: "NAME", PERSON_L2: "NAME", EMAIL: "EMAIL", PHONE: "PHONE", ADDRESS: "ADDRESS", DATE_OF_BIRTH: "BIRTHDAY",
  FINANCIAL: "ACCOUNT", USERNAME: "ACCOUNT",
};

let loading;
function model() {
  loading ??= createRedactor({
    size: "large", modelUrl: `https://local/${DIR}`, labels: [...Object.keys(KIND), "ID_NUMBER", "SECRET"], cache: false,
    relaxedSimd: false, // same result on every machine: a reply is refused when masking the ticket again gives other text
    // Reads the packaged file instead of the network. The package still checks its SHA-256.
    fetch: async (url) => {
      const path = String(url).replace("https://local/", "");
      return path.endsWith(".gz") ? new Response(null, { status: 404 }) : new Response(await readFile(path));
    },
  }).catch((e) => { loading = undefined; throw new Error(`The detection model could not start, so nothing was masked or sent. ${e?.message ?? e}`); });
  return loading;
}

// "ERR_SIGN_401" is an error code the reply may need, not an account.
const errorCode = (text, s) => {
  if (s.kind !== "ACCOUNT") return false;
  const word = text.slice(0, s.start).match(/[\w]*$/)[0] + text.slice(s.start).match(/^[\w]*/)[0];
  return /^[A-Z]+(_[A-Z0-9]+)+$/.test(word);
};

// ponytail: one function call reads this much; split the work over a queue if people need longer pages.
const MAX_READ = 16_000;

/** Shortens texts, in order, to what the model can read in one call. Unread text must not reach an AI. */
export function clip(texts, left = MAX_READ) {
  return texts.map((text) => {
    if (text.length <= left) { left -= text.length; return text; }
    const part = text.slice(0, left), end = part.lastIndexOf("\n"); // never in the middle of a phone number
    left = 0;
    return `${part.slice(0, Math.max(end, 0))}\n(cut here: too long to check)`;
  });
}

/** Personal details in each text: [[{ start, end, kind }]]. Read as one text, so a name in one comment helps in the next. */
export async function findPersonal(texts, review) {
  const joined = texts.join("\n");
  const spans = (joined.trim() ? await (await model()).detect(joined) : []).map((s) => {
    // Use local context to distinguish a secret from an ordinary reference.
    // A PIN can even be classified as a street number. Do not restore it.
    const prefix = joined.slice(Math.max(0, s.start - 64), s.start);
    if (/(?:\b(?:password|passphrase|passcode|pin|otp|verification code)\b|密碼|通關碼|驗證碼|通行碼)\s*(?:is|was|為|是|[:：=])?\s*["'「]?$/i.test(prefix)
        && (s.label === "SECRET" || /^\d{4,10}$/.test(joined.slice(s.start, s.end)))) {
      return { ...s, kind: "PASSWORD" };
    }
    // A signature can run into the next paragraph ("Emma\n\nComment by"); a name stays on one line.
    const line = joined.slice(s.start, s.end).search(/\s*\n/);
    return KIND[s.label] === "NAME" && line > 0 ? { ...s, end: s.start + line } : s;
  });
  let at = 0;
  return texts.map((text) => {
    const from = at, to = at + text.length;
    at = to + 1;
    return spans.filter((s) => {
      if (s.start >= to || s.end <= from) return false;
      if (s.kind || KIND[s.label]) return true;
      if (review && s.start >= from && s.end <= to) {
        const value = joined.slice(s.start, s.end).trim();
        if (value.length >= 3 && value.length <= 96 && !/[\n\r\[\]]/.test(value)) review.add(value);
      }
      return false;
    })
      .map((s) => ({ start: Math.max(s.start, from) - from, end: Math.min(s.end, to) - from, kind: s.kind ?? KIND[s.label] }))
      .filter((s) => !errorCode(text, s));
  });
}
