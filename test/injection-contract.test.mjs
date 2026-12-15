// 交付契约：默认追加到现有 dsh-purge 段；tuning.contentContract=false 可关闭。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { contentContractText } = await import('../lib/index.js');

test('默认包含交付契约与幂等标记', () => {
  const text = contentContractText();
  assert.ok(text.includes('## 交付契约'));
  assert.ok(text.includes('[dsh-purge:contract]'));
  assert.ok(text.includes('Plan / PTC / structured_output'));
});

test('tuning.contentContract=false 时关闭', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-contract-'));
  const old = process.env.DSH_HOME;
  try {
    fs.mkdirSync(path.join(home, 'dsh-purge'), { recursive: true });
    fs.writeFileSync(path.join(home, 'dsh-purge', 'tuning.json'), JSON.stringify({ contentContract: false }));
    process.env.DSH_HOME = home;
    assert.equal(contentContractText(), '');
  } finally {
    if (old === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = old;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
