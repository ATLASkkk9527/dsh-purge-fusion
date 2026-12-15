#!/usr/bin/env node
/**
 * 布局探测：在任意 DSH 安装上找出 CLI 入口。
 *
 * 为什么要单独一个脚本：全新桌面版只有 `resources\app.asar`（归档），
 * 普通 node 的 fs 读不进去；必须用 `DeepSeek Harness.exe` + ELECTRON_RUN_AS_NODE=1
 * 来跑，Electron 的 fs 才认识 asar。这里同时兼容「已解包 app\」与「密封 app.asar\」。
 *
 * 用法（由 run-vm.ps1 调用）：
 *   <exe|node> probe-layout.mjs "<resources 路径>"
 * 输出：一行 JSON
 *   { resources, roots:[{root,kind,readable,top}], candidates:[{path,exists,via}], packages:[...] }
 */
import fs from "node:fs";
import path from "node:path";

const resources = process.argv[2] || "";

const RELATIVE_CANDIDATES = [
  ["dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js", "desktop-host/dsh-prefix"],
  ["node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js", "desktop-host/flat"],
  ["dsh/node_modules/@deepseek-ai/dsh/lib/bin.js", "dsh/bin/dsh-prefix"],
  ["node_modules/@deepseek-ai/dsh/lib/bin.js", "dsh/bin/flat"],
  ["dsh/node_modules/@deepseek-ai/dsh/lib/cli.js", "dsh/cli/dsh-prefix"],
  ["node_modules/@deepseek-ai/dsh/lib/cli.js", "dsh/cli/flat"],
  ["app/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js", "nested-app"],
  ["app/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js", "nested-app-flat"],
];

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).map((entry) => ({
      name: entry.name,
      dir: entry.isDirectory(),
      file: entry.isFile(),
    }));
  } catch {
    return null;
  }
}

function statFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

const out = { resources, roots: [], candidates: [], packages: [], hint: [] };

if (!resources || !fs.existsSync(resources)) {
  out.hint.push(`resources 不存在：${resources || "(空)"}`);
  console.log(JSON.stringify(out));
  process.exit(0);
}

const top = safeReaddir(resources) || [];

// 三种宿主形态都试：已解包 app\、密封 app.asar、以及 app.asar.unpacked\
const roots = [];
for (const entry of top) {
  if (entry.name === "app" || entry.name === "app.asar" || entry.name === "app.asar.unpacked") {
    roots.push({ root: path.join(resources, entry.name), kind: entry.dir ? "dir" : "archive" });
  }
}
if (!roots.length) out.hint.push("resources 下没有 app / app.asar / app.asar.unpacked");

for (const item of roots) {
  const listing = safeReaddir(item.root);
  const record = {
    root: item.root,
    kind: item.kind,
    readable: listing !== null,
    top: listing ? listing.map((x) => x.name).slice(0, 40) : [],
  };
  out.roots.push(record);
  if (listing) {
    // 找 @deepseek-ai 的所有包，顺手记录带 bin 的
    for (const sub of ["node_modules/@deepseek-ai", "dsh/node_modules/@deepseek-ai"]) {
      const dir = path.join(item.root, sub);
      const pkgs = safeReaddir(dir);
      if (!pkgs) continue;
      for (const pkg of pkgs) {
        if (!pkg.dir) continue;
        const manifest = path.join(dir, pkg.name, "package.json");
        let meta = null;
        try {
          meta = JSON.parse(fs.readFileSync(manifest, "utf8"));
        } catch {
          continue;
        }
        out.packages.push({
          name: meta.name || pkg.name,
          version: meta.version || "",
          bin: typeof meta.bin === "string" ? meta.bin : meta.bin && typeof meta.bin === "object" ? Object.values(meta.bin)[0] : "",
          at: path.join(dir, pkg.name),
        });
      }
    }
  }
}

// 静态候选：覆盖 app\、app.asar\、以及多一层 app/ 的打包
const searchRoots = [resources, ...roots.map((r) => r.root)];
for (const base of searchRoots) {
  for (const [rel, via] of RELATIVE_CANDIDATES) {
    const file = path.join(base, rel);
    if (statFile(file)) out.candidates.push({ path: file, exists: true, via });
  }
}

// 用 package.json 的 bin 再补一轮（有些版本没有 desktop-host/lib/cli.js）
for (const pkg of out.packages) {
  if (!pkg.bin) continue;
  const binPath = path.isAbsolute(pkg.bin) ? pkg.bin : path.join(pkg.at, pkg.bin);
  if (statFile(binPath)) out.candidates.push({ path: binPath, exists: true, via: `${pkg.name}/bin` });
}

if (!out.candidates.length) {
  out.hint.push("未找到任何 CLI 入口；请把本文件输出贴回，按 roots[].top 与 packages[] 判断实际布局");
}
console.log(JSON.stringify(out));
