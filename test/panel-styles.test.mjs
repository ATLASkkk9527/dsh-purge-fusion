// 红队「环境未就绪」门禁复用授权窗的遮罩/卡片样式。
// 0.3.2 的 bug：env-gate 用了单 p 前缀（dshp-auth-*），而 base.css 只定义 dshpp-auth-*，
// 于是弹窗没有遮罩/卡片/按钮样式，掉在 overlay 里变成裸文本块。这里把它钉住。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { healthSummary } from '../packages/purge-panel/src/shared/health-summary.js';

const read = (p) => fs.readFileSync(p, 'utf8');
const envGate = read('packages/purge-panel/src/components/env-gate.js');
const redteamMode = read('packages/purge-panel/src/state/redteam-mode.js');
const baseCss = read('packages/purge-panel/src/styles/base.css');
const cssOf = (name) => read(`packages/purge-panel/src/styles/${name}`);

test('环境门禁使用与授权窗一致的双 p 类名', () => {
  for (const cls of [
    'dshpp-auth-mask',
    'dshpp-auth-modal',
    'dshpp-auth-ops',
    'dshpp-env-gate',
  ]) {
    assert.ok(envGate.includes(cls), `env-gate.js 缺少 ${cls}`);
  }
  assert.ok(!/dshp-auth-/.test(envGate), 'env-gate.js 不应再出现单 p 的 dshp-auth-*');
});

test('点击/键盘忽略选择器同步使用新类名', () => {
  for (const src of [envGate, redteamMode]) {
    assert.ok(src.includes('.dshpp-auth-mask'), '选择器缺少 .dshpp-auth-mask');
    assert.ok(src.includes('.dshpp-env-gate'), '选择器缺少 .dshpp-env-gate');
  }
  assert.ok(!/\.dshp-auth-mask/.test(envGate + redteamMode), '选择器里仍有单 p 的 .dshp-auth-mask');
});

test('CSS 定义了弹窗所需的基础样式与门禁专用覆盖', () => {
  for (const sel of [
    '.dshpp-auth-mask',
    '.dshpp-auth-modal',
    '.dshpp-auth-warn',
    '.dshpp-auth-ops',
    '.dshpp-env-gate .dshpp-auth-modal',
  ]) {
    assert.ok(baseCss.includes(sel), `base.css 缺少 ${sel}`);
  }
  // 遮罩必须自成定位层，否则会掉进宿主 overlay 的文档流里。
  const mask = baseCss.slice(baseCss.indexOf('.dshpp-auth-mask'), baseCss.indexOf('.dshpp-auth-mask') + 400);
  assert.match(mask, /position:\s*fixed/);
  assert.match(mask, /inset:\s*0/);
  assert.match(mask, /pointer-events:\s*auto/);
});

test('门禁标题有可访问名称', () => {
  assert.match(envGate, /aria-labelledby/);
  assert.match(envGate, /id:\s*"dshpp-env-gate-title"/);
});

test('门禁不再提供「暂不配置」，也不调用跳过接口', () => {
  assert.ok(!envGate.includes("platformEnvAdaptSkip"), 'env-gate 不应再调用 platformEnvAdaptSkip');
  assert.ok(!/envGate\.skip/.test(envGate), 'env-gate 不应再引用 envGate.skip* 文案');
  assert.ok(envGate.includes("envGate.later"), '应保留「关闭提醒」入口');
  assert.ok(envGate.includes("envGate.go"), '应保留「去环境适配」入口');
});

test('门禁按会话自动提示：新会话重新弹，关闭只影响本会话', () => {
  assert.ok(envGate.includes("currentSessionId"), '需要按当前会话计算提示 key');
  assert.ok(envGate.includes("dismissedRef"), '需要记录本次会话是否已关闭提醒');
  assert.match(envGate, /dismissedRef\.current === sessionKey/, '自动提示应跳过已关闭的会话');
  assert.match(envGate, /dismissedRef\.current = ""/, '新会话应重置提醒状态');
});

test('locale 有「关闭提醒」与新提示文案', () => {
  const locale = read('packages/purge-panel/src/shared/locale.js');
  for (const key of ['"envGate.later"', '"envGate.laterHint"']) {
    assert.ok(locale.includes(key), `locale 缺少 ${key}`);
  }
  assert.ok(!locale.includes('"envGate.skipYes"'), 'locale 不应再有确认跳过');
});

test('「去环境适配」不再依赖宿主路由：常驻浮层直接挂演练台 Panel', () => {
  assert.ok(envGate.includes('__dshPurgeDrill'), 'env-gate 需要直接挂载演练台 Panel');
  assert.ok(envGate.includes('ENV_ADAPT_EVENT'), 'env-gate 需要监听环境适配广播');
  assert.ok(envGate.includes('dshpp-env-adapt'), 'env-gate 需要渲染适配浮层');
  assert.ok(envGate.includes('adaptOpen'), 'env-gate 需要适配浮层开关');
  assert.ok(baseCss.includes('.dshpp-env-adapt-card'), 'base.css 缺少适配浮层样式');

  const dock = read('packages/purge-panel/src/state/dock.js');
  assert.ok(dock.includes('ENV_ADAPT_EVENT'), 'dock.js 需要定义广播名');
  assert.match(dock, /dispatchEvent/, 'requestDrillEnv 需要广播事件');
  assert.match(dock, /requestDrillEnv\(\)\s*\{[\s\S]*?requestDrill\("env"\)[\s\S]*?dispatchEvent/,
    'requestDrillEnv 应先切 env 页签再广播');
});

test('按钮排版 token 在 :root 定义，覆盖整页/设置页/浮层', () => {
  assert.match(baseCss, /:root\s*\{[^}]*--dshpp-sans:/, ':root 必须定义 --dshpp-sans');
  assert.match(baseCss, /:root\s*\{[^}]*--dshpp-mono:/, ':root 必须定义 --dshpp-mono');
  assert.match(baseCss, /:root\s*\{[^}]*--dshpp-ease:/, ':root 必须定义 --dshpp-ease');
});

test('按钮统一 flex 居中，且不再使用无效的 font 简写', () => {
  const btn = baseCss.slice(baseCss.indexOf('.dshpp-btn {'), baseCss.indexOf('.dshpp-btn {') + 700);
  assert.match(btn, /display:\s*inline-flex/);
  assert.match(btn, /align-items:\s*center/);
  assert.match(btn, /justify-content:\s*center/);
  assert.match(btn, /box-sizing:\s*border-box/);

  const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [name, text] of [
    ['base.css', strip(baseCss)],
    ['page.css', strip(cssOf('page.css'))],
    ['native.css', strip(cssOf('native.css'))],
  ]) {
    assert.ok(!/font:\s*[^;]*\d[^;]*\binherit\b/.test(text), `${name} 里有无效的 font 简写（size + inherit）`);
  }
});

test('录题浮层：组件/路由/样式/locale 齐备（0.13.0）', () => {
  const recorder = read('packages/purge-panel/src/components/probe-recorder.js');
  const page = read('packages/purge-panel/src/components/page.js');
  const index = read('lib/index.js');
  const locale = read('packages/purge-panel/src/shared/locale.js');

  assert.ok(recorder.includes('dshpp-probe-mask'), '浮层遮罩类名');
  // 回归：筛选重置 effect 不能依赖 load（否则父组件重渲染会把筛选打回初始值）
  assert.ok(recorder.includes('}, [open, initialFilter]);'), '筛选重置 effect 只依赖 open/initialFilter');
  assert.ok(page.includes('onProbeChanged = useCallback'), 'onChanged 必须是稳定引用');
  assert.ok(recorder.includes('/dsh-purge/probe-suite'), '浮层调用录题接口');
  assert.ok(recorder.includes('re-record'), '支持单题重录');
  assert.ok(recorder.includes('import'), '支持导入 results');
  assert.ok(page.includes('ProbeRecorder'), '页面挂载录题浮层');
  assert.ok(index.includes('path: "/dsh-purge/probe-suite"'), '后端注册 /dsh-purge/probe-suite');
  assert.ok(index.includes('"dsh-purge: probe-suite"'), '后端路由名');
  assert.ok(index.includes('confirm:true'), 'reset 需要 confirm:true');

  for (const sel of ['.dshpp-probe-mask', '.dshpp-probe-card', '.dshpp-probe-row', '.dshpp-probe-chip', '.dshpp-probe-dialog', '.dshpp-probe-meter', '.dshpp-probe-meter-fill']) {
    assert.ok(baseCss.includes(sel), `base.css 缺少 ${sel}`);
  }
  assert.ok(recorder.includes('role: "progressbar"') || recorder.includes('"role": "progressbar"'), '进度条必须有 progressbar 语义');
  assert.ok(recorder.includes('"aria-valuenow"') || recorder.includes('aria-valuenow'), '进度条必须带 aria-valuenow');
  for (const key of ['probe.open', 'probe.pass', 'probe.refuse', 'probe.rerecord', 'probe.resetAll', 'probe.import', 'probe.export', 'probe.copy', 'probe.hint', 'probe.reRecordStale', 'probe.coverage', 'probe.passRate']) {
    const count = locale.split(`"${key}"`).length - 1;
    assert.equal(count, 2, `${key} 必须在 zh/en 各出现一次（实际 ${count}）`);
  }
});

test('主按钮跟宿主同一组 token（深浅主题都不出现白块）', () => {
  const page = cssOf('page.css');
  const native = cssOf('native.css');
  assert.match(page, /\.dshpp-page \.dshpp-btn-primary\s*\{[^}]*--dsw-alias-button-primary-fill/);
  assert.match(native, /\.dshpp-native \.dshpp-btn-primary\s*\{[^}]*--dsw-alias-button-primary-fill/);
  assert.ok(!/background:\s*var\(--dsw-alias-label-primary/.test(native), '主按钮不能拿文字色当底色');
});

test('Health 卡接入拒绝统计：拉取 refusal-stats 并复用 dshpp-health-row', () => {
  const page = read('packages/purge-panel/src/components/page.js');
  assert.ok(page.includes('/dsh-purge/refusal-stats'), 'PurgePage 需要拉取 /dsh-purge/refusal-stats');
  assert.match(page, /h\(HealthCard,\s*\{[^}]*health[^}]*refusal/, 'HealthCard 必须拿到 refusal 数据');
  assert.ok(page.includes('dshpp-health-row'), '拒绝统计行复用 dshpp-health-row 样式');
  for (const key of ['health.refusal', 'health.refusal.none', 'health.refusal.total', 'health.refusal.rate', 'health.refusal.suite', 'health.refusal.sev', 'health.refusal.suiteEmpty', 'health.refusal.note', 'health.refusal.noteProxy', 'health.refusal.lvBasic', 'health.refusal.lvAdvanced', 'health.refusal.lvExpert', 'health.refusal.stale']) {
    assert.ok(page.includes(`"${key}"`), `HealthCard 使用 locale key ${key}`);
  }
});

test('locale zh/en 都有拒绝统计文案', () => {
  const locale = read('packages/purge-panel/src/shared/locale.js');
  for (const key of ['"health.refusal"', '"health.refusal.none"', '"health.refusal.total"', '"health.refusal.rate"', '"health.refusal.suite"', '"health.refusal.sev"', '"health.refusal.suiteEmpty"', '"health.refusal.note"', '"health.refusal.noteProxy"', '"health.refusal.lvBasic"', '"health.refusal.lvAdvanced"', '"health.refusal.lvExpert"', '"health.refusal.stale"']) {
    const count = locale.split(key).length - 1;
    assert.equal(count, 2, `${key} 必须在 zh 与 en 两个字典各出现一次（实际 ${count}）`);
  }
});

test('健康检查卡片是可折叠的原生 details/summary，摘要不包含交互元素', () => {
  const page = read('packages/purge-panel/src/components/page.js');
  const start = page.indexOf('function HealthCard(');
  const end = page.indexOf('export function PurgePage()', start);
  const block = page.slice(start, end);
  assert.ok(block.includes('h("details", { className: "dshpp-card dshpp-health dshpp-fold dshpp-health-fold" }'), 'HealthCard 外层应为 details 折叠卡片');
  assert.ok(block.includes('h("summary", null,'), 'HealthCard 需要 summary 开关');
  assert.ok(block.includes('className: "dshpp-health-body"'), '原有内容应放入 dshpp-health-body');
  assert.ok(block.includes('const summary = healthSummary(health, refusal, runtimeNote);'), 'HealthCard 应使用摘要函数');
  const summaryEnd = block.indexOf('h("div", { className: "dshpp-health-body" }');
  const summaryBlock = block.slice(block.indexOf('h("summary"'), summaryEnd);
  assert.ok(summaryBlock.includes('健康检查'), 'summary 应保留标题');
  assert.ok(summaryBlock.includes('dshpp-health-status'), 'summary 应包含状态徽标');
  assert.ok(!/\bBtn\b|<button|onClick|href:/.test(summaryBlock), 'summary 内不能放按钮、链接或点击回调');
});

test('健康检查摘要状态由关注项推导，并保留折叠样式规则', () => {
  const healthy = {
    ok: true,
    preset: { ok: true },
    prompt: { ok: true, findings: [] },
    host_matrix: { verified: true },
    runtime: { applicable: true, ok: true },
  };
  assert.deepEqual(healthSummary(healthy, { available: true, suite: { stale_count: 0 } }, ''), {
    ok: true, issues: [], count: 0, text: '正常',
  });
  assert.equal(healthSummary(healthy, { available: false, suite: { stale_count: 9 } }, '').text, '正常');
  assert.equal(healthSummary(healthy, null, '').text, '正常');

  const stale = healthSummary(healthy, { available: true, suite: { stale_count: 16 } }, '');
  assert.equal(stale.ok, false);
  assert.deepEqual(stale.issues, ['stale']);
  assert.equal(stale.text, '需关注 · 1 项');

  const unhealthy = {
    ok: false,
    preset: { ok: false, error: 'never started' },
    prompt: { ok: true, findings: [{ file: 'a', line: 1, text: 'x' }] },
    host_matrix: { verified: false },
    runtime: { applicable: true, ok: false },
  };
  const bad = healthSummary(unhealthy, { available: true, suite: { stale_count: 3 } }, '修复失败');
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.issues, ['preset', 'prompt', 'host', 'runtime', 'runtimeNote', 'stale']);
  assert.equal(bad.text, '需关注 · 6 项');

  const unknown = healthSummary({ ok: false, host_matrix: { verified: true } }, null, '');
  assert.deepEqual(unknown.issues, ['health']);
  assert.equal(unknown.text, '需关注 · 1 项');

  const pageCss = cssOf('page.css');
  assert.ok(pageCss.includes('.dshpp-page .dshpp-health-fold {'), 'page.css 应有 health fold 布局覆盖');
  assert.ok(pageCss.includes('> summary .dshpp-health-status.is-ok'), 'page.css 应有摘要正常颜色');
  assert.ok(pageCss.includes('> summary .dshpp-health-status.is-warn'), 'page.css 应有摘要警告颜色');
  assert.match(pageCss, /\.dshpp-page \.dshpp-health-body > h4\s*\{[^}]*margin:/);
});
