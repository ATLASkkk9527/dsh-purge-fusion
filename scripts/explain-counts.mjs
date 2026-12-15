#!/usr/bin/env node
/**
 * 数字解释器：为什么「89 条补丁表」显示成「66/72」。
 *
 * 三个数字的关系：
 *   总表 89  = ALL_PATCHES.length
 *   分母 72  = 89 − 明确不适用的条目（默认关闭 / 面不匹配 / 目标未安装且可选 / 撤销型无需处理）
 *   分子 66  = 分母内真正 applied 或 already 的条目
 *
 * 这个脚本可以从任意位置运行：优先用同包 ../lib，找不到就加载
 * <profile>/node_modules/dsh-purge-fusion/lib（因此可以放在 vm-kit 里直接跑）。
 *
 * 用法：
 *   node explain-counts.mjs
 *   node explain-counts.mjs --profile desktop
 *   node explain-counts.mjs --host "<resources>\app\dsh\node_modules\@deepseek-ai"
 * 只读，不写盘。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? String(argv[i + 1] || "") : "";
};

const home = flag("--home") || process.env.DSH_HOME || path.join(process.env.USERPROFILE || process.env.HOME || "", ".dsh");
const profileName = flag("--profile") || process.env.DSH_PROFILE || "desktop";
const profileDir = process.env.PURGE_PROFILE_DIR || path.join(home, "profiles", profileName);

async function loadPlugin() {
  const local = path.resolve(here, "..", "lib", "core.js");
  if (fs.existsSync(local)) return pathToFileURL(local).href;
  const installed = path.join(profileDir, "node_modules", "dsh-purge-fusion", "lib", "core.js");
  if (fs.existsSync(installed)) return pathToFileURL(installed).href;
  throw new Error(`找不到插件代码：试过 ${local} 与 ${installed}`);
}

const coreUrl = await loadPlugin();
const loader = (file) => import(new URL(file, coreUrl).href);

const core = await loader("core.js");
const selfcheck = await loader("selfcheck.js");
const instance = await loader("instance.js");

const host = flag("--host") || process.env.DSH_BASE || instance.currentHost() || "";
if (!host) {
  console.error("定位不到宿主。用 --host 指定 <resources>\\app\\dsh\\node_modules\\@deepseek-ai");
  process.exit(2);
}

const surface = instance.hostSurface(host);
const status = await core.patchStatus(host, core.ALL_PATCHES, { surface, dshHome: home });
const tally = selfcheck.tallyPatchStatus(status, core.ALL_PATCHES);

// 与自检同一套"不适用"判定（见 lib/selfcheck.js notApplicable）
const notApplicable = (patch) => {
  const value = status[patch.id];
  return value === "na" || value === "off" || value === "disabled" || value === "conflict" ||
    (value === "not_needed" && patch.id === 76) ||
    (value === "missing_file" && !!patch.optional) ||
    (value === "skipped" && !!patch.settleWhenAbsent);
};

const groups = new Map();
for (const patch of core.ALL_PATCHES) {
  const value = status[patch.id] || "unknown";
  if (!groups.has(value)) groups.set(value, []);
  groups.get(value).push(patch);
}
const ids = (list) => list.map((p) => `#${p.id}`).join(", ") || "—";
const excluded = core.ALL_PATCHES.filter(notApplicable);
const excludedSet = new Set(excluded.map((p) => p.id));
const required = core.ALL_PATCHES.filter((p) => !excludedSet.has(p.id));
const ineffective = required.filter((p) => !["applied", "already"].includes(status[p.id]));

const total = core.ALL_PATCHES.length;
const denominator = required.length;
const effective = denominator - ineffective.length;

console.log(`补丁数字拆解 · host=${surface} · profile=${profileName}`);
console.log(`  host: ${host}`);
console.log("");
console.log(`  总表            ${total}`);
console.log(`  计入分母        ${denominator}   (${total} − ${excluded.length} 条明确不适用)`);
console.log(`  已生效          ${effective}`);
console.log(`  未生效          ${ineffective.length}`);
console.log("");
console.log("  不计入分母的条目（不是失败）：");
for (const [key, label] of [
  ["disabled", "默认关闭 / 未 optIn"],
  ["na", "当前面不适用（surface 不匹配）"],
  ["conflict", "互斥让位（#90 与 #85/#86）"],
  ["missing_file", "目标未安装（可选补丁）"],
  ["skipped", "撤销型：宿主本来就没有"],
  ["not_needed", "只读核对后无需处理"],
  ["off", "按选择关闭"],
]) {
  const list = (groups.get(key) || []).filter((p) => excludedSet.has(p.id));
  if (list.length) console.log(`    ${label.padEnd(26)} ${String(list.length).padStart(2)}  ${ids(list)}`);
}
console.log("");
if (!ineffective.length) {
  console.log("  未生效的条目：无（分母内全部生效）");
} else {
  console.log("  未生效的条目（这些才值得看）：");
  for (const patch of ineffective) {
    const value = status[patch.id] || "unknown";
    const soft = ["skipped", "missing_file", "not_needed"].includes(value) ? "  ← 软状态，不算失败" : "";
    console.log(`    #${String(patch.id).padEnd(2)} ${value.padEnd(15)} ${patch.name}${soft}`);
  }
  const pending = ineffective.filter((p) => status[p.id] === "pending").length;
  const drifted = ineffective.filter((p) => ["drifted", "pattern_not_found", "partial"].includes(status[p.id])).length;
  console.log("");
  if (pending) console.log(`  → ${pending} 条 pending：点「应用」后再退出重开一次`);
  if (drifted) console.log(`  → ${drifted} 条 drifted/partial：宿主文案变了，跑 diagnose 看候选落点`);
}
console.log("");
console.log(`  自检口径：applied ${tally.applied}/${tally.total}，不适用 ${tally.not_applicable}，partial ${tally.partial}`);
console.log("  说明：分母只统计「本该在这台宿主上生效」的条目；89 是补丁表总条数，两者本来就不该相等。");
