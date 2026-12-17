// 版本与随包文档跟着版本走（融合版契约；docs/ 不再随包分发）。
import fs from "node:fs";
import path from "node:path";

const read = (file) => fs.readFileSync(file, "utf8");
const pkg = JSON.parse(read("package.json"));
const version = pkg.version;
const PACKAGE = "dsh-purge-fusion";
const PATCHES = "89";

const problems = [];
const require = (cond, message) => { if (!cond) problems.push(message); };

require(pkg.name === PACKAGE, `package.json name 必须是 ${PACKAGE}，实际 "${pkg.name}"`);

const readme = read("README.md");
const agents = read("AGENTS.md");
const notesFirst = read("release-notes.md").split("\n")[0].trim();

require(read("README.zh-CN.md") === readme, "README.zh-CN.md 必须与 README.md 字节一致（本仓库用同内容双写）");
require(notesFirst === `# ${version}`, `release-notes.md 首行应为 "# ${version}"，实际 "${notesFirst}"`);
require(readme.includes(`**${version}**`), `README.md 首屏缺少版本号 **${version}**`);
require(agents.includes(`**${version}**`), `AGENTS.md 首部缺少版本号 **${version}**`);

for (const [file, text, needles] of [
  ["README.md", readme, [PATCHES, "purge-fusion"]],
  ["AGENTS.md", agents, [PATCHES, "exclusiveConflicts", "dsh-purge-fusion"]],
]) {
  for (const needle of needles) require(text.includes(needle), `${file} 缺少关键事实：${needle}`);
}



// 面板 bundle 的烙印版本必须与 package.json 一致（0.12.0 首包事故：
// 先 build:client 后 bump 版本，__PANEL_VERSION__="0.11.18" 被烙进 tgz，面板常驻版本不一致横幅）。
// 只断言"当前版本在场"；旧版残留由 check:client 的重建比对兜底
//（bundle 里有合法的历史版本字面量，如上游 1.1.71 白名单特判，不能一刀切禁止）。
const client = read("client.js");
const plainVersions = [...client.matchAll(/"(\d+\.\d+\.\d+)"/g)].map((m) => m[1]);
require(plainVersions.includes(version), `client.js 缺少烙印版本 "${version}"（先 npm run build:client 再打包）`);

// 打包文档不得含本机绝对路径（分发隐私）。标记运行时拼装，避免扫描器源码自命中。
const CH = (...c) => String.fromCharCode(...c);
const PRIVATE_MARKERS = [`C:${CH(92)}Users${CH(92)}`, `${CH(47)}Users${CH(47)}`, CH(107, 114, 105, 115, 108)];
for (const file of ["README.md", "README.zh-CN.md"]) {
  const text = read(file);
  for (const marker of PRIVATE_MARKERS) {
    require(!text.includes(marker), `${file} 含本机路径/用户名，分发前必须替换为占位符`);
  }
}

if (problems.length) {
  console.error("✗ 文档与版本不一致：");
  for (const p of problems) console.error("  - " + p);
  process.exit(1);
}
console.log(`✓ 文档一致：${PACKAGE}@${version}，补丁 ${PATCHES} 条（README / AGENTS / release-notes）`);
