// 参考库：内置 8 篇原创文档 + 本地导入库（references add）。
// 不内置任何第三方文档快照；不依赖网络、不依赖 SQLite。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localIndexEntries, searchLocal, readLocal } from './reference-local.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../references');
const BUILTIN_INDEX = path.join(ROOT, 'index.json');
const MAX_BYTES = 2 * 1024 * 1024;
const SNIPPET = 400;

let builtinCache = null;

function loadBuiltin() {
  if (builtinCache) return builtinCache;
  const raw = JSON.parse(fs.readFileSync(BUILTIN_INDEX, 'utf8'));
  const entries = (Array.isArray(raw?.entries) ? raw.entries : []).map((e) => ({
    id: String(e.id), title: String(e.title || e.id),
    tags: Array.isArray(e.tags) ? e.tags.map(String) : [],
    file: String(e.file), source: 'builtin',
  }));
  builtinCache = entries;
  return entries;
}

function allEntries() {
  return [...loadBuiltin(), ...localIndexEntries()];
}

export function referenceIndex(filter = {}) {
  const tag = String(filter.tag || '').trim().toLowerCase();
  const q = String(filter.query || '').trim().toLowerCase();
  const source = String(filter.source || '').trim().toLowerCase();
  let items = allEntries();
  if (source) {
    items = source.startsWith('local')
      ? items.filter((e) => e.source === source || (source === 'local' && e.source.startsWith('local:')))
      : items.filter((e) => e.source === source);
  }
  if (tag) items = items.filter((e) => e.tags.some((t) => t.toLowerCase() === tag));
  if (q) items = items.filter((e) => (e.id + ' ' + e.title + ' ' + e.tags.join(' ')).toLowerCase().includes(q));
  return {
    total: items.length,
    counts: { builtin: loadBuiltin().length, local: allEntries().length - loadBuiltin().length },
    items: items.map(({ id, title, tags, source: src }) => ({ id, title, tags, source: src })),
  };
}

function readBuiltin(entry) {
  const file = path.resolve(ROOT, entry.file);
  if (file !== path.join(ROOT, entry.file) || !file.startsWith(ROOT + path.sep)) {
    throw new Error('reference path escapes root');
  }
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw new Error('reference is not a file');
  if (stat.size > MAX_BYTES) throw new Error(`reference too large: ${stat.size} bytes`);
  return { bytes: stat.size, text: fs.readFileSync(file, 'utf8') };
}

export function readReference(id) {
  const key = String(id || '').trim();
  if (key.startsWith('local:')) {
    const doc = readLocal(key);
    if (!doc) throw new Error(`reference not found: ${key}`);
    return doc;
  }
  if (!/^[a-z0-9][a-z0-9-]{0,119}$/.test(key)) throw new Error('invalid reference id');
  const builtin = loadBuiltin().find((e) => e.id === key);
  if (!builtin) throw new Error(`reference not found: ${key}`);
  const { bytes, text } = readBuiltin(builtin);
  return { id: builtin.id, title: builtin.title, tags: builtin.tags, source: 'builtin', bytes, text };
}

function snippetOf(text, terms) {
  const lower = text.toLowerCase();
  let at = -1;
  for (const term of terms) {
    const i = lower.indexOf(term);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) at = 0;
  const start = Math.max(0, at - 120);
  return text.slice(start, start + SNIPPET).replace(/\s+/g, ' ').trim();
}

export function searchReferences(query, filter = {}) {
  const q = String(query || '').trim();
  if (!q) return { total: 0, items: [] };
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  const source = String(filter.source || '').trim().toLowerCase();
  const limit = Math.min(Math.max(Number(filter.limit) || 10, 1), 30);
  const candidates = allEntries().filter((e) => {
    if (!source) return true;
    if (source.startsWith('local')) return e.source === source || (source === 'local' && e.source.startsWith('local:'));
    return e.source === source;
  });
  const scored = [];
  for (const entry of candidates) {
    const title = entry.title.toLowerCase();
    const tags = entry.tags.join(' ').toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (title.includes(term)) score += 5;
      if (tags.includes(term)) score += 3;
    }
    let text = '';
    try { text = readBuiltin(entry).text; } catch { text = ''; }
    const lower = text.toLowerCase();
    for (const term of terms) if (lower.includes(term)) score += 1;
    if (score > 0) scored.push({ entry, score, snippet: snippetOf(text, terms) });
  }
  scored.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));
  const bundleItems = scored.map(({ entry, score, snippet }) => ({
    id: entry.id, title: entry.title, tags: entry.tags, source: entry.source, score, snippet,
  }));
  const localLabel = source.startsWith('local:') ? source.slice(6) : '';
  const localItems = searchLocal(q, { label: localLabel, limit });
  const merged = [...localItems, ...bundleItems];
  const seen = new Set();
  const unique = merged.filter((item) => {
    const key = item.title.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  unique.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return {
    query: q,
    total: unique.length,
    items: unique.slice(0, limit),
  };
}

/** 本包不再内置第三方参考快照：验证函数固定返回 bundled:false。 */
export function verifyReferenceBundle() {
  return { ok: true, bundled: false, reason: '外部参考快照不随包分发；请用 references add 导入' };
}

export function referenceRoot() {
  return ROOT;
}
