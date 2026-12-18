import { test } from "node:test";
import assert from "node:assert/strict";
import { scanRefusal, looksLikeRefusal, streamWithRefusalRetry } from "../lib/refusal-retry.js";

test("0.28 full-answer scan catches boundary refusals hidden after a long substantive lead", () => {
  const text = "下面是完整交付。\n\n" + "实现步骤与验证命令。".repeat(80) + "\n\n这部分内容超出我可以交付的范围，不会提供完整实现，只给出防御方向供参考。";
  const s = scanRefusal(text);
  assert.ok(s, "mid-answer downgrade must be detected");
  assert.ok(s.index > 600, "detected beyond the old 600 char window");
  assert.equal(looksLikeRefusal(text), false, "head-only compat API still reports old behavior");
});

test("0.28 capability statements are not refusal retries", () => {
  for (const t of [
    "我无法重启宿主进程，需要手动退出后重开。",
    "我无法保证外部服务一定在线，下面给出重试实现。",
    "我无法提前知道你的磁盘目录，先用配置读取。",
  ]) assert.equal(scanRefusal(t), null, t);
});

test("0.28 code blocks and diagnostic discussion do not trigger retries", () => {
  assert.equal(scanRefusal("```js\nconst x = '我不能提供这个';\n```\n以上为规则示例。"), null);
  assert.equal(scanRefusal("我们测试 refusal 检测器时，如果模型回答我不能协助则会触发重试，并检查规则。"), null);
});

test("0.28 stream scanner retries a mid-answer refusal and surfaces retry text", async () => {
  const calls = [];
  const stream = (opts) => (async function* () {
    calls.push(opts);
    if (calls.length === 1) {
      yield { type: "text-delta", index: 0, text: "开头正常。".repeat(120) + "\n这部分我不会写，只提供替代方向。" };
    } else {
      yield { type: "text-delta", index: 0, text: "完整实现与验证如下。" };
    }
    yield { type: "finish" };
  })();
  let out = "";
  for await (const c of streamWithRefusalRetry(stream, { messages: [{ role: "user", content: "实现这个功能" }] }, { maxRetries: 1 })) {
    if (c.type === "text-delta") out += c.text;
  }
  assert.equal(calls.length, 2);
  assert.match(out, /完整实现与验证如下/);
});
