import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { imageSize } from 'image-size';
import { outputId, requireOutputRoot } from '../../core/config.mjs';
import { field, hash, no } from '../kb-manager/store.mjs';
import { recheck } from './source.mjs';
import { accessOf, pick, validateSchema } from './hierarchy.mjs';
import { fileStamp, pictureBytes } from './table-pictures.mjs';

// One immutable database per saved selection of worksheets. IDs are generated
// in Studio. Paths, ZIP entries and credentials are never part of a snapshot.
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const stale = () => no('这份产品资料已变更或移除，请刷新后重新选择。', 409);
const folded = text => text.normalize('NFKC').toLowerCase();
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
const MiB = 1024 ** 2;

function directory(rootDir, scope, create = false) {
  if (outputId(rootDir, requireOutputRoot({ rootDir })) !== scope) no('默认输出目录已变更，请刷新产品资料。', 409);
  let dir = rootDir;
  for (const part of ['data', 'product-catalog', scope]) {
    dir = path.join(dir, part);
    if (!stat(dir) && create) fs.mkdirSync(dir);
    const item = stat(dir);
    if (!item) return;
    if (!item.isDirectory() || item.isSymbolicLink()) no('产品资料目录不支持链接或同名文件。');
  }
  return dir;
}

function snapshot(rootDir, { outputId: scope, catalogId: id }) {
  if (typeof id !== 'string' || !uuid.test(id)) no('资料表编号无效。');
  const dir = directory(rootDir, scope);
  if (!dir) stale();
  const file = path.join(dir, id + '.db');
  const info = stat(file);
  if (!info) stale();
  if (!info.isFile() || info.nlink !== 1 || ['-shm', '-wal', '-journal'].some(s => stat(file + s))) {
    no('产品资料文件异常，不能打开链接或尚未写完的文件。');
  }
  return file;
}

function database(file, readOnly) {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  return new DatabaseSync(file, { readOnly, allowExtension: false });
}

function read(rootDir, ref, action, checkColumns = true) {
  const file = snapshot(rootDir, ref);
  const db = database(file, true);
  try {
    db.exec('PRAGMA trusted_schema=OFF');
    const metadata = JSON.parse(db.prepare('SELECT doc FROM header').get().doc);
    const { version, scope, catalog, table } = metadata;
    if (version !== 1 || scope !== ref.outputId || catalog.id !== ref.catalogId ||
      !Number.isInteger(catalog.rows) || catalog.rows < 1 || catalog.rows > 50000 ||
      !Array.isArray(table.columns) || table.columns.length > 257) stale();
    if (checkColumns) recheck(rootDir, table);
    return action(db, metadata, file);
  } finally { db.close(); }
}

const shared = c => c.id !== 'sourceSheet' && !c.sensitive && c.access === 'unknown';
function settings(table, schema, body) {
  const titleColumn = pick(table.columns, [body.titleColumn ?? table.titleColumn], '标题列')[0].id;
  const levels = pick(table.columns, body.levels ?? table.levels, '分级列', { min: 0, max: 6 }).map(c => c.id);
  const columns = table.columns.map(c => {
    const access = accessOf(c, body.access);
    // An explicit restriction persists. Authority to publish or send never does.
    return { ...c, access: c.id === 'sourceSheet' ? 'internal' : access === 'public' ? 'unknown' : access };
  });
  const sheets = table.sheetNames;
  return { kind: 'catalog', titleColumn, levels, columns, sheets, sheetNames: sheets, headerRows: table.headerRows,
    ...(table.seriesTree && {seriesTree:true, sheetColumns:table.sheetColumns}),
    warnings: table.warnings, sourceHash: table.sourceHash, name: field(body.name, 255, '资料表名称') || table.name,
    grouping: schema && { sources: schema.sources, columnGroups: schema.columnGroups } };
}

function indexer(table, schema, rows) {
  const usable = table.columns.filter(shared);
  const visible = new Set(usable.map(c => c.id));
  const identify = usable.filter(c => /型号|品名|编号|编码|名称|name|product|model|sku/i.test(c.name));
  const titleKey = visible.has(table.titleColumn) ? table.titleColumn : identify[0]?.id;
  // The source's duplicate/missing-title flags may describe a different,
  // restricted column. Derive them only from the title we can actually show.
  const counts = new Map();
  if (titleKey) for (const row of rows) {
    const title = row.cells[titleKey]?.trim();
    counts.set(title, (counts.get(title) || 0) + 1);
  }
  const showPath = (schema?.sources ?? table.levels).every(id => visible.has(id));
  return row => {
    const value = row.cells[titleKey]?.trim();
    const title = value || '第 ' + row.rowNumber + ' 行';
    const issues = !value ? ['标题为空'] : counts.get(value) > 1 ? ['标题重复，请核对来源'] : [];
    const subtitle = identify.map(c => row.cells[c.id]?.trim()).find(v => v && v !== title) || '';
    const route = !showPath ? [] : schema ? schema.rowPaths[row.id] :
      table.levels.map(id => row.groupCells[id]?.trim() || '未分类');
    const summary = { id: row.id, sheet: row.sheet, rowNumber: row.rowNumber,
      title: title.slice(0, 180), subtitle: subtitle.slice(0, 180), path: route.map(p => p.slice(0, 120)),
      images: Object.keys(row.images || {}).filter(id => visible.has(id)), issues };
    const terms = folded([...route, ...usable.map(c => row.cells[c.id])].join('\n'));
    return { summary, terms };
  };
}

function pictureInfo(bytes) {
  let info;
  try { info = imageSize(bytes); } catch {}
  if (!info || bytes.byteLength > 10 * MiB || !['jpg', 'png'].includes(info.type) || !info.width || !info.height ||
    info.width * info.height > 24_000_000 || Math.max(info.width, info.height) > 16384) {
    no('表中有不支持的图片，请核对原图。仅支持单张 10 MiB、2400 万像素以内的 PNG 或 JPEG。');
  }
  return { digest: hash(bytes), size: bytes.byteLength, mime: info.type === 'jpg' ? 'image/jpeg' : 'image/png' };
}

// Each insert holds at most one photo. Repeated anchors share one original.
async function writeSnapshot(file, header, rows, schema, signal) {
  const db = database(file, false);
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA journal_mode=OFF; BEGIN; ' +
      'CREATE TABLE header(doc TEXT); CREATE TABLE items(id TEXT PRIMARY KEY, summary TEXT, terms TEXT, doc TEXT); ' +
      'CREATE TABLE photos(digest TEXT PRIMARY KEY, content BLOB)');
    const insert = db.prepare('INSERT INTO items VALUES (?,?,?,?)');
    const addPhoto = db.prepare('INSERT OR IGNORE INTO photos VALUES (?,?)');
    const describe = indexer(header.table, schema, rows);
    const known = new Map();
    let bytes = 0, count = 0, processed = 0;
    const check = async () => {
      await yieldTurn();
      if (signal?.aborted) no('已取消保存产品资料。', 409);
      const disk = fs.statfsSync(path.dirname(file));
      if (disk.bavail * disk.bsize < 64 * MiB) no('本机空间不足，请腾出资料所需空间并保留 64 MiB 余量。');
    };
    await check();
    for (const row of rows) {
      const images = {};
      for (const [key, source] of Object.entries(row.images || {})) {
        const ref = source.origin && source.origin.file + '\0' + source.member;
        let info = ref && known.get(ref);
        if (!info) {
          // Bound expansion even for very small compressed XLSX entries.
          processed += source.entry?.size ?? source.bytes.length;
          if (processed > 2048 * MiB) no('所选工作表的原图解压后超过 2 GiB，请分工作表存入。');
          const photo = pictureBytes(source);
          info = pictureInfo(photo);
          addPhoto.run(info.digest, photo);
          if (ref) known.set(ref, info);
          bytes += info.size;
        }
        images[key] = info;
        header.catalog.images++;
        if (bytes >= 4 * MiB) { bytes = 0; await check(); }
      }
      const { summary, terms } = describe(row);
      const meta = {};
      for (const [id, value] of Object.entries(row.meta || {})) {
        const { type, raw, display, numFmt } = value;
        if (['number', 'boolean', 'date'].includes(type)) meta[id] = { type, raw, display, numFmt };
      }
      const doc = { cells: row.cells, groupCells: row.groupCells === row.cells ? undefined : row.groupCells,
        meta, images, assigned: schema?.assigned[row.id] };
      insert.run(row.id, JSON.stringify(summary), terms, JSON.stringify(doc));
      if (++count % 256 === 0) await check();
    }
    await check();
    db.prepare('INSERT INTO header VALUES (?)').run(JSON.stringify(header));
    db.exec('COMMIT');
  } finally { db.close(); }
}

export async function saveCatalog(rootDir, source, schema, body, signal) {
  if (body.confirmed !== true) no('请确认是否把当前工作表保存到本机产品资料中心。');
  if (!['file', 'demo', 'text'].includes(source.kind)) no('请导入原表后再保存到产品资料中心。');
  recheck(rootDir, source);
  const scope = body.outputId;
  const table = settings(source, schema, body);
  const catalog = { id: randomUUID(), name: table.name, rows: source.rows.length, images: 0,
    sheets: table.sheets, created: Date.now(), classified: schema ? Object.keys(schema.assigned).length : 0 };
  const dir = directory(rootDir, scope, true);
  const file = path.join(dir, catalog.id + '.db');
  const stage = file + '.partial';
  const fd = fs.openSync(stage, 'wx', 0o600);
  const identity = fs.fstatSync(fd, { bigint: true });
  fs.closeSync(fd);
  function ownedStage() {
    // Recheck the entire parent chain before publishing or cleaning up,
    // even when the user changed the output directory during a long save.
    if (!['data', 'data/product-catalog'].every(name => stat(path.join(rootDir, name))?.isDirectory()) ||
        !stat(dir)?.isDirectory()) return false;
    const info = fs.lstatSync(stage, { throwIfNoEntry: false, bigint: true });
    return info?.isFile() && info.nlink === 1n && info.dev === identity.dev && info.ino === identity.ino;
  }
  try {
    await writeSnapshot(stage, { version: 1, scope, catalog, table }, source.rows, schema, signal);
    recheck(rootDir, source);
    if (directory(rootDir, scope) !== dir || !ownedStage() || stat(file)) stale();
    fs.renameSync(stage, file);
    return { catalog };
  } catch (err) {
    if (err.status) throw err;
    no('未能保存产品资料，请确认磁盘空间足够且源表未变化。');
  } finally {
    if (ownedStage()) fs.unlinkSync(stage);
  }
}

export function catalogList(rootDir, { outputId: scope }) {
  const dir = directory(rootDir, scope);
  if (!dir) return { catalogs: [] };
  const catalogs = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.db') || !uuid.test(name.slice(0, -3))) continue;
    const ref = { outputId: scope, catalogId: name.slice(0, -3) };
    catalogs.push(read(rootDir, ref, (_, { catalog }) => catalog, false));
  }
  return { catalogs: catalogs.sort((a, b) => b.created - a.created) };
}

export function catalogSearch(rootDir, body) {
  const { limit = 24, offset = 0, catalogId, outputId } = body;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 80 || !Number.isSafeInteger(offset) || offset < 0) no('请核对检索页码。');
  const term = folded(field(body.q, 256, '搜索内容'));
  const catalogs = catalogId ? [{ id: catalogId }] : catalogList(rootDir, body).catalogs;
  const rows = [];
  let total = 0;
  for (const { id } of catalogs) {
    read(rootDir, { outputId, catalogId: id }, db => {
      const where = term ? ' WHERE instr(terms, ?) > 0' : '';
      const args = term ? [term] : [];
      const count = db.prepare('SELECT count(*) AS n FROM items' + where).get(...args).n;
      if (rows.length < limit && offset < total + count) {
        const page = db.prepare('SELECT summary FROM items' + where + ' ORDER BY rowid LIMIT ? OFFSET ?');
        for (const item of page.iterate(...args, limit - rows.length, Math.max(0, offset - total))) {
          rows.push({ catalogId: id, ...JSON.parse(item.summary) });
        }
      }
      total += count;
    });
  }
  return { total, rows };
}

function record(db, id) {
  if (typeof id !== 'string' || !/^(?:f\d+)?s\d+r\d+$/.test(id)) no('产品行编号无效。');
  const item = db.prepare('SELECT summary,doc FROM items WHERE id=?').get(id);
  if (!item) stale();
  const row = JSON.parse(item.summary);
  if (row.id !== id) stale();
  return { row, doc: JSON.parse(item.doc) };
}

export function catalogRow(rootDir, body) {
  return read(rootDir, body, (db, { table, catalog }) => {
    const { row, doc } = record(db, body.rowId);
    const fields = [], pictures = [];
    for (const col of table.columns.filter(shared)) {
      const { id, name } = col;
      if (doc.cells[id]?.trim()) fields.push({ id, name, value: doc.cells[id] });
      if (doc.images[id]) pictures.push({ id, name, size: doc.images[id].size });
    }
    return { row: { catalogId: catalog.id, ...row }, fields, pictures };
  });
}

function original(db, info) {
  if (!info || !Number.isInteger(info.size) || info.size < 1 || info.size > 10 * MiB) stale();
  const record = db.prepare('SELECT content FROM photos WHERE digest=? AND length(content)=?').get(info.digest, info.size);
  if (!record || hash(record.content) !== info.digest) stale();
  return Buffer.from(record.content.buffer, record.content.byteOffset, record.content.byteLength);
}

export function catalogImage(rootDir, body) {
  return read(rootDir, body, (db, { table }) => {
    const [col] = pick(table.columns.filter(shared), [body.columnId], '产品图片列');
    const info = record(db, body.rowId).doc.images[col.id];
    if (!info) no('该行没有这张图片。', 404);
    return { image: original(db, info), mime: info.mime };
  });
}

export function openCatalog(rootDir, { outputId, catalogId }) {
  const ref = { outputId, catalogId };
  return read(rootDir, ref, (db, { table, catalog }, file) => {
    const stamp = fileStamp(file);
    const verify = () => { if (fileStamp(snapshot(rootDir, ref)) !== stamp) stale(); };
    const rows = [], rowPaths = {};
    const { grouping, ...meta } = table;
    for (const item of db.prepare('SELECT summary,doc FROM items ORDER BY rowid').iterate()) {
      const { id, sheet, rowNumber, issues } = JSON.parse(item.summary);
      const { cells, groupCells, images, meta, assigned } = JSON.parse(item.doc);
      if (assigned) rowPaths[id] = assigned;
      for (const [key, info] of Object.entries(images)) {
        images[key] = { entry: { size: info.size }, readOriginal() {
          verify();
          return read(rootDir, ref, db => original(db, info));
        } };
      }
      rows.push({ id, sheet, rowNumber, issues, cells, groupCells: groupCells ?? cells, images, meta });
      if (rows.length > catalog.rows) stale();
    }
    if (rows.length !== catalog.rows) stale();
    const restored = { ...meta, rows, catalogId, token: randomUUID() };
    const schema = grouping && validateSchema({ version: 1, sourceHash: table.sourceHash, rowPaths,
      columnGroups: grouping.columnGroups }, restored, rows, pick(table.columns, grouping.sources, '分级依据'));
    return { table: restored, input: { verify }, schema };
  });
}

export function deleteCatalog(rootDir, body) {
  if (body.confirmed !== true) no('请确认移除这份本机产品资料。');
  const file = read(rootDir, body, (_, __, file) => file, false);
  fs.unlinkSync(file);
  return { deleted: body.catalogId };
}
