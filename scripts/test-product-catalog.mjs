import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import { createCanvas } from '@napi-rs/canvas';
import { imageSize } from 'image-size';
import { saveWorkbenchConfig, outputId } from '../core/config.mjs';
import { createTableApi } from '../workflows/product-table/service.mjs';
import { catalogImage, saveCatalog } from '../workflows/product-table/catalog.mjs';

const parent = fs.realpathSync(os.tmpdir());
const root = fs.mkdtempSync(path.join(parent, 'pmw-catalog-test-'));
const out = path.join(root, '样品输出');
const scope = outputId(root, out);
const dir = path.join(root, 'data/product-catalog', scope);
const noModel = () => assert.fail('资料中心不应调用模型。');
let api = createTableApi(root, noModel);
const post = (name, body, signal) => api.handle('POST', name, { outputId: scope, ...body }, signal);
const get = (name, body) => api.handle('GET', name, { outputId: scope, ...body });
function picture(color) {
  const canvas = createCanvas(680, 220);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(5, 5, 650, 200);
  return canvas.toBuffer('image/png');
}
const photos = [picture('#007460'), picture('#661177')];
async function fixture() {
  const xlsx = new ExcelJS.Workbook();
  const first = xlsx.addWorksheet('主机');
  first.addRow(['系列', '型号', '产品名称', '零值', '图片', '价格', '备注', '备选图', '隐藏列', '计算']);
  first.addRow(['会议', '001', '主机', 0, '', 'secretValue', 'staffOnly', '', 'hiddenContent', { formula:'2+2', result:4 }]);
  first.addRow(['', '002', '扩展', false]);
  first.addRow(['', '003', 'hiddenRow']).hidden = true;
  first.mergeCells('A2:A3');
  first.getColumn(9).hidden = true;
  for (const [index, row, col] of [[0,1,4],[1,2,4],[1,1,7]]) {
    const id = xlsx.addImage({ buffer: photos[index], extension:'png' });
    first.addImage(id, { tl:{col,row}, ext:{width:100,height:50} });
  }
  xlsx.addWorksheet('不展示', { state:'hidden' }).addRow(['disabled']);
  return Buffer.from(await xlsx.xlsx.writeBuffer());
}

try {
  for (const file of ['registry.json', 'product-table/workflow.yaml']) {
    fs.cpSync(path.resolve(import.meta.dirname, '../workflows', file), path.join(root, 'workflows', file));
  }
  await assert.rejects(get('catalog-list'), { code: 'OUTPUT_PATH_REQUIRED' });
  saveWorkbenchConfig(root, { paths:{outputRoot:out} });
  await assert.rejects(saveCatalog(root, {kind:'knowledge'}, null, {confirmed:true}), /原表/);
  assert.deepEqual((await get('catalog-list')).catalogs, []);
  assert.ok(!fs.existsSync(dir));
  const bytes = await fixture();
  const {ticket} = await post('begin', {files:[{name:'图册.xlsx',size:bytes.length}]});
  const stream = Readable.from([bytes]);
  stream.headers = { 'content-length': String(bytes.length) };
  await api.chunk({ticket,index:'0',offset:'0'},stream);
  const table = await post('finish', {ticket});
  assert.ok(table.indexed);
  const token = table.token;
  assert.equal(table.rows.length, 2);
  const [series, model, , zero, pictureId, price, notes, privatePic, computed] = table.columns.map(c=>c.id);
  const [first, second] = table.rows.map(r=>r.id);
  const access = { [model]:'public', [price]:'public', [notes]:'internal', [privatePic]:'secret' };
  const plan = await post('ai', {token,action:'import',columns:[model],access,rowIds:[first,second],
    response:JSON.stringify({version:1,sourceHash:table.sourceHash,rowPaths:{[first]:['会议室'],[second]:['礼堂']}})});
  const base = { token, access, schemaId:plan.schemaId, levels:[series], titleColumn:model, name:'虚构音频设备',confirmed:true };
  await assert.rejects(post('catalog-save', {...base,confirmed:false}), /确认/);
  await assert.rejects(post('catalog-save', {...base,outputId:'wrong'}), {status:409});
  await assert.rejects(post('catalog-save', {...base,titleColumn:'bad'}), /标题列/);
  await assert.rejects(post('catalog-save', {...base,schemaId:'bad'}), {status:409});
  // Restrict the title and classification basis after grouping. Neither
  // the grouping suggestion nor its source text may leak to lookup results.
  const privateData = await post('catalog-save',{ ...base, access:{...access,[model]:'internal'} });
  const privateRef = { catalogId: privateData.catalog.id };
  assert.equal((await post('catalog-search',{...privateRef,q:'001'})).total,0);
  assert.equal((await post('catalog-search',{...privateRef,q:'会议室'})).total,0);
  const privateRow = await get('catalog-row',{...privateRef,rowId:first});
  assert.equal(privateRow.row.title,'主机');
  assert.deepEqual(privateRow.row.path,[]);
  await post('catalog-delete',{...privateRef,confirmed:true});
  const controller = new AbortController();
  const cancelled = post('catalog-save', base, controller.signal);
  controller.abort();
  await assert.rejects(cancelled, /取消/);
  assert.deepEqual(fs.readdirSync(dir), []);
  const { catalog } = await post('catalog-save', base);
  assert.equal(catalog.classified, 2);
  assert.equal(catalog.rows, 2);
  assert.equal(catalog.images, 3);
  assert.deepEqual(catalog.sheets, ['主机']);
  api.clear();
  api = createTableApi(root, noModel);
  const ref = { catalogId: catalog.id };
  const key = { ...ref, rowId:first };
  assert.deepEqual((await get('catalog-list')).catalogs,[catalog]);
  const search = (q, extra) => post('catalog-search', {q,...extra});
  const matches = await search('００１');
  assert.equal(matches.rows[0].title, '001');
  assert.equal(matches.rows[0].subtitle, '主机');
  assert.deepEqual(matches.rows[0].path, ['会议室']);
  assert.deepEqual(matches.rows[0].images, [pictureId]);
  assert.equal((await search('礼堂')).rows[0].id, second);
  for (const q of ['secretvalue','staffonly','hiddencontent','hiddenrow','disabled']) assert.equal((await search(q)).total,0);
  const row = await get('catalog-row', key);
  assert.doesNotMatch(JSON.stringify(row), /staffOnly|secretValue|hiddenContent|2\+2/);
  assert.deepEqual(row.fields.map(f=>f.value),['会议','001','主机','0','4']);
  assert.equal(row.fields.at(-1).id, computed);
  assert.deepEqual(row.pictures, [{id:pictureId,name:'图片',size:photos[0].length}]);
  const row2 = await get('catalog-row', {...key,rowId:second});
  assert.deepEqual(row2.fields.map(f=>f.value),['002','扩展','FALSE']);
  for (const [i, rowId] of [first, second].entries()) {
    const p = { ...key, outputId:scope, rowId, columnId:pictureId };
    const { image } = catalogImage(root, p);
    assert.deepEqual(image, photos[i]);
    assert.equal(imageSize((await get('catalog-image', p)).image).width,360);
  }
  await assert.rejects(get('catalog-image', {...key,columnId:privatePic}), /图片列/);
  await assert.rejects(get('catalog-image', {...key,columnId:zero}), {status:404});
  await assert.rejects(get('catalog-row', {...key,catalogId:'../file'}), /编号/);
  await assert.rejects(get('catalog-row', {...key,rowId:'s1r99'}), {status:409});
  await assert.rejects(search('', {limit:81}), /页码/);
  const restored = await post('catalog-open',ref);
  assert.equal(restored.kind, 'catalog');
  assert.deepEqual(restored.schema.rowPaths,plan.rowPaths);
  assert.notEqual(restored.schema.schemaId,plan.schemaId);
  assert.equal(restored.columns[1].access,'unknown');
  assert.equal(restored.columns[5].access,'secret');
  assert.equal(restored.columns[6].access,'internal');
  assert.equal(restored.rows[1].groupCells[series],'会议');
  assert.equal(restored.rows[0].imageSizes[pictureId],photos[0].length);
  assert.doesNotMatch(JSON.stringify(restored),/\.part|"digest":|"bytes":|hiddenContent/);
  const options = { token:restored.token, columns:[model,zero,pictureId], audience:'internal',
    rowIds:[second,first],schemaId:restored.schema.schemaId,showLevels:true };
  await assert.rejects(post('reparse',options), /工作表/);
  await assert.rejects(post('copy',{...options,audience:'external'}), /公开/);
  const exported = await post('export', options);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(exported.files[0]);
  assert.equal(workbook.worksheets[0].getCell('A2').value,'礼堂');
  assert.equal(workbook.worksheets[0].getCell('B2').value,'002');
  assert.equal(workbook.worksheets[0].getCell('C2').value,false);
  assert.equal(workbook.worksheets[0].getCell('C3').value,0);
  assert.deepEqual(workbook.getImage(0).buffer, photos[1]);
  const pasted = await post('load',{text:'型号\t分类\t图片描述\nXA1\t甲\t测试\nXA2\t乙\t测试'});
  const extra = await post('catalog-save',{token:pasted.token,confirmed:true});
  const page = await search('',{limit:2,offset:1});
  assert.equal(page.total,4);
  assert.deepEqual(page.rows.map(r=>r.title),['XA2','001']);
  const wfFile = path.join(root,'workflows/product-table/workflow.yaml');
  const wf = fs.readFileSync(wfFile,'utf8');
  fs.writeFileSync(wfFile,wf.replace('sensitiveKeywords: [','sensitiveKeywords: [型号, '));
  await assert.rejects(get('catalog-row',key),/新增的敏感列/);
  await assert.rejects(search('001'),/新增的敏感列/);
  fs.writeFileSync(wfFile,wf);
  const alias = path.join(root,'hardlink');
  fs.linkSync(path.join(dir,catalog.id+'.db'),alias);
  try { await assert.rejects(post('catalog-delete',{...ref,confirmed:true}),/链接/); }
  finally { fs.unlinkSync(alias); }
  saveWorkbenchConfig(root,{paths:{outputRoot:out+'-2'}});
  await assert.rejects(post('copy',options), {status:409});
  await assert.rejects(post('catalog-delete',{...ref,confirmed:true}), {status:409});
  assert.deepEqual((await get('catalog-list',{outputId:outputId(root,out+'-2')})).catalogs,[]);
  saveWorkbenchConfig(root,{paths:{outputRoot:out}});
  await assert.rejects(post('catalog-delete',ref),/确认/);
  await post('catalog-delete',{...ref,confirmed:true});
  await assert.rejects(get('catalog-row',key),{status:409});
  await assert.rejects(post('copy',options),{status:409});
  assert.deepEqual((await get('catalog-list')).catalogs,[extra.catalog]);
  assert.ok(fs.existsSync(exported.files[0]));
  const records = Array.from({length:50000}, (_,i)=>'ITEM-'+String(i+1).padStart(5,'0')+'\t测试系列\t'+i);
  const large = await post('load',{text:'型号\t系列\t数值\n'+records.join('\n')});
  const started = performance.now();
  const result = await post('catalog-save',{token:large.token,confirmed:true});
  const saved = performance.now();
  const scopeOnly = {catalogId:result.catalog.id};
  const last = await search('ITEM-50000',scopeOnly);
  const found = performance.now();
  assert.equal(last.total,1);
  assert.equal(last.rows[0].rowNumber,50001);
  const end = await search('',{...scopeOnly,offset:49998});
  assert.equal(end.total,50000);
  assert.equal(end.rows.length,2);
  assert.equal(end.rows.at(-1).title,'ITEM-50000');
  assert.ok(JSON.stringify(end).length<1024);
  const unfinished = post('catalog-save',{token:large.token,confirmed:true});
  await new Promise(resolve=>setImmediate(resolve));
  api.clear();
  await assert.rejects(unfinished,/取消/);
  assert.deepEqual(fs.readdirSync(dir).sort(),[extra.catalog.id+'.db',result.catalog.id+'.db'].sort());
  console.log('✓ 5 万行存入 '+Math.round(saved-started)+' 毫秒，查找末行 '+Math.round(found-saved)+' 毫秒。');
  console.log('✓ 产品资料中心通过分块原图、逐行检索、分级与数值还原、敏感列、跨目录隔离、取消、删除和重启选表导出。');
} finally {
  api.clear();
  assert.equal(path.dirname(fs.realpathSync(root)), parent);
  assert.ok(path.basename(root).startsWith('pmw-catalog-test-'));
  fs.rmSync(root, { recursive:true, force:true, maxRetries:3 });
}
