import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadWorkflowDefinition } from '../../core/registry.mjs';
import { hash, no, stale, verifiedBytes, withLibrary } from '../kb-manager/store.mjs';
import { hasIndex } from '../kb-manager/product-index.mjs';
import { parseTable } from './parser.mjs';
import { maxTableBytes } from './transfers.mjs';

export function definition(rootDir) {
  const wf = loadWorkflowDefinition(rootDir, 'product-table');
  if (!wf.enabled || wf.status !== 'active') no('智能选表中心已停用。');
  for (const key of ['sensitiveKeywords', 'titleKeywords', 'groupKeywords']) {
    if (!Array.isArray(wf[key]) || !wf[key].every(k => typeof k === 'string' && k.trim())) {
      no('请检查智能选表工作流配置中的 ' + key);
    }
  }
  return wf;
}

const clean = text => text.normalize('NFKC').replace(/[\s_\p{Default_Ignorable_Code_Point}-]/gu, '').toLowerCase();
function restricted(wf, name) {
  const header = clean(name);
  return wf.sensitiveKeywords.some(word => header.includes(clean(word)));
}

function checkSize(rows, columns) {
  if (columns > 257 || rows > 50000 || rows * (columns - 1) > 500000) no('合并后数据过多，请分批选表。');
}

function fromKnowledge(rootDir, verify = false) {
  return withLibrary(rootDir, false, (db, env) => {
    if (!db || !hasIndex(db)) no('请先到知识库导入产品资料，在 AI 整理中心确认参数。');
    const choices = db.prepare("SELECT e.docId,e.model,e.field,e.value,e.id,c.decision FROM org_choices c " +
      "JOIN org_entries e ON c.optionId=e.id AND c.field=e.field AND c.model=e.model " +
      "JOIN org_sources s ON s.docId=e.docId JOIN docs d ON d.id=e.docId " +
      "WHERE e.warning='' AND e.model!='' AND e.field!='' AND d.isPublic=1 AND s.ignored=0 " +
      "ORDER BY e.model,e.field");
    const sheet = '已确认产品', columns = [{ id: 'model', name: '型号' }];
    const models = new Map(), fields = new Map(), docs = new Map(), signatures = [];
    const get = db.prepare('SELECT * FROM docs WHERE id=?');
    let outdated = 0;
    for (const fact of choices.iterate()) {
      if (!docs.has(fact.docId)) {
        const doc = get.get(fact.docId);
        if (stale(doc)) { docs.set(fact.docId, null); outdated++; }
        else {
          if (verify) verifiedBytes(doc);
          docs.set(fact.docId, doc.digest);
        }
      }
      if (!docs.get(fact.docId)) continue;
      signatures.push([fact.id, fact.decision, docs.get(fact.docId), fact.model, fact.field, fact.value]);
      if (!fields.has(fact.field)) {
        const id = 'kb' + columns.length;
        fields.set(fact.field, id);
        columns.push({ id, name: fact.field === '型号' ? '原始型号' : fact.field });
      }
      if (!models.has(fact.model)) models.set(fact.model, { model: fact.model });
      checkSize(models.size, columns.length);
      models.get(fact.model)[fields.get(fact.field)] = fact.value;
    }
    if (!models.size) no('没有符合条件的参数。请将资料标为可公开，在整理中心确认参数，并重新扫描有变化的原件。');
    const rows = [...models.values()].map((cells, i) => {
      for (const { id } of columns) cells[id] ??= '';
      return { id: 'k' + (i + 1), sheet, rowNumber: i + 2, cells, groupCells: cells };
    });
    const warnings = ['仅列出已确认、可公开、未暂停采信且原件有效的产品参数。'];
    if (outdated) warnings.push('已跳过 ' + outdated + ' 份有变化的资料，请到知识库重新扫描。');
    return { columns, rows, warnings, sheets: [sheet], sheetNames: [sheet], headerRows: { [sheet]: 1 },
      sourceHash: hash(JSON.stringify([env.kbDir, signatures])) };
  });
}

export function recheck(rootDir, table) {
  const wf = definition(rootDir);
  if (table.columns.some(c => !c.sensitive && restricted(wf, c.name))) {
    no('当前表格含新增的敏感列，请重新载入并核对列权限。', 409);
  }
  if (table.kind === 'knowledge' && fromKnowledge(rootDir, true).sourceHash !== table.sourceHash) {
    no('知识库的授权、原件或采信结果发生变化，请重新载入。', 409);
  }
}

export function readLocal(file) {
  if (typeof file !== 'string' || !/\.(xlsx|xlsm|xls|csv|tsv)$/i.test(file) || /^[\\/]{2}/.test(file)) no('请指定本机表格文件。');
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > maxTableBytes) no('请选择不超过 1 GiB 的本机普通文件。');
  if (stat.size > 24 * 1024 ** 2 && /\.(xlsx|xlsm)$/i.test(file)) {
    return {kind:'file',files:[{name:path.basename(file),localPath:path.resolve(file),size:stat.size}]};
  }
  if (stat.size > 32 * 1024 ** 2) no('XLS、CSV 和 TSV 最多 32 MiB。图片较多的表格请另存为 XLSX。');
  return { kind: 'file', files: [{ name: path.basename(file), bytes: fs.readFileSync(file) }] };
}

export function upload(body) {
  if (body.knowledge === true) return { kind: 'knowledge' };
  if (body.demo === true) return { ...readLocal(path.join(import.meta.dirname, 'sample/demo-catalog.csv')), kind: 'demo' };
  if (typeof body.text === 'string' && body.text.trim()) return { kind: 'text', files: [{ name: '粘贴表格', text: body.text }] };
  if (!Array.isArray(body.files) || !body.files.length || body.files.length > 8) no('请选择 1 至 8 个本机表格。');
  let total = 0;
  const files = body.files.map(({ name, base64, sheet }) => {
    if (typeof name !== 'string' || name.length > 255 || /[\\/\0]/.test(name) ||
        typeof base64 !== 'string' || /[^a-zA-Z0-9+/=]/.test(base64)) no('上传文件名或内容错误。');
    const bytes = Buffer.from(base64, 'base64');
    total += bytes.length;
    if (total > 24 * 1024 ** 2) no('一次最多上传 24 MiB，请分批选择。');
    if (sheet != null && typeof sheet !== 'string') no('请重新选择工作表。');
    return { name, bytes, sheet };
  });
  return { kind: 'file', files };
}

const excel = file => /\.xls[xm]?$/i.test(file.name);
async function parseFile(file,options) {
  let result;
  try {
    result = await parseTable({...file,...options,seriesMode:excel(file) ? options.seriesMode : 'plain',
      digest:file.stamp ? file.digest : undefined});
  } catch (err) {
    if (err.available?.length > 1 && excel(file)) err.workbook = file;
    throw err;
  }
  if (file.localPath) {
    file.digest = result.sourceDigest;
    delete result.sourceDigest;
  }
  return result;
}

// Align columns by literal header and occurrence. Never merge rows by a guessed SKU.
async function combine(files, options) {
  const sheets = [], sheetNames = [], headerRows = {}, rows = [], warnings = new Set();
  const sheetColumns = {}, directorySheets = [];
  let seriesTree = false;
  const columns = [{ id: 'sourceSheet', name: '来源工作表', virtual: true }];
  const ids = new Map(), names = new Set(['来源工作表']);
  for (const [i, file] of files.entries()) {
    const prefix = (i + 1) + '. ' + file.name + ' / ';
    const selected = options.sheets?.filter(s => s.startsWith(prefix)).map(s => s.slice(prefix.length));
    if (options.sheets?.length && !selected.length) {
      sheets.push(...(file.tabs || []));
      continue;
    }
    const table = await parseFile(file,{ ...options, sheets: selected });
    file.tabs = table.sheets.map(s => prefix + s);
    sheets.push(...file.tabs);
    sheetNames.push(...table.sheetNames.map(s => prefix + s));
    directorySheets.push(...table.directorySheets.map(s => prefix + s));
    seriesTree ||= table.seriesTree;
    for (const [k, v] of Object.entries(table.headerRows)) headerRows[prefix + k] = v;
    for (const w of table.warnings) warnings.add(w);
    const remap = new Map(), occurrences = new Map();
    for (const col of table.columns.filter(c => !c.virtual)) {
      const n = (occurrences.get(col.rawName) || 0) + 1;
      occurrences.set(col.rawName, n);
      const key = JSON.stringify(col.rawName.trim() ? [col.rawName, n] : [null, i, col.id]);
      if (!ids.has(key)) {
        const id = 'f' + i + col.id;
        let name = col.name;
        for (let k = 2; names.has(name); ++k) name = col.name + '（' + k + '）';
        names.add(name);
        ids.set(key, id);
        columns.push({ id, name, rawName:col.rawName });
      }
      remap.set(col.id, ids.get(key));
    }
    for (const [sheet, keys] of Object.entries(table.sheetColumns)) {
      sheetColumns[prefix + sheet] = keys.map(id => remap.get(id));
    }
    checkSize(rows.length + table.rows.length, columns.length);
    for (const r of table.rows) {
      const sheet = prefix + r.sheet;
      const row = { id: 'f' + i + r.id, sheet, rowNumber: r.rowNumber, meta: {}, images: {},
        cells: { sourceSheet: sheet }, groupCells: { sourceSheet: sheet } };
      for (const [old, id] of remap) {
        for (const k of ['cells', 'groupCells', 'meta', 'images']) if (r[k]?.[old] !== undefined) row[k][id] = r[k][old];
      }
      rows.push(row);
    }
  }
  if (!rows.length || options.sheets?.some(s => !sheets.includes(s))) no('请重新选择来源工作表。');
  for (const r of rows) for (const { id } of columns) {
    r.cells[id] ??= '';
    r.groupCells[id] ??= '';
  }
  warnings.add('多个文件按同名表头和出现次序追加行，请核对单位。来源工作表含文件名。');
  return { sheets, sheetNames, headerRows, sheetColumns, seriesTree, directorySheets, columns, rows, warnings: [...warnings] };
}

export async function openSource(rootDir, input, body = {}) {
  const wf = definition(rootDir);
  const { kind, files } = input;
  const supportsSeries = kind === 'file' && files.some(excel);
  const seriesMode = supportsSeries ? body.seriesMode ?? 'plain' : 'plain';
  const options = { sheets: body.sheets, headerRow: body.headerRow || undefined, fillMerged: body.fillMerged !== false, seriesMode };
  const parsed = kind === 'knowledge' ? fromKnowledge(rootDir, true) : files.length > 1 ? await combine(files, options)
    : await parseFile(files[0],options);
  const sourceHash = parsed.sourceHash || hash(JSON.stringify([files.map(f => [f.name, f.digest || hash(f.bytes ?? f.text)]),
    parsed.sheetNames, parsed.headerRows, options.fillMerged,
    ...(parsed.seriesTree ? ['series-v1', parsed.rows.map(row => row.id)] : [])]));
  const impliedPublic = ['knowledge', 'demo'].includes(kind);
  const columns = parsed.columns.map(({ id, name, virtual, rawName }) => {
    const sensitive = restricted(wf, name);
    // An unlabelled extra column can be a vendor note or an internal quote.
    const unlabelled = parsed.seriesTree && !virtual && !rawName?.trim();
    const access = sensitive ? 'secret' : virtual || unlabelled ? 'internal' : impliedPublic ? 'public' : 'unknown';
    const group = sensitive ? '内部字段' : virtual ? '来源' : /分类|类别|名称|型号|系列|品类|sku|model/i.test(name) ? '基础信息' : '产品参数';
    return { id, name, access, group: unlabelled ? '无表头字段' : group, sensitive };
  });
  const guess = words => words.map(key => columns.find(c => clean(key) === clean(c.name))?.id).filter(Boolean);
  const titleColumn = guess(wf.titleKeywords)[0] || columns.find(c => !c.sensitive && c.id !== 'sourceSheet')?.id || columns[0].id;
  const levels = parsed.seriesTree ? ['sourceSheet']
    : [...new Set(guess(wf.groupKeywords))].filter(id => id !== titleColumn).slice(0, 3);
  const counts = new Map();
  for (const r of parsed.rows) {
    const key = r.cells[titleColumn].trim();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  for (const r of parsed.rows) {
    const key = r.cells[titleColumn].trim();
    if (!key || counts.get(key) > 1) r.issues = [key ? '标题重复，请核对来源' : '标题为空'];
  }
  const name = kind === 'knowledge' ? '知识库产品' : files.length === 1 ? files[0].name : files.length + ' 个文件';
  return { ...parsed, name, sourceHash, token: randomUUID(), kind, columns, titleColumn, levels,
    ...(supportsSeries && {seriesMode}),
    ...(files?.some(f=>f.localPath) && {indexed:true}) };
}
