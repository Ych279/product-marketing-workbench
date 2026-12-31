import { requireOutputRoot } from '../../core/config.mjs';
import { definition, openSource, readLocal } from './source.mjs';
import { selection, pick, validateSchema } from './hierarchy.mjs';
import { exportTable } from './exporter.mjs';

export function prepareContext(ctx) {
  ctx.state.root = requireOutputRoot({ rootDir: ctx.rootDir, outRootOverride: ctx.options.outRoot });
}

function resolveColumns(table, names) {
  const list = typeof names === 'string' ? names.split(/[,，]/).map(n => n.trim()) : names;
  if (!Array.isArray(list)) throw new Error('请指定列名或列 ID。');
  return list.map(name => {
    const matches = table.columns.filter(c => c.id === name || c.name === name);
    if (matches.length !== 1) throw new Error('缺失或含糊的列名，请检查选表字段。');
    return matches[0].id;
  });
}

export const STEP_HANDLERS = {
  async load({ rootDir, options, state }) {
    state.table = await openSource(rootDir, readLocal(options.file), { sheets: options.sheet });
  },
  select({ options, state }) {
    const t = state.table;
    if (!t) throw new Error('选表前请先启用读取步骤。');
    const levels = options.groupBy ? resolveColumns(t, options.groupBy) : [];
    const columns = options.columns ? resolveColumns(t, options.columns) : t.columns.filter(c => !c.sensitive && c.id !== 'sourceSheet').map(c => c.id);
    const rows = [...t.rows];
    const key = r => levels.map(id => r.groupCells[id] || '未分类').join('\n');
    if (levels.length) rows.sort((a, b) => key(a).localeCompare(key(b), 'zh-CN', { numeric: true }));
    state.exportOptions = selection(t, { rowIds: rows.map(r => r.id), title: options.title, columns, levels, audience: 'internal',
      formats: (options.format || 'xlsx').split(','), includeImages:options.includeImages,
      summary: !!levels.length, showLevels: !!levels.length });
  },
  async export({ state, rootDir, workflow }) {
    if (!state.exportOptions) throw new Error('导出前请启用选表核对步骤。');
    Object.assign(state, await exportTable({ rootDir, outRoot: state.root, ...state.exportOptions, subDirPattern: workflow.output?.subDirPattern }));
  },
  report({ state, options }) {
    if (!options.quiet) {
      for (const w of [...(state.table?.warnings || []), ...(state.warnings || [])]) console.log(w);
      if (state.files) console.log('已导出\n' + state.files.join('\n'));
    }
  },
};

const ids = { type: 'array', items: { type: 'string' }, uniqueItems: true };
const source = { file: { type: 'string', description: '用户指定的本机 Excel 或 CSV 文件' }, sheets: ids, headerRow: { type: 'integer', minimum: 1 } };
const scheme = { ...source, sourceHash: { type: 'string' }, groupBy: ids, schema: { type: 'object' } };
function tool(name, description, properties, required) {
  return { name: 'workbench_table_' + name, description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false } };
}

export const tableTools = [
  tool('inspect', '查看用户指定表格的列、工作表和来源摘要。只在明确授权 sampleColumns 时返回前 3 行非敏感样本。',
    { ...source, sampleColumns: ids }, ['file']),
  tool('apply_schema', '按用户指定的非敏感列分组或校验分级 JSON，预览分类与行 ID。offset 从 0 开始，limit 可只取需要的行数，默认 300。',
    { ...scheme, offset: { type: 'integer', minimum: 0 }, limit: { type:'integer',minimum:1,maximum:300 } }, ['file', 'sourceHash']),
  tool('export', '按已确认行和列导出本机 Excel。必须先 inspect，核对来源摘要和用户指定的输出目录。',
    { ...scheme, rowIds: ids, columns: ids, title: { type: 'string' }, outRoot: { type: 'string' }, showLevels: { type: 'boolean' },
      includeImages: {type:'boolean',description:'仅需文字时传 false，跳过图片读取。'} },
    ['file', 'sourceHash', 'rowIds', 'columns']),
];

export async function tableTool(rootDir, name, args) {
  const exporting = name === 'workbench_table_export';
  const outRoot = exporting ? requireOutputRoot({ rootDir, outRootOverride: args.outRoot }) : null;
  const t = await openSource(rootDir, readLocal(args.file), args);
  const available = t.columns.filter(c => !c.sensitive && c.id !== 'sourceSheet');
  const allowed = names => pick(available, resolveColumns(t, names || []), '可用字段', { min: 0 });
  if (name === 'workbench_table_inspect') {
    const sample = allowed(args.sampleColumns);
    return { sheets: t.sheets, sheetNames: t.sheetNames, headerRows: t.headerRows, sourceHash: t.sourceHash,
      columns: t.columns, rowCount: t.rows.length, warnings: t.warnings,
      samples: t.rows.slice(0, 3).map(r => ({ id: r.id, cells: Object.fromEntries(sample.map(c => [c.id, r.cells[c.id]])) })) };
  }
  if (args.sourceHash !== t.sourceHash) throw new Error('来源或解析方式有变化，请重新检查表格。');
  const schema = args.schema && validateSchema(args.schema, t, t.rows, available);
  const levels = allowed(args.groupBy).map(c => c.id);
  if (levels.length > 6) throw new Error('最多选择六级分类。');
  if (!exporting) {
    const offset = Number.isSafeInteger(args.offset) && args.offset > 0 ? args.offset : 0;
    const limit = args.limit ?? 300;
    if (!Number.isSafeInteger(limit) || limit<1 || limit>300) throw new Error('每页请选择 1 至 300 行。');
    const tree = { children: [], rowIds: [] };
    for (const row of t.rows.slice(offset, offset + limit)) {
      const path = schema ? schema.rowPaths[row.id] : levels.map(id => row.groupCells[id]?.trim() || '未分类');
      let node = tree;
      for (const name of path) {
        let item = node.children.find(n => n.name === name);
        if (!item) node.children.push(item = { name, children: [], rowIds: [] });
        node = item;
      }
      node.rowIds.push(row.id);
    }
    return { tree, rowCount: t.rows.length, sourceHash: t.sourceHash, offset, warnings: schema?.warnings || [] };
  }
  const options = selection(t, { rowIds: args.rowIds, title: args.title, columns: allowed(args.columns).map(c => c.id),
    audience: 'internal', levels, showLevels: !!args.showLevels, includeImages:args.includeImages }, schema);
  return exportTable({ rootDir, outRoot, ...options, subDirPattern: definition(rootDir).output?.subDirPattern });
}
