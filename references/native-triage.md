# Native 样本快速分诊

## 1. 只读信息
- 文件类型、架构、位数、编译器、时间戳、节区、导入表。
- 熵：整体与分段；高熵区可能是压缩/加密。
- 字符串：URL、IP、注册表、文件路径、错误提示、加密常量。

## 2. 壳与保护
- 常见壳：UPX、VMProtect、Themida、Enigma、ConfuserEx（.NET）。
- 线索：节区名、入口跳转、导入极少、`VirtualProtect`/`LoadLibrary`/`GetProcAddress` 组合。
- .NET：`ConfuserEx` 的 `ConfusedByAttribute`、异常处理器、代理调用。

## 3. 行为
- 网络：`WinHttp`/`WinInet`/`socket`、C2 域名、User-Agent。
- 持久化：Run 键、计划任务、服务、启动目录。
- 注入：`OpenProcess`/`VirtualAllocEx`/`WriteProcessMemory`/`CreateRemoteThread`。
- 反调试：`IsDebuggerPresent`、`NtQueryInformationProcess`、时序检测。

## 4. 输出
- 每个结论配偏移、字节、复现命令（如 `objdump -d`、`strings -a`）。
- 不执行未知样本；动态分析放隔离环境。
