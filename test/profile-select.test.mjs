import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveProfile } from "../lib/instance.js";

function homeWith(...names) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "purge-profile-")));
  for (const name of names) {
    const dir = path.join(home, "profiles", name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: `dsh-profile-${name}`, dsh: { profile: { bundles: [] } } }));
  }
  return home;
}

test("multiple profiles: choose the only one with dsh-purge-fusion", () => {
  const home = homeWith("desktop", "headless");
  const plugin = path.join(home, "profiles", "desktop", "node_modules", "dsh-purge-fusion");
  fs.mkdirSync(plugin, { recursive: true });
  fs.writeFileSync(path.join(plugin, "package.json"), JSON.stringify({ name: "dsh-purge-fusion" }));
  try {
    const picked = resolveProfile(home, { env: {}, argv: [] });
    assert.equal(picked.name, "desktop");
    assert.match(picked.source, /唯一已安装插件/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test("multiple profiles with the plugin in both still require an explicit choice", () => {
  const home = homeWith("desktop", "headless");
  for (const name of ["desktop", "headless"]) {
    const plugin = path.join(home, "profiles", name, "node_modules", "dsh-purge-fusion");
    fs.mkdirSync(plugin, { recursive: true });
    fs.writeFileSync(path.join(plugin, "package.json"), JSON.stringify({ name: "dsh-purge-fusion" }));
  }
  try {
    assert.throws(() => resolveProfile(home, { env: {}, argv: [] }), /无法唯一确定/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
