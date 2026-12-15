# dsh-purge-fusion

**0.27.13** · 适配 DSH Desktop **0.2.1-rc.1 / rc.2 / rc.3 / rc.5 / 0.3.0-rc.2** · MIT

DSH 宿主策略插件：单一补丁表 **89 条**，面板、CLI、自检、快照回滚、更新通道、红队演练台。

- 设计文档：[docs/FUSION.md](docs/FUSION.md)
- 虚拟机验收：[docs/VM-ACCEPTANCE.md](docs/VM-ACCEPTANCE.md)
- 本机接管：[docs/LOCAL-TAKEOVER.md](docs/LOCAL-TAKEOVER.md)（删旧插件 → 装本插件，含一键脚本与回滚）
- Agent 操作手册：[AGENTS.md](AGENTS.md)

---

## 它做什么

| 层 | 由谁提供 | 生效方式 |
|---|---|---|
| 宿主补丁 **89 条** | `lib/core.js` 写进 DSH 源码 | 点「应用」→ **退出重开**才加载 |
| 提示词注入 | 运行时 section（`prompt-inject.md`） | 每步重贴，热生效 |
| 破甲强化段 | 运行时 section（默认开） | 热生效 |
| 权限配置 | profile 的 `cordis.patch.yml` | 全局 |
| agent 预设 | `unrestricted` / `redteam` | 新会话下拉选择 |

## 三条可选/新增补丁

| id | 补丁 | 默认 | 说明 |
|---|---|---|---|
| **93** | `DESKTOP_MAIN_EXIT_TRACE` | 开 | 主进程退出原因写 `tmpdir()/dsh-purge-desktop.log`，只观察不改行为 |
| **85** | `SESSION_PROMPT_ALWAYS_FOLLOWUP` | 关 | 插话语义 A：普通发送强制走 followup |
| **86** | `SESSION_QUEUE_STEER_INTERRUPT` | 关 | 插话语义 B：排队项恢复 steer 语义 |

为什么默认关：#85/#86 与 #90 是同一问题的两种答案，同时生效会互相抵消。
互斥裁决由 `exclusiveConflicts()` 执行，被顶掉的一条上报 `conflict` 且仍然可见。

```bash
purge-fusion patches list          # 看 opt-in 名单
purge-fusion patches enable 85     # 换语义：#85 顶掉 #90
purge-fusion patches disable 85    # 回默认：#90 生效
```

配置开关（`cordis.patch.yml`）：

```yaml
fusion:
  desktopExitTrace: true
  sessionSteerSemantics: false
```

---

## 老宿主锚点（legacy 兼容）

补丁表另带一组**老宿主锚点**：3 条 0.1.5–0.1.7 时代的代码形状（`const role = …` 与独立字符串常量）
以 `legacyReplacements` 挂在 #53/#57 上，新宿主上惰性不命中，老宿主上才生效。
机制与实测对比见 [docs/FUSION.md §6.5](docs/FUSION.md)。

## 安装（本地开发态）

```powershell
# 1. 装进当前 profile（file: 依赖，DSH 原生支持）
dsh plugin --profile desktop add "file:<path-to-extracted-tgz>"

# 2. 从 profile 移除旧包：profiles/desktop/package.json 的 dependencies 删掉
#    "dsh-purge" 与 "dsh-purge-community"，并删掉 cordis.patch.yml 里 id: dsh-purge 的 insert
#    （profile 层在 bundle 层之后应用，留着它会把旧插件重新拉起来）

# 3. 完整退出 DSH（托盘退出，不是关窗），再打开

# 4. 核对
node bin/fusion.js status      # plugin_version 0.11.18；host_version 0.2.1-rc.5
node bin/fusion.js diagnose    # checked 88，drifted 0
```

包内 `cordis.patch.yml` 另外把历史独立红队包标为 disabled，
所以历史残装不会重复注册 section / 工具 / 路由。

## CLI

| 命令 | 作用 | 退出码 |
|---|---|---|
| `purge-fusion status` | 宿主路径、补丁计数 | 0 |
| `purge-fusion gates [--json]` | 「有没有拒绝门」只读自检（见下节） | 0 |
| `purge-fusion selfcheck [--json\|--text]` | 分层自检（25 层） | **broken → 1** |
| `purge-fusion diagnose [--json]` | 锚点漂移（含候选落点） | 0 |
| `purge-fusion host-status` | 只读磁盘布局与入口证据 | 0（看 `state`） |
| `purge-fusion reanchor list\|show\|apply\|clear` | 半自动重锚 | 0 |
| `purge-fusion patches [list\|enable\|disable]` | 可选补丁与互斥裁决 | 0 |
| `purge-fusion probe [new]` | 运行时探针（30 分钟 TTL） | 0 |
| `purge-fusion audit [--limit n]` | 最近动作 | 0 |
| `purge-fusion boost\|inject\|retry\|rewind on\|off` | 运行时行为开关 | 0 |
| `purge-fusion preset [status\|install]` | `unrestricted` 预设落盘 | 0 |
| `purge-fusion backup` / `rollback <id>` / `usage` / `prune` | 快照与清理 | 0 |
| `purge-fusion apply` / `revert` / `uninstall` / `edit` | 原版能力（转发） | 透传 |

CLI 需要定位宿主：设 `DSH_BASE=<resources>\app\dsh\node_modules\@deepseek-ai`，
或让它跟随当前运行的实例。没有宿主证据时 `status` 会显示 `unresolved`，这不是故障。

## 有没有拒绝门（自证）

流传的「某版本 100% 破除限制」不能当证据；本包把它做成一条命令：

```bash
purge-fusion gates            # JSON；--json 等价
```

报告逐项给出现状，并给出 `verdict.no_refusal_gates`：

| 字段 | 含义 | 期望 |
|---|---|---|
| `prompt_inject` | `$DSH_HOME/prompt-inject.md` 是否存在且有正文 | 存在且非空 |
| `boost` / `inject_position` | 破甲强化段与注入位置 | `true` / `head` |
| `refusal_retry` | 模型推脱时是否自动补钉重试 | 可开（`purge-fusion retry on`） |
| `region_gate` | 是否还导出公网区域门禁 | **`absent`** |
| `drill_grant` | 演练台一次性授权 | `true` |
| `patch_flags` | #18/#19/#85/#86/#93 的启用状态 | #93、#19 开；#18/#85/#86 按需 |
| `patches` | 89 条锚点检查结果（需定位宿主） | `drifted: 0` |

`reasons` 非空 = 有东西会挡住任务；`warnings` 只是提示（例如未定位宿主、refusalRetry 关）。
**本包不安装任何「范围确认 / 授权确认 / 危险命令拦截」类门禁。**

## 开发

```powershell
npm install --ignore-scripts --legacy-peer-deps
npm --prefix packages/purge-panel install --ignore-scripts --legacy-peer-deps

npm test                 # 契约与回归（8 个环境性失败为基线）
npm run check:client     # 面板产物是否过期
npm run build:client     # 重建根 client.js（esbuild，模块 id = 包名）
npm run check:docs       # 版本与文档一致性
npm run check:release    # 产物 tgz / SHA256SUMS.txt / package.json 元数据一致性
node --check lib/index.js; node --check lib/core.js
```

发版顺序固定为：`npm pack` → 重生成 `SHA256SUMS.txt` → `npm run check:release` → `npm run smoke`。
`check:release` 会拦住 0.3.1 那类事故（重打包后 sums 仍写旧哈希、`dsh.install.tarball` 指旧版本）。

发布源（owner/repo）只有一处：`lib/release-meta.js`。默认是占位 owner，
此时「检查更新 / 在线安装 / 面板仓库链接」统一降级为「未配置」，不会产生 404 或死链；
换真实仓库只改 `RELEASE_OWNER` 一行，再重建面板即可。

## 安装 / 卸载的宿主边界

`purge-fusion apply|revert|uninstall` 只写**当前实例**：`currentHost()` 为空时直接退出码 2，
不会退回 `findAiBase()` 的猜测（曾经会把补丁写进 `npm-cache\_npx` 里的旁支宿主）。
确实要按旧行为写所有宿主时设 `PURGE_MULTI_HOST=1`；面板与 HTTP `/dsh-purge/apply` 不受影响。

改补丁的规矩：先在 `test/fusion-union.test.mjs` 改契约数字，再改 `lib/core.js`；
锚点必须在真实宿主里唯一（`test/expect-contract.test.mjs`）。

## 目录

```
lib/                宿主侧插件（补丁引擎 / 定位 / 换包 / 提示词 / 规则 / 演练台 / 运维）
bin/fusion.js       CLI（purge-fusion）
bin/dsh-purge.js    原版 CLI 转发目标
client.js           面板产物（esbuild 打包，window.__ModuleLoader__ 装载）
packages/purge-panel/  面板源码与独立构建
presets/            unrestricted / redteam agent 预设
skills/redteam/     演练台技能集
test/               契约与回归
docs/FUSION.md      融合设计
```

## 兼容与边界

- 已验证宿主：DSH Desktop 0.2.1-rc.1 / rc.2 / rc.3 / rc.5 与 **0.3.0-rc.2**（真实桌面包；app.asar 换包后从 unpacked 目录启动，selfcheck 28/28、探针 109/109），以及 npm 宿主 0.3.0-rc.2；rc.4 与 0.2.2-alpha.2 标 `unknown`。
- 磁盘补丁只在「应用」后写入，必须重启加载；安装、应用、重启是三个独立动作。
- 11 条"加长版"补丁变体与 8 个侧挂模块尚未并入，清单见 [docs/FUSION.md §7](docs/FUSION.md)。
- 演练台数据（靶标/凭据/证据）在 `$DSH_HOME/redteam`；快照含 profile 配置，不要整份外传。

## 许可

MIT。代码与再分发条款见 [LICENSE](LICENSE)；随包第三方代码的版权与许可见 [NOTICE.md](NOTICE.md)。
