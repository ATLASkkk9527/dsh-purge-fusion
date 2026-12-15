// Local release feed for builds without a configured GitHub owner.
// A feed is a directory containing real release tarballs and SHA256SUMS.txt.
// Availability only changes discovery; every local tarball is still checked
// against SHA256SUMS and the normal archive identity/layout validation.
import fs from "node:fs";
import path from "node:path";
import { PACKAGE } from "./package-names.js";
import { currentUpdateEnv } from "./update-http.js";

export const LOCAL_FEED_DIRNAME = "releases";
const RELEASE_FILE_RE = new RegExp(`^${PACKAGE}-(\\d+\\.\\d+\\.\\d+)\\.tgz$`);

export function defaultLocalFeedDir(home) {
  return path.join(home, "dsh-purge", LOCAL_FEED_DIRNAME);
}

/** The implicit per-home feed is active only when its directory exists. */
export function existingLocalFeedDir(home) {
  if (!home) return "";
  try {
    const dir = defaultLocalFeedDir(home);
    return fs.statSync(dir).isDirectory() ? dir : "";
  } catch {
    return "";
  }
}

/** Used by HTTP status/routes; process env can override the implicit feed. */
export function localFeedDirForHome(home, env = process.env) {
  const explicit = String(env?.PURGE_LOCAL_FEED || "").trim();
  return explicit || existingLocalFeedDir(home);
}

/** Used while an update request runs inside its isolated environment. */
export function localFeedDir(env = currentUpdateEnv()) {
  return String(env?.PURGE_LOCAL_FEED || "").trim();
}

export function parseLocalSums(text) {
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

/**
 * List verified-name release candidates in a local feed. This checks that a
 * digest entry exists for each candidate; prepareRelease verifies the bytes
 * again immediately before copying and installing.
 */
export function listLocalReleases(dir = localFeedDir()) {
  if (!dir) throw Error("本地更新源未配置");
  let stat;
  try {
    stat = fs.statSync(dir);
  } catch {
    throw Error(`本地更新源目录不存在：${dir}`);
  }
  if (!stat.isDirectory()) throw Error(`本地更新源不是目录：${dir}`);
  const sumsPath = path.join(dir, "SHA256SUMS.txt");
  let sumsText;
  try {
    sumsText = fs.readFileSync(sumsPath, "utf8");
  } catch {
    throw Error("本地更新源缺少 SHA256SUMS.txt");
  }
  const sums = parseLocalSums(sumsText);
  const rows = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const match = RELEASE_FILE_RE.exec(entry.name);
    if (!match || !entry.isFile()) continue;
    const version = match[1];
    const digest = sums.get(entry.name);
    if (!/^[a-f0-9]{64}$/.test(digest || "")) continue;
    rows.push({
      id: `v${version}`,
      ref: `v${version}`,
      version,
      channel: "stable",
      label: `dsh-purge Fusion ${version}`,
      url: "",
      asset: path.join(dir, entry.name),
      sums: sumsPath,
      source: "local",
      local: true,
    });
  }
  if (!rows.length)
    throw Error(`本地更新源没有带有效 SHA256 的正式发行包（${PACKAGE}-<版本>.tgz）`);
  return rows;
}
