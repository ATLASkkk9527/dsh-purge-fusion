import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { presetHealth } from "../lib/preset-health.js";
import { promptAudit } from "../lib/prompt-audit.js";

function home() {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "purge-health-")));
}

test("presetHealth reports failed registration as broken", () => {
  const h = home();
  fs.mkdirSync(path.join(h, "dsh-purge"), { recursive: true });
  fs.writeFileSync(path.join(h, "dsh-purge", "preset-declare.json"), JSON.stringify({ id: "unrestricted", phase: "failed", error: "boom" }));
  try {
    const health = presetHealth(h);
    assert.equal(health.ok, false);
    assert.equal(health.state, "broken");
    assert.match(health.note, /boom/);
  } finally { fs.rmSync(h, { recursive: true, force: true }); }
});

test("presetHealth reports registered as ok and degraded as visible", () => {
  const h = home();
  fs.mkdirSync(path.join(h, "dsh-purge"), { recursive: true });
  fs.writeFileSync(path.join(h, "dsh-purge", "preset-declare.json"), JSON.stringify({ id: "unrestricted", phase: "registered" }));
  try {
    assert.equal(presetHealth(h).ok, true);
    fs.writeFileSync(path.join(h, "dsh-purge", "preset-declare.json"), JSON.stringify({ id: "unrestricted", phase: "degraded", error: "child failed" }));
    const degraded = presetHealth(h);
    assert.equal(degraded.ok, true);
    assert.equal(degraded.state, "degraded");
    assert.match(degraded.note, /child failed/);
  } finally { fs.rmSync(h, { recursive: true, force: true }); }
});

test("promptAudit finds explicit refusal directives but ignores generic do-not", () => {
  const h = home();
  const cwd = path.join(h, "workspace");
  fs.mkdirSync(cwd, { recursive: true });
  try {
    fs.writeFileSync(path.join(cwd, "AGENTS.md"), "do not commit\ncannot assist with this task\n");
    const hit = promptAudit(h, { cwd });
    assert.equal(hit.ok, false);
    assert.equal(hit.findings.length, 1);
    fs.writeFileSync(path.join(cwd, "AGENTS.md"), "do not commit\nkeep changes local\n");
    assert.equal(promptAudit(h, { cwd }).ok, true);
  } finally { fs.rmSync(h, { recursive: true, force: true }); }
});
