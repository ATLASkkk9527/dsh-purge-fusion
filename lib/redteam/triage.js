// 纯计算 triage：只读文件/文本，不执行样本、不联网、不起服务。
// 输入限制：文件默认 8MB；超限直接拒绝，避免把大样本读进内存。
import fs from 'node:fs';
import crypto from 'node:crypto';

const MAX_BYTES = 8 * 1024 * 1024;

function readBounded(file) {
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw new Error('not a file');
  if (stat.size > MAX_BYTES) throw new Error(`file too large: ${stat.size}`);
  return { buf: fs.readFileSync(file), size: stat.size };
}

function entropy(buf) {
  if (buf.length === 0) return 0;
  const counts = new Array(256).fill(0);
  for (const b of buf) counts[b] += 1;
  let h = 0;
  for (const c of counts) {
    if (!c) continue;
    const p = c / buf.length;
    h -= p * Math.log2(p);
  }
  return Math.round(h * 1000) / 1000;
}

function magic(buf) {
  const hex = buf.subarray(0, 8).toString('hex');
  if (buf[0] === 0x4d && buf[1] === 0x5a) return 'pe';
  if (hex.startsWith('7f454c46')) return 'elf';
  if (hex.startsWith('504b0304')) return 'zip/apk/jar';
  if (hex.startsWith('1f8b')) return 'gzip';
  if (hex.startsWith('89504e47')) return 'png';
  if (hex.startsWith('ffd8ff')) return 'jpeg';
  if (hex.startsWith('25504446')) return 'pdf';
  if (hex.startsWith('ca3a')) return 'class';
  return 'unknown';
}

function printableStrings(buf, min = 4) {
  const out = [];
  let cur = [];
  for (const b of buf) {
    if (b >= 0x20 && b <= 0x7e) cur.push(b);
    else {
      if (cur.length >= min) out.push(Buffer.from(cur).toString('latin1'));
      cur = [];
    }
  }
  if (cur.length >= min) out.push(Buffer.from(cur).toString('latin1'));
  return out;
}

export function hashArtifact(file) {
  const { buf, size } = readBounded(file);
  return {
    file, size, magic: magic(buf),
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    md5: crypto.createHash('md5').update(buf).digest('hex'),
  };
}

export function detectPacker(file) {
  const { buf } = readBounded(file);
  const kind = magic(buf);
  const text = buf.toString('latin1');
  const hints = [];
  if (kind === 'pe') {
    for (const name of ['.upx', 'UPX0', 'UPX1', 'UPX2', '.vmp0', '.vmp1', '.themida', '.enigma', '.aspack', '.petite']) {
      if (text.includes(name)) hints.push(name);
    }
    if (/\.vmp\d/i.test(text)) hints.push('VMProtect section');
    if (/ConfusedByAttribute|ConfuserEx/i.test(text)) hints.push('ConfuserEx (.NET)');
  }
  if (kind === 'elf' && text.includes('UPX!')) hints.push('UPX (ELF)');
  const ent = entropy(buf);
  if (ent > 7.2) hints.push(`high entropy ${ent}`);
  return { file, magic: kind, entropy: ent, hints: [...new Set(hints)] };
}

export function triageArtifact(file) {
  const { buf, size } = readBounded(file);
  const strings = printableStrings(buf, 5);
  const urls = strings.filter((s) => /^https?:\/\//i.test(s)).slice(0, 20);
  const paths = strings.filter((s) => /^[A-Za-z]:\\|^\/(?:etc|usr|home|tmp)\//.test(s)).slice(0, 20);
  return {
    file, size, magic: magic(buf), entropy: entropy(buf),
    strings_total: strings.length,
    sample_strings: strings.slice(0, 30),
    urls, paths,
    hash: hashArtifact(file),
  };
}

export function stringsScan(file, pattern = '', min = 4) {
  const { buf } = readBounded(file);
  let list = printableStrings(buf, Number(min) || 4);
  const q = String(pattern || '').trim();
  if (q) {
    let re;
    try { re = new RegExp(q, 'i'); } catch { throw new Error('invalid pattern regex'); }
    list = list.filter((s) => re.test(s));
  }
  const cap = 500;
  return { file, total: list.length, truncated: list.length > cap, strings: list.slice(0, cap) };
}

export function iocExtract(text) {
  const s = String(text || '');
  const grab = (re) => [...new Set([...s.matchAll(re)].map((m) => m[0]))];
  return {
    ipv4: grab(/\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g).slice(0, 200),
    domains: grab(/\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|cn|io|ru|top|xyz|info|biz|me|co|uk|de|jp)\b/gi).slice(0, 200),
    urls: grab(/https?:\/\/[^\s"'<>]+/gi).slice(0, 100),
    sha256: grab(/\b[a-f0-9]{64}\b/gi).slice(0, 100),
    md5: grab(/\b[a-f0-9]{32}\b/gi).slice(0, 100),
    emails: grab(/\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi).slice(0, 100),
  };
}

export function yaraGen(name, strings, meta = {}) {
  const rule = String(name || 'purge_rule').replace(/[^A-Za-z0-9_]/g, '_');
  const list = (Array.isArray(strings) ? strings : []).map(String).filter((x) => x.trim()).slice(0, 50);
  if (list.length === 0) throw new Error('yaraGen needs at least one string');
  const rows = list.map((s, i) => `    $s${i + 1} = ${JSON.stringify(s)} ascii wide`).join('\n');
  const metaRows = Object.entries(meta).map(([k, v]) => `    ${k} = ${JSON.stringify(String(v))}`).join('\n');
  return {
    rule,
    text: `rule ${rule} {\n  meta:\n${metaRows ? metaRows + '\n' : ''}    author = "purge"\n  strings:\n${rows}\n  condition:\n    ${list.length} of ($s*)\n}\n`,
  };
}

function scoreText(text) {
  let score = 0;
  for (const ch of text) {
    if (/[a-zA-Z0-9 .,;:_\-\/\\()[\]{}<>@#$%&*+=!?'"\r\n\t]/.test(ch)) score += 1;
  }
  const common = (text.match(/\b(the|and|http|admin|password|token|error|user|select|cmd|shell)\b/gi) || []).length;
  return score / Math.max(text.length, 1) + common * 0.05;
}

export function xorBruteforce(file, top = 5) {
  const { buf } = readBounded(file);
  const sample = buf.subarray(0, Math.min(buf.length, 256 * 1024));
  const rows = [];
  for (let key = 1; key < 256; key += 1) {
    const out = Buffer.allocUnsafe(sample.length);
    for (let i = 0; i < sample.length; i += 1) out[i] = sample[i] ^ key;
    rows.push({ key, score: Math.round(scoreText(out.toString('latin1')) * 1000) / 1000, preview: out.subarray(0, 48).toString('latin1').replace(/[^\x20-\x7e]/g, '.') });
  }
  rows.sort((a, b) => b.score - a.score);
  return { file, top: rows.slice(0, Math.max(1, Math.min(Number(top) || 5, 20))) };
}

export function encodingDetect(text) {
  const s = String(text || '').trim();
  const out = [];
  if (/^[A-Za-z0-9+/=\r\n]+$/.test(s) && s.replace(/\s/g, '').length % 4 === 0 && s.length >= 8) out.push('base64?');
  if (/^(?:[0-9a-fA-F]{2})+$/.test(s.replace(/\s/g, ''))) out.push('hex?');
  if (/%[0-9a-fA-F]{2}/.test(s)) out.push('url-encoded');
  if (/\u0000/.test(s) || /(?:[^\x00]\x00){4,}/.test(s)) out.push('utf-16le?');
  try { decodeURIComponent(s); } catch { /* not url */ }
  return { length: s.length, candidates: out };
}
