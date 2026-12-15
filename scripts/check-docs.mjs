// 文档跟着版本走（融合版契约）。
//
// 与社区版 check-docs 的差别：本仓库有两个上游作为参考文档保留在 docs/UPSTREAM-*，
// 不再要求它们与当前版本同步；但 README / AGENTS / release-notes / FUSION 必须一起动，
// 并且「89 条」这个对外数字要在 README、AGENTS、docs/FUSION.md 三处一致。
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
const fusion = read("docs/FUSION.md");
const notesFirst = read("release-notes.md").split("\n")[0].trim();

require(read("README.zh-CN.md") === readme, "README.zh-CN.md 必须与 README.md 字节一致（本仓库用同内容双写）");
require(notesFirst === `# ${version}`, `release-notes.md 首行应为 "# ${version}"，实际 "${notesFirst}"`);
require(readme.includes(`**${version}**`), `README.md 首屏缺少版本号 **${version}**`);
require(agents.includes(`**${version}**`), `AGENTS.md 首部缺少版本号 **${version}**`);

for (const [file, text, needles] of [
  ["README.md", readme, [PATCHES, "docs/FUSION.md", "purge-fusion"]],
  ["AGENTS.md", agents, [PATCHES, "exclusiveConflicts", "dsh-purge-fusion"]],
  ["docs/FUSION.md", fusion, [PATCHES, version, "exclusiveConflicts"]],
]) {
  for (const needle of needles) require(text.includes(needle), `${file} 缺少关键事实：${needle}`);
}

// 融合设计必须说清"哪些没做完"，防止把并集当成全覆盖。
for (const needle of ["未并入", "互斥", "conflict"]) {
  require(fusion.includes(needle), `docs/FUSION.md 缺少边界说明：${needle}`);
}

// 安装边界：这几条是踩过坑之后的结论，不能随文档重写丢掉。
for (const needle of ["退出", "独立", "应用"]) {
  require(readme.includes(needle) || agents.includes(needle), `README/AGENTS 缺少安装边界表述：${needle}`);
}

// 契约测试必须与文档数字同步存在。
require(fs.existsSync("test/fusion-union.test.mjs"), "缺少 test/fusion-union.test.mjs（89 条的唯一权威来源）");
// 老宿主兼容基线：机制与实测结论必须写在设计文档里，不能只活在提交信息里。
require(fusion.includes("老宿主兼容基线"), "docs/FUSION.md 缺少老宿主兼容基线");
require(fusion.includes("legacyReplacements"), "docs/FUSION.md 缺少 legacyReplacements 机制说明");
require(read("test/fusion-union.test.mjs").includes("legacyReplacements"), "融合测试缺少 legacy 锚点契约");
require(read("lib/core.js").includes("export function patchAnchorSets"), "缺少 patchAnchorSets()：锚点代际不可分辨");


// 本地接管手册必须跟当前版本/哈希走（0.3.1 曾整篇停在 0.2.2，还带着错误哈希）。
const takeover = read("docs/LOCAL-TAKEOVER.md");
const expectedTgz = `${PACKAGE}-${version}.tgz`;
require(takeover.includes(expectedTgz), `docs/LOCAL-TAKEOVER.md 必须提到当前安装包 ${expectedTgz}`);
require(!/dsh-purge-fusion-0\.2\.2\.tgz/.test(takeover), "docs/LOCAL-TAKEOVER.md 仍指向 0.2.2 安装包");
require(
  path.basename(pkg?.dsh?.install?.tarball || "") === expectedTgz,
  `package.json dsh.install.tarball 的 basename 应为 ${expectedTgz}`,
);
if (fs.existsSync("SHA256SUMS.txt") && takeover.includes("SHA256")) {
  const line = read("SHA256SUMS.txt")
    .split(/\r?\n/)
    .find((row) => row.trim().endsWith(expectedTgz));
  const hash = line && /^([0-9a-f]{64})/.exec(line.trim())?.[1];
  // 文档可以只写「见 SHA256SUMS.txt」；一旦写了完整哈希，就必须与清单一致。
  // （哈希字面量不写进 docs：docs 会被打包，写死哈希会让 pack 与 sums 互相追尾。）
  const literal = takeover.match(/\b[0-9a-f]{64}\b/);
  if (hash && literal) require(takeover.includes(hash), "docs/LOCAL-TAKEOVER.md 的 SHA256 与 SHA256SUMS.txt 不一致");
  require(Boolean(hash), `SHA256SUMS.txt 缺少 ${expectedTgz} 的条目`);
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
for (const file of ["README.md", "README.zh-CN.md", "docs/FUSION.md", "docs/LOCAL-TAKEOVER.md"]) {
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
console.log(`✓ 文档一致：${PACKAGE}@${version}，补丁 ${PATCHES} 条（README / AGENTS / FUSION / release-notes）`);
