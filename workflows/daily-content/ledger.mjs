import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { requireOutputRoot } from '../../core/config.mjs';
import { outputParts } from '../../core/output.mjs';
import { hash, no } from '../kb-manager/store.mjs';

// Queue storage belongs to this installation. The chosen output directory
// identifies a workspace; opening other users' output folders never imports jobs.
export function withLedger(rootDir, write, fn, expectedRoot, finishingRequest = false) {
  const root = requireOutputRoot({ rootDir, outRootOverride: finishingRequest ? expectedRoot : undefined });
  if (expectedRoot && root !== expectedRoot) no('输出目录已切换，请重新预览。', 409);
  const folder = path.join(rootDir, 'data');
  const dir = fs.lstatSync(folder, { throwIfNoEntry: false });
  if (dir && !dir.isDirectory()) no('本机数据目录不能为文件或链接。');
  if (!dir && write) fs.mkdirSync(folder, { mode: 0o700 });
  const file = path.join(folder, 'daily-publish.db');
  for (const suffix of ['', '-journal', '-shm', '-wal']) {
    const stat = fs.lstatSync(file + suffix, { throwIfNoEntry: false });
    if (stat && !stat.isFile()) no('发布记录路径包含链接或目录。');
  }
  if (!write && !fs.existsSync(file)) return fn(null, root);
  let DatabaseSync;
  try { ({ DatabaseSync } = createRequire(import.meta.url)('node:sqlite')); }
  catch { no('发布队列需要 Node.js 22.13 或更高版本。'); }
  const db = new DatabaseSync(file, { readOnly: !write });
  try {
    db.exec('PRAGMA busy_timeout=4000; PRAGMA trusted_schema=OFF;');
    if (write) db.exec('BEGIN IMMEDIATE; ' +
      'CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, workspace TEXT NOT NULL, ' +
      'fingerprint TEXT NOT NULL, job TEXT NOT NULL, article TEXT NOT NULL, card BLOB);' +
      'CREATE INDEX IF NOT EXISTS jobs_workspace ON jobs(workspace);' +
      'CREATE INDEX IF NOT EXISTS jobs_fingerprint ON jobs(fingerprint);' +
      'CREATE TABLE IF NOT EXISTS drafts(space TEXT NOT NULL, platform TEXT NOT NULL, revision TEXT NOT NULL,' +
      'updatedAt TEXT NOT NULL, sourceHash TEXT NOT NULL, content TEXT NOT NULL, PRIMARY KEY(space,platform));');
    const result = fn(db, root);
    if (write) db.exec('COMMIT');
    return result;
  } finally { db.close(); }
}

// Avoid upgrading existing databases on read. The first explicit write creates the table.
const hasDrafts = db => db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='drafts'").get();
export function listDrafts(db, space) {
  if (!hasDrafts(db)) return [];
  return db.prepare('SELECT platform,revision,updatedAt FROM drafts WHERE space=? ORDER BY updatedAt DESC').all(space);
}

// Compare and write under the same transaction. A stale tab must never silently
// overwrite a newer draft or revive a draft deleted by another tab.
export function editDraft(db, space, platform, revision, action, content, now) {
  const previous = hasDrafts(db) && db.prepare('SELECT * FROM drafts WHERE space=? AND platform=?').get(space, platform);
  if ((previous?.revision || '') !== revision || (!previous && action !== 'save-draft')) {
    no('本机草稿已变化，当前输入仍保留。请刷新草稿信息并核对后再操作。', 409);
  }
  if (action === 'load-draft') return { ...JSON.parse(previous.content), sourceHash: previous.sourceHash };
  // Release a removed draft's private photo only if no other draft or approved
  // job refers to it. A cancelled job can still be reopened for revision.
  const prune=()=>{
    if(!previous) return;
    const ids=JSON.parse(previous.content).article?.local?.photos;
    if (!ids?.length) return;
    const remove=db.prepare('DELETE FROM daily_photos WHERE space=? AND id=? ' +
      'AND NOT EXISTS(SELECT 1 FROM drafts WHERE space=? AND instr(content,?)) '+
      'AND NOT EXISTS(SELECT 1 FROM jobs WHERE instr(article,?) AND instr(article,?))');
    for(const {id} of ids) remove.run(space,id,space,id,space,id);
  };
  if (action === 'delete-draft') {
    db.prepare('DELETE FROM drafts WHERE space=? AND platform=?').run(space, platform);
    prune();
    return {};
  }
  const { sourceHash, ...data } = content;
  const meta = { platform, revision: randomUUID(), updatedAt: new Date(now).toISOString() };
  db.prepare('INSERT OR REPLACE INTO drafts(space,platform,revision,updatedAt,sourceHash,content) VALUES(?,?,?,?,?,?)')
    .run(space, platform, meta.revision, meta.updatedAt, sourceHash, JSON.stringify(data));
  prune();
  return { draft: meta };
}

const compact = s => s.normalize('NFKC').toLowerCase().replace(/[\p{White_Space}\p{Default_Ignorable_Code_Point}]/gu, '');
export function signature(article) {
  // Changing the title, scheduling time, channel or keyword settings cannot
  // dispatch the same body twice while its previous status is still uncertain.
  return hash(JSON.stringify([article.platform, article.demo, compact(article.body)]));
}

export function publicJob(job, now) {
  const { accountId, sourceHash, seal, ...view } = job;
  if (view.state === 'scheduled' && Date.parse(view.scheduledAt) <= now) {
    view.state = 'ready';
    view.message = '已到计划时间，请打开定稿并确认。';
  }
  if (view.state === 'sending' && now - Date.parse(view.updatedAt) > 90_000) {
    view.state = 'unknown';
    view.message = '未收到结果，可能已送达。请先去平台核对，切勿重复提交。';
  }
  return view;
}

export function listJobs(db, root, now) {
  if (!db) return [];
  return db.prepare('SELECT job FROM jobs WHERE workspace=? ORDER BY rowid DESC').all(root)
    .map(row => publicJob(JSON.parse(row.job), now));
}

export function getJob(db, root, id, now) {
  if (typeof id !== 'string' || !db) no('找不到当前目录下的发布任务。', 404);
  const row = db.prepare('SELECT job,article,card FROM jobs WHERE workspace=? AND id=?').get(root, id);
  if (!row) no('找不到当前目录下的发布任务。', 404);
  const job = JSON.parse(row.job);
  const view = publicJob(job, now);
  return { job: { ...job, ...view }, article: JSON.parse(row.article), card: row.card && Buffer.from(row.card) };
}

export function conflicts(db, article) {
  if (!db || article.demo) return false;
  return db.prepare('SELECT job FROM jobs WHERE fingerprint=?').all(signature(article))
    .some(row => !['cancelled', 'rejected', 'failed', 'invalid'].includes(JSON.parse(row.job).state));
}

export function insert(db, root, job, article, card) {
  if (conflicts(db, article)) no('该平台已有相同正文的任务或发布记录，请先核实原任务。', 409);
  db.prepare('INSERT INTO jobs VALUES(?,?,?,?,?,?)')
    .run(job.id, root, signature(article), JSON.stringify(job), JSON.stringify(article), card || null);
}

export function save(db, job, change, now) {
  Object.assign(job, change, { updatedAt: new Date(now).toISOString() });
  db.prepare('UPDATE jobs SET job=? WHERE id=?').run(JSON.stringify(job), job.id);
  return publicJob(job, now);
}

// The database is authoritative. Append a spreadsheet-friendly record only
// after an official receipt or a separately confirmed manual result.
export function writeReceipt(rootDir, root, relative, job) {
  if (requireOutputRoot({ rootDir }) !== root) throw new Error('输出目录已切换。');
  const parts = outputParts(relative);
  if (parts.pop() !== 'published-log.csv') throw new Error('请使用 published-log.csv 作为台账文件名。');
  let dir = root;
  fs.mkdirSync(root, { recursive: true });
  for (const part of parts) {
    dir = path.join(dir, part);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir);
    if (!fs.lstatSync(dir).isDirectory()) throw new Error('台账目录无效。');
  }
  const file = path.join(dir, 'published-log.csv');
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('台账文件无效。');
  const quoted = value => {
    const text = String(value || '').replace(/[\r\n\t]/g, ' ').replaceAll('"', '""');
    return '"' + (/^\s*[=+\-@]/.test(text.normalize('NFKC')) ? "'" : '') + text + '"';
  };
  const row = [job.id, job.updatedAt, job.platform, job.title, job.direction, job.channel, job.receipt, job.url];
  const head = stat?.size ? '' : '\uFEFF任务编号,记录时间,平台,标题,方向,提交方式,结果依据,作品链接\r\n';
  fs.appendFileSync(file, head + row.map(quoted).join(',') + '\r\n', { mode: 0o600 });
}
