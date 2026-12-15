// profile 自动插入：确保 bundles 含插件；可选把最小 cordis insert 行补进 profile patch。
// 只写 profile 文件，不碰宿主；默认 dry-run。
import fs from "node:fs";
import path from "node:path";

const PACKAGE = "dsh-purge-fusion";

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

export function inspectProfile(profileDir, packageName = PACKAGE) {
  const pkgFile = path.join(profileDir, "package.json");
  const patchFile = path.join(profileDir, "cordis.patch.yml");
  const pkg = readJson(pkgFile, null);
  const patch = fs.existsSync(patchFile) ? fs.readFileSync(patchFile, "utf8") : "";
  if (!pkg) return { ok: false, error: "profile package.json missing" };
  const bundles = Array.isArray(pkg.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles : [];
  const bundled = bundles.includes(packageName);
  const patchRow = patch.includes(packageName) || /id:\s*dsh-purge\b/.test(patch);
  // 包自带 dsh.bundle.patch 时，bundle 会加载它自己的 cordis.patch.yml；再补 insert 会重复注册。
  let bundlePatch = false;
  try {
    const installed = path.join(profileDir, "node_modules", packageName, "package.json");
    bundlePatch = Boolean(readJson(installed, {})?.dsh?.bundle?.patch);
  } catch { /* ignore */ }
  return {
    ok: true,
    profile: profileDir,
    bundled,
    dependency: Boolean(pkg.dependencies?.[packageName]),
    bundle_patch: bundlePatch,
    patch_row: patchRow,
    patch_has_plugin: bundled || bundlePatch || patchRow,
    bundles,
  };
}

const INSERT_BLOCK = `
- insert:
    - id: dsh-purge-fusion
      name: 'dsh-purge-fusion'
      inject: [systemPrompt, tools]
      config:
        enabled: true
`;

export function ensureProfileEntries(profileDir, { packageName = PACKAGE, write = false, patch = true } = {}) {
  const before = inspectProfile(profileDir, packageName);
  if (!before.ok) return { ok: false, error: before.error };
  if (!write) return { ok: true, dryRun: true, ...before };
  const pkgFile = path.join(profileDir, "package.json");
  const pkg = readJson(pkgFile, null);
  const bundles = Array.isArray(pkg.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles : [];
  if (!bundles.includes(packageName)) {
    pkg.dsh ??= {};
    pkg.dsh.profile ??= {};
    pkg.dsh.profile.bundles = [...bundles, packageName];
    fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + "\n");
  }
  if (patch && !before.patch_has_plugin && !before.bundle_patch) {    const patchFile = path.join(profileDir, "cordis.patch.yml");
    fs.appendFileSync(patchFile, INSERT_BLOCK);
  }
  return { ok: true, ...inspectProfile(profileDir, packageName), written: true };
}
