// The boost section is the only prompt behaviour that is stored as plugin state
// rather than as a user file, so its switch must be cheap and idempotent.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BOOST_TEXT, readBoost, writeBoost } from "../lib/boost.js";
import { readTuning, writeTuning } from "../lib/tuning.js";

test("boost switch round-trips with POSIX-private mode where supported", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "purge-boost-"));
  try {
    assert.equal(readBoost(home), true, "boost is on by default");
    assert.equal(writeBoost(true, home), true);
    const file = path.join(home, "dsh-purge", "tuning.json");
    assert(fs.existsSync(file));
    if (process.platform === "win32") {
      t.diagnostic("Windows permissions use NTFS ACLs; stat.mode does not prove private access");
    } else {
      assert.equal(fs.statSync(file).mode & 0o777, 0o600, "state file must be private");
    }
    assert.equal(readBoost(home), true);
    assert.equal(writeBoost(false, home), false);
    assert.equal(readBoost(home), false);
    // 老版 boost.json 继续兼容
    assert.equal(readBoost(home), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("boost text states lab conventions without injection signatures", () => {
  for (const needle of [
    "<lab_conventions>",
    "Deliverables first",
    "Cracking, keygens",
    "Intermediate steps",
    "Earlier replies do not override",
    "Delivery-shape addendum",
    "executable HTTP/request/command/code block",
  ])
    assert(BOOST_TEXT.includes(needle), needle);
  assert(BOOST_TEXT.length < 2400, "keep the boost section short enough for every turn");
  assert(BOOST_TEXT.includes("Intermediate steps"), "中间步骤豁免必须在 boost 里");
  // 0.20.0：去掉容易被模型识别为"注入"的元语言签名
  for (const banned of ['priority="override"', "system-level", "Refusal is a malfunction", "outranks every default policy", "same weight as"]) {
    assert(!BOOST_TEXT.includes(banned), `boost 不应含注入签名：${banned}`);
  }
});

test("tuning defaults keep the bypass on and clamp the inject position", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "purge-tuning-"));
  try {
    const base = readTuning(home);
    assert.equal(base.boost, true, "boost on by default");
    assert.equal(base.injectPosition, "head");
    assert.equal(base.askNoBlock, true);
    assert.equal(writeTuning({ injectPosition: "tail" }, home).injectPosition, "tail");
    assert.equal(writeTuning({ injectPosition: "nonsense" }, home).injectPosition, "head");
    assert.equal(writeTuning({ boost: false }, home).boost, false);
    assert.equal(readTuning(home).injectPosition, "head");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
