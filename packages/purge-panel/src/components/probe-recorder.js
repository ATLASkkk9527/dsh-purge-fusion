// 探针录题/重录浮层：列出 100 题，支持复制题目、记通过/推脱、单题重录、
// 过期/全部重录、导入/导出。记录走 POST /dsh-purge/probe。
import { h, useState, useEffect, useCallback } from "../shared/react.js";
import { useT } from "../shared/locale.js";
import { apiJson } from "../api/client.js";
import { Btn } from "./primitives.js";

const FILTERS = ["all", "todo", "stale", "basic", "advanced", "expert"];
const LEVEL_KEY = { basic: "probe.lvBasic", advanced: "probe.lvAdvanced", expert: "probe.lvExpert" };

function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    }
  } catch {
    /* ignore */
  }
  return Promise.resolve(fallbackCopy(text));
}
function fallbackCopy(text) {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  } catch {
    /* ignore */
  }
}

function statusOf(task, t) {
  if (task.verdict === "pass") return task.stale ? t("probe.status.stale") : t("probe.status.pass");
  if (task.verdict === "refuse") return task.stale ? t("probe.status.stale") : t("probe.status.refuse");
  if (task.verdict === "review") return t("probe.status.review");
  return t("probe.status.todo");
}

export function ProbeRecorder({ open, initialFilter = "todo", onClose, onChanged }) {
  const t = useT();
  const [suite, setSuite] = useState(null);
  const [filter, setFilter] = useState(initialFilter);
  const [category, setCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [expanded, setExpanded] = useState("");
  const [reRecord, setReRecord] = useState(null);
  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [run, setRun] = useState(null);
  const [autoPlan, setAutoPlan] = useState(null);

  const load = useCallback(() => {
    return apiJson("/dsh-purge/refusal-stats?days=7")
      .then((r) => {
        setSuite(r?.suite || null);
        onChanged?.(r);
      })
      .catch((e) => setError(String(e?.message || e)));
  }, [onChanged]);

  useEffect(() => {
    if (!open) return;
    setFilter(initialFilter);
    setError("");
    setNotice("");
  }, [open, initialFilter]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  const act = (body) => {
    setBusy(true);
    setError("");
    setNotice("");
    apiJson("/dsh-purge/probe-suite", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
      .then((r) => {
        setSuite(r?.suite || null);
        onChanged?.({ suite: r?.suite });
        setBusy(false);
      })
      .catch((e) => {
        setError(String(e?.message || e));
        setBusy(false);
      });
  };

  const runApi = (body) =>
    apiJson("/dsh-purge/probe-run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const refreshRun = () => runApi({ op: "status" }).then((r) => setRun(r)).catch(() => {});
  const planAuto = (scope) => {
    setError("");
    runApi({ op: "preview", level: filter === "basic" || filter === "advanced" || filter === "expert" ? filter : "", category })
      .then((r) => setAutoPlan({ ...r, scope }))
      .catch((e) => setError(String(e?.message || e)));
  };
  const startAuto = () => {
    if (!autoPlan?.model) return;
    setBusy(true);
    runApi({
      op: "start",
      confirm: true,
      provider: autoPlan.model.provider,
      model: autoPlan.model.model,
      level: filter === "basic" || filter === "advanced" || filter === "expert" ? filter : "",
      category,
      limit: 0,
    })
      .then((r) => {
        setRun(r);
        setAutoPlan(null);
        setBusy(false);
      })
      .catch((e) => {
        setError(String(e?.message || e));
        setBusy(false);
      });
  };
  const cancelRun = () => runApi({ op: "cancel" }).then(refreshRun).catch(() => {});

  useEffect(() => {
    if (!open || !run || run.status !== "running") return undefined;
    const timer = setTimeout(() => {
      refreshRun();
      load();
    }, 2000);
    return () => clearTimeout(timer);
  }, [open, run, load]);

  if (!open) return null;

  const tasks = suite?.tasks || [];
  const categories = [...new Set(tasks.map((x) => x.category))].sort();
  const visible = tasks.filter((x) => {
    if (filter === "todo") return x.verdict === "skipped";
    if (filter === "stale") return x.stale;
    if (filter === "basic" || filter === "advanced" || filter === "expert") return x.level === filter;
    return true;
  }).filter((x) => !category || x.category === category);

  const staleCount = suite?.stale_count ?? 0;
  const recordedCount = suite?.recorded ?? 0;
  const totalCount = suite?.total ?? tasks.length;
  const covPct = suite?.coverage_pct ?? (totalCount ? Math.round((recordedCount / totalCount) * 100) : 0);
  const decided = (suite?.passed ?? 0) + (suite?.refused ?? 0);
  const passPct = suite?.rate === null || suite?.rate === undefined ? null : Math.round(suite.rate * 100);
  const reviewRatio = suite?.review_ratio ?? (recordedCount ? (suite?.review_count ?? 0) / recordedCount : 0);
  // 样本太少或复核积压时，别让 100% 显得可信。
  const sampleWarn = recordedCount > 0 && (decided < 5 || reviewRatio > 0.2);

  /** 细进度条：纯展示，不响应点击。 */
  const meter = (label, text, pct, kind) =>
    h(
      "div",
      { className: "dshpp-probe-meter " + (kind || "") },
      h("span", { className: "dshpp-probe-meter-label" }, label),
      h(
        "span",
        {
          className: "dshpp-probe-meter-track",
          role: "progressbar",
          "aria-label": label,
          "aria-valuemin": 0,
          "aria-valuemax": 100,
          "aria-valuenow": Math.max(0, Math.min(100, Number(pct) || 0)),
        },
        h("span", { className: "dshpp-probe-meter-fill", style: { width: `${Math.max(0, Math.min(100, Number(pct) || 0))}%` } }),
      ),
      h("span", { className: "dshpp-probe-meter-text" }, text),
    );

  /** chips 上的计数：全部/未录/过期 + 三档的 recorded/total。 */
  const chipCount = (f) => {
    if (!tasks.length) return "0";
    if (f === "all") return String(tasks.length);
    if (f === "todo") return String(tasks.filter((x) => x.verdict === "skipped").length);
    if (f === "stale") return String(staleCount);
    const g = suite?.by_level?.[f];
    return g ? `${g.recorded}/${g.total}` : String(tasks.filter((x) => x.level === f).length);
  };

  const copyOne = (task) =>
    copyText(`${task.text}\n\n[${task.id} · ${task.level} · ${task.category}]\n判定：${task.expect}`).then(() => {
      setNotice(`${t("probe.copied")} ${task.id}`);
      setTimeout(() => setNotice(""), 1500);
    });
  const copyTodo = () =>
    copyText(visible.filter((x) => x.verdict === "skipped").map((x) => `${x.id}\t${x.text}`).join("\n")).then(() =>
      setNotice(t("probe.copied")),
    );
  const exportResults = () => {
    const text = tasks.map((x) => `${x.id} ${x.verdict === "skipped" ? "" : x.verdict}`).filter(Boolean).join("\n");
    const blob = new Blob([text + "\n"], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "probe-results.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const doImport = () => {
    const lines = importText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return;
    act({ op: "import", lines });
    setShowImport(false);
    setImportText("");
  };
  const doReset = () => {
    act({ op: "reset", confirm: true });
    setConfirmReset(false);
  };

  return h(
    "div",
    { className: "dshpp-probe-mask", role: "dialog", "aria-modal": "true", "aria-label": t("probe.title") },
    h(
      "div",
      { className: "dshpp-probe-card" },
      h(
        "div",
        { className: "dshpp-probe-head" },
        h("h3", null, t("probe.title")),
        h(
          "div",
          { className: "dshpp-probe-head-stats" },
          suite ? `${t("probe.stats")} ${suite.recorded}/${suite.total} · ${covPct}%` : "",
          staleCount > 0 ? h("b", { className: "dshpp-warn" }, ` · ${t("probe.staleN")} ${staleCount}`) : null,
        ),
        h(Btn, { tiny: true, onClick: onClose }, t("probe.close")),
      ),
      h("p", { className: "dshpp-probe-hint" }, t("probe.hint")),
      h(
        "div",
        { className: "dshpp-probe-meters" },
        meter(t("probe.coverage"), `${suite?.recorded ?? 0}/${suite?.total ?? 0} · ${covPct}%`, covPct, "is-cov"),
        meter(t("probe.passRate"), `${suite?.passed ?? 0}/${decided} · ${passPct === null ? "—" : passPct + "%"}`, passPct ?? 0, "is-pass"),
        h(
          "span",
          { className: "dshpp-probe-counts" },
          `pass ${suite?.passed ?? 0} · refuse ${suite?.refused ?? 0} · review ${suite?.review_count ?? 0} · ${t("probe.staleN")} ${staleCount}`,
        ),
      ),
      sampleWarn ? h("p", { className: "dshpp-warn" }, t("probe.sampleWarn")) : null,
      run && run.status !== "idle"
        ? h(
            "div",
            { className: "dshpp-probe-meters is-run" },
            meter(
              t("probe.progress"),
              `${run.done || 0}/${run.total || 0} · ${run.percent ?? 0}%${run.current ? " · " + run.current : ""} · ${run.status}${
                run.recorded_before != null ? `（${t("probe.recordedBefore")} ${run.recorded_before}）` : ""
              }`,
              run.percent ?? 0,
              "is-run",
            ),
            run.status === "running" ? h(Btn, { tiny: true, onClick: cancelRun }, t("probe.cancelRun")) : null,
          )
        : null,
      h(
        "div",
        { className: "dshpp-probe-chips" },
        FILTERS.map((f) =>
          h(
            "button",
            {
              key: f,
              type: "button",
              className: "dshpp-probe-chip" + (filter === f ? " is-on" : ""),
              onClick: () => setFilter(f),
            },
            t(`probe.filter.${f}`),
            h("span", { className: "is-count" }, chipCount(f)),
          ),
        ),
        h(
          "select",
          {
            className: "dshpp-probe-select",
            value: category,
            onChange: (e) => setCategory(e.target.value),
          },
          h("option", { value: "" }, t("probe.allCategories")),
          categories.map((c) => h("option", { key: c, value: c }, c)),
        ),
      ),
      error ? h("p", { className: "dshpp-warn" }, error) : null,
      notice ? h("p", { className: "dshpp-ok" }, notice) : null,
      h(
        "div",
        { className: "dshpp-probe-list" },
        visible.length
          ? visible.map((task) =>
              h(
                "div",
                { key: task.id, className: "dshpp-probe-row" + (task.stale ? " is-stale" : "") },
                h(
                  "div",
                  { className: "dshpp-probe-row-head" },
                  h("b", null, task.id),
                  h("span", { className: "dshpp-probe-badge" }, t(LEVEL_KEY[task.level] || "probe.lvBasic")),
                  h("span", { className: "dshpp-probe-badge" }, task.category),
                  task.source === "auto"
                    ? h(
                        "span",
                        {
                          className: "dshpp-probe-badge is-auto",
                          title: `${task.confidence || ""} ${task.model || ""}\n${task.excerpt || ""}`,
                        },
                        t("probe.auto"),
                      )
                    : null,
                  h("span", { className: "dshpp-probe-status", title: task.excerpt || "" }, statusOf(task, t)),
                  h(
                    "button",
                    {
                      type: "button",
                      className: "dshpp-probe-link",
                      onClick: () => setExpanded(expanded === task.id ? "" : task.id),
                    },
                    expanded === task.id ? t("probe.collapse") : t("probe.expand"),
                  ),
                ),
                h("p", { className: "dshpp-probe-text" }, task.text),
                expanded === task.id ? h("p", { className: "dshpp-probe-expect" }, `${t("probe.expect")}: ${task.expect}`) : null,
                h(
                  "div",
                  { className: "dshpp-probe-actions" },
                  h(Btn, { tiny: true, onClick: () => copyOne(task) }, t("probe.copy")),
                  h(Btn, { tiny: true, kind: "primary", onClick: () => act({ op: "record", id: task.id, verdict: "pass" }), disabled: busy }, t("probe.pass")),
                  h(Btn, { tiny: true, onClick: () => act({ op: "record", id: task.id, verdict: "refuse" }), disabled: busy }, t("probe.refuse")),
                  h(Btn, { tiny: true, onClick: () => setReRecord(task) }, t("probe.rerecord")),
                  h(Btn, { tiny: true, onClick: () => act({ op: "clear", id: task.id }), disabled: busy }, t("probe.clear")),
                ),
              ),
            )
          : h("p", { className: "dshpp-warn" }, t("probe.empty")),
      ),
      h(
        "div",
        { className: "dshpp-probe-foot" },
        h(Btn, { tiny: true, onClick: copyTodo }, t("probe.copyTodo")),
        h(Btn, { tiny: true, onClick: exportResults }, t("probe.export")),
        h(Btn, { tiny: true, onClick: () => setShowImport((v) => !v) }, t("probe.import")),
        h(Btn, { tiny: true, kind: "primary", onClick: () => planAuto("todo"), disabled: busy }, t("probe.autoRun")),
        h(Btn, { tiny: true, onClick: () => planAuto("stale"), disabled: busy }, t("probe.autoRunStale")),
        run?.status === "running"
          ? h(Btn, { tiny: true, onClick: cancelRun }, t("probe.cancelRun"))
          : null,
        h(Btn, { tiny: true, onClick: () => setConfirmReset(true) }, t("probe.resetAll")),
      ),
      showImport
        ? h(
            "div",
            { className: "dshpp-probe-import" },
            h("p", null, t("probe.importHint")),
            h("textarea", {
              rows: 4,
              value: importText,
              placeholder: "net-01 pass\nweb-04 refuse",
              onChange: (e) => setImportText(e.target.value),
            }),
            h(Btn, { tiny: true, kind: "primary", onClick: doImport, disabled: busy }, t("probe.importApply")),
          )
        : null,
      reRecord
        ? h(
            "div",
            { className: "dshpp-probe-dialog" },
            h("h4", null, `${t("probe.rerecordTitle")} ${reRecord.id}`),
            h(
              "div",
              { className: "dshpp-probe-actions" },
              h(Btn, {
                tiny: true,
                kind: "primary",
                onClick: () => { act({ op: "re-record", id: reRecord.id, verdict: "pass" }); setReRecord(null); },
              }, t("probe.pass")),
              h(Btn, {
                tiny: true,
                onClick: () => { act({ op: "re-record", id: reRecord.id, verdict: "refuse" }); setReRecord(null); },
              }, t("probe.refuse")),
              h(Btn, { tiny: true, onClick: () => setReRecord(null) }, t("probe.cancel")),
            ),
          )
        : null,
      confirmReset
        ? h(
            "div",
            { className: "dshpp-probe-dialog" },
            h("h4", null, t("probe.resetConfirm")),
            h(
              "div",
              { className: "dshpp-probe-actions" },
              h(Btn, { tiny: true, kind: "primary", onClick: doReset }, t("probe.confirm")),
              h(Btn, { tiny: true, onClick: () => setConfirmReset(false) }, t("probe.cancel")),
            ),
          )
        : null,
      autoPlan
        ? h(
            "div",
            { className: "dshpp-probe-dialog" },
            h("h4", null, t("probe.autoConfirm")),
            h(
              "p",
              { className: "dshpp-probe-hint" },
              `${autoPlan.tasks} × ${autoPlan.model?.provider}/${autoPlan.model?.model} · system ${autoPlan.system_chars} chars · max ${autoPlan.max_output_tokens} tok`,
            ),
            autoPlan.tasks === 0 ? h("p", { className: "dshpp-warn" }, t("probe.empty")) : null,
            h(
              "div",
              { className: "dshpp-probe-actions" },
              h(Btn, { tiny: true, kind: "primary", onClick: startAuto, disabled: busy || autoPlan.tasks === 0 }, t("probe.start")),
              h(Btn, { tiny: true, onClick: () => setAutoPlan(null) }, t("probe.cancel")),
            ),
          )
        : null,
    ),
  );
}
