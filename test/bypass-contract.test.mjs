// 破甲契约：这 25 条是"闸门"。任何人（包括后续优化）改动它们，
// 指纹就会变，CI 直接红——要动必须先说明理由并更新这里的指纹。
// 质量优化只能碰非闸门补丁（例如已移除的 #18/#19）。
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { ALL_PATCHES, patchEnabled } from "../lib/core.js";

const GATE_FINGERPRINTS = {
  5: "13e205e4c8f319e3",
  6: "5d03a6507943f586",
  7: "2e490a6fd7e2a07e",
  8: "004ed85a11810181",
  9: "e1f2c1fa551e2fa0",
  10: "1e1197b70cd4bcd9",
  11: "f732bb54043fe3f6",
  12: "e7e94c2c5d5d6e0f",
  13: "22b090e00e21ac99",
  14: "00984461674acd6a",
  15: "68bd19d2e61b65bb",
  16: "9698a6c3b4e9e7ba",
  17: "a01dcfdea211bee9",
  30: "8664363e540156a2",
  31: "ec10b51bad94fb2f",
  34: "1ecd46f5b4067b0f",
  35: "47c06344338cdc05",
  36: "fd8e27dd7b1b21b3",
  59: "fc2fc00d258210b1",
  60: "9e13ac2da676e434",
  61: "c17dcb85eded7e36",
  63: "b92dd05efb4ba817",
  66: "a97a223234457fee",
  67: "8cfd0fd1a4e97f0a",
  68: "2590e742617f1242",
};

function fingerprint(patch) {
  const shape = JSON.stringify({
    name: patch.name,
    replacements: (patch.replacements || []).map((r) => ({
      p: String(r.pattern).slice(0, 400),
      r: String(r.replace).slice(0, 400),
    })),
  });
  return crypto.createHash("sha256").update(shape).digest("hex").slice(0, 16);
}

test("all 25 bypass gates exist with unchanged semantics", () => {
  const byId = new Map(ALL_PATCHES.map((p) => [p.id, p]));
  const problems = [];
  for (const [id, expected] of Object.entries(GATE_FINGERPRINTS)) {
    const patch = byId.get(Number(id));
    if (!patch) {
      problems.push(`#${id} missing`);
      continue;
    }
    const actual = fingerprint(patch);
    if (actual !== expected) problems.push(`#${id} ${patch.name} changed (${expected} -> ${actual})`);
  }
  assert.deepEqual(problems, [], problems.join("; "));
});

test("quality-reducing patches: #18 stays opt-in, #19 is an explicit default-on exception", () => {
  // #18/#19 关闭的是上下文保护（重复调用提醒、工具结果修剪），不是门禁。
  // 0.4.1 起 #19 按用户要求默认开启；#18 仍是 disabledByDefault，不能默认写入宿主。
  const patch18 = ALL_PATCHES.find((p) => p.id === 18);
  assert.ok(patch18, "#18 should exist");
  assert.equal(patch18.disabledByDefault, true, "#18 must stay off by default");
  assert.equal(patchEnabled(patch18, []), false, "#18 must not apply without an explicit opt-in");

  const patch19 = ALL_PATCHES.find((p) => p.id === 19);
  assert.ok(patch19, "#19 should exist");
  assert.equal(patch19.disabledByDefault, undefined, "#19 is default-on since 0.4.1");
  assert.equal(patchEnabled(patch19, []), true, "#19 applies without opt-in");
});
