import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../core/browser.mjs';
import { saveWorkbenchConfig, requireOutputRoot } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { startStudioServer } from '../core/studio/server.mjs';
import { mixedKit } from './fixture-kit-mixed.mjs';

const appRoot=path.resolve(import.meta.dirname,'..');
const {values}=parseArgs({options:{'out-root':{type:'string'}}});
const parent=requireOutputRoot({rootDir:appRoot,outRootOverride:values['out-root'] || os.tmpdir()});
fs.mkdirSync(parent,{recursive:true});
const tmp=fs.mkdtempSync(path.join(fs.realpathSync(parent),'listing-ui-'));
let studio,browser,page,calls=0;
try {
  const rootDir=prepareDesktopWorkspace({appRoot,workspace:path.join(tmp,'workspace')});
  const dir=path.join(rootDir,'products','LAB-A');
  fs.mkdirSync(path.join(dir,'images'),{recursive:true});
  const fixture=await mixedKit();
  for (const id of ['processor','rear']) fs.writeFileSync(path.join(dir,'images',id+'.jpg'),fixture.assets.find(a=>a.id===id).bytes);
  fs.writeFileSync(path.join(dir,'spec.yaml'),JSON.stringify({
    meta:{brand:'测试品牌',model:'LAB-A',title:'数字音频处理器'},
    sections:[{type:'hero',image:'processor.jpg',title:'数字音频处理器'},
      {type:'spec_sheet',groups:[{title:'音频接口',rows:[{label:'输入通道',value:'8 路'}]}]}],
  }));
  const outputRoot=path.join(tmp,'exports');
  saveWorkbenchConfig(rootDir,{paths:{outputRoot},ai:{text:{provider:'openai-compatible',baseUrl:'https://model.invalid/v1',model:'test-writer',apiKey:'fictional-secret'}}});
  const desktopSession=randomBytes(32).toString('hex');
  studio=await startStudioServer({rootDir,port:0,desktopSession,fetchImpl:async url=>{
    assert.equal(url,'https://model.invalid/v1/chat/completions');
    calls++;
    const answer={fields:{title:'数字音频处理器',category:'音响设备',description:'音频信号处理'},plan:{visual:{
      main:[{layout:'hero',title:'数字音频处理器',scene:'meeting'},{layout:'focus',title:'背面接口',images:['I2']},
        {layout:'metrics',title:'音频输入',images:['I1'],facts:['F1']},{layout:'signal',title:'信号处理',images:['I1']}],
      detail:[{layout:'gallery',title:'正面与背面',images:['I1','I2']},{layout:'metrics',title:'输入通道',images:['I2'],facts:['F1']}],
    }}};
    return Response.json({choices:[{message:{content:JSON.stringify(answer)},finish_reason:'stop'}]});
  }});
  browser=await chromium.launch({executablePath:requireLocalBrowser(),headless:true});
  page=await browser.newPage({viewport:{width:1370,height:900}});
  await page.route('**/*',route=>route.request().url().startsWith(studio.url+'/')
    ?route.continue({headers:{...route.request().headers(),'x-pmw-session':desktopSession}}):route.abort());
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  page.on('response',r=>{if (r.url().includes('/api/listing/') && !r.ok()) r.text().then(t=>console.log(t.slice(0,300)));});
  const snap=async name=>{
    if (values['out-root']) {
      await page.locator('#toast').waitFor({state:'hidden'});
      await page.screenshot({path:path.join(tmp,name+'.png')});
    }
  };
  const el=s=>page.locator('#listingRoot '+s);
  const action=(a,k)=>el('[data-action="'+a+'"]'+(k?'[data-key="'+k+'"]':'')).first().click();
  await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/state')),page.goto(studio.url)]);
  await page.locator('[data-view="ecom"]').first().click();
  await page.locator('#openVisual').click();
  await el('#lsSku:not([disabled])').waitFor();
  await action('platform','pdd');
  await el('#lsBrief').fill('突出音频信号处理和输入通道');
  await snap('home');
  await action('prepare');
  await el('dialog').waitFor();
  assert.doesNotMatch(await el('dialog').textContent(),/fictional-secret|\.jpg/);
  await el('dialog button[value=cancel]').click();
  assert.equal(calls,0);
  await action('prepare');
  await el('dialog button[value=yes]').click();
  await el('[data-action="phone"]').waitFor({timeout:40000});
  await action('phone');
  await el('.ls-phone').waitFor();
  await el('dialog button').click();
  await action('lock','main');
  await el('[data-action=redesign]:disabled').waitFor();
  await action('lock','main');
  await el('[data-action=redesign][data-index="0"][data-key=main]:enabled').waitFor();
  await action('redesign','main');
  await el('#lsRedoBrief').fill('突出整机');
  await el('dialog button[value=cancel]').click();
  await action('tab','form');
  await el('[data-field=title]').waitFor({timeout:40000});
  assert.equal(calls,1);
  assert.equal(await el('[data-field=title]').inputValue(),'数字音频处理器');
  await snap('editor');
  await action('tab','review');
  assert.ok(await el('[data-action=open]').isDisabled());
  await action('tab','form');
  for (const [field,value] of Object.entries({stock:'10',price:'399',groupPrice:'369'})) await el('[data-field='+field+']').fill(value);
  await action('tab','pictures');
  await page.waitForFunction(()=>document.querySelectorAll('.ls-gallery img').length>5 &&
    [...document.querySelectorAll('.ls-gallery img')].every(i=>i.naturalWidth>0));
  await snap('gallery');
  await action('zoom','main');
  await el('dialog button').click();
  await el('[data-action=move][data-key=main][data-delta="1"]:enabled').first().click();
  await action('tab','review');
  await el('[data-action=open]:enabled').waitFor();
  assert.ok(await el('[data-action=fill]').isDisabled());
  await el('.ls-strip img').first().evaluate(i=>i.decode());
  await snap('review');
  await action('back');
  await action('resume');
  assert.equal(await el('[data-field=stock]').inputValue(),'10');
  await action('back');
  await action('mode','mcp');
  await action('platform','jd');
  await action('prepare');
  await el('dialog button[value=yes]').click();
  await el('textarea[readonly]').waitFor();
  const command=await el('textarea[readonly]').inputValue();
  assert.match(command,/workbench_inspect_listing/);
  assert.doesNotMatch(command,/LAB-A|fictional|突出音频|\.jpg/);
  assert.equal(calls,1);
  await page.setViewportSize({width:960,height:780});
  assert.ok(await el('.ls-wrap').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  await snap('external');
  await action('mode','local');
  await action('prepare');
  await el('[data-field=title]').waitFor({timeout:40000});
  assert.match(await el('.ls-draft').innerText(),/京东/);
  assert.equal(calls,1);
  await action('tab','pictures');
  await action('export');
  await el('.ls-message:visible').waitFor();
  assert.match(await el('.ls-message').innerText(),/已按当前顺序导出图片/);
  assert.equal(await el('.ls-gallery').first().locator('img').count(),5);
  assert.ok(await el('.ls-wrap').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  await action('back');
  page.once('dialog',d=>d.accept());
  await page.locator('#btnClearOutput').click();
  await el('[data-action=directory]').waitFor();
  await action('directory');
  await page.locator('#fpPathInput').fill(outputRoot);
  await page.locator('#fpConfirmBtn').click();
  await el('#lsSku:not([disabled])').waitFor();
  await el('[data-action=resume]').first().waitFor();
  assert.equal(await el('[data-action=resume]').count(),2);
  await action('mode','studio');
  const brief='正在编辑的新要求';
  await el('#lsBrief').fill(brief);
  const jd=el('.ls-entry').filter({hasText:'京东'});
  const remove=jd.locator('[data-action=delete]');
  let deletions=0;
  page.on('request',req=>{if(req.url().endsWith('/api/listing/delete')) deletions++;});
  await remove.click();
  await el('dialog button[value=cancel]').click();
  assert.equal(deletions,0);
  assert.equal(await el('[data-action=resume]').count(),2);
  assert.ok(await el('.ls-wrap').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  await page.setViewportSize({width:1370,height:900});
  await snap('drafts');
  await remove.click();
  assert.match(await el('dialog').innerText(),/京东.*LAB-A/);
  await snap('delete-confirm');
  await el('dialog button[value=yes]').click();
  await jd.waitFor({state:'detached'});
  assert.equal(deletions,1);
  assert.equal(await el('#lsBrief').inputValue(),brief);
  assert.equal(await el('.ls-history h3 small').innerText(),'1');
  await action('reload');
  await action('resume');
  assert.match(await el('.ls-draft').innerText(),/拼多多/);
  assert.equal(await el('[data-field=stock]').inputValue(),'10');
  await action('back');
  await action('delete');
  await el('dialog button[value=yes]').click();
  await el('.ls-empty').waitFor();
  assert.equal(deletions,2);
  await action('platform','pdd');
  await el('#lsBrief').fill('突出音频信号处理和输入通道');
  await action('prepare');
  await el('dialog button[value=reuse]').waitFor();
  await snap('reuse');
  await el('dialog button[value=reuse]').click();
  await el('[data-action="phone"]').waitFor({timeout:40000});
  await action('tab','form');
  for (const key of ['price','groupPrice','stock']) assert.equal(await el('[data-field='+key+']').inputValue(),'');
  assert.equal(calls,1);
  assert.deepEqual(errors,[]);
  console.log('✓ 上架中心真实界面、双入口、预览确认、拼团字段、组图调序与恢复、草稿删除与取消、人工发布边界通过。');
  if (values['out-root']) console.log(tmp);
} catch(error) {
  if (page) console.error((await page.locator('#listingRoot').innerText().catch(()=>'' )).slice(0,470));
  throw error;
} finally {
  await browser?.close();
  studio?.server.close();
  if (!values['out-root'] && path.dirname(tmp)===fs.realpathSync(parent) && path.basename(tmp).startsWith('listing-ui-')) {
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
  }
}
