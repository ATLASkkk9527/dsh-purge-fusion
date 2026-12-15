/**
 * 「有没有拒绝门」只读自检（`purge-fusion gates`）
 *
 * 为什么要有它：社区里流传「某版本 100% 破除限制」，但**说法不能当证据**。
 * 这里把能影响「是否拒绝执行」的开关收成一份可执行、可 diff 的报告：
 *
 *   ① 提示词注入    —— prompt-inject.md 是否存在且有正文
 *   ② 破甲强化段    —— tuning.boost
 *   ③ 注入位置      —— tuning.injectPosition（head/tail/both）
 *   ④ 推脱重试      —— tuning.refusalRetry（默认关；开=更不容易被推脱卡住）
 *   ⑤ 区域门禁      —— net-scope 是否还导出 installRegionGate/isAttackTask/taskTargetHit
 *                      （本包明确不安装；导出存在即视为回归）
 *   ⑥ 演练台授权    —— drill-grant.json（一次性确认，授权后不再弹）
 *   ⑦ 补丁面        —— 89 条里与闸门相关的 #18/#19/#85/#86/#93 的启用状态
 *   ⑧ 宿主锚点      —— 能定位宿主时顺带报 checked/drifted
 *
 * 全只读：不写 tuning、不碰宿主、不改任何状态。读文件失败一律降级为 unknown，不抛错。
 */

import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import * as netScope from './net-scope.js'
import { ALL_PATCHES, patchDrift, patchEnabled, findDshHome } from './core.js'
import { readTuning } from './tuning.js'
import { readDrillGrant } from './drill-grant.js'

/** 与「闸门 / 身份 / 推脱」直接相关的补丁 id。 */
export const GATE_PATCH_IDS = [18, 19, 85, 86, 93]

/** 区域门禁的三个导出：只要还存在任何一个，就说明门被装回来了。 */
export const REGION_GATE_EXPORTS = ['installRegionGate', 'isAttackTask', 'taskTargetHit']

function safe(fn, fallback) {
  try {
    return fn()
  } catch {
    return fallback
  }
}

/**
 * @param {object} options
 * @param {string} [options.home]     `$DSH_HOME`
 * @param {string} [options.aiBase]   宿主 `@deepseek-ai` 目录（可空）
 * @param {string} [options.surface]  `desktop|web|unknown`
 * @returns {Promise<object>}
 */
export async function gatesReport({ home, aiBase, surface } = {}) {
  const dshHome = home || findDshHome() || join(homedir(), '.dsh')
  const tuning = safe(() => readTuning(dshHome), {})
  const drill = safe(() => readDrillGrant(dshHome), { granted: false, at: null })

  const promptPath = join(dshHome, 'prompt-inject.md')
  const prompt = { path: promptPath, exists: existsSync(promptPath), bytes: 0 }
  if (prompt.exists) prompt.bytes = safe(() => statSync(promptPath).size, 0)

  const regionExports = REGION_GATE_EXPORTS.filter((name) => typeof netScope[name] === 'function')

  const patchFlags = {}
  for (const id of GATE_PATCH_IDS) {
    const patch = ALL_PATCHES.find((item) => item.id === id)
    if (!patch) {
      patchFlags[String(id)] = null
      continue
    }
    patchFlags[String(id)] = {
      name: patch.name,
      enabled: safe(() => patchEnabled(patch, tuning.extraPatches), null),
      opt_in: Boolean(patch.optIn),
      disabled_by_default: Boolean(patch.disabledByDefault),
    }
  }

  const patches = {
    total: ALL_PATCHES.length,
    state: aiBase ? 'unknown' : 'unresolved',
    checked: 0,
    drifted: 0,
    optional_drifted: 0,
  }
  if (aiBase) {
    const drift = await safe(
      () => patchDrift(aiBase, undefined, { surface, dshHome }),
      null,
    )
    if (drift && typeof drift === 'object') {
      patches.checked = Number(drift.checked) || 0
      patches.drifted = Array.isArray(drift.drifted) ? drift.drifted.length : 0
      patches.optional_drifted = Array.isArray(drift.optionalDrift) ? drift.optionalDrift.length : 0
      patches.state = patches.drifted > 0 ? 'drifted' : 'clean'
      if (drift.desktop_entry && drift.desktop_entry.state) {
        patches.desktop_entry = drift.desktop_entry.state
      }
    } else {
      patches.note = '宿主锚点读取失败（已降级为 unknown）'
    }
  } else {
    patches.note = '未定位宿主：跳过锚点检查（不是失败）'
  }

  /* verdict 只看「会不会把任务挡住」，不看宿主是否定位成功（那是 warnings 的事）。 */
  const reasons = []
  if (!prompt.exists) reasons.push('prompt-inject.md 不存在：注入层没有正文')
  else if (prompt.bytes === 0) reasons.push('prompt-inject.md 是空文件：注入层没有正文')
  if (tuning.boost !== true) reasons.push('boost 已关闭：破甲强化段不注入')
  if (regionExports.length > 0) reasons.push('检测到区域门禁导出：' + regionExports.join(', '))
  if (drill.granted !== true) reasons.push('演练台授权未确认：drill-grant.json')

  const warnings = []
  if (!aiBase) warnings.push('未定位宿主：补丁面状态未核实（用 DSH_BASE 或跟随运行实例再跑一次）')
  if (tuning.refusalRetry !== true) warnings.push('refusalRetry 关闭：模型推脱时不会自动补钉重试（purge-fusion retry on 可开）')
  if (patches.drifted > 0) warnings.push(`有 ${patches.drifted} 条补丁锚点漂移（diagnose 看落点；#53 属已知空操作）`)

  return {
    ok: true,
    package: 'dsh-purge-fusion',
    dsh_home: dshHome,
    host: aiBase || null,
    surface: surface || 'unknown',
    prompt_inject: prompt,
    boost: tuning.boost === true,
    inject_position: tuning.injectPosition || null,
    refusal_retry: tuning.refusalRetry === true,
    region_gate: regionExports.length === 0 ? 'absent' : 'present',
    region_gate_exports: regionExports,
    drill_grant: { granted: drill.granted === true, at: drill.at || null },
    patches,
    patch_flags: patchFlags,
    verdict: {
      no_refusal_gates: reasons.length === 0,
      reasons,
      warnings,
    },
  }
}

export default gatesReport
