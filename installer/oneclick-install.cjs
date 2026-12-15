#!/usr/bin/env node
// 一键安装 dsh-purge-fusion：自动定位 DSH 安装位置 / CLI / profile，
// 处理密封宿主（app.asar）与已安装升级。
//
// 用法：
//   node oneclick-install.cjs [--tgz <包路径>] [--profile <名字>] [--dry-run] [--yes]
//
// 退出码：0 成功；2 找不到 DSH 或 CLI；3 安装失败。
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const PRODUCT = "dsh-purge-fusion";
const CLI_REL = path.join("dsh", "node_modules", "@deepseek-ai", "dsh-desktop-host", "lib", "cli.js");

// ── 工具 ────────────────────────────────────────────────────
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }
function isFile(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }
function listDir(p) { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; } }
function log(msg) { process.stdout.write(msg + "\n"); }

// ── DSH 安装位置候选 ────────────────────────────────────────
function dshHomeOf(env = process.env) {
  return env.DSH_HOME ? env.DSH_HOME : path.join(env.USERPROFILE || env.HOME || os.homedir(), ".dsh");
}

/** 按平台列出 DSH 安装根目录候选（含 exe 所在目录）。 */
function dshBaseCandidates(env = process.env, platform = process.platform) {
  const out = [];
  const add = (p) => { if (p && !out.includes(p)) out.push(p); };
  if (platform === "win32") {
    if (env.LOCALAPPDATA) add(path.join(env.LOCALAPPDATA, "Programs", "DeepSeek Harness"));
    if (env.ProgramFiles) add(path.join(env.ProgramFiles, "DeepSeek Harness"));
    if (env["ProgramFiles(x86)"]) add(path.join(env["ProgramFiles(x86)"], "DeepSeek Harness"));
    if (env.LOCALAPPDATA) add(path.join(env.LOCALAPPDATA, "DeepSeek Harness"));
  } else if (platform === "darwin") {
    add("/Applications/DeepSeek Harness.app");
    add(path.join(env.HOME || os.homedir(), "Applications", "DeepSeek Harness.app"));
  } else {
    add("/opt/DeepSeek Harness");
    add("/opt/deepseek-harness");
    add(path.join(env.HOME || os.homedir(), ".local", "share", "DeepSeek Harness"));
    add(path.join(env.HOME || os.homedir(), "Applications", "DeepSeek Harness"));
  }
  return out.filter(isDir);
}

/** 从安装根目录解析 resources / cli / exe，兼容密封（app.asar）与解包（app）。 */
function resolveLayout(base, platform = process.platform) {
  const resources = platform === "darwin" ? path.join(base, "Contents", "Resources") : path.join(base, "resources");
  if (!isDir(resources)) return null;
  const unpackedCli = path.join(resources, "app", CLI_REL);
  const sealedCli = path.join(resources, "app.asar", CLI_REL);
  const exe = platform === "darwin"
    ? path.join(base, "Contents", "MacOS", "DeepSeek Harness")
    : platform === "win32"
      ? path.join(base, "DeepSeek Harness.exe")
      : path.join(base, "DeepSeek Harness");
  if (isFile(unpackedCli)) return { base, resources, cli: unpackedCli, runner: process.execPath, sealed: false, exe };
  if (isFile(sealedCli)) return { base, resources, cli: sealedCli, runner: exe, sealed: true, exe };
  return null;
}

/** 找当前运行中的 DSH 可执行文件（Windows 用 PowerShell，其它平台 ps）。 */
function runningExeCandidates(platform = process.platform) {
  const out = [];
  try {
    if (platform === "win32") {
      const r = spawnSync("powershell", ["-NoProfile", "-Command",
        "(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Select-Object -First 1).Path"],
        { encoding: "utf8", timeout: 8000 });
      const p = String(r.stdout || "").trim();
      if (p && isFile(p)) out.push(path.dirname(p));
    } else {
      const r = spawnSync("sh", ["-c", "ps -axo comm= | grep -i 'DeepSeek Harness' | head -n 1"], { encoding: "utf8", timeout: 8000 });
      const p = String(r.stdout || "").trim();
      if (p) out.push(path.dirname(p));
    }
  } catch { /* 探测失败不阻塞 */ }
  return out;
}

function findDsh(env = process.env, platform = process.platform) {
  const tried = [];
  const bases = [...dshBaseCandidates(env, platform), ...runningExeCandidates(platform)];
  for (const base of bases) {
    tried.push(base);
    const layout = resolveLayout(base, platform);
    if (layout) return { ...layout, tried };
  }
  return { tried };
}

// ── profile 探测 ───────────────────────────────────────────
function listProfiles(home) {
  return listDir(path.join(home, "profiles"))
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
}

function profileHasPlugin(home, profile) {
  const dir = path.join(home, "profiles", profile);
  if (isFile(path.join(dir, "node_modules", PRODUCT, "package.json"))) return true;
  try {
    const yml = fs.readFileSync(path.join(dir, "cordis.patch.yml"), "utf8");
    return yml.includes(PRODUCT);
  } catch { return false; }
}

/** 选 profile：显式 > 已装本插件的 > desktop > 第一个。 */
function pickProfile(home, explicit = "") {
  const profiles = listProfiles(home);
  if (explicit) return { profile: explicit, reason: "explicit" };
  const hit = profiles.find((p) => profileHasPlugin(home, p));
  if (hit) return { profile: hit, reason: "already-installed" };
  if (profiles.includes("desktop")) return { profile: "desktop", reason: "default" };
  if (profiles.length) return { profile: profiles[0], reason: "first" };
  return { profile: "desktop", reason: "fallback" };
}

// ── tgz 探测 ───────────────────────────────────────────────
// semver 比较：0.27.10 > 0.27.9（字典序会错选 0.27.9）。忽略无法解析的版本，回退字典序。
function parseSemver(name) {
  const m = new RegExp(`^${PRODUCT}-(\\d+)\\.(\\d+)\\.(\\d+)(?:-([0-9A-Za-z.-]+))?\\.tgz$`).exec(name);
  if (!m) return null;
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] || "" };
}

function compareSemver(a, b) {
  const pa = parseSemver(path.basename(a));
  const pb = parseSemver(path.basename(b));
  if (!pa || !pb) return String(a).localeCompare(String(b));
  for (const k of ["major", "minor", "patch"]) {
    if (pa[k] !== pb[k]) return pa[k] - pb[k];
  }
  // 无 prerelease 的正式版高于同版本 prerelease；prerelease 之间按字典序比较
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  if (pa.pre === pb.pre) return 0;
  const as = pa.pre.split("."), bs = pb.pre.split(".");
  for (let i = 0; i < Math.max(as.length, bs.length); i++) {
    if (as[i] === undefined) return -1;
    if (bs[i] === undefined) return 1;
    const an = /^\d+$/.test(as[i]) ? +as[i] : as[i];
    const bn = /^\d+$/.test(bs[i]) ? +bs[i] : bs[i];
    if (an !== bn) return an < bn ? -1 : 1;
  }
  return 0;
}

function pickTgz(explicit, dirs = [__dirname, path.dirname(__dirname)]) {
  if (explicit) return isFile(explicit) ? explicit : "";
  const hits = [];
  const seen = new Set();
  for (const dir of [].concat(dirs)) {
    for (const d of listDir(dir)) {
      if (!d.isFile() || !new RegExp(`^${PRODUCT}-.+\\.tgz$`).test(d.name)) continue;
      const p = path.resolve(dir, d.name);
      if (seen.has(p)) continue;
      seen.add(p);
      hits.push(p);
    }
  }
  hits.sort(compareSemver);
  return hits.length ? hits[hits.length - 1] : "";
}

// ── 安装 ───────────────────────────────────────────────────
function installedVersion(home, profile) {
  try {
    return JSON.parse(fs.readFileSync(path.join(home, "profiles", profile, "node_modules", PRODUCT, "package.json"), "utf8")).version || "";
  } catch { return ""; }
}

function runCli(layout, args, env2 = {}) {
  const env = { ...process.env, ...env2 };
  if (layout.sealed) env.ELECTRON_RUN_AS_NODE = "1";
  const r = spawnSync(layout.runner, [layout.cli, ...args], {
    encoding: "utf8",
    env,
    timeout: 180000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return { code: r.status === null ? -1 : r.status, out: String(r.stdout || ""), err: String(r.stderr || "") };
}

function parseArgs(argv = process.argv.slice(2)) {
  const out = { tgz: "", profile: "", dryRun: false, yes: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--tgz") out.tgz = argv[++i] || "";
    else if (a === "--profile") out.profile = argv[++i] || "";
    else if (a === "--dry-run") out.dryRun = true;
    else if (a === "--yes") out.yes = true;
    else if (!out.tgz && /\.tgz$/i.test(a)) out.tgz = a;
  }
  return out;
}

function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  const home = dshHomeOf();
  log(`dsh-purge-fusion one-click installer`);
  log(`  DSH_HOME : ${home}`);

  const layout = findDsh();
  if (!layout.cli) {
    log(`  ✗ 找不到 DSH 安装位置（CLI 入口不存在）。已尝试：`);
    for (const t of layout.tried) log(`      - ${t}`);
    log(`  安装 DSH Desktop 后重试，或手工：node <dsh>/.../cli.js plugin --profile desktop add <tgz>`);
    return 2;
  }
  log(`  DSH base : ${layout.base}`);
  log(`  CLI      : ${layout.cli}${layout.sealed ? "（密封 app.asar）" : ""}`);

  const { profile, reason } = pickProfile(home, opts.profile);
  const tgz = pickTgz(opts.tgz);
  log(`  profile  : ${profile}（${reason}）`);
  if (!tgz) {
    log(`  ✗ 找不到安装包：请把 ${PRODUCT}-*.tgz 放在脚本同目录，或传 --tgz <路径>`);
    return 2;
  }
  log(`  安装包   : ${tgz}`);
  const before = installedVersion(home, profile);
  if (before) log(`  当前版本 : ${before}（将升级/重装）`);

  if (opts.dryRun) {
    log(`  [dry-run] ${layout.sealed ? "ELECTRON_RUN_AS_NODE=1 " : ""}"${layout.runner}" "${layout.cli}" plugin --profile ${profile} add "${tgz}"`);
    return 0;
  }

  log(`  安装中…`);
  const r = runCli(layout, ["plugin", "--profile", profile, "add", tgz]);
  if (r.code !== 0) {
    log(`  ✗ 安装失败（exit ${r.code}）`);
    if (r.err.trim()) log(r.err.trim().split("\n").slice(-8).join("\n"));
    if (r.out.trim()) log(r.out.trim().split("\n").slice(-8).join("\n"));
    return 3;
  }

  const after = installedVersion(home, profile);
  log(`  ✓ 已安装${after ? `：${after}` : ""}`);
  if (layout.sealed) {
    log(`  提示：宿主是密封态，安装完成后仍需在 DSH 面板点「应用」解包补丁。`);
  }
  log(`  下一步：1) 打开 DSH → 左侧栏 Purge → 点「应用」；2) 完整退出 DSH 再重开。`);
  log(`  验证：node "<profile>/node_modules/${PRODUCT}/bin/fusion.js" selfcheck --text`);
  return 0;
}

module.exports = {
  PRODUCT, CLI_REL, dshHomeOf, dshBaseCandidates, resolveLayout, findDsh,
  listProfiles, profileHasPlugin, pickProfile, pickTgz, parseSemver, compareSemver, installedVersion, parseArgs, main,
};

if (require.main === module) process.exit(main());
