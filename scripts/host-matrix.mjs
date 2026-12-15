#!/usr/bin/env node
// Run the real patch table against one host installation and write evidence.
// This does not modify the host and does not infer a version from a label.
import fs from "node:fs";
import path from "node:path";
import { patchStatus, ALL_PATCHES } from "../lib/core.js";
import { hostSurface, normalizeHostBase } from "../lib/instance.js";
import { hostMatrix } from "../lib/host-matrix.js";

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const host = normalizeHostBase(opt("--host") || process.env.DSH_BASE || "");
if (!host) {
  console.error("用法：node scripts/host-matrix.mjs --host <DSH_BASE> [--version <ver>] [--out <file>]");
  process.exit(2);
}
const status = await patchStatus(host, ALL_PATCHES, { surface: hostSurface(host) });
const counts = {};
for (const state of Object.values(status)) counts[state] = (counts[state] || 0) + 1;
const pkg = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(host, "dsh-agent-loop", "package.json"), "utf8")); }
  catch { return {}; }
})();
const version = opt("--version") || pkg.version || "unknown";
const evidence = {
  version,
  host,
  surface: hostSurface(host),
  checked: ALL_PATCHES.length,
  counts,
  matrix: hostMatrix(version),
  status,
  at: new Date().toISOString(),
};
const out = opt("--out") || path.join("test", "fixtures", "host-matrix", `${version}.json`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(evidence, null, 2) + "\n");
console.log(JSON.stringify({ out, version, checked: evidence.checked, counts }, null, 2));
