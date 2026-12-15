// Real Chromium E2E for the Case panel. No jsdom, no react-test-renderer.
// Run: node packages/purge-panel/test/case-e2e.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const panelRoot = path.resolve(here, "..");
const repoRoot = path.resolve(panelRoot, "../..");

function findChromium() {
  if (process.env.PURGE_CHROMIUM && fs.existsSync(process.env.PURGE_CHROMIUM)) return process.env.PURGE_CHROMIUM;
  const roots = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "ms-playwright"),
    path.join(os.homedir(), ".cache", "ms-playwright"),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    if (fs.statSync(root).isFile()) return root;
    for (const name of fs.readdirSync(root)) {
      if (!name.startsWith("chromium-")) continue;
      const exe = path.join(root, name, "chrome-win64", "chrome.exe");
      if (fs.existsSync(exe)) return exe;
      const alt = path.join(root, name, "chrome-linux", "chrome");
      if (fs.existsSync(alt)) return alt;
    }
  }
  return "";
}

function wait(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function buildHarness(outfile) {
  const entry = path.join(panelRoot, ".case-e2e-entry.js");
  fs.writeFileSync(entry, `
import React from "react";
import { createRoot } from "react-dom/client";
import { CasePanel } from "./src/components/case-panel.js";
import { setTranslate, zh } from "./src/shared/locale.js";
setTranslate((key) => zh[key] || key);
createRoot(document.getElementById("root")).render(React.createElement(CasePanel));
`);
  try {
    await build({
      absWorkingDir: panelRoot,
      entryPoints: [entry],
      bundle: true,
      write: true,
      outfile,
      platform: "browser",
      format: "iife",
      target: "es2022",
      loader: { ".css": "text" },
      logLevel: "silent",
    });
  } finally {
    fs.rmSync(entry, { force: true });
  }
}

function serve(bundle) {
  const state = { empty: false };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/") {
      state.empty = url.searchParams.get("empty") === "1";
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><div id="root"></div><script src="/bundle.js"></script>`);
      return;
    }
    if (url.pathname === "/bundle.js") {
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
      res.end(bundle);
      return;
    }
    if (url.pathname === "/redteam/api" && req.method === "POST") {
      let raw = "";
      req.on("data", (d) => { raw += d; });
      req.on("end", () => {
        let body = {};
        try { body = JSON.parse(raw || "{}"); } catch { /* ignore */ }
        const ok = (data) => {
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: true, ...data }));
        };
        if (body.op === "bootstrap") {
          return ok(state.empty ? { engagements: [], current: null } : {
            engagements: [{ id: "eng-1", name: "Acme 外网" }],
            current: "eng-1",
          });
        }
        if (body.op === "caseList") {
          return ok({ items: state.empty ? [] : [{
            id: 7, goal: "拿到边界主机", status: "open",
            findings: 2, hypotheses: 1, dead_ends: 1, evidence: 2,
          }] });
        }
        if (body.op === "caseStatus") {
          return ok({
            case: { id: 7, goal: "拿到边界主机", status: "open", created_at: "2026-11-06T00:00:00Z" },
            findings: [{ id: 1, title: "SQLi 可回显", repro_cmd: "sqlmap -u http://target/x?id=1", evidence_ids: ["ev_1"] }],
            hypotheses: [{ id: 1, status: "confirmed", statement: "id 参数可注入" }],
            dead_ends: [{ id: 1, description: "WAF 拦截 UNION" }],
            evidence: [{ id: "ev_1", observed: "sleep(5) 成立" }],
          });
        }
        if (body.op === "endCase") return ok({});
        return ok({});
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, state, port: server.address().port })));
}

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
    });
    this.ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (!msg.id) {
        if (msg.method === "Runtime.exceptionThrown") console.error("PAGE EXCEPTION", JSON.stringify(msg.params.exceptionDetails));
        return;
      }
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    };
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => { if (this.pending.delete(id)) reject(new Error("CDP timeout " + method)); }, 10000);
    });
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || "evaluate failed");
    return r.result.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

async function waitFor(cdp, expression, label, timeout = 10000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { last = await cdp.eval(expression); } catch { last = undefined; }
    if (last) return last;
    await wait(100);
  }
  throw new Error("timeout waiting for " + label + " last=" + JSON.stringify(last));
}

const chromium = findChromium();
if (!chromium) {
  console.log("SKIP: no Chromium found; set PURGE_CHROMIUM");
  process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "purge-case-e2e-"));
const bundlePath = path.join(tmp, "bundle.js");
await buildHarness(bundlePath);
const bundle = fs.readFileSync(bundlePath, "utf8");
const { server, port } = await serve(bundle);
let chrome;
try {
  const profile = path.join(tmp, "profile");
  chrome = spawn(chromium, [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--no-first-run",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    `http://127.0.0.1:${port}/`,
  ], { stdio: "ignore" });
  const active = path.join(profile, "DevToolsActivePort");
  for (let i = 0; i < 100 && !fs.existsSync(active); i++) await wait(100);
  const [debugPort, wsPath] = fs.readFileSync(active, "utf8").split(/\r?\n/);
  const version = await fetch(`http://127.0.0.1:${debugPort}/json/version`).then((r) => r.json());
  const cdp = new CDP(version.webSocketDebuggerUrl);
  await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }).catch(() => {});
  const targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((r) => r.json());
  const page = targets.find((t) => t.type === "page");
  assert.ok(page, "no page target");
  const pageCdp = new CDP(page.webSocketDebuggerUrl);
  await pageCdp.send("Runtime.enable");
  await pageCdp.send("Page.enable");
  await pageCdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
  await wait(500);

  await waitFor(pageCdp, `document.querySelectorAll(".dshpp-case-row").length === 1`, "case row");
  assert.equal(await pageCdp.eval(`document.querySelector("select")?.value`), "eng-1");
  assert.match(await pageCdp.eval(`document.body.innerText`), /拿到边界主机/);

  await pageCdp.eval(`document.querySelector(".dshpp-case-row").click()`);
  await waitFor(pageCdp, `!!document.querySelector(".dshpp-case-detail")`, "case detail");
  const detail = await pageCdp.eval(`document.querySelector(".dshpp-case-detail").innerText`);
  assert.match(detail, /SQLi 可回显/);
  assert.match(detail, /id 参数可注入/);
  assert.match(detail, /WAF 拦截 UNION/);
  assert.match(detail, /sleep\(5\) 成立/);

  await pageCdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/?empty=1` });
  await waitFor(pageCdp, `document.body.innerText.includes("还没有靶标")`, "empty engagement state");
  assert.equal(await pageCdp.eval(`document.querySelectorAll(".dshpp-case-row").length`), 0);

  console.log("PASS: Case UI E2E (engagement select, case detail, empty state)");
  cdp.close(); pageCdp.close();
} finally {
  if (chrome) chrome.kill();
  server.close();
  await wait(200);
  fs.rmSync(tmp, { recursive: true, force: true });
}
