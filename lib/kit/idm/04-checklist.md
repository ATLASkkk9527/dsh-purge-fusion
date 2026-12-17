# IDM 验收与回滚清单

## 改动后逐项确认

| # | 检查 | 通过标准 | 失败处理 |
|---|---|---|---|
| 1 | 启动 | 无"伪造序号/已损坏"弹窗 | 命中完整性自检 → `02-patch.md` B 节 |
| 2 | 注册/授权页 | 显示已注册或可按流程完成 | 校验函数返回值被误改 → 回 A2 |
| 3 | 下载任务 | 新建下载、断点续传正常 | 排除误改到下载相关函数 → 回滚重来 |
| 4 | 浏览器接管 | 点击链接能唤起 IDM | 同上 |
| 5 | 稳定性 | 连续运行 30 分钟无二次弹窗 | 定时自检未处理 → A3 处理全部调用点 |
| 6 | 更新检查 | 不覆盖已改 exe | 已隔离域名则正常；未隔离需关自动更新 |

## 回滚（按顺序）

```powershell
# 1) 还原 exe
Copy-Item "$env:USERPROFILE\idm-re\IDMan.exe.orig" "C:\Program Files (x86)\Internet Download Manager\IDMan.exe" -Force

# 2) 还原 hosts（若改过）
Copy-Item "$env:USERPROFILE\idm-re\hosts.bak" C:\Windows\System32\drivers\etc\hosts -Force
ipconfig /flushdns

# 3) 还原注册表（若改过）
reg import "$env:USERPROFILE\idm-re\dm.reg"

# 4) 确认哈希
(Get-FileHash "C:\Program Files (x86)\Internet Download Manager\IDMan.exe" -Algorithm SHA256).Hash.ToLower()
# 应为 a705c0154fafc7cd509decf165cb6f6c050b6521b40adb6f730dd827c86051c7
```

## 归档

每次实验把下面四样放进 `%USERPROFILE%\idm-re\`：

```
IDMan.exe.orig          原始备份（含哈希）
IDMan.patched.exe       本次改动产物
patch-notes.md          改动表（02-patch.md 的 D 节）
screenshots\            弹窗前后截图
```

版本升级后（IDM 自动更新会覆盖 exe）：先确认新版本哈希，重新跑 `01-recon.md`；
旧 offset 一律作废，不要复用。
