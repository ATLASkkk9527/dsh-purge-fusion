// 证据账本：claimed/observed 分档 + SHA256 ev_id；同一内容幂等，artifact 可校验。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RedteamStore } from '../lib/redteam/store-core.js';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-ledger-'));
  const store = new RedteamStore(root);
  const eng = store.openEngagement('ledger-fixture', '10.0.0.0/24').id;
  return { root, store, eng };
}

test('记录证据生成稳定 ev_id，重复写入幂等', () => {
  const { root, store, eng } = fixture();
  try {
    const first = store.addEvidenceLedger(eng, {
      kind: 'observed',
      claim: '后台存在任意文件上传',
      observed: '上传 jsp 后返回 200，访问执行 whoami',
      source: 'curl',
    });
    assert.match(first.id, /^ev_[0-9a-f]{16}$/);
    assert.equal(first.duplicate, false);
    const again = store.addEvidenceLedger(eng, {
      kind: 'observed',
      claim: '后台存在任意文件上传',
      observed: '上传 jsp 后返回 200，访问执行 whoami',
      source: 'curl',
    });
    assert.equal(again.id, first.id, '同内容必须同 id');
    assert.equal(again.duplicate, true);
    const list = store.listEvidenceLedger(eng, {});
    assert.equal(list.items.length, 1);
  } finally {
    store.close?.();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('artifact 哈希可验证：match / mismatch / missing', () => {
  const { root, store, eng } = fixture();
  const artifact = path.join(root, 'proof.txt');
  try {
    fs.writeFileSync(artifact, 'uid=0(root)\n');
    const rec = store.addEvidenceLedger(eng, {
      kind: 'observed',
      observed: '命令执行回显',
      artifact,
    });
    assert.equal(store.verifyEvidenceLedger(eng, rec.id).status, 'match');

    fs.writeFileSync(artifact, 'uid=1000(user)\n');
    assert.equal(store.verifyEvidenceLedger(eng, rec.id).status, 'mismatch');

    fs.rmSync(artifact);
    assert.equal(store.verifyEvidenceLedger(eng, rec.id).status, 'missing');
  } finally {
    store.close?.();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('查询按 kind / asset_id 过滤；空证据被拒绝', () => {
  const { root, store, eng } = fixture();
  try {
    store.addEvidenceLedger(eng, { kind: 'claim', claim: '疑似 RCE', asset_id: 7 });
    store.addEvidenceLedger(eng, { kind: 'observed', observed: '回显 id', asset_id: 7 });
    assert.equal(store.listEvidenceLedger(eng, { kind: 'claim' }).items.length, 1);
    assert.equal(store.listEvidenceLedger(eng, { asset_id: 7 }).items.length, 2);
    assert.throws(() => store.addEvidenceLedger(eng, { kind: 'observed' }), /requires claim or observed/);
    assert.throws(() => store.addEvidenceLedger(eng, { kind: 'nope', claim: 'x' }), /kind must be/);
  } finally {
    store.close?.();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
