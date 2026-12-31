import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import { outputId, requireOutputRoot } from '../config.mjs';

// Persist only opaque source IDs, the settings digest and item states.
// A record never provides a path, a QA approval or a request to replay.
const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const features = ['pdp-generator', 'ecommerce-detail'];
const keys = ['template', 'imageFit', 'flyerPhotoProcessing', 'flyerExtras', 'flyerOutputs', 'ecommerceOutputs',
  'logo', 'logoPosition', 'logoSize', 'preset', 'theme', 'width', 'scale', 'format', 'quality', 'maxSliceHeight'];
const settings = request => digest(keys.map(key => request[key]));
const stale = () => Object.assign(new Error('批次进度已变化，请重新打开批量出图并核对。'), { status: 409 });
const inFlight = new Set();

function productKey(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || dir.includes('\0')) throw stale();
  const resolved = path.resolve(dir);
  return digest(process.platform === 'win32' ? resolved.toLowerCase() : resolved);
}
function target(rootDir, cfg) {
  if (!features.includes(cfg?.workflowId) || typeof cfg.outRoot !== 'string' || !cfg.outRoot.trim()) throw stale();
  return outputId(rootDir, requireOutputRoot({ rootDir, outRootOverride: cfg.outRoot }));
}
function active(row) {
  if (!row.pid) return false;
  if (row.pid === process.pid) return inFlight.has(row.id);
  if (!Number.isSafeInteger(row.pid) || row.pid < 1) return false;
  // Signal 0 checks liveness only. Never take over from a running Studio.
  try { process.kill(row.pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; }
}

function ledger(rootDir, write, action) {
  const dir = path.join(rootDir, 'data'), file = path.join(dir, 'batch-progress.db');
  if (!fs.existsSync(dir) && write) fs.mkdirSync(dir);
  if (!fs.existsSync(dir)) return;
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('批次进度目录无效。');
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const stat = fs.lstatSync(file + suffix, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('批次进度不能使用链接。');
  }
  if (!write && !fs.existsSync(file)) return;
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: !write });
  try {
    db.exec('PRAGMA busy_timeout=2500; PRAGMA trusted_schema=OFF');
    if (write) db.exec('BEGIN IMMEDIATE;' +
      'CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, scope TEXT, workflowId TEXT, settings TEXT, version INTEGER, updated INTEGER, pid INTEGER, ticket TEXT);' +
      'CREATE TABLE IF NOT EXISTS items (job TEXT, product TEXT, state TEXT, PRIMARY KEY(job,product));');
    const result = action(db);
    if (write) db.exec('COMMIT');
    return result;
  } finally { db.close(); } // Any unfinished transaction is rolled back.
}

function records(db, scope, cfg) {
  const rows = db.prepare("SELECT j.id, j.workflowId, j.version, j.updated, j.settings, j.pid, count(*) AS total, " +
    "sum(i.state='done') AS done, sum(i.state='failed') AS failed, sum(i.state='pending') AS pending, " +
    "sum(i.state='running') AS unknown FROM jobs j JOIN items i ON i.job=j.id WHERE j.scope=? GROUP BY j.id ORDER BY j.updated DESC").all(scope);
  return rows.filter(row => !cfg || row.workflowId === cfg.workflowId).map(row => {
    const { pid, settings: fingerprint, ...item } = row;
    return { ...item, active: active(row), ...(cfg && { changed: fingerprint !== settings(cfg) }) };
  });
}

function forget(db, id) {
  db.prepare('DELETE FROM items WHERE job=?').run(id);
  db.prepare('DELETE FROM jobs WHERE id=?').run(id);
}

export function createBatchApi(rootDir) {
  function handle(method, action, body) {
    if (method === 'GET' && action === 'summary') {
      const scope = outputId(rootDir, requireOutputRoot({ rootDir }));
      if (!scope || body.outputId !== scope) throw stale();
      return { tasks: ledger(rootDir, false, db => records(db, scope)) || [] };
    }
    if (method !== 'POST' || !['list', 'create', 'resume', 'clear'].includes(action)) throw stale();
    const { config, id, version, dirs } = body;
    const scope = target(rootDir, config), workflow = config.workflowId;
    if (action === 'list') return { tasks: ledger(rootDir, false, db => records(db, scope, config)) || [] };
    return ledger(rootDir, true, db => {
      const ticket = randomUUID();
      if (action !== 'create') {
        if (typeof id !== 'string' || !Number.isInteger(version)) throw stale();
        const job = db.prepare('SELECT * FROM jobs WHERE scope=? AND workflowId=? AND id=? AND version=?').get(scope, workflow, id, version);
        if (!job || active(job)) throw stale();
        if (action === 'clear') {
          if (body.confirmed !== true) throw stale();
          forget(db, id);
          return { cleared: true };
        }
      }
      if (!Array.isArray(dirs) || !dirs.length || dirs.length > 50000) throw new Error('请先选择要质检的型号。');
      const refs = new Map(dirs.map((dir, i) => [productKey(dir), i]));
      if (action === 'create') {
        if (refs.size !== dirs.length) throw new Error('批次内有重复的产品目录，请重新选择。');
        const job = randomUUID();
        const count = db.prepare('SELECT count(*) AS n FROM jobs WHERE scope=? AND workflowId=?').get(scope, workflow);
        if (count.n >= 30) throw new Error('已有 30 个未完成批次，请先续做或清除旧记录。');
        db.prepare('INSERT INTO jobs VALUES (?,?,?,?,1,?,NULL,?)').run(job, scope, workflow, settings(config), Date.now(), ticket);
        const insert = db.prepare("INSERT INTO items VALUES (?,?,'pending')");
        for (const ref of refs.keys()) insert.run(job, ref);
        return { checkpoint: { id: job, ticket } };
      }
      const matches = [];
      let missing = 0;
      for (const { product, state } of db.prepare("SELECT product,state FROM items WHERE job=? AND state<>'done' ORDER BY rowid").iterate(id)) {
        if (refs.has(product)) matches.push({ index: refs.get(product), unknown: state === 'running' });
        else missing++;
      }
      if (!matches.length) throw new Error('未找到待继续的产品。请先从文件夹加入原型号，再恢复此批次。');
      // Rotate the ticket on each explicit resume. Other tabs cannot send a
      // stale selection after this even if they passed a previous QA check.
      db.prepare('UPDATE jobs SET ticket=?, version=version+1, updated=?, pid=NULL WHERE id=?').run(ticket, Date.now(), id);
      return { checkpoint: { id, ticket }, matches, missing };
    });
  }

  // The server owns this transition. A disconnect after the render has
  // succeeded cannot turn a completed item into a new browser request.
  function start(body) {
    if (body.batch !== true || body.sku || !body.review || body.force) throw stale();
    const scope = target(rootDir, body), ref = productKey(body.dir);
    const { id, ticket } = body.checkpoint || {};
    if (typeof id !== 'string' || typeof ticket !== 'string') throw stale();
    ledger(rootDir, true, db => {
      const job = db.prepare('SELECT * FROM jobs WHERE scope=? AND workflowId=? AND id=? AND ticket=?').get(scope, body.workflowId, id, ticket);
      if (!job || active(job)) throw stale();
      const item = db.prepare('SELECT state FROM items WHERE job=? AND product=?').get(id, ref);
      if (!item || item.state === 'done') throw stale();
      if ((item.state === 'running' || job.settings !== settings(body)) && body.confirmRetry !== true) {
        throw new Error('设置已变，或上次生成结果未知，请核对后再继续。');
      }
      db.prepare("UPDATE items SET state='running' WHERE job=? AND product=?").run(id, ref);
      db.prepare('UPDATE jobs SET pid=?, version=version+1, updated=? WHERE id=?').run(process.pid, Date.now(), id);
    });
    inFlight.add(id);
    let finished = false;
    function end(state) {
      if (finished) return;
      finished = true;
      try {
        if (target(rootDir, body) !== scope) throw stale();
        ledger(rootDir, true, db => {
          const changed = db.prepare('UPDATE jobs SET pid=NULL, version=version+1, updated=? WHERE id=? AND ticket=?').run(Date.now(), id, ticket);
          if (!changed.changes) throw stale();
          db.prepare('UPDATE items SET state=? WHERE job=? AND product=?').run(state, id, ref);
          if (!db.prepare("SELECT 1 FROM items WHERE job=? AND state<>'done' LIMIT 1").get(id)) forget(db, id);
        });
      } finally { inFlight.delete(id); }
    }
    return {
      complete(delivery) {
        if (!delivery?.outDir || !(delivery.sliceReport?.length || delivery.documents?.length)) return end('failed');
        end('done');
      },
      fail: () => end('failed'),
    };
  }
  return { start, handle };
}
