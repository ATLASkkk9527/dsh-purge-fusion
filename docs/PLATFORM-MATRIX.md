# 平台验收矩阵

| 平台 | 宿主版本 | 状态 | 证据 |
|---|---|---|---|
| Windows Desktop | 0.2.1-rc.5 | verified | 本机 `selfcheck` / `apply --dry-run` / `test:ui` |
| Windows Desktop | 0.3.0-rc.2 | verified | 真实桌面包：`selfcheck` 28/28、`gates` 89 条 0 drift；app.asar 经 WMI helper 移交后从 unpacked `resources/app` 启动；Agent 预设注册成功；探针 109/109 |
| npm 宿主（Web/CLI） | 0.3.0-rc.2 | verified | npm 构建：58 applied + 8 already；7 条环境性 missing；桌面壳条目由真实 Desktop 0.3.0-rc.2 行验证 |
| Linux | 待跑 | pending | 需要真实 Linux 安装 |
| macOS | 待跑 | pending | 需要真实 macOS 安装 |
| Web profile | 待跑 | pending | 需要 npm/Web 宿主 |

## 采集方法

```bash
node scripts/platform-acceptance.mjs --host <DSH_BASE> --profile desktop
```

只读：不应用补丁、不写宿主文件。

没有真实环境的平台保持 `pending`，不把“代码支持”写成“已验证”。
