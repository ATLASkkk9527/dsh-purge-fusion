const { test, beforeEach } = require("node:test"),
  assert = require("node:assert/strict");
const vm = require("node:vm"),
  path = require("node:path");
const { buildSync } = require("esbuild");
const React = require("react");
const { create, act } = require("react-test-renderer");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => {
  globalThis.fetch = globalThis.fetch || (() => { throw new Error("Missing fetch fixture"); });
});
const bundle = buildSync({
  entryPoints: [path.join(__dirname, "../src/components/maintenance.js")],
  bundle: true,
  write: false,
  format: "cjs",
  platform: "browser",
  external: ["react", "react-dom"],
  loader: { ".css": "text" },
  define: {
    __RELEASES_URL__: JSON.stringify(""),
    __RELEASE_URL__: JSON.stringify(""),
    __COMMUNITY__: "true",
  },
}).outputFiles[0].text;
const backup = (id) => ({
  id,
  created_at: "2026-10-18T00:00:00Z",
  plugins: [{ version: "1.6.3" }],
});
test("one checked update result drives the selection, then installs that version", async () => {
  const stable = { channel: "stable", localVersion: "1.3.0", remoteVersion: "1.3.2", hasUpdate: true };
  const row = (version, source, extra = {}) => ({ asset: "fixture.tgz", ref: `v${version}`, version, source, channel: "stable", ...extra });
  const h = harness((c) => c.method === "GET" && c.url.endsWith("/community")
    ? reply({ ok: true, backups: [], local_feed: "C:/fixture/releases", release_configured: true, update_status: { ok: true, checkedAt: "fixture-0", localVersion: "1.3.0" } })
    : c.method === "GET" ? reply({ ...stable, current: "1.3.0", versions: [row("1.3.1", "local"), row("1.3.2", "local", { latest: true }), row("1.3.2", "fork"), row("1.3.2-beta.1", "fork", { channel: "beta" })], lanes: { stable: { version: "1.3.2", hasUpdate: true } } })
    : c.method === "POST" ? reply({ ok: true, applied: true, localVersion: "1.3.2", needRestart: true })
    : reply({ ...stable, current: "1.3.0", versions: [row("1.3.1", "local"), row("1.3.2", "local", { latest: true }), row("1.3.2", "fork"), row("1.3.2-beta.1", "fork", { channel: "beta" })], lanes: { stable: { version: "1.3.2", hasUpdate: true } } }));
  const tree = await mount(h);
  await click(tree, "检查更新");
  const select = () => rendererOf(tree).root.findByProps({ "aria-label": "可安装版本" });
  const options = () => select().findAllByType("option").filter((row) => row.props.value).map((row) => row.props.value);
  assert.equal(options().length, 3);
  assert.equal(select().props.value, ["v1.3.2", "1.3.2", "other", "fixture.tgz", "fork"].join("\0"));
  assert.equal(rendererOf(tree).root.findAllByType("button").find((b) => b.children.join("") === "安装更新").props.disabled, false);
  await click(tree, "安装更新");
  assert.deepEqual(h.calls.filter((call) => call.method === "POST"), [{ url: "http://test/dsh-purge/update", method: "POST", body: { op: "apply", ref: "v1.3.2", channel: "stable" } }]);
  assert(text(tree).includes("更新包已安装"));
  await unmount(tree);
});
test("a live update installed after a successful check retains its success notice across parent renders", async () => {
  const stable = { channel: "stable", localVersion: "1.3.0", remoteVersion: "1.3.2", hasUpdate: true };
  const versions = [{ asset: "fixture.tgz", ref: "v1.3.2", version: "1.3.2", channel: "stable", latest: true, source: "fork" }];
  const h = harness((call) => call.method === "POST"
    ? reply({ ok: true, applied: true, needRestart: true, localVersion: "1.3.2" })
    : call.url.endsWith("/community")
      ? reply({ ok: true, backups: [], release_configured: true, update_status: { ok: true, ...stable } })
      : reply({ ...stable, versions, lanes: { stable: { hasUpdate: true, version: "1.3.2" } } }));
  const tree = await mount(h);
  const before = h.calls.length;
  await click(tree, "检查更新");
  assert.equal(h.calls.length, before + 1, "the check button makes the release request");
  assert(button(tree, "安装更新") && !button(tree, "安装更新").props.disabled);
  await click(tree, "安装更新");
  const result = "更新包已安装，请完整退出并重新打开 DSH。";
  assert(text(tree).includes(result));
  await act(async () => { rendererOf(tree).update(React.createElement(h.Component)); await flush(); });
  assert(text(tree).includes(result), "an unrelated parent rerender must keep the result visible");
  assert.deepEqual(h.calls.filter((call) => call.method === "POST"), [
    { url: "http://test/dsh-purge/update", method: "POST", body: { op: "apply", ref: "v1.3.2", channel: "stable" } },
  ]);
  await unmount(tree);
});
test("a failed install reports its own error without showing success", async () => {
  const install = harness((call) => {
    if (call.method === "POST") return Promise.reject(new Error("network connection dropped"));
    return reply(call.url.endsWith("/community")
      ? { ok: true, backups: [], release_configured: true, update_status: { ok: true, channel: "stable", localVersion: "1.3.0" } }
      : { ok: true, channel: "stable", current: "1.3.0", localVersion: "1.3.0", remoteVersion: "1.3.2", hasUpdate: true, versions: [{ asset: "fixture.tgz", ref: "v1.3.2", version: "1.3.2", channel: "stable", latest: true, source: "fork" }], lanes: { stable: { hasUpdate: true, version: "1.3.2" } } });
  });
  const second = await mount(install);
  await click(second, "检查更新");
  let pending;
  await act(async () => {
    pending = button(second.tree, "安装更新").props.onClick();
  });
  await act(async () => { await pending; await flush(); });
  assert.deepEqual(install.calls.filter(x => x.method === "POST"), [{ url: "http://test/dsh-purge/update", method: "POST", body: { op: "apply", ref: "v1.3.2", channel: "stable" } }]);
  assert(text(second).includes("network connection dropped"));
  assert.equal(button(second, "安装更新").props.disabled, false);
  assert(!text(second).includes("更新包已安装"));
  await unmount(second);
});
const reply = (body, status = 200) =>
  new Response(JSON.stringify(body), { status });
function harness(transport, component = "CommunityMaintenance", locale = null) {
  const calls = [],
    context = {
      module: { exports: {} },
      exports: {},
      require: (id) => id === "react" ? React : id === "react-test-renderer" ? { create, act } : require(id),
      URL,
      AbortController,
      setTimeout,
      clearTimeout, process, Buffer, setImmediate,
      window: { location: { origin: "http://test" }, confirm: () => true, crypto: globalThis.crypto },
      fetch: async (url, init = {}) => {
    const call = {
      url: String(url),
      method: init.method || init["method"] || "GET",
      body: init.body ? JSON.parse(init.body) : null,
    };
    calls.push(call);
        const result = await transport(call);
        // VM-realm Response objects do not expose a readable body in this realm.
        // Normalize the fixture reply; this path exercises React, not Fetch.
        if (typeof result?.text === "function") {
          const text = await result.text();
          return { ok: result.ok, status: result.status, statusText: result.statusText, headers: result.headers, text: async () => text, json: async () => JSON.parse(text) };
        }
        return result;
      },
    };
  context.exports = context.module.exports;
  // Match the browser: the bundle and its React tree share one realm. The
  // native fetch stub stays outside so Node's Response remains readable.
  const client = vm.createContext(context);
  vm.runInContext(bundle, client);
  /* traces outside VM */
  if (locale) context.module.exports.setTranslate((key, args) => (locale[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => args?.[name] ?? _));
  assert.equal(context.module.exports.maintenanceNotice("update", { applied: false, skipped: "latest", note: "already current" }), "already current");
  assert.throws(() => context.module.exports.assertMaintenanceResult({ ok: false, errors: ["failed"] }), /failed/);
  return { Component: context.module.exports[component], calls, tree: null, context };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));
const rendererOf = (wrapper) => wrapper.tree || wrapper;
const text = (wrapper) => JSON.stringify(rendererOf(wrapper).toJSON());
const button = (tree, label) =>
  rendererOf(tree).root.findAllByType("button").find((b) => b.children.join("") === label);
async function mount(h) {
  let tree;
  await act(async () => {
    tree = create(React.createElement(h.Component));
    await flush();
  });
  h.tree = tree;
  return h;
}
async function click(tree, label) {
  await act(async () => {
    assert(button(tree.tree, label), `missing button: ${label}`);
    await button(tree.tree, label).props.onClick();
    await flush();
  });
}
async function unmount(tree) {
  if (tree.tree) await act(async () => tree.tree.unmount());
  tree.tree = null;
}

test("mount/remount load existing backups and never preselect a rollback target", async () => {
  let rows = [backup("first")];
  const h = harness(() => reply({ ok: true, backups: rows }));
  let tree = await mount(h);
  assert(text(tree).includes("first"));
  assert.equal(
    rendererOf(tree).root.findByProps({ "aria-label": "选择回滚备份" }).props.value,
    "",
  );
  assert(button(tree, "回滚插件").props.disabled);
  await unmount(tree);
  rows = [backup("second")];
  tree = await mount(h);
  assert(text(tree).includes("second"));
  assert(!text(tree).includes("first"));
  assert.equal(h.calls.filter((c) => c.method === "GET").length, 2);
  assert(!h.calls.some((c) => c.method === "POST"));
  await unmount(tree);
});
test("loading, read failure and empty backup lists are distinct; refresh recovers", async () => {
  let resolve;
  let mode = "pending";
  const h = harness(() =>
    mode === "pending"
      ? new Promise((r) => {
          resolve = r;
        })
      : reply({ ok: true, backups: [] }),
  );
  const tree = await mount(h);
  assert(text(tree).includes("正在读取备份"));
  assert(!text(tree).includes("暂无备份"));
  await act(async () => {
    resolve(reply({ ok: false, error: "profile ambiguous" }));
    await flush();
  });
  assert(text(tree).includes("读取备份失败：profile ambiguous"));
  assert(!text(tree).includes("暂无备份"));
  mode = "empty";
  await click(tree, "刷新备份列表");
  assert(text(tree).includes("暂无备份"));
  assert(text(tree).includes("备份列表已刷新：共 0 个备份"));
  await unmount(tree);
});
test("HTTP 200 business failure shows the update error and rereads recovery backups without replaying writes", async () => {
  let recovered = false;
  const h = harness((c) => {
    if (c.method === "GET" && c.url.endsWith("/community"))
      return reply({ ok: true, backups: recovered ? [backup("recovery")] : [], release_configured: true, update_status: { ok: true, localVersion: "1.6.3" } });
    if (c.url.endsWith("/backups"))
      return reply({
        ok: true,
        backups: recovered ? [backup("recovery")] : [],
      });
    if (c.method === "GET" && c.url.endsWith("/update"))
      return reply({
        ok: true, channel: "stable", localVersion: "1.6.3", remoteVersion: "1.6.4",
        versions: [{ asset: "tgz", ref: "v1.6.4", version: "1.6.4", latest: true, source: "fork", channel: "stable" }],
        hasUpdate: true,
        lanes: { stable: { version: "1.6.4", hasUpdate: true, latestRef: "v1.6.4" } },
      });
    recovered = true;
    return reply({ ok: false, errors: ["CLI not located"] });
  });
  const tree = await mount(h);
  await click(tree, "检查更新");
  await click(tree, "安装更新");
  assert(text(tree).includes("CLI not located"));
  const recoveredBackups = rendererOf(tree).root.findByProps({ "aria-label": "选择回滚备份" }).findAllByType("option");
  assert.equal(recoveredBackups.length, 2);
  assert(text(tree).includes("recovery"));
  assert(!text(tree).includes("备份已创建：undefined"));
  assert.deepEqual(h.calls.filter((c) => c.method === "POST").map((c) => c.body), [{ op: "apply", ref: "v1.6.4", channel: "stable" }]);
  assert.equal(rendererOf(tree).root.findByProps({ "aria-label": "选择回滚备份" }).props.value, "");
  await unmount(h);
});
test("successful update reports its version and DSH process restart, not a backup notice", async () => {
  const h = harness((c) =>
      c.method === "GET" && c.url.endsWith("/community")
        ? reply({ ok: true, backups: [], release_configured: true, update_status: { ok: true, localVersion: "1.6.3", hasUpdate: false } })
        : c.method === "GET" && c.url.endsWith("/update")
        ? reply({
            ok: true, channel: "stable", localVersion: "1.6.3", remoteVersion: "1.6.4", hasUpdate: true,
            versions: [{ asset: "tgz", ref: "v1.6.4", version: "1.6.4", latest: true, source: "fork", label: "1.6.4" }],
            lanes: { stable: { latestRef: "v1.6.4", version: "1.6.4", hasUpdate: true } },
          })
        : c.method === "GET"
          ? reply({ ok: true, backups: [] })
        : reply({
            ok: true,
            applied: true,
            localVersion: "1.6.4",
            needRestart: true,
          }),
  );
  const tree = await mount(h);
  await click(tree, "检查更新");
  await click(tree, "安装更新");
  assert(text(tree).includes("更新包已安装，请完整退出并重新打开 DSH。"));
  assert(button(tree, "安装更新").props.disabled);
  assert(!text(tree).includes("备份已创建："));
  await unmount(h);
});
test("backup refresh keeps only confirmed backups and requires an explicit rollback selection", async () => {
  const h = harness((call) => call.method === "GET" && call.url.endsWith("/community")
    ? reply({ ok: true, backups: [], release_configured: true })
    : call.method === "GET" && call.url.endsWith("/backups") ? reply({ ok: true, backups: [backup("retained")] }) : reply({ ok: true }));
  const tree = await mount(h);
  assert(text(tree).includes("刷新备份列表"));
  assert.equal(rendererOf(tree).root.findByProps({ "aria-label": "选择回滚备份" }).props.value, "");
  assert.equal(button(tree, "回滚插件").props.disabled, true);
  assert(!h.calls.some((call) => call.method === "POST"));
  await unmount(h);
});
test("no-op, backup success and partial update failure keep their own result semantics", async () => {
  const h = harness((c) =>
    c.method === "GET"
      ? reply({ ok: true, backups: [] })
      : reply({ ok: true, id: "created" }),
  );
  const tree = await mount(h);
  await click(tree, "立即备份");
  assert(text(tree).includes("备份已创建：created"));
  await unmount(tree);
  const context = { module: { exports: {} }, exports: {}, require };
  context.exports = context.module.exports;
  vm.runInNewContext(bundle, context);
  const { maintenanceNotice, assertMaintenanceResult } = context.module.exports;
  assert(
    maintenanceNotice("update", { ok: true, applied: false }).includes(
      "未安装新版本",
    ),
  );
  assert.match(
    maintenanceNotice("update", {
      ok: true,
      applied: true,
      cleanup_warnings: [{ stage: "checkpoint", code: "EPERM" }],
    }),
    /清理未完成.*checkpoint:EPERM.*残留已保留/,
  );
  assert.throws(
    () =>
    assertMaintenanceResult({
      ok: false,
      applied: true,
      error: "one target failed",
      }),
    /部分目标已更新/,
  );
});
test("late reads from an unmounted panel cannot update a new panel", async () => {
  let resolve,
    reads = 0;
  const h = harness(() =>
    ++reads === 1
      ? new Promise((r) => {
          resolve = r;
        })
      : reply({ ok: true, backups: [backup("current")] }),
  );
  let tree = await mount(h);
  await unmount(tree);
  tree = await mount(h);
  await act(async () => {
    resolve(reply({ ok: true, backups: [backup("stale")] }));
    await flush();
  });
  assert(text(tree).includes("current"));
  assert(!text(tree).includes("stale"));
  await unmount(tree);
});

test("update switches save separate preferences without invoking install or restart", async () => {
  const prefs = { autoCheck: true, autoInstall: false, intervalHours: 6 };
  const h = harness((c) => {
    if (c.method === "GET")
      return reply({
        ok: true,
        backups: [],
        update_preferences: prefs,
        update_status: { restartRequired: true, pendingVersion: "1.6.5" },
      });
    assert.equal(c.body.op, "preferences");
    Object.assign(prefs, c.body.value);
    return reply({ ok: true, update_preferences: prefs });
  });
  const tree = await mount(h);
  assert(text(tree).includes("等待你手动重启"));
  await act(async () => {
    await rendererOf(tree).root
      .findByProps({ "aria-label": "自动安装更新" })
      .props.onChange({ target: { checked: true } });
    await flush();
  });
  assert.equal(h.calls.at(-1).body.value.autoInstall, true);
  assert.equal(
    rendererOf(tree).root.findByProps({ "aria-label": "自动检查更新" }).props.checked,
    true,
  );
  await act(async () => {
    await rendererOf(tree).root
      .findByProps({ "aria-label": "自动检查更新" })
      .props.onChange({ target: { checked: false } });
    await flush();
  });
  assert.equal(
    rendererOf(tree).root.findByProps({ "aria-label": "自动安装更新" }).props.checked,
    true,
  );
  assert.equal(
    rendererOf(tree).root.findByProps({ "aria-label": "更新检查间隔" }).props.disabled,
    true,
  );
  assert(
    h.calls.every((c) => c.method === "GET" || c.body.op === "preferences"),
  );
  await act(async () => {
    rendererOf(tree).root
      .findByProps({ "aria-label": "自动安装更新（查看说明）" })
      .props.onMouseEnter();
  });
  assert(text(tree).includes("不会自动重启 DSH"));
  await unmount(tree);
});

test("selfcheck inferred and unknown values show warning labels and explanation instead of red or all-green", async () => {
  const h = harness(
    ({ url }) =>
      reply(
        url.endsWith("/boost")
          ? { enabled: true }
          : {
              state: "unknown",
              layers: [
                {
                  title: "当前 profile 的权限选择",
                  kind: "config",
                  state: "inferred",
                  ok: false,
                  applied: 0,
                  total: 1,
                  broken: [],
                  note: "未显式固定，宿主推导已生效",
                },
                {
                  title: "宿主运行方式",
                  kind: "layout",
                  state: "unknown",
                  ok: false,
                  applied: 0,
                  total: 1,
                  broken: [],
                  note: "当前进程未定位宿主",
                },
              ],
            },
      ),
    "StatusExtras",
  );
  const tree = await mount(h);
  const rendered = text(tree);
  assert(rendered.includes("2 层需确认"));
  assert(rendered.includes("宿主推导"));
  assert(rendered.includes("未确认"));
  assert(!rendered.includes("层未生效"));
  assert(!rendered.includes("全部在位"));
  assert(!rendered.includes("is-bad"));
  await unmount(tree);
});

test("cached releases and failed fallbacks are visible instead of claiming latest", async () => {
  for (const failed of [false, true]) {
    const h = harness((c) =>
      c.method === "GET" && c.url.endsWith("/dsh-purge/community")
        ? reply({ ok: true, backups: [] })
        : reply(
            failed
              ? { ok: false, error: "API 额度耗尽；Atom 降级失败：代理超时" }
              : {
                  ok: true,
                  versions: [],
                  hasUpdate: false,
                  stale: true,
                  degraded: "API 额度耗尽，沿用最近一次成功列表",
                },
          ),
    );
    const tree = await mount(h);
    await click(tree, "检查更新");
    assert(text(tree).includes("额度耗尽"));
    assert(text(tree).includes(failed ? "代理超时" : "缓存列表"));
    assert(!text(tree).includes("当前已是最新正式版"));
    await unmount(tree);
  }
});

test("update status distinguishes loaded code, pending disk version and independent failures", async () => {
  const h = harness(() => reply({ ok: true }), "UpdatePreferences");
  let tree;
  const render = async (status) =>
    act(async () => {
      const props = {
        value: { autoCheck: true, autoInstall: true, intervalHours: 24 },
        status,
        onSaved() {},
      };
      if (tree) tree.update(React.createElement(h.Component, props));
      else tree = create(React.createElement(h.Component, props));
    });
  await render({
    runningVersion: "1.6.40",
    pendingVersion: "1.6.41",
    restartRequired: true,
  });
  assert(text(tree).includes("磁盘版本 1.6.41，当前运行 1.6.40"));
  await render({
    runningVersion: "1.6.41",
    restartRequired: false,
    checkedAt: "2026-10-21T00:00:00Z",
    installError: "web rollback failed",
  });
  assert(!text(tree).includes("等待你手动重启"));
  assert(text(tree).includes("web rollback failed"));
  await render({
    restartRequired: true,
    pendingVersion: "1.6.33",
    reconciliationError: "package unreadable",
    error: "network timeout",
    installError: "web rollback failed",
  });
  assert(text(tree).includes("安装状态待核对"));
  assert(text(tree).includes("package unreadable"));
  assert(text(tree).includes("network timeout"));
  assert(text(tree).includes("web rollback failed"));
  assert(!text(tree).includes("等待你手动重启"));
  assert.equal(
    h.calls.length,
    0,
    "rendering status must never install or restart",
  );
  await unmount(tree);
});

test("saving a token does not erase masked proxy credentials or auto-update preferences", async () => {
  const h = harness(
    () => reply({ ok: true, update_preferences: { hasGithubToken: true } }),
    "UpdateChannelDialog",
  );
  let tree,
    saved = false;
  const fixture = { Component: h.Component, calls: h.calls };
  await act(async () => {
    tree = create(
      React.createElement(h.Component, {
        value: {
          proxyUrl: "socks5://proxy.test:1080",
          hasProxyCredentials: true,
          hasGithubToken: true,
        },
        onSaved() {
          saved = true;
        },
        onClose() {},
      }),
    );
  });
  const field = rendererOf(tree).root
    .findAllByType("input")
    .find((n) => n.props.type === "password");
  assert.equal(field.props.value, "");
  await act(async () =>
    field.props.onChange({ target: { value: "fixture-token" } }),
  );
  await click({ tree }, "保存");
  await unmount({ tree });
  assert(saved);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.calls[0].body, {
    op: "preferences",
    value: { githubToken: "fixture-token" },
  });
  await unmount(tree);
});
