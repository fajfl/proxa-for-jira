// Loads the real Forge entry points, so a broken import fails here instead of after deploy.
import test from "node:test";
import assert from "node:assert/strict";

test("UI resolver entry point loads and exports a handler", async () => {
  const { handler } = await import("../src/resolvers/index.js");
  assert.equal(typeof handler, "function");
});

test("agent tool entry points load", async () => {
  const handlers = Object.values(await import("../src/handlers.js"));
  assert.equal(handlers.length, 9);
  for (const h of handlers) assert.equal(typeof h, "function");
});
