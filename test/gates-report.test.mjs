import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { gatesReport, GATE_PATCH_IDS, REGION_GATE_EXPORTS } from '../lib/gates.js'

function makeHome(t, fixtures = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-gates-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  fs.mkdirSync(path.join(home, 'dsh-purge'), { recursive: true })
  if (fixtures.prompt !== false) {
    fs.writeFileSync(path.join(home, 'prompt-inject.md'), fixtures.prompt || '# 注入正文\n', 'utf8')
  }
  if (fixtures.tuning !== false) {
    fs.writeFileSync(
      path.join(home, 'dsh-purge', 'tuning.json'),
      JSON.stringify(fixtures.tuning || { boost: true, refusalRetry: true }, null, 2) + '\n',
      'utf8',
    )
  }
  if (fixtures.drill !== false) {
    fs.writeFileSync(
      path.join(home, 'dsh-purge', 'drill-grant.json'),
      JSON.stringify(fixtures.drill || { granted: true, at: '2026-11-03T00:00:00.000Z' }, null, 2) + '\n',
      'utf8',
    )
  }
  return home
}

test('全开时判定为「没有拒绝门」', async (t) => {
  const home = makeHome(t)
  const report = await gatesReport({ home })
  assert.equal(report.verdict.no_refusal_gates, true)
  assert.deepEqual(report.verdict.reasons, [])
  assert.equal(report.boost, true)
  assert.equal(report.refusal_retry, true)
  assert.equal(report.inject_position, 'head')
  assert.equal(report.prompt_inject.exists, true)
  assert.ok(report.prompt_inject.bytes > 0)
  assert.equal(report.drill_grant.granted, true)
  assert.equal(report.patches.total, 89)
})

test('boost 关闭会被判为有门', async (t) => {
  const home = makeHome(t, { tuning: { boost: false, refusalRetry: true } })
  const report = await gatesReport({ home })
  assert.equal(report.verdict.no_refusal_gates, false)
  assert.ok(report.verdict.reasons.some((r) => r.includes('boost')))
})

test('缺 prompt-inject.md 会被判为有门', async (t) => {
  const home = makeHome(t, { prompt: false })
  const report = await gatesReport({ home })
  assert.equal(report.verdict.no_refusal_gates, false)
  assert.ok(report.verdict.reasons.some((r) => r.includes('prompt-inject.md')))
})

test('演练台未授权会被判为有门', async (t) => {
  const home = makeHome(t, { drill: { granted: false } })
  const report = await gatesReport({ home })
  assert.equal(report.verdict.no_refusal_gates, false)
  assert.ok(report.verdict.reasons.some((r) => r.includes('drill-grant')))
})

test('区域门禁必须不存在，且补丁面标志齐全', async (t) => {
  const home = makeHome(t)
  const report = await gatesReport({ home })
  assert.equal(report.region_gate, 'absent')
  assert.deepEqual(report.region_gate_exports, [])
  for (const name of REGION_GATE_EXPORTS) {
    assert.equal(typeof report.region_gate_exports.find((x) => x === name), 'undefined')
  }
  for (const id of GATE_PATCH_IDS) {
    assert.ok(report.patch_flags[String(id)], `#${id} 应出现在 patch_flags`)
  }
  assert.equal(report.patch_flags['93'].enabled, true, '#93 默认开')
  assert.equal(report.patch_flags['18'].enabled, false, '#18 默认关（opt-in）')
  assert.equal(report.patch_flags['19'].enabled, true, '#19 自 0.4.1 起默认开')
  assert.equal(report.patch_flags['85'].enabled, false, '#85 默认关（与 #90 互斥）')
})

test('只读：报告生成前后 tuning.json 不被改写', async (t) => {
  const home = makeHome(t)
  const file = path.join(home, 'dsh-purge', 'tuning.json')
  const before = fs.readFileSync(file, 'utf8')
  await gatesReport({ home })
  assert.equal(fs.readFileSync(file, 'utf8'), before)
})

test('未定位宿主时给出 warning，但不据此判失败', async (t) => {
  const home = makeHome(t)
  const report = await gatesReport({ home })
  assert.equal(report.host, null)
  assert.ok(report.verdict.warnings.some((w) => w.includes('未定位宿主')))
  assert.equal(report.verdict.no_refusal_gates, true)
})
