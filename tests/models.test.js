const test = require("node:test");
const assert = require("node:assert/strict");
const m = require("../models");

test("modelId accepts raw api shape and saved choice shape", () => {
  assert.equal(m.modelId({ modelID: "deepseek-v4.1-flash" }), "deepseek-v4.1-flash");
  assert.equal(m.modelId({ id: "deepseek-v4.1-flash-free" }), "deepseek-v4.1-flash-free");
  assert.equal(m.modelId({}), "");
  assert.equal(m.modelId(null), "");
});

test("toModel never emits empty id and falls back", () => {
  const fallback = { providerID: "opencode", id: "muse" };
  assert.deepEqual(m.toModel({ modelID: "x", providerID: "p" }, fallback), { providerID: "p", id: "x" });
  assert.deepEqual(m.toModel({ id: "y" }, fallback), { providerID: "opencode", id: "y" });
  assert.deepEqual(m.toModel({ modelID: "   " }, fallback), fallback);
  assert.deepEqual(m.toModel(undefined, fallback), fallback);
});

test("toChoice keeps provider, id and name", () => {
  assert.deepEqual(m.toChoice({ modelID: "x", providerID: "p", name: "X" }), { providerID: "p", id: "x", name: "X" });
  assert.deepEqual(m.toChoice({ id: "y" }), { providerID: "", id: "y", name: "y" });
  assert.equal(m.toChoice({}, { providerID: "opencode", id: "muse" }), null);
});

test("regression: callback choice (id) survives applyModel round-trip", () => {
  const choice = m.toChoice({ providerID: "opencode", modelID: "deepseek-v4.1-flash" });
  const stored = JSON.parse(JSON.stringify(m.toChoice(choice)));
  assert.equal(stored.id, "deepseek-v4.1-flash");
  assert.deepEqual(m.toModel(stored, { providerID: "opencode", id: "muse" }), { providerID: "opencode", id: "deepseek-v4.1-flash" });
});
