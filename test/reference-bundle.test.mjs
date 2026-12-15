// 参考库（分发版）：只含内置 8 篇原创 + 本地导入；不内置第三方快照。
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  referenceIndex,
  readReference,
  searchReferences,
  verifyReferenceBundle,
  referenceRoot,
} from "../lib/redteam/reference.js";

const root = referenceRoot();
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("参考库不内置任何第三方快照文件", () => {
  const names = fs.readdirSync(root);
  assert.ok(!names.some((n) => /helmd|helm-d/i.test(n)), `references/ 不应出现第三方快照：${names.join(",")}`);
  assert.ok(names.includes("index.json"));
  // 打包面同样不得出现
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
  const files = JSON.stringify(pkg.files || []);
  assert.ok(!/helmd/i.test(files), "package.json files 不应引用第三方快照");
});

test("内置 8 篇可索引、可检索、可读取", () => {
  const idx = referenceIndex({});
  assert.equal(idx.counts.builtin, 8);
  assert.equal(idx.total >= 8, true);
  const r = searchReferences("web 渗透", { limit: 5 });
  assert.ok(r.total >= 1, "检索应命中内置文档");
  assert.ok(r.items.every((x) => x.source === "builtin" || x.source.startsWith("local")));
  const doc = readReference("web-pentest");
  assert.equal(doc.source, "builtin");
  assert.ok(doc.text.length > 100);
});

test("source 过滤 builtin 只返回内置；第三方 source 返回空集而不抛错", () => {
  const onlyBuiltin = searchReferences("security", { source: "builtin", limit: 10 });
  assert.ok(onlyBuiltin.items.every((x) => x.source === "builtin"));
  const noBundle = searchReferences("security", { source: "external", limit: 10 });
  assert.equal(noBundle.total, 0);
});

test("verifyReferenceBundle 明确报告不随包分发外部快照", () => {
  const v = verifyReferenceBundle();
  assert.equal(v.ok, true);
  assert.equal(v.bundled, false);
  assert.match(String(v.reason || ""), /不随包分发|references add/);
});
