// 融合契约：两代补丁表合并后的固定事实。
//
// 这个测试是 "89 条" 这个对外数字的唯一权威来源。任何一次补丁表的增删都必须先改它，
// 否则面板、自检、AGENTS.md 和用户心智会同时漂移。
import test from "node:test";
import assert from "node:assert/strict";
import * as core from "../lib/core.js";

const byId = (id) => core.ALL_PATCHES.find((p) => Number(p.id) === Number(id));

test("融合补丁表：88 条，id 唯一，五张基础表 + 融合层", () => {
  assert.equal(core.ALL_PATCHES.length, 89);
  const ids = core.ALL_PATCHES.map((p) => Number(p.id));
  assert.equal(new Set(ids).size, ids.length, "补丁 id 必须唯一");
  // 上游独有 / 社区独有的三条必须在场
  for (const id of [85, 86, 93]) assert.ok(byId(id), `缺少融合补丁 #${id}`);
  for (const id of [90, 91]) assert.ok(byId(id), `缺少基线补丁 #${id}`);
});

test("上游独有的 #85/#86 默认关闭并声明与 #90 互斥", () => {
  for (const id of [85, 86]) {
    const p = byId(id);
    assert.equal(p.disabledByDefault, true, `#${id} 必须默认关闭`);
    assert.equal(p.optIn, true, `#${id} 必须可选开启`);
    assert.deepEqual(p.conflictsWith, [90], `#${id} 必须声明与 #90 互斥`);
    assert.ok(p.replacements.length > 0);
    assert.ok(p.markers.length > 0);
  }
});

test("#93 退出追踪：桌面面、可选目标、受 fusion 策略控制", () => {
  const p = byId(93);
  assert.deepEqual(p.surfaces, ["desktop"]);
  assert.equal(p.optional, true);
  assert.equal(p.fusionFlag, "desktopExitTrace");
  assert.equal(core.patchEnabled(p), true, "默认策略下 #93 应启用");
  core.setFusionPolicy({ desktopExitTrace: false });
  assert.equal(core.patchEnabled(p), false, "配置关闭后 #93 不得参与统计");
  core.setFusionPolicy({ desktopExitTrace: true });
  assert.equal(core.patchEnabled(p), true);
});

test("互斥裁决：默认 #90 生效，#85/#86 不参与；显式 optIn #85 时 #90 让位", () => {
  assert.equal(core.exclusiveConflicts(core.ALL_PATCHES, []).size, 0, "默认不应有冲突");
  const with85 = core.exclusiveConflicts(core.ALL_PATCHES, [85]);
  assert.equal(with85.get(90), 85, "点名 #85 时 #90 应让位");
  assert.equal(with85.has(85), false, "赢家本身不算冲突");
  const with86 = core.exclusiveConflicts(core.ALL_PATCHES, [86]);
  assert.equal(with86.get(90), 86);
  const both = core.exclusiveConflicts(core.ALL_PATCHES, [85, 86]);
  assert.equal(both.get(90), 86, "显式清单里最后一条优先");
});

test("conflict 是软状态：不阻塞 ready，也不进失败分母", () => {
  assert.equal(core.patchStatusReady("conflict"), true);
  assert.equal(core.isPatchResultSoftOk({ status: "conflict" }), true);
});

test("融合策略只接受布尔值，未知键与脏值被忽略", () => {
  const before = core.getFusionPolicy();
  const after = core.setFusionPolicy({ desktopExitTrace: "yes", bogus: true });
  assert.equal(after.desktopExitTrace, before.desktopExitTrace);
  assert.equal(Object.hasOwn(after, "bogus"), false);
  core.setFusionPolicy(before);
});

test("1.1.71 老宿主锚点：并入但可分辨，且不与主锚点重复", () => {
  const p53 = byId(53);
  const p57 = byId(57);
  assert.equal(p53.legacyFrom, "dsh-purge 1.1.71");
  assert.equal(p57.legacyFrom, "dsh-purge 1.1.71");
  assert.equal(p53.legacyReplacements.length, 1);
  assert.equal(p57.legacyReplacements.length, 2);

  const sets = core.patchAnchorSets(p57);
  assert.equal(sets.main.length, p57.replacements.length, "主锚点集不能被 legacy 污染");
  assert.equal(sets.legacy.length, 2);

  // legacy 锚点若与主锚点同 pattern，会重复替换同一段文本。
  for (const p of [p53, p57]) {
    const mainPatterns = new Set(p.replacements.map((r) => String(r.pattern)));
    for (const r of p.legacyReplacements) {
      assert.equal(mainPatterns.has(String(r.pattern)), false, `#${p.id} legacy 锚点与主锚点重复`);
    }
  }
});

test("1.1.71 的 pi-ai 旧形状能被 legacy 锚点改写成白名单", () => {
  const p57 = byId(57);
  const oldShape = 'const role = model.reasoning && compat?.supportsDeveloperRole !== false ? "developer" : "system";';
  // 默认（新宿主）不启用老锚点：0.2.x 里同一行是历史文本，不能算"已打补丁"。
  assert.equal(core.applyReplacementsToText(oldShape, p57, "openai-completions.js").changed, false);
  const result = core.applyReplacementsToText(oldShape, p57, "openai-completions.js", { legacy: true });
  assert.equal(result.changed, true, "旧形状必须被判为已改写");
  assert.match(result.text, /api\.openai\.com/);
  assert.match(result.text, /\[dsh-purge\] developer role allowlist/);
});

test("1.1.71 的 web 禁止另开服务器文案：默认保留，legacy 才删除", () => {
  const p53 = byId(53);
  const sentence = "Do not start a replacement server unless the user asks; if one is needed, use a managed background job and verify its exact URL.";
  // 0.2.x 的 LEGACY 段落必须留给老会话做原文比对，所以默认（不启用 legacy）原样保留。
  const kept = `suffix: "${sentence}"`;
  assert.equal(core.applyReplacementsToText(kept, p53, "harness-dev-context/proxy.js", {}).changed, false);
  // 0.1.x 宿主里这句是活文案，legacy 锚点把它删掉。
  const removed = core.applyReplacementsToText(kept, p53, "harness-dev-context/proxy.js", { legacy: true });
  assert.equal(removed.changed, true);
  assert.equal(removed.text.includes("Do not start a replacement server"), false, "老宿主的禁止句应被删掉");
});

test("legacyAnchorsEnabled 只对 0.1.x 宿主开启，未知/新宿主一律关闭", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const make = (version) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "purge-legacy-host-"));
    fs.mkdirSync(path.join(dir, "dsh-agent-loop"), { recursive: true });
    fs.writeFileSync(path.join(dir, "dsh-agent-loop", "package.json"), JSON.stringify({ name: "x", version }));
    return dir;
  };
  assert.equal(core.legacyAnchorsEnabled(make("0.1.7")), true);
  assert.equal(core.legacyAnchorsEnabled(make("0.2.1-rc.5")), false);
  assert.equal(core.legacyAnchorsEnabled(""), false, "没有宿主证据时不能猜");
  const previous = process.env.PURGE_LEGACY_ANCHORS;
  process.env.PURGE_LEGACY_ANCHORS = "1";
  assert.equal(core.legacyAnchorsEnabled(""), true, "环境变量可强制开启");
  process.env.PURGE_LEGACY_ANCHORS = "0";
  assert.equal(core.legacyAnchorsEnabled(make("0.1.7")), false, "环境变量可强制关闭");
  if (previous === undefined) delete process.env.PURGE_LEGACY_ANCHORS;
  else process.env.PURGE_LEGACY_ANCHORS = previous;
});
