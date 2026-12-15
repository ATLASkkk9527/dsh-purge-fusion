# 分发说明（dsh-purge-fusion）

> 面向"把 tgz 发给别人用"的场景。安装 / 应用 / 重启是三件独立的事，不要串成一步。

## 1. 支持面

| 平台 | 状态 |
|---|---|
| Windows 10/11 + DSH Desktop `0.2.1-rc.5` | **已验证**（本机 + VM 全新安装） |
| DSH npm 宿主 `0.3.0-rc.2`（Web/CLI） | **已验证**（89 条锚点回归；桌面壳条目需真实桌面包） |
| macOS / Linux | **未验证**（代码有 handoff 分支，但没有实机验收结论） |
| DSH 其他版本 | 锚点可能漂移；装后先跑 `selfcheck`，红层用 `diagnose` 看漂移项 |

## 2. 安装

### 2.1 一键安装（推荐给对方）

把 `installer/` 里的 `INSTALL.cmd`、`oneclick-install.cjs`（macOS/Linux 再加 `install.sh`）
和 tgz 放在同一目录：

- Windows：双击 `INSTALL.cmd`
- macOS/Linux：`sh install.sh`

脚本会自动找 Node 运行时（PATH → DSH 自带 runtime → Electron run-as-node）、
找 DSH 安装位置（`%LOCALAPPDATA%`、`Program Files`、运行中 exe、`/Applications`、`/opt`）、
识别解包/密封宿主、选 profile、挑同目录最新 tgz 并执行 `plugin add`。
参数：`--tgz`、`--profile`、`--dry-run`。详见 `installer/README.md`。

### 2.2 手工三步

```powershell
# 1) 安装（把 <tgz> 换成解压/收到的包路径）
$cli = "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\app\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js"
node $cli plugin --profile desktop add "<tgz>"

# 2) 打开 DSH → 左侧栏 Purge → 点「应用」
# 3) 完整退出 DSH 再重开
```

验证：

```powershell
$fx = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-purge-fusion"
node "$fx\bin\fusion.js" status
node "$fx\bin\fusion.js" selfcheck --text   # 期望 28 层全绿、75/75
node "$fx\bin\fusion.js" gates              # 期望 ok:true
```

## 3. 默认权限（分发时请注意）

- 安装/迁移默认把权限钉成 **`danger-full-access` + `approval: never`**（#95 强制完全权限）。
- 需要交回用户自主选择时：

```powershell
node $fx permission force off   # 关闭忽略 UI 的强制默认
node $fx permission unpin       # 移除 profile 里的三档 preset
node $fx apply                  # 面板点应用后重启
```

- 演练台（红队模式）另有授权确认窗与环境门禁，首次进入必须完成。

## 4. 数据目录与卸载

| 路径 | 内容 |
|---|---|
| `$DSH_HOME/prompt-inject.md` | **用户注入正文**（人格/规则），插件只读不改 |
| `$DSH_HOME/dsh-purge/` | 探针 nonce、tuning、探针套件记录、锚点覆盖 |
| `$DSH_HOME/dsh-purge-community/` | 审计日志、快照备份 |
| `$DSH_HOME/redteam/` | 演练台 SQLite |

卸载：面板「卸载」或 `node $fx uninstall`；数据目录默认保留，按需手工删除。

## 5. 参考库政策（分发版）

- 包内 `references/` 只有 **8 篇本项目原创**文档（web/native/protocol/malware/ai/android/evidence/cloud）。
- **不内置任何第三方文档快照**（第三方快照若为 AGPL 会污染 MIT 许可）。
- 需要更多资料：`purge-fusion references add <目录> [--label 名称]` 本地导入，导入内容不进包。

## 6. 人格与注入

- 出厂默认注入正文带固定人格（PRIME DIRECTIVE / Little Code Sauce / 主人）。
- 接收方想改：直接编辑 `$DSH_HOME/prompt-inject.md`，**改完下一轮即生效**（每步重读），不需要应用或重启。
- 插件不会覆盖该文件；卸载也不会删它。

## 7. 更新通道

- `repository/homepage/bugs/update` 元数据指向 `hkcitizens9527/dsh-purge-fusion` 公开仓库；本地源存在时仍优先于 GitHub 源。未配置任何发布源时"检查更新"会给出可操作的说明。
- **离线本地更新源**：把正式 `dsh-purge-fusion-<version>.tgz` 与 `SHA256SUMS.txt` 放入 `$DSH_HOME/dsh-purge/releases/`。存在该目录时，维护面板的"自动检查更新 / 自动安装更新"会优先使用本地源而不访问 GitHub；检查、下载前校验 SHA256、备份 profile 并安装，整个过程不要求真实 GitHub owner。安装完成后仍需完整退出并重开 DSH。
- 自建 GitHub 发布源：改 `lib/release-meta.js` 的 `RELEASE_OWNER/RELEASE_REPO`，重建面板即可；本地源存在时优先于 GitHub 源。

## 8. 常见问题

| 现象 | 处理 |
|---|---|
| 面板顶部「官方版本 X；界面 Y」横幅 | 打包时 bundle 版本烙错；升级到一致版本后重启 |
| 补丁 `pending` | 装完没点「应用」，或点了没重开 |
| DSH 官方升级后自检红 | 重新「应用」一次；仍有漂移用 `diagnose` / `reanchor` |
| 探针显示「过期记录 N」 | 记录绑定插件版本 + 30 天 TTL；在面板点「重录」或 `probe suite --record` 重录 |
| 探针套件 0/100 | 还没录题，不是故障；面板「录题」逐题记录，或「自动跑未录」 |
| 自动跑题结果大量「待复核」 | 判分是保守启发式，点开看 excerpt 后人工改判；review 不计入通过率 |

## 9. 分发前自检

```powershell
npm test          # 全量测试（与 test:ui 串行跑）
npm run test:ui
npm run check:docs
npm run check:client
npm run check:release
npm run smoke     # 含 check:dist（无本机路径 / 无 .bak / 无第三方快照）
```
