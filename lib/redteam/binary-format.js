// 只读二进制/归档解析：PE、ELF、ZIP、TAR、GZIP。不执行、不解包到磁盘、限大小。
import fs from 'node:fs';

const MAX_BYTES = 16 * 1024 * 1024;
const MAX_ITEMS = 2000;

function readBounded(file) {
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw new Error('not a file');
  if (stat.size > MAX_BYTES) throw new Error(`file too large: ${stat.size}`);
  return fs.readFileSync(file);
}

const u16 = (b, o) => b.readUInt16LE(o);
const u32 = (b, o) => b.readUInt32LE(o);
const u64 = (b, o) => Number(b.readBigUInt64LE(o));
const u16be = (b, o) => b.readUInt16BE(o);
const u32be = (b, o) => b.readUInt32BE(o);

function ascii(buf, start, len) {
  return buf.subarray(start, start + len).toString('latin1').replace(/\0.*$/, '');
}

function rvaToOffset(rva, sections) {
  for (const s of sections) {
    if (rva >= s.virtualAddress && rva < s.virtualAddress + Math.max(s.virtualSize, s.rawSize)) {
      return s.rawPointer + (rva - s.virtualAddress);
    }
  }
  return -1;
}

export function peInfo(file) {
  const b = readBounded(file);
  if (b.length < 0x40 || b[0] !== 0x4d || b[1] !== 0x5a) throw new Error('not a PE (missing MZ)');
  const peOff = u32(b, 0x3c);
  if (peOff + 24 > b.length || b.toString('latin1', peOff, peOff + 4) !== 'PE\0\0') throw new Error('not a PE (missing PE signature)');
  const coff = peOff + 4;
  const machine = u16(b, coff);
  const sectionCount = u16(b, coff + 2);
  const optSize = u16(b, coff + 16);
  const opt = coff + 20;
  if (opt + 2 > b.length) throw new Error('truncated optional header');
  const magic = u16(b, opt);
  const is64 = magic === 0x20b;
  const entryRva = u32(b, opt + 16);
  const imageBase = is64 ? u64(b, opt + 24) : u32(b, opt + 28);
  const dirOff = opt + (is64 ? 112 : 96);
  const importRva = dirOff + 8 <= b.length ? u32(b, dirOff + 8) : 0;
  const importSize = dirOff + 12 <= b.length ? u32(b, dirOff + 12) : 0;
  const secTable = opt + optSize;
  const sections = [];
  for (let i = 0; i < sectionCount; i += 1) {
    const o = secTable + i * 40;
    if (o + 40 > b.length) break;
    sections.push({
      name: ascii(b, o, 8),
      virtualSize: u32(b, o + 8),
      virtualAddress: u32(b, o + 12),
      rawSize: u32(b, o + 16),
      rawPointer: u32(b, o + 20),
      characteristics: u32(b, o + 36),
    });
  }
  const imports = [];
  if (importRva && importSize) {
    let off = rvaToOffset(importRva, sections);
    for (let i = 0; i < 64 && off >= 0 && off + 20 <= b.length; i += 1) {
      const nameRva = u32(b, off + 12);
      const thunkRva = u32(b, off + 16);
      if (!nameRva && !thunkRva) break;
      const nameOff = rvaToOffset(nameRva, sections);
      const dll = nameOff >= 0 ? ascii(b, nameOff, 64) : '';
      const funcs = [];
      let t = rvaToOffset(thunkRva, sections);
      for (let j = 0; j < 50 && t >= 0 && t + (is64 ? 8 : 4) <= b.length; j += 1) {
        const val = is64 ? u64(b, t) : u32(b, t);
        if (!val) break;
        const hintRva = is64 ? Number(val & 0x7fffffffn) : val;
        const hintName = rvaToOffset(hintRva + 2, sections);
        if (hintName >= 0) funcs.push(ascii(b, hintName, 64));
        t += is64 ? 8 : 4;
      }
      imports.push({ dll, functions: funcs });
      off += 20;
    }
  }
  const lastRaw = sections.reduce((m, s) => Math.max(m, s.rawPointer + s.rawSize), 0);
  return {
    file, format: is64 ? 'PE32+' : 'PE32', machine: '0x' + machine.toString(16),
    image_base: imageBase, entry_rva: entryRva,
    sections: sections.map(({ name, virtualAddress, virtualSize, rawPointer, rawSize }) => ({ name, virtualAddress, virtualSize, rawPointer, rawSize })),
    imports,
    overlay: lastRaw < b.length ? { offset: lastRaw, size: b.length - lastRaw } : null,
  };
}

export function elfInfo(file) {
  const b = readBounded(file);
  if (b.length < 0x34 || b[0] !== 0x7f || b[1] !== 0x45 || b[2] !== 0x4c || b[3] !== 0x46) throw new Error('not an ELF');
  const is64 = b[4] === 2;
  const le = b[5] !== 2;
  const r16 = (o) => (le ? u16 : u16be)(b, o);
  const r32 = (o) => (le ? u32 : u32be)(b, o);
  const r64 = (o) => (le ? Number(b.readBigUInt64LE(o)) : Number(b.readBigUInt64BE(o)));
  const type = r16(0x10);
  const machine = r16(0x12);
  const entry = is64 ? r64(0x18) : r32(0x18);
  const phoff = is64 ? r64(0x20) : r32(0x1c);
  const shoff = is64 ? r64(0x28) : r32(0x20);
  const phentsize = is64 ? r16(0x36) : r16(0x2a);
  const phnum = is64 ? r16(0x38) : r16(0x2c);
  const shentsize = is64 ? r16(0x3a) : r16(0x2e);
  const shnum = is64 ? r16(0x3c) : r16(0x30);
  const shstrndx = is64 ? r16(0x3e) : r16(0x32);
  const segments = [];
  for (let i = 0; i < Math.min(phnum, 64); i += 1) {
    const o = phoff + i * phentsize;
    if (o + phentsize > b.length) break;
    segments.push(is64
      ? { type: r32(o), offset: r64(o + 8), vaddr: r64(o + 16), filesz: r64(o + 32), memsz: r64(o + 40) }
      : { type: r32(o), offset: r32(o + 4), vaddr: r32(o + 8), filesz: r32(o + 16), memsz: r32(o + 20) });
  }
  const sections = [];
  for (let i = 0; i < Math.min(shnum, 128); i += 1) {
    const o = shoff + i * shentsize;
    if (o + shentsize > b.length) break;
    sections.push(is64
      ? { nameOff: r32(o), type: r32(o + 4), addr: r64(o + 16), offset: r64(o + 24), size: r64(o + 32) }
      : { nameOff: r32(o), type: r32(o + 4), addr: r32(o + 12), offset: r32(o + 16), size: r32(o + 20) });
  }
  let names = [];
  if (shstrndx < sections.length) {
    const str = sections[shstrndx];
    names = sections.map((s) => ascii(b, str.offset + s.nameOff, 64));
  }
  return {
    file, format: is64 ? 'ELF64' : 'ELF32', endian: le ? 'little' : 'big',
    type, machine, entry,
    program_headers: segments.slice(0, 32),
    sections: sections.slice(0, 64).map((s, i) => ({ name: names[i] || '', type: s.type, addr: s.addr, offset: s.offset, size: s.size })),
  };
}

export function zipList(file) {
  const b = readBounded(file);
  if (b.length < 22) throw new Error('not a zip');
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i -= 1) {
    if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip EOCD not found');
  const count = u16(b, eocd + 10);
  const cdOff = u32(b, eocd + 16);
  const items = [];
  let off = cdOff;
  for (let i = 0; i < Math.min(count, MAX_ITEMS); i += 1) {
    if (off + 46 > b.length || u32(b, off) !== 0x02014b50) break;
    const nameLen = u16(b, off + 28);
    const extraLen = u16(b, off + 30);
    const commentLen = u16(b, off + 32);
    const name = ascii(b, off + 46, nameLen);
    const method = u16(b, off + 10);
    const compSize = u32(b, off + 20);
    const size = u32(b, off + 24);
    items.push({ name, method, compressed: compSize, size });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return { file, format: 'zip', count, items };
}

function octal(buf, start, len) {
  const s = buf.subarray(start, start + len).toString('latin1').replace(/\0.*$/, '').trim();
  return s ? parseInt(s, 8) || 0 : 0;
}

export function tarList(file) {
  const b = readBounded(file);
  if (b.length < 512) throw new Error('not a tar');
  const items = [];
  let off = 0;
  while (off + 512 <= b.length && items.length < MAX_ITEMS) {
    if (b.subarray(off, off + 512).every((x) => x === 0)) break;
    const name = ascii(b, off, 100);
    const prefix = ascii(b, off + 345, 155);
    const size = octal(b, off + 124, 12);
    const type = String.fromCharCode(b[off + 156] || 0x30);
    const full = prefix ? `${prefix}/${name}` : name;
    if (full) items.push({ name: full, size, type });
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return { file, format: 'tar', count: items.length, items };
}

export function gzipInfo(file) {
  const b = readBounded(file);
  if (b.length < 18 || b[0] !== 0x1f || b[1] !== 0x8b) throw new Error('not a gzip');
  const flags = b[3];
  let off = 10;
  let name = '';
  if (flags & 0x08) { const end = b.indexOf(0, off); name = b.subarray(off, end).toString('latin1'); off = end + 1; }
  const isize = u32(b, b.length - 4);
  return { file, format: 'gzip', original_name: name || null, uncompressed_size_mod32: isize };
}

export function archiveList(file) {
  const b = readBounded(file);
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03) return zipList(file);
  if (b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b) return gzipInfo(file);
  try { return tarList(file); } catch { throw new Error('unsupported archive (zip/tar/gzip only)'); }
}
