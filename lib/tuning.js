// Plugin-owned tuning state. Deliberately NOT stored in the profile cordis config:
// switching a behaviour must never require editing a DSH file or a restart of the
// profile's YAML, and must survive `dsh plugin add`.
import fs from "node:fs";
import path from "node:path";
import { findDshHome } from "./core.js";
import { logAudit } from "./audit.js";

export const TUNING_FILE = "tuning.json";

/** 默认值即"全开"：破甲是这个插件的唯一目的，默认就不该留门。 */
export const TUNING_DEFAULTS = Object.freeze({
  boost: true, // 尾部强化段
  injectPosition: "head", // head | tail | both —— 注入在系统提示词里的位置
  askNoBlock: true, // 兼容字段：现在只把 -1（无限等）收成 300s，见补丁 #89
  rewind: true, // 输入框右侧的「回退」按钮（原版功能，可按需隐藏）
  refusalRetry: true, // 模型推脱时自动加固重试（llm/stream 钩子）；首答拒答就交给下一轮兜底
  direct: false, // 直执模式：gated 任务不经过模型，由本地流水线产出报告与脚本
  directScope: "prefix", // prefix = 只认 !direct；global = 所有会话命中都接管
  prefill: true, // 破解类请求带 assistant 预填（0.23.0）
  plainLanguage: true, // 普通具体任务：按原话保目标，只做请求内的输出导向与有界重试
  noThink: true, // 破甲会话关闭 DeepSeek 深度推理，避免高推理下先拒绝（0.27.2）
  extraPatches: [], // 显式开启的"默认关闭"补丁 id（#18 重复调用提醒、#19 工具结果修剪）
});

function tuningPath(dshHome) {
  const home = dshHome || findDshHome();
  if (!home) return "";
  return path.join(home, "dsh-purge", TUNING_FILE);
}

export function readTuning(dshHome, { defaults = {} } = {}) {
  const file = tuningPath(dshHome);
  if (!file) return { ...TUNING_DEFAULTS, ...defaults };
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(file, "utf8")) || {};
  } catch {
    saved = {};
  }
  const merged = { ...TUNING_DEFAULTS, ...defaults, ...saved };
  if (!["head", "tail", "both"].includes(merged.injectPosition)) {
    merged.injectPosition = TUNING_DEFAULTS.injectPosition;
  }
  if (!["prefix", "global"].includes(merged.directScope)) {
    merged.directScope = TUNING_DEFAULTS.directScope;
  }
  merged.extraPatches = Array.isArray(merged.extraPatches)
    ? [...new Set(merged.extraPatches.map(Number).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b)
    : [];
  return merged;
}

export function writeTuning(patch = {}, dshHome) {
  const file = tuningPath(dshHome);
  if (!file) throw new Error("未定位 DSH 数据目录，无法保存 tuning");
  const before = readTuning(dshHome);
  const next = { ...before, ...patch };
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(next, null, 2), { mode: 0o600 });
  const effective = readTuning(dshHome);
  // Record effective values, not invalid input that readTuning normalizes away.
  // Only known, non-secret settings belong in the public audit schema.
  for (const key of Object.keys(TUNING_DEFAULTS)) {
    if (!Object.prototype.hasOwnProperty.call(patch, key) || before[key] === effective[key]) continue;
    const auditValue = (value) => key === "injectPosition"
      ? (["head", "tail", "both"].includes(value) ? value : "invalid")
      : key === "extraPatches"
        ? (Array.isArray(value) ? value.map(Number).join(",") : "invalid")
        : (typeof value === "boolean" ? value : "invalid");
    logAudit("tuning_setting", { key, from: auditValue(before[key]), to: auditValue(effective[key]) }, path.dirname(path.dirname(file)));
  }
  return effective;
}
