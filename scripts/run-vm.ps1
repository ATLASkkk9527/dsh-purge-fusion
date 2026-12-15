# Windows 10 一键验收：校验 → 安装 → 只读验收 → 出报告
#
# 兼容 Windows PowerShell 5.1 与 PowerShell 7。不需要管理员、不改全局 PATH、不自动 apply/重启。
#
# 用法（在解压目录里，tgz 放同一目录）：
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\run-vm.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\run-vm.ps1 -Profile web -Tgz .\dsh-purge-fusion-<版本>.tgz
#
# 只做四件事：
#   1. 校验 tgz 的 SHA256（有 SHA256SUMS.txt 时）
#   2. 定位 DSH 安装与可用的 JS 运行时（PATH 的 node → 自带 node.exe → Electron 当 node）
#   3. 用官方 CLI 把 tgz 装进指定 profile
#   4. 跑 vm-acceptance.mjs 并保存 report-<时间>.json
#
# 不做：apply 宿主补丁、重启 DSH、改 profile 的 cordis.patch.yml、动系统 npm/pnpm 配置。

[CmdletBinding()]
param(
    [string]$Tgz = '',
    [string]$Profile = 'desktop',
    [string]$DshExe = $env:DSH_EXE,
    [string]$DshHome = $env:DSH_HOME,
    [switch]$SkipInstall,
    [switch]$SkipAcceptance,
    [switch]$Apply,
    [switch]$AllowHashMismatch
)

$ErrorActionPreference = 'Stop'

# ── 0. 控制台 UTF-8（PS 5.1 默认 GBK，中文会乱码）─────────────────────────────
try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    [Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
    $null = & cmd /c chcp 65001 2>&1
} catch { }
$OutputEncoding = New-Object System.Text.UTF8Encoding($false)

function Write-Step([string]$text) { Write-Host ""; Write-Host "== $text" -ForegroundColor Cyan }
function Write-Ok([string]$text) { Write-Host "  [ok]   $text" -ForegroundColor Green }
function Write-Warn2([string]$text) { Write-Host "  [warn] $text" -ForegroundColor Yellow }
function Write-Err2([string]$text) { Write-Host "  [fail] $text" -ForegroundColor Red }

# -DshHome 必须传给子进程：CLI 只看 DSH_HOME 环境变量，不看我们的变量。
function Merge-Environment {
    param([hashtable]$Base, [hashtable]$Extra)
    $merged = @{}
    foreach ($key in $Base.Keys) { $merged[$key] = $Base[$key] }
    foreach ($key in $Extra.Keys) { $merged[$key] = $Extra[$key] }
    return $merged
}

function ConvertTo-NativeArgument([string]$Value) {
    # Start-Process 会用 CommandLineToArgvW 规则拼接；含空格的路径必须这样转义。
    $escaped = [regex]::Replace($Value, '(\\*)"', '$1$1\"')
    $escaped = [regex]::Replace($escaped, '(\\+)$', '$1$1')
    return '"' + $escaped + '"'
}

function Invoke-Captured {
    # 用文件重定向拿子进程输出，避免 PS 5.1 按控制台编码解码 UTF-8 造成乱码。
    param([string]$Exe, [string[]]$Arguments, [hashtable]$Environment = @{})
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ('purge-run-' + [guid]::NewGuid().ToString('N'))
    $null = New-Item -ItemType Directory -Path $tmp
    $stdout = Join-Path $tmp 'stdout.log'
    $stderr = Join-Path $tmp 'stderr.log'
    $previous = @{}
    foreach ($name in $Environment.Keys) {
        $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        [Environment]::SetEnvironmentVariable($name, $Environment[$name], 'Process')
    }
    try {
        $quoted = ($Arguments | ForEach-Object { ConvertTo-NativeArgument $_ }) -join ' '
        $process = Start-Process -FilePath $Exe -ArgumentList $quoted -Wait -PassThru -NoNewWindow `
            -RedirectStandardOutput $stdout -RedirectStandardError $stderr
        $out = ''
        $err = ''
        if (Test-Path -LiteralPath $stdout) { $out = Get-Content -LiteralPath $stdout -Raw -Encoding UTF8 }
        if (Test-Path -LiteralPath $stderr) { $err = Get-Content -LiteralPath $stderr -Raw -Encoding UTF8 }
        return [pscustomobject]@{ ExitCode = $process.ExitCode; Out = $out; Err = $err }
    } finally {
        foreach ($name in $Environment.Keys) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
        Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
}

# ── 1. 定位安装包与哈希 ──────────────────────────────────────────────────────
Write-Step '安装包'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $Tgz) {
    # 双击场景：tgz 通常在 scripts 的上一级（套件目录），也可能就在 scripts 里。
    foreach ($dir in @($here, (Split-Path -Parent $here), (Split-Path -Parent (Split-Path -Parent $here)))) {
        if (-not $dir -or -not (Test-Path -LiteralPath $dir)) { continue }
        $found = @(Get-ChildItem -LiteralPath $dir -Filter 'dsh-purge-fusion-*.tgz' -ErrorAction SilentlyContinue)
        if ($found.Count -ge 1) {
            $Tgz = ($found | Sort-Object LastWriteTime -Descending)[0].FullName
            break
        }
    }
}
if (-not $Tgz -or -not (Test-Path -LiteralPath $Tgz -PathType Leaf)) {
    throw '找不到安装包。用 -Tgz "C:\path\dsh-purge-fusion-<版本>.tgz" 指定。'
}
$Tgz = (Resolve-Path -LiteralPath $Tgz).Path
$tgzSize = [math]::Round((Get-Item -LiteralPath $Tgz).Length / 1MB, 2)
$hash = (Get-FileHash -LiteralPath $Tgz -Algorithm SHA256).Hash.ToLower()
Write-Ok "$(Split-Path -Leaf $Tgz)  ($tgzSize MB)"
Write-Ok "SHA256 $hash"

$sums = Join-Path (Split-Path -Parent $Tgz) 'SHA256SUMS.txt'
if (-not (Test-Path -LiteralPath $sums)) {
    $fallback = Join-Path (Split-Path -Parent $here) 'SHA256SUMS.txt'
    if (Test-Path -LiteralPath $fallback) { $sums = $fallback }
}
if (Test-Path -LiteralPath $sums) {
    $expected = (Get-Content -LiteralPath $sums -Raw -Encoding UTF8).Trim().Split(' ')[0].ToLower()
    if ($expected -and $expected -ne $hash) {
        if ($AllowHashMismatch) { Write-Warn2 "哈希与 SHA256SUMS.txt 不一致（-AllowHashMismatch 已放行）" }
        else { throw "哈希不一致：期望 $expected，实际 $hash。不要继续安装。" }
    } else { Write-Ok '与 SHA256SUMS.txt 一致' }
} else {
    Write-Warn2 '没有 SHA256SUMS.txt，跳过对照校验'
}

# ── 2. 定位 DSH 与运行时 ─────────────────────────────────────────────────────
Write-Step 'DSH 安装'
function Find-DshExecutable {
    param([string]$Explicit)
    if ($Explicit) {
        if (-not (Test-Path -LiteralPath $Explicit -PathType Leaf)) { throw "DshExe 不存在：$Explicit" }
        return (Resolve-Path -LiteralPath $Explicit).Path
    }
    $candidates = @()
    $candidates += @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like 'DeepSeek*' } | ForEach-Object { $_.Path })
    foreach ($base in @($env:LOCALAPPDATA, $env:ProgramFiles)) {
        if ($base) {
            foreach ($suffix in @('Programs\DeepSeek Harness\DeepSeek Harness.exe', 'Programs\deepseek-harness\DeepSeek Harness.exe', 'DeepSeek Harness\DeepSeek Harness.exe')) {
                $candidates += (Join-Path $base $suffix)
            }
        }
    }
    $found = @($candidates | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } | ForEach-Object { (Resolve-Path -LiteralPath $_).Path } | Sort-Object -Unique)
    if ($found.Count -lt 1) { throw '定位不到 DSH Desktop。用 -DshExe "C:\...\DeepSeek Harness.exe" 指定。' }
    if ($found.Count -gt 1) { throw "定位到多份 DSH：$($found -join '; ')。用 -DshExe 明确指定。" }
    return $found[0]
}

$exe = Find-DshExecutable -Explicit $DshExe
$resources = Join-Path (Split-Path -Parent $exe) 'resources'
Write-Ok "exe        $exe"
if (-not (Test-Path -LiteralPath $resources)) { throw "找不到 resources 目录：$resources" }

# 宿主布局在不同 DSH 版本/打包方式下不通用：先按已知相对路径静态探，
# 探不到就调用 probe-layout.mjs（用 Electron 的 fs 读 app.asar）枚举真实结构。
function Resolve-DshCli {
    param([string]$Resources)
    $relatives = @(
        'dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js',
        'node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js',
        'dsh\node_modules\@deepseek-ai\dsh\lib\bin.js',
        'node_modules\@deepseek-ai\dsh\lib\bin.js',
        'dsh\node_modules\@deepseek-ai\dsh\lib\cli.js',
        'node_modules\@deepseek-ai\dsh\lib\cli.js'
    )
    foreach ($base in @($Resources, (Join-Path $Resources 'app'))) {
        foreach ($rel in $relatives) {
            $candidate = Join-Path $base $rel
            if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
        }
    }
    return ''
}

function Invoke-LayoutProbe {
    param([string]$Resources, [string]$ProbeExe, [hashtable]$ProbeEnv)
    $probe = Join-Path $here 'probe-layout.mjs'
    if (-not (Test-Path -LiteralPath $probe)) { $script:probeError = "probe-layout.mjs 缺失：$probe"; return $null }
    $attempts = @()
    $attempts += ,@{ Exe = $ProbeExe; Env = $ProbeEnv }
    $pathNode = Get-Command node -ErrorAction SilentlyContinue
    if ($pathNode -and $pathNode.Source -ne $ProbeExe) { $attempts += ,@{ Exe = $pathNode.Source; Env = @{} } }
    foreach ($attempt in $attempts) {
        $result = Invoke-Captured -Exe $attempt.Exe -Arguments @($probe, $Resources) -Environment $attempt.Env
        if ($result.Out) {
            try { return ($result.Out | ConvertFrom-Json) } catch { $script:probeError = "探测输出不是 JSON：$($result.Out.Substring(0, [Math]::Min(200, $result.Out.Length)))" }
        } else {
            $detail = (($result.Err + $result.Out) -replace "`r?`n", ' ').Trim()
            if ($detail.Length -gt 300) { $detail = $detail.Substring(0, 300) }
            $script:probeError = "$($attempt.Exe) 退出 $($result.ExitCode)：$detail"
        }
    }
    return $null
}
$cli = Resolve-DshCli -Resources $resources
if (-not $cli) {
    Write-Warn2 '静态路径没命中，改用 Electron 读取 app.asar 探测真实布局…'
    $probeEnv = @{ ELECTRON_RUN_AS_NODE = '1' }
    $layout = Invoke-LayoutProbe -Resources $resources -ProbeExe $exe -ProbeEnv $probeEnv
    if ($layout -and $layout.candidates -and $layout.candidates.Count -gt 0) {
        $cli = $layout.candidates[0].path
        Write-Ok "cli (probe) $($cli -replace [regex]::Escape($resources), '<resources>')"
    } else {
        Write-Err2 '找不到 dsh 的 CLI 入口。下面是诊断信息，请整段贴回：'
        if ($script:probeError) { Write-Host ("  探测错误：" + $script:probeError) }
        Write-Host ("  resources：" + $resources)
        if ($layout) {
            Write-Host (($layout | ConvertTo-Json -Depth 6))
        } else {
            Get-ChildItem -LiteralPath $resources -ErrorAction SilentlyContinue | ForEach-Object { Write-Host ('  ' + $_.Name) }
        }
        throw '无法定位 CLI：需要按上面的结构补一条候选路径'
    }
}
$sealed = $cli -like '*app.asar*'
Write-Ok "cli        $($cli -replace [regex]::Escape($resources), '<resources>')"
if ($sealed) { Write-Warn2 '当前为密封宿主（app.asar）：安装走 Electron-as-node，首次 apply 才会解包' }
# 运行时：PATH node → 自带 node.exe → Electron 当 node
$nodeExe = ''
$nodeArgs = @()
$nodeEnv = @{}
$pathNode = Get-Command node -ErrorAction SilentlyContinue
if ($pathNode) {
    $nodeExe = $pathNode.Source
    Write-Ok "runtime    PATH node $(& $nodeExe --version)"
} else {
    $bundled = @(Get-ChildItem -LiteralPath (Join-Path $resources 'runtime') -Recurse -Filter node.exe -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match '\\node\.exe$' } | Select-Object -First 1)
    if ($bundled.Count -eq 1) {
        $nodeExe = $bundled[0].FullName
        Write-Ok "runtime    DSH 自带 node ($(& $nodeExe --version))"
    } else {
        $nodeExe = $exe
        $nodeEnv = @{ ELECTRON_RUN_AS_NODE = '1' }
        Write-Warn2 'runtime    未找到 node，改用 Electron-as-node（功能等价，启动稍慢）'
    }
}

# CLI 在 app.asar 里时，纯 node 的 fs 读不到它，必须让 Electron 当运行时。
if ($sealed) {
    $nodeExe = $exe
    $nodeEnv = @{ ELECTRON_RUN_AS_NODE = '1' }
    Write-Warn2 'runtime    密封宿主：强制 Electron-as-node（纯 node 读不了 asar）'
}

$baseEnv = @{}
if ($DshHome) {
    if (-not (Test-Path -LiteralPath $DshHome)) { throw "DshHome 不存在：$DshHome" }
    $baseEnv['DSH_HOME'] = (Resolve-Path -LiteralPath $DshHome).Path
    Write-Ok "DSH_HOME   $($baseEnv['DSH_HOME'])"
}

# ── 3. 安装 ─────────────────────────────────────────────────────────────────
$profileDir = ''
if ($DshHome) { $profileDir = Join-Path $DshHome "profiles\$Profile" }
elseif ($env:USERPROFILE) { $profileDir = Join-Path $env:USERPROFILE ".dsh\profiles\$Profile" }

function Invoke-DshCli {
    param([string[]]$Arguments, [hashtable]$Environment = @{})
    $merged = Merge-Environment -Base $Environment -Extra $nodeEnv
    if ($nodeExe -eq $exe) {
        return Invoke-Captured -Exe $exe -Arguments (@($cli) + $Arguments) -Environment $merged
    }
    return Invoke-Captured -Exe $nodeExe -Arguments (@($cli) + $Arguments) -Environment $merged
}

if (-not $SkipInstall) {
    Write-Step "安装到 profile '$Profile'"
    $install = Invoke-DshCli -Arguments @('plugin', '--profile', $Profile, 'add', $Tgz) -Environment $baseEnv
    $combined = ($install.Out + $install.Err).Trim()
    if ($combined) { Write-Host $combined }
    if ($install.ExitCode -ne 0) {
        Write-Err2 "安装失败（exit $($install.ExitCode)）"
        Write-Host '  常见原因：profile 名不对 / tgz 路径含特殊字符 / 宿主正在运行占用文件'
        throw '安装未完成'
    }
    Write-Ok '安装命令返回 0（注意：退出 0 不等于已加载，下面用验收脚本确认）'
} else {
    Write-Step '安装（已跳过）'
}

# ── 4. 只读验收 ─────────────────────────────────────────────────────────────
if ($SkipAcceptance) { Write-Step '验收（已跳过）'; exit 0 }

Write-Step '只读验收'
$accept = Join-Path $profileDir "node_modules\dsh-purge-fusion\scripts\vm-acceptance.mjs"
if (-not (Test-Path -LiteralPath $accept)) {
    throw "找不到验收脚本：$accept。确认插件已装进 profile $Profile。"
}
$aiBase = Join-Path $resources 'app\dsh\node_modules\@deepseek-ai'
if (-not (Test-Path -LiteralPath $aiBase)) { $aiBase = Join-Path $resources 'app.asar\dsh\node_modules\@deepseek-ai' }
$acceptEnv = Merge-Environment -Base $baseEnv -Extra @{ DSH_BASE = $aiBase }
$acceptEnv = Merge-Environment -Base $acceptEnv -Extra $nodeEnv

$run = Invoke-Captured -Exe $nodeExe -Arguments @($accept, '--profile', $Profile, '--json') -Environment $acceptEnv
$json = $run.Out
if (-not $json) {
    Write-Host $run.Err
    throw "验收脚本没有输出（exit $($run.ExitCode)）"
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$report = Join-Path (Get-Location) "report-$stamp.json"
[IO.File]::WriteAllText($report, $json, (New-Object System.Text.UTF8Encoding($false)))
$log = Join-Path (Get-Location) "run-$stamp.log"
[IO.File]::WriteAllText($log, ($run.Out + "`r`n" + $run.Err), (New-Object System.Text.UTF8Encoding($false)))

try { $data = $json | ConvertFrom-Json } catch { throw "验收报告不是合法 JSON：$report" }

Write-Host ''
Write-Host ("插件     {0}@{1}" -f $data.plugin.name, $data.plugin.version)
Write-Host ("profile  {0}" -f $data.profile)
Write-Host ("host     {0}  {1} / {2}" -f $data.host, $data.hostInfo.version, $data.hostInfo.surface)
Write-Host ''
foreach ($row in $data.rows) {
    $tag = switch ($row.level) { 'PASS' { 'ok  ' } 'WARN' { 'warn' } default { 'FAIL' } }
    $color = switch ($row.level) { 'PASS' { 'Green' } 'WARN' { 'Yellow' } default { 'Red' } }
    Write-Host ("  [{0}] {1}  {2}" -f $tag, $row.title.PadRight(22), $row.detail) -ForegroundColor $color
    if ($row.fix -and $row.level -ne 'PASS') { Write-Host ("         -> " + $row.fix) -ForegroundColor DarkGray }
}
Write-Host ''
Write-Host ("结论：{0}" -f $data.verdict) -ForegroundColor $(switch ($data.verdict) { 'PASS' { 'Green' } 'WARN' { 'Yellow' } default { 'Red' } })
Write-Host ("报告：{0}" -f $report)
Write-Host ("日志：{0}" -f $log)

if ($data.verdict -eq 'FAIL') {
    Write-Host ''
    Write-Host '下一步：' -ForegroundColor Cyan
    Write-Host '  1) 看上面 FAIL 行的 -> 提示'
    Write-Host '  2) 若是「profile 抢占 id: dsh-purge」：删掉 profile cordis.patch.yml 里那条 insert 再重跑'
    Write-Host '  3) 若是「未找到 node_modules 下的安装」：确认 add 命令的 profile 与实际一致'
    exit 1
}

Write-Host ''
$fusionJs = Join-Path $profileDir 'node_modules\dsh-purge-fusion\bin\fusion.js'
if ($Apply) {
    if ($sealed) {
        # 原版 CLI 的 --apply 在宿主仍密封时会主动拒绝：解包必须由已加载的面板触发。
        Write-Err2 '密封宿主不能从命令行 apply（宿主还在 app.asar 里，解包要由面板发起）'
        Write-Host ''
        Write-Host '正确的下一步：' -ForegroundColor Cyan
        Write-Host '  1) 插件已经装进 profile，先退出 DSH 再打开（托盘右键 -> 退出）'
        Write-Host '  2) 打开后左侧栏点 Purge，在面板里点「应用」'
        Write-Host '  3) 面板会提示退出重开，照做'
        Write-Host '  4) 再双击 INSTALL.cmd 复查（applied 应大幅上升）'
        exit 2
    }
    Write-Step '应用宿主补丁（apply）'
    Write-Warn2 '这会修改 DSH 安装目录；首次执行还会解包 app.asar（约 +300MB）'
    Write-Warn2 '确认已经给虚拟机打过快照。脚本不会退出 DSH，也不会重启它。'
    $applyEnv = Merge-Environment -Base $baseEnv -Extra $nodeEnv
    $applyRun = Invoke-Captured -Exe $nodeExe -Arguments @($fusionJs, 'apply') -Environment $applyEnv
    $applyOut = ($applyRun.Out + $applyRun.Err).Trim()
    if ($applyOut) { Write-Host $applyOut }
    if ($applyRun.ExitCode -ne 0) {
        Write-Err2 "apply 返回 $($applyRun.ExitCode)：先看上面的错误行，不要反复重试"
        exit 1
    }
    Write-Ok 'apply 已写入磁盘'
    Write-Host ''
    Write-Host '现在必须手动做两步（脚本不能替你做）：' -ForegroundColor Cyan
    Write-Host '  1) 系统托盘右键 DSH 图标 -> 退出（关窗口不算退出）'
    Write-Host '  2) 重新打开 DSH，再跑一次 INSTALL.cmd，applied 大幅上升才算生效'
    exit 0
}

Write-Host '下一步（手动，脚本不会替你执行）：' -ForegroundColor Cyan
Write-Host ("  node `"{0}`" apply" -f $fusionJs)
Write-Host '  或双击同一目录下的 APPLY.cmd（它会带上 -Apply）'
Write-Host '  然后托盘完整退出 DSH（不是关窗）-> 重新打开 -> 再跑一次 INSTALL.cmd'
Write-Host '  首次 apply 会解包宿主；先确保已打虚拟机快照'
exit 0
