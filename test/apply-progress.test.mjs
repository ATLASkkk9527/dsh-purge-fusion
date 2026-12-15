// 应用进度 store：进程内单例、可被面板/CLI 轮询；并发 apply 以最新一次为准。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  beginRun,
  updateRun,
  endRun,
  currentRun,
  resetRunForTest,
} from '../lib/apply-progress.js';

test('run 生命周期：开始 → 更新 → 结束', () => {
  resetRunForTest();
  assert.equal(currentRun(), null);
  const id = beginRun({ host: '/fixture', total: 87 });
  assert.match(id, /^apply-/);
  assert.equal(currentRun().status, 'running');
  updateRun({ done: 3, current: 'TOOL_ASK_FAILOPEN', patch_id: 62 });
  const mid = currentRun();
  assert.equal(mid.done, 3);
  assert.equal(mid.patch_id, 62);
  assert.equal(mid.total, 87);
  endRun({ status: 'done' });
  const done = currentRun();
  assert.equal(done.status, 'done');
  assert.equal(done.stage, 'done');
  assert.ok(done.finishedAt);
});

test('并发 apply：新 run 把旧的标 superseded', () => {
  resetRunForTest();
  beginRun({ total: 10 });
  const second = beginRun({ total: 10 });
  const run = currentRun();
  assert.equal(run.id, second);
  assert.equal(run.status, 'running');
});

test('失败收尾保留错误信息', () => {
  resetRunForTest();
  beginRun({ total: 1 });
  endRun({ status: 'failed', error: 'write_error:EACCES' });
  const run = currentRun();
  assert.equal(run.status, 'failed');
  assert.equal(run.stage, 'failed');
  assert.match(run.error, /EACCES/);
});

test('未知 stage 回落到 patch', () => {
  resetRunForTest();
  beginRun({ total: 1 });
  updateRun({ stage: 'weird' });
  assert.equal(currentRun().stage, 'patch');
});
