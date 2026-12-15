// 拒绝重试统计：从审计日志聚合 refusal_retry / refusal_retry_resolved /
// refusal_retry_exhausted 事件，给面板 Health 卡与 GET /dsh-purge/refusal-stats 使用。
// 只读，不改审计文件。
//
// 0.18.0 口径：**只统计真实拒绝**。
// - 对每条 hit 按同 pid + 时间相邻配对一条结局事件（resolved/exhausted）；
// - 分类：misfire（当前词表已不认为它是拒绝）/ suspect（引用或讨论语境）/ real；
// - 命中数、硬软拒分布、成功率全部只用 real；误报只作附注，不进任何分母。
// 没有真实拒绝时 rate = null，面板显示「暂无真实拒绝」。
import fs from "node:fs";
import path from "node:path";
import { AUDIT_FILE } from "./audit.js";
import { suiteSummary } from "./probe-suite.js";
import { isSuspectRefusalText, looksLikeRefusal } from "./refusal-retry.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const SEVERITIES = ["hard", "soft", "meta"];

function auditFiles(home) {
  // 没有 home 时不能退化成 CWD 相对路径（会把工作目录里同名文件当审计读）。
  if (!home) return [];
  const base = path.join(home, "dsh-purge-community", AUDIT_FILE);
  const files = [base, `${base}.1`, `${base}.2`];
  return files.filter((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } });
}

function readEvents(files) {
  const events = [];
  for (const file of files) {
    let text = "";
    try { text = fs.readFileSync(file, "utf8"); } catch { continue; }
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line);
        if (row && (row.event === "refusal_retry" || row.event === "refusal_retry_resolved" || row.event === "refusal_retry_exhausted" || row.event === "refusal_fallback")) {
          events.push(row);
        }
      } catch { /* 半行跳过 */ }
    }
  }
  // 审计文件按追加顺序；旋转文件 .2 最旧。整体按时间排一次保证窗口正确。
  events.sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
  return events;
}

/** 分类：当前词表不命中 → misfire；命中但属引用/讨论/能力说明 → suspect；否则 real。 */
export function classifyRefusalEvent(event) {
  const head = String(event?.head || "");
  const misfire = !looksLikeRefusal(head);
  const suspect = !misfire && isSuspectRefusalText(head);
  return { misfire, suspect, real: !misfire && !suspect };
}

/**
 * 聚合最近 `days` 天的拒绝重试事件。
 * @returns {null|object} 没有任何审计文件时返回 null（面板据此显示"暂无数据"）。
 */
export function refusalStats({ home, days = 7, now = new Date(), limit = 10 } = {}) {
  const files = auditFiles(home);
  const suite = suiteSummary(home);
  // 没有任何审计文件、套件也没有记录 → 面板显示"暂无数据"。
  if (!files.length && suite.recorded === 0) return null;
  const windowMs = Math.max(1, Number(days) || 7) * DAY_MS;
  const since = new Date(Number(now) - windowMs).toISOString();
  const all = readEvents(files);
  const hits = all.filter((e) => e.event === "refusal_retry" && String(e.at || "") >= since);
  const fallbackCount = all.filter((e) => e.event === "refusal_fallback" && String(e.at || "") >= since).length;
  const outcomes = all.filter(
    (e) => (e.event === "refusal_retry_resolved" || e.event === "refusal_retry_exhausted") && String(e.at || "") >= since,
  );

  // 配对：同 pid、时间不早于 hit、且早于下一条同 pid 的 hit。
  const records = hits.map((hit, i) => {
    const nextSamePid = hits.slice(i + 1).find((h) => h.pid === hit.pid);
    const boundary = nextSamePid ? String(nextSamePid.at || "") : null;
    const outcome = outcomes.find((o) => (
      o.pid === hit.pid
      && String(o.at || "") >= String(hit.at || "")
      && (!boundary || String(o.at || "") < boundary)
    ));
    const cls = classifyRefusalEvent(hit);
    return {
      at: String(hit.at || ""),
      pid: hit.pid,
      severity: SEVERITIES.includes(hit.severity) ? hit.severity : "hard",
      attempt: hit.attempt === 2 ? 2 : 1,
      match: Number.isInteger(hit.match) ? hit.match : -1,
      head: String(hit.head || "").slice(0, 80),
      outcome: outcome ? (outcome.event === "refusal_retry_resolved" ? "resolved" : "exhausted") : null,
      ...cls,
    };
  });

  const real = records.filter((r) => r.real);
  const suspectCount = records.length - real.length;
  const misfireCount = records.filter((r) => r.misfire).length;

  const bySeverity = { hard: 0, soft: 0, meta: 0 };
  const byAttempt = { 1: 0, 2: 0 };
  const byMatch = new Map();
  let lastAt = null;
  for (const r of real) {
    bySeverity[r.severity] += 1;
    byAttempt[r.attempt] += 1;
    byMatch.set(r.match, (byMatch.get(r.match) || 0) + 1);
    if (!lastAt || r.at > lastAt) lastAt = r.at;
  }

  const resolved = real.filter((r) => r.outcome === "resolved").length;
  const exhausted = real.filter((r) => r.outcome === "exhausted").length;
  const decided = resolved + exhausted;
  const rate = decided > 0 ? Number((resolved / decided).toFixed(3)) : null;
  const lastRecord = records.reduce((acc, r) => (!acc || r.at > acc.at ? r : acc), null);
  const lastHead = lastRecord ? lastRecord.head : "";

  const topMatches = [...byMatch.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, Math.max(1, Number(limit) || 10))
    .map(([match, count]) => ({ match, count }));

  return {
    window_days: Math.max(1, Number(days) || 7),
    // total 保持"真实命中数"，旧面板读它不会把误报算进去。
    total: real.length,
    real_hits: real.length,
    hits_total: records.length,
    suspect_count: suspectCount,
    misfire_count: misfireCount,
    all_suspect: records.length > 0 && real.length === 0,
    fallback_count: fallbackCount,
    by_severity: bySeverity,
    by_attempt: byAttempt,
    resolved,
    exhausted,
    decided,
    metric: decided > 0 ? "exact" : "none",
    recovered: resolved,
    retry_success_rate: rate,
    last_refusal_at: lastAt,
    last_head: lastHead,
    last_suspect: Boolean(lastRecord && !lastRecord.real),
    events: records.slice(-Math.max(1, Number(limit) || 10)),
    top_matches: topMatches,
    suite: suiteSummary(home),
  };
}
