// 尾部锚点引擎：字面锚点消失时把内容追加到文件末尾；块用 begin/end 包住，幂等且可整段删除。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyTailAnchorsToFile, stripTailAnchor } from '../lib/core.js';

function tmpFile(name, content) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-tail-'));
  const file = path.join(root, name);
  fs.writeFileSync(file, content);
  return { root, file };
}

const patch = { id: 901, name: 'TAIL_FIXTURE' };
const anchor = { file: 'agent-instructions', text: 'const TAIL = 1;', marker: 'fixture' };

test('首次追加写入 begin/end 块，二次调用幂等', async () => {
  const { root, file } = tmpFile('host.js', 'const a = 1;\n');
  try {
    const first = await applyTailAnchorsToFile(file, patch, anchor, 0);
    assert.equal(first.changed, true);
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /\/\/ \[dsh-purge-tail:901:fixture\] begin/);
    assert.match(text, /const TAIL = 1;/);
    assert.match(text, /\/\/ \[dsh-purge-tail:901:fixture\] end/);
    assert.ok(text.startsWith('const a = 1;\n'), '原有内容必须保留在前面');

    const second = await applyTailAnchorsToFile(file, patch, anchor, 0);
    assert.equal(second.changed, false);
    assert.equal(second.already, true);
    assert.equal(fs.readFileSync(file, 'utf8'), text, '二次调用不得改字节');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('strip 只删自己的块，块外内容原样保留', async () => {
  const { root, file } = tmpFile('host.js', 'const a = 1;\n');
  try {
    await applyTailAnchorsToFile(file, patch, anchor, 0);
    fs.appendFileSync(file, 'const z = 9;\n');
    const stripped = stripTailAnchor(fs.readFileSync(file, 'utf8'), patch, anchor, file, 0);
    assert.equal(stripped.removed, true);
    assert.match(stripped.text, /const a = 1;/);
    assert.match(stripped.text, /const z = 9;/);
    assert.ok(!stripped.text.includes('dsh-purge-tail'), '块必须整段移除');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('YAML 用 # 注释，JS 用 //，且文件末尾缺换行也能正确追加', async () => {
  const { root, file } = tmpFile('preset.yml', 'name: fixture');
  try {
    await applyTailAnchorsToFile(file, patch, { ...anchor, text: 'extra: 1' }, 0);
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /^name: fixture\n/);
    assert.match(text, /# \[dsh-purge-tail:901:fixture\] begin/);
    assert.match(text, /extra: 1/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('文件不存在返回 read_error，不抛异常', async () => {
  const r = await applyTailAnchorsToFile(path.join(os.tmpdir(), 'no-such-purge-tail.js'), patch, anchor, 0);
  assert.equal(r.changed, false);
  assert.match(r.error, /read_error/);
});
