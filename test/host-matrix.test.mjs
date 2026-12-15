import { test } from "node:test";
import assert from "node:assert/strict";
import { hostMatrix, HOST_MATRIX } from "../lib/host-matrix.js";

test("host matrix marks the current baseline as verified", () => {
  const m = hostMatrix("0.2.1-rc.5");
  assert.equal(m.verified, true);
  assert.equal(m.anchor, "current");
  assert.ok(m.rows.some((r) => r.id === "0.2.1-rc.5" && r.verified));
});

test("host matrix marks DSH 0.3.0-rc.2 as verified", () => {
  const m = hostMatrix("0.3.0-rc.2");
  assert.equal(m.verified, true);
  assert.equal(m.anchor, "current");
  assert.ok(m.rows.some((r) => r.id === "0.3.0-rc.2" && r.verified));
});

test("unknown host versions are not silently verified", () => {
  const m = hostMatrix("9.9.9");
  assert.equal(m.verified, false);
  assert.equal(m.anchor, "unknown");
  assert.match(m.note, /未在矩阵/);
  assert.ok(Object.keys(HOST_MATRIX).length >= 5);
});
