// 破坏性 CLI 动作必须绑定「当前实例」：
// 定位不到宿主时拒绝执行，绝不能按 findAiBase() 的猜测写到 npm-cache\_npx 等旁支宿主。
// 同时验证 onlyHosts 过滤：只写清单内的宿主，其余进 skippedHosts。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const cli = pathToFileURL(path.resolve('bin/dsh-purge.js')).href;
const core = pathToFileURL(path.resolve('lib/core.js')).href;
const fusion = path.resolve('bin/fusion.js');

/** 起一个子进程跑 legacy CLI，core 全部注入 mock；state.ai_base 用 fixture 路径。 */
function run(mode, { aiBase = '/fixture', env = {}, extra = '' } = {}) {
  const code = `import {main} from ${JSON.stringify(cli)};import {summarizeApplyReport} from ${JSON.stringify(core)};
 const seen={};
 const state={ai_base:${JSON.stringify(aiBase)},files:{},patch_status:{},shim_dir:'/fixture/bin',dsh_home:'/fixture/home'};
 await main([${JSON.stringify(mode)}],{rules:{resolveInjectText:()=>({text:'ordinary test'})},core:{
 gatherState:async()=>state,
 applyPatchesAllHosts:async(p,o)=>{seen.apply=o;console.log('APPLY_CALLED');return {hosts:[{aiBase:${JSON.stringify(aiBase)}}],report:[],skippedHosts:['/elsewhere/@deepseek-ai']};},
 summarizeApplyReport:()=>({failed:[]}),
 silenceCmdFlash:()=>({ok:true}),
 patchShim:async()=>({dsh:'missing'}),
 revertAllHosts:async(o)=>{seen.revert=o;console.log('REVERT_CALLED');return {reverted:[],errors:[],skippedHosts:[],};},
 revertShim:async()=>({dsh:'missing'}),
 enumeratePatchAiBases:()=>[${JSON.stringify(aiBase)}]}});
 ${extra}
 console.log('SEEN='+JSON.stringify(seen));`;
  const baseEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  delete baseEnv.DSH_BASE;
  delete baseEnv.PURGE_DSH_CLI;
  delete baseEnv.PURGE_ALLOW_LEGACY_HOST_MISMATCH;
  delete baseEnv.PURGE_MULTI_HOST;
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    encoding: 'utf8',
    env: { ...baseEnv, ...env },
  });
}

function tmpAiBase() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-host-guard-'));
  fs.mkdirSync(path.join(root, 'dsh-agent-instructions', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(root, 'dsh-agent-instructions', 'lib', 'index.js'), '// fixture\n');
  return root;
}

test('未定位当前实例时 --apply 直接拒绝，且不写任何宿主', () => {
  const r = run('--apply');
  assert.equal(r.status, 2, r.stderr || r.stdout);
  assert.doesNotMatch(r.stdout, /APPLY_CALLED/);
  assert.match(r.stderr, /未定位当前实例/);
  assert.match(r.stderr, /DSH_BASE/);
});

test('未定位当前实例时 --revert 也拒绝', () => {
  const r = run('--revert');
  assert.equal(r.status, 2, r.stderr || r.stdout);
  assert.doesNotMatch(r.stdout, /REVERT_CALLED/);
});

test('currentHost 与 findAiBase 不一致时拒绝', () => {
  const other = tmpAiBase();
  try {
    const r = run('--apply', { env: { DSH_BASE: other } });
    assert.equal(r.status, 2, r.stderr || r.stdout);
    assert.doesNotMatch(r.stdout, /APPLY_CALLED/);
    assert.match(r.stderr, /不一致/);
  } finally {
    fs.rmSync(other, { recursive: true, force: true });
  }
});

test('显式 DSH_BASE 与实例一致时只写这一份宿主', () => {
  const host = tmpAiBase();
  try {
    const r = run('--apply', { aiBase: host, env: { DSH_BASE: host } });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.match(r.stdout, /APPLY_CALLED/);
    const seen = JSON.parse((r.stdout.match(/SEEN=(.*)$/m) || [])[1] || '{}');
    assert.deepEqual(seen.apply?.onlyHosts, [host]);
  } finally {
    fs.rmSync(host, { recursive: true, force: true });
  }
});

test('PURGE_ALLOW_LEGACY_HOST_MISMATCH=1 放行，并把猜测目录收窄为唯一宿主', () => {
  const r = run('--apply', { env: { PURGE_ALLOW_LEGACY_HOST_MISMATCH: '1' } });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const seen = JSON.parse((r.stdout.match(/SEEN=(.*)$/m) || [])[1] || '{}');
  assert.deepEqual(seen.apply?.onlyHosts, ['/fixture']);
});

test('PURGE_MULTI_HOST=1 保留旧的全量语义', () => {
  const r = run('--apply', { env: { PURGE_ALLOW_LEGACY_HOST_MISMATCH: '1', PURGE_MULTI_HOST: '1' } });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const seen = JSON.parse((r.stdout.match(/SEEN=(.*)$/m) || [])[1] || '{}');
  assert.equal(seen.apply?.onlyHosts, undefined);
});

test('purge-fusion 转发前拦住未定位实例的 apply', () => {
  const env = { ...process.env };
  delete env.DSH_BASE;
  delete env.PURGE_DSH_CLI;
  const r = spawnSync(process.execPath, [fusion, 'apply'], { encoding: 'utf8', env });
  assert.equal(r.status, 2, r.stderr || r.stdout);
  assert.match(r.stderr, /未定位当前实例/);
  assert.doesNotMatch(r.stdout, /dsh-purge 状态/);
});

test('filterHostSelection 只保留清单内宿主，其余进 skipped', async () => {
  const a = tmpAiBase();
  const b = tmpAiBase();
  try {
    const { filterHostSelection } = await import(core);
    const all = [a, b, path.join(b, 'not-a-host')];
    const picked = filterHostSelection(all, [a.toUpperCase()]);
    assert.deepEqual(picked.chosen, [a]);
    assert.deepEqual(picked.skipped, [b, path.join(b, 'not-a-host')]);
    assert.equal(picked.limited, true);

    const open = filterHostSelection(all, null);
    assert.deepEqual(open.chosen, all);
    assert.deepEqual(open.skipped, []);
    assert.equal(open.limited, false);

    // 清单里不是 @deepseek-ai 根的目录不会被写
    const bogus = filterHostSelection(all, [path.join(b, 'not-a-host')]);
    assert.deepEqual(bogus.chosen, []);
  } finally {
    fs.rmSync(a, { recursive: true, force: true });
    fs.rmSync(b, { recursive: true, force: true });
  }
});
