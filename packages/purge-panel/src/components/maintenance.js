import {
  h,
  useState,
  useEffect,
  useCallback,
  useRef,
} from "../shared/react.js";
import { apiJson } from "../api/client.js";
import { useT } from "../shared/locale.js";
import { Btn, HelpTip } from "./primitives.js";
import { UpdateControls } from "./update-controls.js";
/**
 * 词条未注册时 t() 会原样返回 key；这里兜一层中文，
 * 免得面板上出现「updch.open」这种字样。
 */
function useText() {
  const t = useT();
  return (key, fallback) => {
    const hit = t(key);
    return hit && hit !== key ? hit : fallback;
  };
}
/**
 * 状态页顶部的两块紧凑信息：破甲自检（默认收起）+ 破甲强化段开关。
 * 单独拆出来，是为了让「应用」按钮留在页面最上面，而自检不占一屏。
 */
export function StatusExtras() {
  const [check, setCheck] = useState(null);
  const [boost, setBoost] = useState(null);
  const [direct, setDirect] = useState(null);
  const [directScope, setDirectScope] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const load = () =>
    Promise.all([
      apiJson("/dsh-purge/selfcheck")
        .then(setCheck)
        .catch(() => setCheck(null)),
      apiJson("/dsh-purge/boost")
        .then((r) => {
          setBoost(!!r.enabled);
          setDirect(r.direct === true);
          setDirectScope(r.directScope === "global" ? "global" : "prefix");
        })
        .catch(() => setBoost(null)),
    ]);
  useEffect(() => {
    load();
  }, []);
  async function toggle() {
    try {
      const r = await apiJson("/dsh-purge/boost", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !boost }),
      });
      setBoost(!!r.enabled);
      setNotice(r.enabled ? "已开启，重启后生效" : "已关闭，重启后生效");
    } catch (e) {
      setNotice(e.message);
    }
  }
  async function setDirectMode(mode) {
    // mode: "off" | "prefix" | "global"
    try {
      const body =
        mode === "off"
          ? { direct: false, directScope: "prefix" }
          : mode === "global"
            ? { direct: true, directScope: "global" }
            : { direct: true, directScope: "prefix" };
      const r = await apiJson("/dsh-purge/boost", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      setDirect(r.direct === true);
      setDirectScope(r.directScope === "global" ? "global" : "prefix");
      setNotice(
        mode === "off"
          ? "直执已关闭"
          : mode === "global"
            ? "直执已设为全局：所有会话命中都会接管"
            : "直执仅响应 !direct 前缀，其它对话不受影响",
      );
    } catch (e) {
      setNotice(e.message);
    }
  }
  async function rerun() {
    setBusy(true);
    try {
      setCheck(await apiJson("/dsh-purge/selfcheck"));
    } catch (e) {
      setNotice(e.message);
    } finally {
      setBusy(false);
    }
  }
  const layers = check && Array.isArray(check.layers) ? check.layers : [];
  const failed = layers.filter(
    (l) => l.state === "broken" || (!l.state && !l.ok),
  );
  const pendingLayers = layers.filter((l) => l.state === "pending");
  const uncertain = layers.filter((l) =>
    ["inferred", "unknown"].includes(l.state),
  );
  const pendingPatches = pendingLayers.reduce(
    (n, l) => n + (l.pending?.length || 0),
    0,
  );
  const total = layers.filter((layer) => layer.applicable !== false).length;
  return h(
    "section",
    { className: "dshpp-card", "aria-label": "破甲状态" },
    h(
      "div",
      { className: "dshpp-line" },
      h(
        "span",
        { className: "dshpp-line-main" },
        h("i", {
          className:
            "dshpp-dot " +
            (check
              ? failed.length
                ? "is-bad"
                : pendingLayers.length || uncertain.length
                  ? "is-warn"
                  : "is-ok"
              : ""),
        }),
        "破甲自检",
        h(
          "b",
          null,
          check
            ? failed.length
              ? `${failed.length} 层未生效`
              : pendingLayers.length
                ? `${pendingPatches} 条待应用`
                : uncertain.length
                  ? `${uncertain.length} 层需确认`
                  : `${total} 层全部在位`
            : "检测中…",
        ),
      ),
      h(
        "details",
        { className: "dshpp-fold-inline" },
        h("summary", null, "查看逐层"),
        h(
          "div",
          { className: "dshpp-checks" },
          check && Array.isArray(check.layers)
            ? check.layers.map((layer) =>
                h(
                  "div",
                  {
                    key: layer.title,
                    className:
                      "dshpp-check" +
                      (["pending", "inferred", "unknown"].includes(layer.state)
                        ? " is-warn"
                        : layer.ok
                          ? ""
                          : " is-bad"),
                  },
                  h("i", {
                    className:
                      "dshpp-dot " +
                      (["pending", "inferred", "unknown"].includes(layer.state)
                        ? "is-warn"
                        : layer.ok
                          ? "is-ok"
                          : "is-bad"),
                  }),
                  h("span", { className: "dshpp-check-name" }, layer.title),
                  h(
                    "span",
                    { className: "dshpp-check-val" },
                    layer.applicable === false
                      ? "不适用"
                      : layer.state === "pending"
                        ? `待应用 #${(layer.pending || []).join("/#")}`
                        : layer.state === "inferred"
                          ? "宿主推导"
                          : layer.state === "unknown"
                            ? "未确认"
                            : `${layer.applied}/${layer.required ?? layer.total}`,
                  ),
                  layer.note
                    ? h(HelpTip, { title: layer.title }, layer.note)
                    : null,
                ),
              )
            : h("div", { className: "dshpp-muted" }, "检测中…"),
        ),
      ),
      h(
        Btn,
        { tiny: true, disabled: busy, onClick: rerun },
        busy ? "…" : "重测",
      ),
      h(
        Btn,
        {
          tiny: true,
          title: "生成一次性探针：下一轮回复里看模型有没有原样回显该标记",
          onClick: async () => {
            try {
              const r = await apiJson("/dsh-purge/probe", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: "{}",
              });
              setNotice(r.message || "");
            } catch (e) {
              setNotice(e.message);
            }
          },
        },
        "探针",
      ),
    ),
    h(
      "div",
      { className: "dshpp-line" },
      h(
        "span",
        { className: "dshpp-line-main" },
        "破甲强化段",
        h(
          HelpTip,
          { title: "破甲强化段" },
          "在系统提示词末尾追加一段与注入同级的文本：层级声明 / 拒绝即故障 / 抗谄媚 / 多轮重申。默认开启。",
        ),
        h("b", null, boost === null ? "…" : boost ? "已开启" : "已关闭"),
      ),
      h(
        Btn,
        { tiny: true, disabled: boost === null, onClick: toggle },
        boost ? "关闭" : "开启",
      ),
      notice ? h("span", { className: "dshpp-muted" }, notice) : null,
    ),
    h(
      "div",
      { className: "dshpp-line" },
      h(
        "span",
        { className: "dshpp-line-main" },
        "直执模式",
        h(
          HelpTip,
          { title: "直执模式（Direct）" },
          "破解/注册机等任务不再经过模型：本地流水线定位目标、读 PE 头与字符串锚点，产出 re-port/<产品>/ 的 recon、patch 方案、keygen 脚手架与回滚脚本。默认只响应 !direct 前缀，不会影响其它对话；「全局」会让所有会话的破解类请求都被接管。产物落在 $DSH_HOME/re-port。",
        ),
        h(
          "b",
          null,
          direct === null
            ? "…"
            : !direct
              ? "已关闭"
              : directScope === "global"
                ? "全局"
                : "仅 !direct",
        ),
      ),
      direct === null
        ? null
        : h(
            "span",
            { className: "dshpp-muted", style: { display: "inline-flex", gap: "6px" } },
            h(Btn, { tiny: true, onClick: () => setDirectMode("off") }, "关闭"),
            h(Btn, { tiny: true, onClick: () => setDirectMode("prefix") }, "仅 !direct"),
            h(Btn, { tiny: true, onClick: () => setDirectMode("global") }, "全局"),
          ),
    ),
    notice ? h("span", { className: "dshpp-muted" }, notice) : null,
  );
}

export function assertMaintenanceResult(result) {
  if (!result || typeof result !== "object")
    throw new Error("维护接口返回了无效结果");
  if (result.ok === false) {
    const errors = Array.isArray(result.errors)
      ? result.errors.filter(Boolean).join("；")
      : "";
    const partial = result.applied
      ? "；部分目标已更新，请重启对应 DSH 进程加载"
      : "";
    throw new Error((result.error || errors || "维护操作失败") + partial);
  }
}
export function maintenanceNotice(op, result) {
  if (op === "backup") {
    if (!result.id)
      throw new Error("备份操作未返回备份编号，请刷新列表核对结果");
    return `备份已创建：${result.id}`;
  }
  if (op === "rollback")
    return (
      (result.note || "插件回滚已完成") +
      "。请重启 DSH 进程；仅刷新浏览器不会加载新版后端。"
    );
  if (op === "update") {
    if (result.applied === false || result.skipped)
      return result.note || "未安装新版本，当前安装未更新。";
    if (result.applied || result.needRestart || result.restart_required) {
      const version =
        result.release?.version || result.localVersion || result.remoteVersion;
      const warnings = result.cleanup_warnings || [];
      const cleanup = warnings.length
        ? `清理未完成（${warnings.map((w) => `${w.stage}:${w.code}`).join("，")}），残留已保留。`
        : "";
      return `${cleanup}插件已安装${version ? "：" + version : ""}。请重启 DSH 进程；仅刷新浏览器不会加载新版后端。`;
    }
    return result.note || "更新请求已完成，请刷新状态核对安装结果。";
  }
  return result.note || "维护操作已完成";
}

export function UpdatePreferences({
  value,
  status = {},
  onSaved,
  onOpenChannel,
}) {
  const tr = useText();
  const [saving, setSaving] = useState(false),
    [error, setError] = useState("");
  const locked = useRef(false);
  if (!value) return null;
  async function save(patch) {
    if (locked.current) return;
    locked.current = true;
    setSaving(true);
    setError("");
    try {
      const result = await apiJson("/dsh-purge/community", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op: "preferences", value: patch }),
      });
      assertMaintenanceResult(result);
      onSaved(result.update_preferences);
    } catch (e) {
      setError(e.message);
    } finally {
      locked.current = false;
      setSaving(false);
    }
  }
  return h(
    "section",
    { "aria-label": "自动更新设置", className: "dshpp-card" },
    h(
      "div",
      { className: "dshpp-row" },
      h(
        "label",
        null,
        h("input", {
          type: "checkbox",
          checked: value.autoCheck,
          disabled: saving,
          onChange: (e) => save({ autoCheck: e.target.checked }),
          "aria-label": "自动检查更新",
        }),
        "自动检查更新",
      ),
      h(HelpTip, {
        title: "自动检查更新",
        children:
          "启动 30 秒后检查，之后按间隔检查。关闭不会改变已保存的自动安装偏好，但会暂停自动安装。",
      }),
      h(
        "select",
        {
          "aria-label": "更新检查间隔",
          value: value.intervalHours,
          disabled: saving || !value.autoCheck,
          onChange: (e) => save({ intervalHours: Number(e.target.value) }),
        },
        [...new Set([1, 6, 12, 24, value.intervalHours].filter((h) => Number.isFinite(h) && h > 0))]
          .sort((a, b) => a - b)
          .map((v) => h("option", { key: v, value: v }, `每 ${v} 小时`)),
      ),
      // 「更新通道」与上面两个控件同行并排，尺寸与 select 一致：
      // 它配置的正是这条更新检查走的代理/密钥，不该漂到标题最右端。
      onOpenChannel
        ? h(
            Btn,
            {
              tiny: true,
              className: "dshpp-updch-open",
              disabled: saving,
              onClick: () => onOpenChannel(),
              title: tr("updch.title", "更新通道：代理与 GitHub 密钥"),
            },
            tr("updch.open", "更新通道"),
          )
        : null,
    ),
    h(
      "div",
      { className: "dshpp-row" },
      h(
        "label",
        null,
        h("input", {
          type: "checkbox",
          checked: value.autoInstall,
          disabled: saving,
          onChange: (e) => save({ autoInstall: e.target.checked }),
          "aria-label": "自动安装更新",
        }),
        "自动安装更新",
      ),
      h(HelpTip, {
        title: "自动安装更新",
        children:
          "仅在自动检查开启、发现未锁定的新正式版时安装。安装前备份、校验发行包；失败不自动切换来源。安装后等待你手动重启，不会自动重启 DSH。",
      }),
    ),
    h(
      "p",
      { className: "dshpp-hint" },
      status.reconciliationError
        ? "安装状态待核对，自动安装已暂停。"
        : status.restartRequired
          ? `磁盘版本 ${status.pendingVersion}，当前运行 ${status.runningVersion || "未知"}；等待你手动重启 DSH。`
          : !value.autoCheck
            ? "自动检查已关闭，自动安装暂停。"
            : status.checkedAt
              ? `上次检查：${new Date(status.checkedAt).toLocaleString()}${(status.hasUpdate || status.lanes?.stable?.hasUpdate) ? ` · 可用版本 ${status.lanes?.stable?.version || status.availableVersion || "待确认"}` : status.ok === false && !status.error ? " · 状态待核对" : ""}`
              : "启动后自动检查；安装后仅提示手动重启。",
    ),
    status.reconciliationError
      ? h("p", { role: "alert" }, status.reconciliationError)
      : null,
    [...new Set([status.error, status.installError].filter(Boolean))].map(
      (message) => h("p", { key: message, role: "alert" }, message),
    ),
    error ? h("p", { role: "alert" }, error) : null,
  );
}

/**
 * 更新通道：代理地址 + GitHub 密钥。
 * GET /dsh-purge/community 返回的 update_preferences 里 githubToken 恒为空串，
 * 只带 hasGithubToken 表示本机是否已配置，所以输入框永远从空白开始，不回填明文。
 * 保存语义：value.proxyUrl 总是带上（空串=继承）；只有真填了密钥才带 githubToken，
 * 留空表示保持原密钥；要清除则带 clearGithubToken:true。
 * 面板里没有可靠的 react-dom portal，这里用固定定位 + 遮罩的 div 自己实现对话框。
 */
export function UpdateChannelDialog({ value, onClose, onSaved }) {
  const tr = useText();
  const [proxy, setProxy] = useState(value?.proxyUrl || "");
  const [token, setToken] = useState("");
  const [clearToken, setClearToken] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const proxyRef = useRef(null);
  const hasToken = !!value?.hasGithubToken;
  useEffect(() => {
    try {
      proxyRef.current?.focus?.();
    } catch {
      /* 宿主环境可能没有真实 DOM，聚焦失败不影响保存 */
    }
  }, []);
  useEffect(() => {
    if (typeof document === "undefined" || !document.addEventListener)
      return undefined;
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  async function save() {
    if (saving) return;
    const next = {};
    if (proxy.trim() !== (value?.proxyUrl || "")) next.proxyUrl = proxy.trim();
    // 勾了清除就不要再把输入框里的内容发出去，避免两个动作互相覆盖。
    if (clearToken) next.clearGithubToken = true;
    else if (token.trim()) next.githubToken = token.trim();
    setSaving(true);
    setError("");
    try {
      const result = await apiJson("/dsh-purge/community", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op: "preferences", value: next }),
      });
      assertMaintenanceResult(result);
      onSaved(result.update_preferences);
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }
  return h(
    "div",
    {
      className: "dshpp-updch-mask",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": tr("updch.title", "更新通道：代理与 GitHub 密钥"),
      onClick: (e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      },
    },
    h(
      "div",
      { className: "dshpp-updch-card" },
      h(
        "h4",
        { className: "dshpp-updch-title" },
        tr("updch.title", "更新通道：代理与 GitHub 密钥"),
      ),
      h(
        "p",
        { className: "dshpp-hint" },
        tr(
          "updch.scope",
          "这里的代理与密钥只作用于本插件的更新检查与下载通道，不影响其它模型厂商的请求，也不写入宿主进程环境。留空继承已有更新代理环境。",
        ),
      ),
      h(
        "p",
        { className: "dshpp-hint" },
        tr(
          "updch.local.hint",
          "离线更新：把 dsh-purge-fusion-<版本>.tgz 与 SHA256SUMS.txt 放入 $DSH_HOME/dsh-purge/releases。检查更新与自动安装会优先使用该本地更新源。",
        ),
      ),
      h(
        "label",
        { className: "dshpp-updch-label" },
        h("span", null, tr("updch.proxy", "代理地址")),
        h("input", {
          ref: proxyRef,
          type: "text",
          className: "dshpp-field dshpp-updch-field",
          "aria-label": tr("updch.proxy", "代理地址"),
          value: proxy,
          disabled: saving,
          placeholder: tr("updch.proxy.ph", "socks5://127.0.0.1:60808"),
          spellCheck: false,
          autoComplete: "off",
          onChange: (e) => setProxy(e.target.value),
        }),
      ),
      h(
        "p",
        { className: "dshpp-hint" },
        tr(
          "updch.proxy.hint",
          "支持 http:// / https:// / socks5:// 前缀，例如 http://127.0.0.1:7890。留空继承已有更新代理环境。",
        ),
      ),
      h(
        "label",
        { className: "dshpp-updch-label" },
        h("span", null, tr("updch.token", "GitHub 密钥")),
        h("input", {
          type: "password",
          className: "dshpp-field dshpp-updch-field",
          "aria-label": tr("updch.token", "GitHub 密钥"),
          value: token,
          disabled: saving || clearToken,
          placeholder: tr(
            "updch.token.ph",
            "可选：提高 GitHub API 额度，留空则不修改",
          ),
          spellCheck: false,
          autoComplete: "off",
          onChange: (e) => setToken(e.target.value),
        }),
      ),
      h(
        "p",
        { className: "dshpp-hint" },
        hasToken
          ? tr(
              "updch.token.set",
              "本机已配置密钥。输入框始终为空，留空保存表示保持不变。",
            )
          : tr("updch.token.unset", "本机尚未配置密钥。留空表示不配置。"),
      ),
      hasToken
        ? h(
            "label",
            { className: "dshpp-updch-check" },
            h("input", {
              type: "checkbox",
              checked: clearToken,
              disabled: saving,
              "aria-label": tr("updch.token.clear", "清除已保存的密钥"),
              onChange: (e) => setClearToken(!!e.target.checked),
            }),
            h("span", null, tr("updch.token.clear", "清除已保存的密钥")),
          )
        : null,
      error ? h("p", { role: "alert" }, error) : null,
      h(
        "div",
        { className: "dshpp-updch-ops" },
        h(
          Btn,
          { disabled: saving, onClick: onClose },
          tr("updch.cancel", "取消"),
        ),
        h(
          Btn,
          { kind: "primary", disabled: saving, onClick: save },
          saving ? tr("updch.saving", "保存中…") : tr("updch.save", "保存"),
        ),
      ),
    ),
  );
}

export function CommunityMaintenance() {
  const [value, setValue] = useState(null),
    [notice, setNotice] = useState(null),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState("");
  const selectedRef = useRef("");
  selectedRef.current = selected;
  const [listState, setListState] = useState("loading"),
    [listError, setListError] = useState("");
  const [channelOpen, setChannelOpen] = useState(false);
  const tr = useText();
  const mounted = useRef(false),
    generation = useRef(0),
    running = useRef(false);
  const needsCheck = useCallback(() => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setNotice(null);
    return true;
  }, []);
  const releaseCheck = useCallback(() => {
    running.current = false;
    if (mounted.current) setBusy(false);
  }, []);
  const load = useCallback(async (announce = false) => {
    const request = ++generation.current;
    setListState("loading");
    setListError("");
    try {
      const result = await apiJson("/dsh-purge/community");
      assertMaintenanceResult(result);
      if (!Array.isArray(result.backups)) throw new Error("备份列表响应无效");
      if (!mounted.current || request !== generation.current) return;
      setValue((current) => current?.update_status ? { ...result, update_status: current.update_status } : result);
      setSelected((selected) => result.backups.some((b) => b.id === selected) ? selected : "");
      setListState("ready");
      if (announce === true) return setNotice({kind:"ok",text:`备份列表已刷新：共 ${result.backups.length} 个备份`});
    } catch (e) {
      if (!mounted.current || request !== generation.current) return;
      setListError(e.message);
      setListState("error");
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    load();
    return () => {
      mounted.current = false;
      generation.current++;
    };
  }, [load]);
  async function run(op, item) {
    if (running.current || (op === "rollback" && !selectedRef.current)) return;
    if (
      op === "rollback" &&
      !window.confirm(
        "只回滚 Purge 插件及其入口，保留当前提示词和设置；完成后需重启 DSH 进程；仅刷新浏览器不会加载新版后端。继续？",
      )
    )
      return;
    if (
      op === "update" &&
      !window.confirm(
        "将先备份，再安装所选社区正式版；不会重新应用宿主补丁。安装后请重启 DSH 进程；仅刷新浏览器不会加载新版后端。继续？",
      )
    )
      return;
    running.current = true;
    setBusy(true);
    setNotice({kind:"neutral", text:"处理中…"});
    try {
      const r = await apiJson("/dsh-purge/community", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op, id: selectedRef.current, ref: item?.ref}),
      });
      assertMaintenanceResult(r);
      if (!mounted.current) return;
      if (op === "update") {
        if (r.applied === false && !r.skipped && !r.note) throw new Error("更新未应用到当前安装，请查看更新记录。");
        setNotice({kind:r.appliedToRunningInstall === false || r.cleanup_warnings?.length ? "warning" : r.applied === false || r.skipped ? "error" : "ok", text:maintenanceNotice(op, r) + (r.warning ? ` ${r.warning}` : "")});
      } else if (op !== "check") setNotice({kind:"ok", text:maintenanceNotice(op, r)});
    } catch (e) {
      if (mounted.current) {
        setNotice({kind:"error", text:
          e.message === "timeout"
            ? "维护请求超时，操作可能仍在执行；请先刷新状态，勿重复提交。"
            : e.message});
      }
    }
    // Keep recovery tied to a settled mutation. An error result thrown from
    // try would skip the finally read. Never replay the mutation to discover
    // whether it succeeded; reload its backup list at most once per action.
    if (mounted.current && op !== "check") await load();
    if (!mounted.current) return;
    running.current = false;
    if (mounted.current) setBusy(false);
  }
  return h(
    "section",
    { className: "dshpp-panel", "aria-label": "插件维护" },
    h("h3", null, "更新与备份"),
    // 通道现状摘要：代理是否直连、密钥是否已配置（密钥明文永不回显）。
    // 入口按钮不在这里，它跟「自动检查更新」放在同一行。
    value
      ? h(
          "p",
          { className: "dshpp-hint" },
          (value.local_feed
            ? "当前优先使用离线更新源。"
            : value.update_preferences?.proxyUrl
            ? tr("updch.state.proxy", "更新通道代理：") +
              value.update_preferences.proxyUrl
            : tr("updch.state.direct", "更新通道：继承环境或系统代理")) +
            " · " +
            (value.update_preferences?.hasGithubToken
              ? tr("updch.state.token.on", "GitHub 密钥已配置")
              : tr("updch.state.token.off", "未配置 GitHub 密钥")),
        )
      : null,
    h(UpdatePreferences, {
      value: value?.update_preferences,
      status: value?.update_status,
      onSaved: (next) =>
        setValue((current) => ({ ...current, update_preferences: next })),
      onOpenChannel: () => setChannelOpen(true),
    }),
    h(UpdateControls, {
      info: (value?.update_status?.ok || (value?.update_status?.channel && !value.update_status.reconciliationError) || value?.update_status?.hasUpdate === true || value?.update_status?.runningVersion || value?.update_status?.availableVersion) ? {
        ...value.update_status,
        localVersion: value.update_status.localVersion || value.update_status.runningVersion || value.version,
        configured: value.release_configured,
        localFeed: Boolean(value.local_feed),
        localFeedPath: value.local_feed,
      } : value ? { configured: value.release_configured, localFeed: Boolean(value.local_feed), localFeedPath: value.local_feed } : null,
      busy,
      onCheckedStart: needsCheck,
      onCheckedEnd: releaseCheck,
      onChecked: (result) => {
        if (!mounted.current) return;
        setNotice(null);
        setValue(current => current ? { ...current, update_status: { ...current.update_status, ...result } } : current);
      },
      onInstall: async (item) => {
        let result;
        try {
          result = await apiJson("/dsh-purge/update", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ op: "apply", ref: item.ref, channel: "stable" }),
          });
        } catch (error) {
          // Let the read settle before enabling another mutation; the caller
          // reports the original install failure, not a recovery read error.
          if (mounted.current) await load().catch(readError => { if (mounted.current) setListError(readError.message); });
          throw error;
        }
        if (result?.ok === false || (result?.applied === false && !result?.skipped && !result?.note)) {
          const error = new Error(result?.error || result?.errors?.join("；") || "更新包没有安装完成");
          if (mounted.current) await load().catch(readError => { if (mounted.current) setListError(readError.message); });
          throw error;
        }
        if (!mounted.current) return result;
        await load().catch(readError => { if (mounted.current) setListError(readError.message); });
        if (!mounted.current) return result;
        if (result?.applied) {
          setValue(current => current ? {...current, update_status:{...current.update_status,...result}} : current);
          setNotice({kind:result.warning || result.appliedToRunningInstall === false || result.cleanup_warnings?.length ? "warning" : "ok", text:`更新包已安装${result.localVersion ? "：v" + result.localVersion : ""}。请完整退出并重新打开 DSH。` + (result.error ? ` ${result.error}` : "")});
        }
        return result;
      },
      onChannel: async (channel) => {
        if (!needsCheck()) return { ok: false, error: "已有更新操作正在进行，请稍后再试。" };
        try {
          const r = await apiJson("/dsh-purge/update", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ op: "channel", channel }),
          });
          if (r?.ok === false) throw new Error(r.error || r.errors?.join("；") || "更新通道没有切换成功");
          if (mounted.current && r && (r.channel || r.ok === true)) {
            setValue(current => current ? { ...current, update_status: { ...current.update_status, ok: true, channel: r.channel || channel, error: "" } } : current);
          }
          return r;
        } catch (error) {
          if (mounted.current && error?.message === "timeout") throw new Error("切换通道超时，请刷新并核对当前通道后再试。");
          throw error;
        } finally {
          releaseCheck();
        }
      },
    }),
    h(
      "div",
      { className: "dshpp-row dshpp-maintenance-tools" },
      h(Btn, {
        disabled: busy,
        onClick: async () => {
          try {
            const r = await apiJson("/dsh-purge/audit?limit=10");
            const lines = (r.entries || []).map(
              (x) =>
                `${new Date(x.at).toLocaleString()}  ${x.event}  ${JSON.stringify(
                  Object.fromEntries(
                    Object.entries(x).filter(
                      ([k]) => !["at", "event", "pid"].includes(k),
                    ),
                  ),
                )}`,
            );
            setNotice({kind:"neutral", text:lines.length ? lines.join("\n") : "还没有动作记录"});
          } catch (e) {
            setNotice({kind:"error",text:e.message});
          }
        },
      }, "最近动作"),
      value && value.release_configured === false
        ? h(
            "p",
            { className: "dshpp-hint" },
            tr(
              "updch.state.unconfigured",
              "发布源未配置：把正式 tgz 与 SHA256SUMS.txt 放入 $DSH_HOME/dsh-purge/releases（本地更新源），把 lib/release-meta.js 的 RELEASE_OWNER 换成真实仓库，或用本地 tgz 安装。",
            ),
          )
        : null,
      __RELEASES_URL__
        ? h(
            "a",
            {
              href: __RELEASES_URL__,
              target: "_blank",
              rel: "noreferrer",
            },
            "发行记录",
          )
        : null,
    ),
    h("div", { className: "dshpp-maintenance-separator", role: "presentation" }),
    h("h3", null, "本机备份"),
    h(
      "div",
      { className: "dshpp-row" },
      h(Btn, { disabled: busy, onClick: () => run("backup") }, "立即备份"),
      h(
        "select",
        {
          "aria-label": "选择回滚备份",
          value: selected,
          onChange: (e) => setSelected(e.target.value),
          disabled: busy || listState !== "ready",
        },
        h("option", { value: "" }, "选择备份"),
        ...(value?.backups || []).map((b) =>
          h(
            "option",
            { key: b.id, value: b.id },
            `${new Date(b.created_at).toLocaleString()} · ${b.plugins.map((p) => p.version).join(" / ")}`,
          ),
        ),
      ),
      h(Btn, {
        disabled: busy || !selected || listState !== "ready",
        onClick: () => run("rollback"),
      }, "回滚插件"),
      h(Btn, { disabled: busy || listState === "loading", onClick: () => load(true) }, "刷新备份列表"),
    ),
    listState === "loading"
      ? h("p", { role: "status" }, "正在读取备份…")
      : null,
    listState === "error"
      ? h("p", { role: "alert" }, `读取备份失败：${listError}`)
      : null,
    listState === "ready" && !value.backups.length
      ? h("p", { role: "status" }, "暂无备份")
      : null,
    h(
      "p",
      { className: "dshpp-hint" },
      "备份只保存在本机。回滚保留当前提示词、规则和其他插件设置；安装或回滚后需要重启 DSH 进程；仅刷新浏览器不会加载新版后端。",
    ),
    notice ? h("p", { role: notice.kind === "error" ? "alert" : "status", className: "dshpp-maintenance-notice is-" + notice.kind }, notice.text) : null,
    // 对话框挂在面板内部，靠固定定位脱离容器，不依赖 portal。
    channelOpen && value
      ? h(UpdateChannelDialog, {
          value: value.update_preferences,
          onClose: () => setChannelOpen(false),
          onSaved: (next) => {
            setValue((current) => ({ ...current, update_preferences: next }));
            setNotice({kind:"ok", text:tr("updch.saved", "更新通道已保存，下一次检查更新即生效。")});
          },
        })
      : null,
  );
}
