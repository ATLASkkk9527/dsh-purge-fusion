// vm-kit 版本串同步（buffer 级替换，编码无关：ASCII 数字不会出现在 GBK/UTF-8 尾字节）。
// 用法: node sync-vmkit-versions.mjs <old> <next>
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [oldVer, nextVer] = process.argv.slice(2);
if (!oldVer || !nextVer) { console.error("用法: node sync-vmkit-versions.mjs <old> <next>"); process.exit(2); }
const kit = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "vm-kit");

const targets = ["INSTALL.cmd", "APPLY.cmd", "说明.txt"];
for (const name of targets) {
  const file = path.join(kit, name);
  if (!fs.existsSync(file)) { console.error(`缺 ${name}`); process.exit(1); }
  const buf = fs.readFileSync(file);
  const text = buf.toString("binary");
  const count = text.split(oldVer).length - 1;
  fs.writeFileSync(file, Buffer.from(text.split(oldVer).join(nextVer), "binary"));
  console.log(`${name}: ${count} 处 ${oldVer} -> ${nextVer}`);
}
