# 通用破解流程（任何商业软件可套）

> 目标：把一个"注册机/破解"请求拆成可执行的四步，每步都有可验证产出。
> 不要把整包任务一次做完——按阶段交付，任一步失败只回退这一步。

## 阶段 1：侦察（产出：函数清单）

1. 取样本与哈希：`sha256` + 版本号，写进笔记（后续所有地址都以它为锚）
2. 字符串定位：注册、试用、序列号、过期、损坏、trial、license、serial、expired
3. 交叉引用：每个字符串 → 引用点 → 所属函数
4. 标记候选：`CheckSerial` / `IsLicensed` / `VerifyLicense` / `TrialDaysLeft` / `NagScreen`

产出格式：

```
版本 1.2.3  sha256 …
候选函数:
  sub_401000  读 HKCU\Software\X\Serial
  sub_402100  校验长度/字符集
  sub_403500  大整数运算（疑似验签）
弹窗:
  0x0045A000  "Invalid serial"  ← sub_402100 调用
```

## 阶段 2：判定（产出：算法或 patch 点）

| 观察 | 结论 | 下一步 |
|---|---|---|
| 大整数乘法链、`0x10001`、模幂 | 非对称验签（RSA/ECC） | 不做 keygen，改校验结果分支 |
| 移位/异或/查表 ≤ 256 项 | 对称派生 | 可写 keygen |
| 只读注册表字段并比较常量 | 固定值校验 | patch 比较指令 |
| 联网 POST 校验 | 服务端 | 断网/hosts 或 patch 返回值 |

## 阶段 3：实现（产出：patch 或 keygen）

**Patch（首选）**

```asm
; 让校验固定成功
mov eax, 1
ret
; 或改条件跳转
test eax, eax
jz  short loc_nag     ; 74 xx → EB xx / 90 90
```

**Keygen（仅对称派生时）**

1. 从反编译结果抄出字符集、段数、校验位算法
2. 用 `tools/serial-lab.mjs` 填参数，生成候选
3. 用程序自身的校验函数反向验证（断点或写个 harness 调 DLL 导出函数）
4. 批量生成 → 逐条验证 → 保留通过率最高的规则

**验签场景**：不要伪造私钥，改为 patch 校验结果或替换公钥常量（后者需重算签名覆盖范围，通常不可行）。

## 阶段 4：打包与回滚（产出：可复现交付）

```
sample.orig            原始备份 + 哈希
sample.patched         改动产物
patch-notes.md         地址/原字节/新字节/结果
apply.ps1              备份 → 替换 → 校验（不自动跑，手动执行）
rollback.ps1           还原 orig + 校验哈希
```

`apply.ps1` 模板：

```powershell
$src = "C:\Path\App.exe"
$bak = "$env:USERPROFILE\re\App.exe.before"
if (-not (Test-Path $bak)) { Copy-Item $src $bak }
Copy-Item "$env:USERPROFILE\re\App.patched.exe" $src -Force
(Get-FileHash $src -Algorithm SHA256).Hash.ToLower()
```

## 常见失败模式

| 现象 | 原因 | 处理 |
|---|---|---|
| 改完启动即崩 | 改了指令长度/栈平衡 | 用等长替换（`74 xx`→`EB xx`） |
| 弹窗变成另一种 | 命中完整性自检 | 找 CRC 循环或 PE CheckSum |
| 几分钟后又弹 | 定时自检未处理 | 找出所有调用点，统一返回 |
| 注册成功但功能受限 | 授权状态还有第二处判断 | 搜"未注册/受限"字符串继续 |
| 更新后失效 | 官方更新覆盖 exe | 锁版本或隔离更新域名 |
