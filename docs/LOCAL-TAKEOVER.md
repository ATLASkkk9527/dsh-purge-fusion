# 本地接管手册：用 dsh-purge-fusion 0.17.0 替换旧插件

> 适用：**你自己这台 Windows 机器**（DSH Desktop 0.2.1-rc.5 或 npm 宿主 0.3.0-rc.2，宿主已解包）。
> 目标：卸掉 `dsh-purge@1.1.90` 与 `dsh-purge-community@1.6.69`，让 `dsh-purge-fusion@0.17.0` 成为唯一生效的 purge 插件。
> 原则：**先备份 → 先装新的 → 再改配置 → 退出后删目录 → 重开验证**。每一步都能停、能退。

---

## 0. 为什么不能"装上就完事"

DSH 的插件加载由 profile 的三处决定，缺一处就会"装了但没生效"：

| 位置 | 作用 | 你现在的情况 |
|---|---|---|
| `profiles\desktop\package.json` → `dsh.profile.bundles` | **决定加载哪些 bundle** | 含 `dsh-purge`、`dsh-purge-community` |
| `profiles\desktop\package.json` → `dependencies` | 安装记录（pnpm 用） | 含两个旧包 |
| `profiles\desktop\cordis.patch.yml` → `- insert:` | **决定加载哪一个 purge 插件实例** | 写的是 `id: dsh-purge` → 旧 1.1.90 赢 |

三者不改，新插件只会"并列存在"，实际跑的还是旧版。

---

## 1. 开工前核对现状（只读）

```powershell
$p = "$env:USERPROFILE\.dsh\profiles\desktop"

# 依赖与 bundles
node -e "const j=require('$($p -replace '\\','/')/package.json');console.log('deps:',Object.keys(j.dependencies||{}).join(', '));console.log('bundles:',(j.dsh?.profile?.bundles||[]).join(', '))"

# 旧 insert 在哪几行
Select-String -Path "$p\cordis.patch.yml" -Pattern "id: dsh-purge" -Context 0,3

# 已装版本
Get-ChildItem "$p\node_modules" -Directory | Where-Object Name -like 'dsh-purge*' | ForEach-Object {
  $v = (Get-Content "$($_.FullName)\package.json" -Raw -Encoding UTF8 | ConvertFrom-Json).version
  "  $($_.Name) = $v"
}
```

**期望看到**（本机接管前）：`dsh-purge = 1.1.90`、`dsh-purge-community = 1.6.69`、`dsh-purge-fusion` 不存在。

---

## 2. 阶段一：备份（DSH 运行中就能做）

```powershell
$p   = "$env:USERPROFILE\.dsh\profiles\desktop"
$bak = "$env:USERPROFILE\Desktop\purge-old-backup"
New-Item -ItemType Directory -Path $bak -Force | Out-Null

Copy-Item "$p\package.json","$p\cordis.patch.yml","$p\pnpm-lock.yaml" $bak -Force
Copy-Item "$p\node_modules\dsh-purge"           "$bak\dsh-purge"           -Recurse -Force
Copy-Item "$p\node_modules\dsh-purge-community" "$bak\dsh-purge-community" -Recurse -Force

"备份目录：$bak"
Get-ChildItem $bak | Select-Object Name
```

这一步把两个旧包整个复制到桌面，回滚时直接拷回来，不用重新下载。

---

## 3. 阶段二：先装新插件（此时旧插件还在，零风险）

```powershell
$cli = "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\app\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js"
$tgz = "<path-to-extracted-tgz>\dsh-purge-fusion-0.27.10.tgz"

node $cli plugin --profile desktop add $tgz
```

成功标志：命令行打印 `+ dsh-purge-fusion 0.17.0`。

> 如果 `node` 不在 PATH：用 DSH 自带运行时
> `& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\DeepSeek Harness.exe"` + 环境变量 `ELECTRON_RUN_AS_NODE=1` 调同一个 `$cli`。

---

## 4. 阶段三：改两个配置文件

### 4.1 `package.json`

打开 `%USERPROFILE%\.dsh\profiles\desktop\package.json`，删两处：

```jsonc
"dependencies": {
  // 删掉这两行（值可能是 github: / https:// 形式）
  "dsh-purge": "...",
  "dsh-purge-community": "...",
  // 保留 dsh-purge-fusion（刚装的）与其他插件
},

"dsh": {
  "profile": {
    "bundles": [
      // 删掉这两项
      "dsh-purge-community",
      "dsh-purge"
      // 保留 dsh-purge-fusion 与 @deepseek-ai/* 等
    ]
  }
}
```

### 4.2 `cordis.patch.yml`

打开 `%USERPROFILE%\.dsh\profiles\desktop\cordis.patch.yml`，删掉这一整段（**本机当前在第 28–36 行**，行号会随文件变化，按内容认）：

```yaml
- insert:
    - id: dsh-purge
      name: dsh-purge
      inject: [ systemPrompt, tools ]
      config:
        enabled: true
        stripMnemon: true
        capabilityProtocol: true
        hooksDenyBypass: true
```

**注意**：
- 紧接着的 `- id: dsh-dock` 是别的插件，不要删；
- 文件里 `system-prompt`、`ui-theme`、`plugin-market` 等配置都不要动；
- 这一段里只有 `dsh-purge` 一个条目，所以 `- insert:` 头也要一起删。

### 4.3 校验改干净了

```powershell
$p = "$env:USERPROFILE\.dsh\profiles\desktop"
Select-String -Path "$p\package.json","$p\cordis.patch.yml" -Pattern "dsh-purge"
```

**期望**：只出现 `dsh-purge-fusion`，不再出现 `"dsh-purge"` / `"dsh-purge-community"` / `id: dsh-purge`。

---

## 5. 阶段四：退出 DSH，删旧包目录

托盘右键 DSH 图标 → **退出**（点窗口右上角 × 不算）。确认进程已消失：

```powershell
Get-Process | Where-Object ProcessName -like 'DeepSeek*' | Select-Object ProcessName,Id
```

没有输出 = 退干净了。然后删：

```powershell
$p = "$env:USERPROFILE\.dsh\profiles\desktop"

Remove-Item "$p\node_modules\dsh-purge"           -Recurse -Force
Remove-Item "$p\node_modules\dsh-purge-community" -Recurse -Force

# 可选：清 pnpm 实体副本省空间（不清也不影响运行）
Get-ChildItem "$p\node_modules\.pnpm" -Directory -Filter 'dsh-purge@*' -ErrorAction SilentlyContinue |
  Remove-Item -Recurse -Force
```

> 报"文件正在使用"= DSH 没退干净，先去托盘彻底退出。

**三个千万不要删的数据目录**：

| 路径 | 内容 | 删了会怎样 |
|---|---|---|
| `%USERPROFILE%\.dsh\dsh-purge\` | `tuning.json`、`anchor-overrides.json`、`applied.json` | fusion **沿用**它，删了等于重置设置 |
| `%USERPROFILE%\.dsh\dsh-purge-community\` | 快照、`audit.jsonl` | 历史备份与审计全丢 |
| `%USERPROFILE%\.dsh\prompt-inject.md` | **你的提示词正文** | 这是你的内容，任何时候都别删 |

---

## 6. 阶段五：重开并验证

重新打开 DSH，然后：

```powershell
$p = "$env:USERPROFILE\.dsh\profiles\desktop"

# 1) 旧包确实没了
Get-ChildItem "$p\node_modules" -Directory | Where-Object Name -like 'dsh-purge*' | Select-Object Name

# 2) 插件版本与补丁总数
node "$p\node_modules\dsh-purge-fusion\bin\fusion.js" status

# 3) 锚点漂移
node "$p\node_modules\dsh-purge-fusion\bin\fusion.js" diagnose

# 4) 总数 / 分母 / 分子 到底怎么来的
node "$p\node_modules\dsh-purge-fusion\scripts\explain-counts.mjs"
```

### 通过标准

| 检查 | 期望 |
|---|---|
| `node_modules` 下 | 只剩 `dsh-purge-fusion` |
| `status` → `plugin_version` | `0.17.0` |
| `status` → `patches_total_all` | `88` |
| `diagnose` → 必需漂移 | `0` |
| 左侧栏 | 出现 **Purge** 面板 |
| 模式下拉 | 出现 **红队模式** |
| 面板底部版本 | 与 `status` 一致（0.17.0） |

### 关于状态里的三个数字

- 第一个数 = 补丁表总条数（0.17.0 起为 88）；
- 第二个数 = 排除「默认关闭(#18/#85/#86/#94) + 面/目标不适用 + 撤销型」后的分母；
- 第三个数 = 分母内真正 `applied/already` 的数量。

三者本来就不该相等，具体数值随宿主与启用项变化，以 `/dsh-purge/status` 实时输出为准；
`scripts/explain-counts.mjs` 会按当前补丁表解释每个数字的来源。

---

## 7. 收尾：需要再点一次「应用」吗

本机 67 条补丁是旧插件打的，marker 相同，fusion 会认作 `applied`（无缝接管）。只有少数 `pending` 需要补：

```powershell
node "$p\node_modules\dsh-purge-fusion\bin\fusion.js" selfcheck --text
```

- 若显示 `pending` → 打开面板点「应用」，然后**托盘退出→重开**；
- 若显示 `drifted`（例如 #53）→ 跑 `diagnose` 看候选落点，必要时 `reanchor apply <id> --lines A-B --yes`。

> `applied` 不等于"当前进程已加载"：磁盘写入后必须重启才生效。

⚠️ 本机 `resources\` 下还有 `app.asar` + `app.asar.rename-pending`（上次换包残留）。**先不要反复点「应用」**；如要应用，先看 `docs/VM-ACCEPTANCE.md` 里 handoff 的排查顺序。

---

## 8. 回滚

| 阶段 | 回滚动作 |
|---|---|
| 只做到阶段二 | `node $cli plugin --profile desktop remove dsh-purge-fusion` |
| 做到了阶段三 | 用备份覆盖 `package.json` / `cordis.patch.yml` / `pnpm-lock.yaml` |
| 做到了阶段四 | 再把两个包目录从备份拷回（见下） |

```powershell
$bak = "$env:USERPROFILE\Desktop\purge-old-backup"
$p   = "$env:USERPROFILE\.dsh\profiles\desktop"

Copy-Item "$bak\package.json"     "$p\package.json"     -Force
Copy-Item "$bak\cordis.patch.yml" "$p\cordis.patch.yml" -Force
Copy-Item "$bak\pnpm-lock.yaml"   "$p\pnpm-lock.yaml"   -Force
Copy-Item "$bak\dsh-purge"           "$p\node_modules\dsh-purge"           -Recurse -Force
Copy-Item "$bak\dsh-purge-community" "$p\node_modules\dsh-purge-community" -Recurse -Force

# 托盘退出 → 重开
```

---

## 9. 常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 重启后还是旧版行为 | `cordis.patch.yml` 的 `id: dsh-purge` 没删 | 回到 §4.2 删干净，再重启 |
| 启动报 `cannot resolve dsh-purge` | insert 还在但包已删 | 删掉那条 insert |
| 启动报 `ERR_MODULE_NOT_FOUND` | `bundles` 里有、`node_modules` 里没 | 删掉 bundles 该项，或把包装回 |
| 面板没有 Purge | 插件没加载 | 看 `status` 的 `plugin_version` 与 profile `bundles` |
| 没有红队模式 | 0.17.0 之前的老问题（预设指向旧包名） | 确认版本是 0.17.0；看 `%USERPROFILE%\.dsh\redteam\preset-declare.json` 的 `phase` |
| 装完没变化 | 没完整退出 DSH | 托盘退出→重开，关窗口不算 |
| 想彻底回到原点 | — | 恢复备份 + 重启；`revert` 只撤宿主补丁，不动插件 |

---

## 10. 一键脚本（可选，先 dry-run）

```powershell
# 只打印将要做什么，不改任何文件
powershell -NoProfile -ExecutionPolicy Bypass -File .\dsh-purge-fusion\scripts\local-takeover.ps1 -DryRun

# 确认无误后执行：备份 + 安装 + 改两个配置（不会重启，也不会删旧包目录）
powershell -NoProfile -ExecutionPolicy Bypass -File .\dsh-purge-fusion\scripts\local-takeover.ps1 -Apply
```

脚本做完后仍需**你手动**：托盘退出 → 删两个旧包目录（§5）→ 重开验证（§6）。

---

## 附录：路径与命令速查

| 用途 | 路径 / 命令 |
|---|---|
| profile | `%USERPROFILE%\.dsh\profiles\desktop` |
| 宿主根 | `%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\app\dsh\node_modules\@deepseek-ai` |
| 官方 CLI | `...\resources\app\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js` |
| 插件 CLI | `node "%USERPROFILE%\.dsh\profiles\desktop\node_modules\dsh-purge-fusion\bin\fusion.js" <cmd>` |
| 状态文件 | `%USERPROFILE%\.dsh\dsh-purge\`、`%USERPROFILE%\.dsh\redteam\` |
| 安装包 | `dsh-purge-fusion-0.27.10.tgz`（SHA256 见 `SHA256SUMS.txt`） |
| VM 验收 | `docs/VM-ACCEPTANCE.md` |
| 融合设计 | `docs/FUSION.md` |
