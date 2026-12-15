# 一键安装（dsh-purge-fusion）

把 **`oneclick-install.cjs` + `INSTALL.cmd`（Windows）/ `install.sh`（macOS/Linux）** 和
**`dsh-purge-fusion-<版本>.tgz`** 放在同一个文件夹里。

## Windows

双击 `INSTALL.cmd` 即可。它会自动：

1. 找 Node 运行时：PATH → DSH 自带 runtime → 用 `DeepSeek Harness.exe`（`ELECTRON_RUN_AS_NODE=1`）兜底
2. 找 DSH 安装位置：`%LOCALAPPDATA%\Programs\DeepSeek Harness`、`%ProgramFiles%`、`Program Files (x86)`、运行中进程的 exe
3. 区分解包宿主（`resources\app`）与密封宿主（`app.asar`），密封态自动改用 Electron 运行 CLI
4. 选 profile：`--profile` 指定 → 已装本插件的 profile → `desktop` → 第一个
5. 自动挑同目录下最新版本的 `dsh-purge-fusion-*.tgz`（按 semver 比较，`0.27.10` 正确排在 `0.27.9` 之后），执行 `plugin --profile <p> add <tgz>`
6. 打印版本与下一步（面板「应用」→ 完整退出重开）

## macOS / Linux

```sh
sh install.sh
# 或
./install.sh --tgz ./dsh-purge-fusion-<版本>.tgz
```

## 适用宿主

- DSH Desktop **0.2.1-rc.1 ~ 0.3.0-rc.2**（解包 `resources\app` 与密封 `app.asar` 两种布局均可）
- 0.3.0 起 Node 运行时在 `resources\runtime\primary-runtime\dependencies\node\bin\node.exe`，`INSTALL.cmd` 的递归探测可直接找到；无需系统 PATH
- 安装后仍需在 Purge 面板点「应用」并完整退出重开 DSH

## 参数

| 参数 | 说明 |
|---|---|
| `--tgz <路径>` | 指定安装包；默认取脚本同目录最新的 `dsh-purge-fusion-*.tgz` |
| `--profile <名字>` | 指定 profile；默认自动探测 |
| `--dry-run` | 只打印将执行的命令，不安装 |
| `--yes` | 预留（当前无交互确认） |

## 退出码

| 码 | 含义 |
|---|---|
| 0 | 成功 |
| 2 | 找不到 DSH / CLI / tgz |
| 3 | `plugin add` 失败（会打印最后几行错误） |

## 手工等价命令

```powershell
node "<DSH>\resources\app\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js" `
  plugin --profile desktop add "<tgz>"
```

> 安装 ≠ 应用。装完必须在 DSH 面板点「应用」，并完整退出重开，补丁才生效。
