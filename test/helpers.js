import { FAKE, FAKE_PEM } from "./fixtures/synthetic.js";
import { fakeJira } from "./fake-jira.js";
import { fakeConfluence } from "./fake-confluence.js";
import { createStore, memoryKv } from "../src/platform/store.js";

const ALL_FAKE = [...Object.values(FAKE), FAKE_PEM];
/** Any fake value, or a 12-char prefix of a long one, that appears in agent-facing output. */
export const leaks = (out) => ALL_FAKE.filter((v) => out.includes(v) || (v.length >= 12 && out.includes(v.slice(0, 12))));

export function makeDeps({ issues = [], pages = [], comments = {}, policy, admin } = {}) {
  const kv = memoryKv();
  const store = createStore(kv);
  if (policy) kv.map.set("policy", policy);
  return { jira: fakeJira(issues, { admin }), confluence: fakeConfluence(pages, comments), store, kv, actor: "557058:test-user", via: "test" };
}
