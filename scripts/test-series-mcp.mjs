// Fictional products only. Exercise the same stdio connection as an external
// client, including the transition from a read-only catalog to a new archive.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { parseArgs } from 'node:util';
import { createCanvas } from '@napi-rs/canvas';
import * as yaml from 'js-yaml';
import { picture } from './kit-fixtures.mjs';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { scanSource } from '../core/mcp/design-source.mjs';

const {values}=parseArgs({options:{'out-root':{type:'string'}}});
const appRoot=path.resolve(import.meta.dirname,'..');
const parent=requireOutputRoot({rootDir:appRoot,outRootOverride:values['out-root']||os.tmpdir()});
fs.mkdirSync(parent,{recursive:true});
const tmp=fs.mkdtempSync(path.join(parent,'mcp-series-'));
const rootDir=prepareDesktopWorkspace({appRoot,workspace:path.join(tmp,'workspace')});
const outputRoot=requireOutputRoot({rootDir,outRootOverride:path.join(tmp,'成品')});
const child=spawn(process.execPath,[path.join(appRoot,'core/mcp/server.mjs')],{
  env:{...process.env,PMW_DESKTOP_WORKSPACE:rootDir},cwd:tmp,windowsHide:true,stdio:['pipe','pipe','inherit'],
});
const lines=readline.createInterface({input:child.stdout})[Symbol.asyncIterator]();
let id=0;
async function rpc(method,params) {
  child.stdin.write(JSON.stringify({id:++id,method,params,jsonrpc:'2.0'})+'\n');
  const message=JSON.parse((await lines.next()).value);
  assert.equal(message.id,id);
  assert.ok(!message.error,JSON.stringify(message.error));
  return message.result;
}
async function call(name,args={},error=false) {
  const result=await rpc('tools/call',{name,arguments:args});
  const data=JSON.parse(result.content[0].text);
  assert.equal(result.isError,!!error,name+' '+result.content[0].text.slice(0,360));
  if (typeof error==='string') assert.equal(data.code,error,data.error);
  return data;
}
const catalog='workbench_catalog_ecommerce',compose='workbench_compose_ecommerce',design='workbench_design_ecommerce';
const inspect='workbench_inspect_ecommerce';
const clean=result=>assert.doesNotMatch(JSON.stringify(result),/底价|98765432|锁定话筒|ecommerceBrief|quantity|suggestedKitLayout|bytes|digest|base64|mcp-series-/);
try {
  const intro=await rpc('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'series-test',version:'1'}});
  assert.match(intro.instructions,/productMode:"series"/);
  const tools=(await rpc('tools/list',{})).tools;
  assert.ok(tools.find(t=>t.name===catalog).inputSchema.properties.productMode.enum.includes('series'));
  assert.equal(tools.find(t=>t.name===compose).inputSchema.properties.seriesName.maxLength,32);

  const dir=path.join(tmp,'音箱目录');
  fs.mkdirSync(dir);
  const file=path.join(dir,'选型.csv');
  const csv='型号,产品名称,品牌,系列,频率响应,额定阻抗,灵敏度,底价\n'+
    'SP-5,书架音箱,初音,SP,55–18000 Hz,8 Ω,88 dB,98765432\n'+
    'SP-6,书架音箱,初音,SP,42–21000 Hz,4 Ω,92 dB,98765432\n'+
    'SP-7,书架音箱,初音,SP,40–21000 Hz,4 Ω,95 dB,98765432\n'+
    'UT-1,书架音箱,另一个品牌,SP,48–21000 Hz,4 Ω,91 dB,98765432\n'+
    'UT-2,书架音箱,初音,UT,46–21000 Hz,4 Ω,93 dB,98765432\n'+
    'MC-1,手持话筒,初音,MC,60–15000 Hz,,,\n';
  fs.writeFileSync(file,csv);
  const small=createCanvas(620,580),g=small.getContext('2d');
  g.fillStyle='#fff';g.fillRect(0,0,620,580);
  g.fillStyle='#734331';g.fillRect(150,50,320,480);
  for (const [y,r] of [[162,61],[360,116]]) for (const [scale,color] of [[1,'#191c20'],[.85,'#383c43'],[.39,'#222']]) {
    g.fillStyle=color;g.beginPath();g.arc(310,y,r*scale,0,Math.PI*2);g.fill();
  }
  const photos={'SP-5':small.toBuffer('image/png'),'SP-6':picture('speaker'),'UT-1':picture('speaker'),
    'UT-2':picture('speaker'),'MC-1':picture('mic')};
  for (const [key,bytes] of Object.entries(photos)) fs.writeFileSync(path.join(dir,key+'.png'),bytes);
  const brief={mode:'fixed',members:[{model:'MC-1',quantity:3}],requirements:'锁定话筒',target:'detail',count:2,photoProcessing:'repair'};
  saveWorkbenchConfig(rootDir,{paths:{outputRoot},ecommerceBrief:brief,
    mcpDesigns:{'ecommerce-detail':{template:'ecom-clean-light',options:{theme:'studio-silver',format:'jpg',width:750}}}});
  const {outputId}=await call('workbench_status');
  const sources=[{file}],request={sources,productMode:'series'};
  const page=await call(catalog,request);
  assert.equal(page.productMode,'series');
  assert.equal(page.total,6);
  clean(page);
  const {catalogId}=page;
  const pick=model=>({productId:page.products.find(p=>p.model===model).id});
  const first=pick('SP-6'),second=pick('SP-5');
  clean(await call(catalog,{catalogId,...first}));
  await call(catalog,{catalogId,productMode:'kit'},true);
  await call(catalog,{...request,transient:{}},true);
  await call(catalog,{...request,sources:[{file,category:'speaker'}]},true);
  const selected={catalogId,outputId,seriesName:'SP 系列书架音箱',members:[first,second]};
  const kit=await call(catalog,{sources});
  assert.equal(kit.locked[0].quantity,3);
  await call(compose,{...selected,catalogId:kit.catalogId},true);
  await call(compose,{...selected,outputId:'other'},'OUTPUT_TARGET_MISMATCH');
  await call(compose,{...selected,seriesName:'C:\\目录'},'SERIES_NAME');
  await call(compose,{...selected,transient:{mode:'auto'}},true);
  for (const members of [[first],[first,first],[first,{...second,quantity:1}],[first,{productId:'P99'}]]) {
    await call(compose,{...selected,members},'SERIES_MEMBERS');
  }
  await call(compose,{...selected,members:[first,pick('SP-7')]},'SERIES_IMAGE_REQUIRED');
  await call(compose,{...selected,members:[first,pick('MC-1')]},'SERIES_CATEGORY');
  await call(compose,{...selected,members:[first,pick('UT-1')]},'SERIES_CONFLICT');
  await call(compose,{...selected,members:[first,pick('UT-2')]},'SERIES_CONFLICT');
  saveWorkbenchConfig(rootDir,{ecommerceBrief:{...brief,count:4}});
  const result=await call(compose,selected);
  clean(result);
  assert.deepEqual(result.members.map(m=>m.model),['SP-6','SP-5']);
  assert.deepEqual(result.assets.map(a=>a.productId),[first.productId,second.productId]);
  assert.deepEqual(result.facts.filter(f=>f.name==='灵敏度').map(f=>[f.model,f.value]),[['SP-6','92'],['SP-5','88']]);
  const preflight={outputId,sourceId:result.sourceId};
  await call('workbench_prepare_ecommerce_repairs',{...preflight,authorized:true,assetIds:['I1']},'REPAIR_AUTH_REQUIRED');
  await call(design,{...preflight,kitLayout:'scene'},true);
  await call(design,{...preflight,factIds:result.facts.filter(f=>f.model==='SP-6').map(f=>f.id)},true);
  const main=await call(design,{...preflight,target:'main',count:3});
  assert.equal(main.mainCount,3);
  assert.equal(main.detailCount,0);
  const draft=await call(design,{...preflight,count:5});
  clean(draft);
  assert.equal(draft.mainCount,5);
  assert.equal(draft.preview.category,'series');
  assert.deepEqual(draft.preview.members,result.members);
  const save={save:true,designId:draft.designId,outputId};
  fs.writeFileSync(file,csv.replace('88 dB','82 dB'));
  await call(design,save,'DESIGN_STALE');
  fs.writeFileSync(file,csv);
  const receipt=await call(design,save);
  await call(design,save,'DESIGN_EXPIRED');
  const archive=path.join(rootDir,'products',receipt.product.sku);
  const specFile=path.join(archive,'spec.yaml');
  const original=fs.readFileSync(specFile,'utf8');
  const plan=yaml.load(original).ecommerce;
  assert.equal(plan.category,'series');
  assert.equal(plan.series.title,selected.seriesName);
  assert.deepEqual(plan.series.members.map(m=>m.model),['SP-6','SP-5']);
  for (const {model,image} of plan.series.members) assert.deepEqual(fs.readFileSync(path.join(archive,image)),photos[model]);
  assert.equal((await call(catalog,{sources:[receipt.product]})).total,0);
  const saved=await call(inspect,receipt.product);
  assert.equal(saved.category,'series');
  await call(inspect,{...receipt.product,category:'speaker'},'SERIES_SINGLE_REQUIRED');
  await call(design,{outputId,sourceId:saved.sourceId},'SERIES_SINGLE_REQUIRED');
  assert.throws(()=>scanSource(rootDir,archive,{},{boundOnly:true}),{code:'SERIES_SINGLE_REQUIRED'});
  const scene=await call(design,{outputId,sourceId:saved.sourceId,keepLayout:true,sceneBackgrounds:'auto',sceneMode:'shared'});
  assert.equal(scene.exportStatus,'awaiting_scenes');
  assert.ok(scene.scenePlan.skipped.some(s=>s.part==='main' && s.number===5));
  assert.doesNotMatch(JSON.stringify(scene.scenePlan.jobs),/SP-5|SP-6|书架音箱|mcp-series-/);
  const next=await call(design,preflight);
  assert.notEqual(next.product.sku,receipt.product.sku);
  assert.equal(fs.readFileSync(specFile,'utf8'),original);
  const backdrop=createCanvas(640,640),b=backdrop.getContext('2d');
  b.fillStyle='#47576b';b.fillRect(0,0,640,640);
  fs.writeFileSync(path.join(scene.inbox,scene.scenePlan.jobs[0].filename),backdrop.toBuffer('image/png'));
  const attached=await call('workbench_attach_ecommerce_scenes',{sceneId:scene.sceneId,outputId});
  assert.equal(attached.sceneUsage.white,1);
  const updated=await call(design,{designId:attached.designId,outputId,save:true});
  assert.deepEqual(updated.product,receipt.product);
  const after=yaml.load(fs.readFileSync(specFile,'utf8')).ecommerce;
  assert.deepEqual(after.series,plan.series);
  assert.deepEqual(after.specs,plan.specs);
  assert.deepEqual(after.main[4],plan.main[4]);
  const qa=await call('workbench_qa_check',receipt.product);
  assert.ok(qa.ecommerce.ok);
  assert.equal(qa.ecommerce.seriesCount,2);
  const out=await call('workbench_run_ecommerce',{...receipt.product,outputId});
  assert.equal(out.exportStatus,'exported');
  assert.equal(out.exportedImages.filter(i=>i.file.startsWith('main/')).length,5);
  assert.ok(out.exportedImages.some(i=>i.file.startsWith('full/')));
  const html=fs.readFileSync(out.htmlPath,'utf8');
  for (const marker of ['SP-5','SP-6','88 dB','92 dB','series-comparison','shop-specs']) assert.ok(html.includes(marker),marker);
  assert.doesNotMatch(html,/MC-1|UT-1|SP-7|98765432|锁定话筒/);
  assert.equal(fs.readFileSync(file,'utf8'),csv);
  for (const [key,bytes] of Object.entries(photos)) assert.deepEqual(fs.readFileSync(path.join(dir,key+'.png')),bytes);
  console.log('✓ 同系列 MCP 通过按款选型、原图与参数归属、套装隔离、重复与缺图、来源变更、独立保存、质检和实际出图。');
  if (values['out-root']) console.log(out.outDir);
} finally {
  child.stdin.end();
  if (child.exitCode==null) await once(child,'exit');
  if (!values['out-root'] && path.dirname(tmp)===parent && path.basename(tmp).startsWith('mcp-series-')) fs.rmSync(tmp,{recursive:true,force:true});
}
