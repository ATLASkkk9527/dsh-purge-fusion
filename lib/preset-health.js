import fs from "node:fs";
import path from "node:path";
import { findDshHome } from "./core.js";
import { userPresetDir, UNRESTRICTED_PRESET } from "./presets.js";

/** Read the preset registration health written by presets-plugin. */
export function presetHealth(home = findDshHome()) {
  const statusFile = home ? path.join(home, "dsh-purge", "preset-declare.json") : "";
  let raw = null;
  try { raw = statusFile && fs.existsSync(statusFile) ? JSON.parse(fs.readFileSync(statusFile, "utf8")) : null; }
  catch (error) {
    return { ok: false, state: "broken", note: `preset-declare.json 无法解析：${error.message}`, applied: 0, total: 1, broken: [{ id: UNRESTRICTED_PRESET, status: "unreadable" }], detail: { file: statusFile } };
  }
  let installed = false;
  let file = "";
  try {
    const dir = userPresetDir(home, UNRESTRICTED_PRESET);
    file = path.join(dir, "agent.cordis.yml");
    installed = fs.existsSync(file);
  } catch { /* no home */ }
  if (!raw) {
    return {
      ok: true, state: "na", note: installed ? "预设文件存在，但没有注册状态记录" : "没有找到无限制模式预设",
      applied: 0, total: 1, broken: [], detail: { file, phase: null },
    };
  }
  const phase = String(raw.phase || "unknown");
  const ok = phase !== "failed";
  return {
    ok,
    state: ok ? (phase === "degraded" ? "degraded" : "ok") : "broken",
    note: phase === "degraded"
      ? `主预设已注册，子预设失败：${raw.error || "unknown"}`
      : phase === "failed"
        ? `预设注册失败：${raw.error || "unknown"}`
        : `预设已注册：${raw.parent || raw.id || UNRESTRICTED_PRESET}`,
    applied: ok ? 1 : 0,
    total: 1,
    broken: ok ? [] : [{ id: raw.id || UNRESTRICTED_PRESET, status: phase }],
    detail: { ...raw, file, installed },
  };
}
