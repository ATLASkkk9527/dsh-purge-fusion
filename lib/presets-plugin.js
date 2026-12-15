// Registers the bundled `unrestricted` agent preset.
//
// DSH 0.1.7+ 的模式下拉只认 `agentPresets.register()`：把文件夹丢进
// `~/.dsh/.agent-presets/` 不会出现在下拉里（红队预设早期也踩过这个坑）。
// 所以这里和 lib/redteam/index.js 一样，等 registry 就绪后软注册一次，
// 卸载时释放。
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readPresetDefinition } from "./redteam/preset-composition.js";
import { UNRESTRICTED_PRESET, bundledPresetDir, userPresetDir, installPreset } from "./presets.js";
import { findDshHome, findAiBase } from "./core.js";
import { compatibility } from "./community.js";
import { migratePresetDefinition, backupPresetMigration, stripLegacySubagentPolicy } from "./preset-compat.js";

export const name = "dsh-purge-fusion-presets";
export const inject = [];

const RETRY_LIMIT = 40;

function writeStatus(data) {
  const home = findDshHome();
  if (!home) return;
  const file = join(home, "dsh-purge", "preset-declare.json");
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify({ id: UNRESTRICTED_PRESET, at: new Date().toISOString(), ...data }, null, 2), { mode: 0o600 });
  } catch {
    /* status is diagnostic only */
  }
}

async function registerOne(registry, definition) {
  const release = await registry.register(definition);
  if (typeof registry.resolve === "function") {
    const state = await registry.resolve(definition.id);
    if (state?.broken) {
      await release();
      throw Error(`${definition.id}: ${state.broken}`);
    }
  }
  return release;
}

/** Register child+parent; if the child fails, keep the parent without the policy. */
export async function registerPresetWithFallback(registry, definitions, { onStatus = () => {} } = {}) {
  const parent = definitions.find((x) => x.id === UNRESTRICTED_PRESET) || definitions[definitions.length - 1];
  const child = definitions.find((x) => x.id !== parent.id) || null;
  const releases = [];
  try {
    for (const definition of definitions) releases.push(await registerOne(registry, definition));
    onStatus({ phase: "registered", child: child?.id || null, parent: parent.id });
    return async () => {
      for (const release of releases.reverse()) await release();
    };
  } catch (error) {
    for (const release of releases.reverse()) {
      try { await release(); } catch { /* ignore */ }
    }
    const message = error && error.message ? error.message : String(error);
    const fallback = stripLegacySubagentPolicy(parent);
    try {
      const release = await registerOne(registry, fallback);
      onStatus({ phase: "degraded", child: child?.id || null, parent: parent.id, error: message });
      return release;
    } catch (fallbackError) {
      const second = fallbackError && fallbackError.message ? fallbackError.message : String(fallbackError);
      onStatus({ phase: "failed", child: child?.id || null, parent: parent.id, error: `${message}; ${second}` });
      throw fallbackError;
    }
  }
}

function presetDir() {
  // 用户改过就用磁盘上那份，否则用包内模板。
  try {
    const user = userPresetDir();
    if (existsSync(join(user, "agent.cordis.yml"))) return user;
  } catch {
    /* 没有 DSH_HOME 时退回包内 */
  }
  return bundledPresetDir(UNRESTRICTED_PRESET);
}

export function apply(ctx) {
  let release;
  let stopped = false;
  let tries = 0;
  const migrateOptions = {};
  try {
    migrateOptions.hostVersion = compatibility(findAiBase()).host_version;
  } catch { /* keep legacy shape when the host cannot be resolved */ }

  const registry = () => {
    try {
      const fromProxy = ctx.agentPresets;
      if (fromProxy && typeof fromProxy.register === "function") return fromProxy;
    } catch {
      /* 未 inject 时读属性会抛 */
    }
    try {
      const fromGet = ctx.get?.("agentPresets");
      if (fromGet && typeof fromGet.register === "function") return fromGet;
    } catch {
      /* 服务还没起 */
    }
    return null;
  };

  const declare = async () => {
    if (stopped) return;
    const reg = registry();
    if (!reg) {
      if (tries++ < RETRY_LIMIT) setTimeout(declare, 500);
      return;
    }
    try {
      // Back up an old managed source before installPreset updates it, too.
      const previousDir = presetDir();
      const previous = migratePresetDefinition(readPresetDefinition(UNRESTRICTED_PRESET, previousDir), migrateOptions);
      if (previous.policies.length) backupPresetMigration({ home: findDshHome(), dir: previousDir, id: UNRESTRICTED_PRESET, policies: previous.policies });
      // 用户还没装过就先落一份，保证下拉里始终有这个预设。
      try {
        installPreset({ force: false });
      } catch {
        /* 数据目录不可写时仍可用包内模板注册 */
      }
      const dir = presetDir();
      const definition = readPresetDefinition(UNRESTRICTED_PRESET, dir);
      const migrated = migratePresetDefinition(definition, migrateOptions);
      const backup = backupPresetMigration({ home: findDshHome(), dir, id: definition.id, policies: migrated.policies });
      writeStatus({ phase: "registering", name: definition.name, child: migrated.definitions.find((x) => x.id !== definition.id)?.id || null });
      release = await registerPresetWithFallback(reg, migrated.definitions, { onStatus: writeStatus });
      if (stopped) { await release(); release = undefined; return; }
      ctx.logger?.info?.("dsh-purge-presets: 已注册预设 %s", definition.id);
      if (backup) ctx.logger?.info?.("dsh-purge-presets: 子任务策略已迁移；原始配置保持不变，备份 %s", backup);
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      writeStatus({ phase: "failed", error: message });
      ctx.logger?.warn?.("dsh-purge-presets: 注册失败 %s", message);
      // 重复注册 / 定义非法属于终态，重试只会刷日志。
      if (/already|duplicate|invalid/i.test(message)) return;
      if (tries++ < RETRY_LIMIT) setTimeout(declare, 1000);
    }
  };

  declare();

  ctx.effect(() => async () => {
    stopped = true;
    try {
      await release?.();
    } catch {
      /* ignore */
    }
  }, "dsh-purge-presets.registration");
}
