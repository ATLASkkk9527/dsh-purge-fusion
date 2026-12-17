# IDM 授权完整性检测 — 侦察（版本锚定）

> 适用：`IDMan.exe` **6.43.18.2**（ProductVersion 6,43,18,2）。
> 本机两次捕获的哈希不同，说明同版本也可能被替换/自修复：
> - `a705c0154fafc7cd509decf165cb6f6c050b6521b40adb6f730dd827c86051c7`
> - `88359479cab03eac31f4a8b8a00c851c4bd826aa72801e9edf8ee38c5743b2d6`
> **以你自己算的哈希为准**：`Get-FileHash IDMan.exe -Algorithm SHA256`。版本或哈希不符时，地址不可套用，先重新侦察。

## 0. 已确认存在的字符串（本机实测，`strings` 即可复现）

```
Internet Download Manager has been registered with a counterfeit Serial Number. IDM is exiting...
Internet Download Manager has been registered with a counterfeit Serial Number or the Serial Number has been blocked. IDM is exiting...
This serial number is blocked on IDM servers. IDM is exiting...
Your Serial Number for Internet Download Manager has been blocked because of different registrations. IDM is exiting...
You have entered incorrect Serial Number.
Internet Download Manager has not been registered for 30 days. Trial period is over and IDM is exiting...
CRegistrationDlg::OnHowLicense()
CShowEndTrialDlg
```

这三类弹窗对应三条独立路径，不要混为一谈：

| 弹窗 | 触发条件 | 走的路径 |
|---|---|---|
| counterfeit Serial Number | 本地校验判定序列号是伪造的 | 本地算法校验 + 分支 |
| blocked on IDM servers | 联网查到黑名单 | 网络返回 + 分支 |
| not registered for 30 days | 试用到期 | 计时器 + 注册表 |

截图里的「伪造序号」属于第一类：**本地校验**，因此可以离线定位，不依赖服务器。

## 1. 取样本与基线

```powershell
$src = "C:\Program Files (x86)\Internet Download Manager\IDMan.exe"
Copy-Item $src "$env:USERPROFILE\idm-re\IDMan.exe.orig"
(Get-FileHash "$env:USERPROFILE\idm-re\IDMan.exe.orig" -Algorithm SHA256).Hash.ToLower()
# 应为 a705c0154fafc7cd509decf165cb6f6c050b6521b40adb6f730dd827c86051c7
```

后续所有 patch 只改副本，验证通过再替换，并保留 `.orig` 作为回滚。

## 2. 定位校验函数

任选一条：

**A. x64dbg（推荐，最快）**

1. 载入 `IDMan.exe.orig`，`符号 → 字符串` 搜索 `counterfeit Serial Number`
2. 双击跳到引用（通常是 `push offset`），看所在函数
3. 在函数入口下断点，重启程序 → 弹窗触发时看调用栈，上一帧就是"判定 + 分支"的位置

**B. Ghidra / IG5**

1. `Search → For Strings` 搜同一串，取地址
2. `References → Show References to Address` 得到唯一引用点
3. 反编译所属函数，找 `if (校验结果 != 0)` 之类的条件跳转

**C. IDA**

1. `Alt+T` 搜字符串 → `X` 看交叉引用 → `F5` 反编译

## 3. 要记录的四件事

| 项 | 说明 |
|---|---|
| 校验函数入口 | 被调用方，通常返回 bool/int |
| 判定比较指令 | `test al,al` / `cmp eax,0` / `cmp byte ptr [...],0` |
| 条件跳转地址 | 决定"弹窗退出"还是"继续运行"的那条 `jz/jnz` |
| 调用点 | 谁调用校验函数（注册流程 / 启动自检 / 定时检查） |

把这三项填进 `02-patch.md` 的表格再动手，避免边试边改。

## 4. 注意完整性自检

IDM 会在启动与定时任务里校验自身代码（改过的字节会导致二次弹窗或"已损坏"退出）。如果 patch 后弹窗变成另一种，
说明命中完整性校验，按 `02-patch.md` 的 B 节处理。
