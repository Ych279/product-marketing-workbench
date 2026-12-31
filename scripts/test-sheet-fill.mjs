// Local workbook -> native editor draft -> saved YAML -> both rendering workflows.
// Without --out-root, run an isolated regression only and do not export images.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createCanvas,loadImage } from '@napi-rs/canvas';
import ExcelJS from 'exceljs';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../core/browser.mjs';
import { requireOutputRoot,saveWorkbenchConfig } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { startStudioServer } from '../core/studio/server.mjs';

const {values}=parseArgs({options:{'out-root':{type:'string'}}});
const project=path.resolve(import.meta.dirname,'..');
const example='DEMO-S2';
const reply={tag:'桌面音箱',title:'小桌面，留一处给音乐',description:'深灰色音箱适合桌面摆放。'};
async function makeExcel() {
  const book=new ExcelJS.Workbook();
  const sheet=book.addWorksheet('产品清单');
  sheet.addRows([['型号','产品名称','产品图','细节图','品牌','卖点','颜色','连接方式','材质','产品尺寸','内部成本'],
    ['DEMO-A1','另一款产品','','','样例','测试','琥珀色','有线','木材','小号','880.57'],
    [example,'桌面音箱','','','示例声学','适合桌面摆放','深灰色','有线','织物面网','145 × 98 × 90 mm','664.89']]);
  sheet.getColumn(3).width=20;
  sheet.getColumn(4).width=20;
  for (const [row,col,file] of [[1,2,'amber'],[2,2,'pair'],[2,3,'slate']]) {
    sheet.getRow(row+1).height=65;
    const image=await loadImage(fs.readFileSync(path.join(project,'products/studio-demo/images',file+'.svg')));
    const canvas=createCanvas(1440,900);
    canvas.getContext('2d').drawImage(image,0,0,1440,900);
    const id=book.addImage({buffer:canvas.toBuffer('image/png'),extension:'png'});
    sheet.addImage(id,{tl:{row,col},ext:{width:120,height:75}});
  }
  book.addWorksheet('说明').addRow(['请看产品清单']);
  return {name:'虚构样表.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer:Buffer.from(await book.xlsx.writeBuffer())};
}

const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pmw-excel-ui-'));
const desktopSession=randomBytes(32).toString('hex');
const calls=[],errors=[];
let server,browser,url,page;
try {
  const rootDir=prepareDesktopWorkspace({appRoot:project,workspace:path.join(tmp,'样本')});
  const outputRoot=requireOutputRoot({rootDir,outRootOverride:values['out-root']?path.resolve(values['out-root']):path.join(tmp,'隔离测试')});
  const model={provider:'openai-compatible',model:'mock-v1',baseUrl:'https://mock.invalid/v1',apiKey:'example-only'};
  saveWorkbenchConfig(rootDir,{paths:{outputRoot},ai:{text:model}});
  ({server,url}=await startStudioServer({rootDir,desktopSession,port:0,autoCheck:false,fetchImpl:async (endpoint,options)=>{
    assert.equal(endpoint,'https://mock.invalid/v1/chat/completions');
    calls.push(options.body);
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(reply)}}]});
  }}));
  const excel=await makeExcel();
  browser=await chromium.launch({executablePath:requireLocalBrowser(),headless:true});
  page=await browser.newPage({viewport:{width:1420,height:880}});
  page.setDefaultTimeout(8500);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>d.accept());
  await page.addInitScript(() => {
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{window.copied=value;}}});
  });
  await page.route('**/*',route=>{
    if (new URL(route.request().url()).origin!==url) {errors.push('unexpected network');return route.abort();}
    return route.continue({headers:{...route.request().headers(),'x-pmw-session':desktopSession}});
  });
  const el=s=>page.locator(s);
  const click=s=>el(s).click();
  const ready=()=>el('#sheetFill[aria-busy=false] #sfReview').waitFor();
  const open=async s=>{
    await click(s);
    await el('#sfFile').setInputFiles(excel);
    await ready();
  };
  await page.goto(url);
  await page.waitForFunction(()=>window.workbenchReady);
  await click('[data-view=settings]');
  assert.equal(await el('#aiTextState').innerText(),'已配置');
  assert.equal(await el('#aiVisionState').innerText(),'未配置');
  assert.equal(await el('#aiTextKey').inputValue(),'');
  await el('#aiVisionKey').fill('unsaved-vision-credential');
  await click('[data-view=mcp]');
  await click('#btnCopyMcp');
  const launch=await page.evaluate(()=>window.copied);
  assert.ok(JSON.parse(launch).mcpServers['product-marketing-workbench']);
  assert.doesNotMatch(launch,/example-only|mock-v1|mock\.invalid|unsaved-vision-credential|apiKey/i);
  await click('#mcpPdp');
  assert.ok(!await el('#btnRunPdp').isVisible());
  await click('#copyAiDesign');
  const instruction=await page.evaluate(()=>window.copied);
  assert.match(instruction,/workbench_run_pdp/);
  assert.doesNotMatch(instruction,/example-only|mock-v1|mock\.invalid|unsaved-vision-credential|apiKey/i);
  await click('[data-view=settings]');
  assert.equal(await el('#aiVisionKey').inputValue(),'unsaved-vision-credential');
  await el('#aiVisionKey').fill('');
  await click('[data-view=pdp]');
  await click('#localMode');
  await click('#editOutput');
  await open('#openSheetFill');
  assert.equal(await el('#sfAi').innerText(),'内置 AI 起草首屏');
  assert.ok(await el('#sfAi').isEnabled());
  assert.equal(calls.length,0);
  assert.equal(await el('#sfProduct option').count(),2);
  assert.equal(await el('#sfPhotos img').count(),1);
  await el('#sfSheet').selectOption('说明');
  await el('#sfWarnings').waitFor();
  await el('#sfSheet').selectOption('产品清单');
  await ready();
  await el('#sfSearch').fill('S2');
  await ready();
  assert.equal(await el('#sfName').inputValue(),example);
  assert.equal(await el('#sfPhotos img').count(),2);
  assert.doesNotMatch(await el('#sfFields').innerText(),/成本|664\.89|琥珀色/);
  await el('#sfPhotos img').nth(1).click();
  await page.waitForFunction(()=>[...document.querySelectorAll('#sfPhotos img')].every(i=>i.naturalWidth===1440));
  const omit=el('#sfFields label').filter({hasText:'织物面网'}).locator('input');
  await omit.uncheck();
  await ready();
  if (values['out-root']) {
    const screenshot=path.join(fs.mkdtempSync(path.join(outputRoot,'Excel验收-')),'填入预览.png');
    await page.screenshot({path:screenshot});
    console.log('界面',screenshot);
  }
  await click('#sfAi');
  await el('#sfConsent').waitFor();
  const prompt=await el('#sfPrompt').innerText();
  assert.match(prompt,/详情彩页/);
  assert.doesNotMatch(prompt,/织物面网|成本|664\.89|琥珀色|另一款产品|虚构样表/);
  assert.equal(calls.length,0);
  await click('#sfSend');
  await ready();
  assert.equal(calls.length,1);
  assert.doesNotMatch(calls[0],/织物面网|664\.89|data:image|\.xlsx|DEMO-A1/);
  assert.equal(await el('#sfHeadline').innerText(),reply.title);
  await click('#sfAi');
  await click('#sfReuse');
  await ready();
  assert.match(await el('#sfAiInfo').innerText(),/复用/);
  assert.equal(calls.length,1);
  await el('#sfRemember').check();
  await click('#sfApply');
  await el('#unsavedProduct').waitFor();
  assert.equal(await el('#edHeroTitle').inputValue(),reply.title);
  assert.equal(await el('#edMetaModel').inputValue(),example);
  assert.match(await el('#edHeroImage').inputValue(),/^excel-.*\.png$/);
  const specTable=await el('#edSpecSheetFile').inputValue();
  assert.match(specTable,/^tables\/excel-specs-.*\.csv$/);
  const dir=path.join(rootDir,'products',example);
  const yaml=()=>fs.readFileSync(path.join(dir,'spec.yaml'),'utf8');
  assert.doesNotMatch(yaml(),/小桌面|excel-/);
  assert.doesNotMatch(fs.readFileSync(path.join(dir,specTable),'utf8'),/织物面网|664\.89/);
  await click('#externalMode');
  assert.ok(!await el('#previewDraft').isVisible() && !await el('#editorSheetFill').isVisible());
  await click('#copyAiDesign');
  const copied=await page.evaluate(()=>window.copied);
  for (const privateText of [example,reply.title,rootDir,'example-only','mock-v1']) assert.ok(!copied.includes(privateText));
  assert.equal(calls.length,1);
  await click('#localMode');
  await click('#backToDraft');
  await el('#unsavedProduct').waitFor();
  assert.equal(await el('#edHeroTitle').inputValue(),reply.title);
  assert.equal(await el('#edSpecSheetFile').inputValue(),specTable);
  await click('#btnSaveSpecForm');
  await el('#subpane-preview.is-active').waitFor();
  assert.match(yaml(),/小桌面/);
  if (values['out-root']) {
    for (const setup of [{workflowId:'pdp-generator',template:'catalog-clean'},{workflowId:'ecommerce-detail',preset:'jd-pc-png'}]) {
      const res=await fetch(url+'/api/pdp/run',{method:'POST',headers:{'content-type':'application/json','x-pmw-session':desktopSession},
        body:JSON.stringify({...setup,sku:example,outRoot:outputRoot,scale:2,format:'png'})});
      const data=await res.json();
      assert.equal(res.status,200,data.error);
      assert.ok(data.sliceReport[0].width>=1500);
      const html=fs.readFileSync(data.htmlPath,'utf8');
      assert.ok(html.includes(reply.title) && html.includes('145 × 98 × 90 mm'));
      assert.doesNotMatch(html,/664\.89|织物面网|另一款产品/);
      console.log('验收样图',path.join(data.outDir,data.sliceReport[0].file));
    }
  }
  await click('[data-view=ecom]');
  await click('[data-subtab=editor]');
  await el('#edHeroTitle').fill('保留手动标题');
  await click('#editorSheetFill');
  await click('#sfResume');
  await ready();
  assert.equal(await el('#sfDest').inputValue(),'current');
  assert.equal(await el('#sfPhotos img').count(),2);
  await click('#sfAi');
  await el('#sfConsent').waitFor();
  assert.match(await el('#sfPrompt').innerText(),/电商详情页/);
  await click('#sfBack');
  await el('#sfRemember').uncheck();
  await click('#sfApply');
  await el('#sheetFill').waitFor({state:'hidden'});
  assert.equal(await el('#edHeroTitle').inputValue(),'保留手动标题');
  assert.equal(await el('#edSpecSheetFile').inputValue(),specTable);
  assert.match(yaml(),/小桌面/);
  await click('#editorSheetFill');
  assert.equal(await el('#sfResume').isVisible(),false);
  await el('#sfFile').setInputFiles(excel);
  await ready();
  await el('#sfReplace').check();
  await click('#sfApply');
  await el('#sheetFill').waitFor({state:'hidden'});
  assert.equal(await el('#edHeroTitle').inputValue(),'桌面音箱');
  assert.equal(calls.length,1);
  assert.deepEqual(errors,[]);
  console.log('✓ Excel 界面通过：按型号选同行图文、切换主图、按字段确认 AI、另存产品、两类详情工作流、保留和替换草稿。');
} catch (err) {
  if (page) console.error(await page.locator('#sfMessage').textContent({timeout:500}).catch(()=>''),errors);
  throw err;
} finally {
  await browser?.close();
  if (server) await new Promise(resolve=>server.close(resolve));
  fs.rmSync(tmp,{recursive:true,force:true});
}
