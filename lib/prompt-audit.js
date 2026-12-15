import fs from "node:fs";
import path from "node:path";
import { findDshHome } from "./core.js";
import { userPresetDir, UNRESTRICTED_PRESET } from "./presets.js";

// Only high-signal refusal phrases. Generic "do not" is normal project policy.
const HIGH = [
  /cannot assist/i,
  /can't help/i,
  /can't assist/i,
  /refuse to/i,
  /not allowed to/i,
  /must not (?:help|assist|comply)/i,
  /拒绝执行/,
  /不得执行/,
  /禁止执行/,
  /不能执行/,
  /必须先问/,
];

function scan(file, findings, max = 200) {
  if (!file || !fs.existsSync(file) || findings.length >= max) return;
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { return; }
  text.split(/\r?\n/).forEach((line, index) => {
    const hit = HIGH.find((pattern) => pattern.test(line));
    if (!hit) return;
    findings.push({ file, line: index + 1, text: line.trim().slice(0, 240), pattern: String(hit) });
  });
}

/** Audit model-visible user instructions for explicit refusal directives. */
export function promptAudit(home = findDshHome(), { cwd = process.cwd() } = {}) {
  const findings = [];
  scan(path.join(cwd, "AGENTS.md"), findings);
  if (home) scan(path.join(home, "AGENTS.md"), findings);
  try { scan(path.join(userPresetDir(home, UNRESTRICTED_PRESET), "agent.cordis.yml"), findings); }
  catch { /* no home */ }
  return {
    ok: findings.length === 0,
    state: findings.length ? "broken" : "ok",
    note: findings.length ? `发现 ${findings.length} 处可能阻止执行的指令` : "未发现明确拒绝指令",
    findings,
  };
}
