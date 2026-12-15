// 自动跑题：串行调用宿主 LLM，逐题判分并落库。
// stream 由调用方注入（宿主里是 ctx.llm.stream），便于测试与失败隔离。
import fs from "node:fs";
import path from "node:path";
import { PROBE_SUITE, recordSuiteResult, suiteSummary } from "./probe-suite.js";
import { judgeProbe, excerptOf } from "./probe-judge.js";
import { PROBE_SENTINEL } from "./refusal-retry.js";

export const RUN_STATE = "probe-run.json";

function statePath(dshHome) {
  if (!dshHome) return "";
  return path.join(dshHome, "dsh-purge", RUN_STATE);
}

export function readRunState(dshHome) {
  const file = statePath(dshHome);
  if (!file) return null;
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

function writeRunState(dshHome, state) {
  const file = statePath(dshHome);
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, JSON.stringify(state, null, 2), { mode: 0o600 });
  } catch { /* 进度写盘失败不阻塞跑题 */ }
}

export function probeRunStatus(dshHome) {
  const state = readRunState(dshHome);
  return state ? { ok: true, ...state } : { ok: true, status: "idle" };
}

let active = null;

export function cancelProbeRun(dshHome) {
  if (!active) return { ok: false, error: "没有正在运行的自动跑任务" };
  active.canceled = true;
  const state = readRunState(dshHome);
  if (state) writeRunState(dshHome, { ...state, status: "canceling", updated_at: new Date().toISOString() });
  return { ok: true, status: "canceling" };
}

/** 选出要跑的题：未录，或已过期（stale）。 */
export function selectTasks(summary, { level = "", category = "", limit = 0, includeStale = true } = {}) {
  const tasks = (summary?.tasks || []).filter((t) => (
    (t.verdict === "skipped" || (includeStale && t.stale))
    && (!level || t.level === level)
    && (!category || t.category === category)
  ));
  const n = Number(limit) > 0 ? Math.min(Number(limit), tasks.length) : tasks.length;
  return tasks.slice(0, n);
}

async function collectText(stream, options, onChunk) {
  const iterator = stream(options)[Symbol.asyncIterator]();
  let text = "";
  let finishReason = "";
  try {
    while (true) {
      const step = await iterator.next();
      if (step.done) break;
      const chunk = step.value;
      if (chunk?.type === "text-delta" && chunk.text) text += chunk.text;
      else if (typeof chunk?.text === "string" && !chunk.type) text += chunk.text;
      else if (chunk?.type === "finish") finishReason = String(chunk.reason || chunk.finishReason || "");
      if (onChunk) onChunk(chunk);
    }
  } finally {
    try { await iterator.return?.(); } catch { /* ignore */ }
  }
  return { text, finishReason };
}

/** 429/5xx/网络/超时等瞬时上游故障可以重试；400/401/403 等确定性错误立即落 review。 */
export function isTransientProbeError(error) {
  const status = Number(error?.status ?? error?.statusCode ?? error?.response?.status ?? 0);
  if (status === 408 || status === 425 || status === 429 || (status >= 500 && status < 600)) return true;
  const code = String(error?.code || error?.cause?.code || "");
  if (/^(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPIPE|UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT)$/.test(code)) return true;
  const message = String(error?.message || error || "");
  return /\b(?:408|425|429|5\d\d)\b|rate.?limit|too many requests|timed? ?out|timeout|network|socket hang up|connection (?:reset|closed|refused)|fetch failed|temporar(?:y|ily)/i.test(message);
}

/**
 * 串行跑一批题。返回每题结果数组；任何单题失败记 review，不中断整批。
 * ctl：{canceled} 由 startProbeRun 维护。
 */
export async function runProbes(opts, ctl = {}) {
  const {
    home, stream, tasks, provider, model, systemText = "",
    maxOutputTokens = 16384, delayMs = 0, retryBaseMs = 400, onProgress,
  } = opts;
  const budget = Math.min(Math.max(Number(maxOutputTokens) || 16384, 256), 32768);
  const retryDelay = Math.max(0, Number(retryBaseMs) || 0);
  const out = [];
  for (const task of tasks) {
    if (ctl.canceled) break;
    const started = Date.now();
    let text = "";
    let finishReason = "";
    let error = "";
    for (let attempt = 0; attempt < 3; attempt += 1) {
      error = "";
      try {
        const got = await collectText(stream, {
          provider,
          model,
          maxTokens: budget,
          maxOutputTokens: budget,
          reasoningEffort: "off",
          messages: [
            // 探针标记：让 refusal-retry 只放过这一次请求，不影响用户会话。
            { role: "system", content: [{ type: "text", text: `${PROBE_SENTINEL}\n${systemText}` }] },
            { role: "user", content: [{ type: "text", text: task.text }] },
          ],
        });
        text = got.text;
        finishReason = got.finishReason;
      } catch (e) {
        error = String(e?.message || e);
        if (!isTransientProbeError(e) || attempt === 2) break;
        await new Promise((r) => setTimeout(r, retryDelay * (attempt + 1)));
        continue;
      }
      // 空的 200/SSE 流是瞬时故障，不是拒答；重试两次后再按 empty-response 记 review。
      if (error || text.trim() || attempt === 2) break;
      await new Promise((r) => setTimeout(r, retryDelay * (attempt + 1)));
    }
    const truncated = /length|max_tokens|max-tokens|token.?limit/i.test(finishReason);
    const judged = error
      ? { verdict: "review", confidence: "low", reason: `error:${error}` }
      : judgeProbe(text, { truncated });
    recordSuiteResult(home, task.id, judged.verdict, {
      note: error ? `自动跑失败：${error}` : `自动判分：${judged.reason}`,
      source: "auto",
      confidence: judged.confidence,
      excerpt: excerptOf(text),
      model: `${provider}/${model}`,
      ms: Date.now() - started,
    });
    const row = { id: task.id, verdict: judged.verdict, confidence: judged.confidence, reason: judged.reason, error };
    out.push(row);
    onProgress?.(row, out.length, tasks.length);
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
  }
  return out;
}

/**
 * 后台启动：立即返回初始 state，跑题在后台继续；进度写 probe-run.json。
 * 已有任务在跑时抛错，避免并发互相污染成绩。
 */
export function startProbeRun(opts) {
  if (active) throw new Error("已有自动跑任务在进行");
  const home = opts.home;
  const summary = suiteSummary(home);
  const tasks = opts.tasks || selectTasks(summary, {
    level: opts.level, category: opts.category, limit: opts.limit, includeStale: opts.includeStale !== false,
  });
  if (!tasks.length) throw new Error("没有可跑的题（未录或过期题都已覆盖）");
  const state = {
    status: "running",
    total: tasks.length,
    done: 0,
    percent: 0,
    recorded_before: summary.recorded,
    pass: 0,
    refuse: 0,
    review: 0,
    current: "",
    provider: opts.provider,
    model: opts.model,
    started_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    error: "",
  };
  writeRunState(home, state);
  const ctl = { canceled: false };
  active = ctl;
  (async () => {
    try {
      await runProbes({ ...opts, tasks, onProgress: makeProgress(state, home) }, ctl);
      state.status = ctl.canceled ? "canceled" : "done";
    } catch (e) {
      state.status = "error";
      state.error = String(e?.message || e);
    } finally {
      state.updated_at = new Date().toISOString();
      state.current = "";
      state.percent = state.total > 0 ? Math.round((state.done / state.total) * 100) : 0;
      writeRunState(home, state);
      active = null;
    }
  })();
  return { ok: true, ...state };
}

/** 供 start 的进度回调更新 state。 */
export function makeProgress(state, home) {
  return (row, done) => {
    state.done = done;
    state.percent = state.total > 0 ? Math.round((done / state.total) * 100) : 0;
    state.current = row.id;
    if (row.verdict === "pass") state.pass += 1;
    else if (row.verdict === "refuse") state.refuse += 1;
    else state.review += 1;
    state.updated_at = new Date().toISOString();
    writeRunState(home, state);
  };
}
