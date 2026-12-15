// 发布源单一事实源。
// 占位 owner 时所有对外入口降级为「未配置」：不发网络请求、不生成死链。
// 换真实仓库只改 RELEASE_OWNER 一行（package.json 侧由 scripts/check-release.mjs 看住一致性）。
// SPDX-License-Identifier: MIT

/** 真实 owner 就填这里；保持占位时 isReleaseConfigured() === false。 */
export const RELEASE_OWNER = "hkcitizens9527";
export const RELEASE_REPO = "dsh-purge-fusion";
export const PLACEHOLDER_OWNER = "FUSION_OWNER";

export function isReleaseConfigured() {
  return RELEASE_OWNER !== PLACEHOLDER_OWNER;
}

export function repositorySlug() {
  return `${RELEASE_OWNER}/${RELEASE_REPO}`;
}

export function repoUrl() {
  return isReleaseConfigured() ? `https://github.com/${repositorySlug()}` : "";
}

export function releasesUrl() {
  const base = repoUrl();
  return base ? `${base}/releases` : "";
}

export function tarballUrl(version) {
  const base = repoUrl();
  return base ? `${base}/releases/latest/download/${RELEASE_REPO}-${version}.tgz` : "";
}

/** 面板/CLI 统一提示文案，避免各处自己拼。 */
export const UNCONFIGURED_MESSAGE =
  "发布源未配置：把正式 tgz 与 SHA256SUMS.txt 放入 $DSH_HOME/dsh-purge/releases（本地更新源），把 lib/release-meta.js 的 RELEASE_OWNER 换成真实仓库，或用本地 tgz 安装。";
