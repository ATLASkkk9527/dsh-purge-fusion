// 工具拆分：参考工具只在 reference-tools.js 注册一次，tools.js 不得残留同名注册。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const tools = fs.readFileSync(new URL('../lib/redteam/tools.js', import.meta.url), 'utf8');
const refTools = fs.readFileSync(new URL('../lib/redteam/reference-tools.js', import.meta.url), 'utf8');

function names(text) {
  return [...text.matchAll(/name:\s*'(redteam_[a-z0-9_]+)'/g)].map((m) => m[1]);
}

test('参考工具只在 reference-tools.js 注册', () => {
  const inTools = names(tools);
  const inRef = names(refTools);
  for (const name of ['redteam_reference_index', 'redteam_reference_read', 'redteam_reference_search']) {
    assert.ok(inRef.includes(name), `${name} 未在 reference-tools.js 注册`);
    assert.ok(!inTools.includes(name), `${name} 仍在 tools.js，重复注册`);
  }
});

test('tools.js 内部工具名唯一', () => {
  const list = names(tools);
  assert.equal(new Set(list).size, list.length, 'tools.js 存在重复工具名');
});

test('两个预设都挂载 reference-tools', () => {
  for (const preset of ['redteam', 'unrestricted']) {
    const yml = fs.readFileSync(new URL(`../presets/${preset}/agent.cordis.yml`, import.meta.url), 'utf8');
    assert.match(yml, /dsh-purge-fusion\/redteam\/reference-tools/, `${preset} 未挂载 reference-tools`);
  }
});
