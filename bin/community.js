#!/usr/bin/env node
// 兼容入口：旧文档、旧脚本、旧 profile 里的 postinstall 都按 `bin/community.js` 调用本插件。
// 真正的实现在 bin/fusion.js；这里只转发，避免两套实现漂移。
import "./fusion.js";
