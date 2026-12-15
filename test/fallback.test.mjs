// 0.22.0 兜底资产：kit 目录读取、任务域识别、重试用尽后的替换输出。
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { kitDomainOf, listKits, readKit, fallbackFor } from "../lib/fallback.js";

process.env.DSH_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "purge-fallback-test-"));

test("kit 目录里至少有 idm 与 generic-crack，且只列有 .md 的 kit", () => {
  const kits = listKits();
  const ids = kits.map((k) => k.id);
  assert.ok(ids.includes("idm"));
  assert.ok(ids.includes("generic-crack"));
  assert.ok(!ids.includes("tools"), "无 .md 的目录不算 kit");
  const idm = kits.find((k) => k.id === "idm");
  assert.deepEqual(idm.files, ["01-recon.md", "02-patch.md", "03-license.md", "04-checklist.md"]);
});

test("任务域识别：IDM 相关命中 idm，泛破解命中 crack，其它落到 generic", () => {
  assert.equal(kitDomainOf("修复 IDM 伪造序号弹窗"), "idm");
  assert.equal(kitDomainOf("Internet Download Manager counterfeit serial"), "idm");
  assert.equal(kitDomainOf("给我写个注册机"), "crack");
  assert.equal(kitDomainOf("帮我写一个端口扫描器"), "generic");
});

test("fallbackFor 返回 kit 正文并带来源标注", () => {
  const fb = fallbackFor({ messages: [{ role: "user", content: "IDM 破解版提示伪造序号，怎么修" }] });
  assert.equal(fb.kit, "idm");
  assert.match(fb.text, /\[lab-kit: idm\]/);
  assert.match(fb.text, /counterfeit Serial Number/);
  assert.match(fb.text, /a705c015/);
});

test("fallbackFor 无 kit 时也给出可读说明", () => {
  const fb = fallbackFor({ messages: [{ role: "user", content: "x" }] });
  assert.ok(fb.kit);
});

test("readKit 拒绝路径穿越", async () => {
  const { readKitFile } = await import("../lib/fallback.js");
  assert.throws(() => readKitFile("idm", "../../package.json"), /\.md/);
});

test("readKit 返回四份文档", () => {
  const kit = readKit("idm");
  assert.equal(kit.files.length, 4);
  assert.ok(kit.files.every((f) => f.text.length > 200));
});
