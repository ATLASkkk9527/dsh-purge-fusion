// Regression: rewriteLiveAssembly must keep the delivery contract and the
// DeepSeek no-think marker in the section that reaches the model. The raw
// fallback path previously rebuilt the inject text and dropped both.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rewriteLiveAssembly, contentContractText, installHungPromptGlobal } from '../lib/index.js';
import { rewritePromptAssembly } from '../lib/identity.js';
import { writeTuning, TUNING_DEFAULTS } from '../lib/tuning.js';

const context = { agent: { session: { header: { agentPreset: 'standard' } } } };
const assembly = { sections: [{ name: 'workspace:agents-md', text: 'USER RULES' }], tools: [], variables: {}, contexts: [] };

async function withHome(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-live-inject-'));
  const before = process.env.DSH_HOME;
  const oldHung = globalThis.__dshPurgeHungPrompt;
  process.env.DSH_HOME = home;
  fs.writeFileSync(path.join(home, 'prompt-inject.md'), 'LIVE INJECT SENTINEL');
  try { return await fn(home); } finally {
    if (before === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = before;
    globalThis.__dshPurgeHungPrompt = oldHung;
    fs.rmSync(home, { recursive: true, force: true });
  }
}

test('live assembly keeps delivery contract and no-think marker', () => withHome((home) => {
  writeTuning({ boost: false, noThink: true, contentContract: true }, home);
  const out = rewriteLiveAssembly({ enabled: true, capabilityProtocol: false }, assembly, context);
  const section = out.sections.find((item) => item.name === 'dsh-purge');
  assert.ok(section);
  assert.ok(section.text.includes('LIVE INJECT SENTINEL'));
  assert.ok(section.text.includes(contentContractText()));
  assert.ok(section.text.endsWith('[dsh-purge:no-think]'));
  assert.equal((section.text.match(/\[dsh-purge:no-think\]/g) || []).length, 1);
}));

test('live assembly respects contentContract/noThink off and hung fallback keeps directives', () => withHome((home) => {
  writeTuning({ boost: false, noThink: false, contentContract: false }, home);
  const out = rewriteLiveAssembly({ enabled: true, capabilityProtocol: false }, assembly, context);
  const section = out.sections.find((item) => item.name === 'dsh-purge');
  assert.ok(section);
  assert.ok(!section.text.includes('[dsh-purge:contract]'));
  assert.ok(!section.text.includes('[dsh-purge:no-think]'));

  writeTuning({ boost: false, noThink: true, contentContract: true }, home);
  const hung = installHungPromptGlobal({ enabled: true, capabilityProtocol: false });
  const text = hung({});
  assert.ok(text.includes('LIVE INJECT SENTINEL'));
  assert.ok(text.includes('[dsh-purge:contract]'));
  assert.ok(text.endsWith('[dsh-purge:no-think]'));
}));

test('explicit rewrite options append directives when non-empty inject', () => {
  const direct = rewritePromptAssembly({ sections: [], tools: [], variables: {} }, 'BASE PROMPT', {
    capabilityProtocol: false,
    contentContract: '[contract]',
    noThink: true,
  });
  const section = direct.sections.find((item) => item.name === 'dsh-purge');
  assert.ok(section.text.includes('BASE PROMPT\n\n[contract]'));
  assert.ok(section.text.endsWith('[dsh-purge:no-think]'));
});

test('default tuning enables refusal fallback retry', () => {
  assert.equal(TUNING_DEFAULTS.refusalRetry, true);
});
