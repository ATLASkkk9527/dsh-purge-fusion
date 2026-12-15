// 分发门禁：对 npm pack 清单与打包文本做隐私/许可/卫生断言。
// 用法：node scripts/check-distribution.mjs  （npm run check:dist）
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const problems = [];

// 标记在运行时拼装，避免扫描器把自己的源码命中（本文件也会被打包）。
const chars = (...codes) => String.fromCharCode(...codes);
const PRIVATE_MARKERS = [
  `C:${chars(92)}Users${chars(92)}`,
  `${chars(47)}Users${chars(47)}`,
  chars(107, 114, 105, 115, 108),
];
const BUNDLE_MARKER = chars(104, 101, 108, 109, 100); // 第三方快照名，运行时拼装

// 1) 打包清单
let files = [];
try {
  const raw = execSync("npm pack --dry-run --json --ignore-scripts", {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
  });
  files = (JSON.parse(raw)[0]?.files || []).map((f) => f.path);
} catch (e) {
  problems.push(`无法获取 pack 清单：${e.message}`);
}
if (files.length) {
  const forbidden = [
    [/\.bak(?:[-.]|$)/, "备份文件"],
    [/\.(?:log|tmp)$/, "临时文件"],
    [/(^|\/)node_modules\//, "node_modules"],
    [/(^|\/)_diff\//, "开发临时目录"],
    [/(^|\/)packages\//, "面板源码/构建目录"],
    [new RegExp(`${BUNDLE_MARKER}|helm-d`, "i"), "第三方参考快照"],
    [/^lib\/default-prompt-inject\.md$/, "明文出厂正文源"],
  ];
  for (const p of files) {
    for (const [re, label] of forbidden) {
      if (re.test(p)) problems.push(`发行包含${label}：${p}`);
    }
  }
  for (const must of ["LICENSE", "NOTICE.md", "README.md", "README.zh-CN.md", "client.js", "lib/asset-table.js", "references/index.json"]) {
    if (!files.includes(must)) problems.push(`发行包缺少必需文件：${must}`);
  }
}

// 2) 打包文本内容扫描（隐私 / 许可残留）
const scanExtensions = /\.(?:js|mjs|cjs|json|md|yml|yaml|txt)$/i;
for (const rel of files) {
  if (!scanExtensions.test(rel)) continue;
  const file = path.join(root, rel);
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { continue; }
  for (const marker of PRIVATE_MARKERS) {
    if (text.includes(marker)) problems.push(`${rel} 含本机路径/用户名（${marker}）`);
  }
  if (text.toLowerCase().includes(BUNDLE_MARKER)) problems.push(`${rel} 含第三方快照引用`);
}

if (problems.length) {
  console.error("✗ 分发检查失败：");
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`✓ 分发检查通过：${files.length} 条目，无隐私/许可/卫生问题`);
