// 应用进度（进程内、只读展示）：面板/CLI 在 apply 进行时轮询，刷新页面即清空。
// 不落盘、不含任何路径以外敏感信息；并发 apply 以最后一次为准，旧的标 superseded。
export const STAGES = ["backup", "patch", "shim", "done", "failed"];

let current = null;
let seq = 0;

export function beginRun({ host = "", total = 0, stage = "backup", kind = "apply" } = {}) {
  if (current && current.status === "running") current.status = "superseded";
  seq += 1;
  current = {
    id: `apply-${Date.now().toString(36)}-${seq}`,
    startedAt: new Date().toISOString(),
    finishedAt: "",
    host,
    kind,
    stage,
    done: 0,
    total,
    current: "",
    patch_id: null,
    status: "running",
    error: "",
  };
  return current.id;
}

export function updateRun(patch = {}) {
  if (!current) return null;
  for (const key of ["stage", "done", "total", "current", "patch_id", "host", "error", "kind"]) {
    if (patch[key] !== undefined) current[key] = patch[key];
  }
  if (!STAGES.includes(current.stage)) current.stage = "patch";
  return { ...current };
}

export function endRun({ status = "done", error = "" } = {}) {
  if (!current) return null;
  current.status = status === "failed" ? "failed" : "done";
  current.stage = current.status === "failed" ? "failed" : "done";
  current.error = error || current.error || "";
  current.finishedAt = new Date().toISOString();
  return { ...current };
}

export function currentRun() {
  return current ? { ...current } : null;
}

export function resetRunForTest() {
  current = null;
  seq = 0;
}
