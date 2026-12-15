import { test } from "node:test";
import assert from "node:assert/strict";
import { registerPresetWithFallback } from "../lib/presets-plugin.js";

const parent = {
  id: "unrestricted",
  name: "无限制模式",
  plugins: [{
    id: "delegation",
    group: true,
    config: [{
      id: "tool-subagent",
      name: "@deepseek-ai/dsh-tool-subagent",
      config: { provider: "spawn", agentPreset: "unrestricted-child-x" },
    }],
  }],
};
const child = { id: "unrestricted-child-x", name: "无限制模式 · 子任务", plugins: [] };

test("child registration failure keeps parent with policy stripped", async () => {
  const registered = [];
  const statuses = [];
  const registry = {
    async register(definition) {
      if (definition.id === child.id) throw Error("child rejected");
      registered.push(definition);
      return async () => {};
    },
    async resolve() { return {}; },
  };
  const release = await registerPresetWithFallback(registry, [child, parent], { onStatus: (x) => statuses.push(x) });
  assert.deepEqual(statuses.map((x) => x.phase), ["degraded"]);
  assert.equal(registered.length, 1);
  assert.equal(registered[0].id, "unrestricted");
  assert.equal(registered[0].plugins[0].config[0].config.agentPreset, undefined);
  await release();
});

test("both presets register when the child is accepted", async () => {
  const ids = [];
  const statuses = [];
  const registry = {
    async register(definition) { ids.push(definition.id); return async () => {}; },
    async resolve() { return {}; },
  };
  await registerPresetWithFallback(registry, [child, parent], { onStatus: (x) => statuses.push(x) });
  assert.deepEqual(ids, [child.id, parent.id]);
  assert.equal(statuses[0].phase, "registered");
});
