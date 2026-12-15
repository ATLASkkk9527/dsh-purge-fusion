#!/usr/bin/env node

import * as core from "../lib/core.js";
import * as rules from "../lib/rules.js";
import { currentHost } from "../lib/instance.js";

import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";

function printStatus(state) {
  const out = [];
  out.push("dsh-purge 状态 / Status");
  out.push("  宿主 / surface " + (state.surface || "web"));
  out.push("  DSH_HOME      " + state.dsh_home);
  if (state.desktop_install) out.push("  桌面安装       " + state.desktop_install);
  if (state.ai_base) {
    out.push("  插件根 / root  " + state.ai_base);
    for (const [key, fp] of Object.entries(state.files)) {
      out.push(`    ${key.padEnd(22)} ${fp}`);
    }
  } else {
    out.push("  插件根 / root  " + core.missingAiBaseMessage());
  }
  out.push(`  shim 目录      ${state.shim_dir || "未定位 / not found"}`);
  out.push(`  备份 / backup  ${state.has_backup ? "有 / yes" : "无 / no"}`);
  out.push(`  注入文件       ${state.override_path}`);
  out.push(`  注入状态       ${state.override_status}`);
  out.push("");
  out.push(`  补丁 ${state.patches_applied}/${core.ALL_PATCHES.length} 已清洗, ${state.patches_pending} 待清洗`);
  for (const p of core.ALL_PATCHES) {
    const s = state.patch_status[p.id];
    const mark = s === "applied" ? "✓" : s === "pending" ? "✗" : "·";
    out.push(`    ${mark} [#${String(p.id).padEnd(2)}] ${p.name.padEnd(30)} ${p.layer}/${p.layer_en} — ${s}`);
  }
  out.push("");
  out.push(`  shim: dsh.cmd=${state.shim_cmd}  dsh.ps1=${state.shim_ps1}  dsh=${state.shim_bin}`);
  return out.join("\n");
}

export async function main(args = process.argv.slice(2), dependencies = {}) {
  const hostCore = dependencies.core || core;
  const hostRules = dependencies.rules || rules;
  const mode = args.find((a) => ["--apply", "--revert", "--uninstall", "--status", "--edit", "--help"].includes(a));
  const dryRun = args.includes("--dry-run");

  if (mode === "--help" || args.includes("-h")) {
    console.log(`dsh-purge 用法:
  dsh-purge --status     显示状态
  dsh-purge --apply      应用全部清洗（提示词+代码+shim+override）
  dsh-purge --revert     回滚还原
  dsh-purge --uninstall  卸载插件（已应用则先还原）
  dsh-purge --edit       编辑注入文件 prompt-inject.md
  dsh-purge --help       帮助`);
    return;
  }

  const state = await hostCore.gatherState();
  console.log(printStatus(state));
  console.log("");

  // 旧 CLI 的宿主发现走 core.findAiBase()（按 surface 猜），与主 CLI 的 currentHost() 不同源；
  // 当它猜到一个 npx / 另一份安装时，--apply/--revert 会写到错误的宿主。
  // 破坏性动作必须绑定「当前实例」：定位不到就拒绝，绝不按猜到的目录写盘。
  // 只读的 --status 仍然允许观察（下面会提示它只是探测结果）。
  const DESTRUCTIVE = new Set(["--apply", "--revert", "--uninstall"]);
  const norm = (p) => String(p || "").replace(/[\\/]+$/, "").toLowerCase();
  let explicit = "";
  try { explicit = currentHost() || ""; } catch { explicit = ""; }
  const allowMismatch = process.env.PURGE_ALLOW_LEGACY_HOST_MISMATCH === "1";
  const multiHost = process.env.PURGE_MULTI_HOST === "1";
  // 默认只写当前实例这一份宿主，避免多宿主并集把 npm-cache\_npx 等旁支一起洗。
  const onlyHosts = DESTRUCTIVE.has(mode) && !multiHost
    ? [explicit || state.ai_base].filter(Boolean)
    : undefined;
  if (DESTRUCTIVE.has(mode) && !allowMismatch) {
    if (!explicit) {
      console.error("[ERROR] 未定位当前实例，拒绝执行破坏性动作（--apply / --revert / --uninstall）。");
      console.error(`  按 surface 猜到的目录：${state.ai_base || "(无)"}`);
      console.error("  fix: 设 DSH_BASE=<当前实例的 @deepseek-ai 目录> 后重试，或从 DSH 面板发起。");
      console.error("  确认要对上面这个猜测目录操作时，临时设 PURGE_ALLOW_LEGACY_HOST_MISMATCH=1。");
      process.exit(2);
    }
    if (state.ai_base && norm(explicit) !== norm(state.ai_base)) {
      console.error("[ERROR] 旧 CLI 解析到的宿主与当前实例不一致：");
      console.error(`  currentHost(): ${explicit}`);
      console.error(`  findAiBase():  ${state.ai_base}`);
      console.error("  改用 `purge-fusion apply|revert`（走 currentHost），或设 DSH_BASE 后重试。");
      console.error("  确认要对该宿主操作时，临时设 PURGE_ALLOW_LEGACY_HOST_MISMATCH=1。");
      process.exit(2);
    }
  }
  const reportSkippedHosts = (skipped) => {
    if (!Array.isArray(skipped) || skipped.length === 0) return;
    console.log(`  - 已跳过 ${skipped.length} 个其它宿主（未写入）：${skipped.join(", ")}`);
    console.log("    要按旧行为全量写入所有宿主，设 PURGE_MULTI_HOST=1。");
  };

  if (mode === "--apply") {
    let failed = false;
    if (!state.ai_base) {
      console.log("[ERROR] " + hostCore.missingAiBaseMessage());
      console.log("  fix: 把 DSH_BASE 指到含 dsh-agent-instructions/lib 的 @deepseek-ai 目录");
      process.exit(1);
    }
    const inject = hostRules.resolveInjectText(state.dsh_home);
    if (!inject.text) {
      console.log("[ERROR] 提示词和规则集都是空的，必须先添加提示词");
      process.exit(1);
    }
    const { hosts, report, skippedHosts } = await hostCore.applyPatchesAllHosts(hostCore.ALL_PATCHES, {
      preserveClientBundles: false,
      forApply: true,
      dryRun,
      ...(onlyHosts ? { onlyHosts } : {}),
      onProgress: (event) => {
        if (!event || !event.current) return;
        console.log(`  … #${event.patch_id ?? "?"} ${event.current} (${event.done}/${event.total})`);
      },
    });
    for (const h of hosts) console.log(`  宿主 / host → ${h.aiBase}`);
    reportSkippedHosts(skippedHosts);
    for (const r of report) {
      const m = r.status === "applied" ? (dryRun ? "○ 将写入" : "✓ 已清洗") : r.status === "already" ? "- 已是最新" : r.status === "missing_file" ? "⚠ 文件缺失" : `✗ ${r.status}`;
      console.log(`  ${m} patch #${String(r.patch_id).padEnd(2)} ${r.name}`);
      if (dryRun && Array.isArray(r.files)) for (const f of r.files) console.log(`      ${f.file}  ${f.before.slice(0, 12)} → ${f.after.slice(0, 12)}`);
    }
    const summary = hostCore.summarizeApplyReport(report);
    if (dryRun) {
      console.log("  [dry-run] 未写入任何文件；去掉 --dry-run 才会应用。");
      return;
    }
    failed = summary.failed.length > 0;
    const flashHost = hosts[0]?.aiBase || state.ai_base;
    const flash = hostCore.silenceCmdFlash(flashHost);
    console.log(`  cmd-flash=${flash.entry} phase-1=${flash.phase1} ok=${flash.ok}`);
    if (flash.ok === false) failed = true;
    if (hosts.length > 1) {
      console.log(`  多宿主 / multi-host: ${hosts.length} 份 @deepseek-ai 已清洗`);
    }
    console.log(inject.source === "rule"
      ? "  - 使用当前规则集，不改写提示词文件"
      : "  - 使用已有提示词文件");
    if (state.shim_dir) {
      const r = await hostCore.patchShim(state.shim_dir);
      for (const [fname, st] of Object.entries(r)) {
        if (typeof st === "string" && /^(error:|write_error|failed)/.test(st)) failed = true;
        if (st === "patched") console.log(`  ✓ shim ${fname} 注入 / injected`);
        else if (st === "already_patched") console.log(`  - shim ${fname} 已注入 / already injected`);
        else if (st === "missing") console.log(`  - shim ${fname} 不存在 / missing`);
        else console.log(`  ⚠ shim ${fname}: ${st}`);
      }
    } else {
      console.log("  ⚠ 未定位 shim 目录，跳过注入");
    }
    console.log("");
    if (failed) {
      console.error("应用未完成 / Apply incomplete. 请处理上述错误；重启不能修复写入失败。");
      process.exitCode = 1;
    } else console.log("全部完成 / All done。重启 dsh 生效 / Restart dsh to take effect.");
  } else if (mode === "--revert") {
    let failed = false;
    if (state.ai_base || hostCore.enumeratePatchAiBases().length) {
      const { reverted, errors, skippedHosts } = await hostCore.revertAllHosts(onlyHosts ? { onlyHosts } : {});
      if (errors.length) failed = true;
      for (const p of reverted) console.log(`  ✓ 已还原 / Reverted ${p}`);
      for (const [p, e] of errors) console.log(`  ⚠ 还原失败 ${p}: ${e}`);
      reportSkippedHosts(skippedHosts);
      if (reverted.length === 0) console.log("  - 没有补丁备份可还原 / no patch backup");
    }
    if (state.shim_dir) {
      const r = await hostCore.revertShim(state.shim_dir);
      for (const [fname, st] of Object.entries(r)) {
        if (typeof st === "string" && /^error:/.test(st)) failed = true;
        if (st === "reverted" || st === "stripped_inject") console.log(`  ✓ shim ${fname}: ${st}`);
        else console.log(`  - shim ${fname}: ${st}`);
      }
    }
    console.log("");
    if (failed) {
      console.error("回滚未完成 / Revert incomplete. 原文件与失败备份保留，请处理上述错误。");
      process.exitCode = 1;
    } else console.log("回滚完成 / Revert done。重启 dsh 后恢复 / restart to restore.");
    console.log("注: prompt-inject.md 保留（用户文件）/ prompt-inject.md kept (user file)");
  } else if (mode === "--uninstall") {
    const { uninstallPurge, finishUninstallCleanup } = await import("../lib/uninstall.js");
    const result = await finishUninstallCleanup(await uninstallPurge());
    if (result.applied) console.log("  已检测到补丁，已还原回原版。");
    else console.log("  未检测到已应用补丁，仍会清除插件文件。");
    if (result.override?.removed) console.log(`  已删除 ${result.override.path}`);
    if (result.stripped?.length) console.log(`  已从 profile 移除: ${result.stripped.join(", ")}`);
    for (const e of result.errors || []) console.log(`  ⚠ ${e}`);
    if (!result.ok) {
      console.log("  卸载未完成：请检查上面的还原、注销或文件清理错误。");
      process.exit(1);
    }
    console.log("");
    console.log("卸载完成。请重启 dsh。");
  } else if (mode === "--edit") {
    const r = hostCore.editOverride(state.dsh_home);
    if (!r.ok && r.needCreate) {
      await hostCore.installOverride(state.dsh_home, true);
      console.log(`  ✓ 已创建默认注入文件：${state.override_path}`);
      hostCore.editOverride(state.dsh_home);
    } else {
      console.log(`  → 已打开 ${r.editor} 编辑注入文件：${r.path}`);
    }
    console.log("  编辑完成后重启 dsh 生效。");
  } else {
    console.log("默认不清洗，使用 --apply 应用清洗。");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main().catch((e) => {
  console.error("[dsh-purge] error:", e);
  process.exit(1);
});
