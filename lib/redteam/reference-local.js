// 本地参考库：用户指定目录 -> SQLite FTS5 索引；无 FTS5 时退化为逐文件扫描。
// 只读用户文件，不复制、不联网；路径必须落在登记的 root 内。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

let ftsCache;
function hasFts() {
  if (ftsCache !== undefined) return ftsCache;
  try {
    const probe = new DatabaseSync(':memory:');
    try { probe.exec('CREATE VIRTUAL TABLE __fts5_probe USING fts5(x)'); ftsCache = true; }
    finally { probe.close(); }
  } catch { ftsCache = false; }
  return ftsCache;
}

const MAX_DOC = 2 * 1024 * 1024;
const MAX_TOTAL = 64 * 1024 * 1024;
const TEXT_EXT = /\.(md|markdown|txt)$/i;

function home() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
}

function rootDir() {
  const dir = path.join(home(), 'redteam');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function configPath() {
  return path.join(rootDir(), 'references.json');
}

function dbPath() {
  return path.join(rootDir(), 'reference-index.sqlite');
}

let dbCache = null;

function db() {
  if (dbCache) return dbCache;
  const handle = new DatabaseSync(dbPath());
  handle.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  handle.exec(`CREATE TABLE IF NOT EXISTS purge_ref_doc (
    id TEXT PRIMARY KEY, source TEXT, label TEXT, path TEXT, title TEXT,
    tags TEXT, sha256 TEXT, bytes INTEGER, mtime INTEGER, body TEXT
  )`);
  if (hasFts()) {
    handle.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS purge_ref_fts USING fts5(
      id UNINDEXED, title, body
    )`);
  }
  dbCache = handle;
  return handle;
}

export function readConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    const roots = Array.isArray(raw?.roots) ? raw.roots : [];
    return {
      roots: roots
        .filter((r) => r && typeof r.path === 'string' && r.path.trim())
        .map((r) => ({ path: path.resolve(r.path), label: String(r.label || path.basename(r.path)) })),
    };
  } catch {
    return { roots: [] };
  }
}

function writeConfig(config) {
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2) + '\n');
}

export function listRoots() {
  const { roots } = readConfig();
  const dbh = db();
  return roots.map((r) => {
    const exists = fs.existsSync(r.path);
    const row = exists
      ? dbh.prepare('SELECT COUNT(*) AS n, MAX(mtime) AS mtime FROM purge_ref_doc WHERE label = ?').get(r.label)
      : { n: 0, mtime: null };
    return { label: r.label, path: r.path, exists, docs: Number(row?.n) || 0, indexed_at: row?.mtime || null };
  });
}

export function addRoot(dir, label = '') {
  const resolved = path.resolve(String(dir || ''));
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) throw new Error('not a directory: ' + dir);
  const clean = String(label || path.basename(resolved)).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 32) || 'local';
  const config = readConfig();
  if (config.roots.some((r) => r.label === clean)) throw new Error('label already exists: ' + clean);
  config.roots.push({ path: resolved, label: clean });
  writeConfig(config);
  return reindex(clean);
}

export function removeRoot(label) {
  const config = readConfig();
  const next = config.roots.filter((r) => r.label !== label);
  if (next.length === config.roots.length) throw new Error('label not found: ' + label);
  writeConfig({ roots: next });
  const dbh = db();
  if (hasFts()) {
    try { dbh.prepare('DELETE FROM purge_ref_fts WHERE id IN (SELECT id FROM purge_ref_doc WHERE label = ?)').run(String(label)); } catch { /* ignore */ }
  }
  dbh.prepare('DELETE FROM purge_ref_doc WHERE label = ?').run(String(label));
  return { label, removed: true };
}

function walk(root, out = []) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(root, entry.name);
    let stat;
    try { stat = fs.lstatSync(full); } catch { continue; }
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) walk(full, out);
    else if (stat.isFile() && TEXT_EXT.test(entry.name)) out.push(full);
  }
  return out;
}

function titleOf(text, fallback) {
  const m = text.match(/^\s*#\s+(.+)$/m);
  return (m ? m[1] : fallback).trim().slice(0, 120);
}

export function reindex(label = '') {
  const config = readConfig();
  const roots = label ? config.roots.filter((r) => r.label === label) : config.roots;
  if (label && roots.length === 0) throw new Error('label not found: ' + label);
  const dbh = db();
  let added = 0;
  let skipped = 0;
  let total = 0;
  for (const root of roots) {
    if (!fs.existsSync(root.path)) continue;
    const realRoot = fs.realpathSync(root.path);
    for (const file of walk(root.path)) {
      let real;
      try { real = fs.realpathSync(file); } catch { continue; }
      if (real !== realRoot && !real.startsWith(realRoot + path.sep)) continue;
      const stat = fs.statSync(real);
      if (stat.size === 0 || stat.size > MAX_DOC) continue;
      const rel = path.relative(realRoot, real).split(path.sep).join('/');
      const id = `local:${root.label}:${crypto.createHash('sha1').update(rel).digest('hex').slice(0, 12)}`;
      const old = dbh.prepare('SELECT mtime, bytes FROM purge_ref_doc WHERE id = ?').get(id);
      if (old && old.mtime === stat.mtimeMs && old.bytes === stat.size) { skipped += 1; continue; }
      const buf = fs.readFileSync(real);
      if (buf.includes(0)) continue;
      const text = buf.toString('utf8');
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      const title = titleOf(text, path.basename(real));
      dbh.prepare(`INSERT INTO purge_ref_doc(id, source, label, path, title, tags, sha256, bytes, mtime, body)
        VALUES(?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET source=excluded.source, label=excluded.label, path=excluded.path,
          title=excluded.title, tags=excluded.tags, sha256=excluded.sha256, bytes=excluded.bytes,
          mtime=excluded.mtime, body=excluded.body`).run(
        id, 'local', root.label, real, title, JSON.stringify([root.label, 'local']),
        sha256, buf.length, stat.mtimeMs, text,
      );
      if (hasFts()) {
        try { dbh.prepare('DELETE FROM purge_ref_fts WHERE id = ?').run(id); } catch { /* ignore */ }
        dbh.prepare('INSERT INTO purge_ref_fts(id, title, body) VALUES(?,?,?)').run(id, title, text);
      }
      added += 1;
      total += buf.length;
      if (total > MAX_TOTAL) throw new Error('local reference corpus too large');
    }
  }
  return { label: label || '*', added, skipped, roots: roots.length };
}

export function pruneLocal() {
  const dbh = db();
  const rows = dbh.prepare('SELECT id, path FROM purge_ref_doc').all();
  let removed = 0;
  for (const row of rows) {
    if (fs.existsSync(row.path)) continue;
    dbh.prepare('DELETE FROM purge_ref_doc WHERE id = ?').run(row.id);
    if (hasFts()) { try { dbh.prepare('DELETE FROM purge_ref_fts WHERE id = ?').run(row.id); } catch { /* ignore */ } }
    removed += 1;
  }
  return { removed };
}

export function localStats() {
  const dbh = db();
  const total = Number(dbh.prepare('SELECT COUNT(*) AS n FROM purge_ref_doc').get()?.n) || 0;
  const byLabel = dbh.prepare('SELECT label, COUNT(*) AS n FROM purge_ref_doc GROUP BY label ORDER BY label').all();
  return { total, fts: hasFts(), roots: listRoots(), by_label: byLabel };
}

function ftsQuery(text) {
  return String(text || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8)
    .map((t) => '"' + t.replace(/"/g, '""') + '"')
    .join(' OR ');
}

export function searchLocal(query, { label = '', limit = 10 } = {}) {
  if (readConfig().roots.length === 0) return [];
  const dbh = db();
  const cap = Math.min(Math.max(Number(limit) || 10, 1), 30);
  let rows = [];
  if (hasFts()) {
    const q = ftsQuery(query);
    if (!q) return [];
    const where = label ? 'AND d.label = ?' : '';
    const args = label ? [q, label, cap] : [q, cap];
    rows = dbh.prepare(`SELECT f.id, f.title, d.path, d.label, d.tags,
        snippet(purge_ref_fts, 2, '[', ']', '…', 24) AS snippet,
        bm25(purge_ref_fts) AS rank
      FROM purge_ref_fts f JOIN purge_ref_doc d ON d.id = f.id
      WHERE purge_ref_fts MATCH ? ${where}
      ORDER BY rank LIMIT ?`).all(...args);
  } else {
    const like = `%${String(query || '').replace(/[%_]/g, '')}%`;
    const where = label ? 'AND label = ?' : '';
    const args = label ? [like, like, label, cap] : [like, like, cap];
    rows = dbh.prepare(`SELECT id, title, path, label, tags, substr(body, 1, 400) AS snippet
      FROM purge_ref_doc WHERE (title LIKE ? OR body LIKE ?) ${where} LIMIT ?`).all(...args);
  }
  return rows.map((r) => ({
    id: r.id, title: r.title, source: `local:${r.label}`,
    tags: safeTags(r.tags), score: r.rank === undefined ? 1 : Math.max(0, 10 + Number(r.rank)),
    snippet: String(r.snippet || '').replace(/\s+/g, ' ').slice(0, 400),
    tools_may_differ: true,
  }));
}

export function localIndexEntries() {
  if (readConfig().roots.length === 0) return [];
  return db().prepare('SELECT id, title, tags, label FROM purge_ref_doc ORDER BY id').all()
    .map((r) => ({ id: r.id, title: r.title, tags: safeTags(r.tags), source: `local:${r.label}` }));
}

export function readLocal(id) {
  const row = db().prepare('SELECT * FROM purge_ref_doc WHERE id = ?').get(String(id || ''));
  if (!row) return null;
  if (!fs.existsSync(row.path)) throw new Error('local reference missing: ' + row.path);
  const text = fs.readFileSync(row.path, 'utf8');
  return { id: row.id, title: row.title, tags: safeTags(row.tags), source: `local:${row.label}`, bytes: row.bytes, text };
}

function safeTags(text) {
  try {
    const v = JSON.parse(text || '[]');
    return Array.isArray(v) ? v.map(String) : [];
  } catch { return []; }
}
