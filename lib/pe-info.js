// 纯 JS 读 PE 头：机器类型、节表、可选头校验和位置。
// 不依赖外部工具，用于直执模式的"静默侦察"。
import fs from "node:fs";

const MACHINES = { 0x14c: "x86", 0x8664: "x64", 0x1c0: "arm", 0xaa64: "arm64" };

export function readPeInfo(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 0x40 || buf[0] !== 0x4d || buf[1] !== 0x5a) throw new Error("不是 PE（缺 MZ）");
  const peOff = buf.readUInt32LE(0x3c);
  if (buf.toString("latin1", peOff, peOff + 4) !== "PE\0\0") throw new Error("不是 PE（缺 PE 签名）");
  const coff = peOff + 4;
  const machine = buf.readUInt16LE(coff);
  const sectionCount = buf.readUInt16LE(coff + 2);
  const optSize = buf.readUInt16LE(coff + 16);
  const characteristics = buf.readUInt16LE(coff + 18);
  const opt = coff + 20;
  const magic = buf.readUInt16LE(opt);
  const is64 = magic === 0x20b;
  const checksumOffset = opt + 64;
  const imageBase = is64 ? Number(buf.readBigUInt64LE(opt + 24)) : buf.readUInt32LE(opt + 28);
  const entryRva = buf.readUInt32LE(opt + 16);
  const sectionTable = opt + optSize;
  const sections = [];
  for (let i = 0; i < sectionCount; i += 1) {
    const at = sectionTable + i * 40;
    if (at + 40 > buf.length) break;
    sections.push({
      name: buf.toString("latin1", at, at + 8).replace(/\0+$/, ""),
      virtualSize: buf.readUInt32LE(at + 8),
      virtualAddress: buf.readUInt32LE(at + 12),
      rawSize: buf.readUInt32LE(at + 16),
      rawPointer: buf.readUInt32LE(at + 20),
      characteristics: buf.readUInt32LE(at + 36),
    });
  }
  return {
    file,
    size: buf.length,
    machine: MACHINES[machine] || `0x${machine.toString(16)}`,
    is64,
    imageBase,
    entryRva,
    entryVa: imageBase + entryRva,
    checksumOffset,
    checksum: buf.readUInt32LE(checksumOffset),
    dll: Boolean(characteristics & 0x2000),
    sections,
  };
}
