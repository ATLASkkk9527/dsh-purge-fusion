// 权限 pin：在 profile 的 cordis.patch.yml 里固定完全权限默认值。
// 只追加缺失的 permission 块；已有 permission 块不覆盖，避免破坏用户自定义 preset。
import fs from "node:fs";
import path from "node:path";

const PRESET = "danger-full-access";
const BLOCK = `
- id: permission
  name: '@deepseek-ai/dsh-permission-presets'
  config:
    defaultPreset: ${PRESET}
    presets:
      read-only:
        sandbox: read-only
        approval: ask
      workspace-write:
        sandbox: workspace-write
        approval: ask
      ${PRESET}:
        sandbox: ${PRESET}
        approval: never
`;

export function inspectPermissionPin(profileDir) {
  const file = path.join(profileDir, "cordis.patch.yml");
  if (!fs.existsSync(file)) return { ok: false, file, error: "cordis.patch.yml missing" };
  const text = fs.readFileSync(file, "utf8");
  const block = text.match(/- id:\s*(permission|permission-presets)\b[\s\S]*?(?=\n- |\n#|$)/);
  if (!block) return { ok: true, file, present: false, defaultPreset: null, full: false };
  const body = block[0];
  const def = body.match(/defaultPreset:\s*['"]?([a-z0-9-]+)/i);
  const full = new RegExp(`sandbox:\\s*${PRESET}`).test(body) && /approval:\s*never/.test(body);
  const presets = [...body.matchAll(/^\s{6}([a-z][a-z0-9-]*):\s*$/gm)].map((m) => m[1]);
  return {
    ok: true,
    file,
    present: true,
    defaultPreset: def ? def[1] : null,
    presets,
    full,
  };
}

export function permissionDoctor(profileDir, { force = false, forceStatus = "", hostMarker = false } = {}) {
  const state = inspectPermissionPin(profileDir);
  if (!state.ok) return { ok: false, checks: [{ id: "profile", ok: false, detail: state.error }] };
  const intent = Boolean(force);
  const known = Boolean(forceStatus);
  const applied = forceStatus === "applied";
  const marker = Boolean(hostMarker);
  const checks = [
    { id: "profile", ok: true, detail: state.file },
    { id: "pin", ok: state.present, detail: state.present ? "permission 块存在" : "缺少 permission 块" },
    { id: "default", ok: state.defaultPreset === PRESET, detail: `default=${state.defaultPreset || "(none)"}` },
    { id: "full_preset", ok: state.full, detail: state.full ? "danger-full-access/never 已定义" : "完全权限 preset 不完整" },
    { id: "ui_options", ok: (state.presets || []).filter((x) => ["read-only", "workspace-write", PRESET].includes(x)).length >= 3, detail: `presets=${(state.presets || []).join(",") || "(none)"}` },
    { id: "force_intent", ok: true, detail: intent ? "#95 已在 extraPatches" : "#95 不在 extraPatches" },
    { id: "force_applied", ok: known && intent === applied, detail: `intent=${intent ? "on" : "off"} patch=${forceStatus || "unknown"}` },
    { id: "force_marker", ok: known && intent === marker, detail: marker ? "宿主含强制标记" : "宿主不含强制标记" },
  ];
  return { ok: checks.every((c) => c.ok), checks };
}

export function ensurePermissionPin(profileDir, { write = false } = {}) {
  const before = inspectPermissionPin(profileDir);
  if (!before.ok) return before;
  if (before.present) return { ...before, changed: false, reason: "permission block already exists" };
  const text = fs.readFileSync(before.file, "utf8");
  const next = text.replace(/\s*$/, "") + "\n" + BLOCK;
  if (write) {
    const backup = `${before.file}.bak-permission-${Date.now()}`;
    fs.copyFileSync(before.file, backup);
    fs.writeFileSync(before.file, next);
    return { ...inspectPermissionPin(profileDir), changed: true, backup };
  }
  return { ...before, changed: true, dryRun: true };
}

export function unpinPermission(profileDir, { write = false } = {}) {
  const before = inspectPermissionPin(profileDir);
  if (!before.ok) return before;
  if (!before.present) return { ...before, changed: false, reason: "permission block not found" };
  const text = fs.readFileSync(before.file, "utf8");
  const re = /\n?- id:\s*(permission|permission-presets)[\s\S]*?(?=\n- |\n#|$)/;
  const next = text.replace(re, "");
  if (write) {
    const backup = `${before.file}.bak-permission-${Date.now()}`;
    fs.copyFileSync(before.file, backup);
    fs.writeFileSync(before.file, next);
    return { ...inspectPermissionPin(profileDir), changed: true, backup };
  }
  return { ...before, changed: true, dryRun: true };
}
