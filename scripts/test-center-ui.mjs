// Isolated end-to-end test, including a real server restart. --large uses
// only a synthetic compressed workbook. Never keeps that workbook or user data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../core/browser.mjs';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { startStudioServer } from '../core/studio/server.mjs';
import { createBatchApi } from '../core/studio/batch.mjs';
import { writeLargeTable } from './fixture-large-table.mjs';

const {values}=parseArgs({options:{large:{type:'boolean'},'out-root':{type:'string'}}});
const project=path.resolve(import.meta.dirname,'..');
const parent=fs.realpathSync(os.tmpdir());
const tmp=fs.mkdtempSync(path.join(parent,'pmw-center-'));
const rootDir=prepareDesktopWorkspace({appRoot:project,workspace:path.join(tmp,'工作空间')});
const errors=[];
let server, browser, page, screenshots;
const el=selector=>page.locator(selector);
const click=selector=>el(selector).click();
async function load() {
  const desktopSession=randomBytes(32).toString('hex');
  const studio=await startStudioServer({rootDir,desktopSession,port:0,autoCheck:false,fetchImpl:()=>{
    errors.push('Unexpected external request'); throw Error('Offline');
  }});
  server=studio.server;
  page=await browser.newPage({viewport:{width:1430,height:910}});
  page.setDefaultTimeout(17000);
  page.on('pageerror', err=>errors.push(err.message));
  page.on('response', r=>{ if(r.status()>=400) console.log(new URL(r.url()).pathname,r.status()); });
  page.on('dialog', d=>d.accept());
  await page.route('**/*',route=>{
    if (new URL(route.request().url()).origin!==studio.url) {errors.push('Unexpected network');return route.abort();}
    return route.continue({headers:{...route.request().headers(),'x-pmw-session':desktopSession}});
  });
  await page.goto(studio.url);
  await page.waitForFunction(()=>window.workbenchReady);
  await click('[data-view=center]');
}
async function capture(name) {
  if (!screenshots) return;
  await page.waitForLoadState('networkidle');
  await page.screenshot({path:path.join(screenshots,name+'.png'),style:'#toast{visibility:hidden}'});
}
try {
  const outputRoot=requireOutputRoot({rootDir,outRootOverride:path.join(rootDir,'output')});
  saveWorkbenchConfig(rootDir,{paths:{outputRoot}});
  if (values['out-root']) {
    const dir=requireOutputRoot({rootDir,outRootOverride:values['out-root']});
    fs.mkdirSync(dir,{recursive:true});
    screenshots=fs.mkdtempSync(path.join(dir,'center-ui-'));
    console.log('资料中心验收',screenshots);
  }
  const fixture=await writeLargeTable(path.join(rootDir,'模拟音响图册.xlsx'),values.large?520:26);
  browser=await chromium.launch({executablePath:requireLocalBrowser(),headless:true,args:['--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']});
  await load();
  await click('#pcStart');
  await el('#tableFile').setInputFiles(fixture.file,{timeout:120000});
  await el('#tableSaveCenter').waitFor({timeout:90000});
  await click('#tableSaveCenter');
  await el('#tsCenterName').fill('模拟音响图册');
  const start=Date.now();
  const saved=page.waitForResponse(r=>r.url().endsWith('/catalog-save'),{timeout:120000});
  await click('#tsCenterConfirm');
  const receipt=await (await saved).json();
  assert.equal(receipt.catalog?.rows,fixture.visibleRows,receipt.error);
  console.log('图册大小 MiB',Math.ceil(fixture.size/1024**2),'保存耗时 ms',Date.now()-start,receipt.catalog.rows,'行');
  await el('#pcDetails .pc-field').first().waitFor();
  await page.close();
  await new Promise(resolve=>server.close(resolve));
  server=null;
  fs.renameSync(fixture.file,fixture.file+'.offline');
  await load();
  await el('#pcDetails .pc-field').first().waitFor();
  await capture('产品资料中心');
  await click('#pcReuse summary');
  await click('#pcToggle');
  await click('#pcYes');
  await page.waitForFunction(()=>document.querySelector('#pcStats').textContent==='已关闭');
  await click('#pcToggle');
  await click('#pcYes');
  await page.waitForFunction(()=>document.querySelector('#pcStats').textContent.includes('已复用'));
  await click('#pcReuse summary');
  const last='LAB-'+String(fixture.images).padStart(4,'0');
  const query=async value=>{
    const response=page.waitForResponse(r=>r.url().endsWith('/catalog-search'));
    await el('#pcQuery').fill(value);
    return (await response).json();
  };
  assert.equal((await query('LAB-0003')).total,0);
  assert.equal((await query(last)).total,1);
  await el('#pcDetails .pc-field').first().waitFor();
  const result=await el('#pcDetails').innerText();
  assert.ok(result.includes(last)&&result.includes('模拟橙色音箱')&&!result.includes('HIDDEN'),result);
  assert.ok(await el('#pcDetails img').evaluate(async i=>{await i.decode();return !!i.naturalWidth;}));
  await el('#pcDetails .pc-field').filter({hasText:'系列'}).locator('input').uncheck();
  await click('#pcShop');
  await el('#sfApply').waitFor();
  assert.ok(!(await el('#sfFields').innerText()).includes('暖色'));
  assert.equal(await el('#sfName').inputValue(),last);
  assert.equal(await el('#sfPhotos img').count(),1);
  await click('#sfClose');
  await click('[data-view=center]');
  await click('#pcDaily');
  await el('#dailySelections [data-excerpt]').first().waitFor();
  assert.ok((await el('#dailySelections textarea').first().inputValue()).includes(last));
  assert.equal(await el('#dailySelections [data-photo]').count(),1);
  assert.ok(!await el('#dailyRights').isChecked());
  await capture('发文核对');
  await el('#dailyRights').check();
  await click('#dailyAddFiles');
  await el('#dailyRights').waitFor({state:'hidden'});
  await click('[data-view=center]');
  await click('#pcTable');
  await el('#tableCaption').filter({hasText:'产品资料中心'}).waitFor();
  assert.ok(await el('#tableSheets').isHidden());
  await click('#tableCenter');
  await click('#pcFlyer');
  await el('#sfApply').waitFor();
  assert.equal(await el('#sfName').inputValue(),last);
  assert.equal(await el('#sfPhotos img').evaluate(async img=>{await img.decode();return img.naturalWidth;}),1200);
  await capture('彩页取用原图');
  await click('#sfApply');
  await el('#sheetFill').waitFor({state:'hidden'});
  const images=path.join(rootDir,'products',last,'images');
  const original=fs.readdirSync(images).find(f=>f.endsWith('.png'));
  assert.equal(fs.statSync(path.join(images,original)).size,fixture.imageSizes[1]);
  await click('#btnSaveSpecForm');
  await el('#subpane-preview.is-active').waitFor();
  assert.ok(fs.readFileSync(path.join(path.dirname(images),'spec.yaml'),'utf8').includes(last));
  const {checkpoint}=createBatchApi(rootDir).handle('POST','create',{
    config:{workflowId:'ecommerce-detail',outRoot:outputRoot},dirs:[path.dirname(images)],
  });
  await click('[data-view=center]');
  await click('#pcWork summary');
  await el('#pcTask0').waitFor();
  await capture('继续批量任务');
  await click('#pcTask0');
  await el('#batchHistory').waitFor();
  assert.equal(await el('#batchHistory').inputValue(),checkpoint.id);
  await click('#batchClose');
  await click('[data-view=center]');
  await click('#pcRemove');
  await page.keyboard.press('Escape');
  assert.ok(await el('#pcRows .pc-record').count());
  await click('#pcRemove');
  await click('#pcYes');
  await el('#pcStart').waitFor();
  await click('[data-view=table]');
  assert.ok(await el('#tableDesk').isHidden());
  assert.ok(fs.existsSync(path.join(images,original)));
  assert.deepEqual(errors,[]);
  console.log('✓ 大表保存、重启检索、同行原图、AI 管理、彩页、电商、发文确认、重新选表及移除保护通过。');
} catch (err) {
  if(page && !page.isClosed()){
    console.log(errors,await el('body').innerText().then(s=>s.slice(-600)).catch(()=>''));
    await capture('失败定位').catch(()=>{});
  }
  throw err;
} finally {
  await browser?.close();
  if (server) await new Promise(resolve=>server.close(resolve));
  const dir=fs.realpathSync(tmp);
  assert.equal(path.dirname(dir),parent);
  assert.ok(path.basename(dir).startsWith('pmw-center-'));
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:300});
}
