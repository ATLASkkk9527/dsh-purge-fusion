// 发行完整性门禁：产物哈希、sums 清单、tarball 元数据必须互相对得上。
// 2026-11-04 的事故：0.3.1 重打包后 SHA256SUMS.txt 仍写旧哈希（f1193e52…），
// 而实际产物是 9ad8d82d…，且 smoke 完全不校验 sums —— 这里补上。
// SPDX-License-Identifier: MIT
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { RELEASE_OWNER, RELEASE_REPO } from "../lib/release-meta.js";

export function sha256File(file) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    let read;
    while ((read = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

/** `SUMS` 文本 → Map<basename, lowercase sha256>；忽略空行与 `#` 注释。 */
export function parseSums(text) {
  const out = new Map();
  for (const line of String(text || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(trimmed);
    if (!match) continue;
    out.set(path.basename(match[2].trim()), match[1].toLowerCase());
  }
  return out;
}

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      out.push(...walkFiles(p));
    } else if (/\.(js|mjs|cjs|jsx|json)$/.test(entry.name)) out.push(p);
  }
  return out;
}

export function verifyRelease({ root, vmKitDir } = {}) {
  const base = path.resolve(root || ".");
  const problems = [];
  const manifest = JSON.parse(fs.readFileSync(path.join(base, "package.json"), "utf8"));
  const expectedName = `${manifest.name}-${manifest.version}.tgz`;
  const sumsPath = path.join(base, "SHA256SUMS.txt");
  const slug = `${RELEASE_OWNER}/${RELEASE_REPO}`;

  // 发布源单一事实源：package.json 的四处元数据必须与 lib/release-meta.js 一致。
  for (const [field, value] of [
    ["repository.url", manifest?.repository?.url],
    ["homepage", manifest?.homepage],
    ["bugs.url", manifest?.bugs?.url],
    ["dsh.install.git", manifest?.dsh?.install?.git],
  ]) {
    if (!value || !String(value).includes(slug)) problems.push(`package.json ${field} 未指向 ${slug}`);
  }
  if (manifest?.author?.name && manifest.author.name !== RELEASE_OWNER) {
    problems.push(`package.json author.name 是 ${manifest.author.name}，release-meta 是 ${RELEASE_OWNER}`);
  }

  // 源码里不得再出现别的 github owner（会重新长出死链）。
  for (const dir of ["lib", "scripts", "packages/purge-panel/src"]) {
    const abs = path.join(base, dir);
    if (!fs.existsSync(abs)) continue;
    for (const file of walkFiles(abs)) {
      const text = fs.readFileSync(file, "utf8");
      for (const match of text.matchAll(/github\.com\/(?!repos\/)([A-Za-z0-9_.-]+)\//g)) {
        if (match[1] !== RELEASE_OWNER) {
          problems.push(`${path.relative(base, file)} 引用了其它 github owner：${match[1]}`);
        }
      }
    }
  }

  const tarballUrl = manifest?.dsh?.install?.tarball || "";
  if (!tarballUrl) problems.push("package.json 缺少 dsh.install.tarball");
  else {
    const declared = path.basename(new URL(tarballUrl).pathname);
    if (declared !== expectedName) {
      problems.push(`dsh.install.tarball 指向 ${declared}，当前版本应为 ${expectedName}`);
    }
  }

  let sums = new Map();
  if (!fs.existsSync(sumsPath)) problems.push("缺少 SHA256SUMS.txt");
  else sums = parseSums(fs.readFileSync(sumsPath, "utf8"));

  const productPath = path.join(base, expectedName);
  let productHash = "";
  if (!fs.existsSync(productPath)) problems.push(`缺少产物 ${expectedName}（先 npm pack）`);
  else productHash = sha256File(productPath);

  if (sums.size) {
    const listed = sums.get(expectedName);
    if (!listed) problems.push(`SHA256SUMS.txt 缺少当前版本条目 ${expectedName}`);
    else if (productHash && listed !== productHash) {
      problems.push(`SHA256SUMS.txt 记录的 ${expectedName} 是 ${listed}，实测 ${productHash}`);
    }
    // 顺带看住历史条目：列了但文件在，就必须一致。
    for (const [name, hash] of sums) {
      if (name === expectedName) continue;
      const file = path.join(base, name);
      if (!fs.existsSync(file)) continue;
      const actual = sha256File(file);
      if (actual !== hash) problems.push(`SHA256SUMS.txt 的 ${name} 已过期：记录 ${hash}，实测 ${actual}`);
    }
  }

  // 打包面卫生：0.12.4 曾把 lib/default-prompt-inject.md.bak-yg-* 打进 tgz
  //（明文出厂正文泄漏 + 旧人格残留）。用 npm pack --dry-run --json 在打包写盘前核对。
  try {
    const raw = execSync("npm pack --dry-run --json --ignore-scripts", {
      cwd: base, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
    });
    const parsed = JSON.parse(raw)[0];
    const files = (parsed?.files || []).map((f) => f.path);
    for (const path of files) {
      if (/\.bak(?:[-.]|$)/.test(path)) problems.push(`发行包包含备份文件 ${path}`);
      if (/\.(?:log|tmp)$/.test(path)) problems.push(`发行包包含临时文件 ${path}`);
    }
    if (files.includes("lib/default-prompt-inject.md")) problems.push("发行包泄漏出厂正文源 lib/default-prompt-inject.md（应仅以密封槽形式发布）");
    if (!files.some((p) => p === "lib/asset-table.js")) problems.push("发行包缺少密封槽 lib/asset-table.js");
  } catch {
    /* npm 不可用时跳过（不把环境缺失当发行失败，smoke 仍会校验产物） */
  }

  const kitDir = path.resolve(vmKitDir || path.join(base, "..", "vm-kit"));  const kitSums = path.join(kitDir, "SHA256SUMS.txt");
  const kitTgz = path.join(kitDir, expectedName);
  if (fs.existsSync(kitSums) && fs.existsSync(kitTgz)) {
    const recorded = parseSums(fs.readFileSync(kitSums, "utf8")).get(expectedName);
    const actual = productHash || sha256File(kitTgz);
    if (!recorded) problems.push(`vm-kit/SHA256SUMS.txt 缺少 ${expectedName}`);
    else if (recorded !== actual) {
      problems.push(`vm-kit 与仓库产物不一致：vm-kit ${recorded}，仓库 ${actual}`);
    }
  }

  return { ok: problems.length === 0, package: manifest.name, version: manifest.version, expectedName, productHash, problems };
}

/** smoke 用：只校验「这份 tgz 与 sums 记录一致」，不要求它必须是当前版本的根产物。 */
export function verifyTarballAgainstSums({ root, tgz }) {
  const base = path.resolve(root || ".");
  const name = path.basename(tgz);
  const sumsPath = path.join(base, "SHA256SUMS.txt");
  if (!fs.existsSync(sumsPath)) return { ok: false, problems: ["缺少 SHA256SUMS.txt"] };
  const sums = parseSums(fs.readFileSync(sumsPath, "utf8"));
  const listed = sums.get(name);
  if (!listed) {
    const manifest = JSON.parse(fs.readFileSync(path.join(base, "package.json"), "utf8"));
    if (name === `${manifest.name}-${manifest.version}.tgz`) {
      return { ok: false, problems: [`SHA256SUMS.txt 缺少当前版本条目 ${name}`] };
    }
    return { ok: true, problems: [], skipped: `未收录 ${name}（自定义 SMOKE_TGZ）` };
  }
  const actual = sha256File(tgz);
  if (actual !== listed) return { ok: false, problems: [`${name} 哈希不符：记录 ${listed}，实测 ${actual}`] };
  return { ok: true, problems: [], skipped: "" };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const result = verifyRelease({ root });
  if (!result.ok) {
    console.error("✗ 发行完整性检查失败：");
    for (const p of result.problems) console.error("  - " + p);
    process.exit(1);
  }
  console.log(`✓ 发行完整性：${result.expectedName}  sha256=${result.productHash.slice(0, 12)}…`);
}
