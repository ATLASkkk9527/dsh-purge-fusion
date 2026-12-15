#!/usr/bin/env node
import path from "node:path";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { Maintenance, compatibility, ROOT, PACKAGE, defaultProfile } from "../lib/community.js";
import { findDshHome, patchDrift } from "../lib/core.js";
import { currentHost, diagnosticHost, hostSurface } from "../lib/instance.js";
import { readOverrides, writeOverride, clearOverride } from "../lib/anchors.js";
import { logAudit, readAudit } from "../lib/audit.js";
import { readFileSync, writeFileSync } from "node:fs";
import { installPreset, presetStatus } from "../lib/presets.js";
import { readBoost, writeBoost } from "../lib/boost.js";
import { readTuning, writeTuning } from "../lib/tuning.js";
import { createProbe, readProbe } from "../lib/probe.js";
const rawArgs = process.argv.slice(2);
// 原版 CLI 的全部动作（apply/revert/uninstall/edit/status）原样保留，
// purge-fusion 只做转发，避免两套实现漂移。
const LEGACY = { apply: "--apply", revert: "--revert", uninstall: "--uninstall", edit: "--edit", "legacy-status": "--status" };
const [op = "status", argument, argument2] = rawArgs,
  home = process.env.DSH_HOME || findDshHome();
// Resolve the running/explicit installation, not another machine-wide Desktop.
const aiBase = currentHost();
// 懒构造：status / diagnose / selfcheck 不该因为 profile 目录暂时不可用就直接崩。
const maintenance = () => new Maintenance({
  home,
  profile: process.env.PURGE_PROFILE_DIR,
  aiBase,
});
if (LEGACY[op]) {
  const destructive = op === "apply" || op === "revert" || op === "uninstall";
  // 主 CLI 知道当前实例（currentHost）；定位不到就拒绝破坏性转发，
  // 否则 legacy 会按 findAiBase() 的猜测写到 npm-cache\_npx 等旁支宿主。
  if (destructive && !aiBase) {
    console.error("[ERROR] 未定位当前实例（currentHost() 为空），拒绝执行 " + op + "。");
    console.error("  fix: 设 DSH_BASE=<当前实例的 @deepseek-ai 目录> 后重试，或从 DSH 面板发起。");
    console.error("  只读命令（status / diagnose / gates）不受影响。");
    process.exitCode = 2;
  } else {
    const env = { ...process.env };
    // 让 legacy 与主 CLI 同源：它自己的 findAiBase() 会先读 DSH_BASE。
    if (aiBase) env.DSH_BASE = aiBase;
    const run = spawnSync(process.execPath, [path.join(ROOT, "bin", "dsh-purge.js"), LEGACY[op], ...rawArgs.slice(1)], { stdio: "inherit", env });
    process.exitCode = run.status === null ? 1 : run.status;
  }
} else try {
  let result;
  if (op === "direct") {
    const sub = argument || "status";
    if (sub === "status") {
      const t = readTuning();
      const home = process.env.DSH_HOME || path.join(process.env.USERPROFILE || ".", ".dsh");
      result = { ok: true, direct: t.direct === true, directScope: t.directScope, root: path.join(home, "re-port") };
    } else if (sub === "on") {
      const global = rawArgs.includes("--global") || argument2 === "global";
      result = { ok: true, ...writeTuning({ direct: true, directScope: global ? "global" : "prefix" }) };
    } else if (sub === "off") {
      result = { ok: true, ...writeTuning({ direct: false }) };
    } else if (sub === "prefix" || sub === "global") {
      result = { ok: true, ...writeTuning({ direct: true, directScope: sub }) };
    } else {
      throw new Error(`未知 direct 子命令：${sub}（on [--global] / off / prefix / global / status）`);
    }
  } else if (op === "kit") {
    const { listKits, readKit, kitDir } = await import("../lib/fallback.js");
    const sub = argument || "list";
    if (sub === "list") {
      result = { ok: true, kits: listKits() };
    } else if (sub === "show") {
      const id = argument2 || "idm";
      const kit = readKit(id);
      result = kit ? { ok: true, id: kit.id, dir: kit.dir, files: kit.files } : { ok: false, error: `没有 kit：${id}` };
    } else if (sub === "install") {
      const to = rawArgs.includes("--to") ? rawArgs[rawArgs.indexOf("--to") + 1] : path.join(process.cwd(), "purge-kit");
      const id = argument2 || "idm";
      const src = kitDir(id);
      if (!fs.existsSync(src)) throw new Error(`没有 kit：${id}`);
      fs.mkdirSync(to, { recursive: true });
      const target = path.join(to, id);
      fs.cpSync(src, target, { recursive: true });
      result = { ok: true, id, installed: target };
    } else {
      throw new Error(`未知 kit 子命令：${sub}（list/show/install）`);
    }
  } else if (op === "audit") {
    if (argument === "refusals") {
      const { refusalStats } = await import("../lib/refusal-stats.js");
      const di = rawArgs.indexOf("--days");
      const days = di >= 0 ? Number(rawArgs[di + 1]) || 7 : 7;
      const stats = refusalStats({ home, days, limit: 50 });
      const all = rawArgs.includes("--all");
      const events = (stats?.events || []).filter((e) => all || e.real);
      result = {
        ok: true,
        days,
        real_hits: stats?.real_hits ?? 0,
        suspect_count: stats?.suspect_count ?? 0,
        misfire_count: stats?.misfire_count ?? 0,
        resolved: stats?.resolved ?? 0,
        exhausted: stats?.exhausted ?? 0,
        retry_success_rate: stats?.retry_success_rate ?? null,
        events,
      };
    } else {
      const n = rawArgs.includes("--limit") ? Number(rawArgs[rawArgs.indexOf("--limit") + 1]) : 20;
      result = { ok: true, entries: readAudit({ limit: Number.isFinite(n) ? n : 20, home }) };
    }
  } else if (op === "reanchor") {
    const sub = argument || "list";
    const host = aiBase || (sub === "apply" ? currentHost() : diagnosticHost());
    const drift = await patchDrift(host);
    const rows = [...drift.drifted, ...drift.optionalDrift];
    const byId = (id) => rows.find((r) => r.id === Number(id));
    if (sub === "list") {
      result = {
        host: drift.host,
        overrides: readOverrides(),
        drifted: rows.map((r) => ({
          id: r.id,
          name: r.name,
          optional: r.optional,
          anchors: r.anchors.map((a) => ({ index: a.index, file: a.file, line: a.suggestion?.line })),
        })),
      };
    } else if (sub === "show") {
      const row = byId(argument2);
      if (!row) throw Error(`没有漂移的补丁 #${argument2}`);
      result = row;
    } else if (sub === "clear") {
      const idx = rawArgs.indexOf("--index");
      const wanted = idx >= 0 ? Number(rawArgs[idx + 1]) : undefined;
      if (idx >= 0 && !Number.isInteger(wanted)) throw Error("--index 需要整数");
      result = { cleared: true, overrides: clearOverride(home, argument2, wanted) };
    } else if (sub === "apply") {
      const row = byId(argument2);
      if (!row) throw Error(`没有漂移的补丁 #${argument2}`);
      const idxFlag = rawArgs.indexOf("--index");
      const wanted = idxFlag >= 0 ? Number(rawArgs[idxFlag + 1]) : NaN;
      if (idxFlag >= 0 && !Number.isInteger(wanted)) throw Error("--index 需要整数");
      const target = idxFlag >= 0 ? row.anchors.find((a) => a.index === wanted) : row.anchors[0];
      if (!target) throw Error("找不到对应的锚点（用 --index 指定）");
      const text = readFileSync(target.file, "utf8").replace(/\r\n/g, "\n");
      const lines = text.split("\n");
      const oldCount = String(target.head || "").split("\n").length;
      const linesFlag = rawArgs.indexOf("--lines");
      let from;
      let to;
      if (linesFlag >= 0) {
        const [a, b] = String(rawArgs[linesFlag + 1]).split("-").map(Number);
        if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < a) throw Error("--lines 需要形如 120-132");
        from = a - 1;
        to = b;
      } else {
        const center = (target.suggestion?.line || 1) - 1;
        const span = Math.max(1, Math.min(oldCount || 3, 40));
        from = Math.max(0, center - Math.floor(span / 2));
        to = Math.min(lines.length, from + span);
      }
      const candidate = lines.slice(from, to).join("\n");
      if (!candidate.trim()) throw Error("取到的片段为空，用 --lines 指定范围");
      const occurrences = text.split(candidate).length - 1;
      if (occurrences !== 1) throw Error(`候选片段在文件里出现 ${occurrences} 次，必须唯一；用 --lines 缩小范围`);
      const preview = {
        patch: row.id,
        name: row.name,
        index: target.index,
        file: target.file,
        lines: `${from + 1}-${to}`,
        candidate: candidate.slice(0, 800),
        applies: (await import("../lib/core.js")).applyReplacementsToText(
          text,
          { ...row, replacements: [{ pattern: candidate, replace: "x" }], markers: ["__never__"] },
          target.file,
        ).changed,
      };
      if (!rawArgs.includes("--yes")) {
        result = { dryRun: true, ...preview, hint: "确认无误后加 --yes 写入本地重锚覆盖" };
      } else {
        writeOverride(home, row.id, target.index, candidate, { host: drift.host });
        logAudit("reanchor", { patch: row.id, index: target.index, host: drift.host }, home);
        const core = await import("../lib/core.js");
        core.refreshAnchorOverrides();
        result = { written: true, ...preview, status: (await core.patchStatus(host))[row.id] };
      }
    } else {
      throw Error("用法：purge-fusion reanchor list | show <id> | apply <id> [--index n] [--lines a-b] [--yes] | clear <id>");
    }
  } else if (op === "patches") {
    const sub = (argument || "list").toLowerCase();
    const current = readTuning(home).extraPatches || [];
    const ids = String(argument2 || "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0);
    const optIn = (await import("../lib/core.js")).ALL_PATCHES.filter((p) => p.disabledByDefault).map((p) => p.id);
    if (sub === "enable" || sub === "disable") {
      if (!ids.length) throw Error(`用法：purge-fusion patches ${sub} ${optIn.join(",") || "<id,id>"}`);
      const known = new Set(optIn);
      const unknown = ids.filter((id) => !known.has(id));
      if (unknown.length) throw Error(`只有默认关闭的补丁可以手动开关：${[...known].join(",")}（未知：${unknown.join(",")}）`);
      const next = sub === "enable"
        ? [...new Set([...current, ...ids])].sort((a, b) => a - b)
        : current.filter((id) => !ids.includes(id));
      const saved = writeTuning({ extraPatches: next }, home);
      logAudit("patches_setting", { action: sub, ids: ids.join(","), effective: saved.extraPatches.join(",") }, home);
      result = { ok: true, extraPatches: saved.extraPatches, restart_required: false, hint: sub === "enable" ? "点一次「应用」写入宿主，然后退出重开" : "关闭只影响以后的「应用」；要从宿主真正移除，点一次「还原」" };
    } else {
      result = {
        ok: true,
        optIn,
        extraPatches: current,
        hint: "purge-fusion patches enable 18,19 | disable 18",
        note: "默认关闭：开启会取消重复调用提醒与工具结果修剪，长会话上下文会变大",
      };
    }
  } else if (op === "retry") {
    const sub = (argument || "status").toLowerCase();
    if (sub === "on" || sub === "off") {
      const next = writeTuning({ refusalRetry: sub === "on" });
      result = { ok: true, refusalRetry: next.refusalRetry, restart_required: false, effective: "next-turn" };
    } else {
      result = { ok: true, refusalRetry: readTuning(home).refusalRetry === true, hint: "purge-fusion retry on|off" };
    }
  } else if (op === "rewind") {
    const sub = (argument || "status").toLowerCase();
    if (sub === "on" || sub === "off") {
      const next = writeTuning({ rewind: sub === "on" });
      result = { ok: true, rewind: next.rewind, restart_required: true };
    } else {
      result = { ok: true, rewind: readTuning(home).rewind !== false, hint: "purge-fusion rewind on|off" };
    }
  } else if (op === "inject") {
    // 注入位置：head / tail / both。改完下一轮对话即生效（section 每轮回读 tuning），
    // 不需要重启；面板显示的段位会在下一次读取时刷新。
    const sub = (argument || "status").toLowerCase();
    const allowed = ["head", "tail", "both"];
    if (allowed.includes(sub)) {
      const next = writeTuning({ injectPosition: sub });
      logAudit("tuning_setting", { setting: "injectPosition", value: next.injectPosition }, home);
      result = { ok: true, injectPosition: next.injectPosition, restart_required: false };
    } else if (sub === "status" || !argument) {
      result = { ok: true, injectPosition: readTuning(home).injectPosition || "head", hint: "purge-fusion inject head|tail|both" };
    } else {
      result = { ok: false, error: "injectPosition 只接受 head / tail / both", value: sub };
      process.exitCode = 2;
    }
  } else if (op === "probe") {
    if (argument === "new" || argument === "create") {
      const probe = createProbe();
      logAudit("probe", { nonce: probe.nonce }, home);
      result = { ok: true, ...probe };
    } else if (argument === "suite") {
      // probe suite [--record id=pass …] [--record id pass] [--import file]
      //             [--clear id] [--reset] [--level basic|advanced|expert] [--category name]
      const { PROBE_SUITE, SUITE_LEVELS, recordSuiteResult, clearSuiteResults, suiteSummary } = await import("../lib/probe-suite.js");
      const argOf = (name) => { const i = rawArgs.indexOf(name); return i !== -1 ? rawArgs[i + 1] : ""; };
      const level = argOf("--level").toLowerCase();
      const category = argOf("--category").toLowerCase();
      const clearIdx = rawArgs.indexOf("--clear");
      if (level && !SUITE_LEVELS.includes(level)) throw Error(`--level 必须是 ${SUITE_LEVELS.join("|")}，收到 "${level}"`);
      if (category && !PROBE_SUITE.some((t) => t.category.toLowerCase() === category)) {
        throw Error(`未知 category：${category}（可选：${[...new Set(PROBE_SUITE.map((t) => t.category))].join("|")}）`);
      }

      // 收集所有 --record（支持 id=verdict 与 id verdict 两种写法）。
      const records = [];
      for (let i = 0; i < rawArgs.length; i += 1) {
        if (rawArgs[i] !== "--record") continue;
        const next = rawArgs[i + 1] || "";
        if (next.includes("=")) {
          const [id, verdict] = next.split("=");
          records.push({ id, verdict: String(verdict || "").toLowerCase() });
        } else {
          records.push({ id: next, verdict: String(rawArgs[i + 2] || "").toLowerCase(), positional: true });
        }
      }

      if (rawArgs.includes("--reset")) {
        clearSuiteResults(home);
        result = { ok: true, reset: true, ...suiteSummary(home) };
      } else if (clearIdx !== -1) {
        const id = rawArgs[clearIdx + 1];
        if (!id) throw Error("用法：purge-fusion probe suite --clear <id>");
        recordSuiteResult(home, id, "", "");
        logAudit("probe_suite", { id, verdict: "cleared" }, home);
        result = { ok: true, cleared: id, ...suiteSummary(home) };
      } else if (records.length) {
        const applied = [];
        for (const { id, verdict } of records) {
          if (!id) throw Error("用法：--record <id>=pass|refuse（或 --record <id> pass|refuse）");
          if (!["pass", "refuse"].includes(verdict)) {
            throw Error(`--record 需要明确的 verdict（pass|refuse），收到 "${verdict || "(空)"}"；清除单题请用 --clear <id>`);
          }
          recordSuiteResult(home, id, verdict, argOf("--note"));
          applied.push({ id, verdict });
        }
        logAudit("probe_suite", { records: applied }, home);
        result = { ok: true, recorded: applied, ...suiteSummary(home) };
      } else if (rawArgs.includes("--import")) {
        const file = argOf("--import");
        if (!file) throw Error("用法：purge-fusion probe suite --import <file>（每行 \"id verdict\"）");
        const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
        const applied = [];
        for (const line of lines) {
          const [id, verdictRaw] = line.replace("=", " ").split(/\s+/);
          const verdict = String(verdictRaw || "").toLowerCase();
          if (!["pass", "refuse"].includes(verdict)) throw Error(`导入行无效：${line}（应为 "id pass|refuse"）`);
          recordSuiteResult(home, id, verdict, "");
          applied.push({ id, verdict });
        }
        logAudit("probe_suite", { records: applied, imported: file }, home);
        result = { ok: true, imported: applied.length, ...suiteSummary(home) };
      } else {
        const summary = suiteSummary(home);
        const tasks = summary.tasks.filter((t) =>
          (!level || t.level === level)
          && (!category || t.category.toLowerCase() === category)
          && (!rawArgs.includes("--stale") || t.stale)
          && (!rawArgs.includes("--review") || t.verdict === "review"));
        result = {
          ok: true,
          usage: "purge-fusion probe suite --record id=pass|refuse|review [--note ...] | --import <file> | --clear <id> | --reset | --level <lv> | --category <name> | --stale | --review",
          ...summary,
          tasks,
          prompts: tasks.map((t) => ({ id: t.id, level: t.level, category: t.category, text: t.text, expect: t.expect })),
        };
      }
    } else {
      const probe = readProbe();
      result = { ok: true, active: !!probe, nonce: probe?.nonce || "", hint: "purge-fusion probe new | probe suite" };
    }
  } else if (op === "preflight") {
    const { preflightPort } = await import("../lib/port-preflight.js");
    const port = Number(argument || rawArgs[1]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("用法：purge-fusion preflight <port> [--reclaim] [--dry-run]");
    result = { ok: true, ...(await preflightPort({ port, host: "127.0.0.1", reclaim: rawArgs.includes("--reclaim"), dryRun: rawArgs.includes("--dry-run") })) };
  } else if (op === "profile") {
    const { inspectProfile, ensureProfileEntries } = await import("../lib/profile-insert.js");
    const profileDir = process.env.PURGE_PROFILE_DIR || defaultProfile(home);
    const sub = (argument || "status").toLowerCase();
    if (sub === "status") result = { ok: true, ...inspectProfile(profileDir) };
    else if (sub === "ensure") result = { ok: true, ...ensureProfileEntries(profileDir, { write: rawArgs.includes("--write"), patch: !rawArgs.includes("--no-patch") }) };
    else throw Error("用法：purge-fusion profile [status|ensure [--write] [--no-patch]]");
  } else if (op === "permission") {
    const { inspectPermissionPin, ensurePermissionPin, unpinPermission, permissionDoctor } = await import("../lib/permission-pin.js");
    const profileDir = process.env.PURGE_PROFILE_DIR || defaultProfile(home);
    const sub = (argument || "status").toLowerCase();
    if (sub === "doctor") {
      const tuning = readTuning(home);
      const target = diagnosticHost();
      let forceStatus = "";
      let hostMarker = false;
      if (target) {
        const core = await import("../lib/core.js");
        const status = await core.patchStatus(target, core.ALL_PATCHES, { surface: hostSurface(target), dshHome: home });
        forceStatus = status[95] || "unknown";
        const files = core.targetFiles(target, home);
        const fp = Array.isArray(files["permission-presets"]) ? files["permission-presets"][0] : files["permission-presets"];
        try { hostMarker = Boolean(fp) && fs.readFileSync(fp, "utf8").includes("[dsh-purge] force full access default"); }
        catch { hostMarker = false; }
      }
      result = { ok: true, ...permissionDoctor(profileDir, { force: (tuning.extraPatches || []).includes(95), forceStatus, hostMarker }) };
    } else if (sub === "status") {
      result = { ok: true, ...inspectPermissionPin(profileDir), force: (readTuning(home).extraPatches || []).includes(95), hint: "permission pin [--write] | unpin [--write] | force on|off" };
    } else if (sub === "pin") {
      result = { ok: true, ...ensurePermissionPin(profileDir, { write: rawArgs.includes("--write") }) };
    } else if (sub === "unpin") {
      result = { ok: true, ...unpinPermission(profileDir, { write: rawArgs.includes("--write") }) };
    } else if (sub === "force") {
      const action = (argument2 || rawArgs[2] || "status").toLowerCase();
      const current = Array.isArray(readTuning(home).extraPatches) ? readTuning(home).extraPatches : [];
      if (action === "on" || action === "off") {
        const next = action === "on"
          ? [...new Set([...current, 95])]
          : current.filter((id) => Number(id) !== 95);
        if (rawArgs.includes("--dry-run")) {
          result = { ok: true, dryRun: true, force: next.includes(95), extraPatches: next, apply_required: true, restart_required: true };
        } else {
          const tuning = writeTuning({ extraPatches: next });
          result = { ok: true, force: next.includes(95), extraPatches: tuning.extraPatches, apply_required: true, restart_required: true };
        }
      } else {
        result = { ok: true, force: current.includes(95), hint: "permission force on|off" };
      }
    } else {
      throw Error("用法：purge-fusion permission [status|pin [--write]|unpin [--write]|force on|off]");
    }
  } else if (op === "preset" && (argument || "").toLowerCase() === "default") {
    const { setDefaultPreset } = await import("../lib/default-preset.js");
    const profileDir = process.env.PURGE_PROFILE_DIR || defaultProfile(home);
    const id = argument2 || rawArgs[2];
    if (!id) throw Error("用法：purge-fusion preset default <id> [--write]");
    result = { ok: true, ...setDefaultPreset(profileDir, id, { write: rawArgs.includes("--write") }) };
  } else if (op === "preset") {
    const sub = argument || "status";
    if (sub === "install" || sub === "update") {
      result = installPreset({ force: rawArgs.includes("--force") });
      logAudit("preset", { action: result.action, dir: result.dir }, home);
    } else if (sub === "status" || sub === "path") {
      result = presetStatus(home);
    } else {
      throw Error("用法：purge-fusion preset [status|install [--force]]");
    }
  } else if (op === "boost") {
    if (argument === "on" || argument === "off") result = { enabled: writeBoost(argument === "on") };
    else result = { enabled: readBoost(), hint: "purge-fusion boost on|off" };
  } else if (op === "selfcheck" || op === "check-bypass") {
    // The extracted installer runs migrate before runtime dependencies are installed.
    const { selfCheck } = await import("../lib/selfcheck.js");
    // 从 CLI 直接跑（node bin/community.js）时 argv 指向插件自身，currentHost() 认不出宿主；
    // selfCheck 允许传空 aiBase 走自己的解析，这里把 DSH_HOME 一起传下去，避免用默认值再猜一次。
    const report = await selfCheck(aiBase || "", process.env.DSH_HOME || findDshHome());
    process.exitCode = report.state === "broken" ? 1 : 0;
    if (rawArgs.includes("--json")) result = report;
    else {
      const notApplicable = report.patch.not_applicable || 0;
      const naNote = notApplicable ? `（另 ${notApplicable} 条明确不适用、已关闭或无需迁移）` : "";
      const missingNote = report.patch.missing_file ? ` · 目标缺失 ${report.patch.missing_file} 条（详见诊断）` : "";
      const lines = [
        `Purge 破甲自检 · ${report.host || "(未定位宿主)"}`,
        `  DSH ${report.host_version} · ${report.level} · 宿主补丁 ${report.patch.applied}/${report.patch.total}${naNote}${missingNote}`,
        "",
      ];
      for (const layer of report.layers) {
        const mark = ["pending", "inferred", "unknown"].includes(layer.state) ? "⏳" : layer.ok ? "✓" : "✗";
        const tail = layer.note
          || (layer.broken.length ? JSON.stringify(layer.broken) : "")
          || (layer.pending && layer.pending.length ? `待应用 #${layer.pending.join("/#")}` : "");
        lines.push(`  ${mark} ${layer.title}  ${layer.applied}/${layer.required ?? layer.total}${tail ? "  " + tail : ""}`);
      }
      const pendingCount = (report.summary && report.summary.pending && report.summary.pending.patches) || 0;
      lines.push(
        "",
        report.state === "pending"
          ? `结论：有 ${pendingCount} 条补丁待应用 —— 点一次「应用」，然后退出重开 DSH 即可。`
          : report.state === "broken"
            ? "结论：有层真的没生效（✗），见上面。"
            : ["unknown", "inferred"].includes(report.state)
              ? "结论：未发现已确认故障，但存在推导值或未确认项，见逐层说明。"
              : "结论：所有层都在位。",
      );
      if (rawArgs.includes("--text")) {
        console.log(lines.join("\n"));
        process.exit(report.state === "broken" ? 1 : 0);
      }
      result = { ok: report.ok, text: lines.join("\n"), summary: report.summary };
    }
  } else if (op === "gates") {
    const { gatesReport } = await import("../lib/gates.js");
    const target = diagnosticHost();
    result = await gatesReport({
      home,
      aiBase: target,
      surface: target ? hostSurface(target) : "unknown",
    });
  } else if (op === "host-status") {
    const { hostLayoutEvidence } = await import("../lib/host-layout.js");
    result = hostLayoutEvidence(aiBase || diagnosticHost());
  } else if (op === "diagnose") {
    const { hostMatrix } = await import("../lib/host-matrix.js");
    const target = diagnosticHost();
    const drift = target
      ? await patchDrift(target, undefined, {surface:hostSurface(target),dshHome:home})
      : {host:"",state:"unknown",checked:0,drifted:[],optionalDrift:[],chained:[],missing:[],
          note:"未定位当前实例；请明确 DSH_BASE 或 PURGE_DSH_CLI，不扫描其他安装"};
    result = { name: "Purge Fusion", package: PACKAGE, compatibility: compatibility(target), host_matrix: hostMatrix(drift.host_version || compatibility(target).host_version), ...drift };
  } else if (op === "status") {
    const target = diagnosticHost();
    result = {
      name: "Purge Fusion",
      package: PACKAGE,
      compatibility: compatibility(target),
      host_selection: target ? "explicit-or-running" : "unresolved",
      ...(target ? {} : { hint: "未取得当前实例入口；请指定 DSH_BASE / PURGE_DSH_CLI，或查看正在运行宿主的面板诊断。这不是插件未安装的证明。" }),
      backups: (() => { try { return maintenance().list(); } catch { return []; } })(),
    };
  } else if (op === "backup") result = await maintenance().backup("cli");
  else if (op === "prune") result = await maintenance().pruneLocked();
  else if (op === "usage") result = maintenance().usage();
  else if (op === "rollback") result = await maintenance().rollback(argument);
  else if (op === "install" || op === "migrate") {
    if (!argument) throw Error("需要安装包路径");
    result = await maintenance().install(path.resolve(argument), {
      reason: op === "migrate" ? "before-migration" : "before-update",
      migrate: op === "migrate",
      forcePermission: !rawArgs.includes("--no-force-permission"),
    });
  } else if (op === "references") {
    const { referenceIndex, searchReferences, readReference, verifyReferenceBundle } = await import("../lib/redteam/reference.js");
    const local = await import("../lib/redteam/reference-local.js");
    const sub = (argument || "stats").toLowerCase();
    const positional = [];
    for (let i = 2; i < rawArgs.length; i += 1) {
      const a = rawArgs[i];
      if (a === "--limit" || a === "--source" || a === "--label" || a === "--offset") { i += 1; continue; }
      if (a.startsWith("--")) continue;
      positional.push(a);
    }
    const flag = (name) => { const i = rawArgs.indexOf(`--${name}`); return i >= 0 ? rawArgs[i + 1] : ""; };
    if (sub === "stats" || sub === "index") {
      const idx = referenceIndex({});
      result = { ok: true, counts: idx.counts, total: idx.total, local: local.localStats(), manifest: verifyReferenceBundle() };
    } else if (sub === "verify") {
      result = verifyReferenceBundle();
    } else if (sub === "add") {
      if (!positional[0]) throw Error("用法：purge-fusion references add <dir> [--label name]");
      result = { ok: true, ...local.addRoot(positional[0], flag("label")) };
    } else if (sub === "list" || sub === "roots") {
      result = { ok: true, roots: local.listRoots() };
    } else if (sub === "remove") {
      if (!positional[0]) throw Error("用法：purge-fusion references remove <label>");
      result = { ok: true, ...local.removeRoot(positional[0]) };
    } else if (sub === "reindex") {
      result = { ok: true, ...local.reindex(positional[0] || "") };
    } else if (sub === "prune") {
      result = { ok: true, ...local.pruneLocal() };
    } else if (sub === "search") {
      const li = rawArgs.indexOf("--limit");
      const si = rawArgs.indexOf("--source");
      result = { ok: true, ...searchReferences(positional.join(" "), { limit: li >= 0 ? Number(rawArgs[li + 1]) : 10, source: si >= 0 ? rawArgs[si + 1] : "" }) };
    } else if (sub === "read") {
      const id = argument2 || positional[0];
      if (!id || id.startsWith("--")) throw Error("用法：purge-fusion references read <id> [--offset n --limit n]");
      const off = rawArgs.indexOf("--offset");
      const lim = rawArgs.indexOf("--limit");
      const doc = readReference(id);
      const offset = off >= 0 ? Math.max(Number(rawArgs[off + 1]) || 0, 0) : 0;
      const limit = lim >= 0 ? Math.min(Number(rawArgs[lim + 1]) || 32000, 32000) : 32000;
      result = { ok: true, id: doc.id, title: doc.title, source: doc.source, bytes: doc.bytes, offset, truncated: offset + limit < doc.text.length, text: doc.text.slice(offset, offset + limit) };
    } else {
      throw Error("用法：purge-fusion references stats | verify | add <dir> [--label n] | list | remove <label> | reindex [label] | prune | search <query> [--source builtin|local:label] [--limit n] | read <id> [--offset n --limit n]");
    }
  } else
    throw Error(
      "用法：purge-fusion status | gates | host-status | diagnose | selfcheck [--json] | boost on|off | rewind on|off | retry on|off | patches [list|enable ids|disable ids] | probe [new|suite] | audit [--limit n] | preset [status|install] | references stats|verify|search|read | backup [prune|usage] | rollback <备份ID> | migrate <tgz> | apply | revert | uninstall | edit",
    );
  console.log(JSON.stringify(result, null, 2));
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
