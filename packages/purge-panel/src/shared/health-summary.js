// 健康检查卡片收起时的一行摘要；仅根据现有 /dsh-purge/health 与拒绝统计数据推导，不新增后端字段。
export function healthSummary(health, refusal, runtimeNote) {
  const issues = [];
  const add = (key) => {
    if (!issues.includes(key)) issues.push(key);
  };
  if (!health || typeof health !== "object") {
    return { ok: true, issues, count: 0, text: "正常" };
  }
  if (health.preset?.ok === false || health.preset?.error) add("preset");
  if (health.prompt?.ok === false || (health.prompt?.findings?.length ?? 0) > 0) add("prompt");
  if (health.host_matrix?.verified !== true) add("host");
  if (health.runtime?.applicable && health.runtime?.ok !== true) add("runtime");
  if (runtimeNote) add("runtimeNote");
  if (refusal?.available && (refusal.suite?.stale_count ?? 0) > 0) add("stale");
  if (health.ok === false && issues.length === 0) add("health");
  const ok = issues.length === 0;
  return {
    ok,
    issues,
    count: issues.length,
    text: ok ? "正常" : `需关注 · ${issues.length} 项`,
  };
}
