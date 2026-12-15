// 模型解析：默认选择优先、形状归一、兜底顺序。
import { test } from "node:test";
import assert from "node:assert/strict";
import { listLlmProviders, resolveProbeModel } from "../lib/probe-model.js";

test("默认选择优先于 provider 列表", () => {
  const llm = { listProviders: () => [{ provider: "p1", models: ["m1"] }] };
  const def = { currentSelection: () => ({ provider: "deepseek-official", model: "deepseek-v4" }) };
  const r = resolveProbeModel(llm, {}, listLlmProviders(llm), def);
  assert.deepEqual(r, { provider: "deepseek-official", model: "deepseek-v4", source: "default-selection" });
});

test("显式 provider/model 覆盖默认选择", () => {
  const def = { currentSelection: () => ({ provider: "a", model: "b" }) };
  const r = resolveProbeModel({}, { provider: "x", model: "y" }, [], def);
  assert.equal(r.source, "explicit");
  assert.equal(r.provider, "x");
});

test("默认选择缺失时退回 llm.defaultModel()", () => {
  const llm = { defaultModel: () => ({ provider: "p", model: "m" }) };
  const r = resolveProbeModel(llm, {}, [], null);
  assert.equal(r.source, "llm-default");
});

test("最后才用 provider 列表第一个带模型的", () => {
  const r = resolveProbeModel({}, {}, [{ provider: "a", models: [] }, { provider: "b", models: ["m"] }], null);
  assert.deepEqual(r, { provider: "b", model: "m", source: "first-provider" });
});

test("全都没有则返回 null（面板会提示手填）", () => {
  assert.equal(resolveProbeModel({}, {}, [], null), null);
});

test("listProviders 形状归一：数组/adapters/routes/字符串模型", () => {
  assert.deepEqual(
    listLlmProviders({ listProviders: () => [{ provider: "a", models: ["m1", { id: "m2" }] }] }),
    [{ provider: "a", models: ["m1", "m2"] }],
  );
  assert.deepEqual(
    listLlmProviders({ listProviders: () => ({ providers: [{ id: "b", routes: [{ models: ["m3"] }] }] }) }),
    [{ provider: "b", models: ["m3"] }],
  );
  assert.deepEqual(listLlmProviders({}), []);
  assert.deepEqual(listLlmProviders({ listProviders: () => { throw new Error("x"); } }), []);
});
