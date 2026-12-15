// 按需参考库：索引可查、正文只读、路径与大小受限；不复制第三方 AGPL 文档。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { referenceIndex, readReference, referenceRoot } from '../lib/redteam/reference.js';

test('索引按标签/关键词过滤', () => {
  const all = referenceIndex({});
  assert.ok(all.total >= 8, '至少 8 篇参考');
  const web = referenceIndex({ tag: 'web' });
  assert.ok(web.items.some((x) => x.id === 'web-pentest'));
  const q = referenceIndex({ query: 'yara' });
  assert.ok(q.items.some((x) => x.id === 'malware-ioc'));
  const none = referenceIndex({ tag: 'no-such-tag' });
  assert.equal(none.total, 0);
});

test('读取正文并返回标题/字节数', () => {
  const doc = readReference('web-pentest');
  assert.equal(doc.id, 'web-pentest');
  assert.ok(doc.text.includes('Web 渗透检查清单'));
  assert.ok(doc.bytes > 100);
  assert.ok(referenceRoot().endsWith('references'));
});

test('非法 id 与路径穿越被拒绝', () => {
  assert.throws(() => readReference('../package.json'), /invalid reference id/);
  assert.throws(() => readReference('/etc/passwd'), /invalid reference id/);
  assert.throws(() => readReference('no-such-doc'), /reference not found/);
});
