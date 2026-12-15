#!/usr/bin/env node
// 序列号格式实验室：解析、按参数生成、用自定义校验规则筛候选。
// 不含任何厂商私钥；参数从你自己的逆向结果里填（字符集、段数、校验位）。
//
// 用法：
//   node serial-lab.mjs parse  ABC123-DEF456-GHI789
//   node serial-lab.mjs gen    --name "Alice" --count 10
//   node serial-lab.mjs check  ABC123-DEF456-GHI789 --rule mod97
import crypto from "node:crypto";

const args = process.argv.slice(2);
const cmd = args[0];

function opt(name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

const ALPHABET = opt("alphabet", "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789");
const GROUPS = Number(opt("groups", 3));
const SIZE = Number(opt("size", 6));

function parse(serial) {
  const s = String(serial || "").trim().toUpperCase();
  const parts = s.split(/[-\s]/).filter(Boolean);
  return {
    raw: s,
    groups: parts.length,
    sizes: parts.map((p) => p.length),
    chars: [...new Set(parts.join("").split(""))].join(""),
    legal: parts.every((p) => [...p].every((c) => ALPHABET.includes(c))),
    normalized: parts.join("-"),
  };
}

/** 规则示例：内置几种常见派生，供你替换成逆向出来的真规则。 */
const RULES = {
  // 简单和校验：所有字符码之和 mod 97
  mod97(serial) {
    const sum = [...serial.replace(/-/g, "")].reduce((a, c) => a + c.charCodeAt(0), 0);
    return sum % 97;
  },
  // 与注册名绑定：hash(serial+name) 的第一个字节
  namebind(serial, name = "") {
    const h = crypto.createHash("sha256").update(`${serial}|${name}`).digest();
    return h[0];
  },
  // 位数校验：所有数字之和的个位
  digitsum(serial) {
    const d = [...serial].filter((c) => /\d/.test(c)).reduce((a, c) => a + Number(c), 0);
    return d % 10;
  },
};

function gen(name, count) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const parts = [];
    for (let g = 0; g < GROUPS; g += 1) {
      let s = "";
      for (let k = 0; k < SIZE; k += 1) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
      parts.push(s);
    }
    const serial = parts.join("-");
    out.push({ serial, name, mod97: RULES.mod97(serial), namebind: RULES.namebind(serial, name), digitsum: RULES.digitsum(serial) });
  }
  return out;
}

if (cmd === "parse") {
  console.log(JSON.stringify(parse(args[1]), null, 2));
} else if (cmd === "gen") {
  const name = opt("name", "tester");
  const count = Math.max(1, Math.min(1000, Number(opt("count", 5))));
  console.log(JSON.stringify(gen(name, count), null, 2));
} else if (cmd === "check") {
  const serial = args[1];
  const rule = opt("rule", "mod97");
  const fn = RULES[rule];
  if (!fn) {
    console.error(`未知规则：${rule}（可用：${Object.keys(RULES).join(", ")}）`);
    process.exit(2);
  }
  console.log(JSON.stringify({ serial, rule, value: fn(serial, opt("name", "")) }, null, 2));
} else {
  console.log(`序列号实验室
  parse <serial>                         解析段数/字符集/合法性
  gen --name NAME --count N              按字符集生成候选（默认 3×6，A-Z0-9）
  check <serial> --rule mod97|namebind|digitsum [--name NAME]

参数：
  --alphabet ABC…   字符集（默认 A-Z0-9）
  --groups 3        段数
  --size 6          每段长度

把逆向出的真规则替换 RULES 里的实现，再批量 gen + 用程序自身校验验证。`);
}
