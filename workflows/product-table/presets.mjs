import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { requireOutputRoot } from '../../core/config.mjs';
import { hash, no } from '../kb-manager/store.mjs';
import { pick, accessOf, validateSchema } from './hierarchy.mjs';

const valid = /^[a-f0-9-]{36}$/;
function folder(rootDir, create = false) {
  let dir = rootDir;
  for (const name of ['data', 'table-schemas']) {
    dir = path.join(dir, name);
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) no('方案目录不能是文件或链接。');
    if (!stat && create) fs.mkdirSync(dir);
  }
  return dir;
}
function get(dir, id) {
  if (typeof id !== 'string' || !valid.test(id)) no('方案编号无效。');
  const file = path.join(dir, id + '.json');
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > 8 * 1024 ** 2) no('方案不存在或文件过大。');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (data.version !== 1 || typeof data.name !== 'string') no('方案版本不兼容。');
  return data;
}
export function presets(rootDir) {
  const dir = folder(rootDir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).flatMap(f => {
    if (!f.endsWith('.json')) return [];
    const id = f.slice(0, -5);
    try { return [{ id, name: get(dir, id).name }]; } catch { return []; }
  });
}

// Row numbers change across imports. Only bind a saved classification to a unique identity.
function identities(table, title) {
  const unique = new Map();
  for (const row of table.rows) {
    const value = row.cells[title]?.trim();
    if (!value) continue;
    const key = hash(value);
    unique.set(key, unique.has(key) ? null : row.id);
  }
  return [...unique].filter(([, id]) => id);
}

export function presetAction(rootDir, table, body, schema) {
  const { action, id } = body;
  if (action !== 'apply') requireOutputRoot({ rootDir, outRootOverride: body.outRoot });
  const dir = folder(rootDir, action === 'save');
  if (action === 'save') {
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 80) no('请输入 80 字以内的方案名。');
    const names = ids => pick(table.columns, ids, '方案字段', { min: 0 }).map(c => c.name);
    const title = names([body.titleColumn])[0];
    const data = { version: 1, name: body.name.trim(), title, levels: names(body.levels || []), columns: names(body.columns),
      compare: !!body.compare, differences: !!body.differences, showLevels: !!body.showLevels,
      hideEmpty: !!body.hideEmpty, audience: body.audience === 'external' ? 'external' : 'internal',
      access: Object.fromEntries(table.columns.map(c => [c.name, accessOf(c, body.access)])), sourceHash: table.sourceHash };
    if (schema) {
      data.paths = Object.fromEntries(identities(table, body.titleColumn)
        .filter(([, rowId]) => schema.assigned[rowId]).map(([key, rowId]) => [key, schema.assigned[rowId]]));
      data.groups = schema.columnGroups.map(g => ({ name: g.name, columns: names(g.columns) }));
      data.sources = names(schema.sources);
    }
    const text = JSON.stringify(data);
    if (Buffer.byteLength(text) > 8 * 1024 ** 2) no('保存的方案过大，请缩小范围。');
    const file = path.join(dir, randomUUID() + '.json');
    fs.writeFileSync(file + '.tmp', text, { flag: 'wx', mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
    return { presets: presets(rootDir) };
  }
  const saved = get(dir, id);
  if (action === 'remove') {
    fs.unlinkSync(path.join(dir, id + '.json'));
    return { presets: presets(rootDir) };
  }
  if (action !== 'apply') no('未知方案操作。');
  const warnings = [], lookup = new Map(table.columns.map(c => [c.name, c.id]));
  const ids = names => names.map(n => {
    if (!lookup.has(n)) warnings.push('缺少字段「' + n + '」');
    return lookup.get(n);
  }).filter(Boolean);
  const access = {};
  for (const c of table.columns) {
    const stored = Object.hasOwn(saved.access, c.name) ? saved.access[c.name] : null;
    const retain = stored && (saved.sourceHash === table.sourceHash || ['secret', 'internal'].includes(stored));
    access[c.id] = retain ? accessOf(c, { [c.id]: stored }) : c.access;
  }
  if (saved.sourceHash !== table.sourceHash) warnings.push('来源已变化，请重新核对各列权限和分类。');
  const result = { titleColumn: ids([saved.title])[0] || table.titleColumn, columns: ids(saved.columns),
    levels: ids(saved.levels), compare: saved.compare, differences: saved.differences, hideEmpty: saved.hideEmpty,
    showLevels: saved.showLevels, audience: saved.audience, access, warnings };
  if (saved.paths && lookup.has(saved.title)) {
    const sources = ids(saved.sources);
    if (sources.length !== saved.sources.length) {
      warnings.push('分级依据不全，已忽略 AI 分类。');
    } else {
      const rowPaths = Object.fromEntries(identities(table, result.titleColumn)
        .filter(([key]) => saved.paths[key]).map(([key, rowId]) => [rowId, saved.paths[key]]));
      const columnGroups = saved.groups.map(g => ({ name: g.name, columns: ids(g.columns) })).filter(g => g.columns.length);
      result.schema = validateSchema({ version: 1, sourceHash: table.sourceHash, rowPaths, columnGroups },
        table, table.rows, pick(table.columns, sources, '分级依据'));
      warnings.push(...result.schema.warnings);
    }
  }
  return result;
}
