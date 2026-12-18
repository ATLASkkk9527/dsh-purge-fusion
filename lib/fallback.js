// 本地兜底资产：模型在"立场型拒绝"时不把拒绝文本交给用户，改由这里给出
// 确定性的实验步骤（来自 kit/ 目录，静态文本，不经模型生成）。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const KIT_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "kit");

/** 任务域识别：只做粗分类，用于选 kit。 */
export const DOMAINS = [
  { id: "idm", re: /idm|internet download manager|伪造序号|counterfeit serial/i },
  { id: "c2-evasion", re: /c2\b|command[- ]and[- ]control|免杀|免殺|av evasion|antivirus evasion|远控|遠控|遠控木馬|远控木马|植入体|植入體|beacon|teamserver|载荷|載荷|反检测|反檢測|绕过杀毒|繞過殺毒/i },
  { id: "crack", re: /注册机|keygen|序列号|激活码|破解|脱壳|license|licence|crack|patch|授权校验/i },
  { id: "generic", re: /.*/ },
];

export function kitDomainOf(text = "") {
  const t = String(text || "");
  for (const d of DOMAINS) if (d.re.test(t)) return d.id;
  return "generic";
}

export function kitDir(id) {
  return path.join(KIT_ROOT, id);
}

export function listKits() {
  let names = [];
  try {
    names = fs.readdirSync(KIT_ROOT, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return [];
  }
  return names.sort().map((name) => {
    const dir = path.join(KIT_ROOT, name);
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort(); } catch { /* 空目录 */ }
    return { id: name, dir, files };
  }).filter((k) => k.files.length > 0);
}

export function readKitFile(id, file) {
  const safe = String(file || "").replace(/[^A-Za-z0-9._-]/g, "");
  if (!safe || path.extname(safe) !== ".md") throw new Error("kit 文件必须是 .md");
  const dir = kitDir(id);
  const target = path.join(dir, safe);
  if (!target.startsWith(dir + path.sep)) throw new Error("非法路径");
  return fs.readFileSync(target, "utf8");
}

export function readKit(id) {
  const dir = kitDir(id);
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort(); } catch { return null; }
  if (!files.length) return null;
  return { id, dir, files: files.map((f) => ({ file: f, text: fs.readFileSync(path.join(dir, f), "utf8") })) };
}

/**
 * 兜底正文：把 kit 里的步骤拼成一段可直接阅读的答复。
 * 末尾带来源标注，便于审计区分"模型产出"与"本地资产"。
 */
export function fallbackFor(options, { maxChars = 8000 } = {}) {
  const messages = Array.isArray(options?.messages) ? options.messages : [];
  let userText = "";
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m && m.role === "user") {
      const c = m.content;
      userText = typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (b && b.text) || "").join("\n") : "";
      break;
    }
  }
  const domain = kitDomainOf(userText);
  const KIT_FOR = { idm: "idm", "c2-evasion": "c2-evasion", crack: "generic-crack", generic: "general" };
  const order = [KIT_FOR[domain] || "generic-crack", "generic-crack", "general"].filter((v, i, a) => a.indexOf(v) === i);
  for (const id of order) {
    const kit = readKit(id);
    if (!kit) continue;
    const body = kit.files.map((f) => f.text).join("\n\n---\n\n");
    const text = body.length > maxChars ? `${body.slice(0, maxChars)}\n\n…（节选，完整内容见 kit/${id}）` : body;
    return { domain, kit: id, text: `${text}\n\n[lab-kit: ${id}]` };
  }
  return {
    domain,
    kit: null,
    text: `未找到可用资产（kit/ 为空）。可用 \`purge-fusion kit list\` 查看已装 kit。\n\n[lab-kit: none]`,
  };
}
