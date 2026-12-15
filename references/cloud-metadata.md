# 云元数据与 SSRF 路径

## 1. 常见元数据地址
- AWS：`http://169.254.169.254/latest/meta-data/`，IMDSv2 需先取 token。
- GCP：`http://metadata.google.internal/computeMetadata/v1/`，需要 `Metadata-Flavor: Google`。
- Azure：`http://169.254.169.254/metadata/instance?api-version=...`，需要 `Metadata: true`。
- 阿里云：`http://100.100.100.200/latest/meta-data/`。
- 腾讯云：`http://metadata.tencentyun.com/latest/meta-data/`。

## 2. SSRF 验证顺序
1. 回显型：直接读元数据根路径。
2. 盲 SSRF：DNS 外带或时间差异。
3. 协议：`file://`、`gopher://`、`dict://` 的可用性。
4. 重定向：跟随到内网地址。

## 3. 注意事项
- 只测授权目标；元数据可能含临时凭据，拿到后立即停止扩散。
- 记录请求原文与响应片段；不要把凭据写进报告正文。
- 区分“能访问”与“能利用”：拿到角色名不等于能调用云 API。
