import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RedteamStore, dispatch } from '../lib/redteam/store-core.js';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-redteam-cleanup-'));
  const store = new RedteamStore(root);
  t.after(() => {
    try {
      store.close();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  return { root, store };
}

test('deleteEngagement removes one target, closes its handle, and moves the active pointer', (t) => {
  const { root, store } = fixture(t);
  const a = store.openEngagement('Alpha Target', []).id;
  const b = store.openEngagement('Beta Target', []).id;
  const c = store.openEngagement('Gamma Target', []).id;
  store.setActiveEngagement(a);
  store.db(a);
  const knowledge = path.join(root, 'knowledge.db');
  fs.writeFileSync(knowledge, 'keep-this-knowledge');
  fs.writeFileSync(path.join(store.dirOf(a), 'reports', 'report.md'), 'report fixture');

  const result = dispatch(store, { op: 'deleteEngagement', id: a });
  assert.equal(result.ok, true);
  assert.equal(result.id, a);
  assert.equal(result.deleted, true);
  assert.equal(result.was_current, true);
  assert.equal(result.remaining, 2);
  assert.equal(result.engagements.length, 2);
  assert.equal(result.engagements.some((x) => x.id === a), false);
  assert.equal(fs.existsSync(store.dirOf(a)), false);
  assert.equal(store.handles.has(a), false);
  assert.equal(store.listEngagements({ includeStats: false }).some((x) => x.id === a), false);
  assert.ok([b, c].includes(result.current));
  let pointed = '';
  try { pointed = fs.readFileSync(store.currentPath(), 'utf8').trim(); } catch { /* pointer may be removed */ }
  assert.notEqual(pointed, a);
  assert.equal(fs.readFileSync(knowledge, 'utf8'), 'keep-this-knowledge');
});

test('deleteEngagement rejects missing, file, and path-traversal ids without touching outside files', (t) => {
  const { root, store } = fixture(t);
  const outside = path.join(root, 'outside');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'keep.txt'), 'outside');
  fs.writeFileSync(path.join(store.engagementsDir, 'not-a-directory'), 'file');
  for (const id of ['', '   ', 'missing-id', '..', '../outside', 'not-a-directory', outside]) {
    const result = dispatch(store, { op: 'deleteEngagement', id });
    assert.equal(result.ok, false, 'must reject ' + String(id));
    assert.equal(typeof result.error, 'string');
  }
  assert.equal(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), 'outside');
  assert.equal(fs.existsSync(path.join(store.engagementsDir, 'not-a-directory')), true);
});

test('deleteEngagements cleans selected targets, reports partial failures, and clears active fallback', (t) => {
  const { store } = fixture(t);
  const a = store.openEngagement('One Target', []).id;
  const b = store.openEngagement('Two Target', []).id;
  const c = store.openEngagement('Three Target', []).id;
  const partial = dispatch(store, { op: 'deleteEngagements', ids: [a, b, 'missing-id'] });
  assert.equal(partial.ok, false);
  assert.equal(partial.partial, true);
  assert.deepEqual(partial.deleted, [a, b]);
  assert.equal(partial.failed.length, 1);
  assert.equal(partial.failed[0].id, 'missing-id');
  assert.equal(partial.engagements.length, 1);
  assert.equal(partial.engagements[0].id, c);
  assert.equal(partial.current, c);

  const all = dispatch(store, { op: 'deleteEngagements', ids: [c, c] });
  assert.equal(all.ok, true);
  assert.deepEqual(all.deleted, [c]);
  assert.equal(all.engagements.length, 0);
  assert.equal(all.current, null);
  assert.equal(store.activeEngagementId(), undefined);
  const boot = dispatch(store, { op: 'bootstrap' });
  assert.equal(boot.ok, true);
  assert.equal(boot.engagements.length, 0);
  assert.equal(boot.current, null);

  const empty = dispatch(store, { op: 'deleteEngagements', ids: [] });
  assert.equal(empty.ok, false);
  assert.equal(empty.deleted.length, 0);
});

test('drill panel exposes multi-select history cleanup with a confirmation modal', () => {
  const drill = fs.readFileSync(new URL('../packages/purge-panel/src/vendor/drill.js', import.meta.url), 'utf8');
  assert.match(drill, /清理历史记录/);
  assert.match(drill, /op: "deleteEngagements"/);
  assert.match(drill, /rt-btn-danger/);
  assert.match(drill, /不可恢复/);
});
