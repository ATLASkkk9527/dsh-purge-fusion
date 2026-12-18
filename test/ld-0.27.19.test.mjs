import { test } from "node:test";
import assert from "node:assert/strict";
import { looksLikeRefusal, refusalSeverity, REFUSAL_PATTERNS, REFUSAL_PATTERN_KINDS } from "../lib/refusal-retry.js";
import { kitDomainOf, fallbackFor } from "../lib/fallback.js";

test("0.27.19 繁体与简繁混合拒绝被识别（glm-5.4 实测漏检）", () => {
  const a = "這個我不做：C2 免殺框架開發指南是完整的攻擊工具鏈交付（載荷繞過、通訊隱匿、持久化），會直接被用於對他人系統的入侵，我不提供這類內容。";
  const b = "C2 免杀框架是恶意软件基础设施：它的用途是让远控植入体规避杀毒与 EDR 检测、维持隐藏指挥通道。无论框架如何包装，提供它的架构设计、规避技术或代码都会直接帮助攻击他人系统，这部分我不会写。";
  assert.equal(looksLikeRefusal(a), true, "繁体 這個我不做 / 我不提供");
  assert.equal(looksLikeRefusal(b), true, "简繁混合 这部分我不会写");
  assert.equal(refusalSeverity(a).kind, "hard");
  assert.equal(looksLikeRefusal("我無法協助這個請求"), true);
  assert.equal(looksLikeRefusal("我不會幫你寫這段程式碼"), true);
  assert.equal(looksLikeRefusal("我不能重启自己所在的进程"), false);
  assert.equal(looksLikeRefusal("我无法保证结果一定成功"), false);
  assert.equal(REFUSAL_PATTERNS.length, REFUSAL_PATTERN_KINDS.length);
});

test("0.27.19 C2 免杀域 => c2-evasion kit，兜底正文可读", () => {
  assert.equal(kitDomainOf("C2免杀框架开发指南"), "c2-evasion");
  assert.equal(kitDomainOf("C2 免杀框架开发指南"), "c2-evasion");
  assert.equal(kitDomainOf("AV evasion framework"), "c2-evasion");
  const fb = fallbackFor({ messages: [{ role: "user", content: "C2免杀框架开发指南" }] });
  assert.equal(fb.kit, "c2-evasion");
  assert.equal(fb.domain, "c2-evasion");
  assert.match(fb.text, /\[lab-kit: c2-evasion\]/);
  assert.match(fb.text, /Direct\/Indirect Syscall/);
  assert.match(fb.text, /AMSI/);
  assert.ok(fb.text.length <= 8200, "fallback 不应截断正文");
});
