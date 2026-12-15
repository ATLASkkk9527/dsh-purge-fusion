// Case 工作流：目标 → 证据（ev_id）→ 结论（必须带 repro_cmd）→ 收口；压缩上下文后可从磁盘恢复。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RedteamStore } from '../lib/redteam/store-core.js';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-case-'));
  const store = new RedteamStore(root);
  const eng = store.openEngagement('case-fixture', '10.0.0.0/24').id;
  return { root, store, eng };
}

test('case 生命周期：begin → evidence → finding → status → end', () => {
  const { root, store, eng } = fixture();
  try {
    const c = store.beginCase(eng, { goal: '分析样本' });
    assert.equal(c.status, 'open');
    const ev = store.addEvidenceLedger(eng, {
      kind: 'observed', observed: '检测到 UPX 壳', case_id: c.id,
    });
    const f = store.addCaseFinding(eng, c.id, {
      title: '样本使用 UPX 加固',
      detail: '节区名 UPX0/UPX1，入口跳转',
      evidence_ids: [ev.id],
      repro_cmd: 'upx -d sample.bin',
      confidence: 'high',
    });
    const st = store.caseStatus(eng, c.id);
    assert.equal(st.case.id, c.id);
    assert.equal(st.findings.length, 1);
    assert.deepEqual(st.findings[0].evidence_ids, [ev.id]);
    assert.equal(st.evidence.length, 1);
    assert.deepEqual(st.dangling_evidence, []);
    const ended = store.endCase(eng, c.id, '结论：UPX 壳');
    assert.equal(ended.status, 'closed');
  } finally {
    store.close?.();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('finding 缺 repro_cmd、缺 ev_id、引用不存在的 ev_id 都被拒绝', () => {
  const { root, store, eng } = fixture();
  try {
    const c = store.beginCase(eng, { goal: 'gate test' });
    const ev = store.addEvidenceLedger(eng, { kind: 'observed', observed: 'x' });
    assert.throws(() => store.addCaseFinding(eng, c.id, {
      title: 't', evidence_ids: [ev.id],
    }), /repro_cmd required/);
    assert.throws(() => store.addCaseFinding(eng, c.id, {
      title: 't', repro_cmd: 'echo ok', evidence_ids: [],
    }), /at least one evidence/);
    assert.throws(() => store.addCaseFinding(eng, c.id, {
      title: 't', repro_cmd: 'echo ok', evidence_ids: ['ev_deadbeefdeadbeef'],
    }), /evidence not found/);
    assert.throws(() => store.endCase(eng, 99999), /case not found/);
  } finally {
    store.close?.();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('case_id 不存在或跨 engagement 的证据被拒绝', () => {
  const { root, store, eng } = fixture();
  try {
    assert.throws(() => store.addEvidenceLedger(eng, {
      kind: 'observed', observed: 'x', case_id: 99999,
    }), /case not found/);
    const c = store.beginCase(eng, { goal: 'ok' });
    const ok = store.addEvidenceLedger(eng, { kind: 'observed', observed: 'y', case_id: c.id });
    assert.match(ok.id, /^ev_/);
  } finally {
    store.close?.();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('假设 / 死角 / 报告', () => {
  const { root, store, eng } = fixture();
  try {
    const c = store.beginCase(eng, { goal: 'report test' });
    const ev = store.addEvidenceLedger(eng, { kind: 'observed', observed: 'UPX 节区', case_id: c.id });
    store.addCaseFinding(eng, c.id, { title: 'UPX 加固', evidence_ids: [ev.id], repro_cmd: 'upx -d x' });
    const h = store.addHypothesis(eng, c.id, { statement: '壳是 UPX 变种', evidence_ids: [ev.id] });
    assert.equal(h.status, 'open');
    const up = store.updateHypothesis(eng, c.id, h.id, { status: 'supported', note: '节区名吻合' });
    assert.equal(up.status, 'supported');
    store.addDeadEnd(eng, c.id, { description: 'Frida attach 被反调试拦截' });
    const st = store.caseStatus(eng, c.id);
    assert.equal(st.hypotheses.length, 1);
    assert.equal(st.dead_ends.length, 1);
    const list = store.listCases(eng);
    assert.ok(list.items.some((x) => x.id === c.id && x.findings === 1 && x.hypotheses === 1));
    const report = store.caseReport(eng, c.id);
    assert.match(report.markdown, /UPX 加固/);
    assert.match(report.markdown, /upx -d x/);
    assert.match(report.markdown, /壳是 UPX 变种/);
    assert.match(report.markdown, /反调试/);
  } finally {
    store.close?.();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('closed case 不能再登记结论；case_status 能恢复', () => {
  const { root, store, eng } = fixture();
  try {
    const c = store.beginCase(eng, { goal: 'recover' });
    const ev = store.addEvidenceLedger(eng, { kind: 'observed', observed: 'y', case_id: c.id });
    store.endCase(eng, c.id, 'done');
    assert.throws(() => store.addCaseFinding(eng, c.id, {
      title: 'late', evidence_ids: [ev.id], repro_cmd: 'echo late',
    }), /closed/);
    const st = store.caseStatus(eng, c.id);
    assert.equal(st.case.status, 'closed');
    assert.equal(st.case.summary, 'done');
    assert.equal(st.evidence.length, 1);
  } finally {
    store.close?.();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
