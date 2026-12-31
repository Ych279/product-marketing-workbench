import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { createCanvas } from '@napi-rs/canvas';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { requireOutputRoot } from '../core/config.mjs';
import { selection } from '../workflows/product-table/hierarchy.mjs';
import { createTableApi } from '../workflows/product-table/service.mjs';

const change = (rowId, columnId, value) => ({ rowId, columnId, value });
function limits() {
  const rows = Array.from({ length: 5000 }, (_, i) => ({ id:'r'+i, cells:{ k:'原文' } }));
  const table = { columns:[{ id:'k' }], rows };
  const edits = rows.map(r => change(r.id,'k','字'.repeat(200)));
  const select = list => selection(table, { columns:['k'], rowIds:rows.map(r=>r.id), audience:'internal', edits:list });
  assert.equal(select(edits).rows.at(-1).cells.k.length, 200);
  assert.throws(() => select([...edits, edits[0]]), /5000/);
  edits[0].value += '字';
  assert.throws(() => select(edits), /100 万/);
  assert.equal(rows[0].cells.k, '原文');
}

async function fixture(picture) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('测试系列');
  sheet.addRow(['型号','分类','数量','备注','产品图片','内部价格']);
  sheet.addRow(['A1','设备甲',7,'','',900]);
  sheet.addRow(['A2','设备乙',8,'待清空','',600]);
  sheet.addRow(['A3','设备甲',9,'未选中','',100]);
  sheet.getCell('C3').numFmt = '0000';
  sheet.addImage(book.addImage({buffer:picture,extension:'png'}),
    {tl:{col:4,row:1},ext:{width:60,height:40}});
  book.addWorksheet('其他系列').addRow(['型号','名称']);
  const bytes = await book.xlsx.writeBuffer();
  return { name:'虚构报价.xlsx', base64:Buffer.from(bytes).toString('base64') };
}

const parent = fs.realpathSync(os.tmpdir());
const tmp = fs.mkdtempSync(path.join(parent,'pmw-table-edits-'));
let api;
try {
  limits();
  const rootDir = prepareDesktopWorkspace({appRoot:path.resolve(import.meta.dirname,'..'),workspace:path.join(tmp,'workspace')});
  const outRoot = requireOutputRoot({rootDir,outRootOverride:path.join(tmp,'out')});
  api = createTableApi(rootDir, () => assert.fail('不应联网'));
  const post = (action, body) => api.handle('POST', action, body);
  const png = createCanvas(64,48).toBuffer('image/png');
  const table = await post('load',{files:[await fixture(png)],seriesMode:'plain'});
  const [first, second, unselected] = table.rows.map(r=>r.id);
  const [source, model, group, quantity, note, image, price] = table.columns.map(c=>c.id);
  assert.equal(source, 'sourceSheet');
  const columns = [model,group,quantity,note,image];
  const access = Object.fromEntries(columns.map(id=>[id,'public']));
  const base = { token:table.token, columns, rowIds:[second,first], titleColumn:model, levels:[group],
    audience:'external', access, showLevels:true, title:'修改示例', formats:['xlsx','csv'], manifest:true };
  const edits = [change(first,model,'A1-调整'),change(first,group,'改过的类别'),change(first,quantity,'0009'),
    change(first,note,'=2+3\n补填，文字✅'),change(second,note,''),change(first,image,'同图说明')];
  const copy = async opts => (await post('copy',{...base,...opts})).text;
  const original = await copy({});
  await assert.rejects(post('export',{...base,edits}),{code:'OUTPUT_PATH_REQUIRED'});
  const text = await copy({edits});
  assert.ok(text.includes('设备乙\tA2\t设备乙\t0008\t\t\r\n'));
  assert.ok(text.includes('设备甲\tA1-调整\t改过的类别\t0009\t"\'=2+3\n补填，文字✅"\t同图说明'));
  assert.doesNotMatch(text,/待清空|未选中|内部价格/);
  const compare = await copy({edits,compare:true});
  assert.match(compare,/^型号\tA2\tA1-调整\r\n一级分类\t设备乙\t设备甲\r\n/);
  assert.ok(compare.includes('数量\t0008\t0009'));
  assert.equal(await copy({}), original);
  for (const invalid of [null,{},[null],[edits[0],edits[0]], [{...edits[0],extra:'x'}],
    [change(unselected,note,'x')],[change(first,'level0','x')],[change(first,price,'x')],
    [change(first,'__proto__','x')],[change(first,note,'字'.repeat(32768))],
    ...[42,{},null,false,'\0','\x0b','\ud800','\uffff'].map(x => [change(first,note,x)])]) {
    await assert.rejects(copy({edits:invalid}), /成表|单元格|每格/);
  }
  await assert.rejects(copy({audience:'internal',columns:[source],edits:[change(first,source,'x')]}), /已选/);
  await assert.rejects(copy({columns:[price],access:{[price]:'public'},edits:[change(first,price,'x')]}), /公开/);
  await assert.rejects(post('export',{...base,outRoot,edits:[change(unselected,image,'x')]}), /已选/);
  assert.ok((await copy({edits:[change(first,note,'\t\n'+'字'.repeat(32765))]})).includes('字'.repeat(32765)));

  const output = await post('export',{...base,edits,outRoot,summary:true});
  const [xlsx,csv,manifest] = output.files;
  const result = new ExcelJS.Workbook();
  await result.xlsx.readFile(xlsx);
  const [sheet,summary] = result.worksheets;
  assert.equal(sheet.getCell('D2').value,8);
  assert.equal(sheet.getCell('D2').numFmt,'0000');
  assert.equal(sheet.getCell('D3').value,'0009');
  assert.equal(sheet.getCell('E2').value || '','');
  assert.equal(sheet.getCell('E3').value,edits[3].value);
  assert.equal(sheet.getCell('F3').value,'同图说明');
  assert.equal(summary.getCell('A3').value,'设备甲');
  const images = sheet.getImages();
  assert.equal(images.length,1);
  assert.equal(images[0].range.tl.nativeRow,2);
  assert.deepEqual(Buffer.from(result.getImage(images[0].imageId).buffer),png);
  assert.ok(fs.readFileSync(csv,'utf8').includes('"\'=2+3\n补填，文字✅"'));
  const {prompt} = await post('ai',{...base,edits,action:'prompt'});
  assert.match(prompt,/待清空/);
  const {presets} = await post('preset',{...base,edits,outRoot,action:'save',name:'测试预设'});
  const preset = path.join(rootDir,'data/table-schemas',presets[0].id+'.json');
  for (const data of [prompt, fs.readFileSync(preset,'utf8'), fs.readFileSync(manifest,'utf8'), JSON.stringify(output.history)]) {
    assert.doesNotMatch(data,/补填|同图说明|调整|改过的类别/);
  }
  assert.equal(await copy({edits:[]}), original);
  console.log('✓ 成表修改与补填、产品对比、分级和原图不变、复制与导出、权限与隐私、公式防护和修改上限。');
} finally {
  api?.clear();
  if (path.dirname(fs.realpathSync(tmp))===parent && path.basename(tmp).startsWith('pmw-table-edits-')) {
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}
