// 自动跑题的模型解析：优先用宿主"当前选中的默认模型"，而不是猜第一个 provider。
// 宿主服务：ctx.llm（dsh-llm）+ ctx.agentDefaultModel（dsh-agent-default-model）。

/** 把 listProviders() 的各种返回形状归一成 [{provider, models[]}]。 */
export function listLlmProviders(llm) {
  try {
    const raw = llm?.listProviders?.();
    if (!raw) return [];
    const arr = Array.isArray(raw) ? raw : (raw.providers || raw.adapters || raw.routes || []);
    if (!Array.isArray(arr)) return [];
    return arr.map((p) => {
      const provider = String(p?.provider || p?.id || p?.name || p?.route?.provider || "");
      let models = [];
      if (Array.isArray(p?.models)) models = p.models;
      else if (Array.isArray(p?.routes)) models = p.routes.flatMap((r) => (r?.models || [r?.model]).filter(Boolean));
      else if (p?.model) models = [p.model];
      return {
        provider,
        models: models
          .map((m) => String(typeof m === "string" ? m : (m?.id || m?.model || m?.name || "")))
          .filter(Boolean),
      };
    }).filter((p) => p.provider);
  } catch {
    return [];
  }
}

/**
 * 解析顺序：
 *   1) 显式 body.provider/model
 *   2) 宿主当前默认选择（agentDefaultModel.currentSelection）
 *   3) llm.defaultModel()
 *   4) provider 列表里第一个带模型的
 * 返回 {provider, model, source} 或 null。
 */
export function resolveProbeModel(llm, body, providers = [], defaultModel = null) {
  if (body?.provider && body?.model) {
    return { provider: String(body.provider), model: String(body.model), source: "explicit" };
  }
  try {
    const s = defaultModel?.currentSelection?.();
    if (s?.provider && s?.model) {
      return { provider: String(s.provider), model: String(s.model), source: "default-selection" };
    }
  } catch { /* ignore */ }
  try {
    const d = llm?.defaultModel?.();
    const provider = d?.provider || d?.route?.provider;
    const model = d?.model || d?.id;
    if (provider && model) return { provider: String(provider), model: String(model), source: "llm-default" };
  } catch { /* ignore */ }
  const first = providers.find((p) => p.models.length);
  if (first) return { provider: first.provider, model: first.models[0], source: "first-provider" };
  return null;
}
