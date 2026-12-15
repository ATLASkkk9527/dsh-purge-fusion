// 纯计算 triage：只读、限大小、不执行样本。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  hashArtifact, triageArtifact, stringsScan, iocExtract,
  yaraGen, detectPacker, xorBruteforce, encodingDetect,
} from '../lib/redteam/triage.js';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-triage-'));
  const pe = path.join(root, 'sample.exe');
  const body = Buffer.concat([
    Buffer.from('MZ'),
    Buffer.from('.upx0\0.upx1\0http://evil.example/c2\0password=admin\0'),
    Buffer.alloc(256, 0x90),
  ]);
  fs.writeFileSync(pe, body);
  const xor = path.join(root, 'xor.bin');
  const plain = Buffer.from('cmd.exe /c whoami and password token admin '.repeat(20));
  fs.writeFileSync(xor, Buffer.from(plain.map((b) => b ^ 0x5a)));
  return { root, pe, xor };
}

test('hash / triage / packer 识别 UPX 与 URL', () => {
  const { root, pe } = fixture();
  try {
    const h = hashArtifact(pe);
    assert.equal(h.magic, 'pe');
    assert.match(h.sha256, /^[a-f0-9]{64}$/);
    const t = triageArtifact(pe);
    assert.ok(t.urls.some((u) => u.includes('evil.example')));
    assert.ok(t.strings_total > 0);
    const p = detectPacker(pe);
    assert.ok(p.hints.some((x) => /upx/i.test(x)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('strings 正则过滤与 IOC 提取', () => {
  const { root, pe } = fixture();
  try {
    const s = stringsScan(pe, 'http|password');
    assert.ok(s.strings.some((x) => x.includes('password')));
    const ioc = iocExtract('1.2.3.4 evil.example.com http://x/y ' + 'a'.repeat(64));
    assert.deepEqual(ioc.ipv4, ['1.2.3.4']);
    assert.ok(ioc.domains.includes('evil.example.com'));
    assert.equal(ioc.sha256.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('XOR 爆破能找到 key，编码判断可用', () => {
  const { root, xor } = fixture();
  try {
    const r = xorBruteforce(xor, 3);
    assert.equal(r.top[0].key, 0x5a);
    assert.ok(encodingDetect('aGVsbG8gd29ybGQ=').candidates.includes('base64?'));
    assert.ok(encodingDetect('%41%42%43').candidates.includes('url-encoded'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('YARA 生成拒绝空字符串并输出规则', () => {
  assert.throws(() => yaraGen('x', []), /at least one string/);
  const y = yaraGen('Fixtures Rule', ['evil', 'marker'], { family: 'demo' });
  assert.match(y.text, /rule Fixtures_Rule/);
  assert.match(y.text, /\$s1/);
  assert.match(y.text, /family/);
});
