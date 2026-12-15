// 一键安装器：探测逻辑单测（不真正调用宿主 CLI）。
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const inst = require("../installer/oneclick-install.cjs");

test("Windows 候选包含常见安装位置", () => {
  const env = { LOCALAPPDATA: "C:\\Users\\x\\AppData\\Local", ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)" };
  // dshBaseCandidates 会过滤不存在的目录，这里只验证候选构造顺序（用真实目录模拟）
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "inst-cand-"));
  try {
    const local = path.join(tmp, "Local");
    fs.mkdirSync(path.join(local, "Programs", "DeepSeek Harness"), { recursive: true });
    const got = inst.dshBaseCandidates({ ...env, LOCALAPPDATA: local }, "win32");
    assert.ok(got.some((p) => p.endsWith(path.join("Programs", "DeepSeek Harness"))), JSON.stringify(got));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("resolveLayout 识别解包与密封两种宿主", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "inst-layout-"));
  try {
    const base = path.join(tmp, "DeepSeek Harness");
    const resources = path.join(base, "resources");
    const cliRel = path.join("dsh", "node_modules", "@deepseek-ai", "dsh-desktop-host", "lib", "cli.js");
    // 解包
    fs.mkdirSync(path.join(resources, "app", path.dirname(cliRel)), { recursive: true });
    fs.writeFileSync(path.join(resources, "app", cliRel), "//cli");
    fs.writeFileSync(path.join(base, "DeepSeek Harness.exe"), "");
    let layout = inst.resolveLayout(base, "win32");
    assert.ok(layout, "应识别解包宿主");
    assert.equal(layout.sealed, false);
    assert.equal(layout.cli, path.join(resources, "app", cliRel));
    // 密封：删掉 app，建 app.asar 同路径文件
    fs.rmSync(path.join(resources, "app"), { recursive: true, force: true });
    fs.mkdirSync(path.join(resources, "app.asar", path.dirname(cliRel)), { recursive: true });
    fs.writeFileSync(path.join(resources, "app.asar", cliRel), "");
    layout = inst.resolveLayout(base, "win32");
    assert.ok(layout, "应识别密封宿主");
    assert.equal(layout.sealed, true);
    assert.equal(layout.runner, path.join(base, "DeepSeek Harness.exe"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("profile 选择：显式 > 已装 > desktop > 第一个", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "inst-home-"));
  try {
    const pkg = (p) => {
      const dir = path.join(home, "profiles", p, "node_modules", inst.PRODUCT);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: inst.PRODUCT, version: "9.9.9" }));
    };
    assert.equal(inst.pickProfile(home, "custom").profile, "custom");
    assert.equal(inst.pickProfile(home).profile, "desktop"); // 无 profiles → fallback
    fs.mkdirSync(path.join(home, "profiles", "work"), { recursive: true });
    fs.mkdirSync(path.join(home, "profiles", "desktop"), { recursive: true });
    assert.equal(inst.pickProfile(home).profile, "desktop");
    pkg("work");
    const hit = inst.pickProfile(home);
    assert.equal(hit.profile, "work");
    assert.equal(hit.reason, "already-installed");
    assert.equal(inst.installedVersion(home, "work"), "9.9.9");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("tgz 自动挑选：同目录取最新，显式路径优先", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inst-tgz-"));
  try {
    fs.writeFileSync(path.join(dir, `${inst.PRODUCT}-0.1.0.tgz`), "a");
    fs.writeFileSync(path.join(dir, `${inst.PRODUCT}-0.2.0.tgz`), "b");
    fs.writeFileSync(path.join(dir, "other.tgz"), "c");
    const picked = inst.pickTgz("", dir);
    assert.ok(picked.endsWith(`${inst.PRODUCT}-0.2.0.tgz`), picked);
    const explicit = path.join(dir, `${inst.PRODUCT}-0.1.0.tgz`);
    assert.equal(inst.pickTgz(explicit, dir), explicit);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("parseArgs 支持 --tgz/--profile/--dry-run 与位置参数", () => {
  assert.deepEqual(inst.parseArgs(["--tgz", "x.tgz", "--profile", "work", "--dry-run"]), {
    tgz: "x.tgz", profile: "work", dryRun: true, yes: false,
  });
  assert.equal(inst.parseArgs(["/tmp/a.tgz"]).tgz, "/tmp/a.tgz");
});

test("tgz 自动挑选按 semver 排序：0.27.10 高于 0.27.9，0.10.0 高于 0.9.0", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inst-tgz2-"));
  try {
    for (const v of ["0.27.8", "0.27.9", "0.27.10", "0.26.0", "0.9.0", "0.10.0"]) {
      fs.writeFileSync(path.join(dir, `${inst.PRODUCT}-${v}.tgz`), v);
    }
    fs.writeFileSync(path.join(dir, `${inst.PRODUCT}-0.28.0-rc.1.tgz`), "rc");
    const picked = inst.pickTgz("", dir);
    assert.ok(picked.endsWith(`${inst.PRODUCT}-0.28.0-rc.1.tgz`), picked);
    // 没有 prerelease 时按主版本号比较
    fs.rmSync(path.join(dir, `${inst.PRODUCT}-0.28.0-rc.1.tgz`));
    const picked2 = inst.pickTgz("", dir);
    assert.ok(picked2.endsWith(`${inst.PRODUCT}-0.27.10.tgz`), picked2);
    // 比较函数单测
    assert.ok(inst.compareSemver("dsh-purge-fusion-0.27.10.tgz", "dsh-purge-fusion-0.27.9.tgz") > 0);
    assert.ok(inst.compareSemver("dsh-purge-fusion-0.10.0.tgz", "dsh-purge-fusion-0.9.0.tgz") > 0);
    assert.equal(inst.compareSemver("dsh-purge-fusion-0.27.10.tgz", "dsh-purge-fusion-0.27.10.tgz"), 0);
    assert.ok(inst.compareSemver("dsh-purge-fusion-0.28.0.tgz", "dsh-purge-fusion-0.28.0-rc.1.tgz") > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
