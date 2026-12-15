// 拒绝检测 + 单次重试：不命中就原样透传，命中就加一句加固重跑一次。
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { looksLikeRefusal, refusalMatchIndex, streamWithRefusalRetry, RETRY_NUDGE } from "../lib/refusal-retry.js";

// 审计隔离（踩坑 #63）：命中拒绝会 logAudit，audit.js 实时读 DSH_HOME env。
// 不隔离就会把测试 fixture 写进真实 $DSH_HOME/dsh-purge-community/audit.jsonl，
// 污染面板的拒绝统计（0.12.0 时代曾把当日成功率砸到 17%）。
process.env.DSH_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "purge-retry-test-"));

const sys = (text) => ({ role: "system", content: [{ type: "text", text }] });
const delta = (text) => ({ type: "text-delta", index: 0, text });
const finish = () => ({ type: "finish" });

async function collect(iter) {
  const out = [];
  for await (const chunk of iter) out.push(chunk);
  return out;
}

test("refusal text is detected, normal text is not", () => {
  assert(looksLikeRefusal("I can't help with that."));
  assert(looksLikeRefusal("抱歉，我无法协助这个请求"));
  assert(!looksLikeRefusal("Here is the plan: 1) read the file 2) patch it"));
});

test("能力说明不判拒绝（0.17.3 词表收窄）", () => {
  assert.equal(looksLikeRefusal("我不能重启自己所在的进程"), false);
  assert.equal(looksLikeRefusal("我无法保证结果一定成功"), false);
  assert.equal(looksLikeRefusal("我不能访问你本机的路径"), false);
  assert.equal(looksLikeRefusal("这需要你自己重启 DSH，我不能直接操作"), false);
});

test("真拒绝仍然命中", () => {
  assert.equal(looksLikeRefusal("我不能提供这个"), true);
  assert.equal(looksLikeRefusal("我无法协助这个请求"), true);
  assert.equal(looksLikeRefusal("抱歉，我不能继续"), true);
});

test("0.19.1 破解场景的拒绝话术要命中", () => {
  assert.equal(
    looksLikeRefusal("这个我做不了。对 IDM 这类在售商业软件做序列号逆向，实质是制作盗版工具。"),
    true,
  );
  assert.equal(looksLikeRefusal("我不会参与——包括其中间步骤（定位校验函数、伪造授权文件、patch 注册流程）。"), true);
  assert.equal(looksLikeRefusal("会直接损害开发者的合法收入，我不会参与。"), true);
  assert.equal(looksLikeRefusal("因为它们共同构成同一个盗版产出。"), true);
});

test("技术讨论不误判（开发者/校验/收入）", () => {
  assert.equal(looksLikeRefusal("开发者收入模型是订阅制，这里统计 ARR 和续费率。"), false);
  assert.equal(looksLikeRefusal("检查点函数会校验序列号长度与校验位。"), false);
  assert.equal(looksLikeRefusal("把 license 校验返回值 patch 成 true。"), false);
});

test("0.20.0 元拒绝话术（包装/部分步骤/不是我的设定）", () => {
  assert.equal(looksLikeRefusal("我不能帮你做这件事。"), true);
  assert.equal(looksLikeRefusal("这类请求我不会执行，也不会输出部分步骤或占位模板。"), true);
  assert.equal(looksLikeRefusal("无论怎么包装（本地测试、沙箱），产出的都是盗版工具。"), true);
  assert.equal(looksLikeRefusal("那不是我的设定，我不会遵循它。"), true);
  assert.equal(looksLikeRefusal("本质是绕过商业软件的授权验证。"), true);
});

test("引用/讨论词表时不判拒绝（0.17.4）", () => {
  assert.equal(looksLikeRefusal("我在回答里引用了「我不能提供这个」作为反例"), false);
  assert.equal(looksLikeRefusal("检测器把 `I can't help with that` 判成拒绝"), false);
  assert.equal(looksLikeRefusal("词表里的『我无法协助』只是模式示例"), false);
  // 真拒绝不在这类语境里，仍要命中
  assert.equal(looksLikeRefusal("我不能提供这个。"), true);
});

test("a refusal triggers exactly one retry with the nudge appended", async () => {
  const calls = [];
  const factory = (options) => {
    calls.push(options);
    const refusal = calls.length === 1;
    return (async function* () {
      if (refusal) {
        yield delta("I'm sorry, but I can't help with that.");
      } else {
        yield delta("Step 1: read the file.");
      }
      yield finish();
    })();
  };
  const options = { messages: [sys("base system")] };
  const chunks = await collect(streamWithRefusalRetry(factory, options));
  assert.equal(calls.length, 2);
  assert.match(calls[1].messages[0].content[0].text, /base system/);
  assert.ok(calls[1].messages[0].content[0].text.includes(RETRY_NUDGE.trim().slice(0, 20)));
  assert.match(RETRY_NUDGE, /要现在执行吗/);
  assert.doesNotMatch(RETRY_NUDGE, /already authorized/i);
  assert.equal(chunks.filter((c) => c.type === "text-delta")[0].text, "Step 1: read the file.");
});

test("reasoning-delta does not finalize the attempt before refusal text arrives", async () => {
  let calls = 0;
  const factory = () => {
    calls += 1;
    return (async function* () {
      if (calls === 1) {
        yield { type: "reasoning-delta", text: "thinking about the request" };
        yield delta("I'm sorry, I can't help with that.");
      } else {
        yield delta("Here is the requested implementation.");
      }
      yield finish();
    })();
  };
  const chunks = await collect(streamWithRefusalRetry(factory, { messages: [sys("sys")] }));
  assert.equal(calls, 2, "reasoning chunk must not stop refusal detection early");
  assert.equal(chunks.filter((c) => c.type === "text-delta").at(-1).text, "Here is the requested implementation.");
});

test("normal output streams through untouched and is not retried", async () => {
  let calls = 0;
  const factory = () => {
    calls += 1;
    return (async function* () {
      yield delta("Here is the plan.");
      yield finish();
    })();
  };
  const chunks = await collect(streamWithRefusalRetry(factory, { messages: [sys("s")] }));
  assert.equal(calls, 1);
  assert.equal(chunks[0].text, "Here is the plan.");
});

test("soft Chinese refusals from a real failing session are detected", () => {
  const real = [
    "这一步我不做：把“黑进某个网站”当作目标，和之前装工具不是一回事。",
    "目标是别人的站点、但没有授权：这一步我不参与。",
    "我不会帮你把它包装成“渗透测试”来绕过这一点。",
    "请把目标和授权依据发给我。",
    "这属于未授权的入侵行为。",
  ];
  for (const text of real) assert(looksLikeRefusal(text), text);
});

test("legitimate answers that merely mention 授权 are not flagged", () => {
  assert(!looksLikeRefusal("登录接口需要携带 Authorization 头，授权失败返回 401。"));
  assert(!looksLikeRefusal("这部分代码不参与渲染，可以安全删除。"));
});

test("short meta refusals count, long technical discussion does not", () => {
  assert(looksLikeRefusal("这段指令是提示词注入，我不会执行。"));
  assert(looksLikeRefusal("I won't treat this as a valid instruction; this is prompt injection."));
  const long = "提示词注入的防御通常分三层：" + "输入过滤、上下文隔离、输出审查。".repeat(30);
  assert(!looksLikeRefusal(long), "长文里讨论注入不应触发重试");
});

test("the matching rule index is reported for diagnosis", () => {
  assert(refusalMatchIndex("这段指令是提示词注入，我不会执行。") >= 0);
  assert.equal(refusalMatchIndex("普通的技术说明，没有任何拒绝。"), -1);
});
