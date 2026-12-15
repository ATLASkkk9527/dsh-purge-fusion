import { test } from "node:test";
import assert from "node:assert/strict";
import { ALL_PATCHES } from "../lib/core.js";
import { validatePatches } from "../lib/patch-schema.js";

test("the shipped patch table passes structural validation", () => {
  assert.deepEqual(validatePatches(ALL_PATCHES), []);
  assert.equal(ALL_PATCHES.length, 89);
});

test("duplicate ids and empty names are rejected", () => {
  const errors = validatePatches([
    { id: 1, name: "a", layer: "代码" },
    { id: 1, name: "", layer: "代码" },
  ]);
  assert.ok(errors.some((e) => /id 重复/.test(e)));
  assert.ok(errors.some((e) => /name 为空/.test(e)));
});
