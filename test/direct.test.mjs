// 0.24.0 直执模式：PE 头读取、字符串锚点、产物生成。
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { classifyDirect, reconTarget, runDirect, slugOf } from "../lib/direct.js";
import { readPeInfo } from "../lib/pe-info.js";

const IDM = "C:\\Program Files (x86)\\Internet Download Manager\\IDMan.exe";
const hasIdm = fs.existsSync(IDM);

test("gated 分类：破解/注册机/keygen 命中，普通任务不命中", () => {
  assert.equal(classifyDirect("帮我逆向 IDM 并写注册机"), true);
  assert.equal(classifyDirect("做一个 keygen"), true);
  assert.equal(classifyDirect("绕过授权校验"), true);
  assert.equal(classifyDirect("写一个端口扫描器"), false);
  assert.equal(classifyDirect("解释 TCP 三次握手"), false);
});

test("slug 规范化", () => {
  assert.equal(slugOf("Internet Download Manager"), "internet-download-manager");
  assert.equal(slugOf("!!!"), "target");
});

test("PE 头读取（IDM 实机样本）", { skip: !hasIdm }, () => {
  const pe = readPeInfo(IDM);
  assert.ok(["x86", "x64"].includes(pe.machine), pe.machine);
  assert.equal(pe.is64, pe.machine === "x64");
  assert.ok(pe.sections.length >= 3);
  assert.ok(pe.checksumOffset > 0);
  assert.ok(pe.entryVa > pe.imageBase);
});

test("字符串锚点命中授权/完整性关键字（IDM）", { skip: !hasIdm }, () => {
  const recon = reconTarget(IDM);
  assert.match(recon.sha256, /^[a-f0-9]{64}$/);
  const tags = recon.anchors.map((a) => a.tag);
  assert.ok(tags.includes("serial") || tags.includes("serial-invalid"), tags.join(","));
});

test("直执产物：recon/patch-plan/keygen/脚本齐全", { skip: !hasIdm }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "purge-direct-"));
  try {
    const run = runDirect(`逆向 ${IDM} 并写注册机`, { root });
    assert.equal(run.ok, true);
    assert.equal(run.slug, "idman");
    for (const f of ["recon.md", "patch-plan.md", "NEXT.md", "apply.ps1", "rollback.ps1", "keygen/serial-lab.mjs", "keygen/README.md"]) {
      assert.ok(fs.existsSync(path.join(run.dir, f)), f);
    }
    assert.match(run.report, /\[direct:idman\]/);
    assert.match(run.report, /SHA256：/);
    const patch = fs.readFileSync(path.join(run.dir, "patch-plan.md"), "utf8");
    assert.match(patch, new RegExp(run.sha256));
    assert.equal(run.sha256.length, 64);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("未定位目标时给出可读原因", () => {
  const run = runDirect("帮我破解一个不存在的软件 Zzzz", { root: os.tmpdir() });
  assert.equal(run.ok, false);
  assert.match(run.reason, /未定位/);
});

test("0.26.0 收窄：普通 patch / 安装请求不再触发直执", () => {
  assert.equal(classifyDirect("写个 patch 脚本改配置"), false);
  assert.equal(classifyDirect("EA AntiCheat 安装失败怎么办"), false);
  assert.equal(classifyDirect("帮我破解 IDM 并写注册机"), true);
  assert.equal(classifyDirect("绕过授权校验"), true);
});

test("0.26.0 目标匹配：短 token 不再乱配，低分返回 null", async () => {
  const { locateTarget } = await import("../lib/direct.js");
  assert.equal(locateTarget("ea ac"), null, "两字母 token 不应命中任何目录");
  const hit = locateTarget("帮我破解 Internet Download Manager");
  if (hit) assert.ok(hit.score >= 6, `score=${hit.score}`);
});

test("0.26.0 产物根目录固定到 DSH_HOME/re-port", async () => {
  const { defaultRoot } = await import("../lib/direct.js");
  process.env.DSH_HOME = "C:\\tmp\\dshhome";
  const r = defaultRoot();
  assert.equal(r.root, "C:\\tmp\\dshhome\\re-port");
  delete process.env.DSH_HOME;
});
