// 红队环境门禁：跳过不再持久化、也不再让状态变就绪。
// 旧 config.json 里的 envAdaptSkip 只作为历史字段读取，不得放行发送。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { envAdaptStatus, markEnvAdaptSkip } from '../lib/redteam/platform-config.js';

function fixture(config) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-env-'));
  fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ version: 1, ...config }, null, 2));
  return root;
}

function withoutPath(fn) {
  const saved = { PATH: process.env.PATH, Path: process.env.Path };
  process.env.PATH = '';
  process.env.Path = '';
  try {
    return fn();
  } finally {
    if (saved.PATH === undefined) delete process.env.PATH;
    else process.env.PATH = saved.PATH;
    if (saved.Path === undefined) delete process.env.Path;
    else process.env.Path = saved.Path;
  }
}

const emptyConfig = {
  platform: 'auto',
  toolkitDir: '',
  binDirs: [],
  tools: {},
  env: {},
  notes: '',
  envAdaptConfigured: false,
};

test('legacy envAdaptSkip=true 不再让门禁就绪', () => {
  const root = fixture({ ...emptyConfig, envAdaptSkip: true });
  try {
    const status = withoutPath(() => envAdaptStatus(root));
    assert.equal(status.ready, false, JSON.stringify(status));
    assert.equal(status.reason, 'need-config');
    assert.equal(status.skipped, false);
    assert.equal(status.legacy_skip_ignored, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('markEnvAdaptSkip 不再写盘，也不会把状态改成 ready', () => {
  const root = fixture({ ...emptyConfig, envAdaptSkip: false });
  try {
    const file = path.join(root, 'config.json');
    const before = fs.readFileSync(file, 'utf8');
    const status = withoutPath(() => markEnvAdaptSkip(root, true));
    assert.equal(status.ready, false);
    assert.equal(status.skipped, false);
    assert.equal(fs.readFileSync(file, 'utf8'), before, 'markEnvAdaptSkip 不应修改 config.json');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('已保存 toolkitDir 仍然算就绪（配置路径不受影响）', () => {
  const root = fixture(emptyConfig);
  const toolkit = path.join(root, 'tools');
  fs.mkdirSync(toolkit, { recursive: true });
  try {
    const file = path.join(root, 'config.json');
    fs.writeFileSync(file, JSON.stringify({ version: 1, ...emptyConfig, toolkitDir: toolkit }, null, 2));
    const status = withoutPath(() => envAdaptStatus(root));
    assert.equal(status.ready, true);
    assert.equal(status.reason, 'configured');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
