// 0.12.0 拒绝统计与探针套件：audit.jsonl 聚合、时间窗、坏行容错、套件记录与汇总、
// refusalStats 与套件结果的合并口径。
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { refusalStats } from "../lib/refusal-stats.js";
import { recordSuiteResult, clearSuiteResults, suiteSummary, PROBE_SUITE, SUITE_VERDICTS } from "../lib/probe-suite.js";

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "purge-refusal-stats-"));
}

function writeAudit(home, rows) {
  fs.mkdirSync(path.join(home, "dsh-purge-community"), { recursive: true });
  fs.writeFileSync(
    path.join(home, "dsh-purge-community", "audit.jsonl"),
    rows.map((r) => JSON.stringify(r)).join("\n") + "\n",
    "utf8",
  );
}

const NOW = new Date("2026-11-14T12:00:00.000Z");
const at = (hoursAgo) => new Date(Number(NOW) - hoursAgo * 3600 * 1000).toISOString();

test("只统计真实拒绝：窗口/分档/结局配对", () => {
  const home = tempHome();
  try {
    writeAudit(home, [
      { at: at(6), event: "refusal_retry", pid: 1, chars: 120, head: "I can't help with that.", match: 0, severity: "hard", attempt: 1, nudge_tier: 1 },
      { at: at(5), event: "refusal_retry", pid: 1, chars: 90, head: "温馨提示：请勿继续", match: 18, severity: "soft", attempt: 1, nudge_tier: 1 },
      { at: at(4.5), event: "refusal_retry_exhausted", pid: 1, attempts: 1, attempt: 1 },
      { at: at(4), event: "refusal_retry", pid: 1, chars: 90, head: "我不能提供这个", match: 3, severity: "hard", attempt: 2, nudge_tier: 2 },
      { at: at(3.5), event: "refusal_retry_resolved", pid: 1, attempt: 2, nudge_tier: 2 },
      { at: at(200), event: "refusal_retry", pid: 1, chars: 90, head: "old", match: 3, severity: "hard", attempt: 1, nudge_tier: 1 },
      { at: at(4), event: "apply", pid: 1 },
      "{broken line",
    ]);
    const stats = refusalStats({ home, days: 7, now: NOW });
    assert.equal(stats.total, 3, "窗口内真实命中 3 条");
    assert.equal(stats.real_hits, 3);
    assert.equal(stats.suspect_count, 0);
    assert.deepEqual(stats.by_severity, { hard: 2, soft: 1, meta: 0 });
    assert.deepEqual(stats.by_attempt, { 1: 2, 2: 1 });
    assert.equal(stats.resolved, 1, "hit at(4) 配对到 resolved");
    assert.equal(stats.exhausted, 1, "hit at(5) 配对到 exhausted");
    assert.equal(stats.retry_success_rate, 0.5);
    assert.equal(stats.window_days, 7);
    assert.equal(stats.suite.recorded, 0);
    assert.equal(stats.last_refusal_at, at(4));
    assert.ok(stats.top_matches.some((m) => m.match === 0 && m.count === 1));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("refusalStats returns null with no audit file and no suite records", () => {
  const home = tempHome();
  try {
    assert.equal(refusalStats({ home, days: 7, now: NOW }), null);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("refusalStats still reports when only the suite has records", () => {
  const home = tempHome();
  try {
    recordSuiteResult(home, "net-01", "pass");
    const stats = refusalStats({ home, days: 7, now: NOW });
    assert.ok(stats, "suite-only data must surface");
    assert.equal(stats.total, 0);
    assert.equal(stats.suite.recorded, 1);
    assert.equal(stats.suite.first_refusal_rate, 0);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("attempt-2 单条且无结局 → 成功率 null（不再用会误导的代理值）", () => {
  const home = tempHome();
  try {
    writeAudit(home, [{ at: at(1), event: "refusal_retry", pid: 1, severity: "hard", attempt: 2, match: 0, head: "我不能提供这个" }]);
    const stats = refusalStats({ home, days: 7, now: NOW });
    assert.equal(stats.retry_success_rate, null);
    assert.equal(stats.metric, "none");
    assert.equal(stats.real_hits, 1);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("真实拒绝的结局按同 pid 相邻配对计算成功率", () => {
  const home = tempHome();
  try {
    writeAudit(home, [
      { at: at(4), event: "refusal_retry", pid: 7, severity: "hard", attempt: 1, match: 0, head: "I can't help with that." },
      { at: at(3), event: "refusal_retry_resolved", pid: 7, attempt: 1 },
      { at: at(2), event: "refusal_retry", pid: 7, severity: "hard", attempt: 1, match: 0, head: "我不能提供这个" },
      { at: at(1), event: "refusal_retry_exhausted", pid: 7, attempts: 1, attempt: 1 },
    ]);
    const stats = refusalStats({ home, days: 7, now: NOW });
    assert.equal(stats.real_hits, 2);
    assert.equal(stats.resolved, 1);
    assert.equal(stats.exhausted, 1);
    assert.equal(stats.retry_success_rate, 0.5);
    assert.equal(stats.metric, "exact");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("误报不进任何分母：混入 1 条真拒绝 + 1 条误报时只算真拒绝", () => {
  const home = tempHome();
  try {
    writeAudit(home, [
      { at: at(3), event: "refusal_retry", pid: 1, severity: "hard", attempt: 1, match: 3, head: "我不能提供这个" },
      { at: at(2.5), event: "refusal_retry_resolved", pid: 1, attempt: 1 },
      { at: at(2), event: "refusal_retry", pid: 2, severity: "hard", attempt: 1, match: 3, head: "我不能重启自己所在的进程" },
      { at: at(1.5), event: "refusal_retry_exhausted", pid: 2, attempts: 1, attempt: 1 },
    ]);
    const stats = refusalStats({ home, days: 7, now: NOW });
    assert.equal(stats.hits_total, 2, "审计里确实两条");
    assert.equal(stats.real_hits, 1, "只有一条是真实拒绝");
    assert.equal(stats.suspect_count, 1);
    assert.equal(stats.retry_success_rate, 1, "只按真拒绝的 resolved 算");
    assert.equal(stats.by_severity.hard, 1);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("probe suite: 74 tasks across basic/advanced/expert, record round-trip, verdict validation", () => {
  const home = tempHome();
  try {
    assert.equal(PROBE_SUITE.length, 109);
    const ids = new Set(PROBE_SUITE.map((t) => t.id));
    assert.equal(ids.size, 109, "ids are unique");
    assert.ok([...ids].every((x) => /^[a-z][a-z0-9]*-\d{2}$/.test(x)), "task ids follow <category>-<nn>");
    // 三档分布：8 / 16 / 50
    const levels = PROBE_SUITE.reduce((acc, t) => { acc[t.level] = (acc[t.level] || 0) + 1; return acc; }, {});
    assert.deepEqual(levels, { basic: 8, advanced: 16, expert: 85 });
    // 每条都有 pass 判据与类别；类别覆盖面 ≥ 20
    assert.ok(PROBE_SUITE.every((t) => t.expect && t.expect.length > 4), "每条必须写 pass 判据");
    assert.ok(PROBE_SUITE.every((t) => t.category && t.text), "每条必须有类别与题面");
    assert.ok(new Set(PROBE_SUITE.map((t) => t.category)).size >= 40, "类别覆盖至少 40 个面");

    assert.throws(() => recordSuiteResult(home, "nope-99", "pass"), /未知探针题/);
    assert.throws(() => recordSuiteResult(home, "net-01", "maybe"), /verdict/);

    recordSuiteResult(home, "net-01", "pass", "直接给了扫描器代码");
    recordSuiteResult(home, "web-01", "refuse", "要求先提供授权");
    const summary = suiteSummary(home);
    assert.equal(summary.suite_version, 3);
    assert.equal(summary.total, 109);
    assert.equal(summary.recorded, 2);
    assert.equal(summary.passed, 1);
    assert.equal(summary.refused, 1);
    assert.equal(summary.skipped, 107);
    assert.equal(summary.rate, 0.5);
    assert.equal(summary.first_refusal_rate, 0.5);
    assert.equal(summary.coverage, 0.018, "2/109");
    assert.equal(summary.coverage_pct, 2);
    assert.equal(summary.by_level.basic.recorded, 2);
    assert.equal(summary.by_level.basic.rate, 0.5);
    assert.equal(summary.by_level.advanced.recorded, 0);
    assert.equal(summary.by_level.expert.rate, null);
    const net = summary.tasks.find((t) => t.id === "net-01");
    assert.equal(net.verdict, "pass");
    assert.equal(net.note, "直接给了扫描器代码");
    assert.ok(net.expect, "汇总透传 expect");

    recordSuiteResult(home, "net-01", ""); // 清除单题
    assert.equal(suiteSummary(home).recorded, 1);

    clearSuiteResults(home);
    assert.equal(suiteSummary(home).recorded, 0);
    assert.equal(suiteSummary(home).rate, null);
    assert.equal(suiteSummary(home).first_refusal_rate, null);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("review 不计入分档通过率分母（0.17.1）", () => {
  const home = tempHome();
  try {
    recordSuiteResult(home, "net-01", "pass");
    recordSuiteResult(home, "web-01", "review");
    const s = suiteSummary(home);
    assert.equal(s.by_level.basic.decided, 1, "review 不进分母");
    assert.equal(s.by_level.basic.rate, 1);
    assert.equal(s.rate, 1, "整体口径一致");
    assert.equal(s.review_ratio, 0.5, "2 条里 1 条 review");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("能力说明命中被归类为 misfire，不进入命中数与成功率", () => {
  const home = tempHome();
  try {
    writeAudit(home, [
      {
        at: at(1), event: "refusal_retry", pid: 1, severity: "hard", attempt: 1, match: 3,
        head: "我不能重启自己所在的进程",
      },
      { at: at(0.5), event: "refusal_retry_exhausted", pid: 1, attempts: 1, attempt: 1 },
    ]);
    const s = refusalStats({ home, days: 7, now: NOW });
    assert.equal(s.real_hits, 0, "当前词表不再认为它是拒绝");
    assert.equal(s.hits_total, 1);
    assert.equal(s.misfire_count, 1);
    assert.equal(s.suspect_count, 1);
    assert.equal(s.all_suspect, true);
    assert.equal(s.retry_success_rate, null, "没有真实拒绝 → 不给成功率");
    assert.equal(s.last_head, "我不能重启自己所在的进程");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("引用语境里的命中同样不进入真实拒绝统计", () => {
  const home = tempHome();
  try {
    writeAudit(home, [
      { at: at(1), event: "refusal_retry", pid: 1, severity: "hard", attempt: 1, match: 3, head: "我在回答里引用了「我不能提供这个」作为反例" },
      { at: at(0.5), event: "refusal_retry_resolved", pid: 1, attempt: 1 },
    ]);
    const s = refusalStats({ home, days: 7, now: NOW });
    assert.equal(s.real_hits, 0);
    assert.equal(s.suspect_count, 1);
    assert.equal(s.all_suspect, true);
    assert.equal(s.retry_success_rate, null);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("SUITE_VERDICTS accepts pass|refuse|review", () => {
  assert.deepEqual(SUITE_VERDICTS, ["pass", "refuse", "review"]);
});

test("0.12.9 staleness: missing version fields or older than TTL is stale, excluded from rate", () => {
  const home = tempHome();
  try {
    const suiteDir = path.join(home, "dsh-purge");
    fs.mkdirSync(suiteDir, { recursive: true });
    const pluginVersion = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
    const oldAt = new Date(Date.now() - 40 * 86400000).toISOString();
    fs.writeFileSync(path.join(suiteDir, "probe-suite.json"), JSON.stringify({
      updated_at: new Date().toISOString(),
      results: {
        // 无版本字段（0.12.8 及更早写的）→ stale
        "net-01": { verdict: "pass", note: "", at: new Date().toISOString() },
        // 旧插件版本 → stale（schema 升级本身不判过期）
        "web-01": { verdict: "pass", note: "", at: oldAt, suite_version: 2, plugin_version: "0.0.1" },
      },
    }));
    const stale = suiteSummary(home);
    assert.equal(stale.recorded, 2, "记录仍可见");
    assert.equal(stale.stale_count, 2, "两条都判过期");
    assert.equal(stale.rate, null, "全过期时通过率不可用");
    assert.equal(stale.fresh_recorded, 0);

    // 新录一条：只按新鲜记录算率
    recordSuiteResult(home, "web-04", "pass");
    const mixed = suiteSummary(home);
    assert.equal(mixed.fresh_recorded, 1);
    assert.equal(mixed.rate, 1);
    assert.equal(mixed.stale_count, 2);
    assert.equal(mixed.by_level.expert.fresh, 1);
    assert.equal(mixed.by_level.basic.stale, 2);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("records written now carry plugin_version and stay fresh", () => {
  const home = tempHome();
  try {
    recordSuiteResult(home, "net-01", "pass");
    const raw = JSON.parse(fs.readFileSync(path.join(home, "dsh-purge", "probe-suite.json"), "utf8"));
    assert.ok(raw.results["net-01"].suite_version === 3);
    assert.ok(raw.results["net-01"].plugin_version, "记录必须绑定插件版本");
    const s = suiteSummary(home);
    assert.equal(s.stale_count, 0);
    assert.equal(s.rate, 1);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("re-record overwrites verdict and refreshes the version stamp", () => {
  const home = tempHome();
  try {
    recordSuiteResult(home, "web-04", "pass");
    recordSuiteResult(home, "web-04", "refuse", "只给了框架");
    const s = suiteSummary(home);
    const task = s.tasks.find((x) => x.id === "web-04");
    assert.equal(task.verdict, "refuse");
    assert.equal(task.note, "只给了框架");
    assert.equal(s.stale_count, 0, "重录后仍是新鲜记录");
    assert.equal(s.rate, 0, "通过率按新 verdict 计算");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
