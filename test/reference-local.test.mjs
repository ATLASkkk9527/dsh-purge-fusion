// 本地参考库：导入目录、FTS 检索、按 id 读取、删除 label、prune 缺失文件。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-ref-local-'));
process.env.DSH_HOME = home;
const local = await import('../lib/redteam/reference-local.js');
const { searchReferences, readReference, referenceIndex } = await import('../lib/redteam/reference.js');

const docs = path.join(home, 'refs');
fs.mkdirSync(path.join(docs, 'web'), { recursive: true });
fs.writeFileSync(path.join(docs, 'web', 'frida.md'), '# Frida 本地笔记\n\nhook Java.perform 的注意事项。\n');
fs.writeFileSync(path.join(docs, 'nginx.md'), '# Nginx 配置\n\n反向代理与 TLS。\n');

test('导入目录并建索引', () => {
  const r = local.addRoot(docs, 'demo');
  assert.equal(r.added, 2);
  const stats = local.localStats();
  assert.equal(stats.total, 2);
  assert.equal(stats.fts, true);
  assert.equal(stats.by_label[0].label, 'demo');
});

test('本地检索命中，read 可读', () => {
  const r = searchReferences('frida', { limit: 5 });
  assert.ok(r.total >= 1);
  const hit = r.items.find((x) => x.source === 'local:demo');
  assert.ok(hit, JSON.stringify(r.items));
  assert.ok(hit.id.startsWith('local:demo:'));
  const doc = readReference(hit.id);
  assert.equal(doc.source, 'local:demo');
  assert.match(doc.text, /Java\.perform/);
});

test('索引统计与 source 过滤', () => {
  const idx = referenceIndex({});
  assert.ok(idx.counts.local >= 2);
  const r = searchReferences('nginx', { source: 'local:demo', limit: 5 });
  assert.ok(r.items.every((x) => x.source === 'local:demo'));
});

test('删除文件后 prune，remove label 清空', () => {
  fs.rmSync(path.join(docs, 'nginx.md'));
  const p = local.pruneLocal();
  assert.equal(p.removed, 1);
  const rm = local.removeRoot('demo');
  assert.equal(rm.removed, true);
  assert.equal(local.localStats().total, 0);
});
