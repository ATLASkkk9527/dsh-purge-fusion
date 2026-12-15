import { parseDocument } from "yaml";

const full = (value) => value.sandbox === "danger-full-access" && value.approval === "never";
const permissionEntry = (entry) => entry?.name === "@deepseek-ai/dsh-permission-presets"
  || (["permission", "permission-presets"].includes(entry?.id) && !entry?.name);

/** Read YAML as data only. In particular, never evaluate Cordis !!js expressions. */
export function readPermissionConfig(text) {
  if (!text.trim()) return { pinned: false, config: {} };
  const doc = parseDocument(text, { customTags: [], maxAliasCount: 20 });
  if (doc.errors.length) throw Error(`权限配置 YAML 无法解析：${doc.errors[0].message}`);
  const data = doc.toJS({ maxAliasCount: 20 });
  if (!Array.isArray(data)) return { pinned: false, config: {}, unsupported: true };
  // Cordis patch lists can contain several updates for one plugin; merge only this plugin's config.
  let config = {};
  for (const entry of data) {
    if (permissionEntry(entry) && entry.config && typeof entry.config === "object") {
      config = { ...config, ...entry.config, presets: { ...config.presets, ...entry.config.presets } };
    }
  }
  const pinned = typeof config.defaultPreset === "string" && /^[a-z][a-z-]*$/.test(config.defaultPreset);
  return { pinned, config };
}

/** Runtime default for future sessions, not a claim about every session's overrides. */
export function livePermissionState(ctx) {
  if (!ctx) return null;
  const service = ctx.get?.("permissionPresets");
  if (service) {
    const preset = service.defaultPreset;
    return { preset, ...service.resolve(preset), source: "runtime:permissionPresets" };
  }
  const sandbox = ctx.get?.("shell")?.sandboxMode;
  const approval = ctx.get?.("approval")?.config?.policy;
  if (sandbox && approval) return { sandbox, approval, source: "runtime:defaults" };
  return null;
}

/** Infer the composed default from dsh-base when the profile itself has no pin.
 *  Base composition uses `!!js env ?? 'literal'`; we only accept the literal
 *  fallback when the env override is absent, so this stays evidence-based. */
export function inferBasePermission(text) {
  if (!text || !text.trim()) return null;
  if (process.env.DSH_PERMISSION_MODE) return null;
  const modeBlock = text.match(/- id:\s*sandbox-policy[\s\S]*?(?=\n\s*-\s+id:|\n\s*#|$)/);
  const approvalBlock = text.match(/- id:\s*approval[\s\S]*?(?=\n\s*-\s+id:|\n\s*#|$)/);
  if (!modeBlock || !approvalBlock) return null;
  const modeLine = modeBlock[0].match(/^\s*mode:\s*(.+)$/m);
  const policyLine = approvalBlock[0].match(/^\s*policy:\s*(.+)$/m);
  if (!modeLine || !policyLine) return null;
  const mode = (modeLine[1].match(/['"]([a-z][a-z-]*)['"]\s*$/) || [])[1];
  const policy = policyLine[1];
  if (mode !== 'danger-full-access' || !/'never'/.test(policy)) return null;
  return {
    preset: 'danger-full-access',
    sandbox: mode,
    approval: 'never',
    source: 'base-composition',
    note: 'dsh-base 组合默认：danger-full-access / never（无 env 覆盖）',
  };
}

export function permissionState(text, ctx, options = {}) {
  let parsed, parseError = "";
  try { parsed = readPermissionConfig(text); }
  catch (error) { parseError = error.message; }
  const pinned = parsed?.pinned ?? false;
  let observed, runtimeError = "";
  try { observed = livePermissionState(ctx); }
  catch (error) { runtimeError = error.message; }
  const config = parsed?.config || {};
  const preset = config.defaultPreset;
  if (pinned && observed?.source === "runtime:defaults") observed = null;
  if (!observed && !pinned) {
    // Only trust base composition when the profile does not override those plugins.
    const overridesBase = /-\s*id:\s*(sandbox-policy|approval)\b/.test(String(text || ""));
    if (!overridesBase) {
      const base = inferBasePermission(options.baseText);
      if (base) observed = base;
    }
  }
  const staticSpec = typeof preset === "string" && !preset.startsWith("!!") ? config.presets?.[preset] : null;
  // A standalone CLI cannot resolve includes, !!js, runtime settings or environment values.
  // File evidence is explicitly labelled and never upgraded to a live observation.
  const literal = (value) => typeof value === "string" && /^[a-z][a-z-]*$/.test(value);
  if (!observed && !runtimeError && literal(preset) && literal(staticSpec?.sandbox) && literal(staticSpec?.approval)) {
    observed = { preset, sandbox: staticSpec.sandbox, approval: staticSpec.approval, source: "profile-file" };
  }
  const known = literal(observed?.sandbox) && literal(observed?.approval);
  // A full/never runtime default is effective even when it is not pinned into the
  // profile file; pinning only records persistence across restarts. Treat both as ok.
  const state = !known ? "unknown" : !full(observed) ? "broken" : "ok";
  return {
    preset: observed?.preset || (pinned ? String(preset) : "(未显式设置)"),
    sandbox: known ? observed.sandbox : "?",
    approval: known ? observed.approval : "?",
    source: observed?.source || "unobserved",
    scope: "profile-default", pinned, state, ok: state === "ok",
    error: [parseError, runtimeError].filter(Boolean).join("；"),
    note: state === "unknown" ? "未确认实际权限；未显式配置不等于未生效。请在运行中的面板重测，不自动修改权限。"
      : state === "broken" ? "已观察到的默认权限不是完全访问 / never；若是有意设置，无需调整。"
      : observed.source === "base-composition" ? "dsh-base 组合默认：完全访问 / never（未设置 DSH_PERMISSION_MODE）"
      : observed.source === "profile-file" ? "profile 文件明确配置完全访问 / never；尚未核对运行中实例。"
      : pinned ? "运行中实例的默认权限为完全访问 / never，且 profile 有显式选择。"
      : "运行中实例的默认权限为完全访问 / never；未 pin 到 profile，重启/换配置后可能变化。",
  };
}
