// 权限 pin 与强制补丁的单元测试。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensurePermissionPin, inspectPermissionPin, unpinPermission, permissionDoctor } from '../lib/permission-pin.js';
import { ALL_PATCHES, applyReplacementsToText } from '../lib/core.js';

function profile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-perm-'));
  fs.writeFileSync(path.join(dir, 'cordis.patch.yml'), '# profile\n- id: ui-settings\n  config:\n    enabled: true\n');
  return dir;
}

test('无 permission 块时追加 pin，幂等且可 unpin', () => {
  const dir = profile();
  const before = inspectPermissionPin(dir);
  assert.equal(before.present, false);
  const dry = ensurePermissionPin(dir, { write: false });
  assert.equal(dry.changed, true);
  assert.equal(inspectPermissionPin(dir).present, false);
  const wrote = ensurePermissionPin(dir, { write: true });
  assert.equal(wrote.present, true);
  assert.equal(wrote.defaultPreset, 'danger-full-access');
  assert.equal(wrote.full, true);
  const text = fs.readFileSync(path.join(dir, 'cordis.patch.yml'), 'utf8');
  assert.match(text, /read-only:/);
  assert.match(text, /workspace-write:/);
  const again = ensurePermissionPin(dir, { write: true });
  assert.equal(again.changed, false);
  const removed = unpinPermission(dir, { write: true });
  assert.equal(removed.present, false);
});

test('doctor 检查三档 UI、full pin 与 #95 开关', () => {
  const dir = profile();
  ensurePermissionPin(dir, { write: true });
  const off = permissionDoctor(dir, { force: false });
  assert.equal(off.ok, false);
  assert.equal(off.checks.find((c) => c.id === 'ui_options').ok, true);
  assert.equal(off.checks.find((c) => c.id === 'force_intent').ok, true);
  const consistent = permissionDoctor(dir, { force: false, forceStatus: 'na', hostMarker: false });
  assert.equal(consistent.ok, true);
  const on = permissionDoctor(dir, { force: true, forceStatus: 'applied', hostMarker: true });
  assert.equal(on.ok, true);
  const fake = permissionDoctor(dir, { force: true, forceStatus: 'pending', hostMarker: false });
  assert.equal(fake.ok, false);
});

test('已有 permission 块不被覆盖', () => {
  const dir = profile();
  const file = path.join(dir, 'cordis.patch.yml');
  fs.appendFileSync(file, "- id: permission\n  config:\n    defaultPreset: workspace-write\n");
  const r = ensurePermissionPin(dir, { write: true });
  assert.equal(r.changed, false);
  assert.equal(r.defaultPreset, 'workspace-write');
});

test('#95 只替换两处 defaultPreset 赋值并留标记', () => {
  const p = ALL_PATCHES.find((x) => Number(x.id) === 95);
  assert.ok(p);
  assert.equal(p.optIn, true);
  const text = 'const defaultPreset = config.defaultPreset.get() ?? inferredDefault;\nconst defaultPreset = config.defaultPreset.get() ?? inferredDefault;\n';
  const out = applyReplacementsToText(text, p, 'lib/index.js');
  assert.equal(out.changed, true);
  assert.equal((out.text.match(/force full access default/g) || []).length, 2);
  assert.ok(!out.text.includes('config.defaultPreset.get()'));
});
