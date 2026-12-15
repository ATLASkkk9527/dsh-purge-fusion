# Android 应用快速检查

## 1. 基本信息
- 包名、版本、SDK、ABI、签名、是否可调试。
- Manifest：导出组件、权限、`usesCleartextTraffic`、`networkSecurityConfig`。

## 2. 代码与资源
- DEX 是否加壳/混淆；`assets`/`lib` 里的二次载荷。
- 硬编码密钥、API 地址、证书 pinning 配置。
- WebView：`addJavascriptInterface`、文件访问、混合内容。

## 3. 存储与通信
- SharedPreferences/SQLite/外部存储中的令牌与个人信息。
- 证书校验：`TrustManager`、`HostnameVerifier`、pinning 实现。
- 根/模拟器检测：`Build.TAGS`、`su` 路径、传感器。

## 4. 动态
- Frida hook 关键方法（签名、加密、网络）。
- 只读验证，不上传样本与凭据；记录 hook 脚本与输出。
