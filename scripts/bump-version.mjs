// 一次性版本号升级脚本（node bump-version.mjs <old> <next>）。
// 只做带边界的精确替换，避免踩坑 #9/#33（误伤宿主版本 / 历史版本起点）。
import fs from "node:fs";

const [oldVer, nextVer] = process.argv.slice(2);
if (!oldVer || !nextVer) { console.error("用法: node bump-version.mjs <old> <next>"); process.exit(2); }

function patch(file, re, rep, tag) {
  let t = fs.readFileSync(file, "utf8");
  if (!re.test(t)) { console.error(`MISS ${tag} in ${file}`); process.exit(1); }
  t = t.replace(re, rep);
  fs.writeFileSync(file, t);
}

// package.json：版本 + tarball basename
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
pkg.version = nextVer;
pkg.dsh = pkg.dsh || {};
pkg.dsh.install = pkg.dsh.install || {};
pkg.dsh.install.tarball = String(pkg.dsh.install.tarball || `dsh-purge-fusion-${oldVer}.tgz`).replaceAll(oldVer, nextVer);
fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n");

const esc = oldVer.replace(/\./g, "\\.");
patch("README.md", new RegExp(`\\*\\*${esc}\\*\\*`), `**${nextVer}**`, "version");
patch("README.zh-CN.md", new RegExp(`\\*\\*${esc}\\*\\*`), `**${nextVer}**`, "version");
patch("AGENTS.md", new RegExp(`\\*\\*${esc}\\*\\*`), `**${nextVer}**`, "version");
patch("docs/FUSION.md", new RegExp(`版本 \`${esc}\``), `版本 \`${nextVer}\``, "version");
patch("release-notes.md", new RegExp(`^# ${esc}`, "m"), `# ${nextVer}`, "first-line");
patch("docs/LOCAL-TAKEOVER.md", new RegExp(esc, "g"), nextVer, "tgz");

// 版本号变了必须立刻重烙面板 bundle：__PANEL_VERSION__ 是构建期注入的，
// 顺序反了（先 build 后 bump）就会把旧版本烙进 tgz（0.12.0 首包事故，踩坑 #61）。
// 重烙后立刻跑 check:client 验证 bundle 与源码一致。
const { execSync } = await import("node:child_process");
execSync("npm run build:client", { stdio: "inherit" });
execSync("npm run check:client", { stdio: "inherit" });
console.log(`bumped ${oldVer} -> ${nextVer}（client.js 已重烙并校验）`);
