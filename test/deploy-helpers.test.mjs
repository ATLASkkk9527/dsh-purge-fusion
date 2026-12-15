// 0.10 部署辅助：端口预检、profile 插入、默认 preset。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { probePort, portOwner, looksLikeDsh, preflightPort } from '../lib/port-preflight.js';
import { inspectProfile, ensureProfileEntries } from '../lib/profile-insert.js';
import { readDefaultPreset, setDefaultPreset } from '../lib/default-preset.js';

test('端口探测：占用/释放/占用者', async () => {
  const srv = net.createServer((s) => s.end());
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  assert.equal(await probePort({ port }), false);
  const owner = portOwner(port);
  assert.equal(owner.port, port);
  assert.equal(looksLikeDsh(owner), false);
  const dry = await preflightPort({ port, dryRun: true });
  assert.equal(dry.free, false);
  assert.equal(dry.owner.pid, process.pid);
  await new Promise((r) => srv.close(r));
  assert.equal(await probePort({ port }), true);
});

test('profile 插入：dry-run / bundles / 幂等', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-profile-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'p', dsh: { profile: { bundles: [] } } }, null, 2));
  fs.writeFileSync(path.join(dir, 'cordis.patch.yml'), '# empty\n');
  const before = inspectProfile(dir);
  assert.equal(before.bundled, false);
  assert.equal(before.bundle_patch, false);
  assert.equal(before.patch_row, false);
  assert.equal(before.patch_has_plugin, false);
  const dry = ensureProfileEntries(dir, { write: false });
  assert.equal(dry.dryRun, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).dsh.profile.bundles.length, 0);
  const wrote = ensureProfileEntries(dir, { write: true });
  assert.equal(wrote.bundled, true);
  assert.equal(wrote.patch_row, true);
  assert.equal(wrote.patch_has_plugin, true);
  const again = ensureProfileEntries(dir, { write: true });
  assert.equal(again.bundled, true);
  assert.equal((fs.readFileSync(path.join(dir, 'cordis.patch.yml'), 'utf8').match(/id: dsh-purge-fusion/g) || []).length, 1);
});

test('默认 preset：替换已有 default / 无块时追加', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-preset-'));
  const file = path.join(dir, 'cordis.patch.yml');
  fs.writeFileSync(file, "- id: agent-preset-registry\n  config:\n    default: standard\n");
  assert.equal(readDefaultPreset(dir).default, 'standard');
  const dry = setDefaultPreset(dir, 'unrestricted');
  assert.equal(dry.dryRun, true);
  assert.match(fs.readFileSync(file, 'utf8'), /default: standard/);
  setDefaultPreset(dir, 'unrestricted', { write: true });
  assert.equal(readDefaultPreset(dir).default, 'unrestricted');
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-preset2-'));
  fs.writeFileSync(path.join(dir2, 'cordis.patch.yml'), '# empty\n');
  setDefaultPreset(dir2, 'redteam', { write: true });
  assert.equal(readDefaultPreset(dir2).default, 'redteam');
});
