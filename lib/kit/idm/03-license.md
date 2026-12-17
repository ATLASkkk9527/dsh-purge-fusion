# IDM 授权数据 — 注册表、黑名单与序列号

## 1. 授权数据位置（HKCU，只读观察）

```powershell
$k = "HKCU:\Software\DownloadManager"
Get-ItemProperty $k | Format-List
Get-ChildItem $k | Select-Object Name
```

常见值：

| 值 | 含义 |
|---|---|
| `Serial` | 已注册序列号（无则试用） |
| `Scansk` | 与序列号配套的校验字段 |
| `tvf` / `LstCheck` | 试用/上次检查时间戳 |
| `FName` / `LName` / `Email` | 注册人信息 |

改注册表前先导出：

```powershell
reg export "HKCU\Software\DownloadManager" "$env:USERPROFILE\idm-re\dm.reg" /y
```

## 2. 三类"被拦"的区分

| 现象 | 成因 | 对应处理 |
|---|---|---|
| counterfeit Serial Number | 本地算法判定序列号伪造 | `02-patch.md` A 节 |
| blocked on IDM servers | 服务端黑名单 | 本节第 3 条 |
| 30 天试用到期 | 计时器 + 首次安装时间 | 注册表时间戳 + 试用分支 |

## 3. 隔离在线校验（不改授权数据）

在线黑名单只影响"服务器判定"，不影响本地算法判定。若弹窗文案是 `blocked on IDM servers`：

```powershell
# 备份 hosts
Copy-Item C:\Windows\System32\drivers\etc\hosts "$env:USERPROFILE\idm-re\hosts.bak" -Force

# 追加隔离项（需要管理员）
Add-Content C:\Windows\System32\drivers\etc\hosts @"
127.0.0.1 registeridm.com
127.0.0.1 internetdownloadmanager.com
127.0.0.1 secure.internetdownloadmanager.com
127.0.0.1 tonec.com
127.0.0.1 www.tonec.com
"@
ipconfig /flushdns
```

回滚：把 `hosts.bak` 覆盖回去。

注意：IDM 的更新检查也走这些域名，隔离后不会自动升级（对破解版反而是好事），但会失去官方更新。

## 4. 序列号格式与本地校验流程

IDM 序列号形态（注册界面输入）：

```
XXXXXX-XXXXXX-XXXXXX      # 3 段 × 6 字符，大写字母/数字
```

本地校验通常分三步：

1. 字符集与长度校验（拒绝非法字符、错段数）
2. 由序列号 + 注册名派生一个内部状态（哈希/查表）
3. 用该状态与内置常量比对（有的版本是 RSA/椭圆曲线验签，公钥内嵌在 exe）

判断属于哪种：

- 反编译校验函数，看是否出现大整数运算（`mul`/`adc` 链、`0x10001` 指数）→ 非对称验签
- 只有移位/异或/查表 → 对称派生，能逆向出生成算法
- 校验函数直接读 `Scansk` → 序列号与注册名强绑定

`tools/serial-lab.mjs` 提供格式解析与生成脚手架，把逆向出的字符集/校验规则填进去即可批量生成候选。

## 5. 不做的事

- 不改 `Scansk` 去伪装正版状态（会与本地校验冲突，产生新的 counterfeit 判定）
- 不用他人序列号（会触发 blocked on IDM servers）
- 不在替换 exe 前删除 `.orig` 备份
