#!/usr/bin/env node
/**
 * 虚拟机 / 全新宿主验收脚本（只读）。
 *
 * 目的：在「全新 DSH + 只装了本插件」的环境里，用一条命令回答四个问题：
 *   1. 装进去的是不是这个版本、这个包；
 *   2. profile 的接线是否真的让本插件生效（而不是旧包还在抢入口）；
 *   3. 89 条补丁在这台宿主上的真实状态（应用前 / 应用后都能跑）；
 *   4. 宿主与换包处于什么阶段，下一步该做什么。
 *
 * 只读：不写宿主、不 apply、不重启、不改 profile。
 *
 * 用法（装好之后，从安装副本里跑）：
 *   node "<DSH_HOME>/profiles/<profile>/node_modules/dsh-purge-fusion/scripts/vm-acceptance.mjs"
 * 开发态：
 *   node scripts/vm-acceptance.mjs --host "<resources>/app/dsh/node_modules/@deepseek-ai"
 * 参数：
 *   --profile <name>   指定 profile（默认 DSH_PROFILE / 唯一已初始化 profile）
 *   --home <dir>       指定 DSH_HOME
 *   --host <aiBase>    指定 @deepseek-ai 根
 *   --json             机器可读输出
 * 退出码：0 = PASS/WARN，1 = FAIL（存在必须处理的阻断项）
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? String(argv[i + 1] || "") : "";
};
const asJson = argv.includes("--json");

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

const rows = [];
const add = (level, id, title, detail, fix = "") => rows.push({ level, id, title, detail: String(detail ?? ""), fix });

/** PASS=0，WARN=1，FAIL=2 */
const rank = { PASS: 0, WARN: 1, FAIL: 2 };

/** 从任意 aiBase 形式反推 resources 目录（兼容 app\、app.asar\、无 dsh\ 前缀）。 */
function resourcesOf(hostBase) {
  const text = String(hostBase || "");
  const lower = text.toLowerCase();
  const at = lower.indexOf("\\resources\\") >= 0 ? lower.indexOf("\\resources\\")
    : lower.indexOf("/resources/") >= 0 ? lower.indexOf("/resources/")
    : -1;
  if (at >= 0) return text.slice(0, at + "\\resources".length);
  // 兜底：砍掉 node_modules 之后的部分，再向上找 app*/resources
  const cut = lower.lastIndexOf("node_modules");
  let dir = cut > 0 ? text.slice(0, cut) : text;
  dir = dir.replace(/[\\/]+$/, "");
  for (const leaf of ["app.asar.unpacked", "app.asar", "app", "dsh"]) {
    if (dir.toLowerCase().endsWith("\\" + leaf) || dir.toLowerCase().endsWith("/" + leaf)) {
      dir = dir.slice(0, dir.length - leaf.length - 1);
    }
  }
  return dir;
}

/** aiBase 落在 asar 归档内时，普通 node 读不到文件，补丁状态不可信。 */
function isInsideAsar(hostBase) {
  return /app\.asar(\\.unpacked)?[\\/]/i.test(String(hostBase || "")) && !/app\.asar\.unpacked[\\/]/i.test(String(hostBase || ""));
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

const pkg = readJson(path.join(root, "package.json")) || {};
const PACKAGE = pkg.name || "dsh-purge-fusion";
const VERSION = pkg.version || "?";

// ── 1. 包自身 ────────────────────────────────────────────────────────────────
add(fs.existsSync(path.join(root, "lib", "index.js")) ? "PASS" : "FAIL", "package.entry",
  "插件入口存在", path.join(root, "lib", "index.js"));
const clientBundle = path.join(root, "client.js");
const clientBytes = fs.existsSync(clientBundle) ? fs.statSync(clientBundle).size : 0;
add(clientBytes > 100_000 ? "PASS" : "FAIL", "package.client",
  "面板产物", `${clientBytes} 字节（应 > 100KB）`);

// ── 2. profile 接线 ──────────────────────────────────────────────────────────
const env = process.env;
const home = flag("--home") || env.DSH_HOME || path.join(env.USERPROFILE || env.HOME || "", ".dsh");
const explicitProfileDir = env.PURGE_PROFILE_DIR || "";
const profileName = flag("--profile") || env.DSH_PROFILE || "";

function resolveProfileDir() {
  const profiles = path.join(home, "profiles");
  if (explicitProfileDir) return explicitProfileDir;
  if (!fs.existsSync(profiles)) return "";
  const dirs = fs.readdirSync(profiles).map((n) => path.join(profiles, n))
    .filter((d) => fs.existsSync(path.join(d, "package.json")));
  if (profileName) {
    const hit = dirs.find((d) => path.basename(d) === profileName);
    return hit || "";
  }
  return dirs.length === 1 ? dirs[0] : "";
}
const profileDir = resolveProfileDir();
add(profileDir ? "PASS" : "FAIL", "profile.located",
  "定位 profile", profileDir || `未找到（home=${home}）`,
  "设置 DSH_HOME / DSH_PROFILE，或用 --profile / --home 指定");

let profileManifest = null;
let patchLayerText = "";
if (profileDir) {
  profileManifest = readJson(path.join(profileDir, "package.json"));
  try { patchLayerText = fs.readFileSync(path.join(profileDir, "cordis.patch.yml"), "utf8"); } catch { /* 允许没有 */ }
}
const bundles = Array.isArray(profileManifest?.dsh?.profile?.bundles) ? profileManifest.dsh.profile.bundles : [];
add(bundles.includes(PACKAGE) ? "PASS" : "FAIL", "profile.bundle",
  "profile bundles 含本插件", bundles.join(", ") || "(空)",
  `dsh plugin --profile ${path.basename(profileDir) || "<p>"} add "file:<解压目录>"`);

// 关键：profile 层若有 id: dsh-purge 的 insert，会覆盖 bundle 层，旧插件继续生效。
const hijack = /(^|\n)\s*-?\s*id:\s*dsh-purge\s*(\n|$)/.test(patchLayerText);
add(hijack ? "FAIL" : "PASS", "profile.hijack",
  "profile 未抢占 id: dsh-purge",
  hijack ? "发现 `id: dsh-purge` 的 insert：旧插件仍会加载，fusion 只是并列" : "未见冲突行",
  "删掉 profile cordis.patch.yml 里 `id: dsh-purge` 的 insert，再重启");

const installedDir = profileDir ? path.join(profileDir, "node_modules", PACKAGE) : "";
const installedPkg = installedDir ? readJson(path.join(installedDir, "package.json")) : null;
add(installedPkg ? "PASS" : "FAIL", "profile.installed",
  "已安装副本", installedPkg ? `${installedPkg.name}@${installedPkg.version}` : "未找到 node_modules 下的安装",
  "确认 pnpm 安装完成：dsh plugin --profile <p> add <tgz>");

// 运行副本与安装副本版本是否一致（避免"改了代码没装"）
if (installedPkg) {
  add(installedPkg.version === VERSION ? "PASS" : "WARN", "profile.version",
    "运行版本 = 安装版本", `运行 ${VERSION} / 安装 ${installedPkg.version}`,
    "重新安装或重新打包后再测");
}

// ── 3. 宿主与兼容性 ──────────────────────────────────────────────────────────
let core = null;
let hostInfo = { version: "unknown", surface: "unknown", qualified: null, message: "" };
let hostBase = flag("--host") || env.DSH_BASE || "";
let patchTally = null;
let drift = null;
try {
  core = await import(new URL("../lib/core.js", import.meta.url));
  const instance = await import(new URL("../lib/instance.js", import.meta.url));
  const community = await import(new URL("../lib/community.js", import.meta.url));
  const host = hostBase || instance.currentHost() || "";
  if (host) {
    hostBase = host;
    const compat = community.compatibility(host);
    hostInfo = {
      version: compat.host_version || "unknown",
      surface: instance.hostSurface(host),
      qualified: compat.qualified,
      message: compat.message || "",
    };
  }
} catch (error) {
  add("FAIL", "host.import", "加载插件模块", error.message);
}

add(hostBase ? "PASS" : "FAIL", "host.located",
  "定位宿主 @deepseek-ai", hostBase || "未定位",
  "用 --host 指定，或设 DSH_BASE 指向 <resources>/app/dsh/node_modules/@deepseek-ai");
if (hostBase) {
  const compatLevel = hostInfo.qualified === true ? "PASS" : hostInfo.qualified === false ? "FAIL" : "WARN";
  add(compatLevel, "host.compat",
    `宿主兼容性（surface=${hostInfo.surface}）`,
    `${hostInfo.version} · ${hostInfo.message}`,
    hostInfo.qualified === false ? "换用兼容版本宿主，或先跑 diagnose 看锚点" : "");
}

// 换包状态：全新宿主应该是 sealed（还没解包）
let handoff = null;
try {
  const resources = resourcesOf(hostBase);
  const stateFile = path.join(resources, "app.asar.purge-handoff.json");
  handoff = readJson(stateFile);
  const sealed = fs.existsSync(path.join(resources, "app.asar"));
  add("PASS", "host.aspect",
    "宿主形态", sealed ? "app.asar 仍密封（全新态；「应用」会触发解包换包）" : "已解包目录",
    "");
  if (handoff?.phase) {
    add(handoff.phase === "complete" ? "PASS" : "WARN", "host.handoff",
      "上次换包阶段", `${handoff.phase}${handoff.detail ? " · " + handoff.detail : ""}`,
      handoff.phase === "complete" ? "" : "读取 resources/app.asar.purge-handoff.json 与同名 .log");
  }
} catch { /* 没有换包记录是正常的 */ }

// ── 4. 89 条补丁的真实状态 ───────────────────────────────────────────────────
if (core && hostBase && isInsideAsar(hostBase)) {
  // 归档内的路径普通 node 读不了：这里读到的都会是 missing_file，不能当成真实状态。
  add("WARN", "patch.read",
    "补丁状态（跳过）",
    "宿主仍在 app.asar 归档内：普通 node 读不到文件，状态不可信",
    "先退出并重开 DSH，让插件加载；在面板 Purge 里点「应用」触发解包；解包后再跑本脚本");
  patchTally = { total: core.ALL_PATCHES.length, untrusted: true };
} else if (core && hostBase) {
  try {
    const detail = await core.patchStatusDetail(hostBase, core.ALL_PATCHES, { surface: hostInfo.surface });
    const status = detail.status || {};
    const tally = {};
    for (const value of Object.values(status)) tally[value] = (tally[value] || 0) + 1;
    patchTally = { total: core.ALL_PATCHES.length, ...tally };

    add(core.ALL_PATCHES.length === 89 ? "PASS" : "WARN", "patch.count",
      "补丁表条数", `${core.ALL_PATCHES.length}（契约要求 89）`,
      "改了补丁表就必须同步 test/fusion-union.test.mjs 与文档");

    const applied = (tally.applied || 0) + (tally.already || 0);
    const pending = tally.pending || 0;

    // 漂移要分两档：必需补丁漂移 = 真问题；可选补丁漂移 = 宿主文案已变，不阻塞。
    drift = await core.patchDrift(hostBase, core.ALL_PATCHES, {
      surface: hostInfo.surface,
      dshHome: home,
    });
    const mustDrift = drift?.drifted?.length ?? 0;
    const optDrift = drift?.optionalDrift?.length ?? 0;
    const optIds = (drift?.optionalDrift || []).map((r) => `#${r.id}`).join(",");
    add(mustDrift === 0 ? "PASS" : "WARN", "patch.drift",
      "锚点漂移",
      `必需=${mustDrift} · 可选=${optDrift}${optIds ? `（${optIds}：宿主文案已变，不阻塞）` : ""}`,
      mustDrift ? "purge-fusion diagnose → reanchor apply <id> --lines A-B --yes" : "");

    add("PASS", "patch.state",
      "补丁状态",
      `applied/already=${applied} · pending=${pending} · skipped=${tally.skipped || 0} · na=${tally.na || 0} · disabled=${tally.disabled || 0}`,
      pending ? "点「应用」（或 purge-fusion apply）后完整退出重开" : "");

    const needsApply = applied < core.ALL_PATCHES.length * 0.5;
    add(needsApply ? "WARN" : "PASS", "patch.baseline",
      needsApply ? "基线：尚未应用（全新宿主预期）" : "基线：已被本插件或旧插件写过",
      needsApply ? "下一步：purge-fusion apply → 托盘退出 → 重开" : "如需干净基线，用 VM 快照回滚");
  } catch (error) {
    add("FAIL", "patch.read", "读取补丁状态", error.message);
  }
}

// ── 5. 结论 ──────────────────────────────────────────────────────────────────
const worst = rows.reduce((acc, row) => (rank[row.level] > rank[acc] ? row.level : acc), "PASS");
const verdict = worst;
const blockers = rows.filter((r) => r.level === "FAIL");
const warns = rows.filter((r) => r.level === "WARN");

if (asJson) {
  console.log(JSON.stringify({
    plugin: { name: PACKAGE, version: VERSION },
    profile: profileDir, host: hostBase, hostInfo,
    patches: patchTally, drift: drift ? { drifted: drift.drifted?.length ?? 0, optionalDrift: drift.optionalDrift?.length ?? 0, missing: drift.missing?.length ?? 0 } : null,
    verdict, rows,
  }, null, 2));
} else {
  const icon = { PASS: "✓", WARN: "!", FAIL: "✗" };
  console.log(`dsh-purge-fusion 验收 · ${PACKAGE}@${VERSION}`);
  console.log(`  profile: ${profileDir || "(未定位)"}`);
  console.log(`  host:    ${hostBase || "(未定位)"}  ${hostInfo.version} / ${hostInfo.surface}`);
  console.log("");
  for (const row of rows) {
    console.log(`  ${icon[row.level]} ${row.title.padEnd(22)} ${row.detail}`);
    if (row.fix && row.level !== "PASS") console.log(`      → ${row.fix}`);
  }
  console.log("");
  console.log(`结论：${verdict}${blockers.length ? `（${blockers.length} 项阻断）` : warns.length ? `（${warns.length} 项提示）` : ""}`);
}
process.exit(verdict === "FAIL" ? 1 : 0);
