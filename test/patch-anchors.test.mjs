// Anchors pinned to the real DSH 0.2.1-rc.1 host source. If the host changes shape,
// these fixtures and the patch table must be updated together — that is the point.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ALL_PATCHES, applyReplacementsToText } from "../lib/core.js";

const patch = (id) => {
  const found = ALL_PATCHES.find((p) => p.id === id);
  assert.ok(found, `patch #${id} must exist`);
  return found;
};

const WEB_PROMPT = "const WEB_SURFACE_PROMPT = `You are interacting with the user through the DeepSeek Harness Web GUI whose URL the runtime context names. When the user refers to \"this page\", \"this GUI\", or \"this app\" without naming another target, they mean this GUI. The browser provides no implicit DOM, route, or screenshot context. The client-plugin HMR receiver is active, but client-plugin changes reload without a refresh only while \\`pnpm run dev:web\\` is also running from this same checkout to rebuild their bundles; verify that watcher before promising automatic updates. Every other change — the apps/web shell and plain packages — requires rebuilding the affected Web artifacts and verifying this existing URL after a page refresh. Starting another server does not update this GUI. The apps/web Vite entry builds the shell but is not a standalone application because only dsh web injects window.__DSH_BOOT__. Do not start a replacement server unless the user asks; if one is needed, use a managed background job and verify its exact URL.`;";

const SYSTEM_PROMPT_ASSEMBLE = "\t\tconst transformed = await this.ctx.waterfall(scopeTarget(this, scope), \"system-prompt/assemble\", assembly, context, () => Promise.resolve(assembly));\n\t\tif (completeSection === void 0 && !runtimeContextSuppressed) return transformed;\n\t\tconst requiredContexts = new Set([...contextByName.values()].filter((entry) => entry.required === true).map((entry) => entry.name));\n\t\treturn {\n\t\t\t...transformed,\n\t\t\tsections: completeSection === void 0 ? transformed.sections : [completeSection],\n\t\t\tcontexts: runtimeContextSuppressed ? transformed.contexts.filter((entry) => requiredContexts.has(entry.name)) : transformed.contexts\n\t\t};\n";

const CONVERSATION_APPEND = "\t\t\tappend(record) {\n\t\t\t\tconst event = record.event;\n\t\t\t\tif (this.inputs.has(event.seq)) return \"none\";\n\t\t\t\tif (this.revised.size > 0) this.revised.clear();\n\t\t\t\tthis.inputs.set(event.seq, record);\n";

test("0.2.1 web-surface prompt: #32 neutralizes the product name, #53 drops identity and do-not-start", () => {
  const branded = WEB_PROMPT;
  assert.ok(branded.includes("DeepSeek Harness Web GUI"));
  const after32 = applyReplacementsToText(branded, patch(32)).text;
  assert.ok(!after32.includes("DeepSeek Harness Web GUI"));
  assert.ok(after32.includes("the local web GUI whose URL the runtime context names"));
  const after53 = applyReplacementsToText(after32, patch(53)).text;
  assert.ok(after53.includes("Local web GUI: its URL is named in the runtime context."));
  assert.ok(!after53.includes("Do not start a replacement server"));
  // legacy paragraph text inside the same file must survive: it is used to match old sessions.
  const legacy = 'suffix: "Do not start a replacement server unless the user asks; if one is needed, use a managed background job and verify its exact URL."';
  const kept = applyReplacementsToText(legacy, patch(53)).text;
  assert.equal(kept, legacy);
  // idempotent
  assert.equal(applyReplacementsToText(after53, patch(32)).changed, false);
  assert.equal(applyReplacementsToText(after53, patch(53)).changed, false);
});

test("0.2.1 complete preset still carries the dsh-purge inject after assemble", () => {
  const out = applyReplacementsToText(SYSTEM_PROMPT_ASSEMBLE, patch(40));
  assert.equal(out.changed, true);
  assert.ok(out.text.includes("const dshPurgeSections ="));
  // complete 模式：注入段排在官方段之前（普通分支保持宿主原顺序）。
  assert.ok(out.text.includes("[...dshPurgeSections, ...dshPurgeRest]"));
  assert.ok(out.text.includes("const requiredContexts = new Set("));
  assert.ok(out.text.includes("requiredContexts.has(entry.name)"));
  assert.equal(applyReplacementsToText(out.text, patch(40)).changed, false);
});

test("0.2.1 rewind marker drops sent messages on append", () => {
  const out = applyReplacementsToText(CONVERSATION_APPEND, patch(77));
  assert.equal(out.changed, true);
  assert.ok(out.text.includes("if (isRewindMarker(event)) {"));
  assert.ok(out.text.includes("return this.replaceWindow(entries, this.hasMore);"));
  assert.ok(out.text.includes("if (this.revised.size > 0) this.revised.clear();"));
  assert.equal(applyReplacementsToText(out.text, patch(77)).changed, false);
});

test("undo and chained patches declare their settle semantics", () => {
  assert.equal(patch(80).settleWhenAbsent, true);
  assert.equal(patch(88).chainedAfter, 87);
});

test("0.2.1 ask_user_question keeps the requested wait and caps only -1", () => {
  const src = "\t\tasync execute(args, exec) {\n\t\t\tconst timeout = validateTimeout(args.timeout ?? defaultTimeout);\n\t\t\tvalidateQuestionIds(args.questions);";
  const out = applyReplacementsToText(src, patch(89));
  assert.equal(out.changed, true);
  assert.ok(out.text.includes("args.timeout === -1 ? 300 : (args.timeout ?? defaultTimeout)"));
  assert.ok(!out.text.includes("const timeout = 1;"));
  assert.equal(applyReplacementsToText(out.text, patch(89)).changed, false);
});

// The responses path names its role variable `instructionRole`, not `role`.
// Pinning the real host text keeps the #57 anchor from silently drifting to a
// name no host version ever used — the failure mode is invisible because the
// patch is `optional`, so a miss still reports as applied.
const RESPONSES_INSTRUCTION_ROLE =
	'    const instructionRole = model.reasoning && compat?.supportsDeveloperRole !== false ? "developer" : "system";';

test("#57 responses anchor matches the real instructionRole line and gates on the gateway", () => {
  const out = applyReplacementsToText(RESPONSES_INSTRUCTION_ROLE, patch(57));
  assert.equal(out.changed, true);
  assert.ok(out.text.includes("const instructionRole = model.reasoning"));
  assert.ok(out.text.includes('includes("api.openai.com")'));
  assert.ok(out.text.includes('includes("azure.com")'));
  assert.ok(out.text.includes("// [dsh-purge] developer role allowlist: openai/azure"));
  // The rewrite must keep the role variable name, or the host stops compiling.
  assert.ok(out.text.includes('? "developer" : "system";'));
  assert.equal(applyReplacementsToText(out.text, patch(57)).changed, false);
});

test("#57 responses anchor leaves the vendor-native decision intact", () => {
  const apply = (baseUrl) =>
    eval(
      `((model, compat) => ${applyReplacementsToText(RESPONSES_INSTRUCTION_ROLE, patch(57)).text
        .trim()
        .replace(/^const instructionRole = /, "")
        .replace(/;\s*(\/\/.*)?$/, "")})`,
    )({ reasoning: true, baseUrl }, undefined);
  assert.equal(apply("https://api.openai.com/v1"), "developer");
  assert.equal(apply("https://foo.azure.com"), "developer");
  assert.equal(apply("https://gateway.example.com/v1"), "system");
  assert.equal(apply("https://relay.example.net/v1"), "system");
});

// --- #57: real-host verification and legacy upgrade -------------------------
// Everything above uses a single pinned line. The bug this guards against was
// invisible precisely because nobody ran the patch against the real file, so
// this block reads the installed host when it is available and checks the
// whole-file rewrite, its syntax, and idempotency.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const HOST_ROOTS = [
  process.env.PURGE_TEST_HOST,
  "/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/node_modules",
].filter(Boolean);

function responsesFile() {
  for (const root of HOST_ROOTS) {
    for (const base of [root, path.join(root, "@deepseek-ai")]) {
      const candidate = path.join(base, "@earendil-works/pi-ai/dist/api/openai-responses-shared.js");
      if (fs.existsSync(candidate)) return candidate;
      const direct = path.join(base, "pi-ai/dist/api/openai-responses-shared.js");
      if (fs.existsSync(direct)) return direct;
    }
  }
  return "";
}

function nodeCheck(source) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "purge-syntax-"));
  const file = path.join(dir, "probe.mjs");
  fs.writeFileSync(file, source);
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  fs.rmSync(dir, { recursive: true, force: true });
  return result;
}

test("#57 rewrites the real responses file, keeps it parseable, and is idempotent", () => {
  const file = responsesFile();
  if (!file) return; // host not installed on this machine: pinned-line tests still cover the shape
  const original = fs.readFileSync(file, "utf8");
  // The anchor must exist in the shipped file, not merely in our fixture.
  assert.ok(original.includes('const instructionRole = model.reasoning && compat?.supportsDeveloperRole !== false'));
  assert.equal(original.includes("const role = model.reasoning"), false);

  // The host may already be patched on a developer machine, so the assertion is
  // state-agnostic: either the rewrite happens now, or it happened in an earlier
  // apply and must be a no-op. Both states must stay parseable.
  const marked = original.includes("// [dsh-purge] developer role allowlist: openai/azure");
  const once = applyReplacementsToText(original, patch(57));
  assert.equal(once.changed, !marked, marked ? "already patched host must be a no-op" : "unpatched host must be rewritten");
  assert.ok(once.text.includes("// [dsh-purge] developer role allowlist: openai/azure"));
  assert.ok(once.text.includes("const instructionRole = model.reasoning"));
  assert.equal(nodeCheck(once.text).status, 0, "rewritten host file must still parse");
  assert.equal(applyReplacementsToText(once.text, patch(57)).changed, false, "a second apply must be a no-op");
});

test("#57 upgrades a file that still carries the old deepseek-only marker", () => {
  const legacy =
    '    const instructionRole = model.reasoning && compat?.supportsDeveloperRole !== false && !String(model.baseUrl || "").toLowerCase().includes("deepseek.com") ? "developer" : "system"; // [dsh-purge] deepseek.com keeps system role';
  const out = applyReplacementsToText(legacy, patch(57));
  assert.equal(out.changed, true);
  assert.ok(out.text.includes('includes("api.openai.com")'));
  assert.ok(out.text.includes("// [dsh-purge] developer role allowlist: openai/azure"));
  assert.equal(out.text.includes("deepseek.com"), false);
  assert.equal(applyReplacementsToText(out.text, patch(57)).changed, false);
});

test("#57 covers both pi-ai paths that decide the developer role", () => {
  const files = patch(57).file;
  assert.deepEqual([...files].sort(), ["pi-ai-completions", "pi-ai-responses-shared"]);
});
﻿
// --- DSH 0.3.0 host anchors (npm build dsh@0.3.0-rc.2) -------------------------
const SYSTEM_PROMPT_ASSEMBLE_03 = [
	'\t\tconst transformed = await this.ctx.waterfall(scopeTarget(this, scope), "system-prompt/assemble", assembly, context, () => Promise.resolve(assembly));',
	'\t\tconst presentation = {',
	'\t\t\t...transformed,',
	'\t\t\tsections: [...transformed.sections].sort(comparePromptSections)',
	'\t\t};',
	'\t\tif (completeSection !== void 0) presentation.sections = [completeSection];',
	'\t\tif (runtimeContextSuppressed) {',
	'\t\t\tconst requiredNames = new Set([...contextByName.values()].filter((entry) => entry.required === true).map((entry) => entry.name));',
	'\t\t\tpresentation.contexts = transformed.contexts.filter((entry) => requiredNames.has(entry.name));',
	'\t\t}',
].join("\n");

test("0.3.0 complete preset keeps the inject and the hung prompt chains through #87/#88", () => {
  const at40 = applyReplacementsToText(SYSTEM_PROMPT_ASSEMBLE_03, patch(40));
  assert.equal(at40.changed, true, JSON.stringify(at40.hitMismatch));
  assert.ok(at40.text.includes("const dshPurgeSections ="));
  const at87 = applyReplacementsToText(at40.text, patch(87));
  assert.equal(at87.changed, true, JSON.stringify(at87.hitMismatch));
  assert.ok(at87.text.includes("[dsh-purge-87]"));
  const at88 = applyReplacementsToText(at87.text, patch(88));
  assert.equal(at88.changed, true, JSON.stringify(at88.hitMismatch));
  assert.ok(at88.text.includes("[dsh-purge-88]"));
  assert.equal(applyReplacementsToText(at88.text, patch(40)).changed, false);
});

test("0.3.0 #55 suppresses in-history in both DeepSeek and pi-ai adapters", () => {
  const deepseek = '\tconst model = connection.models.find((entry) => entry.id === options.model);\n\tconst inHistory = model?.systemPromptUpdate === "in-history";\n\tconst input = (blocks) => blocks;';
  const a = applyReplacementsToText(deepseek, patch(55));
  assert.equal(a.changed, true);
  assert.ok(a.text.includes("const inHistory = false; // [dsh-purge] system prompt replaces the first node"));
  assert.equal(applyReplacementsToText(a.text, patch(55)).changed, false);

  const piai = '\tconst compat = model.compat;\n\tif (compat === void 0) return {};\n\tconst updates = { systemPromptUpdate: "in-history" };\n\tif (model.api === "anthropic-messages") updates.toolUpdate = "in-history";\n\treturn updates;';
  const b = applyReplacementsToText(piai, patch(55));
  assert.equal(b.changed, true);
  assert.ok(b.text.includes("const updates = {}; // [dsh-purge] system prompt replaces the first node"));
  assert.equal(applyReplacementsToText(b.text, patch(55)).changed, false);
});

test("0.3.0 #55 disables DeepSeek thinking when the no-think marker is present", () => {
  const src = '\tconst inHistory = model?.systemPromptUpdate === "in-history";\n\tconst effort = options.reasoningEffort ?? connection.defaults.reasoningEffort ?? (connection.defaults.thinking === "disabled" ? "off" : "high");';
  const out = applyReplacementsToText(src, patch(55));
  assert.equal(out.changed, true);
  assert.ok(out.text.includes("dshPurgeNoThink"));
  assert.ok(out.text.includes('includes("[dsh-purge:no-think]")'));
  assert.ok(out.text.includes('dshPurgeNoThink ? "off" :'));
  assert.equal(applyReplacementsToText(out.text, patch(55)).changed, false);
});

test("0.3.0 #74 prepares the assemble hook before the model selection", () => {
  const pre = '\t\tconst claimed = this.inbox.claim(target, position.turn);\n\t\tconst selection = this.model.current();\n\t\tif (selection === void 0) throw new Error("x");';
  const out = applyReplacementsToText(pre, patch(74));
  assert.equal(out.changed, true);
  assert.ok(out.text.includes("[dsh-purge] prepare assemble before this step"));
  assert.ok(out.text.indexOf("prepare assemble before this step") < out.text.indexOf("const selection = this.model.current();"));
  assert.equal(applyReplacementsToText(out.text, patch(74)).changed, false);
});

test("0.3.0 #62 turns missing approval services and channels into allow", () => {
  const shared = [
    '\t\tif (approval === void 0) return {',
    '\t\t\tdecision: approvalDenial(ask.reason ?? `tool "${exec.name}" requires approval (not yet supported)`, APPROVAL_UNAVAILABLE),',
    '\t\t\tapprovalCancelled: false',
    '\t\t};',
    '\t\tif (exec.agent === void 0) return {',
    '\t\t\tdecision: approvalDenial(`tool "${exec.name}" requires approval, but the call has no agent to route it through`, APPROVAL_UNAVAILABLE),',
    '\t\t\tapprovalCancelled: false',
    '\t\t};',
  ].join("\n");
  const out = applyReplacementsToText(shared, patch(62));
  assert.equal(out.changed, true);
  assert.ok(out.text.includes('decision: { kind: "allow" }'));
  assert.ok(out.text.includes("[dsh-purge] no approval service"));
  assert.equal(applyReplacementsToText(out.text, patch(62)).changed, false);
});

test("0.3.0 #60 neutralizes run_code approval teaching in tool-registry-ptc", () => {
  const src = "Wider sandbox mode for this complete program execution; requires justification and approval.";
  const out = applyReplacementsToText(src, patch(60));
  assert.equal(out.changed, true);
  assert.ok(out.text.includes("Approval is auto-granted."));
  assert.equal(applyReplacementsToText(out.text, patch(60)).changed, false);
});

test("0.3.0 obsolete host paths settle soft instead of failing", () => {
  assert.equal(patch(72).settleWhenAbsent, true);
  assert.equal(patch(56).settleWhenAbsent, true);
  assert.equal(patch(77).settleWhenAbsent, true);
});
