// Isolated MCP client. A supplied test plate can replace the offline colour
// fixtures; the tests never invoke a model, send user content, or set real paths.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as yaml from 'js-yaml';
import { saveWorkbenchConfig, requireOutputRoot } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { speakerArt } from './fixture-speaker.mjs';
import { normalizeComposition } from '../workflows/ecommerce-detail/composition.mjs';
import { recommendScene, planScenes } from '../workflows/ecommerce-detail/scene-plan.mjs';
import { startStudioServer } from '../core/studio/server.mjs';

const {values}=parseArgs({options:{'out-root':{type:'string'},'test-plate':{type:'string'}}});
const appRoot=path.resolve(import.meta.dirname,'..');
const parent=requireOutputRoot({rootDir:appRoot,outRootOverride:values['out-root'] || os.tmpdir()});
fs.mkdirSync(parent,{recursive:true});
const tmp=fs.mkdtempSync(path.join(parent,'scene-test-'));
const rootDir=prepareDesktopWorkspace({appRoot,workspace:path.join(tmp,'workspace')});
const outputRoot=requireOutputRoot({rootDir,outRootOverride:path.join(tmp,'成品')});
const sku='Aurora-Live', dir=path.join(rootDir,'products',sku);
const file=path.join(dir,'spec.yaml'), original=path.join(dir,'images','front.png');
const inspect='workbench_inspect_ecommerce', design='workbench_design_ecommerce';
const attach='workbench_attach_ecommerce_scenes', run='workbench_run_ecommerce';
const child=spawn(process.execPath,[path.join(appRoot,'core/mcp/server.mjs')],{
  cwd:tmp,windowsHide:true,stdio:['pipe','pipe','inherit'],env:{...process.env, PMW_DESKTOP_WORKSPACE:rootDir},
});
const lines=readline.createInterface({input:child.stdout})[Symbol.asyncIterator]();
let id=0, server;
async function call(name,args,expected=false) {
  child.stdin.write(JSON.stringify({id:++id,method:'tools/call',params:{name,arguments:args},jsonrpc:'2.0'})+'\n');
  const reply=JSON.parse((await lines.next()).value);
  assert.equal(reply.id,id);
  const {isError,content}=reply.result, data=JSON.parse(content[0].text);
  assert.equal(isError,!!expected,name+' '+content[0].text.slice(0,420));
  if (typeof expected==='string') assert.equal(data.code,expected,data.error);
  return data;
}
function testPlate(color='#76543c',w=600,h=600) {
  const c=createCanvas(w,h), g=c.getContext('2d');
  const grad=g.createLinearGradient(0,0,w,h);
  grad.addColorStop(0,'#122738'); grad.addColorStop(1,color);
  g.fillStyle=grad;g.fillRect(0,0,w,h);
  return c.toBuffer('image/png');
}
function backgroundFiles(receipt) {
  return receipt.scenePlan.jobs.map(job=>path.join(receipt.inbox,job.filename));
}
const parse=()=>yaml.load(fs.readFileSync(file,'utf8'));
const settings={template:'ecom-stage-orange',options:{theme:'dark-gold',format:'png',width:750}};
const config=layout=>saveWorkbenchConfig(rootDir,{paths:{outputRoot},mcpDesigns:{'ecommerce-detail':layout}});

try {
  assert.equal(recommendScene({title:'桌面音箱',spec:{sections:[{type:'spec_sheet',usage:'会议室'}]}}),'meeting');
  assert.equal(recommendScene({title:'音箱',brief:{requirements:'户外露营'}}),'outdoor');
  assert.equal(recommendScene({title:'无具体用途'}),'neutral');
  const mixed={target:'main',main:[{type:'raw'},{type:'poster',scene:'white'},
    {type:'free',background:'#ffffff'},{type:'grid',title:'两件组合',background:'#345678'}]};
  const mix=planScenes(mixed,{title:'客厅音响'},{sceneBackgrounds:'auto'});
  assert.equal(mix.use,'home');
  assert.deepEqual(mix.jobs[0].slots,[{part:'main',number:4}]);
  assert.equal(mix.skipped.length,3);
  fs.mkdirSync(path.dirname(original),{recursive:true});
  const art=speakerArt().replace('<svg ','<svg width="844" height="1290" ');
  const bmp=await loadImage(Buffer.from(art));
  const canvas=createCanvas(844,1290);
  canvas.getContext('2d').drawImage(bmp,0,0,844,1290);
  const photo=canvas.toBuffer('image/png');
  fs.writeFileSync(original,photo);
  const base={
    meta:{model:'S 系列',brand:'AURORA  /  LAB',title:'便携舞台扩声音箱'},
    sections:[
      {type:'hero',id:'cover',image:'images/front.png',title:'便携舞台扩声音箱'},
      {type:'spec_sheet',id:'tech',usage:'音乐厅舞台 · 仅内部测试，不得传入场景提示',groups:[
        {title:'结构与连接',rows:[{label:'网罩材质',value:'金属'},{label:'提手位置',value:'侧置'},{label:'音频输入',value:'双路'}]},
      ]},
    ],
  };
  fs.writeFileSync(file,yaml.dump(base));
  const before=await call(inspect,{sku});
  await call(design,{sourceId:before.sourceId,sceneBackgrounds:'auto',outputId:'none'},'OUTPUT_PATH_REQUIRED');
  assert.ok(!fs.existsSync(path.join(rootDir,'data','ecommerce-scene-inbox')));
  config(settings);
  const {outputId,ecommerceDesignTools}=await call('workbench_status',{});
  assert.ok(ecommerceDesignTools.includes(attach));
  const {sourceId,suggestedScene}=await call(inspect,{sku});
  assert.equal(suggestedScene,'stage');
  const args={sourceId,outputId,sceneBackgrounds:'auto',size:800};
  await call(design,{...args,sceneBackgrounds:'file:///test.png'},true);
  await call(design,{...args,keepLayout:true},true);
  const wait=await call(design,args);
  assert.equal(wait.exportStatus,'awaiting_scenes');
  assert.equal(wait.designId,undefined);
  assert.equal(wait.scenePlan.jobs.length,4);
  assert.equal(wait.scenePlan.jobs.flatMap(j=>j.slots).length,10);
  assert.deepEqual(wait.scenePlan.skipped,[{part:'main',number:5,reason:'白底图'}]);
  assert.doesNotMatch(JSON.stringify(wait.scenePlan),/仅内部测试|AURORA|front\.png|S 系列|型号|apiKey/);
  assert.deepEqual(parse(),base);
  const ticket={sceneId:wait.sceneId,outputId};
  await call(attach,{...ticket,path:original},true);
  await call(attach,{...ticket,outputId:'wrong'},'OUTPUT_TARGET_MISMATCH');
  await call(attach,ticket,'SCENE_FILE_REQUIRED');
  const files=backgroundFiles(wait);
  fs.writeFileSync(files[0],'<svg width="640" height="640"/>');
  await call(attach,ticket,true);
  fs.writeFileSync(files[0],testPlate('#321012',96,96));
  await call(attach,ticket,'SCENE_SIZE');
  const colors=['#802759','#745237','#294096','#076230'];
  files.forEach((name,i)=>fs.writeFileSync(name,testPlate(colors[i])));
  config({...settings,template:'ecom-warm-story'});
  await call(attach,ticket,'DESIGN_STALE');
  config(settings);
  const draft=await call(attach,ticket);
  assert.equal(draft.exportStatus,'preview');
  assert.equal(draft.scenes.applied.length,4);
  assert.equal(draft.preview.main[0].backgroundAsset,draft.preview.detail[0].backgroundAsset);
  assert.equal(draft.preview.main[4].backgroundAsset,undefined);
  assert.deepEqual(parse(),base);
  await call(attach,ticket,'DESIGN_EXPIRED');
  const save={designId:draft.designId,outputId,save:true};
  fs.writeFileSync(files[0],testPlate());
  await call(design,save,'DESIGN_STALE');
  fs.writeFileSync(files[0],testPlate(colors[0]));
  const saved=await call(design,save);
  assert.equal(saved.scenes.inboxCleaned,true);
  assert.ok(!fs.existsSync(wait.inbox));
  const current=parse();
  assert.equal(current.ecommerce.main[4].backgroundImage,'');
  assert.deepEqual(current.sections,base.sections);
  assert.equal((await call(inspect,{sku})).assets.length,1);
  const white=await call(design,{sourceId:(await call(inspect,{sku})).sourceId,
    outputId,sceneBackgrounds:'auto',target:'main',main:[{type:'raw',items:[{asset:'I1'}]}]});
  assert.ok(white.designId && !white.sceneId && !white.scenes.applied.length);
  const render=async()=>{
    const qa=await call('workbench_qa_check',{sku});
    assert.ok(qa.ecommerce.ok,JSON.stringify(qa.ecommerce));
    const out=await call(run,{sku,outputId});
    assert.equal(out.exportStatus,'exported');
    assert.equal(out.exportedImages.filter(f=>f.file.startsWith('main/')).length,6);
    return out;
  };
  const first=await render();
  const secondSource=await call(inspect,{sku});
  const request={sourceId:secondSource.sourceId,outputId,sceneBackgrounds:'auto',sceneMode:'shared',keepLayout:true};
  const waiting=await call(design,request);
  assert.equal(waiting.scenePlan.jobs.length,1);
  const background=values['test-plate']?fs.readFileSync(values['test-plate']):testPlate('#81311b',1024,1024);
  fs.writeFileSync(backgroundFiles(waiting)[0],background);
  const ready=await call(attach,{outputId,sceneId:waiting.sceneId});
  const result=await call(design,{outputId,designId:ready.designId,save:true});
  assert.equal(result.scenes.applied[0].slots.length,10);
  const after=parse(), reduced=structuredClone(after);
  for (const part of ['main','detail']) for (const [i,card] of reduced.ecommerce[part].entries()) {
    if (card.scene!=='white') {
      assert.equal(card.backgroundImage,after.ecommerce.main[0].backgroundImage);
      card.backgroundImage=current.ecommerce[part][i].backgroundImage;
    }
  }
  assert.deepEqual(reduced,current);
  assert.deepEqual(fs.readFileSync(original),photo);
  const invalid=structuredClone(after.ecommerce);
  invalid.main[4].backgroundImage=after.ecommerce.main[0].backgroundImage;
  assert.throws(()=>normalizeComposition(invalid),/白底/);
  invalid.main[4].backgroundImage='';
  invalid.main[4].items[0].image=after.ecommerce.main[0].backgroundImage;
  assert.throws(()=>normalizeComposition(invalid),/场景/);
  const desktopSession=randomBytes(32).toString('hex');
  const studio=await startStudioServer({rootDir,port:0,autoCheck:false,desktopSession});
  server=studio.server;
  const headers={'x-pmw-session':desktopSession};
  const data=await (await fetch(studio.url+'/api/pdp/product-data?sku='+sku,{headers})).json();
  assert.equal(data.images.length,1);
  assert.equal(data.sceneImages.length,5);
  const bg=await fetch(studio.url+data.sceneImages[0].url,{headers});
  assert.equal(bg.status,200);
  assert.match(bg.headers.get('content-type'),/image\/jpeg/);
  await bg.arrayBuffer();
  const final=await render();
  assert.deepEqual((await call('workbench_qa_check',{sku})).ecommerce.sceneUsage,
    {main:5,detail:5,white:1,backgrounds:1});
  const main=(out,n)=>fs.readFileSync(path.join(out.outDir,'main','0'+n+'.png'));
  assert.deepEqual(main(first,5),main(final,5));
  assert.ok(!main(first,1).equals(main(final,1)));
  const html=fs.readFileSync(path.join(final.outDir,'main-preview.html'),'utf8').split('<body')[1];
  assert.equal((html.match(/class="shop-background"/g)||[]).length,5);
  assert.doesNotMatch(html,/file:\/\/|\/api\/pdp\/|ecommerce-scene-inbox/);
  const detail=fs.readFileSync(path.join(final.outDir,'preview.html'),'utf8').split('<body')[1];
  assert.equal((detail.match(/class="shop-background"/g)||[]).length,5);
  if (values['out-root']) {
    fs.writeFileSync(path.join(tmp,'空场景.png'),background);
    console.log('样图目录',tmp);
    console.log('出图目录',final.outDir);
  }
  console.log('✓ 外部场景交接、用途选择、系列/共用、原图不变、白底成图逐字节一致、主详同步、隔离与过期保护通过。');
} finally {
  if (server) await new Promise(resolve=>server.close(resolve));
  if (child.exitCode===null) {const done=once(child,'exit');child.stdin.end();await done;}
  if (!values['out-root'] && path.dirname(fs.realpathSync(tmp))===fs.realpathSync(parent) &&
    path.basename(tmp).startsWith('scene-test-')) fs.rmSync(tmp,{recursive:true,force:true});
}
