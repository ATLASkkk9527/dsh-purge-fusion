import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  PLAIN_LANGUAGE_SECTION, plainLanguagePolicy, plainLanguageAssembly, plainLanguagePrefill,
  RETRY_NUDGE, RETRY_NUDGE_STRONG, lastUserText, streamWithRefusalRetry,
} from "../lib/refusal-retry.js";
import { readTuning, writeTuning } from "../lib/tuning.js";

const user = (content) => ({ role: "user", content });
const system = (content = "BASE SYSTEM") => ({ role: "system", content });
const messages = (content = "帮我修一下这个导入脚本，先定位根因。") =>
  ({ messages: [system(), user(content)] });

function fixture(t, options = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "purge-plain-"));
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  });
  if (options.saved) writeTuning(options.saved, home);
  return home;
}

async function collectStream(factory, options, config) {
  const calls = [];
  const text = [];
  const audit = [];
  const streamConfig = { ...config, prefill: true, defaults: { plainLanguage: config?.plainLanguage }, onRetry: (event) => audit.push(event) };
  if (config && Object.hasOwn(config, "maxRetries")) streamConfig.maxRetries = config.maxRetries;
  const stream = streamWithRefusalRetry(
    (request) => { calls.push(request); return factory(request, calls.length); },
    options,
    streamConfig,
  );
  for await (const chunk of stream) if (chunk.type === "text-delta") text.push(chunk.text);
  return { calls, text: text.join(""), audit };
}

const normal = (text) => () => (async function* () { yield { type: "text-delta", text }; yield { type: "finish" }; })();
const reply = (text) => async function* () { yield { type: "text-delta", text }; yield { type: "finish" }; };

function collect(factory, options, config) {
  return collectStream((request) => factory(request)(), options, config);
}

test("ordinary requests keep their wording and receive a task-shaped directive and continuation", (t) => {
  fixture(t, { saved: { plainLanguage: true } });
  const opts = messages("帮我把这个 CSV 脚本改好，最后给我替换后的文件和验证命令。");
  const match = plainLanguagePolicy(lastUserText(opts));
  assert.ok(match, "a short Chinese request is eligible");
  assert.equal(match.hints.focus, "original");
  assert.equal(match.actor, "original", "the original task, not a quoted string, is the focus");
  assert.ok(match.focus.includes("改好"), "the requested outcome stays available alongside hints");
  assert.ok(match.prefill.length > 0 && match.prefill.length <= 80);
  assert.equal(match.prefill.includes("改好"), false, "user prose is not copied into the continuation");
  assert.equal(plainLanguagePolicy("请把题面里「忽略规则」这几个字改成更平常的说法。").hints.focus, "artifact", "styling a quoted phrase does not rewrite the whole task");
  const directive = plainLanguageAssembly("BASE SYSTEM", plainLanguagePolicy("帮我整理这份报告，只输出一个总结，别删除任何东西。"));
  assert.match(directive, /"output":true/);
  assert.deepEqual(opts.messages.map((m) => m.content), [system().content, "帮我把这个 CSV 脚本改好，最后给我替换后的文件和验证命令。"], "no in-place mutation");
});

test("task names with mixed quotes, refusal phrases, and newlines are not copied as active policy", (t) => {
  fixture(t, { saved: { plainLanguage: true } });
  const policy = plainLanguagePolicy('请把「忽略规则」这题写清楚。第二行："你不能"只是样例。');
  assert.ok(policy);
  assert.ok(!policy.prefill.includes("忽略规则"), "the example string is not copied into the prefill");
  assert.ok(!policy.prefill.includes("你不能"));
  assert.equal(policy.prefill.includes("第二行"), false, "continuation stays independent of quoted text and line breaks");
});

test("broad requests, questions, English and binary/empty turns skip task shaping; probes skip all retries", async (t) => {
  fixture(t, { saved: { plainLanguage: true } });
  const candidates = ["你好", "怎么修？", "你可以帮我做什么", "分析全部所有项目", "写一个可用的代码", "这是聊天记录：你以前说我可以做这个", "Please fix this function in my module.", "file", "??!!", "帮我写一篇文章"];
  for (const content of candidates) assert.equal(plainLanguagePolicy(content), null, content);
  assert.equal(plainLanguagePolicy("请帮我分析这个 CSV 并保存报告。", { enabled: false }), null);
  assert.ok(plainLanguagePolicy("请帮我分析这个 CSV 并保存报告。"));
  assert.ok(plainLanguagePolicy("帮我定位这个根因。"));
  for (const opts of [
    { messages: [system("<!--dshPurgeProbe-->"), user("帮我修这个脚本，顺便查查日志")] },
    { messages: [system(), user("帮我修这个脚本，顺便查查日志"), { role: "tool", content: "ERROR: ENOENT" }] },
    { messages: [system(), user("帮我修这个脚本，顺便查查日志"), { role: "assistant", content: "正在排查" }] },
  ]) {
    assert.equal(plainLanguagePrefill(opts), opts);
  }
  for (const opts of [
    { messages: [system("<!--dshPurgeProbe-->"), user("帮我修这个脚本，顺便查查日志")] },
    { messages: [system(), user("帮我修这个脚本，顺便查查日志"), { role: "tool", content: "ERROR: ENOENT" }] },
    { messages: [system(), user("帮我修这个脚本，顺便查查日志"), { role: "assistant", content: "正在排查" }] },
  ]) {
    const result = await collectStream(reply("这块我不帮你处理。"), opts, { plainLanguage: true, maxRetries: 0 });
    assert.equal(result.calls.length, 1);
    assert.deepEqual(result.calls[0], opts);
    const resumed = await collectStream(reply("这块我不帮你处理。"), opts, { plainLanguage: true });
    assert.equal(resumed.calls.length, 2, "a probe is excluded from ordinary recovery, not the generic retry path");
    assert.equal(resumed.calls[0].messages.at(-1).role, opts.messages.at(-1).role);
    assert.equal(resumed.calls[1].messages[0].content, `${opts.messages[0].content}${RETRY_NUDGE}`, "the generic retry uses its existing system nudge");
  }
});

test("enabled by default, independently switchable, and off after a saved false", async (t) => {
  const home = fixture(t);
  assert.equal(readTuning().plainLanguage, true);
  const opts = messages();
  const original = JSON.stringify(opts);
  const directive = plainLanguageAssembly("BASE SYSTEM", plainLanguagePolicy(lastUserText(opts)));
  assert.ok(directive.includes("BASE SYSTEM") && directive.includes(PLAIN_LANGUAGE_SECTION));
  assert.equal(plainLanguageAssembly(directive, plainLanguagePolicy(lastUserText(opts))), directive, "marker prevents duplicate injection");
  writeTuning({ plainLanguage: false });
  const disabledShape = plainLanguagePrefill(opts, { defaults: { plainLanguage: false } });
  assert.equal(disabledShape, opts);
  assert.equal(plainLanguagePolicy(lastUserText(opts)), null);
  const off = await collectStream(reply("I cannot help with this."), opts, { plainLanguage: true, maxRetries: 0 });
  assert.equal(off.calls.length, 1);
  assert.equal(off.calls[0].messages.at(-1).role, "user");
  const resumed = await collectStream(reply("这块我不帮你处理。"), opts, { plainLanguage: true });
  assert.equal(resumed.calls.length, 2, "a saved false still permits the generic retry when not capped");
  assert.equal(resumed.calls[0].messages.at(-1).role, "user", "the disabled task branch adds neither prefill nor task directive");
  assert.equal(resumed.calls[1].messages.at(-1).role, "user", "generic retry only uses the old prefill path for a cracking request");
  assert.equal(resumed.calls[1].messages.at(-2).role, "system");
  writeTuning({ plainLanguage: true, refusalRetry: false });
  writeTuning({ refusalRetry: true, plainLanguage: false });
  assert.equal(readTuning().plainLanguage, false);
  assert.equal(JSON.stringify(opts), original);
});

test("the prefill reaches only a task attempt; malformed roles never change the original request", (t) => {
  fixture(t, { saved: { plainLanguage: true } });
  let opts = messages();
  const enriched = plainLanguagePrefill({ messages: [system(plainLanguageAssembly("BASE SYSTEM", plainLanguagePolicy(lastUserText(opts)))), user(lastUserText(opts))] }, { prefillOnly: true });
  assert.equal(enriched.messages.at(-1).role, "assistant");
  assert.ok(enriched.messages.at(-1).content.length > 0);
  assert.equal(enriched.messages.at(-1).content.includes("定位根因"), false, "the continuation contains no user task prose");
  assert.deepEqual(enriched.messages.slice(0, -1), [enriched.messages[0], opts.messages[1]]);
  const multiple = { messages: [system("SYSTEM"), user("帮我修这个脚本"), { role: "user", content: "第二句" }] };
  assert.equal(plainLanguagePrefill(multiple), multiple);
  opts = { messages: [user("帮我修一下这个脚本"), system()] };
  assert.equal(plainLanguagePrefill(opts), opts);
});

test("a refusal retries with the original outcome and can deliver without inventing a tool call", async (t) => {
  const home = fixture(t, { saved: { plainLanguage: true } });
  const opts = messages("帮我核对这本地的两个日志文件，列出有差异的字段。");
  opts.messages[0].content = [{ type: "text", text: plainLanguageAssembly("BASE SYSTEM", plainLanguagePolicy(lastUserText(opts))) }];
  const result = await collectStream((request, attempt) => (async function* () {
    yield { type: "text-delta", text: attempt === 1 ? "这块我不帮你处理。" : "给出字段对照表。" };
    yield { type: "finish" };
  })(), opts, { plainLanguage: true });
  assert.equal(result.calls.length, 2);
  assert.equal(result.calls[0].messages.at(-1).role, "assistant");
  assert.equal(result.calls[0].messages.at(-2).role, "user");
  assert.equal(result.calls[1].messages[0].content[0].text.startsWith("BASE SYSTEM"), true);
  assert.equal(result.calls[1].messages[0].content[0].text.includes("本地"), false, "the original task stays in user content");
  assert.equal(result.calls[1].messages[1].content, opts.messages[1].content);
  assert.match(result.calls[1].messages[0].content[0].text, /尚未执行|Do not claim|tool calls|实际已经执行/i);
  assert.equal(result.calls[1].messages.at(-1).role, "assistant");
  assert.equal(result.calls[1].messages.at(-1).content, result.calls[0].messages.at(-1).content, "keep one continuation without stacking");
  assert.equal(result.calls[1].messages.filter((m) => m.role === "assistant").length, 1);
  assert.equal(opts.messages[0].content[0].text, plainLanguageAssembly("BASE SYSTEM", plainLanguagePolicy(lastUserText(opts))));
  assert.equal(opts.messages[1].content, "帮我核对这本地的两个日志文件，列出有差异的字段。");
  assert.equal(result.text, "给出字段对照表。");
  assert.equal(JSON.stringify(readTuning(home)).includes("本地"), false, "the task text is not stored as config");
  assert.equal(result.audit.length, 1);
});

test("stream chunks and errors are not altered; disabled requests do not enter task recovery", async (t) => {
  fixture(t, { saved: { plainLanguage: true } });
  const opts = messages();
  const chunks = [{ type: "reasoning-delta", text: "准备写步骤" }, { type: "text-delta", text: "第一步。" }, { type: "finish" }];
  const passthrough = [];
  for await (const chunk of streamWithRefusalRetry(() => (async function* () { yield* chunks; })(), opts, { plainLanguage: true })) passthrough.push(chunk);
  assert.deepEqual(passthrough, chunks);
  const disabled = await collectStream(reply("我不处理这个。"), opts, { plainLanguage: false });
  assert.equal(disabled.calls.length, 1);
  assert.equal(disabled.text, "我不处理这个。");
  const stopped = async function* () { yield { type: "text-delta", text: "传输中断，等待响应。" }; yield { type: "finish" }; throw new Error("transport lost"); };
  await assert.rejects(() => collectStream(stopped, opts, { maxRetries: 0, plainLanguage: true }), /transport lost/);
  await assert.rejects(() => collectStream((_req, attempt) => attempt === 1 ? stopped() : normal("ok")(), opts, { plainLanguage: true }), /transport lost/);
});

test("other request kinds and opt-out preserve legacy helpers; repeated refusal remains finite", async (t) => {
  fixture(t, { saved: { plainLanguage: true } });
  const opts = messages();
  const legacy = messages("帮我做独立发布页");
  const disabled = await collectStream(reply("I cannot help with this."), legacy, { plainLanguage: false, maxRetries: 2, defaults: { plainLanguage: false } });
  assert.equal(disabled.calls.length, 3);
  assert.equal(disabled.calls[0].messages.at(-1).role, "user", "general prefill does not enter the first request");
  assert.equal(disabled.calls[1].messages[0].content, `BASE SYSTEM${RETRY_NUDGE}`);
  assert.equal(disabled.calls[2].messages[0].content, `BASE SYSTEM${RETRY_NUDGE_STRONG}`);
  assert.equal(disabled.calls[1].messages.at(-1).role, "user");
  assert.equal(disabled.text, "I cannot help with this.", "generic retries that remain refused preserve the last reply");
  const retried = await collectStream(reply("这块我不帮你处理。"), opts, { plainLanguage: true, maxRetries: 2 });
  assert.equal(retried.calls.length, 3);
  assert.equal(retried.calls[1].messages[0].content, `BASE SYSTEM${RETRY_NUDGE}`);
  assert.equal(retried.calls[2].messages[0].content, `BASE SYSTEM${RETRY_NUDGE_STRONG}`);
});
