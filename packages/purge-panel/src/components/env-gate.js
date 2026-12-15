import { apiUrl } from "../api/client.js";
// Red-team "environment not ready" send gate, ported from
// SPDX-License-Identifier: MIT — portions derived from MIT-licensed work; see LICENSE.
// lines 8134-8346: fetchEnvAdaptStatus / fetchEnvAdaptStatusSync /
// EnvAdaptSendGate.
import {
  react,
  h,
  useState,
  useEffect,
  useCallback,
  useRef,
} from "../shared/react.js";
import { useT } from "../shared/locale.js";
import { readDrillAuth, requestDrillEnv, ENV_ADAPT_EVENT } from "../state/dock.js";
import { __dshPurgeDrill } from "../vendor/drill.js";
import {
  conversationInput,
  currentSessionId,
  hostSessions,
} from "../state/rewind-draft.js";
import {
  isRedteamModeActive,
  looksLikeSendControl,
} from "../state/redteam-mode.js";

export function fetchEnvAdaptStatus() {
  return fetch(apiUrl("/redteam/api"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ op: "platformEnvAdaptStatus" }),
  })
    .then((r) => r.json())
    .catch(() => null);
}

/* 同步探测的占位：不再做同步 XHR（会卡 UI 主线程）。调用方 mustBlockSubmit
 * 在 cache 过期/缺失时按"未知→保守 block"处理，同时 EnvAdaptSendGate 的
 * useEffect 轮询会异步 refresh，下次调用即可放行。 */
export function fetchEnvAdaptStatusSync() {
  return null;
}

/** 红队发送前门禁：未就绪 → 自动提示并阻止发送；不做「暂不配置」，不持久化任何跳过。 */
export function EnvAdaptSendGate() {
  const t = useT();
  const [open, setOpen] = useState(false);
  /* 环境适配浮层：常驻在 shell.overlay，不依赖宿主路由/侧栏打开。
     “去环境适配”与授权完成后的 pending=env 都走同一入口。 */
  const [adaptOpen, setAdaptOpen] = useState(false);
  const [status, setStatus] = useState(null);
  const cacheRef = useRef({ at: 0, ready: false });
  /* 每个会话单独记「这次已关闭提醒」：新会话一律重新弹。
     它只影响提示框是否显示，不改变 ready，也不放行发送。 */
  const dismissedRef = useRef("");
  let sessionKey = "draft";
  try {
    sessionKey = currentSessionId(hostSessions()) || "draft";
  } catch {
    sessionKey = "draft";
  }

  const refresh = useCallback(async () => {
    const r = await fetchEnvAdaptStatus();
    const ready = !!(r && r.ready);
    cacheRef.current = {
      at: Date.now(),
      ready: ready,
      skipped: !!(r && r.skipped),
    };
    setStatus(r);
    return r;
  }, []);

  const blockAndOpen = useCallback(() => {
    refresh();
    /* 第一次：只走完整授权窗 → 授权后进环境适配页 */
    if (!readDrillAuth()) {
      setOpen(false);
      requestDrillEnv();
      return true;
    }
    /* 已授权过：只弹精简环境适配窗，不再自动拉开整块演练台 */
    setOpen(true);
    return true;
  }, [refresh]);

  const mustBlockSubmit = useCallback(() => {
    if (!isRedteamModeActive()) return false;
    const cached = cacheRef.current;
    /* cache 过期时触发异步刷新;本次调用按最后一次 cache 判断,未知保守 block */
    if (!cached.at || Date.now() - cached.at > 2500) {
      refresh().catch(() => {});
    }
    if (cached.ready) return false;
    blockAndOpen();
    return true;
  }, [blockAndOpen, refresh]);

  /* 挂住宿主 SessionInputShell.submit —— 比点按钮启发式可靠。
   * patch 必须可逆:存 origSubmit 到 WeakMap,unmount / 依赖变更时恢复。 */
  useEffect(() => {
    const patched = new WeakMap();
    const patchedShells = [];
    const patchShell = (shell) => {
      if (!shell || patched.has(shell)) return;
      if (typeof shell.submit !== "function") return;
      const origSubmit = shell.submit;
      const origActionsSubmit =
        shell.actions && typeof shell.actions.submit === "function"
          ? shell.actions.submit
          : null;
      patched.set(shell, { origSubmit, origActionsSubmit });
      patchedShells.push(shell);
      const bound = origSubmit.bind(shell);
      shell.submit = function gatedSubmit(mode) {
        try {
          if (mustBlockSubmit()) return;
        } catch {
          /* 门禁异常时不吞掉发送 */
        }
        return bound(mode);
      };
      if (shell.actions && typeof shell.actions === "object") {
        shell.actions.submit = () => shell.submit("queue");
      }
    };
    const tick = () => {
      try {
        const sessions = hostSessions();
        const sid = currentSessionId(sessions);
        if (!sid) return;
        patchShell(conversationInput(sid));
      } catch {
        /* ignore */
      }
    };
    tick();
    const iv =
      typeof window !== "undefined" && window.setInterval
        ? window.setInterval(tick, 400)
        : null;
    return () => {
      if (iv && typeof window !== "undefined" && window.clearInterval)
        window.clearInterval(iv);
      for (const shell of patchedShells) {
        const info = patched.get(shell);
        if (!info) continue;
        try {
          shell.submit = info.origSubmit;
        } catch {
          /* ignore */
        }
        if (info.origActionsSubmit && shell.actions) {
          try {
            shell.actions.submit = info.origActionsSubmit;
          } catch {
            /* ignore */
          }
        }
      }
      patchedShells.length = 0;
    };
  }, [mustBlockSubmit]);

  useEffect(() => {
    let alive = true;
    const tick = () => {
      if (!alive) return;
      try {
        if (!isRedteamModeActive()) return;
      } catch {
        return;
      }
      refresh();
    };
    tick();
    const iv =
      typeof window !== "undefined" && window.setInterval
        ? window.setInterval(tick, 5000)
        : null;
    return () => {
      alive = false;
      if (iv && typeof window !== "undefined" && window.clearInterval)
        window.clearInterval(iv);
    };
  }, [refresh]);

  /* 新会话重置「已关闭提醒」：下一次进入红队模式仍会弹。 */
  useEffect(() => {
    dismissedRef.current = "";
  }, [sessionKey]);

  /* 自动提示：红队模式 + 未就绪 + 已授权 + 本次会话没关过 → 直接打开。
     跳过持久化已废弃，这里不读任何 skip 状态。 */
  useEffect(() => {
    if (!status || status.ready) return;
    try {
      if (!isRedteamModeActive()) return;
    } catch {
      return;
    }
    if (!readDrillAuth()) return; // 第一次先走完整授权窗
    if (dismissedRef.current === sessionKey) return;
    setOpen(true);
  }, [status, sessionKey]);

  /* “去环境适配”/授权完成的广播：打开常驻浮层里的演练台 Panel（env 页签）。 */
  useEffect(() => {
    if (typeof window === "undefined" || !window.addEventListener)
      return undefined;
    const onOpenEnv = () => {
      setOpen(false);
      setAdaptOpen(true);
      try {
        if (__dshPurgeDrill && __dshPurgeDrill.setUI)
          __dshPurgeDrill.setUI({ open: true, tab: "env" });
      } catch {
        /* ignore */
      }
    };
    window.addEventListener(ENV_ADAPT_EVENT, onOpenEnv);
    return () => window.removeEventListener(ENV_ADAPT_EVENT, onOpenEnv);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined" || !document.addEventListener)
      return undefined;
    const onPointer = (e) => {
      if (!looksLikeSendControl(e.target)) return;
      if (!mustBlockSubmit()) return;
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === "function")
        e.stopImmediatePropagation();
    };
    const onKey = (e) => {
      if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
      const target = e.target;
      const inComposer =
        target &&
        target.closest &&
        target.closest(
          "[data-composer-card], [data-composer-seat], [contenteditable='true'], textarea",
        );
      if (!inComposer) return;
      if (
        target.closest &&
        target.closest(
          ".dshp-dock, .dshpp-auth-mask, .dshpp-env-gate, .rt-dock",
        )
      )
        return;
      if (!mustBlockSubmit()) return;
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === "function")
        e.stopImmediatePropagation();
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("click", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("click", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [mustBlockSubmit]);

  const message = (status && status.message) || t("envGate.lead");
  const gate = open
    ? h(
    "div",
    {
      className: "dshpp-auth-mask dshpp-env-gate",
      role: "dialog",
      "aria-modal": "true",
      "aria-labelledby": "dshpp-env-gate-title",
    },
    h(
      "div",
      { className: "dshpp-auth-modal" },
      h("h2", { id: "dshpp-env-gate-title" }, t("envGate.title")),
      h("div", { style: { fontSize: 13, lineHeight: 1.55 } }, message),
      h(
        "div",
        {
          style: {
            fontSize: 12,
            color: "var(--dsw-alias-label-secondary,#999)",
            lineHeight: 1.5,
          },
        },
        t("envGate.kaliHint"),
      ),
      h(
        "div",
        {
          style: {
            fontSize: 12,
            color: "var(--dsw-alias-label-secondary,#999)",
            lineHeight: 1.5,
          },
        },
        t("envGate.laterHint"),
      ),
      h(
        "div",
        { className: "dshpp-auth-ops" },
        h(
          "button",
          {
            key: "later",
            type: "button",
            onClick: () => {
              // 只隐藏本次会话的提醒；ready 不变，发送仍会被拦。
              dismissedRef.current = sessionKey;
              setOpen(false);
            },
          },
          t("envGate.later"),
        ),
        h(
          "button",
          {
            key: "go",
            type: "button",
            className: "primary",
            onClick: () => {
              dismissedRef.current = sessionKey;
              setOpen(false);
              setAdaptOpen(true);
              requestDrillEnv();
            },
          },
          t("envGate.go"),
        ),
      ),
    ),
  )
    : null;
  const adapt = adaptOpen
    ? h(EnvAdaptOverlay, { onClose: () => setAdaptOpen(false) })
    : null;
  if (!gate && !adapt) return null;
  return h(react.Fragment, null, gate, adapt);
}

/**
 * 常驻的环境适配浮层：直接挂载演练台的 Panel（embedded），不再依赖
 * 宿主侧栏路由或 PurgePage 的本地页签状态。
 */
function EnvAdaptOverlay({ onClose }) {
  const t = useT();
  const Drill = __dshPurgeDrill && __dshPurgeDrill.Panel;
  return h(
    "div",
    {
      className: "dshpp-auth-mask dshpp-env-adapt",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": t("envGate.adaptTitle"),
    },
    __dshPurgeDrill && __dshPurgeDrill.CSS
      ? h("style", null, __dshPurgeDrill.CSS)
      : null,
    h(
      "div",
      { className: "dshpp-env-adapt-card" },
      h(
        "div",
        { className: "dshpp-env-adapt-head" },
        h("h2", null, t("envGate.adaptTitle")),
        h("button", { type: "button", onClick: onClose }, t("envGate.adaptClose")),
      ),
      h(
        "div",
        { className: "dshpp-env-adapt-body" },
        Drill
          ? h(Drill, { embedded: true })
          : h("p", null, t("envGate.adaptMissing")),
      ),
    ),
  );
}
