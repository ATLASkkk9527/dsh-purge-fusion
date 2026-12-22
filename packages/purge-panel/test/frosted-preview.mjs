// Offline fixture using the real components with mock responses. No installed
// bundle, live service, or user's browser profile is involved. Server is loopback
// and shut down by the same parent process after its preview command returns.
import { build } from "esbuild";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageRoot = path.resolve(root, "..", "..");
const input = path.join(root, "test", "frosted-fixture.jsx");
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "purge-frosted-preview-"));
const result = await build({
  absWorkingDir: root,
  entryPoints: [input],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "PurgePreview",
  platform: "browser",
  target: "es2022",
  jsx: "automatic",
  loader: { ".css": "text" },
  define: {
    "process.env.NODE_ENV": '"development"',
    __PANEL_VERSION__: JSON.stringify(JSON.parse(await fs.readFile(path.join(packageRoot, "package.json"), "utf8")).version),
    __COMMUNITY__: "true",
    __RELEASE_URL__: '""',
    __RELEASES_URL__: '""',
  },
});
const dark = {
  "--dsw-alias-label-primary": "#f2ebe4",
  "--dsw-alias-label-secondary": "#b7a79c",
  "--dsw-alias-bg-layer-1": "#292422",
  "--dsw-alias-bg-layer-2": "#332e2b",
  "--dsw-alias-button-primary-fill": "#76593c",
  "--dsw-alias-label-primary-foreground": "#fff7ee",
  "--dsw-alias-brand-primary": "#d6ad81",
  "--dsw-alias-border-l1": "#534a42",
  "--dsw-alias-state-success-primary": "#92cbb0",
  "--dsw-alias-state-warn-primary": "#e1bf83",
  "--dsw-alias-state-error-primary": "#edb4aa",
  "color-scheme": "dark",
};
const light = {
  "--dsw-alias-label-primary": "#292a28",
  "--dsw-alias-label-secondary": "#656563",
  "--dsw-alias-bg-layer-1": "#f6f1e8",
  "--dsw-alias-bg-layer-2": "#f0e9df",
  "--dsw-alias-button-primary-fill": "#3e5b4a",
  "--dsw-alias-label-primary-foreground": "#fffaf1",
  "--dsw-alias-brand-primary": "#385b48",
  "--dsw-alias-border-l1": "#d6cebf",
  "--dsw-alias-state-success-primary": "#2c6e4d",
  "--dsw-alias-state-warn-primary": "#9e721b",
  "--dsw-alias-state-error-primary": "#aa4840",
  "color-scheme": "light",
};
const html = (theme, surface, language) => `<!doctype html>
<html lang="${language === "en" ? "en" : "zh-CN"}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Purge · 本地外观预览</title><link rel="icon" href="data:,">
<style>
:root{color-scheme:${theme};${Object.entries(theme === "dark" ? dark : light).map(([k, v]) => `${k}:${v};`).join("")}}
html,body{height:100%;margin:0;font:14px/1.55 "Microsoft YaHei UI","Segoe UI",sans-serif}
body{color:var(--dsw-alias-label-primary);background:
${theme === "dark"
  ? "radial-gradient(ellipse at 78% 20%,#6a5944,transparent 58%),radial-gradient(ellipse at 20% 78%,#294e51,transparent 56%),linear-gradient(135deg,#242322,#433634)"
  : "radial-gradient(ellipse at 78% 20%,#bfd7c6,transparent 58%),radial-gradient(ellipse at 20% 78%,#f3d6b4,transparent 56%),linear-gradient(135deg,#e0ddd5,#ece1d1)"}}
.scene{position:fixed;inset:0;display:grid;grid-template-columns:${surface === "main" ? "0" : "160px"} 1fr;background:repeating-linear-gradient(47deg,#254b4e 0 22px,#6d563d 22px 42px,#34343b 42px 63px)}
.rail{background:${theme === "dark" ? "rgba(25,26,29,.52)" : "rgba(255,251,245,.38)"};border-right:1px solid rgba(128,128,128,.16);overflow:hidden}
.rail span{display:block;margin:15rem 0 0 22px;color:var(--dsw-alias-label-secondary)}
#fixture{margin:20px;min-width:0;min-height:0;height:calc(100% - 40px)}
.dshpp-native.dshpp-root{border-radius:20px;border:1px solid rgba(128,128,128,.19)}
@media (max-width: 640px) { #fixture { margin: 8px; height: calc(100% - 16px); } .rail { display: none; } .scene { grid-template-columns: 1fr; } }
</style></head><body><div class="scene"><div class="rail"><span>本地外观预览</span></div><div id="fixture"></div></div>
${theme === "light" ? '<meta name="color-scheme" content="light only"><style>/* Fixture: simulated light desktop theme. */.scene,.dshpp-root,.dshpp-page{--dsw-alias-label-primary:#292a28;--dsw-alias-label-secondary:#656563;--dsw-alias-bg-layer-1:#f6f1e8;--dsw-alias-bg-layer-2:#f0e9df;--dsw-alias-button-primary-fill:#3e5b4a;--dsw-alias-label-primary-foreground:#fffaf1;--dsw-alias-brand-primary:#385b48;--dsw-alias-border-l1:#d6cebf;--dsw-alias-state-success-primary:#2c6e4d;--dsw-alias-state-warn-primary:#9e721b;--dsw-alias-state-error-primary:#aa4840}</style>' : ""}
<script>window.global=window;</script><script src="/reagent.js"></script>
<script src="/reagent-dom.js"></script>
<script src="/fixture.js"></script>
<script>window.PurgePreview.mount(${JSON.stringify(surface)},${JSON.stringify(language)});</script></body></html>`;
await fs.writeFile(path.join(scratch, "fixture-info.json"), JSON.stringify({ scratch, chrome: process.env.PURGE_PREVIEW_CHROME || "", viewport: [1100, 820], serverPort: 0 }));
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (!["/view", "/fixture.js", "/reagent.js", "/reagent-dom.js", "/favicon.ico"].includes(url.pathname)) { res.writeHead(404).end(); return; }
  if (url.pathname === "/favicon.ico") { res.writeHead(204).end(); return; }
  if (url.pathname === "/reagent.js" || url.pathname === "/reagent-dom.js") {
    res.writeHead(200, { "content-type": "text/javascript" });
    res.end(await fs.readFile(path.join(root, url.pathname === "/reagent.js" ? "node_modules/react/umd/react.development.js" : "node_modules/react-dom/umd/react-dom.development.js"), "utf8"));
    return;
  }
  if (url.pathname === "/fixture.js") {
    res.writeHead(200, { "content-type": "text/javascript" });
    res.end(result.outputFiles[0].text);
    return;
  }
  const theme = url.searchParams.get("theme") === "dark" ? "dark" : "light";
  const surface = ["main", "native", "auth", "welcome", "overlay"].includes(url.searchParams.get("surface")) ? url.searchParams.get("surface") : "main";
  const language = url.searchParams.get("lang") === "en" ? "en" : "zh";
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(html(theme, surface, language));
});
await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
const infoFile = path.join(scratch, "fixture-info.json");
await fs.writeFile(infoFile, JSON.stringify({ scratch, serverPort: server.address().port, viewport: [1100, 820], chrome: process.env.PURGE_PREVIEW_CHROME || "" }));
process.send?.({ type: "ready", ...JSON.parse(await fs.readFile(infoFile, "utf8")) });
const stop = () => { server.close(() => process.exit()); server.closeAllConnections(); };
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
if (!process.send) {
  console.log(await fs.readFile(infoFile, "utf8"));
  if (!process.argv.includes("--serve")) process.exit(0);
}
