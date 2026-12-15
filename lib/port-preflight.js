// 端口预检：找出占用者，只回收“确认是 DSH”的进程；默认 dry-run，不盲杀。
import net from "node:net";
import { spawnSync } from "node:child_process";

export function probePort({ host = "127.0.0.1", port, timeoutMs = 800 } = {}) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (free) => { try { socket.destroy(); } catch { /* ignore */ } resolve(free); };
    socket.setTimeout(timeoutMs, () => done(true));
    socket.on("connect", () => done(false));
    socket.on("error", () => done(true));
  });
}

function run(cmd, args, timeout = 5000) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout, windowsHide: true });
  return r.status === 0 ? String(r.stdout || "") : "";
}

export function portOwner(port) {
  if (process.platform === "win32") {
    const out = run("netstat", ["-ano", "-p", "tcp"]);
    const line = out.split(/\r?\n/).find((x) => new RegExp(`[:.]${port}\\s`).test(x) && /LISTENING/i.test(x));
    if (!line) return null;
    const pid = Number((line.trim().split(/\s+/).pop() || "").trim());
    if (!pid) return null;
    const psCmd = '$p=Get-CimInstance Win32_Process -Filter "ProcessId=' + pid + '"; if($p){$p.ExecutablePath + [Environment]::NewLine + $p.CommandLine}';
    const ps = run("powershell", ["-NoProfile", "-Command", psCmd]);
    const [exe = "", cmdline = ""] = ps.split(/\r?\n/);
    return { pid, exe: exe.trim(), command: cmdline.trim(), port };
  }
  const pids = run("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"]).trim().split(/\s+/).filter(Boolean);
  const pid = Number(pids[0] || 0);
  if (!pid) return null;
  const ps = run("ps", ["-p", String(pid), "-o", "comm=,args="]);
  const line = ps.trim();
  const exe = line.split(/\s+/)[0] || "";
  return { pid, exe, command: line, port };
}

export function looksLikeDsh(owner) {
  if (!owner) return false;
  const text = `${owner.exe || ""} ${owner.command || ""}`.toLowerCase();
  if (/deepseek[ -]?harness/.test(text)) return true;
  if (/(^|[\\/])dsh(\.cmd|\.exe|\.js)?(\s|$)/.test(text)) return true;
  if (/node(\.exe)?\s+.*[\\/]dsh[\\/]/.test(text)) return true;
  return false;
}

function killPid(pid) {
  if (process.platform === "win32") {
    run("taskkill", ["/PID", String(pid), "/T", "/F"], 8000);
    return;
  }
  try { process.kill(pid, "SIGTERM"); } catch { /* already gone */ }
}

export async function preflightPort({ host = "127.0.0.1", port, timeoutMs = 6000, reclaim = false, dryRun = false } = {}) {
  if (!port) throw new Error('port required');
  const free = await probePort({ host, port });
  if (free) return { port, free: true, owner: null, reclaimed: false };
  const owner = portOwner(port);
  const dsh = looksLikeDsh(owner);
  if (dryRun) return { port, free: false, owner, dsh, reclaimed: false, dryRun: true };
  if (!reclaim || !dsh) return { port, free: false, owner, dsh, reclaimed: false };
  killPid(owner.pid);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200));
    if (await probePort({ host, port })) {
      return { port, free: true, owner, dsh, reclaimed: true };
    }
  }
  return { port, free: false, owner, dsh, reclaimed: false, error: 'port still busy after kill' };
}
