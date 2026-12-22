import { h, useEffect, useLayoutEffect, useRef, useState } from "../shared/react.js";
import { apiJson } from "../api/client.js";
import { Btn, HelpTip } from "./primitives.js";
import { useT } from "../shared/locale.js";

const channelRows = (info) =>
  Array.from(info?.versions || []).filter((item) => item?.version && item.ref && (item.channel || "stable") === "stable");
export const identity = (item) =>
  item ? [item.ref, item.version, item.latest ? "latest" : "other", item.asset, item.source].join("\0") : "";
const running = (info, version) => info?.localVersion || info?.runningVersion || version || "";
export function equal(a, b) {
  return String(a || "").replace(/^v/i, "") === String(b || "").replace(/^v/i, "");
}
export function allowedSelection(selected, targetRef, current, latestRef) {
  if (!selected || equal(selected.version, current) || /^local-/.test(selected.ref || "")) return false;
  return !targetRef || (selected.ref === targetRef && (!latestRef || selected.ref === latestRef || (!selected.latest && !selected.source)));
}

/** One set of update controls, used in both the Purge page and plugin settings. */
export function UpdateControls({ info, version, busy, onChecked, onCheckedStart, onCheckedEnd, onInstall, onChannel }) {
  const t = useT();
  const label = (key, value, values = {}) => {
    const hit = t(key);
    if (!hit || hit === key) return value;
    if (!Object.keys(values).length) return hit;
    return Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), hit);
  };
  const [pick, setPick] = useState("");
  const [notice, setNotice] = useState(null);
  const [checking, setChecking] = useState(false);
  const lock = useRef(false);
  const live = useRef(true);
  const mountedRef = useRef(true);
  const operationCleanup = useRef(null);
  useEffect(() => {
    live.current = true;
    mountedRef.current = true;
    return () => {
      live.current = false;
      mountedRef.current = false;
      operationCleanup.current?.();
      operationCleanup.current = null;
      lock.current = false;
    };
  }, []);
  const rows = (info?.channel || "stable") === "stable" ? channelRows(info) : [];
  const current = running(info, version);
  const picked = pick ? rows.find((item) => identity(item) === pick) : null;
  const remote = (info?.channel || "stable") === "stable" ? info?.lanes?.stable?.version || info?.remoteVersion || info?.remote_version || info?.latestVersion || "" : "";
  const hasNew = (info?.channel || "stable") === "stable" && Boolean(info?.lanes?.stable?.hasUpdate || info?.hasUpdate);
  const beta = Boolean(info?.channel) && info.channel !== "stable";
  const canCheck = Boolean(info && info.configured !== false) && !busy;
  const localFeed = Boolean(info?.localFeed);
  const targetRef = hasNew && !localFeed ? info?.lanes?.stable?.latestRef || info?.lanes?.stable?.ref || "" : "";
  const latest = targetRef ? rows.find((item) => item.ref === targetRef) : rows.find((item) => item.version === remote && !item.latest) || rows.find((item) => item.latest) || rows.find((item) => item.version === remote) || rows[0];
  const selected = picked || (hasNew ? latest : null);
  const selectedCurrent = Boolean(selected && current && equal(selected.version, current));
  const missingTarget = Boolean(targetRef && !latest);
  const available = Boolean(canCheck && selected && (!localFeed || selected.asset) && !selectedCurrent && !missingTarget);
  const primaryAction = available ? "install" : "check";
  const usable = rows.length > 0 && !checking;
  const rowIds = rows.map(identity).join("|");

  // A fresh public result supersedes any locally chosen offline item. Do not
  // silently feed a pinned/source-selected row into the next offline action.
  useLayoutEffect(() => {
    setPick("");
  }, [info?.checkedAt, info?.localFeed]);
  useEffect(() => { setNotice(null); }, [info?.localFeed]);
  // If a parent publishes the result before a fetch completes, never keep the
  // old row selected under a newly arrived public status.
  useLayoutEffect(() => {
    if (!pick) return;
    if (!allowedSelection(picked, targetRef, current, info?.lanes?.stable?.latestRef) && !(picked && info?.lanes?.stable?.hasUpdate === false)) setPick("");
  }, [pick, rowIds]);

  async function check() {
    if (lock.current || (onCheckedStart && !onCheckedStart())) return;
    lock.current = true;
    const fromBeta = beta;
    const fromLocal = localFeed;
    setChecking(true);
    setNotice({ tone: "neutral", text: label("update.checking", "正在检查更新…") });
    try {
      const result = await apiJson("/dsh-purge/update");
      if (!live.current || !mountedRef.current) return;
      onChecked?.(result);
      if (!result?.ok) {
        setNotice({ tone: "error", text: result?.error || label("update.listError", "检查更新失败，请稍后重试。") });
        return;
      }
      const clean = (result.channel || "stable") === "stable" ? channelRows(result) : [];
      const choose = result.lanes?.stable?.latestRef || result.lanes?.stable?.ref || "";
      const candidate = result.channel !== "beta" && result.hasUpdate && !result.localFeed && clean.length ? clean.find((row) => row.ref === choose && !row.latest) : null;
      setNotice(result.error || result.degraded || result.stale
        ? { tone: result.error ? "error" : "warning", text: result.error || (result.degraded ? [result.degraded, result.stale ? "当前显示缓存列表，请稍后重试。" : ""].filter(Boolean).join("；") : "当前显示缓存列表，请稍后重试。") }
        : { tone: result.stale ? "warning" : "ok", text: result.configured === false ? "尚未配置更新源。" : fromBeta || (result.channel || "stable") !== "stable" ? "已切换到测试通道，请检查测试通道。" : (result.localFeed || fromLocal) ? (result.localFeed ? "当前使用离线更新源。" : "已退出离线更新源，当前使用发布通道。") : result.hasUpdate
          ? `发现新版本 v${running(result, version)}`
          : (clean.length || result.remoteVersion) && (result.lanes?.stable?.hasUpdate === false || result.hasUpdate === false)
            ? clean.some((item) => item.current) ? `当前已是最新 v${running(result, version)}` : running(result, version) && result.remoteVersion && equal(running(result, version), result.remoteVersion) ? `当前已是最新 v${running(result, version)}` : `检查结果：正式通道 v${running(result, version)}（本机 v${current || "未知"}）`
            : "未发现可用更新包" });
      if (candidate && running(result, version) && equal(candidate.version, running(result, version))) setPick((old) => old || identity(candidate));
    } catch (error) {
      if (mountedRef.current) setNotice({ tone: "error", text: error?.message || String(error) });
    } finally {
      lock.current = false;
      if (mountedRef.current) {
        setChecking(false);
        onCheckedEnd?.();
      }
    }
  }

  async function install() {
    if (!available || busy || lock.current) return;
    if (!window.confirm(label("update.confirmInstall", `安装 v${selected.latest ? selected.version : selected.ref}？将使用校验后的更新包，安装完成需要手动重启 DSH。继续？`)))
      return;
    if (onCheckedStart && !onCheckedStart()) return;
    lock.current = true;
      operationCleanup.current = onCheckedEnd;
    setChecking(true);
    setNotice({ tone: "neutral", text: label("update.applying", "正在安装更新包…") });
    try {
      const keep = identity(selected);
      const result = await onInstall(selected, info?.channel);
      if (!mountedRef.current) return;
      if (result?.ok === false) throw new Error(result.error || result.warning || result.errors?.join("；") || "更新包没有安装完成");
      if (result?.applied === false) {
        if (result.skipped === "current" || result.skipped === "latest") {
          setPick(keep);
          setNotice({ tone: "ok", text: label("update.installedAlready", "所选版本已安装。") });
          return;
        }
        throw new Error(result.warning || "未应用到当前安装，请查看更新记录。");
      }
      setPick("");
      if (result?.cleanup_warnings?.length) {
        setNotice({ tone: "warning", text: "更新已安装，但部分清理未完成：" + result.cleanup_warnings.map((w) => `${w.stage}:${w.code}`).join("；") + "。残留已保留，请手动退出并重新打开 DSH。" });
        return;
      }
      if (result?.appliedToRunningInstall === false) {
        setNotice({ tone: "warning", text: result.note || result.warning || "更新已准备，尚未替换正在运行的实例。请完整退出并重新打开 DSH，再检查当前版本。" });
        return;
      }
      setNotice({ tone: result?.warning ? "warning" : "ok", text: result?.needRestart || result?.applied || result?.restartRequired
        ? label("update.installedRestart", "更新包已安装，请完整退出并重新打开 DSH。") + (result.warning ? ` ${result.warning}` : "")
        : result?.skipped === "latest" ? label("update.latest", "当前已是最新版本。")
          : result?.note || result?.warning || label("update.complete", "更新操作已完成；如版本未变，请重新检查更新。") });
    } catch (error) {
      if (mountedRef.current) setNotice({ tone: "error", text: error?.message || String(error) });
    } finally {
      lock.current = false;
      if (mountedRef.current) {
        setChecking(false);
        onCheckedEnd?.();
        operationCleanup.current = null;
      }
    }
  }

  async function switchChannel(channel) {
    if (channel === info?.channel || lock.current || checking) return;
    const channelName = channel === "beta" ? "测试版（上游 beta）" : "正式版";
    if (!window.confirm(label("update.confirmChannel", `切换到${channelName}？`))) return;
    if (!onCheckedStart?.()) return;
    lock.current = true;
    operationCleanup.current = onCheckedEnd;
    setChecking(true);
    setNotice({ tone: "neutral", text: label("update.switching", "正在切换更新通道…") });
    try {
      const result = await onChannel?.(channel);
      if (!mountedRef.current) return;
      if (result?.ok === false) throw new Error(result.error || "更新通道没有切换成功");
      setNotice({ tone: result?.warning ? "warning" : "ok", text: "更新通道已切换。" + (result?.warning ? ` ${result.warning}` : "") });
    } catch (error) {
      if (mountedRef.current) setNotice({ tone: "error", text: error?.message || String(error) });
    } finally {
      lock.current = false;
      if (mountedRef.current) {
        setChecking(false);
        onCheckedEnd?.();
        operationCleanup.current = null;
      }
    }
  }

  return h(
    "div",
    { className: "dshpp-update-center", "aria-label": "版本更新" },
    h("p", { className: "dshpp-update-version" },
      label("update.current", "当前版本"), " ", h("b", null, current ? (/^v/i.test(current) ? current : `v${current}`) : "—"),
      canCheck && remote ? h("span", { "aria-hidden": true }, " · ") : null,
      canCheck && remote ? h("span", null, hasNew ? label("update.latestVersion", `最新版本 v${remote}`) : info?.lanes?.stable?.hasUpdate === false || info?.hasUpdate === false ? label("update.latestShort", "正式版已是最新", { version: remote }) : label("update.checkedVersion", "上次检查到此版本")) : null),
    h(
      "div",
      { className: "dshpp-update-controls dshpp-row" },
      h("label", { className: "dshpp-update-picker" },
        h("span", null, label("update.pick", "可安装版本")),
        h("select", {
          className: "dshpp-field dshpp-ver",
          "aria-label": label("update.pick", "可安装版本"),
          disabled: busy || checking || !usable,
          value: available ? identity(selected) : "",
          onChange: (event) => setPick(rows.some((row) => identity(row) === event.target.value) ? event.target.value : ""),
        },
        h("option", { value: "" }, rows.length ? (missingTarget ? label("update.recheck", "有新版本，请重新检查版本") : beta ? label("update.betaChecked", "已切换到测试通道，请检查测试通道") : hasNew && latest ? label("update.available", `有更新 · v${latest.version}`, { remote: latest.version, local: current }) + (latest.asset ? " · " + label("update.package", "正式包") : " · " + label("update.unverified", "待校验")) : hasNew ? label("update.recheck", "有新版本，请重新检查版本") : rows.some((row) => row.asset) ? (picked ? label("update.choose", "请选择可安装的版本") : label("update.history", "选择历史版本或重新检查")) : label("update.infoOnly", "仅显示版本信息，尚无发行包")) : localFeed ? label("update.empty", "当前本地源没有更新包") : label("update.wait", "检查后选择版本")),
        rows.map((item) => {
          const ver = item.latest ? item.version : item.ref;
          const suffix = rows.some((other) => other.source !== item.source && other.version === item.version) ? ` · ${item.source === "local" ? "离线包" : "在线包"}` : "";
          return h("option", { key: identity(item), value: identity(item), disabled: !item.asset }, `${/^v/i.test(ver) ? ver : `v${ver}`}${item.current ? " · 当前" : item.latest && available ? " · 最新" : ""}${suffix}${!item.asset ? " · 无更新包" : ""}`);
        }),
      ), picked ? h("span", {className:"dshpp-update-picked", key:identity(picked), "aria-hidden": true}, `当前选择：v${picked.version}`) : null),
      h(Btn, { onClick: check, disabled: busy || checking || !canCheck, kind: primaryAction === "check" ? "primary" : undefined }, checking ? label("update.working", "处理中…") : label("update.check", "检查更新")),
      h(Btn, { kind: available ? "primary" : undefined, onClick: install, disabled: busy || checking || !available || selectedCurrent }, hasNew && !missingTarget ? label("update.install", "安装更新") : label("update.installPick", "安装所选版本")),
      canCheck && !beta ? h(Btn, {
        tiny: true,
        kind: "ghost",
        disabled: busy || checking,
        title: "上游测试分支与正式版分开管理，仅在使用 beta 通道时更新。",
        onClick: () => switchChannel("beta"),
      }, label("update.beta", "切换测试通道")) : null,
    ),
    h("p", { className: "dshpp-update-meta" },
      localFeed
        ? localFeed && info.localFeedPath ? label("update.localFeed", `离线更新源：${info.localFeedPath}`) : label("update.localFeed", "当前使用离线更新源，仅列出其中的正式更新包。")
        : info?.configured === false ? "更新发布源尚未配置。"
          : remote ? `正式通道${hasNew ? "有更新" : "已是最新"} · v${remote}` : "检查后可查看正式版本。",
      info ? h(HelpTip, { title: "更新包来源与操作范围" }, localFeed
        ? "本次检查只读取本地正式包，不联网查询 GitHub 或测试版，也不自动删除、替换或移除本地源中的文件。测试版由上游分支单独管理，使用隔离目录，不替换当前正式版。"
        : "正式更新检查发布通道；测试版由上游 beta 分支单独管理，使用隔离目录，不替换当前正式版。安装完成后完整退出并重开 DSH；回滚与备份见本机备份。") : null,
    ),
    notice ? h("p", { className: "dshpp-update-notice" + (notice.tone === "ok" ? " is-ok" : notice.tone === "error" ? " is-error" : notice.tone === "warning" ? " is-warning" : ""), role: notice.tone === "error" ? "alert" : "status" }, notice.text) : null,
  );
}
