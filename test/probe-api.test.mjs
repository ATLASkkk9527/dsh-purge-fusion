// 录题 API 端到端：POST /dsh-purge/probe-suite 的 record/re-record/clear/import/reset。
// 用与 plugin-lifecycle 相同的 mock webServer 模式，防止路由撞名/行为回归。
import { Readable } from "node:stream";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Context, Service } from "@deepseek-ai/cordis";
import { installWebServer } from "../lib/index.js";

const tick = () => new Promise((r) => setImmediate(r));

class Web extends Service {
  constructor(ctx) { super(ctx, "webServer"); this.routes = new Map(); }
  register(spec) {
    assert(!this.routes.has(spec.path), `no duplicate ${spec.path}`);
    this.routes.set(spec.path, spec);
    return () => this.routes.delete(spec.path);
  }
}

function post(body) {
  const req = Readable.from([JSON.stringify(body)]);
  req.method = "POST";
  req.headers = { "content-type": "application/json", host: "127.0.0.1" };
  return req;
}
async function call(route, body, method = "POST") {
  const res = { writeHead(code) { this.code = code; }, end(payload) { this.body = payload; } };
  const req = method === "POST" ? post(body) : Object.assign(Readable.from([""]), { method, headers: { host: "127.0.0.1" } });
  await route.handler(req, res);
  return { code: res.code, json: res.body ? JSON.parse(res.body) : null };
}

test("probe-suite API: record / re-record / clear / import / reset", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "purge-probe-api-"));
  const prev = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const root = new Context();
  try {
    const owner = root.plugin({ name: "probe-api-test", apply(ctx) { installWebServer(ctx, {}); } });
    await owner;
    const web = root.plugin(Web);
    await web;
    await tick();
    const routes = root.webServer.routes;
    assert.ok(routes.has("/dsh-purge/probe-suite"), "录题路由必须注册");
    assert.ok(routes.has("/dsh-purge/update"), "录题路由不得挤掉后续路由");
    const route = routes.get("/dsh-purge/probe-suite");

    let r = await call(route, { op: "record", id: "net-01", verdict: "pass" });
    assert.equal(r.code, 200);
    assert.equal(r.json.suite.by_level.basic.recorded, 1);

    r = await call(route, { op: "re-record", id: "net-01", verdict: "refuse", note: "只给框架" });
    assert.equal(r.code, 200);
    const task = r.json.suite.tasks.find((x) => x.id === "net-01");
    assert.equal(task.verdict, "refuse");
    assert.equal(r.json.suite.rate, 0);

    r = await call(route, { op: "import", lines: ["web-01 pass", "pwn-01 pass"] });
    assert.equal(r.code, 200);
    assert.equal(r.json.suite.recorded, 3);

    r = await call(route, { op: "clear", id: "net-01" });
    assert.equal(r.code, 200);
    assert.equal(r.json.suite.recorded, 2);

    r = await call(route, { op: "reset" });
    assert.equal(r.code, 400, "reset 缺 confirm 必须 400");
    assert.equal(r.json.ok, false);

    r = await call(route, { op: "reset", confirm: true });
    assert.equal(r.code, 200);
    assert.equal(r.json.suite.recorded, 0);

    r = await call(route, { op: "record", id: "nope-99", verdict: "pass" });
    assert.equal(r.code, 400);

    r = await call(route, { op: "record", id: "net-01", verdict: "maybe" });
    assert.equal(r.code, 400);

    r = await call(route, null, "GET");
    assert.equal(r.code, 405);

    await web.dispose();
    await tick();
    assert.equal(routes.size, 0);
  } finally {
    process.env.DSH_HOME = prev;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
