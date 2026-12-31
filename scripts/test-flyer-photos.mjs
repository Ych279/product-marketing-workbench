// No model calls or real images. Exercise the launchable Studio, MCP and
// production exporter against an isolated workspace and synthetic originals.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import readline from 'node:readline';
import { once } from 'node:events';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../core/browser.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { saveWorkbenchConfig,requireOutputRoot } from '../core/config.mjs';
import { startStudioServer } from '../core/studio/server.mjs';
import { conferencePhoto } from './fixture-conference.mjs';

const {values}=parseArgs({options:{'out-root':{type:'string'}}});
const appRoot=path.resolve(import.meta.dirname,'..');
const parent=requireOutputRoot({rootDir:appRoot,outRootOverride:values['out-root'] ?? os.tmpdir()});
fs.mkdirSync(parent,{recursive:true});
const tmp=fs.mkdtempSync(path.join(fs.realpathSync(parent),'flyer-photos-'));
let studio,browser,child;
try {
  if (values['out-root']) console.log(tmp);
  const workflowId='pdp-generator', sku='LAB-PHOTO';
  const rootDir=prepareDesktopWorkspace({appRoot,workspace:path.join(tmp,'workspace')});
  const product=path.join(rootDir,'products',sku);
  const photos=path.join(product,'images');
  fs.mkdirSync(photos,{recursive:true});
  const original=conferencePhoto('speaker',{white:true}), replacement=conferencePhoto('speaker');
  const hero=path.join(photos,'speaker.png'), yaml=path.join(product,'spec.yaml');
  fs.writeFileSync(hero,original);
  for (const kind of ['host','chair','delegate']) fs.writeFileSync(path.join(photos,kind+'.png'),conferencePhoto(kind,{white:true}));
  const spec=JSON.stringify({
    meta:{brand:'虚构测试品牌',model:sku,title:'吸顶扬声器'},
    sections:[
      {type:'hero',title:'吸顶扬声器',image:'speaker.png'},
      {type:'gallery_story',title:'产品细节',image:'host.png'},
      {type:'io_diagram',title:'示意图',image:'chair.png',pins:[]},
      {type:'gallery_story',title:'按模板展示',image:'host.png',image_fit:'template'},
      {type:'spec_sheet',groups:[{title:'规格',rows:[{label:'类型',value:'扬声器'}]}]},
    ],
  });
  fs.writeFileSync(yaml,spec);
  const outputRoot=requireOutputRoot({rootDir,outRootOverride:path.join(tmp,'exports')});
  const desktopSession=randomBytes(32).toString('hex');
  studio=await startStudioServer({rootDir,port:0,desktopSession,autoCheck:false});
  const api=async (action,body,status=200)=>{
    const response=await fetch(studio.url+'/api/pdp/'+action,{
      method:'POST',headers:{'Content-Type':'application/json',origin:studio.url,'X-PMW-Session':desktopSession},
      body:JSON.stringify(body),
    });
    const result=await response.json();
    assert.equal(response.status,status,action+' '+(result.error||''));
    return result;
  };
  child=spawn(process.execPath,[path.join(appRoot,'core/mcp/server.mjs')],{
    cwd:tmp,windowsHide:true,stdio:['pipe','pipe','inherit'],env:{...process.env,PMW_DESKTOP_WORKSPACE:rootDir},
  });
  const lines=readline.createInterface({input:child.stdout})[Symbol.asyncIterator]();
  let id=0;
  async function call(name,args={},code) {
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',params:{name,arguments:args}})+'\n');
    const rpc=JSON.parse((await lines.next()).value);
    assert.equal(rpc.id,id);
    const data=JSON.parse(rpc.result.content[0].text);
    assert.equal(rpc.result.isError,!!code,name+' '+(data.error||''));
    if (code) assert.equal(data.code,code,data.error);
    if (!code && name==='workbench_view_flyer_photos') {
      assert.equal(rpc.result.content.length,args.assetIds.length+1);
      assert.ok(rpc.result.content.slice(1).every(i=>i.type==='image' && i.mimeType==='image/jpeg'));
      assert.equal(data.images,undefined);
    }
    return data;
  }
  const inspect='workbench_inspect_flyer_photos',view='workbench_view_flyer_photos';
  const prepare='workbench_prepare_flyer_repairs',run='workbench_run_pdp';
  await call(inspect,{sku,outputId:'invalid'},'OUTPUT_PATH_REQUIRED');
  saveWorkbenchConfig(rootDir,{paths:{outputRoot}});
  const {outputId,renderSelections}=await call('workbench_status');
  assert.equal(renderSelections[workflowId].flyerPhotoProcessing,'off');
  assert.equal(renderSelections['ecommerce-detail'].flyerPhotoProcessing,undefined);
  const source={sku,outputId};
  await call(inspect,source,'PHOTO_MODE_REQUIRED');
  const settings={workflowId,template:'hifi-flagship',imageFit:'auto',logo:'',outputId,flyerOutputs:'html',
    options:{width:750,format:'jpg',theme:'',maxSliceHeight:1500}};
  const local={workflowId,template:settings.template,sku,flyerOutputs:'html,jpg',flyerPhotoProcessing:'local'};
  const {review}=await api('qa',local);
  assert.ok(review);
  await api('run',{...local,review,flyerPhotoProcessing:'off'},409);
  const rendered=await api('run',{...local,review,batch:true});
  assert.equal(rendered.flyerPhotoProcessing,'local');
  const html=fs.readFileSync(path.join(rendered.outDir,'preview.html'),'utf8');
  const count=(web,kind='data-flyer-mask')=>(web.match(new RegExp('<img [^>]* '+kind+'[ >]','g'))||[]).length;
  assert.equal(count(html),2);
  assert.ok(html.includes('scale:0.9;'));
  assert.ok(html.includes('data:image/png;base64,'+original.toString('base64')));
  assert.ok(rendered.sliceReport.some(f=>f.file.endsWith('.jpg')));
  const cli=path.join(tmp,'cli');
  execFileSync(process.execPath,[path.join(appRoot,'core/runner.mjs'),'run',workflowId,'--sku',sku,
    '--flyer-photo-processing','local','--flyer-outputs','html','--out-root',cli],{
    cwd:tmp,windowsHide:true,env:{...process.env,PMW_DESKTOP_WORKSPACE:rootDir},
  });
  const cliFiles=fs.readdirSync(cli,{recursive:true}).filter(name=>name.endsWith('.html'));
  assert.equal(cliFiles.length,1);
  assert.equal(count(fs.readFileSync(path.join(cli,cliFiles[0]),'utf8')),2);
  await api('mcp-design',{...settings,flyerPhotoProcessing:'untrusted'},400);
  await api('mcp-design',{...settings,imageFit:'contain',flyerPhotoProcessing:'faithful'},400);
  await api('mcp-design',{...settings,flyerPhotoProcessing:'faithful'});
  const specOnly=await call(run,{...source,flyerOutputs:'md'});
  assert.equal(specOnly.fileCount,1);
  assert.equal(specOnly.flyerPhotoProcessing,'off');
  const session=await call(inspect,source);
  assert.deepEqual(session.assets.map(a=>a.asset),['I1','I2']);
  assert.ok(!JSON.stringify(session).includes('speaker.png'));
  const args={sourceId:session.sourceId,outputId,assetIds:['I1'],authorized:true};
  await call(view,{...args,authorized:false},'PHOTO_AUTH_REQUIRED');
  await call(view,{...args,outputId:'wrong'},'OUTPUT_TARGET_MISMATCH');
  await call(run,source,'PHOTO_REVIEW_REQUIRED');
  const decisions={...source,sourceId:session.sourceId,photoReviews:[{asset:'I1',photoTreatment:'auto'}]};
  await call(run,decisions,'PHOTO_REVIEW_REQUIRED');
  await call(view,args);
  await call(prepare,args,'REPAIR_AUTH_REQUIRED');
  await call(run,{...decisions,photoReviews:[{asset:'I2',photoTreatment:'auto'}]},'PHOTO_REVIEW_REQUIRED');
  const faithful=await call(run,decisions);
  assert.equal(count(fs.readFileSync(faithful.htmlPath,'utf8')),1);
  await call(run,decisions,'DESIGN_STALE');
  const intact=await call(inspect,source);
  await call(view,{...args,sourceId:intact.sourceId});
  const keep=await call(run,{...source,sourceId:intact.sourceId,photoReviews:[{asset:'I1',photoTreatment:'original'}]});
  assert.equal(count(fs.readFileSync(keep.htmlPath,'utf8')),0);
  const fresh=await call(inspect,source);
  fs.writeFileSync(hero,replacement);
  await call(view,{...args,sourceId:fresh.sourceId},'DESIGN_STALE');
  fs.writeFileSync(hero,original);
  console.log('✓ 彩页导出和保真遮罩、原图和接口图保护、授权及版本检查通过。');

  const errors=[];
  browser=await chromium.launch({executablePath:requireLocalBrowser(),headless:true});
  const page=await browser.newPage({viewport:{width:1380,height:970}});
  page.setDefaultTimeout(12000);
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',route=>new URL(route.request().url()).origin===studio.url
    ?route.continue({headers:{...route.request().headers(),'x-pmw-session':desktopSession}}):route.abort());
  await page.goto(studio.url);
  await page.waitForFunction(()=>window.workbenchReady);
  const item=selector=>page.locator(selector),click=selector=>item(selector).click();
  const mode=item('#flyerPhotoProcessing');
  await item('#skuSelect').selectOption(sku);
  await mode.selectOption('local');
  await page.waitForFunction(()=>document.getElementById('previewFrame').contentDocument?.querySelector('img[data-flyer-mask]'));
  const shot=async name=>{if(values['out-root'])await page.screenshot({path:path.join(tmp,name+'.png')});};
  await shot('preview');
  await click('#externalMode');
  await mode.selectOption('repair');
  await page.waitForFunction(()=>document.getElementById('mcpSyncState').dataset.state==='ready');
  const repair=await call(inspect,source);
  assert.equal(repair.photoProcessing,'repair');
  const images={...args,sourceId:repair.sourceId};
  await call(prepare,images,'PHOTO_REVIEW_REQUIRED');
  await call(view,images);
  await call(prepare,{...images,authorized:false},'PHOTO_AUTH_REQUIRED');
  const task=await call(prepare,images);
  assert.equal(task.jobs.length,1);
  assert.ok(!JSON.stringify(task.jobs).includes('speaker.png'));
  const dest=path.join(task.inbox,task.jobs[0].filename);
  fs.writeFileSync(dest,replacement);
  const pending={...decisions,sourceId:repair.sourceId,repairId:task.repairId};
  await call(run,pending,'REPAIR_APPROVAL_REQUIRED');
  assert.equal((await api('photo-repairs',{outputId,action:'list'})).repairs.length,0);
  await api('photo-repairs',{outputId,action:'preview',id:task.repairId},400);
  await click('#flyerReviewRepairs');
  await item('#krTask').selectOption(task.repairId);
  await item('#krStatus').filter({hasText:'全部核对'}).waitFor();
  await shot('repair');
  assert.ok(await item('#krApprove').isDisabled());
  await item('#krConsent').check();
  await click('#krApprove');
  await item('#krStatus').filter({hasText:'已确认使用'}).waitFor();
  fs.writeFileSync(dest,original);
  await call(run,pending,'REPAIR_APPROVAL_REQUIRED');
  fs.writeFileSync(dest,replacement);
  const approved=await call(run,pending);
  assert.equal(count(fs.readFileSync(approved.htmlPath,'utf8'),'data-flyer-repair'),1);
  assert.ok(!fs.readFileSync(approved.htmlPath,'utf8').includes(original.toString('base64')));
  assert.deepEqual(approved.photoReview.approvedRepairs,['I1']);
  assert.ok(fs.readFileSync(hero).equals(original));
  assert.equal(fs.readFileSync(yaml,'utf8'),spec);
  assert.equal(fs.readdirSync(photos).length,4);
  await click('#krClose');
  await click('#localMode');
  assert.equal(await mode.inputValue(),'local');
  await click('[data-view=ecom]');
  assert.ok(await item('#flyerPhotoPanel').isHidden());
  assert.deepEqual(errors,[]);
  console.log('✓ 本机预览、外部 AI 同步、逐图审核、篡改拦截、一次性修复副本与工作流隔离通过。');
} finally {
  if (child) { child.stdin.end(); if(child.exitCode==null) await once(child,'exit'); }
  await browser?.close();
  if (studio) await new Promise(resolve=>studio.server.close(resolve));
  if (!values['out-root'] && path.dirname(tmp)===fs.realpathSync(parent) && path.basename(tmp).startsWith('flyer-photos-')) {
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}
