import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { requireOutputRoot } from '../config.mjs';

function inside(root, file) {
  const rel = path.relative(root, file);
  return rel && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}

// Keep local references only for the saved output root. Temporary exports are session-only.
export function exportHistory(rootDir, kind) {
  const dir = path.join(rootDir, 'data'), file = path.join(dir, kind + '-history.json');
  const limit = kind === 'table' ? 20 : 30;
  let savedRoot;
  const entries = [];
  function valid(item) {
    if (!item || typeof item.outDir !== 'string' || !inside(savedRoot, item.outDir) ||
        !fs.statSync(item.outDir, { throwIfNoEntry: false })?.isDirectory() ||
        !inside(fs.realpathSync(savedRoot), fs.realpathSync(item.outDir))) return false;
    if (kind === 'table') return typeof item.title === 'string' && Array.isArray(item.files) &&
      item.files.every(f => typeof f === 'string' && inside(item.outDir, f));
    return ['ecommerce-detail', 'pdp-generator'].includes(item.workflowId) &&
      typeof item.template?.name === 'string' && Array.isArray(item.sliceReport) &&
      item.sliceReport.every(s => typeof s?.file === 'string' && /^(?:slices|full)[\\/][^\\/:]+\.(?:png|jpe?g)$/i.test(s.file)
        && [s.width, s.height, s.sizeKb].every(v => Number.isFinite(Number(v))));
  }
  function load() {
    let root;
    try { root = requireOutputRoot({ rootDir }); } catch { root = ''; }
    if (root === savedRoot) return entries;
    savedRoot = root;
    entries.length = 0;
    try {
      if (root && fs.lstatSync(dir).isDirectory() && fs.lstatSync(file).isFile() && fs.statSync(file).size < 4194304) {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (data.root === root) entries.push(...data.entries.filter(valid).slice(0, limit));
      }
    } catch { /* A missing or damaged recent list must not block startup. */ }
    return entries;
  }
  function add(entry) {
    load();
    entries.unshift(entry);
    entries.length = Math.min(entries.length, limit);
    try {
      if (!savedRoot || !valid(entry)) return;
      if (!fs.existsSync(dir)) fs.mkdirSync(dir);
      if (!fs.lstatSync(dir).isDirectory()) return;
      const tmp = file + '.' + randomUUID();
      fs.writeFileSync(tmp, JSON.stringify({ root: savedRoot, entries: entries.filter(valid) }), { flag: 'wx' });
      fs.renameSync(tmp, file);
    } catch { /* The export already succeeded; retain the session list if history storage is unavailable. */ }
  }
  return { load, add };
}
