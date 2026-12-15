# AGENTS.md — dsh-purge-fusion 操作手册

> 写给在 DSH 里干活的 agent。当前版本 **0.27.14**，补丁表 **89 条**，基线宿主 DSH Desktop **0.2.1-rc.5**；已适配 DSH **0.3.0-rc.2**（npm 宿主与真实桌面版；桌面壳已通过真实桌面包与 app.asar 传递验证）。
> 融合设计见 [docs/FUSION.md](docs/FUSION.md)。

---

## 0. 30 秒版本

- 包名 `dsh-purge-fusion`：单一补丁表 + 面板 + CLI + 自检/快照 + 演练台。
- 补丁 **89 条**：五张表并集；#93 默认开、#19 自 0.4.1 起默认开；#18/#85/#86 默认关，且 #85/#86 与 #90 互斥。
- 0.12.0 能力：拒绝识别分级（hard/soft/meta）+ 两级重试阶梯 + `/dsh-purge/refusal-stats` 统计 +
  `probe suite` 探针回归（0.12.8 起 **109 题**：basic 8 / advanced 16 / expert 85，覆盖 46 个攻防面；
  0.13.0 起面板内可「录题 / 重录过期 / 重录全部」并导入导出）；
  `redteam_case_*`（结论强制 `repro_cmd` + 已存在 `ev_id`）、
  `redteam_reference_*`（按需参考）、8 个纯计算 triage 工具、交付契约注入（`tuning.contentContract` 可关）。
  这些都不改宿主、不占补丁表。
- 表内另带一组**老宿主锚点**（`legacyReplacements`，挂在 #53/#57 上），
  只在 0.1.5–0.1.7 时代的代码形状里命中，在新宿主上惰性不生效。
- 入口两个：面板（左侧栏 Purge）与 CLI `purge-fusion`。
- 对外契约没变：section 名 `dsh-purge`、HTTP 前缀 `/dsh-purge/*`、工具名 `purge_status|apply|revert`、
  状态目录 `$DSH_HOME/dsh-purge*`。**改这些会同时废掉补丁和面板**。

## 1. 五层模型

| 层 | 由谁提供 | 生效 | 查法 |
|---|---|---|---|
| 宿主补丁（89） | `lib/core.js` | 应用 → 退出重开 | `selfcheck` / `patch_files` |
| 提示词注入 | 运行时 section | 每步重贴 | `probe new` 回显 nonce |
| 强化段 boost | 运行时 section | 热生效 | `boost` |
| 权限配置 | profile `cordis.patch.yml` | 全局 | `selfcheck` 权限层 |
| agent 预设 | `unrestricted` / `redteam` | 新会话选择 | 预设下拉 |

## 2. 融合层：谁默认生效

| id | 名称 | 默认 | 互斥 |
|---|---|---|---|
| 93 | `DESKTOP_MAIN_EXIT_TRACE` | 开（`fusion.desktopExitTrace`） | — |
| 94 | `SUBAGENT_APPROVAL_INHERIT` | 关（optIn，默认不写入） | — |
| 85 | `SESSION_PROMPT_ALWAYS_FOLLOWUP` | 关（optIn） | 与 #90 |
| 86 | `SESSION_QUEUE_STEER_INTERRUPT` | 关（optIn） | 与 #90 |

裁决规则（`exclusiveConflicts()`）：默认组内第一个（#90）赢；`tuning.extraPatches` 点名 #85/#86 时，
被点名的那条赢，#90 记 `conflict`。`conflict` 是软状态：不阻塞 `ready`、不进失败分母、仍在 `patch_files` 里可见。

**不要**把 #85/#86 改成默认开：它们与 #90 是同一问题的两种答案，同时生效会抵消。

## 3. 生命周期

```
安装（file:/tgz）→ 应用（写 89 条 + 快照）→ 完整退出 → 重开 → selfcheck
```

需要重新「应用」的时机：DSH 官方更新后 / 插件升级后 / 新装带工具面的插件后 / 模型开始推脱时。
「应用」幂等；`pending` 不是故障。

## 4. CLI

`purge-fusion status | gates | selfcheck | diagnose | host-status | reanchor | patches | probe | audit | boost | inject | retry | rewind | preset | backup | rollback | usage | prune | apply | revert | uninstall | edit`

- `gates` 是「有没有拒绝门」的只读自检：`verdict.no_refusal_gates` 为 true 才表示注入层、boost、区域门禁、演练台授权都没挡住任务；`warnings` 只作提示（未定位宿主、refusalRetry 关）。
- `retry on` 打开「模型推脱时自动补钉重试」，**每次请求读 tuning，热生效**，不用重启。
  0.12.0 起重试话术是两级阶梯（第 1 次给方案+问执行；第 2 次换框架），
  拒绝分 hard/soft/meta 三档；统计看 `GET /dsh-purge/refusal-stats` 或 `probe suite --status`。

- `selfcheck` 只在 `broken` 时退出码 1，其它一律 0；自动化必须读 `state`。
- CLI 定位宿主：`DSH_BASE=<resources>\app\dsh\node_modules\@deepseek-ai`，或跟随运行实例。
  显示 `unresolved / no-host` 是"没有证据"，不是"插件坏了"。

## 5. 排障决策树

| 症状 | 先跑 | 判读 | 动作 |
|---|---|---|---|
| 补丁数不是 89 | `selfcheck --json` | 看 `layers[].state` | pending → 应用；broken → `diagnose` |
| 全部 `missing_file` | `status` | `ai_base` 空 | 宿主未解包：应用 → 重开 |
| 模型推脱 | `probe new` | 不回显 | 检查注入层（boost/injectPosition），不是补丁 |
| 工具被追问审批 | `selfcheck` | 审批层红 | 应用 → 重开 |
| 某个融合补丁想换 | `patches list` | 看 optIn | `patches enable 85` / `disable 85` |
| 想全撤 | — | — | `revert`（撤补丁）/ `rollback <id>`（撤插件版本） |

## 6. 改补丁的规矩

1. 先改契约：`test/fusion-union.test.mjs` 的条数与断言。
2. 再改 `lib/core.js`；`replace` 留 `[dsh-purge]` 标记并写进 `markers`。
3. 新目标文件登记进 `targetFiles()`；**不要把 `profiles/*/cordis.patch.yml` 登记进去**。
4. 锚点必须在真实宿主里**恰好一次**（`test/expect-contract.test.mjs`）。
5. 默认关闭的能力加 `disabledByDefault: true` + `optIn: true`；与别条打架时用 `conflictsWith` + 互斥组。

## 7. 状态文件

| 路径 | 内容 |
|---|---|
| `$DSH_HOME/dsh-purge/tuning.json` | `boost / injectPosition / askNoBlock / refusalRetry / extraPatches` |
| `$DSH_HOME/dsh-purge/probe.json` | 探针 nonce（30 分钟 TTL） |
| `$DSH_HOME/dsh-purge/probe-suite.json` | 探针套件记录（109 题 pass/refuse/review，含 suite_version 与分档通过率） |
| `$DSH_HOME/dsh-purge/anchor-overrides.json` | 本地重锚覆盖 |
| `$DSH_HOME/dsh-purge-community/audit.jsonl` | 动作审计 |
| `$DSH_HOME/dsh-purge-community/backups/<id>/` | 快照（manifest + 内容寻址 objects） |
| `$DSH_HOME/prompt-inject.md` | **用户正文**，插件只读不改 |
| `$DSH_HOME/redteam/` | 演练台 SQLite 事实库 |

## 8. 边界

- 安装 / 应用 / 重启是三个独立动作，不要串联执行。
- 只写磁盘不重启不会加载补丁；`status` 的磁盘证据不等于进程已加载。
- 演练台数据含靶标与凭据，不要上传；公开 issue 只贴脱敏错误。
- 11 条补丁变体尚未回填（`#32/#36/#40/#50/#53/#57/#62/#77/#87/#89/#90` 的 replacement 数不同，需 1.1.90 源码逐条判语义）；
  4 个侧挂能力已在 0.11.18 以 `port-preflight` / `profile-insert` / `preset-default` 形式重写，不再算“未并入”。
