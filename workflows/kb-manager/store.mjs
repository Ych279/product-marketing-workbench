import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { loadWorkbenchConfig, requireOutputRoot, resolveConfiguredPath } from '../../core/config.mjs';
import { assertPersonalPath } from '../../core/desktop-workspace.mjs';
import { hasIndex, productSchema, indexProduct, rulesFor } from './product-index.mjs';

export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const no = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
export function field(value, length, name) {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length > length || value.includes('\0')) no(name + '格式错误或超过 ' + length + ' 字');
  return value.trim();
}
export function list(value, size, length, name) {
  if (!Array.isArray(value) || value.length > size) no(name + '最多 ' + size + ' 项');
  return [...new Set(value.map(t => field(t, length, name)).filter(Boolean))];
}
export function paths(rootDir, options = {}, write = false) {
  const { config } = loadWorkbenchConfig(rootDir);
  const raw = (options.kbDir ?? config.paths.kbDir ?? '').trim();
  const kbDir = raw ? resolveConfiguredPath(rootDir, raw) : '';
  const outputRoot = write ? requireOutputRoot({ rootDir, outRootOverride: options.outRoot }) : config.paths.outputRoot || '';
  if (write && !kbDir) no('请先选择知识库目录，原始资料会留在原处。');
  if (write) assertPersonalPath(rootDir, kbDir);
  return { config, kbDir, outputRoot };
}

function databasePath(kbDir, write) {
  if (!kbDir) return '';
  const index = path.join(kbDir, 'index');
  const file = path.join(index, 'workbench.db');
  for (const [entry, dir] of [[kbDir, true], [index, true], [file, false],
    ...['-wal', '-shm', '-journal'].map(s => [file + s, false])]) {
    const stat = fs.lstatSync(entry, { throwIfNoEntry: false });
    if (stat && (stat.isSymbolicLink() || (dir ? !stat.isDirectory() : !stat.isFile() || stat.nlink > 1))) {
      no('知识库路径中包含链接或同名文件，请另选目录。');
    }
  }
  if (write) fs.mkdirSync(index, { recursive: true });
  return fs.existsSync(file) || write ? file : '';
}

const schema = `
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS docs (
    id TEXT PRIMARY KEY, sourcePath TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
    digest TEXT UNIQUE NOT NULL, size INTEGER NOT NULL, modified REAL NOT NULL,
    kind TEXT NOT NULL, category TEXT NOT NULL, tags TEXT NOT NULL, isPublic INTEGER NOT NULL,
    warnings TEXT NOT NULL, partsCount INTEGER NOT NULL, width INTEGER, height INTEGER,
    indexedAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS parts (
    id TEXT PRIMARY KEY, docId TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
    position INTEGER NOT NULL, location TEXT NOT NULL, text TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS parts_doc ON parts(docId,position);
  CREATE VIRTUAL TABLE IF NOT EXISTS part_search USING fts5(text, tokenize='trigram', content='parts', content_rowid='rowid');
  CREATE TRIGGER IF NOT EXISTS add_part AFTER INSERT ON parts BEGIN
    INSERT INTO part_search(rowid,text) VALUES(new.rowid,new.text);
  END;
  CREATE TRIGGER IF NOT EXISTS drop_part AFTER DELETE ON parts BEGIN
    INSERT INTO part_search(part_search,rowid,text) VALUES('delete',old.rowid,old.text);
  END;
  PRAGMA user_version=1;
`;

// Connections are per request. Planning and browsing never create a library.
export function withLibrary(rootDir, write, fn, options = {}) {
  const env = paths(rootDir, options, write);
  const file = databasePath(env.kbDir, write);
  if (!file) return fn(null, env);
  let DatabaseSync;
  try { ({ DatabaseSync } = createRequire(import.meta.url)('node:sqlite')); }
  catch { no('知识库需要 Node.js 22.13 或更高版本，请升级后使用。'); }
  const db = new DatabaseSync(file, { readOnly: !write });
  try {
    db.exec('PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON;');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (version > 2 || (version && !db.prepare("SELECT 1 FROM sqlite_master WHERE name='docs'").get())) {
      no('目录中的数据库与当前知识库不兼容。');
    }
    if (write) {
      db.exec('BEGIN IMMEDIATE');
      if (!version) {
        if (db.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get()) no('检测到其他数据库，请另选知识库目录。');
        db.exec(schema);
      }
      if (version < 2) db.exec(productSchema);
    }
    const result = fn(version || write ? db : null, env);
    if (write) db.exec('COMMIT');
    return result;
  } finally { db.close(); }
}

export function setting(db, key, fallback) {
  const item = db?.prepare('SELECT value FROM settings WHERE key=?').get(key);
  return item ? JSON.parse(item.value) : fallback;
}
export function remember(db, key, value) {
  db.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run(key, JSON.stringify(value));
}

export function stale(doc) {
  try {
    const stat = fs.lstatSync(doc.sourcePath);
    return !stat.isFile() || stat.size !== doc.size || stat.mtimeMs !== doc.modified ||
      path.relative(doc.sourcePath, fs.realpathSync(doc.sourcePath)) !== '';
  } catch { return true; }
}
export function verifiedBytes(doc) {
  if (stale(doc) || doc.size > 64 * 1024 * 1024) no('原文件有变化或已移走，请重新扫描 ' + doc.name, 409);
  const bytes = fs.readFileSync(doc.sourcePath);
  if (hash(bytes) !== doc.digest) no('文件内容已变更，请重新扫描 ' + doc.name, 409);
  return bytes;
}

export function previous(db, item) {
  if (!db) return null;
  return db.prepare('SELECT * FROM docs WHERE digest=? OR sourcePath=? ORDER BY digest=? DESC LIMIT 1')
    .get(item.digest, item.sourcePath, item.digest);
}
function metadata(item) {
  return { category: field(item.category, 40, '分类') || '未分类', tags: list(item.tags || [], 12, 32, '标签'),
    isPublic: item.isPublic === true };
}
function summary(doc) {
  const { digest, modified, ...rest } = doc;
  return { ...rest, tags: JSON.parse(doc.tags), warnings: JSON.parse(doc.warnings),
    isPublic: !!doc.isPublic, stale: stale(doc), modifiedAt: new Date(modified).toISOString() };
}

export function commitPlan(db, plan, body) {
  const choices = body.documents;
  if (!Array.isArray(choices) || !choices.length || choices.length > plan.documents.length) no('请勾选要入库的文件。');
  const available = new Map(plan.documents.map(doc => [doc.id, doc]));
  const result = { imported: 0, skipped: 0, updated: 0 };
  const insert = db.prepare('INSERT INTO parts(id,docId,position,location,text) VALUES(?,?,?,?,?)');
  const rules = rulesFor(db);
  for (const choice of choices) {
    const item = available.get(choice?.id);
    if (!item || !available.delete(choice.id)) no('选择的文件不在本次预览中。');
    const { category, tags, isPublic } = metadata(choice);
    verifiedBytes(item);
    const same = previous(db, item);
    if (item.duplicate && (same?.digest !== item.digest || stale(same))) no('重复资料记录已变化，请重新扫描。', 409);
    if (same?.digest === item.digest && !stale(same) && !item.enriched) {
      result.skipped++;
      continue;
    }
    if (same && same.sourcePath !== item.sourcePath && !stale(same)) {
      result.skipped++;
      continue;
    }
    const old = db.prepare('SELECT id FROM docs WHERE sourcePath=?').get(item.sourcePath);
    if (old && same?.id !== old.id) no('资料版本冲突，请先核对同名文件。', 409);
    if (same) db.prepare('DELETE FROM docs WHERE id=?').run(same.id);
    // A different revision must never be editable through an older tab's id.
    const id = randomUUID();
    db.prepare('INSERT INTO docs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
      id, item.sourcePath, item.name, item.digest, item.size, item.modified, item.kind, category,
      JSON.stringify(tags), +isPublic, JSON.stringify(item.warnings), item.parts.length,
      item.width || null, item.height || null, new Date().toISOString()
    );
    const parts = item.parts.map((part, index) => {
      const partId = randomUUID();
      insert.run(partId, id, index, part.location, part.text);
      return { id: partId, location: part.location, text: part.text };
    });
    indexProduct(db, { id, name: item.name, kind: item.kind }, parts, rules);
    result[same ? 'updated' : 'imported']++;
  }
  saveStructure(db, plan, body);
  return result;
}

export function saveStructure(db, plan, body) {
  const categories = body.categories ?? plan.categories;
  if (!Array.isArray(categories) || categories.length > 150) no('分类必须是列表且不超过 150 项。');
  const merged = new Map(setting(db, 'categories', []).map(c => [c.name, c]));
  const names = new Set();
  for (const c of categories) {
    const name = field(typeof c === 'string' ? c : c?.name, 40, '分类');
    if (name && names.has(name)) no('分类名称重复，请合并或改名。');
    if (name) names.add(name);
    if (name) merged.set(name, { name, description: field(c?.description, 500, '分类说明') });
  }
  if (plan.structureOnly) {
    if (!names.size) no('请至少保留一个分类。');
    remember(db, 'questions', plan.questions);
  }
  remember(db, 'categories', [...merged.values()]);
  remember(db, 'goal', field(body.goal ?? plan.goal, 500, '建库目标'));
  return { saved: names.size };
}

export function overview(db) {
  const categories = new Map(setting(db, 'categories', []).map(c => [c.name, c]));
  for (const { category } of db?.prepare('SELECT DISTINCT category FROM docs').all() || []) {
    if (!categories.has(category)) categories.set(category, { name: category, description: '' });
  }
  const counts = db?.prepare('SELECT count(*) total, coalesce(sum(isPublic),0) publicCount FROM docs').get();
  return { total: 0, publicCount: 0, ...counts, categories: [...categories.values()], questions: setting(db, 'questions', []),
    goal: setting(db, 'goal', ''), voice: setting(db, 'voice', ''), keywords: setting(db, 'keywords', []) };
}

export function getDoc(db, id) {
  const doc = db?.prepare('SELECT * FROM docs WHERE id=?').get(field(id, 80, '资料编号'));
  if (!doc) no('资料不存在或已移除。', 404);
  return doc;
}

export function changeDocument(db, action, body) {
  const doc = getDoc(db, body.id);
  if (action === 'remove') db.prepare('DELETE FROM docs WHERE id=?').run(doc.id);
  else {
    const { category, tags, isPublic } = metadata(body);
    if (isPublic) verifiedBytes(doc);
    db.prepare('UPDATE docs SET category=?,tags=?,isPublic=? WHERE id=?').run(category, JSON.stringify(tags), +isPublic, doc.id);
  }
  return { ok: true };
}

function queryArgs(query) {
  const words = field(query.q, 128, '搜索词').split(/\s+/u).filter(Boolean);
  if (words.length > 8) no('请使用不超过 8 个搜索词。');
  const offset = Number(query.offset || 0);
  if (!Number.isSafeInteger(offset) || offset < 0) no('页码无效。');
  return { words, offset };
}

// FTS5 trigram handles Chinese substrings and model numbers. Short terms (e.g. 音箱)
// are matched literally. Quoted FTS terms never interpret user input as query syntax.
function matchPart(word, params) {
  if ([...word].length < 3) {
    params.push(word);
    return 'instr(lower(p.text),lower(?))>0';
  }
  params.push('"' + word.replaceAll('"','""') + '"');
  return 'p.rowid IN (SELECT rowid FROM part_search WHERE part_search MATCH ?)';
}

export function search(db, query) {
  if (!db) return { total: 0, items: [] };
  const { words, offset } = queryArgs(query);
  const filters = ['1'], params = [];
  if (query.document) {
    filters.push('d.id=?');
    params.push(field(query.document,80,'资料编号'));
  }
  for (const key of ['category','kind']) if (query[key]) {
    filters.push('d.' + key + '=?');
    params.push(query[key]);
  }
  if (query.publicOnly === '1') filters.push('d.isPublic=1');
  for (const word of words) {
    params.push(word);
    filters.push("(instr(lower(d.name||' '||d.category||' '||d.tags),lower(?))>0 OR " +
      'd.id IN (SELECT p.docId FROM parts p WHERE ' + matchPart(word, params) + '))');
  }
  const clause = ' FROM docs d WHERE ' + filters.join(' AND ');
  const total = db.prepare('SELECT count(*) n' + clause).get(...params).n;
  const rows = db.prepare('SELECT d.*' + clause + ' ORDER BY indexedAt DESC,name LIMIT 40 OFFSET ?').all(...params, offset);
  const snippet = db.prepare('SELECT location,text FROM parts WHERE docId=? ORDER BY instr(lower(text),lower(?))>0 DESC,position LIMIT 1');
  const items = rows.map(row => {
    const part = snippet.get(row.id, words[0] || '');
    const i = part && words.length ? Math.max(0, part.text.toLowerCase().indexOf(words[0].toLowerCase()) - 45) : 0;
    return { ...summary(row), preview: part ? part.location + ' · ' + part.text.slice(i, i + 180) : '' };
  });
  return { total, items };
}

function rejectedPart(db) {
  return db.prepare(`
    SELECT e.field FROM org_entries e LEFT JOIN org_choices c ON c.model=e.model AND c.field=e.field
    WHERE e.partId=? AND e.field!='' AND (e.warning!='' OR (e.model!='' AND (c.optionId IS NULL OR c.optionId!=e.id))) LIMIT 1`);
}

export function detail(db, query) {
  const doc = getDoc(db, query.id);
  const { words, offset: requested } = queryArgs(query);
  let offset = requested;
  if (query.focus) {
    const part = db.prepare('SELECT position FROM parts WHERE docId=? AND id=?')
      .get(doc.id,field(query.focus,80,'原文位置'));
    if (words.length || !part) no('原文位置已变化，请重新打开产品档案。',409);
    offset = Math.floor(part.position / 40) * 40;
  }
  const params = [doc.id];
  const clause = ' FROM parts p WHERE p.docId=?' + words.map(word => ' AND ' + matchPart(word, params)).join('');
  const total = db.prepare('SELECT count(*) n' + clause).get(...params).n;
  const parts = db.prepare('SELECT id,location,text' + clause + ' ORDER BY position LIMIT 40 OFFSET ?').all(...params, offset);
  if (hasIndex(db)) {
    const ignored = db.prepare('SELECT ignored FROM org_sources WHERE docId=?').get(doc.id)?.ignored;
    const rejected = rejectedPart(db);
    for (const part of parts) {
      if (ignored) part.blocked = '已暂停采信';
      else if (rejected.get(part.id)) part.blocked = '含未采信的参数，请到 AI 整理中心核对';
    }
  }
  return { document: summary(doc), parts, total, offset };
}

export function sourcesFor(db, ids, verify = true) {
  if (!db || !Array.isArray(ids) || !ids.length || ids.length > 12 || new Set(ids).size !== ids.length) {
    no('请从资料库勾选 1 至 12 条不同的写作依据。');
  }
  const seen = new Set();
  const get = db.prepare('SELECT docId,id,location,text FROM parts WHERE id=?');
  const indexed = hasIndex(db);
  const chosen = indexed && db.prepare(`
    SELECT e.docId,e.partId,e.model,e.field,e.value,p.location FROM org_choices c
    JOIN org_entries e ON c.optionId=e.id JOIN parts p ON p.id=e.partId
    WHERE e.id=? AND c.decision=? AND e.warning='' AND e.model!=''`);
  const ignored = indexed && db.prepare('SELECT ignored FROM org_sources WHERE docId=?');
  const rejected = indexed && rejectedPart(db);
  return ids.map(id => {
    const ref = field(id, 96, '引文编号');
    const approved = ref.startsWith('fact:');
    if (approved && !/^fact:[a-f0-9-]{36}:[a-f0-9-]{36}$/.test(ref)) no('引文编号格式有误。');
    const part = approved ? chosen && chosen.get(...ref.split(':').slice(1)) : get.get(ref);
    if (!part) no('引文已移除或更新，请重新选择。', 409);
    const doc = getDoc(db, part.docId);
    if (!doc.isPublic) no('所选资料仅供内部使用，不能用于对外写作。', 403);
    if (indexed && ignored.get(doc.id)?.ignored) no('这份资料已暂停采信，请先核对纠错记忆。', 403);
    if (indexed && !approved && rejected.get(ref)) no('原文包含未采信或口径不完整的参数。请在 AI 整理中心核对，单独带入已确认的参数。', 409);
    if (!seen.has(doc.id)) {
      if (verify) verifiedBytes(doc);
      else if (stale(doc)) no('原文件有变化，请重新扫描。', 409);
      seen.add(doc.id);
    }
    const text = approved ? part.model + ' · ' + part.field + '：' + part.value : part.text;
    return { id, docId: doc.id, location: part.location, text, name: doc.name, category: doc.category,
      tags: JSON.parse(doc.tags) };
  });
}
