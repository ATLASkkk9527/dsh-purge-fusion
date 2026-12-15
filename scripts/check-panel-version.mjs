// 检查 client.js bundle 里烙进的 __PANEL_VERSION__（只读）。
import fs from "node:fs";
const t = fs.readFileSync("client.js", "utf8");
const hits = [...t.matchAll(/__PANEL_VERSION__\s*=\s*"([^"]+)"/g)].map((m) => m[1]);
console.log("PANEL_VERSION hits:", JSON.stringify(hits));
console.log("contains 0.11.18:", t.includes("0.11.18"));
console.log("contains 0.12.0:", t.includes("0.12.0"));
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
console.log("package.json version:", pkg.version);
