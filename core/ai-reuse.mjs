// Studio-only suggestions. No prompts, photos, credentials, confirmation tokens
// or business actions are stored. Each consumer checks access, reconstructs the
// request and runs its current validation again before using a suggestion.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import { requireOutputRoot, loadWorkbenchConfig, outputId } from './config.mjs';
import { privateText } from './studio/assistant.mjs';

const require = createRequire(import.meta.url);
const version = require('../package.json').version;
const ttlDays = 14, maxEntries = 128, maxBytes = 16 * 1024 ** 2;
const maxResult = 256 * 1024, lifetime = ttlDays * 86400000;
const hash = value => createHash('sha256').update(value).digest('hex');
const stale = () => Object.assign(new Error('本机结果已清除、过期或资料已变化，请重新预览。没有向 AI 发送内容。'), {status:409});
const cutoff = () => Date.now() - lifetime;

function scopeFor(rootDir) {
  try { return outputId(rootDir, requireOutputRoot({rootDir})); }
  catch (e) { if (e.code==='OUTPUT_PATH_REQUIRED') return ''; throw e; }
}

function store(rootDir, scope, write, fn) {
  if (!scope || scopeFor(rootDir) !== scope) throw stale();
  const dir = path.join(rootDir, 'data'), file = path.join(dir, 'ai-reuse.db');
  const unavailable = () => Object.assign(new Error('无法读写本机 AI 结果，请检查工作空间的 data 目录。'), {status:409});
  try {
    if (write && !fs.existsSync(dir)) fs.mkdirSync(dir);
    if (!fs.existsSync(dir) && !write) return fn(null);
    if (!fs.lstatSync(dir).isDirectory()) throw unavailable();
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      const stat = fs.lstatSync(file + suffix, {throwIfNoEntry:false});
      if (stat && (!stat.isFile() || stat.nlink !== 1)) throw unavailable();
    }
    if (!write && !fs.existsSync(file)) return fn(null);
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(file, {readOnly: !write});
    try {
      db.exec('PRAGMA busy_timeout=800; PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON');
      if (write) {
        db.exec('BEGIN IMMEDIATE; ' +
          'CREATE TABLE IF NOT EXISTS controls(scope TEXT PRIMARY KEY, enabled INTEGER, epoch TEXT); ' +
          'CREATE TABLE IF NOT EXISTS results(scope TEXT, key TEXT, saved INTEGER, body TEXT, digest TEXT, hits INTEGER, PRIMARY KEY(scope,key))');
        db.prepare('DELETE FROM results WHERE scope=? AND (saved<=? OR saved>?)').run(scope, cutoff(), Date.now());
      }
      const result=fn(db);
      if (write) db.exec('COMMIT');
      return result;
    } finally { db.close(); }
  } catch (err) {
    if (err.status) throw err;
    throw unavailable();
  }
}

function controls(db,scope) {
  return db?.prepare('SELECT enabled,epoch FROM controls WHERE scope=?').get(scope) || {enabled:1,epoch:''};
}

export function aiReuseStatus(rootDir) {
  const outputId = scopeFor(rootDir);
  const base = {outputId,ttlDays,maxEntries,maxBytes,count:0,hits:0,bytes:0,enabled:false};
  if (!outputId) return base;
  const expired = store(rootDir,outputId,false,db=>db?.prepare(
    'SELECT 1 FROM results WHERE scope=? AND (saved<=? OR saved>?) LIMIT 1'
  ).get(outputId,cutoff(),Date.now()));
  return store(rootDir,outputId,!!expired, db => {
    const stats = db?.prepare('SELECT count(*) count,coalesce(sum(hits),0) hits,coalesce(sum(length(CAST(body AS BLOB))),0) bytes ' +
      'FROM results WHERE scope=? AND saved>? AND saved<=?').get(outputId,cutoff(),Date.now());
    return {...base,...stats,enabled:!!controls(db,outputId).enabled};
  });
}

export function aiReuseControl(rootDir,{action,outputId,confirmed}={}) {
  if (confirmed!==true || !['enable','disable','clear'].includes(action)) throw new Error('请确认本次 AI 结果管理操作。');
  store(rootDir,outputId,true,db=>{
    const active = action==='clear' ? controls(db,outputId).enabled : Number(action==='enable');
    if (action!=='enable') db.prepare('DELETE FROM results WHERE scope=?').run(outputId);
    db.prepare('INSERT OR REPLACE INTO controls VALUES(?,?,?)').run(outputId,active,randomUUID());
  });
  return aiReuseStatus(rootDir);
}

// Do not let local storage failures or a missing default directory prevent
// an explicitly requested generation. Local reuse, however, never sends data.
const off = {notice:{enabled:false,available:false}, read(){throw stale();}, save(){return false;}};
export function reuseFor(rootDir,kind,inputs,mode='text') {
  if (!rootDir) return off;
  try {
    const scope = scopeFor(rootDir);
    if (!scope) return off;
    const { config } = loadWorkbenchConfig(rootDir);
    const model = config.ai?.[mode];
    if (!model?.apiKey) return off;
    const identity = cfg => hash(JSON.stringify([cfg.paths,cfg.activePack,cfg.ai?.[mode]]));
    const fingerprint = identity(config);
    const key = hash(JSON.stringify([1,version,kind,scope,mode,fingerprint,inputs]));
    const {enabled,epoch,available} = store(rootDir,scope,false,db=>({
      ...controls(db,scope),
      available: !!db?.prepare('SELECT 1 FROM results WHERE scope=? AND key=? AND saved>? AND saved<=?').get(scope,key,cutoff(),Date.now()),
    }));
    if (!enabled) return off;
    const valid = db => {
      const current = controls(db,scope);
      return current.enabled && current.epoch===epoch && identity(loadWorkbenchConfig(rootDir).config)===fingerprint;
    };
    const safe = body => typeof body==='string' && Buffer.byteLength(body)<=maxResult && !privateText(body,config);
    function save(value) {
      try {
        const body = JSON.stringify(value);
        if (!safe(body)) return false;
        return store(rootDir,scope,true,db=>{
          if (!valid(db)) return false;
          db.prepare('INSERT OR REPLACE INTO results VALUES (?,?,?,?,?,0)').run(scope,key,Date.now(),body,hash(body));
          const rows = db.prepare('SELECT key,length(CAST(body AS BLOB)) bytes FROM results WHERE scope=? ORDER BY saved DESC,rowid DESC').all(scope);
          const drop = db.prepare('DELETE FROM results WHERE scope=? AND key=?');
          let bytes = 0;
          rows.forEach((row,i)=>{
            bytes+=row.bytes;
            if (i>=maxEntries || bytes>maxBytes) drop.run(scope,row.key);
          });
          return true;
        });
      } catch { return false; }
    }
    function read(validate) {
      if (!available) throw stale();
      const row = store(rootDir,scope,false,db=>valid(db) && db?.prepare(
        'SELECT body,digest FROM results WHERE scope=? AND key=? AND saved>? AND saved<=? AND length(CAST(body AS BLOB))<=?'
      ).get(scope,key,cutoff(),Date.now(),maxResult));
      if (!row || !safe(row.body) || hash(row.body)!==row.digest) throw stale();
      const checked = validate(row.body);
      store(rootDir,scope,true,db=>{
        if (!valid(db) || db.prepare('UPDATE results SET hits=hits+1 WHERE scope=? AND key=? AND digest=?').run(scope,key,row.digest).changes!==1) throw stale();
      });
      return checked;
    }
    return {notice:{enabled:true,available},read,save};
  } catch { return off; }
}
