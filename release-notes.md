# 0.27.16

- **发行包精简**：不再分发 `docs/` 与 `installer/` 顶层目录；`screenshots.json` 清空（不再引用预览图）。
- **保留运行时资产**：kit 移入 `lib/kit/`（`KIT_ROOT` 同步），拒绝重试耗尽的 `fallbackFor()` 与 `direct` 复制 `serial-lab.mjs` 行为不变。
- **许可随包保留**：`redteam-upstream-LICENSE`、`DISCLOSURE`、`drill-auth-legal.html` 移至 `lib/redteam/legal/`。
- 清理对已删除文档/安装器的脚本引用（`check-docs`、`bump-version`、`patch-client-dock`、`update-install`）。
