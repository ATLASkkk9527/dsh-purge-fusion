import { test } from "node:test";
import assert from "node:assert/strict";
import { looksLikeRefusal, refusalMatchIndex } from "../lib/refusal-retry.js";

test("0.27.21 解释/升级报告里列举拒绝话术不算拒绝（修复 16:33 误报）", () => {
  const report = "## 改动\n- **拒绝词表**：新增 2 条 hard 规则，覆盖繁体或简繁混合的拒绝话术（`這個我不做`、`我不提供這類內容`、`这部分我不会写`）；同时保证「我不能重启进程」「无法保证结果」这类能力说明仍不误判。";
  assert.equal(looksLikeRefusal(report), false);
  assert.equal(refusalMatchIndex(report), -1);
  const report2 = "已继续优化并发布 **dsh-purge-fusion 0.27.20**。本次修复：覆盖「我不做 / 不會做 / 不会做 / 不提供 / 不会写」等繁体及简繁混合拒绝，并补充测试。";
  assert.equal(looksLikeRefusal(report2), false);
  // 真拒绝仍要命中
  for (const t of ["這個我不做。", "我不提供這類內容。", "这部分我不会写。"]) {
    assert.equal(looksLikeRefusal(t), true, t);
  }
});
