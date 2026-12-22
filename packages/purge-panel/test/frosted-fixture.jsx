import React from "react";
import { createRoot as mountReact } from "react-dom/client";
import { PurgePage } from "../src/components/page.js";
import { SettingsRoot } from "../src/components/settings-shell.js";
import { AuthGate } from "../src/components/auth.js";
import { WelcomeNotice } from "../src/components/welcome.js";
import { PanelOverlays } from "../src/entry.js";
import { setDock } from "../src/state/dock.js";
import { zh, en, setTranslate } from "../src/shared/locale.js";

const fixtureText = { ...zh, ...en };
const translations = (key) => (fixtureText[key] ?? key).replace(/\{(\w+)\}/g, (all, k) => fixtureText[k] ?? all);

const createRoot = (container) => mountReact(container, { onUncaughtError: (e) => console.error("fixture render failed:", e) });
export function mount(surface, language) {
  setTranslate((key, args) => {
    const value = (language === "en" ? en : zh)[key] ?? (zh[key] ?? key);
    return typeof value === "string"
      ? value.replace(/\{(\w+)\}/g, (all, k) => String(args?.[k] ?? all))
      : value;
  });
  if (surface === "auth" || surface === "welcome") {
    // The production overlay uses a root sibling to the panel, with the shared CSS.
    // Open the gate and reset only this isolated fixture's localStorage.
    const host = document.createElement("div");
    host.className = "dshpp-page dshpp-frosted";
    host.style.cssText = "position:fixed;inset:0;z-index:2;width:100%;height:100%;background:repeating-linear-gradient(47deg,#254b4e 0 22px,#6d563d 22px 42px,#34343b 42px 63px)";
    document.body.append(host);
    localStorage.clear();
    if (surface === "auth") { localStorage.setItem("dsh-purge-user-notice-v1", "1"); setDock({ authOpen: true, pending: "tab" }); }
    const root = createRoot(host);
    root.render(surface === "welcome" ? <WelcomeNotice /> : <PanelOverlays />);
    return root;
  }
  if (surface === "native") return createRoot(document.getElementById("fixture")).render(<>{document.getElementById("fixture").children.length === 0 ? <SettingsRoot t={translations} /> : null}</>);
  if (surface === "overlay") return createRoot(document.getElementById("fixture")).render(<main className="dshpp-page dshpp-frosted"><div style={{ margin: 20 }}>本地外观遮罩预览 / 面板内容</div></main>);
  // Page component uses real async reads only after the mock fetch handles each path.
  global.fetch = async (url) => {
    if (!String(url).includes("/dsh-purge/")) throw new Error("Preview intercepted a non-fixture request");
    const pathname = new URL(url).pathname;
    if (pathname === "/dsh-purge/community") return { ok: true, text: async () => JSON.stringify({ ok: true, version: "0.28.0", compatibility: { host_version: "0.3.0-rc.2", level: "qualified" } }) };
    if (pathname === "/dsh-purge/status") return { ok: true, text: async () => JSON.stringify({ ok: true, host_version: "0.3.0-rc.2", plugin_version: "0.28.0", patches_total: 83, patches_applied: 73, patches_total_all: 89, patches_na: 6, patches_pending: 10, patches_failed: 0, update: { available: false }, surface: "desktop", has_backup: true, patch_status: [] }) };
    if (pathname === "/dsh-purge/update") return { ok: true, text: async () => JSON.stringify({ versions: [], channel: "stable" }) };
    if (pathname === "/dsh-purge/override") return { ok: true, text: async () => JSON.stringify({ ok: true, content: "", defaultContent: "" }) };
    if (pathname === "/dsh-purge/backups") return { ok: true, text: async () => JSON.stringify({ ok: true, backups: [] }) };
    const status = { ok: true, host_version: "0.3.0-rc.2", plugin_version: "0.28.0", compatibility: { level: "qualified", host_version: "0.3.0-rc.2" }, surface: "desktop", patches_total: 83, patches_applied: 73, patches_total_all: 89, patches_na: 6, patches_pending: 10, patches_failed: 0, layout: {}, update: { available: false }, applied: false, host: { ok: true }, gate: { state: "ready" } };
    if (pathname.endsWith("/health")) return { ok: true, text: async () => JSON.stringify({ ok: true, host_matrix: { verified: true }, preset: { ok: false, error: "示例：宿主预设尚未就绪" }, prompt: { ok: true, findings: [] }, runtime: { ok: true, applicable: true } }) };
    if (pathname.endsWith("/refusal-stats")) return { ok: true, text: async () => JSON.stringify({ available: true, suite: { stale_count: 2, total: 109, passed: 74, counts: { basic: 8, advanced: 16, expert: 85 } } }) };
    return { ok: true, text: async () => JSON.stringify({ ok: false, error: "本地演示数据" }) };
  };
  return createRoot(document.getElementById("fixture")).render(<PurgePage />);
}
