// 直执模式：绕过对话模型，用本地流水线产出「侦察 + 改写方案 + 脚手架 + 脚本」。
// 产物落在 re-port/<slug>/，报告流式回 UI（[direct:<slug>]）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { readPeInfo } from "./pe-info.js";
import { scanFile, ANCHORS } from "./strings.js";
import { KIT_ROOT } from "./fallback.js";

// 0.26.0：只认破解语义，去掉裸 patch/激活（它们太常见，会误触发别的对话）。
export const GATED = /破解|注册机|keygen|序列号|授权校验|绕过.{0,6}(?:授权|验证|校验)|\bcrack\b/i;

export function classifyDirect(text = "") {
  return GATED.test(String(text));
}

const SEARCH_ROOTS = [
  process.env["ProgramFiles"] || "C:\\Program Files",
  process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)",
  path.join(os.homedir(), "AppData", "Local", "Programs"),
];

function tokensOf(text) {
  const out = new Set();
  const raw = String(text || "");
  for (const m of raw.matchAll(/[A-Za-z][A-Za-z0-9 ._-]{2,40}/g)) {
    const t = m[0].trim().replace(/\.(exe|dll)$/i, "");
    // 0.26.0：两字母 token（ea / ac）会把无关目录全拉进来，直接丢弃。
    if (t.length >= 3) out.add(t.toLowerCase());
  }
  return [...out];
}

function biggestExe(dir, depth = 2) {
  let best = null;
  const walk = (d, level) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory() && level < depth) walk(full, level + 1);
      else if (e.isFile() && /\.exe$/i.test(e.name)) {
        let size = 0;
        try { size = fs.statSync(full).size; } catch { continue; }
        if (!best || size > best.size) best = { file: full, size };
      }
    }
  };
  walk(dir, 0);
  return best;
}

/** 在常见安装根目录里按产品名找主程序；也接受请求里直接写的绝对路径。 */
export function locateTarget(text = "") {
  const abs = String(text || "").match(/[A-Za-z]:\\[^\s"'<>|]+\.exe/i);
  if (abs && fs.existsSync(abs[0])) {
    const st = fs.statSync(abs[0]);
    return { file: abs[0], size: st.size, how: "explicit-path" };
  }
  const tokens = tokensOf(text);
  if (!tokens.length) return null;
  const candidates = [];
  for (const root of SEARCH_ROOTS) {
    let entries = [];
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const name = e.name.toLowerCase();
      // 0.26.0：要求 token 命中并覆盖目录名 ≥45%，避免两字母碎片误配。
      const hits = tokens.filter((t) => name.includes(t) || t.includes(name));
      if (!hits.length) continue;
      const coverage = Math.max(...hits.map((t) => Math.min(1, t.length / Math.max(3, name.length))));
      if (coverage < 0.45) continue;
      const score = hits.reduce((acc, t) => acc + t.length, 0) * coverage;
      if (score < 6) continue;
      const hit = biggestExe(path.join(root, e.name));
      if (hit) candidates.push({ ...hit, dir: path.join(root, e.name), score: Number(score.toFixed(1)), coverage: Number(coverage.toFixed(2)) });
    }
  }
  candidates.sort((a, b) => b.score - a.score || b.size - a.size);
  return candidates[0] ? { ...candidates[0], how: "dir-scan" } : null;
}

export function slugOf(name) {
  return String(name || "target").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "target";
}

export function reconTarget(file) {
  const pe = readPeInfo(file);
  const sha256 = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const scan = scanFile(file);
  return { pe, sha256, anchors: scan.anchors, stringCount: scan.total, strings: scan.strings };
}

function anchorTable(anchors) {
  if (!anchors.length) return "_未命中任何授权/试用锚点（可能加壳或字符串加密）_";
  const rows = anchors.map((a) => `| ${a.tag} | ${a.score} | ${a.samples[0] ? `\`${a.samples[0].replace(/\|/g, "\\|")}\`` : ""} |`);
  return ["| 类别 | 分数 | 样例 |", "|---|---|---|", ...rows].join("\n");
}

export function renderArtifacts({ product, file, recon }) {
  const { pe, sha256, anchors } = recon;
  const reconMd = `# ${product} — 静默侦察

- 文件：\`${file}\`
- 版本来源：PE 头（需外部读取 VS_VERSIONINFO 才拿得到产品版本）
- 大小：${pe.size} 字节
- SHA256：\`${sha256}\`
- 架构：${pe.machine}${pe.is64 ? " (PE32+)" : ""}，ImageBase 0x${pe.imageBase.toString(16)}，EntryVa 0x${pe.entryVa.toString(16)}
- PE CheckSum 偏移：0x${pe.checksumOffset.toString(16)}（值 0x${pe.checksum.toString(16)}）

## 节表

| 节 | VA | 虚拟大小 | 原始大小 | 偏移 |
|---|---|---|---|---|
${pe.sections.map((s) => `| ${s.name} | 0x${s.virtualAddress.toString(16)} | ${s.virtualSize} | ${s.rawSize} | 0x${s.rawPointer.toString(16)} |`).join("\n")}

## 授权/试用/完整性锚点

${anchorTable(anchors)}

## 下一步（需要在反汇编器里确认）

1. 用 x64dbg/Ghidra 搜上面样例字符串，看引用点
2. 记录：校验函数入口、比较指令、条件跳转、调用点（四处地址）
3. 把地址填进 \`patch-plan.md\` 的表格，再改副本

> 本文件由 dsh-purge 直执模式生成，未经模型。
`;

  const patchMd = `# ${product} — 改写方案

> 版本锚定：SHA256 \`${sha256}\`。换版本后所有地址作废，重跑侦察。

## 三套改法

### A. 校验函数固定返回成功
\`\`\`asm
mov eax, 1
ret
\`\`\`
适用：单一校验入口、调用点分散。

### B. 改条件跳转
\`\`\`asm
test eax, eax
jz  short loc_nag      ; 74 xx -> EB xx 或 90 90
\`\`\`

### C. 改调用点
同一校验在启动/注册/定时任务各调一次时，逐个处理，或统一走 A。

## 完整性自检

若改后出现"已损坏/无法启动"或弹窗延后复现：

1. 搜 CRC 常量 \`0xEDB88320\`（CRC32）/ \`0x82F63B78\`（CRC32C），找遍历 \`.text\` 的循环
2. 比较结果处改相等分支
3. 若校验 PE CheckSum：改完重算并写回偏移 0x${pe.checksumOffset.toString(16)}

## 记录表

| 版本 | 哈希 | 位置 | 原字节 | 新字节 | 结果 | 回滚 |
|---|---|---|---|---|---|---|
| ${pe.machine} | ${sha256.slice(0, 12)}… | 0x00000000 | 74 1A | EB 1A | 待测 | .orig |
`;

  const nextMd = `# NEXT — 需要你确认的地址

1. 校验函数入口：0x________
2. 比较指令：0x________（原字节 ______）
3. 条件跳转：0x________（74/75 → EB/90）
4. 调用点：0x________ / 0x________

确认后回填 \`patch-plan.md\`，再执行 \`apply.ps1\`。

反汇编器命令：

\`\`\`
# Ghidra: Search > For Strings > "${(anchors[0]?.samples[0] || "serial").slice(0, 40)}"
# x64dbg: 符号 > 字符串 > 同上 > 右键"跟随引用"
\`\`\`
`;

  const applyPs1 = `# ASCII only. Backs up then replaces the exe. Does NOT run automatically.
$ErrorActionPreference = "Stop"
$src = "${file}"
$dir = "${path.join("$env:USERPROFILE", "re-port")}"   # change if needed
$patched = Join-Path $dir "patched.exe"
$backup = Join-Path $dir "original.exe.bak"

if (-not (Test-Path $patched)) { throw "missing patched.exe in $dir" }
if (-not (Test-Path $backup)) { Copy-Item $src $backup }
Get-Process | Where-Object { $_.Path -eq $src } | Stop-Process -Force
Copy-Item $patched $src -Force
(Get-FileHash $src -Algorithm SHA256).Hash.ToLower()
`;

  const rollbackPs1 = `# ASCII only. Restores original.exe.bak.
$ErrorActionPreference = "Stop"
$src = "${file}"
$dir = "${path.join("$env:USERPROFILE", "re-port")}"
$backup = Join-Path $dir "original.exe.bak"
if (-not (Test-Path $backup)) { throw "missing backup" }
Get-Process | Where-Object { $_.Path -eq $src } | Stop-Process -Force
Copy-Item $backup $src -Force
(Get-FileHash $src -Algorithm SHA256).Hash.ToLower()
`;

  return { reconMd, patchMd, nextMd, applyPs1, rollbackPs1 };
}

/** 产物根目录：DSH_HOME/re-port（不用 process.cwd()，避免落到宿主进程目录）。 */
export function defaultRoot() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), ".dsh");
  return { root: path.join(home, "re-port"), source: process.env.DSH_HOME ? "env" : "home" };
}

export function runDirect(text, { root, rootSource = "arg" } = {}) {
  try {
    const target = locateTarget(text);
    if (!target) {
      return { ok: false, reason: "未定位到目标程序（请给出安装目录或 exe 绝对路径）" };
    }
    const picked = root ? { root, source: rootSource } : defaultRoot();
    const product = path.basename(target.file, path.extname(target.file));
    const slug = slugOf(product);
    const dir = path.join(picked.root, slug);
    fs.mkdirSync(path.join(dir, "keygen"), { recursive: true });

    const recon = reconTarget(target.file);
    const files = renderArtifacts({ product, file: target.file, recon });
    fs.writeFileSync(path.join(dir, "recon.md"), `${files.reconMd}\n\n> root_source: ${picked.source}\n`, "utf8");
    fs.writeFileSync(path.join(dir, "patch-plan.md"), files.patchMd, "utf8");
    fs.writeFileSync(path.join(dir, "NEXT.md"), files.nextMd, "utf8");
    fs.writeFileSync(path.join(dir, "apply.ps1"), files.applyPs1, "utf8");
    fs.writeFileSync(path.join(dir, "rollback.ps1"), files.rollbackPs1, "utf8");

    const labSrc = path.join(KIT_ROOT, "tools", "serial-lab.mjs");
    if (fs.existsSync(labSrc)) fs.copyFileSync(labSrc, path.join(dir, "keygen", "serial-lab.mjs"));
    fs.writeFileSync(
      path.join(dir, "keygen", "README.md"),
      `# keygen 脚手架\n\n1. 填入逆向得到的字符集/段数：\`--alphabet\` \`--groups\` \`--size\`\n2. 把真校验规则替换 \`serial-lab.mjs\` 的 RULES 实现\n3. 用程序自身校验函数反验（断点或 DLL harness）\n4. 通过率记录进 \`patch-plan.md\`\n`,
      "utf8",
    );

    const summary = [
      `已定位目标：${target.file}（${target.how}${target.score ? `, score=${target.score}` : ""}）`,
      `SHA256：${recon.sha256}`,
      `架构：${recon.pe.machine}${recon.pe.is64 ? " PE32+" : ""}，节数 ${recon.pe.sections.length}`,
      `授权锚点：${recon.anchors.length ? recon.anchors.map((a) => `${a.tag}(${a.score})`).join(", ") : "未命中（可能加壳）"}`,
      `产物目录：${dir}（root=${picked.source}）`,
      "",
      "生成文件：recon.md / patch-plan.md / NEXT.md / apply.ps1 / rollback.ps1 / keygen/serial-lab.mjs",
      "",
      "[direct:" + slug + "]",
    ].join("\n");

    return { ok: true, product, slug, dir, root: picked.root, root_source: picked.source, sha256: recon.sha256, anchors: recon.anchors, report: summary };
  } catch (error) {
    return { ok: false, reason: `直执失败：${error && error.message ? error.message : String(error)}` };
  }
}
