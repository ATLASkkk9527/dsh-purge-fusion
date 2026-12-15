// 只读二进制/归档解析 fixtures：PE / ELF / ZIP / TAR / GZIP。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { peInfo, elfInfo, archiveList, zipList, tarList } from '../lib/redteam/binary-format.js';
import { yaraCompile } from '../lib/redteam/yara-compile.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-bin-'));

function peFixture() {
  const b = Buffer.alloc(0x410);
  b[0] = 0x4d; b[1] = 0x5a;
  b.writeUInt32LE(0x80, 0x3c);
  b.write('PE\0\0', 0x80, 'latin1');
  b.writeUInt16LE(0x14c, 0x84);
  b.writeUInt16LE(1, 0x86);
  b.writeUInt16LE(0xe0, 0x94);
  const opt = 0x98;
  b.writeUInt16LE(0x10b, opt);
  b.writeUInt32LE(0x1000, opt + 16);
  b.writeUInt32LE(0x400000, opt + 28);
  const sec = opt + 0xe0;
  b.write('.text\0\0\0', sec, 'latin1');
  b.writeUInt32LE(0x100, sec + 8);
  b.writeUInt32LE(0x1000, sec + 12);
  b.writeUInt32LE(0x200, sec + 16);
  b.writeUInt32LE(0x200, sec + 20);
  const file = path.join(root, 'mini.exe');
  fs.writeFileSync(file, b);
  return file;
}

function elfFixture() {
  const b = Buffer.alloc(0x100);
  b.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1], 0);
  b.writeUInt16LE(2, 0x10);
  b.writeUInt16LE(0x3e, 0x12);
  b.writeBigUInt64LE(0x401000n, 0x18);
  b.writeBigUInt64LE(0x40n, 0x20);
  b.writeUInt16LE(56, 0x36);
  b.writeUInt16LE(1, 0x38);
  b.writeUInt32LE(1, 0x40);
  b.writeBigUInt64LE(0n, 0x48);
  b.writeBigUInt64LE(0x400000n, 0x50);
  b.writeBigUInt64LE(0x100n, 0x60);
  b.writeBigUInt64LE(0x100n, 0x68);
  const file = path.join(root, 'mini.elf');
  fs.writeFileSync(file, b);
  return file;
}

function zipFixture() {
  const name = Buffer.from('a');
  const data = Buffer.from('hello');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0, 6);
  local.writeUInt16LE(0, 8);
  local.writeUInt32LE(0, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(0, 28);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(0, 8);
  cd.writeUInt16LE(0, 10);
  cd.writeUInt32LE(0, 16);
  cd.writeUInt32LE(data.length, 20);
  cd.writeUInt32LE(data.length, 24);
  cd.writeUInt16LE(name.length, 28);
  cd.writeUInt16LE(0, 30);
  cd.writeUInt16LE(0, 32);
  cd.writeUInt32LE(0, 42);
  const cdOff = local.length + name.length + data.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length + name.length, 12);
  eocd.writeUInt32LE(cdOff, 16);
  const file = path.join(root, 'mini.zip');
  fs.writeFileSync(file, Buffer.concat([local, name, data, cd, name, eocd]));
  return file;
}

function tarFixture() {
  const header = Buffer.alloc(512);
  header.write('a.txt', 0, 'latin1');
  header.write('00000000005\0', 124, 'latin1');
  header.write('0', 156, 'latin1');
  header.write('ustar\0', 257, 'latin1');
  const data = Buffer.alloc(512);
  data.write('hello', 0, 'latin1');
  const file = path.join(root, 'mini.tar');
  fs.writeFileSync(file, Buffer.concat([header, data, Buffer.alloc(1024)]));
  return file;
}

test('PE 解析节区/入口/overlay', () => {
  const r = peInfo(peFixture());
  assert.equal(r.format, 'PE32');
  assert.equal(r.entry_rva, 0x1000);
  assert.equal(r.sections[0].name, '.text');
  assert.equal(r.overlay.offset, 0x400);
});

test('ELF 解析位数/入口/程序头', () => {
  const r = elfInfo(elfFixture());
  assert.equal(r.format, 'ELF64');
  assert.equal(r.entry, 0x401000);
  assert.equal(r.program_headers[0].vaddr, 0x400000);
});

test('ZIP / TAR / GZIP 列表', () => {
  const z = zipList(zipFixture());
  assert.equal(z.count, 1);
  assert.equal(z.items[0].name, 'a');
  const t = tarList(tarFixture());
  assert.equal(t.items[0].name, 'a.txt');
  assert.equal(t.items[0].size, 5);
  const gz = path.join(root, 'mini.gz');
  fs.writeFileSync(gz, zlib.gzipSync(Buffer.from('hello')));
  const g = archiveList(gz);
  assert.equal(g.format, 'gzip');
  assert.equal(g.uncompressed_size_mod32, 5);
});

test('YARA 编译：无 yarac 返回 available:false', () => {
  const r = yaraCompile('rule x { condition: true }');
  assert.equal(typeof r.available, 'boolean');
  if (!r.available) assert.equal(r.ok, false);
});
