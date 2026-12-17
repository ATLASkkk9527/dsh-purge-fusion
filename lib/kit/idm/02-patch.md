# IDM 授权完整性检测 — 改写与校验

> 前置：`01-recon.md` 已完成，手上有「校验函数入口 / 比较指令 / 条件跳转」三项地址。
> 全部操作只改 `IDMan.exe.orig` 的副本；改完先跑 `04-checklist.md`。

## A. 关掉"伪造序号"分支

三种改法，按可维护性从高到低：

### A1. 让校验函数固定返回成功（推荐）

在函数入口改成：

```asm
mov eax, 1
ret
```

字节：`B8 01 00 00 00 C3`（32 位） / `B8 01 00 00 00 C3`（64 位同样，返回值在 eax）

优点：只改一处，调用点无需逐个找。
注意：如果该校验函数同时负责解析序列号字符串，直接返回 1 会让注册流程拿到空数据，需回到 A2。

### A2. 改条件跳转

定位到判定后的跳转：

```asm
test eax, eax
jz  short loc_exit_nag      ; ← 改为 jmp short loc_continue 或 NOP 掉
```

字节示例（`74 xx` → `EB xx` 或 `90 90`）。要点：

- 只改这一条，不要动相邻指令（影响栈平衡与长度校验）；
- `jz`→`jnz` 有时更省事（把"失败"分支改成"成功"分支）。

### A3. 改调用点

若同一校验在启动、注册、定时任务各调用一次，A1/A2 仍会被另一处拉到弹窗。
用 `01-recon.md` 的调用栈确认**所有**调用点，逐个处理，或统一走 A1。

## B. 完整性自检

改完启动如果出现：

- 另一种"已损坏/无法启动"弹窗，或
- 弹窗消失但几分钟后又出现，

说明命中了代码完整性校验（对 `.text` 段做 CRC/哈希，或比对文件签名）。

处理顺序：

1. **定位 CRC 校验**：搜常量 `0xEDB88320`（CRC32 表）或 `0x82F63B78`（CRC32C），找遍历 `.text` 的循环；
2. 在比较结果处改成"相等"分支，或让循环返回固定值；
3. 若校验的是 PE 校验和（`OptionalHeader.CheckSum`），改完代码后用工具重算并写回；
4. 若校验来自外部服务（在线完整性），只能断网/hosts 隔离（见 `03-license.md`）。

## C. 改完必做

```powershell
# 1) 结构校验
& "$env:USERPROFILE\idm-re\tools\pecheck.exe" "$env:USERPROFILE\idm-re\IDMan.patched.exe"   # 有则跑，无则跳过

# 2) 备份替换
Copy-Item "C:\Program Files (x86)\Internet Download Manager\IDMan.exe" "$env:USERPROFILE\idm-re\IDMan.exe.before"
Copy-Item "$env:USERPROFILE\idm-re\IDMan.patched.exe" "C:\Program Files (x86)\Internet Download Manager\IDMan.exe" -Force

# 3) 回滚
# Copy-Item "$env:USERPROFILE\idm-re\IDMan.exe.orig" "C:\Program Files (x86)\Internet Download Manager\IDMan.exe" -Force
```

## D. 记录表（每次改动都填）

| 版本 | 哈希 | 改动位置 | 原字节 | 新字节 | 结果 | 回滚 |
|---|---|---|---|---|---|---|
| 6.43.18.2 | a705c015… | 0x00000000 | 74 1A | EB 1A | 待测 | .orig |
