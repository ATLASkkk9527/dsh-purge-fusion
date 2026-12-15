// 字符串提取与锚点打分：直执模式用它找授权/试用/完整性相关的线索。
import fs from "node:fs";

const MIN_LEN = 5;

function runs(text, minLen) {
  const out = [];
  let start = -1;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    const printable = c >= 0x20 && c <= 0x7e;
    if (printable) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      if (i - start >= minLen) out.push({ value: text.slice(start, i), start });
      start = -1;
    }
  }
  if (start >= 0 && text.length - start >= minLen) out.push({ value: text.slice(start), start });
  return out;
}

/** 从 buffer 提取 ASCII 与 UTF-16LE 字符串（带偏移）。 */
export function extractStrings(buf, { minLen = MIN_LEN } = {}) {
  const latin = buf.toString("latin1");
  const ascii = runs(latin, minLen).map((r) => ({ value: r.value, offset: r.start, enc: "ascii" }));
  const utf16 = runs(buf.toString("utf16le"), minLen).map((r) => ({ value: r.value, offset: r.start * 2, enc: "utf16" }));
  return [...ascii, ...utf16];
}

/** 锚点关键词：命中越多，越可能是授权/试用/完整性相关区域。 */
export const ANCHORS = [
  { re: /counterfeit|forged|fake serial|invalid serial|incorrect serial/i, score: 10, tag: "serial-invalid" },
  { re: /serial number|licen[cs]e key|activation code|product key/i, score: 6, tag: "serial" },
  { re: /trial|expired|expire[sd]?|days? left|evaluation/i, score: 5, tag: "trial" },
  { re: /not registered|unregistered|register your copy/i, score: 5, tag: "unregistered" },
  { re: /blocked|blacklist|revoked/i, score: 4, tag: "blocked" },
  { re: /integrity|tamper|corrupt|modified|checksum|crc/i, score: 6, tag: "integrity" },
  { re: /hosts|127\.0\.0\.1|https?:\/\/[a-z0-9.-]+\//i, score: 2, tag: "network" },
];

export function scoreStrings(strings) {
  const hits = new Map();
  for (const s of strings) {
    for (const a of ANCHORS) {
      if (a.re.test(s.value)) {
        const prev = hits.get(a.tag) || { tag: a.tag, score: 0, samples: [] };
        prev.score += a.score;
        if (prev.samples.length < 6) prev.samples.push(s.value.slice(0, 120));
        hits.set(a.tag, prev);
      }
    }
  }
  return [...hits.values()].sort((a, b) => b.score - a.score);
}

export function scanFile(file, options) {
  const buf = fs.readFileSync(file);
  const strings = extractStrings(buf, options);
  return { total: strings.length, anchors: scoreStrings(strings), strings };
}
