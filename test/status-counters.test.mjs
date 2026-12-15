// /dsh-purge/status 的计数口径：patches_* 必须同一分母（本机适用），
// 不能像 0.3.1 那样把 display 行数（72）配原始 applied（73）——那会显示「应用 73 / 就绪 72 / 总数 81」。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statusPatchCounters } from '../lib/core.js';

// 2026-11-04 本机实测分布（87 条：applied 73 / disabled 4 / skipped 3 / drifted 1 / na 6）。
const live = {};
for (let i = 0; i < 73; i += 1) live[String(i + 1)] = 'applied';
for (let i = 0; i < 4; i += 1) live[String(80 + i)] = 'disabled';
for (let i = 0; i < 3; i += 1) live[String(84 + i)] = 'skipped';
live['90'] = 'drifted';
for (let i = 0; i < 6; i += 1) live[String(91 + i)] = 'na';

test('本机分布：分母排除 na，ready 只算就绪状态', () => {
  const c = statusPatchCounters(live);
  assert.equal(c.applied, 73);
  assert.equal(c.disabled, 4);
  assert.equal(c.skipped, 3);
  assert.equal(c.drifted, 1);
  assert.equal(c.na, 6);
  assert.equal(c.total, 81);
  assert.equal(c.ready, 80);
  assert.ok(c.ready >= c.applied, 'ready 不能小于 applied');
});

test('不变量：ready = applied + skipped + disabled + conflict', () => {
  for (const status of ['applied', 'already', 'pending', 'skipped', 'missing_file', 'off', 'not_needed', 'disabled', 'conflict', 'drifted', 'pattern_not_found', 'partial', 'na', 'unknown_status']) {
    const c = statusPatchCounters({ 1: status, 2: status });
    assert.equal(
      c.ready,
      c.applied + c.skipped + c.disabled + c.conflict,
      `status=${status} 的 ready 口径不一致`,
    );
    assert.equal(
      c.total,
      c.applied + c.pending + c.skipped + c.disabled + c.conflict + c.drifted + c.other,
      `status=${status} 的 total 口径不一致`,
    );
  }
});

test('空状态与异常输入安全', () => {
  assert.equal(statusPatchCounters({}).total, 0);
  assert.equal(statusPatchCounters(null).ready, 0);
  const c = statusPatchCounters({ 1: 'pattern_not_found', 2: 'unreadable', 3: 'what' });
  assert.equal(c.drifted, 2);
  assert.equal(c.other, 1);
  assert.equal(c.total, 3);
  assert.equal(c.ready, 0);
});
