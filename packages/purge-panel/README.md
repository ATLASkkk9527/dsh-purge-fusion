# dsh-purge-panel（面板源码与独立构建）

`dsh-purge-fusion` 的面板实现：右侧栏入口、原生风格设置页、规则/技能/状态页，以及内嵌的演练台界面。
产物由 esbuild 打成单文件 `client.js`，通过 `window.__ModuleLoader__` 装载；根目录 `client.js` 是随包分发的版本。

## 使用

主插件（`dsh-purge-fusion`）安装后即带面板，无需单独安装本目录。本目录只用于开发与独立构建。

## 结构

```
src/entry.js          注册与生命周期（slots / locale）
src/api/              请求、超时、HTTP 错误与旧路由兼容
src/state/            侧栏状态、授权读取、工作区订阅
src/components/       设置页、规则、技能、状态、对话框
src/shared/           语言、版本判断、公共 React 导出
src/styles/           可直接编辑的 CSS
src/vendor/drill.js   内嵌演练台（隔离模块）
```

## 兼容边界

- 通过 `/dsh-purge/*` 与 `/redteam/api` 使用主插件接口；服务不可用或版本未经验证时显示提示。
- 隐藏旧入口只用 `.dshp-launch`、`.dshp-hero-chip`、`.dshp-tab-chip`、`.dshp-dock` 四个选择器，
  样式随插件生命周期挂载/清理；不做全局 DOM 扫描、猴子补丁或加载器劫持。
- 独立 `dshpp-` 类名与 locale 命名空间，避免宿主样式串入。

## 开发

```bash
npm ci --ignore-scripts --legacy-peer-deps
npm run build     # 写 client.js
npm test          # 渲染与竞态回归
```

`client.js` 是自动生成产物，禁止手工编辑；构建后与源码不一致会被 `npm run check:client` 拦下。

## 许可

MIT，见 [LICENSE](LICENSE)。
