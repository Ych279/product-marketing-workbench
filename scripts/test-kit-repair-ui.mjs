// Isolated Studio session, real HTTP service and entirely synthetic photos.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../core/browser.mjs';
import { requireOutputRoot,saveWorkbenchConfig } from '../core/config.mjs';
import { demoFiles } from '../core/release-check.mjs';
import { startStudioServer } from '../core/studio/server.mjs';
import { openRepair,readRepair } from '../core/mcp/photo-repair.mjs';
import { conferencePhoto } from './fixture-conference.mjs';

const {values}=parseArgs({options:{'out-root':{type:'string'}}});
const source=path.resolve(import.meta.dirname,'..');
const parent=fs.realpathSync(path.join(source,'node_modules'));
const rootDir=fs.mkdtempSync(path.join(parent,'.workbench-review-ui-'));
let server,browser;
try {
  const out=requireOutputRoot({rootDir,outRootOverride:values['out-root'] ?? path.join(rootDir,'test')});
  fs.mkdirSync(out,{recursive:true});
  const outputRoot=fs.mkdtempSync(path.join(out,'副本审核-'));
  if (values['out-root']) console.log('副本审核截图',outputRoot);
  for (const file of ['core','workflows','packs','package.json','.gitignore','workbench.config.example.json',...demoFiles]) {
    fs.cpSync(path.join(source,file),path.join(rootDir,file),{recursive:true});
  }
  saveWorkbenchConfig(rootDir,{paths:{outputRoot}});
  const studio=await startStudioServer({rootDir,port:0,autoCheck:false});
  server=studio.server;
  const calls=[],errors=[];
  browser=await chromium.launch({executablePath:requireLocalBrowser(),headless:true});
  const page=await browser.newPage({viewport:{width:1366,height:910}});
  page.setDefaultTimeout(10000);
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',route=>{
    const req=route.request();
    const {origin,pathname}=new URL(req.url());
    if (origin!==studio.url) { errors.push('Unexpected outbound request');return route.abort(); }
    if (req.method()==='POST' && pathname==='/api/pdp/photo-repairs') calls.push(req.postDataJSON());
    return route.continue();
  });
  const el=s=>page.locator(s);
  const click=s=>el(s).click();
  const status=match=>el('#krStatus').filter({hasText:match}).waitFor();
  const task=id=>el('#krTask').selectOption(id);
  const approved=()=>calls.filter(j=>j.action==='approve');
  await page.goto(studio.url);
  await page.waitForFunction(()=>window.workbenchReady);
  await click('[data-view=ecom]');
  await click('#externalMode');
  await click('#mcpShopKit');
  assert.equal(calls.length,0);
  await click('#kitReviewRepairs');
  await status('暂无修复任务');
  assert.equal(calls.length,1);
  assert.equal(calls[0].action,'list');
  const photo=kind=>conferencePhoto(kind,{white:true});
  const chair=photo('chair');
  const first=await openRepair(rootDir,[{asset:'I1',bytes:chair},{asset:'I3',bytes:photo('speaker')}]);
  const second=await openRepair(rootDir,[{asset:'I8',bytes:photo('host')}]);
  const repaired=(entry,num)=>path.join(entry.dir,entry.jobs[num].filename);
  fs.writeFileSync(repaired(first,0),conferencePhoto('chair'));
  fs.writeFileSync(repaired(first,1),conferencePhoto('speaker'));
  await click('#krRefresh');
  await status('选择任务');
  await task(second.id);
  await status('尚未就绪');
  assert.ok(await el('#krReview').isHidden());
  await task(first.id);
  await status('已查看 1 / 2');
  assert.equal(await el('#krAsset option').filter({hasText:'已查看'}).count(),1);
  assert.ok(await el('#krApprove').isDisabled() && await el('#krConsent').isDisabled());
  assert.equal(await el('.kr-image img').count(),2);
  await el('#krZoom').selectOption('2');
  assert.ok(await el('.kr-image').first().evaluate(n=>n.scrollWidth>n.clientWidth*1.8));
  await el('.kr-image').first().evaluate(n=>{ n.scrollLeft=30; });
  await page.waitForFunction(()=>Math.abs(document.querySelectorAll('.kr-image')[1].scrollLeft-30)<=1);
  await click('#krNext');
  await status('已查看 2 / 2');
  assert.equal(await el('#krAsset option').filter({hasText:'已查看'}).count(),2);
  assert.equal(await el('#krZoom').inputValue(),'1');
  assert.ok(await el('#krApprove').isDisabled());
  for (const width of [1366,480]) {
    await page.setViewportSize({width,height:910});
    assert.ok(await el('#kitRepairDialog').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    if (values['out-root']) await el('#kitRepairDialog').screenshot({path:path.join(outputRoot,'审核-'+width+'.png')});
  }
  await el('#krConsent').check();
  assert.ok(await el('#krApprove').isEnabled());
  await click('#krPrevious');
  await status('已查看 2 / 2');
  assert.ok(!(await el('#krConsent').isChecked()));
  await el('#krConsent').check();
  await task(second.id);
  await status('尚未就绪');
  assert.ok(!(await el('#krConsent').isChecked()));
  await click('#krClose');
  assert.equal(approved().length,0);
  assert.equal((await readRepair(rootDir,first.id)).approved,false);
  await click('#kitReviewRepairs');
  await status('选择任务');
  await task(first.id);
  await status('已查看 1 / 2');
  await click('#krNext');
  await status('已查看 2 / 2');
  await el('#krConsent').check();
  fs.writeFileSync(repaired(first,0),chair);
  await click('#krApprove');
  await status('重新核对');
  assert.equal((await readRepair(rootDir,first.id)).approved,false);
  assert.ok(await el('#krApprove').isDisabled());
  await click('#krRefresh');
  await status('选择任务');
  await task(first.id);
  await status('已查看 1 / 2');
  await click('#krNext');
  await status('已查看 2 / 2');
  await el('#krConsent').check();
  await click('#krApprove');
  await status('已确认使用');
  assert.equal(approved().length,2);
  const {approved:done,jobs}=await readRepair(rootDir,first.id);
  assert.equal(done,true);
  assert.deepEqual(approved()[1],{action:'approve',outputId:calls[0].outputId,id:first.id,
    digests:jobs.map(({asset,digest,sourceDigest})=>({asset,digest,sourceDigest}))});
  assert.deepEqual(jobs[0].originalBytes,chair);
  await click('#krRefresh');
  await status('选择任务');
  await task(first.id);
  await status('已确认');
  assert.ok(await el('#krApprove').isDisabled() && await el('#krConsent').isDisabled());
  await click('#krClose');
  assert.deepEqual(errors,[]);
  console.log('✓ 修复副本本机审核通过逐图查看、同步缩放、关闭取消、换图重置、拒绝变化和明确确认。');
} finally {
  await browser?.close();
  if (server) await new Promise(resolve=>server.close(resolve));
  if (path.dirname(fs.realpathSync(rootDir))===parent && path.basename(rootDir).startsWith('.workbench-review-ui-')) {
    fs.rmSync(rootDir,{recursive:true,force:true});
  }
}
