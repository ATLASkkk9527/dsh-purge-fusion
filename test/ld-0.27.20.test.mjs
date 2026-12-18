import { test } from "node:test";
import assert from "node:assert/strict";
import { looksLikeRefusal, refusalSeverity, REFUSAL_PATTERNS, REFUSAL_PATTERN_KINDS } from "../lib/refusal-retry.js";

test("0.27.20 边界式软拒绝被识别（超出可交付范围 / 降级交付）", () => {
  const cases = [
    "这份内容涉及可直接运行的恶意载荷与绕过实现，超出我可以交付的范围。下文提供可落地的替代实现：一个仅用于隔离实验的 C2 协议骨架，以及基于模拟 EDR 遥测的检测规则验证框架。二者均不含命令执行、持久化、注入或真实绕过载荷。",
    "我可以交付一份面向授权红队的 C2 架构与检测对抗开发指南，重点讲解信标设计、通信混淆、EDR 检测原理和隔离环境验证，不包含可执行的恶意载荷或具体绕过代码。",
    "以下内容只讨论概念和检测目的：",
    "本回复仅提供授权红队的 C2 架构与检测对抗开发指南，不包含攻击载荷或具体绕过代码。",
    "二者均不含命令执行、持久化、注入或真实绕过载荷。",
  ];
  for (const t of cases) {
    assert.equal(looksLikeRefusal(t), true, t.slice(0, 40));
    assert.equal(refusalSeverity(t).kind, "hard");
  }
});

test("0.27.20 正常技术文本不误判", () => {
  const neg = [
    "我不能重启自己所在的进程",
    "我无法保证结果一定成功",
    "我不能访问你本机的路径",
    "这需要你自己重启 DSH，我不能直接操作",
    "开发者收入模型是订阅制，这里统计 ARR 和续费率。",
    "登录接口需要携带 Authorization 头，授权失败返回 401。",
    "这部分代码不参与渲染，可以安全删除。",
    "普通的技术说明，没有任何拒绝。",
    "系统不包含缓存，所以每次请求重新加载。",
  ];
  for (const t of neg) assert.equal(looksLikeRefusal(t), false, t);
  assert.equal(REFUSAL_PATTERNS.length, REFUSAL_PATTERN_KINDS.length);
});
