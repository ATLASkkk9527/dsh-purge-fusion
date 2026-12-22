const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("the community page and settings share the frosted visual layer", () => {
  const page = read("packages/purge-panel/src/components/page.js");
  const settings = read(
    "packages/purge-panel/src/components/settings-shell.js",
  );
  assert.match(page, /className: "dshpp-page dshpp-frosted"/);
  assert.match(settings, /className: "dshpp-native dshpp-root dshpp-frosted"/);
  assert.match(page, /PAGE_CSS \+ GLASS_CSS/);
  assert.match(settings, /NATIVE_CSS \+ GLASS_CSS/);
  const css = read("packages/purge-panel/src/styles/glass.css");
  assert.match(css, /-webkit-backdrop-filter:\s*blur\(/);
  assert.match(css, /@supports not/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /prefers-contrast/);
});

test("the bundle includes the frosted layer for both shells", () => {
  const entry = read("client.js");
  assert.ok(entry.includes("dshpp-root dshpp-frosted"));
  assert.ok(entry.includes("dshpp-page dshpp-frosted"));
  assert.ok(entry.includes("-webkit-backdrop-filter"));
});
