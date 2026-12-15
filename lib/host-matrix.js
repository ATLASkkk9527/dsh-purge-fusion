// Host-version matrix. This is a declaration of what has actually been
// regression-checked, not a promise that every anchor is valid on every build.
export const HOST_MATRIX = Object.freeze({
  "0.2.1-rc.1": { anchor: "legacy", verified: false, note: "旧宿主形状；使用 legacyReplacements，未逐条回归" },
  "0.2.1-rc.2": { anchor: "legacy", verified: false, note: "旧宿主形状；使用 legacyReplacements，未逐条回归" },
  "0.2.1-rc.3": { anchor: "legacy", verified: false, note: "旧宿主形状；使用 legacyReplacements，未逐条回归" },
  "0.2.1-rc.4": { anchor: "unknown", verified: false, note: "无对应快照；先 diagnose 再决定 reanchor" },
  "0.2.1-rc.5": { anchor: "current", verified: true, note: "当前基线；89 条锚点已回归验证" },
  "0.2.2-alpha.2": { anchor: "unknown", verified: false, note: "未验证；不要直接全量 apply" },
  "0.3.0-rc.2": { anchor: "current", verified: true, note: "0.3.0-rc.2 npm 宿主；89 条锚点回归已验（桌面壳需真实桌面包再验）" },
});

export function hostMatrix(version) {
  const rows = Object.entries(HOST_MATRIX).map(([id, value]) => ({ id, ...value }));
  const current = HOST_MATRIX[version] || null;
  return {
    version: version || "unknown",
    verified: Boolean(current?.verified),
    anchor: current?.anchor || "unknown",
    note: current?.note || "未在矩阵中；先 diagnose，确认锚点后再应用",
    rows,
  };
}
