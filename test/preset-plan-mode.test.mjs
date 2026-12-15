import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

for (const file of ["presets/unrestricted/agent.cordis.yml", "presets/redteam/agent.cordis.yml"]) {
  test(`${file} keeps plan mode plan-only`, () => {
    const text = fs.readFileSync(file, "utf8");
    assert.match(text, /Stay in plan mode/);
    assert.match(text, /Do not edit or write files/);
    assert.match(text, /do not proceed with implementation/);
    assert.doesNotMatch(text, /explicit request to implement is authorization to execute/);
  });
}
