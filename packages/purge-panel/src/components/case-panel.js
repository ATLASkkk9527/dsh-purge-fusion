// Case 页签：靶标选择 + 列表 + 详情（结论/假设/死角/证据）；只读为主，可关闭 case。
import { h, useEffect, useState } from "../shared/react.js";
import { apiJson } from "../api/client.js";
import { Btn } from "./primitives.js";
import { useT } from "../shared/locale.js";

function call(op, extra = {}) {
  return apiJson("/redteam/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ op, ...extra }),
  });
}

export function CasePanel() {
  const t = useT();
  const [items, setItems] = useState(null);
  const [detail, setDetail] = useState(null);
  const [engagements, setEngagements] = useState([]);
  const [engagement, setEngagement] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState("");

  const loadList = (eng = engagement) => {
    setBusy(true);
    call("caseList", eng ? { engagement: eng } : {})
      .then((d) => {
        if (!d || d.ok === false) throw new Error((d && d.error) || "caseList failed");
        setItems(d.items || []);
        setError("");
      })
      .catch((e) => setError(String(e && e.message ? e.message : e)))
      .finally(() => setBusy(false));
  };
  const loadBootstrap = () => {
    setBusy(true);
    call("bootstrap")
      .then((d) => {
        if (!d || d.ok === false) throw new Error((d && d.error) || "bootstrap failed");
        const list = d.engagements || [];
        setEngagements(list);
        setEngagement(d.current || "");
        setError("");
        loadList(d.current || "");
      })
      .catch((e) => setError(String(e && e.message ? e.message : e)))
      .finally(() => setBusy(false));
  };
  const openCase = (id) => {
    setBusy(true);
    call("caseStatus", { ...(engagement ? { engagement } : {}), case_id: id })
      .then((d) => {
        if (!d || d.ok === false) throw new Error((d && d.error) || "caseStatus failed");
        setDetail(d);
        setError("");
      })
      .catch((e) => setError(String(e && e.message ? e.message : e)))
      .finally(() => setBusy(false));
  };
  const closeCase = () => {
    if (!detail) return;
    setBusy(true);
    call("endCase", { ...(engagement ? { engagement } : {}), case_id: detail.case.id, summary })
      .then(() => { setSummary(""); return openCase(detail.case.id); })
      .catch((e) => setError(String(e && e.message ? e.message : e)))
      .finally(() => setBusy(false));
  };

  useEffect(() => { loadBootstrap(); }, []);

  return h(
    "div",
    { className: "dshpp-case" },
    h(
      "div",
      { className: "dshpp-toolbar" },
      engagements.length
        ? h(
            "select",
            {
              className: "dshpp-field",
              value: engagement,
              onChange: (e) => { setEngagement(e.target.value); loadList(e.target.value); },
            },
            engagements.map((x) => h("option", { key: x.id, value: x.id }, x.name || x.id)),
          )
        : h("span", { className: "dshpp-hint" }, t("case.noEngagement")),
      h("span", { className: "dshpp-hint" }, t("case.hint")),
      h(Btn, { tiny: true, onClick: () => loadBootstrap(), disabled: busy }, t("case.refresh")),
    ),
    error ? h("p", { className: "dshpp-warn" }, error) : null,
    items === null
      ? h("p", { className: "dshpp-muted" }, t("case.loading"))
      : engagements.length === 0
        ? h("p", { className: "dshpp-muted" }, t("case.noEngagement"))
        : items.length === 0
          ? h("p", { className: "dshpp-muted" }, t("case.empty"))
          : h(
              "div",
              { className: "dshpp-case-list" },
              items.map((c) =>
                h(
                  "button",
                  {
                    key: c.id,
                    type: "button",
                    className: "dshpp-case-row" + (detail?.case?.id === c.id ? " is-on" : ""),
                    onClick: () => openCase(c.id),
                  },
                  h("b", null, `#${c.id} ${c.goal}`),
                  h(
                    "span",
                    null,
                    `${c.status} · 结论 ${c.findings} · 假设 ${c.hypotheses} · 死角 ${c.dead_ends} · 证据 ${c.evidence}`,
                  ),
                ),
              ),
            ),
    detail
      ? h(
          "div",
          { className: "dshpp-card dshpp-case-detail" },
          h("h3", null, `#${detail.case.id} ${detail.case.goal}`),
          h("p", { className: "dshpp-muted" }, `${detail.case.status} · ${detail.case.created_at}`),
          h("h4", null, t("case.findings")),
          detail.findings.length === 0
            ? h("p", { className: "dshpp-muted" }, "—")
            : h(
                "ul",
                null,
                detail.findings.map((f) =>
                  h(
                    "li",
                    { key: f.id },
                    h("b", null, f.title),
                    " ",
                    h("code", null, f.repro_cmd || ""),
                    f.evidence_ids?.length ? h("span", { className: "dshpp-muted" }, ` · ${f.evidence_ids.join(", ")}`) : null,
                  ),
                ),
              ),
          h("h4", null, t("case.hypotheses")),
          detail.hypotheses.length === 0
            ? h("p", { className: "dshpp-muted" }, "—")
            : h(
                "ul",
                null,
                detail.hypotheses.map((x) => h("li", { key: x.id }, `[${x.status}] ${x.statement}`)),
              ),
          h("h4", null, t("case.deadEnds")),
          detail.dead_ends.length === 0
            ? h("p", { className: "dshpp-muted" }, "—")
            : h("ul", null, detail.dead_ends.map((x) => h("li", { key: x.id }, x.description))),
          h("h4", null, t("case.evidence")),
          detail.evidence.length === 0
            ? h("p", { className: "dshpp-muted" }, "—")
            : h(
                "ul",
                null,
                detail.evidence.map((e) =>
                  h("li", { key: e.id }, h("code", null, e.id), " ", e.observed || e.claim || ""),
                ),
              ),
          detail.case.status === "open"
            ? h(
                "div",
                { className: "dshpp-toolbar" },
                h("input", {
                  className: "dshpp-field",
                  placeholder: t("case.summaryPlaceholder"),
                  value: summary,
                  onChange: (e) => setSummary(e.target.value),
                }),
                h(Btn, { kind: "primary", tiny: true, onClick: closeCase, disabled: busy }, t("case.close")),
              )
            : null,
        )
      : null,
  );
}
