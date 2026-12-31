import { loadWorkbenchConfig, requireOutputRoot } from '../../core/config.mjs';
import { isAiConfigured } from '../../core/ai.mjs';
import { exportHistory } from '../../core/studio/history.mjs';
import { no } from '../kb-manager/store.mjs';
import { definition, upload, openSource, recheck } from './source.mjs';
import { assist, selection, pick } from './hierarchy.mjs';
import { exportTable, toTsv } from './exporter.mjs';
import { presets, presetAction } from './presets.mjs';
import { tableTransfers } from './transfers.mjs';
import { previewPicture } from './table-pictures.mjs';
import { catalogList, catalogRow, catalogImage, catalogSearch, saveCatalog, openCatalog, deleteCatalog } from './catalog.mjs';

export function createTableApi(rootDir, fetchImpl) {
  const sessions = new Map(), history = exportHistory(rootDir, 'table');
  const transfers = tableTransfers();
  let parsing = false;
  let saving;
  function forget(token, keep) {
    const session = sessions.get(token);
    sessions.delete(token);
    if (session && session.input !== keep) session.input.release?.();
  }
  const config = () => loadWorkbenchConfig(rootDir).config.ai?.text;
  const state = () => ({ history: history.load(), presets: presets(rootDir), aiText: isAiConfigured(config()) });

  async function start(input, options, oldToken) {
    if (parsing) {
      if (!oldToken) input.release?.();
      no('正在读取另一份表格，请等读取完成再试。',409);
    }
    parsing = true;
    try {
      return await load(input,options,oldToken);
    } catch (error) {
      if (!oldToken && input.retry && error.workbook) {
        input.retry(error.workbook,error.available);
        return {chooseSheet:{name:error.workbook.name,sheets:error.available,message:error.message}};
      }
      if (!oldToken && !input.retry && error.workbook && options.allowChoice) {
        return {chooseSheet:{name:error.workbook.name,index:input.files.indexOf(error.workbook),
          sheets:error.available,message:error.message}};
      }
      if (!oldToken) input.release?.();
      throw error;
    } finally { parsing = false; }
  }
  async function load(input,options,oldToken) {
    const table = await openSource(rootDir, input, { ...options, seriesMode: options.seriesMode ?? 'auto' });
    return present({ input, table }, options.replace, oldToken);
  }
  function present({ input, table, schema }, replace, oldToken) {
    const { rows, token } = table;
    const result = { ...state(), ...table, rows: rows.map(({ id, sheet, rowNumber, cells, groupCells, images, issues }) =>
      ({ id, sheet, rowNumber, cells, groupCells: cells === groupCells ? undefined : groupCells,
        images: Object.keys(images || {}), issues,
        imageSizes: images && Object.keys(images).length ? Object.fromEntries(
          Object.entries(images).map(([id,p]) => [id,p.entry?.size ?? p.bytes?.length])) : undefined })) };
    forget(oldToken,input);
    if (typeof replace === 'string') forget(replace,input);
    const schemas = new Map();
    if (schema) {
      const { assigned, ...visible } = schema;
      schemas.set(schema.schemaId, schema);
      result.schema = visible;
    }
    sessions.set(token, { input, table, rowsById:new Map(rows.map(r=>[r.id,r])), schemas });
    while (sessions.size > 3) forget(sessions.keys().next().value);
    return result;
  }
  async function handle(method, action, body = {}, signal) {
    if (method === 'GET' && action === 'state') return state();
    const wf = definition(rootDir);
    if (method === 'GET' && action === 'catalog-list') return catalogList(rootDir, body);
    if (method === 'GET' && action === 'catalog-row') return catalogRow(rootDir, body);
    if (method === 'GET' && action === 'catalog-image') {
      return previewPicture({ readOriginal: () => catalogImage(rootDir, body).image });
    }
    if (method === 'POST' && action === 'catalog-search') return catalogSearch(rootDir, body);
    if (method === 'POST' && action === 'catalog-open') {
      if (parsing) no('正在读取或保存另一份表格，请稍后再试。', 409);
      return present(openCatalog(rootDir, body), body.replace);
    }
    if (method === 'POST' && action === 'catalog-delete') {
      const result = deleteCatalog(rootDir, body);
      for (const [token, session] of sessions) if (session.table.catalogId === result.deleted) forget(token);
      return result;
    }
    if (method === 'POST' && action === 'begin') return transfers.begin(body.files);
    if (method === 'POST' && action === 'cancel') { transfers.cancel(body.ticket); return {ok:true}; }
    if (method === 'POST' && action === 'finish') return start(transfers.take(body.ticket,body.sheet), {replace:body.replace});
    if (method === 'POST' && action === 'load') return start(upload(body),
      {replace:body.replace, allowChoice:body.allowChoice === true, seriesMode:body.seriesMode});
    const session = sessions.get(body.token);
    if (!session) no('表格会话已失效，请重新导入。', 409);
    const { input, table, schemas } = session;
    input.verify?.();
    if (method === 'GET' && action === 'image') {
      const row = session.rowsById.get(body.rowId);
      if (!row) no('图片行不存在，请重新选择。');
      pick(table.columns, [body.columnId], '图片列');
      const image = row.images?.[body.columnId];
      if (!image) no('找不到图片。', 404);
      return previewPicture(image);
    }
    if (method !== 'POST') no('操作不支持。', 405);
    if (action === 'reparse') {
      if (table.kind === 'catalog') no('保存的资料只含选定工作表，如需更换工作表或表头，请重新导入原表。');
      return start(input, body, body.token);
    }
    const schema = body.schemaId ? schemas.get(body.schemaId) : null;
    if (body.schemaId && !schema) no('分级方案已失效，请重新选择。', 409);
    if (action === 'catalog-save') {
      if (parsing) no('正在读取或保存另一份表格，请稍后再试。', 409);
      parsing = true;
      saving = new AbortController();
      try {
        const stop = signal ? AbortSignal.any([signal, saving.signal]) : saving.signal;
        return await saveCatalog(rootDir, table, schema, body, stop);
      } finally { parsing = false; saving = undefined; }
    }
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
    // Estimation returns counts only, computed from the current local snapshot.
    // Revalidate permissions and sources before any prompt, model or export.
    if (action === 'ai' && body.action === 'estimate') return assist({rootDir,table,body});
    recheck(rootDir, table);
    if (action === 'ai') {
      const data = await assist({ rootDir, table, body, prev: schema, config: config(), fetchImpl,
        beforeStore: () => { input.verify?.(); recheck(rootDir, table); } });
      return data.schemaId ? retain(data) : data;
    }
    if (action === 'copy') return { text: toTsv(selection(table, body, schema)) };
    if (action !== 'export') no('选表接口不存在。', 404);
    const outRoot = requireOutputRoot({ rootDir, outRootOverride: body.outRoot });
    const options = selection(table, body, schema);
    const result = await exportTable({ rootDir, outRoot, ...options, subDirPattern: wf.output?.subDirPattern,
      beforeWrite: () => { input.verify?.(); recheck(rootDir, table); } });
    history.add({ title: options.title, at: new Date().toISOString(), outDir: result.outDir, files: result.files });
    return { ...result, history: history.load() };
  }
  return { handle, chunk:transfers.chunk, clear() { saving?.abort(); sessions.clear(); transfers.clear(); } };
}
