import { loadWorkbenchConfig, requireOutputRoot } from '../../core/config.mjs';
import { isAiConfigured } from '../../core/ai.mjs';
import { exportHistory } from '../../core/studio/history.mjs';
import { no } from '../kb-manager/store.mjs';
import { definition, upload, openSource, recheck } from './source.mjs';
import { assist, selection, pick } from './hierarchy.mjs';
import { exportTable, toTsv } from './exporter.mjs';
import { presets, presetAction } from './presets.mjs';

export function createTableApi(rootDir, fetchImpl) {
  const sessions = new Map(), history = exportHistory(rootDir, 'table');
  const config = () => loadWorkbenchConfig(rootDir).config.ai?.text;
  const state = () => ({ history: history.load(), presets: presets(rootDir), aiText: isAiConfigured(config()) });

  async function start(input, options, oldToken) {
    const table = await openSource(rootDir, input, options);
    const { rows, token } = table;
    const result = { ...state(), ...table, rows: rows.map(({ id, sheet, rowNumber, cells, groupCells, images, issues }) =>
      ({ id, sheet, rowNumber, cells, groupCells: cells === groupCells ? undefined : groupCells,
        images: Object.keys(images || {}), issues })) };
    sessions.delete(oldToken);
    sessions.set(token, { input, table, schemas: new Map() });
    while (sessions.size > 3) sessions.delete(sessions.keys().next().value);
    return result;
  }
  async function handle(method, action, body = {}) {
    if (method === 'GET' && action === 'state') return state();
    const wf = definition(rootDir);
    if (method === 'POST' && action === 'load') return start(upload(body), {});
    const session = sessions.get(body.token);
    if (!session) no('表格会话已失效，请重新导入。', 409);
    const { input, table, schemas } = session;
    if (method === 'GET' && action === 'image') {
      const [row] = pick(table.rows, [body.rowId], '图片行');
      pick(table.columns, [body.columnId], '图片列');
      const image = row.images?.[body.columnId];
      if (!image) no('找不到图片。', 404);
      return { image: image.bytes, mime: image.mimeType };
    }
    if (method !== 'POST') no('操作不支持。', 405);
    if (action === 'reparse') return start(input, body, body.token);
    const schema = body.schemaId ? schemas.get(body.schemaId) : null;
    if (body.schemaId && !schema) no('分级方案已失效，请重新选择。', 409);
    const retain = data => {
      const { assigned, ...result } = data;
      schemas.set(data.schemaId, data);
      while (schemas.size > 8) schemas.delete(schemas.keys().next().value);
      return result;
    };
    if (action === 'preset') {
      if (body.action === 'save') recheck(rootDir, table);
      const { schema: applied, ...result } = presetAction(rootDir, table, body, schema);
      if (applied) Object.assign(result, retain(applied), { warnings: result.warnings });
      return result;
    }
    recheck(rootDir, table);
    if (action === 'ai') {
      const data = await assist({ table, body, prev: schema, config: config(), fetchImpl });
      if (body.action === 'model') recheck(rootDir, table);
      return data.schemaId ? retain(data) : data;
    }
    if (action === 'copy') return { text: toTsv(selection(table, body, schema)) };
    if (action !== 'export') no('选表接口不存在。', 404);
    const outRoot = requireOutputRoot({ rootDir, outRootOverride: body.outRoot });
    const options = selection(table, body, schema);
    const result = await exportTable({ rootDir, outRoot, ...options, subDirPattern: wf.output?.subDirPattern,
      beforeWrite: () => recheck(rootDir, table) });
    history.add({ title: options.title, at: new Date().toISOString(), outDir: result.outDir, files: result.files });
    return { ...result, history: history.load() };
  }
  return { handle };
}
