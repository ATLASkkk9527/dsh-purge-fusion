// Case 页签后端契约 + 面板静态接线（不启动浏览器）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RedteamStore, dispatch } from '../lib/redteam/store-core.js';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-case-api-'));
  const store = new RedteamStore(root);
  const eng = store.openEngagement('case-api', '10.0.0.0/24').id;
  return { root, store, eng };
}

test('caseList / caseStatus / addHypothesis / addDeadEnd 走 dispatch', async () => {
  const { root, store, eng } = fixture();
  try {
    const c = store.beginCase(eng, { goal: 'api contract' });
    const ev = store.addEvidenceLedger(eng, { kind: 'observed', observed: 'uid=0', case_id: c.id });
    store.addCaseFinding(eng, c.id, { title: 'rce', evidence_ids: [ev.id], repro_cmd: 'id' });
    const listed = await dispatch(store, { op: 'caseList', engagement: eng });
    assert.equal(listed.ok, true);
    assert.ok(listed.items.some((x) => x.id === c.id && x.findings === 1));
    const hyp = await dispatch(store, { op: 'addHypothesis', engagement: eng, case_id: c.id, hypothesis: { statement: 'service runs as root', evidence_ids: [ev.id] } });
    assert.equal(hyp.ok, true);
    const dead = await dispatch(store, { op: 'addDeadEnd', engagement: eng, case_id: c.id, dead_end: { description: 'ssh blocked' } });
    assert.equal(dead.ok, true);
    const status = await dispatch(store, { op: 'caseStatus', engagement: eng, case_id: c.id });
    assert.equal(status.hypotheses.length, 1);
    assert.equal(status.dead_ends.length, 1);
  } finally {
    store.close?.();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('面板接线：Case tab + API + locale', () => {
  const page = fs.readFileSync(new URL('../packages/purge-panel/src/components/page.js', import.meta.url), 'utf8');
  const panel = fs.readFileSync(new URL('../packages/purge-panel/src/components/case-panel.js', import.meta.url), 'utf8');
  const locale = fs.readFileSync(new URL('../packages/purge-panel/src/shared/locale.js', import.meta.url), 'utf8');
  assert.match(page, /\["case", "Case"/);
  assert.match(page, /CasePanel/);
  assert.match(panel, /caseList/);
  assert.match(panel, /caseStatus/);
  assert.match(panel, /endCase/);
  assert.match(panel, /bootstrap/);
  assert.match(panel, /engagement/);
  assert.match(locale, /"case\.hypotheses"/);
  assert.match(locale, /"case\.deadEnds"/);
  assert.match(locale, /"case\.noEngagement"/);
});
