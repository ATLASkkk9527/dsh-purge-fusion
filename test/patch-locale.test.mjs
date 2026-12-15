// 补丁列表必须显示名称：每个 ALL_PATCHES.id 在 zh/en 两个字典里都要有 "patch.<id>"。
// 之前 85-94 缺 key，面板只能回退成 "patch.85" 这种占位，用户看不出是什么。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ALL_PATCHES } from '../lib/core.js';

const source = fs.readFileSync(new URL('../packages/purge-panel/src/shared/locale.js', import.meta.url), 'utf8');
const zhStart = source.indexOf('export const zh = {');
const enStart = source.indexOf('export const en = {');
const zh = source.slice(zhStart, enStart);
const en = source.slice(enStart);

function keysIn(text) {
  return new Set([...text.matchAll(/"patch\.(\d+)"\s*:/g)].map((m) => Number(m[1])));
}

test('zh/en 都覆盖 88 个补丁名称，不出现 patch.<id> 占位', () => {
  const zhKeys = keysIn(zh);
  const enKeys = keysIn(en);
  const ids = ALL_PATCHES.map((p) => Number(p.id));
  const missingZh = ids.filter((id) => !zhKeys.has(id));
  const missingEn = ids.filter((id) => !enKeys.has(id));
  assert.deepEqual(missingZh, [], `zh 缺 patch.*: ${missingZh.join(',')}`);
  assert.deepEqual(missingEn, [], `en 缺 patch.*: ${missingEn.join(',')}`);
});

test('85-94 都有非占位中文名', () => {
  for (const id of [85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95]) {
    const m = zh.match(new RegExp(`"patch\\.${id}"\\s*:\\s*"([^"]+)"`));
    assert.ok(m, `缺 patch.${id}`);
    assert.ok(m[1].trim().length >= 4, `patch.${id} 名称太短`);
    assert.notEqual(m[1], `patch.${id}`);
  }
});
