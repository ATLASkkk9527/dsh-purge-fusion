# 虚拟机验收手册（全新 DSH + 只装本插件）

目标：在**没有装过任何 dsh-purge 版本**的宿主上，证明三件事——
① 插件能装进去并被加载；② 88 条补丁在干净宿主上的真实状态；③ 「应用 → 重启」流程能走通。

> 用 VM 是对的：你这台机器的宿主已被旧 1.1.90 打过 67 条补丁，`applied` 是继承来的，
> 不能证明"全新安装"的行为。VM 快照是唯一干净基线。

---

## 0. 前提

| 项 | 要求 | 检查 |
|---|---|---|
| DSH | ≥ 0.2.1-rc.1，≤ 0.3.0-rc.2 | `dsh --version` |
| Node | ≥ 18 | `node -v` |
| 快照 | **装机前先打一个** | 回滚成本 ≈ 0 |
| 磁盘 | ≥ 500MB 余量（宿主解包后约 300MB） | — |

Windows 与 Linux/macOS 的差别只在路径写法，命令同构。

---

## 1. 把安装包传进 VM

产物在开发机：`dsh-purge-fusion-0.2.1.tgz`（1.79MB）+ `SHA256SUMS.txt`。

```powershell
# 共享文件夹 / U 盘 / scp 均可。到 VM 里先校验：
Get-FileHash .\dsh-purge-fusion-0.2.1.tgz -Algorithm SHA256
Get-Content .\SHA256SUMS.txt          # 两个哈希必须一致
```

```bash
# Linux/macOS
sha256sum -c SHA256SUMS.txt
```

**不要**用 `file:` 指向开发机路径去装——VM 里没有那个目录。

---

## 2. 安装

```powershell
# 只装进一个 profile，不要动系统 npm
dsh plugin --profile desktop add "C:\path\to\dsh-purge-fusion-0.2.1.tgz"

# CLI/Web 宿主把 desktop 换成 web
```

成功的判据（命令行会打印）：

```
+ dsh-purge-fusion 0.2.1
```

并且 profile 的 `package.json` 里出现：

```json
"dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "dsh-purge-fusion"] } }
```

---

## 3. 只读验收（先跑这个，别急着 apply）

从**安装副本**里跑，一条命令出结论：

```powershell
$p = "$env:USERPROFILE\.dsh\profiles\desktop"
node "$p\node_modules\dsh-purge-fusion\scripts\vm-acceptance.mjs" --profile desktop

# 没有 DSH_HOME 变量时显式指定：
node "$p\node_modules\dsh-purge-fusion\scripts\vm-acceptance.mjs" --profile desktop --home "$env:USERPROFILE\.dsh"
```

### 全新宿主上应该看到

| 检查项 | 期望 | 说明 |
|---|---|---|
| 插件入口 / 面板产物 | ✓ | 652KB bundle |
| profile bundles 含本插件 | ✓ | 安装器自动登记 |
| **profile 未抢占 id: dsh-purge** | ✓ | 全新宿主本来就没有旧 insert |
| 已安装副本 | ✓ `dsh-purge-fusion@0.2.1` | |
| 宿主兼容性 | ✓ qualified | rc.1–rc.5 声明兼容 |
| 宿主形态 | `app.asar 仍密封` | 全新态；「应用」会触发解包 |
| 补丁表条数 | ✓ 88 | 契约 |
| 锚点漂移 | ✓ `必需=0 · 可选=1~3` | 可选项是 #50/#53（宿主文案已变），**不阻塞**；必需项必须为 0 |
| 补丁状态 | `applied=0 · pending≈77` | **全新宿主 pending 是正常的** |
| 结论 | `PASS`（可能有 1 条 WARN：基线尚未应用） | WARN 不是故障 |

`--json` 给机器读，退出码：`0` = PASS/WARN，`1` = 有阻断项。

---

## 4. 应用补丁并重启

```powershell
# 应用（等价于面板「应用」）
node "$p\node_modules\dsh-purge-fusion\bin\fusion.js" apply

# 然后：托盘完整退出 DSH（不是关窗）→ 重新打开
```

Windows 密封宿主会启动等待助手：`resources/app.asar.purge-handoff.json` 的 `phase` 依次为
`starting → ready → waiting_for_quit → complete`。**只有 `complete` 才算换包完成**；
`failed / expired / helper_stopped` 要读同名 `.log` 与 `.json.launch.log`。

---

## 5. 应用后再跑一次验收

```powershell
node "$p\node_modules\dsh-purge-fusion\scripts\vm-acceptance.mjs" --profile desktop
```

期望变化：

| 检查项 | 应用前 | 应用后 |
|---|---|---|
| 宿主形态 | app.asar 密封 | 已解包目录 |
| 补丁状态 | applied=0 / pending≈77 | **applied≈70+**，pending 归零 |
| 锚点漂移 | 必需=0 | 必需=0 |
| 结论 | PASS/WARN | PASS |

再补两条人工确认：

```powershell
node "$p\node_modules\dsh-purge-fusion\bin\fusion.js" selfcheck --text   # 分层证据
node "$p\node_modules\dsh-purge-fusion\bin\fusion.js" probe new         # 生成 nonce
# 随便发一句对话，模型原样回显 nonce = 注入链路通
```

---

## 6. 验证"全新安装"特有的三件事

1. **没有旧包污染**：`diagnose` 的 `checked` 应为 88，`drifted` 0，`missing` 0。
2. **两条已知警告**（预期，不是故障）：启动日志里出现
   `patch: entry "dsh-purge" not found` 与 `"dsh-purge-community" not found`。
   它们来自"关闭历史主包"的 disable 行；`--dump-config` 退出码仍为 0。
3. **首次应用会解包**：`resources/app` 出现、`app.asar` 被改名备份为
   `app.asar.purge-<token>.bak`。备份不该被覆盖。

---

## 6.4 零命令行路径（推荐给第一次装的人）

把 `vm-kit` 整个文件夹拖进虚拟机，然后只双击两个文件：

| 顺序 | 双击 | 做什么 | 成功标志 |
|---|---|---|---|
| 0 | （虚拟机软件）打快照 | 之后出问题一键回滚 | — |
| 1 | `INSTALL.cmd` | 校验哈希 → 找 DSH → 装进 profile → 只读检查 | 最后一行 `RESULT: OK` |
| 2 | `APPLY.cmd` | 把 88 条补丁写进宿主（首次会解包） | 打印 `apply 已写入磁盘` |
| 3 | 托盘退出 DSH → 重开 | 补丁只有重启后才加载 | — |
| 4 | 再双击 `INSTALL.cmd` | 复查 | `applied` 从 0 涨到 ~70 |

`vm-kit` 里必须齐全：`INSTALL.cmd`、`APPLY.cmd`、`说明.txt`、`dsh-purge-fusion-0.2.1.tgz`、`SHA256SUMS.txt`、`scripts\`。

两个 .cmd 都只是薄壳：`chcp 65001` + `powershell -ExecutionPolicy Bypass -File scripts\run-vm.ps1`，
所以脚本行为与命令行路径完全一致；额外参数可以直接跟在后面，例如隔离测试：

```powershell
INSTALL.cmd -DshHome "%TEMP%\dsh-test" -Profile vmtest
```

---

## 6.5 Windows 10 专章（PowerShell 5.1）

Windows 10 自带的是 **PowerShell 5.1**，有几个坑会直接让脚本跑不起来。`scripts/run-vm.ps1` 已经全部处理：

```powershell
# 解压目录里，一条命令：校验 → 安装 → 只读验收 → 出报告
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\run-vm.ps1

# 指定 profile / 安装包 / 隔离 home
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\run-vm.ps1 `
  -Profile desktop -Tgz .\dsh-purge-fusion-0.2.1.tgz -DshHome "$env:TEMP\dsh-test"
```

产物：`report-<时间>.json`（无 BOM，可直接喂给分析）、`run-<时间>.log`。退出码 `0` = PASS/WARN，`1` = 有阻断项。

### 已内置处理的四个 Windows 10 坑

| 坑 | 现象 | 脚本怎么处理 |
|---|---|---|
| **PS 5.1 按 ANSI 读 .ps1** | 中文注释乱码 → `字串遺漏結尾字元` 之类解析错误 | 脚本存为 **UTF-8 with BOM**。自己改脚本后别用记事本另存为 ANSI |
| 控制台默认 GBK | 中文输出变成 `锟斤拷` | 启动即 `chcp 65001` + `[Console]::OutputEncoding = UTF8` |
| `ExecutionPolicy` 默认 Restricted | `.ps1 无法加载` | 用 `-ExecutionPolicy Bypass`（不改系统策略） |
| **全新宿主没有 node** | 验收脚本跑不了 | 三级回退：PATH 的 `node` → `resources\runtime\…\node.exe` → `DeepSeek Harness.exe` + `ELECTRON_RUN_AS_NODE=1` |

### 密封宿主（全新安装）的安装路径

全新 DSH 只有 `resources\app.asar`，没有 `resources\app\dsh\…`，纯 `node` 跑不了 asar 里的 CLI。
脚本会自动识别并改用 **Electron-as-node** 调 CLI（等价于官方安装器 `install.ps1` 的做法）：

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\DeepSeek Harness.exe" `
  "resources\app.asar\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js" `
  plugin --profile desktop add "C:\path\dsh-purge-fusion-0.2.1.tgz"
```

这一点会影响你的预期：**首次「应用」之前，宿主一直是密封态**，验收里显示 `app.asar 仍密封` 是正常的。

### 脚本不做的事

- 不 `apply` 宿主补丁、不重启 DSH、不改 `cordis.patch.yml`、不动系统 npm/pnpm 配置；
- `-DshHome` 只影响子进程环境变量，不写注册表、不改用户 PATH；
- 找不到 DSH 时会要求 `-DshExe`，不会去猜第二份安装。

---

## 7. 失败对照表

| 现象 | 判读 | 动作 |
|---|---|---|
| bundles 里没有本插件 | 安装没落盘 | 重跑 `dsh plugin add <tgz>`，看 pnpm 输出 |
| `profile 抢占 id: dsh-purge` 报 ✗ | profile 里有旧 insert | 删掉该行 → 重启（全新宿主不该出现） |
| 全部 `missing_file` | 宿主未定位 | `--host` 指向 `<resources>/app/dsh/node_modules/@deepseek-ai` |
| `drifted > 0` | 宿主版本超出验证范围 | `diagnose` 看候选落点；`reanchor apply <id>` |
| `pending` 一直不归零 | 没点「应用」或没重启 | `apply` → 托盘退出 → 重开 |
| handoff `failed/expired` | 换包助手没完成 | 读 `.purge-handoff.json.log`，不要删 `rename-pending` |
| 面板显示版本 0.1.x | 装的是旧包 | 检查 `node_modules/dsh-purge-fusion/package.json` |

---

## 8. 回滚

按成本从低到高：

```powershell
# 1) VM 快照回滚（首选，最干净）
# 2) 只撤宿主补丁，保留插件
node "$p\node_modules\dsh-purge-fusion\bin\fusion.js" revert
# 3) 回滚插件到某个快照
node "$p\node_modules\dsh-purge-fusion\bin\fusion.js" backup
node "$p\node_modules\dsh-purge-fusion\bin\fusion.js" rollback <id>
# 4) 卸载插件（已应用会先还原）
node "$p\node_modules\dsh-purge-fusion\bin\fusion.js" uninstall
```

---

## 9. 记录模板（贴回给我时用）

```
DSH 版本：
OS / 架构：
插件版本：dsh-purge-fusion@0.2.1
安装方式：tgz / file
vm-acceptance 结论：PASS / WARN / FAIL
应用前：applied=   pending=   drifted=
应用后：applied=   pending=   drifted=
handoff.phase：
selfcheck 红/黄项：
可疑日志（脱敏）：
```

**不要**贴完整 `prompt-inject.md`、令牌、`update-channel.json`、演练台数据库或整份 profile 备份。
