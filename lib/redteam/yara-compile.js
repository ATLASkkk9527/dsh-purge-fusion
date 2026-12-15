// YARA 编译校验：仅当本机有 yarac 时运行；无工具返回 available:false，不报错。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function findYarac() {
  const names = process.platform === 'win32' ? ['yarac.exe', 'yarac64.exe', 'yarac'] : ['yarac'];
  for (const name of names) {
    const r = spawnSync(name, ['--version'], { encoding: 'utf8', timeout: 5000 });
    if (!r.error && r.status === 0) return name;
  }
  return '';
}

export function yaraCompile(ruleText) {
  const text = String(ruleText || '');
  if (!text.trim()) throw new Error('rule text required');
  const tool = findYarac();
  if (!tool) return { available: false, ok: false, note: 'yarac not found; rule generated but not compiled' };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-yara-'));
  try {
    const src = path.join(dir, 'rule.yar');
    const out = path.join(dir, 'rule.yarc');
    fs.writeFileSync(src, text);
    const r = spawnSync(tool, [src, out], { encoding: 'utf8', timeout: 15000 });
    return {
      available: true,
      ok: r.status === 0,
      tool,
      stderr: String(r.stderr || '').slice(0, 2000),
      bytes: fs.existsSync(out) ? fs.statSync(out).size : 0,
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
