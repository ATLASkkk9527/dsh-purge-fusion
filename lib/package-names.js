/**
 * 包名唯一事实来源。
 *
 * 为什么不放在 community.js：update-targets / installed-package / market-migration
 * 都是底层模块，反向 import community.js 会形成循环（community 依赖它们）。
 * 这里零依赖，谁都可以拿。
 *
 * 顺序有意义：PURGE_PACKAGES 里**当前包名在最后**，调用方按 includes 判定时不受影响；
 * 但凡是"挑选生效入口"的地方都必须显式优先 PACKAGE，不能靠数组顺序。
 */
export const PACKAGE = "dsh-purge-fusion";

/** 历史与别名包名：安装、迁移、回滚、别名对账都要认。 */
export const LEGACY_PACKAGES = ["dsh-purge", "dsh-purge-community", "dsh-purge-panel"];

export const PURGE_PACKAGES = [...LEGACY_PACKAGES, PACKAGE];

/** 任意一个历史名都算"本插件家族"，用于放宽校验，而不是放宽行为。 */
export function isPurgePackage(name) {
  return PURGE_PACKAGES.includes(String(name || "").trim());
}
