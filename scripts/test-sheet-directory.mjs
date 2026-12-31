import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../core/browser.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { startStudioServer } from '../core/studio/server.mjs';
import { speaker } from './fixture-large-table.mjs';

const { values } = parseArgs({options:{'out-root':{type:'string'},large:{type:'boolean'}}});
const appRoot = path.resolve(import.meta.dirname, '..');
const parent = fs.realpathSync(os.tmpdir());
const tmp = fs.mkdtempSync(path.join(parent,'pmw-directory-'));
const pictures = [speaker('#305e99'),speaker('#d87b25')];
const names = ['6.模拟会议音箱','7.模拟无线音箱','8.模拟全频音箱','9.模拟吸顶音箱','10.模拟户外音箱'];
const fields = ['序号','产品名称','品牌','型号','产品参数','招标参数','配单说明','产品图片','市场报价','电话报价','备注'];
const headers = ['序号','产品系列','备注','日期'];
async function fixture(large) {
  const book = new ExcelJS.Workbook();
  const index = book.addWorksheet('目录');
  index.getRow(4).values = headers;
  for (let i=0; i<19; i++) index.addRow([i+1,'系列索引 '+(i+1)]);
  const count = large ? Math.ceil((values.large ? 520 : 26)*1024**2/Math.min(...pictures.map(p=>p.length))) : 7;
  const tabs = names.map((name,i)=>{
    const s = book.addWorksheet(name);
    const header = i === 1 ? 2 : 4;
    s.getRow(header).values = fields;
    s.getCell('A'+(header+1)).value='合并标题';
    s.mergeCells('A'+(header+1)+':K'+(header+1));
    s.getCell('A'+(header+2)).value='一、讨论系统';
    s.mergeCells('A'+(header+2)+':H'+(header+2));
    s.mergeCells('I'+(header+2)+':K'+(header+2));
    return s;
  });
  book.addWorksheet('隐藏条目',{state:'hidden'}).addRows([fields,[1,'不可见']]);
  for (let i=0; i<count; i++) {
    const tab = i<3 ? 0 : 1+(i-3)%(tabs.length-1);
    const sku = 'LAB-'+(101+i);
    const row = tabs[tab].addRow([i+1,i===0?'桌面会议音箱':'模拟音箱 '+(i+1),'示例品牌',i===1?'LAB-\n102':sku,
      '额定功率 '+(50+i)+' W\n阻抗 8 Ω','招标项 '+(i+1),'单只装','',1200+i,985+i,'样品 '+(i+1),'备注附列']);
    const id = book.addImage({buffer:Buffer.alloc(1),extension:'png'});
    tabs[tab].addImage(id,{tl:{row:row.number-1,col:7},ext:{width:120,height:80}});
  }
  tabs[0].addRow(fields);
  tabs[0].addRow(['合计','','','','','','','',99999]);
  const zip = await JSZip.loadAsync(await book.xlsx.writeBuffer());
  for (let i=0; i<count; i++) zip.file('xl/media/image'+(i+1)+'.png',pictures[i%2],{compression:'STORE'});
  const file = path.join(tmp,large?'模拟系列报价.xlsx':'测试样表.xlsx');
  await pipeline(zip.generateNodeStream({compression:'DEFLATE'}),fs.createWriteStream(file,{flags:'wx'}));
  return { file, count, size:fs.statSync(file).size };
}

let browser, server, shots;
try {
  const rootDir = prepareDesktopWorkspace({appRoot,workspace:path.join(tmp,'workspace')});
  const outputRoot = requireOutputRoot({rootDir,outRootOverride:path.join(tmp,'output')});
  saveWorkbenchConfig(rootDir,{paths:{outputRoot}});
  if (values['out-root']) {
    const out = requireOutputRoot({rootDir,outRootOverride:values['out-root']});
    fs.mkdirSync(out,{recursive:true});
    shots = fs.mkdtempSync(path.join(out,'series-tree-'));
    console.log(shots);
  }
  const errors = [];
  const desktopSession = randomBytes(32).toString('hex');
  const studio = await startStudioServer({rootDir,port:0,autoCheck:false,desktopSession,fetchImpl:()=>{throw Error('offline');}});
  server = studio.server;
  browser = await chromium.launch({executablePath:requireLocalBrowser(),headless:true,args:['--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']});
  const page = await browser.newPage({viewport:{width:1560,height:985}});
  await page.route('**/*',route=>new URL(route.request().url()).origin===studio.url ?
    route.continue({headers:{...route.request().headers(),'x-pmw-session':desktopSession}}) : route.abort());
  const ui = selector => page.locator(selector);
  const snap = async name => {
    if (shots) await page.screenshot({path:path.join(shots,name+'.png'),style:'#toast{visibility:hidden}'});
  };
  const response = action => page.waitForResponse(r=>r.url()===studio.url+'/api/table/'+action,{timeout:150000}).then(r=>r.json());
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',dialog=>dialog.accept());
  await page.goto(studio.url);
  await page.waitForFunction(()=>window.workbenchReady);
  await ui('[data-view=table]').click();
  const small = await fixture(false);
  const large = await fixture(true);
  assert.ok(small.size<24*1024**2 && large.size>24*1024**2);
  for (const data of [small,large]) {
    const ready = response(data===small?'load':'finish');
    const t = performance.now();
    await ui('#tableFile').setInputFiles(data.file,{timeout:120000});
    const table = await ready;
    assert.ok(table.seriesTree, JSON.stringify(table.chooseSheet || table.error));
    assert.deepEqual(table.sheetNames,names);
    assert.deepEqual(table.directorySheets,['目录']);
    assert.deepEqual(table.levels,['sourceSheet']);
    assert.equal(table.rows.length,data.count);
    assert.equal(table.rows[0].rowNumber,7);
    assert.equal(table.headerRows[names[1]],2);
    assert.deepEqual(table.columns.filter(c=>c.sensitive).map(c=>c.name),['市场报价','电话报价']);
    assert.equal(table.columns.find(c=>c.name==='第 12 列').access,'internal');
    await ui('#tableCaption').filter({hasText:path.basename(data.file)}).waitFor();
    assert.match(await ui('#tableCaption').innerText(),/5 个系列.*已跳过 1 张目录页/);
    assert.equal(await ui('#tableTree .ts-group').count(),names.length);
    assert.doesNotMatch(await ui('#tableTree').innerText(),/合并标题|不可见|合计|系列索引/);
    console.log(data.size,'字节',table.rows.length,'款',Math.round(performance.now()-t),'ms');
    if (data===large) break;
    await ui('#tableSheets').click();
    assert.equal(await ui('[data-ts-sheet]:checked').count(),names.length);
    await ui('#tsSheetMode').selectOption('plain');
    await ui('#tsSheetsAll').check();
    await ui('#tsSheetsAll').uncheck();
    await ui('[data-ts-sheet="0"]').check();
    await ui('#tsHeaderRow').fill('4');
    await ui('#tsReparse').click();
    await ui('#tableCaption').filter({hasText:'19 行'}).waitFor();
    assert.equal(await ui('[data-ts-expand]').count(),0);
    await ui('#tableSheets').click();
    await ui('#tsDetectSeries').click();
    await ui('#tableCaption').filter({hasText:'5 个系列'}).waitFor();
    await ui('#tableReplace').click();
  }

  const search = ui('#tableSearch');
  await search.fill('LAB-102');
  assert.equal(await ui('[data-ts-row]').count(),1);
  await search.fill('');
  const first = 's2r7', second = 's3r5';
  const expand = id=>ui('[data-ts-expand="'+id+'"]');
  const block = id=>ui('[data-ts-fields="'+id+'"]');
  const select = id=>ui('[data-ts-row="'+id+'"]');
  const photo = async (id,blue) => {
    const img = block(id).locator('img');
    await img.scrollIntoViewIfNeeded();
    assert.equal(await img.evaluate(async el=>{
      await el.decode();
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.drawImage(el,0,0,100,100);
      const [r,,b] = ctx.getImageData(35,12,1,1).data;
      return b>r;
    }),blue);
  };
  await select(first).check();
  await ui('[data-ts-fold="1"]').click();
  await select(second).check();
  await ui('[data-ts-fold="1"]').click();
  await snap('01-按系列选产品');
  await expand(first).click();
  assert.equal(await block(first).locator('dd').count(),12);
  assert.match(await block(first).innerText(),/额定功率 50 W[\s\S]*1200[\s\S]*985[\s\S]*备注附列/);
  await photo(first,true);
  await snap('02-展开查看字段');
  if (shots) {
    const size = page.viewportSize();
    await page.setViewportSize({width:1920,height:1430});
    await ui('#tableTree').evaluate(el=>{el.scrollTop=0;});
    await ui('#tableRoot').screenshot({path:path.join(shots,'三级目录示例.png')});
    await page.setViewportSize(size);
  }
  await expand(first).click();
  await ui('[data-ts-fold="1"]').click();
  await expand(second).click();
  await photo(second,false);
  assert.match(await block(second).innerText(),/额定功率 53 W[\s\S]*1203[\s\S]*988/);
  await ui('#tableExport').click();
  await ui('#tsAcknowledge').check();
  const exported = response('export');
  await ui('#tableExportGo').click();
  const output = await exported;
  assert.ok(output.files?.length,output.error);
  const result = new ExcelJS.Workbook();
  await result.xlsx.readFile(output.files[0]);
  const sheet = result.worksheets[0];
  assert.equal(sheet.rowCount,3);
  assert.doesNotMatch(JSON.stringify(sheet.getRow(1).values),/报价|来源工作表|第 12 列/);
  assert.equal(sheet.getImages().length,2);
  for (const [i,ref] of sheet.getImages().entries()) {
    assert.equal(ref.range.tl.nativeRow, i+1);
    assert.equal(sheet.getCell(i+2,4).value,i?'LAB-104':'LAB-101');
    assert.ok(Buffer.from(result.getImage(ref.imageId).buffer).equals(pictures[i]));
  }
  await ui('#tsDialogBody [data-ts-close]').click();
  await ui('#tableSheets').click();
  await snap('03-核对目录和表头');
  await ui('#tableDialog .ts-titlebar [data-ts-close]').click();
  await ui('#tableSaveCenter').click();
  const save = response('catalog-save');
  await ui('#tsCenterConfirm').click();
  const receipt = await save;
  assert.equal(receipt.catalog?.rows,large.count,receipt.error);
  await ui('#pcDetails .pc-field').first().waitFor();
  const reopen = response('catalog-open');
  await ui('#pcTable').click();
  const restored = await reopen;
  assert.ok(restored.seriesTree);
  assert.deepEqual(restored.levels,['sourceSheet']);
  assert.equal(restored.sheetColumns[names[0]].length,12);
  assert.deepEqual(restored.sheets,names);
  await ui('#tableCaption').filter({hasText:'产品资料中心'}).waitFor();
  await expand(first).click();
  await photo(first,true);
  await ui('#tableAudience').selectOption('external');
  assert.doesNotMatch(await block(first).innerText(),/1200|985/);
  assert.equal(await block(first).locator('img').count(),0);
  // A small workbook with a recognisable index but private header vocabulary
  // should let the user select its sheet without losing the previous table.
  const custom = new ExcelJS.Workbook();
  custom.addWorksheet('目录').addRows([headers,[1,'特殊明细']]);
  custom.addWorksheet('特殊明细').addRows([['订货号','箱规'],['CUSTOM-01','单箱']]);
  await ui('#tableFile').setInputFiles({name:'特殊表头.xlsx',mimeType:'application/octet-stream',
    buffer:Buffer.from(await custom.xlsx.writeBuffer())});
  await ui('#tsRetrySheet').waitFor();
  assert.match(await ui('#tableCaption').innerText(),/产品资料中心/);
  await ui('#tsRetrySheet').selectOption({label:'特殊明细'});
  await ui('#tsRetry').click();
  await ui('#tableCaption').filter({hasText:'特殊表头.xlsx'}).waitFor();
  await ui('#tableSheets').click();
  await ui('#tsSheetMode').selectOption('series');
  await ui('#tsReparse').click();
  await ui('#tableCaption').filter({hasText:'1 个系列'}).waitFor();
  await ui('[data-ts-expand]').click();
  assert.match(await ui('[data-ts-fields]').innerText(),/CUSTOM-01[\s\S]*单箱/);
  assert.deepEqual(errors,[]);
  console.log('✓ 目录、系列、产品、同行字段与原图、公开限制、跨系列导出和资料中心重开通过。');
} finally {
  await browser?.close();
  server?.close();
  if (path.dirname(fs.realpathSync(tmp))===parent && path.basename(tmp).startsWith('pmw-directory-')) {
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}
