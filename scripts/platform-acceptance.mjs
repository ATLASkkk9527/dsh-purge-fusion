#!/usr/bin/env node
// Read-only platform acceptance probe. Never applies patches or writes host files.
import fs from "node:fs";
import path from "node:path";
import { selfCheck } from "../lib/selfcheck.js";
import { findDshHome } from "../lib/core.js";
import { diagnosticHost } from "../lib/instance.js";
import { presetHealth } from "../lib/preset-health.js";
import { hostMatrix } from "../lib/host-matrix.js";

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
if (args.includes("--help")) {
  console.log("用法：node scripts/platform-acceptance.mjs [--host <DSH_BASE>] [--profile desktop|web] [--out <file>]");
  process.exit(0);
}
const host = opt("--host") || process.env.DSH_BASE || diagnosticHost();
const home = findDshHome();
const profile = opt("--profile") || process.env.DSH_PROFILE || "";
const report = await selfCheck(host, home);
const preset = presetHealth(home);
const result = {
  at: new Date().toISOString(),
  platform: process.platform,
  profile,
  host,
  version: report.host_version || "unknown",
  selfcheck: { ok: report.ok, state: report.state, patch: report.patch },
  preset: { ok: preset.ok, state: preset.state, note: preset.note },
  matrix: hostMatrix(report.host_version),
  panel: fs.existsSync(path.join(process.cwd(), "client.js")),
};
const out = opt("--out") || path.join("test", "fixtures", "platform", `${process.platform}-${result.version}.json`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ out, platform: result.platform, version: result.version, selfcheck: result.selfcheck, preset: result.preset }, null, 2));
if (!result.selfcheck.ok) process.exitCode = 1;
