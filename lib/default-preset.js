// 默认 preset：改 profile cordis.patch.yml 里 agent-preset-registry 的 config.default。
// 只动 profile 配置，不碰宿主；默认 dry-run，显式 write 才落盘。
import fs from "node:fs";
import path from "node:path";

const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function readDefaultPreset(profileDir) {
  const file = path.join(profileDir, "cordis.patch.yml");
  const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const block = text.match(/- id:\s*agent-preset-registry[\s\S]*?(?=\n- |\n#|$)/);
  const def = block ? block[0].match(/default:\s*['"]?([a-z0-9_-]+)/i) : null;
  return { file, exists: fs.existsSync(file), default: def ? def[1] : null, has_block: Boolean(block) };
}

export function setDefaultPreset(profileDir, presetId, { write = false } = {}) {
  const id = String(presetId || '').trim();
  if (!ID.test(id)) throw new Error('invalid preset id');
  const before = readDefaultPreset(profileDir);
  if (!before.exists) throw new Error('cordis.patch.yml not found');
  let text = fs.readFileSync(before.file, 'utf8');
  const blockRe = /(- id:\s*agent-preset-registry[\s\S]*?)(?=\n- |\n#|$)/;
  if (blockRe.test(text)) {
    text = text.replace(blockRe, (block) => {
      if (/default:\s*['"]?[a-z0-9_-]+/i.test(block)) return block.replace(/default:\s*['"]?[a-z0-9_-]+/i, `default: ${id}`);
      if (/^\s*config:\s*$/m.test(block)) return block.replace(/^(\s*config:\s*)$/m, `$1\n    default: ${id}`);
      return block + `\n  config:\n    default: ${id}`;
    });
  } else {
    text = text.replace(/\s*$/, `\n\n- id: agent-preset-registry\n  config:\n    default: ${id}\n`);
  }
  const original = fs.readFileSync(before.file, 'utf8');
  const changed = text !== original;
  if (write && changed) fs.writeFileSync(before.file, text);
  return { ok: true, profile: profileDir, default: id, previous: before.default, dryRun: !write, changed };
}
