// Real local stdio client with fictional fixtures. No API keys or online services.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { randomBytes } from 'node:crypto';
import { picture } from './kit-fixtures.mjs';
import { buildDesignPlan } from '../workflows/ecommerce-detail/design-cards.mjs';
import { startStudioServer } from '../core/studio/server.mjs';
import { imageSize } from 'image-size';
import { createCanvas } from '@napi-rs/canvas';
import ExcelJS from 'exceljs';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';

// Many source tables use "other" for speech units. Never classify from an
// unrelated feature or from a different model's role on the same screen.
const membersForTest = [
  {id:'C',model:'CT-1',title:'主席发言单元',category:'other',quantity:1},
  {id:'D',model:'DT-2',title:'代表单元',category:'other',quantity:4},
  {id:'R',model:'RC-3',title:'话筒接收机',category:'mic',quantity:1},
];
const trial = {
  category:'kit',brief:{requirements:'小型会议室'},members:membersForTest,
  assets:[['C','主席.png'],['D','代表.png'],['R','正背面白底.png'],['R','白底背面.png'],['R','正面.png']]
    .map(([productId,name],i)=>({productId,name,file:'images/'+name,id:'I'+i,aspect:productId==='R'?5:1})),
  facts:membersForTest.map(({id:productId,model})=>({id:'F'+productId,productId,model,
    name:'频率响应',value:'40–18000',unit:'Hz',condition:productId==='R'?'通道测试条件'.repeat(5):''})),
};
const speech = buildDesignPlan(trial,{count:8});
assert.equal(speech.main[0].kitLayout,'focus');
assert.deepEqual(speech.main[0].items.map(it=>it.kind),['mic','mic','other']);
assert.deepEqual(speech.main[0].items.map(it=>it.role),['主席发言单元','代表单元','话筒接收机']);
assert.equal(speech.main[4].items[2].image,'images/正面.png');
assert.deepEqual(speech.main.at(-1).items.map(it=>it.image),['images/正面.png']);
assert.deepEqual(speech.detail.at(-1).items.map(it=>it.image),['images/正面.png','images/白底背面.png']);
assert.equal(speech.detail.at(-1).subtitle,'');
assert.equal(speech.specs.at(-1).condition,trial.facts.at(-1).condition);
const unknown={...trial,members:membersForTest.map(m=>({...m,category:'other',title:m.model}))};
const hero={type:'grid',title:'小型会议室会议扩声套装',
  items:[{asset:'I0',role:'主席单元'},{asset:'I1',role:'代表单元'},{asset:'I4',role:'接收机'}]};
const automatic=buildDesignPlan(unknown,{target:'main',main:[hero]}).main[0];
assert.equal(automatic.title,'小型会议室扩声套装');
assert.equal(automatic.kitLayout,'focus');
assert.deepEqual(automatic.items.map(it=>it.kind),['mic','mic','other']);
assert.equal(buildDesignPlan(unknown,{target:'main',kitLayout:'scene',main:[hero]}).main[0].kitLayout,'scene');
assert.throws(()=>buildDesignPlan(trial,{target:'main',main:[{...hero,items:hero.items.map(it=>
  it.asset==='I0'?{...it,role:'代表单元'}:it)}]}),{code:'INVALID_DESIGN'});
assert.throws(()=>buildDesignPlan(unknown,{target:'main',main:[{...hero,title:'小型会议室会议扩声套装 800 W'}]}),{code:'INVALID_DESIGN'});

const {values}=parseArgs({options:{'out-root':{type:'string'}}});
const appRoot=path.resolve(import.meta.dirname,'..');
const parent=requireOutputRoot({rootDir:appRoot,outRootOverride:values['out-root']||os.tmpdir()});
fs.mkdirSync(parent,{recursive:true});
const tmp=fs.mkdtempSync(path.join(parent,'mcp-kit-'));
const rootDir=prepareDesktopWorkspace({appRoot,workspace:path.join(tmp,'workspace')});
const outputRoot=requireOutputRoot({rootDir,outRootOverride:path.join(tmp,'成品')});
const catalog='workbench_catalog_ecommerce', compose='workbench_compose_ecommerce', design='workbench_design_ecommerce';
const desktopSession=randomBytes(32).toString('hex');
const {server,url}=await startStudioServer({rootDir,port:0,desktopSession,autoCheck:false});
async function share(body,status=200) {
  const response=await fetch(url+'/api/pdp/ecommerce-brief',{method:'POST',body:JSON.stringify(body),
    headers:{origin:url,'X-PMW-Session':desktopSession,'content-type':'application/json'}});
  const result=await response.json();
  assert.equal(response.status,status,JSON.stringify(result));
  return result.brief;
}
const child=spawn(process.execPath,[path.join(appRoot,'core/mcp/server.mjs')],{
  env:{...process.env,PMW_DESKTOP_WORKSPACE:rootDir},cwd:tmp,windowsHide:true,stdio:['pipe','pipe','inherit']
});
const lines=readline.createInterface({input:child.stdout})[Symbol.asyncIterator]();
let id=0;
async function rpc(method,params={}) {
  child.stdin.write(JSON.stringify({id:++id,method,params,jsonrpc:'2.0'})+'\n');
  const next=await lines.next();
  assert.ok(next.value,'MCP server exited');
  const msg=JSON.parse(next.value);
  assert.equal(msg.id,id);
  assert.ok(!msg.error,JSON.stringify(msg.error));
  return msg.result;
}
async function call(name,args={},expected=false) {
  const result=await rpc('tools/call',{name,arguments:args});
  const body=JSON.parse(result.content[0].text);
  assert.equal(result.isError,!!expected,name+' '+result.content[0].text.slice(0,400));
  if(typeof expected==='string')assert.equal(body.code,expected,body.error);
  if(result.content.length>1)body.parts=result.content.slice(1);
  return body;
}
try {
  const intro=await rpc('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'kit-test',version:'1'}});
  assert.match(intro.instructions,/workbench_compose_ecommerce/);
  assert.match(intro.instructions,/套装图文不写型号.*图下不加文字.*role/);
  const tools=(await rpc('tools/list')).tools;
  for(const name of [catalog,compose,design])assert.ok(tools.find(t=>t.name===name));

  const dir=path.join(tmp,'音频'), screens=path.join(tmp,'显示设备');
  fs.mkdirSync(dir);fs.mkdirSync(screens);
  const book=new ExcelJS.Workbook();
  const speakers=book.addWorksheet('音箱');
  speakers.addRows([['型号','产品名称','产品图','频率响应','额定阻抗','灵敏度','底价'],
    ['SP-1','书架音箱','','55–18000 Hz','8 Ω','88 dB','99887766'],
    ['SP-10','监听音箱','','42–21000 Hz','4 Ω','92 dB','99887766']]);
  for (const cell of ['C2','C3']) speakers.addImage(book.addImage({buffer:picture('speaker'),extension:'png'}),cell+':'+cell);
  book.addWorksheet('话筒').addRows([['型号','产品名称','指向性','频率响应','内部备注'],
    ['MC-22','手持话筒','心形','60–15000 Hz','禁止外发字段'],['MC-23','其他话筒','心形','','']]);
  const file=path.join(dir,'音箱与话筒.xlsx');
  await book.xlsx.writeFile(file);
  fs.writeFileSync(path.join(dir,'MC-22.png'),picture('mic'));
  fs.writeFileSync(path.join(dir,'AM-30.png'),picture('amp'));
  fs.writeFileSync(path.join(dir,'功放.csv'),'型号,参数项,参数值,单位,测试条件\nAM-30,额定输出功率 RMS,80,W,8 Ω 每声道\nAM-30,信噪比,99,dB,\n');
  const display=path.join(screens,'屏幕.csv');
  const data='型号,产品名称,分辨率,刷新率,适用场景\nDP-40,显示屏,1920 × 1080,60 Hz,远程讲解\n';
  fs.writeFileSync(display,data);
  fs.writeFileSync(path.join(screens,'DP-40.png'),picture('display'));
  const sources=[{file},{dir,table:'功放.csv',category:'amp'},{dir:screens}];
  const raw=fs.readFileSync(file);
  const first=await call(catalog,{sources});
  assert.equal(first.outputId,null);
  assert.equal(first.total,6,JSON.stringify(first));
  await call(compose,{catalogId:first.catalogId,outputId:'x'},'OUTPUT_PATH_REQUIRED');
  await share({brief:null,outputId:'x'},400);
  const layout={template:'ecom-clean-light',options:{theme:'studio-silver',format:'jpg',width:750}};
  saveWorkbenchConfig(rootDir,{paths:{outputRoot},mcpDesigns:{'ecommerce-detail':layout}});
  const {outputId}=await call('workbench_status');
  const pin=(model,quantity=1)=>({model,quantity});
  const brief={mode:'partial',members:[pin('SP-1',2)],requirements:'会议室讲解，需要两支话筒、功放和屏幕',target:'both',count:6};
  await share({brief,outputId:'wrong'},409);
  await share({brief,outputId,outRoot:tmp},409);
  for (const edit of [{mode:'auto'},{photoProcessing:'remote'},{photoProcessing:null},{members:[pin('SP-1',0)]},{members:[pin('SP-1'),pin('sp-1')]},
    {requirements:'D:\\个人\\客户表'},{apiKey:'bad'},{count:21},{members:[]},
    {requirements:'电话 010-12345678'},{requirements:'ghp_'+'P'.repeat(36)},{requirements:'AIza'+'X'.repeat(35)}]) {
    await share({brief:{...brief,...edit},outputId},400);
  }
  assert.deepEqual(await share({brief,outputId}),brief);
  assert.deepEqual((await call('workbench_status')).ecommerceBrief,brief);
  assert.deepEqual((await call('workbench_list_templates',{workflowId:'ecommerce-detail'})).ecommerceBrief,brief);
  await call(catalog,{sources:[{file:'表.xlsx'}]},true);
  await call(catalog,{sources:[{file,dir}]},true);
  await call(catalog,{sources:[{sku:'AM-30',table:'目录.csv'}]},'DESIGN_INPUT_INVALID');
  await call(catalog,{sources:[{dir,table:'../屏幕.csv'}]},true);
  await call(catalog,{sources:[{sku:'studio-demo'}]},'DEMO_READ_ONLY');
  const page=await call(catalog,{sources});
  const {catalogId,products}=page;
  const pick=(model,quantity=1)=>({productId:products.find(p=>p.model===model).id,quantity});
  const set={catalogId,outputId};
  const members=[pick('MC-22',2),pick('AM-30'),pick('DP-40')];
  assert.deepEqual(page.locked,[{model:'SP-1',...pick('SP-1',2)}]);
  assert.equal(page.selection.template,layout.template);
  assert.deepEqual(products.find(p=>p.model==='DP-40').uses,['远程讲解']);
  assert.doesNotMatch(JSON.stringify(page),/底价|99887766|禁止外发字段|bytes|digest|base64|mcp-kit-/);
  const single=await call(catalog,{catalogId,productId:pick('AM-30').productId});
  assert.equal(single.products.length,1);
  await call(compose,{...set,members,outputId:'wrong'},'OUTPUT_TARGET_MISMATCH');
  await call(compose,{...set,members,outRoot:tmp},true);
  await call(compose,{...set,members:[pick('SP-1')]},'KIT_LOCK_CONFLICT');
  await call(compose,{...set,members:[]},true);
  await call(compose,{...set,members:[pick('MC-23')]},'KIT_IMAGE_REQUIRED');
  await call(compose,{...set,members:[pick('MC-22'),pick('MC-22')]},true);
  await call(compose,{...set,members:[{productId:'P99'}]},true);
  await call(compose,{...set,members,transient:{members:[]}},true);
  await call(compose,{...set,transient:{mode:'fixed',members:[pin('SP-2')]}},'KIT_LOCK_MISSING');
  const automatic=await call(compose,{...set,transient:{mode:'auto',requirements:'只看显示设备',target:'main',count:2},members:[pick('DP-40')]});
  assert.deepEqual(automatic.members.map(m=>m.model),['DP-40']);
  const m=await call(design,{sourceId:automatic.sourceId,outputId});
  assert.equal(m.mainCount,2);assert.equal(m.detailCount,0);
  const fixed={mode:'fixed',members:[pin('MC-22',2),pin('SP-10')],target:'detail'};
  const explicit=await call(catalog,{sources,transient:fixed});
  const locked={catalogId:explicit.catalogId,outputId};
  await call(compose,{...locked,members:[pick('SP-10')]},'KIT_LOCK_CONFLICT');
  await call(compose,{...locked,members:[pick('AM-30')]},'KIT_LOCK_CONFLICT');
  const exactly=await call(compose,locked);
  assert.deepEqual(exactly.members.map(({model,quantity})=>({model,quantity})),fixed.members);
  const d=await call(design,{sourceId:exactly.sourceId,outputId});
  assert.equal(d.mainCount,0);
  assert.ok(d.detailCount>0);
  assert.match(exactly.nextStep,/photoMode="group"/);
  assert.match(exactly.nextStep,/photoInfo.*photoTreatment/);
  const customItems=[{asset:'I1',photoMode:'group',photoTreatment:'auto'},
    {asset:'I2',photoMode:'single',photoTreatment:'original'}];
  const request={sourceId:exactly.sourceId,outputId};
  const preflight=await call(design,{...request,detail:['grid','free'].map(type=>({type,items:customItems}))});
  assert.match(preflight.nextStep,/quantity.*photoMode="group"/);
  for (const card of preflight.preview.detail) {
    assert.deepEqual(card.items.map(i=>[i.photoMode,i.quantity]),[['group',2],['single',1]]);
    assert.deepEqual(card.items.map(i=>i.photoTreatment),['auto','original']);
    assert.deepEqual(card.items.map(i=>i.photoInfo),exactly.assets.map(a=>a.photoInfo));
    assert.equal(card.items[0].kind,'mic');
    assert.equal(card.items[0].caption,'MC-22 × 2');
  }
  for (const invalid of [
    {type:'grid',items:[{asset:'I1',photoMode:'unknown'},customItems[1]]},
    {type:'free',items:[customItems[0],{asset:'I2',x:40}]},
    {type:'raw',items:[customItems[0]]},
    {type:'free',items:[{asset:'I1',photoTreatment:'remote'},{asset:'I2'}]},
    {type:'free',items:[{asset:'I1',photoTreatment:'auto'},{asset:'I2',crop:{left:4}}]},
    {type:'raw',items:[{asset:'I1',photoTreatment:'original'}]},
  ]) await call(design,{...request,detail:[invalid,{type:'grid',items:customItems}]},'INVALID_DESIGN');
  const combo=await call(compose,{...set,members,transient:{requirements:'本次会议演示用，保留指定音箱'}});
  const {sourceId}=combo;
  assert.deepEqual(combo.members.map(({model,quantity})=>({model,quantity})),[pin('SP-1',2),pin('MC-22',2),pin('AM-30'),pin('DP-40')]);
  assert.deepEqual((await call('workbench_status')).ecommerceBrief,brief);
  assert.equal(new Set(combo.assets.map(a=>a.productId)).size,4);
  assert.ok(combo.facts.every(f=>combo.members.find(m=>m.id===f.productId)?.model===f.model));
  assert.doesNotMatch(JSON.stringify(combo),/SP-10|21000|MC-23|bytes|digest|base64/);
  assert.equal((await call('workbench_view_ecommerce_assets',{sourceId,assetIds:['I1','I4']})).parts.length,2);
  await call(design,{sourceId,outputId,count:4},'KIT_BRIEF_CONFLICT');
  const draft=await call(design,{sourceId,outputId});
  assert.equal(combo.suggestedKitLayout.layout,'focus');
  assert.ok(combo.assets.some(a=>a.aspect>0));
  for (const {photoInfo:info} of combo.assets) {
    assert.deepEqual(Object.keys(info).sort(),['isolated','pale','sourceHeight','sourceWidth','subjectHeight','subjectWidth']);
    assert.equal(info.isolated,true);
    assert.deepEqual([info.sourceWidth,info.sourceHeight],[640,600]);
    assert.ok(info.subjectWidth>0 && info.subjectWidth<=640 && info.subjectHeight>0 && info.subjectHeight<=600);
  }
  assert.doesNotMatch(JSON.stringify(draft.preview),/mask|inset|data:image|base64|bytes|digest/);
  assert.equal(draft.preview.main[0].subtitle,'');
  assert.equal(draft.preview.main[0].kitLayout,combo.suggestedKitLayout.layout);
  assert.equal(draft.preview.main[4].kitLayout,'white');
  const alternate=await call(design,{sourceId,outputId,kitLayout:'scene'});
  assert.equal(alternate.preview.detail[0].kitLayout,'scene');
  await call(design,{sourceId,outputId,kitLayout:'invalid'},true);
  const {sku}=draft.product;
  assert.equal(draft.mainCount,6);
  assert.equal(draft.preview.main[0].items[0].caption,'SP-1 × 2');
  assert.equal(draft.preview.parameters.length,combo.facts.length);
  const folder=path.join(rootDir,'products',sku);
  assert.ok(!fs.existsSync(folder) && !fs.existsSync(outputRoot));
  const save={designId:draft.designId,outputId,save:true};
  fs.writeFileSync(display,data.replace('60 Hz','90 Hz'));
  await call(design,save,'DESIGN_STALE');
  fs.writeFileSync(display,data);
  await share({brief:{...brief,count:5},outputId});
  await call(design,save,'DESIGN_STALE');
  await share({brief,outputId});
  const template=t=>saveWorkbenchConfig(rootDir,{mcpDesigns:{'ecommerce-detail':{...layout,template:t}}});
  template('ecom-flagship');
  await call(compose,{...set,members},'DESIGN_STALE');
  template(layout.template);
  const receipt=await call(design,save);
  assert.deepEqual(receipt.product,{sku});
  assert.equal(receipt.exportStatus,'saved');
  await call(design,save,'DESIGN_EXPIRED');
  assert.equal((await call(design,{sourceId,outputId})).product.sku,sku+'-2');
  await call(design,{sourceId,outputId,newSku:sku},'DESIGN_SKU_EXISTS');
  assert.deepEqual(fs.readFileSync(file),raw);
  assert.equal(fs.readFileSync(display,'utf8'),data);
  assert.equal(fs.readdirSync(path.join(folder,'images')).length,4);
  assert.doesNotMatch(fs.readFileSync(path.join(folder,'spec.yaml'),'utf8'),/本次会议|讲解|SP-10|99887766|底价|MC-23/);
  assert.ok((await call('workbench_qa_check',receipt.product)).ecommerce.ok);
  const images=await call('workbench_run_ecommerce',{...receipt.product,outputId});
  assert.equal(images.exportStatus,'exported');
  assert.equal(images.template.id,layout.template);
  assert.ok(images.historySaved);
  assert.equal(images.exportedImages.filter(i=>i.file.startsWith('main/')).length,6);
  assert.ok(images.exportedImages.some(i=>i.file.startsWith('full/')));
  assert.ok(images.exportedImages.some(i=>i.file.includes('shop-specs')));
  for (const item of images.exportedImages) {
    assert.ok(item.path.startsWith(outputRoot+path.sep));
    assert.equal(imageSize(fs.readFileSync(item.path)).width,item.width);
  }
  const html=fs.readFileSync(images.htmlPath,'utf8');
  for (const text of ['音箱','话筒','功放','显示屏','心形','1920','80 W','8 Ω','产品技术参数']) assert.ok(html.includes(text),text);
  assert.doesNotMatch(html.replace(/<[^>]*>/g,''),/SP-1|MC-22|AM-30|DP-40/);
  assert.doesNotMatch(html,/class="kit-(?:legend|index)|alt="[^"]* × \d+/);
  assert.doesNotMatch(html,/SP-10|MC-23|99887766|禁止外发字段|本次会议|远程讲解/);
  assert.ok(html.lastIndexOf('data-slice="shop-specs"')>html.lastIndexOf('data-slice="shop-detail-'));
  const withScene=await call(design,{sourceId,outputId,sceneBackgrounds:'auto',sceneMode:'shared',newSku:'MEETING-SET'});
  assert.equal(withScene.scenePlan.use,'meeting');
  assert.equal(withScene.scenePlan.jobs.length,1);
  assert.doesNotMatch(withScene.scenePlan.jobs[0].prompt,/本次会议|SP-1|MC-22|AM-30|DP-40|99887766/);
  const scene=createCanvas(640,640), g=scene.getContext('2d');
  g.fillStyle='#625433';g.fillRect(0,0,640,640);
  fs.writeFileSync(path.join(withScene.inbox,withScene.scenePlan.jobs[0].filename),scene.toBuffer('image/png'));
  const checked=await call('workbench_attach_ecommerce_scenes',{sceneId:withScene.sceneId,outputId});
  assert.equal(checked.sceneUsage.main,5);
  assert.equal(checked.sceneUsage.white,1);
  assert.deepEqual(withScene.scenePlan.skipped,[{part:'main',number:5,reason:'白底图'}]);
  const savedScene=await call(design,{designId:checked.designId,outputId,save:true});
  const reviewed=await call('workbench_qa_check',savedScene.product);
  assert.equal(reviewed.ecommerce.ok,true);
  assert.deepEqual(reviewed.ecommerce.sceneUsage,checked.sceneUsage);
  const exported=await call('workbench_run_ecommerce',{...savedScene.product,outputId});
  assert.match(fs.readFileSync(exported.htmlPath,'utf8'),/class="shop-background"/);
  const faithful={...brief,photoProcessing:'faithful'};
  assert.deepEqual(await share({brief:faithful,outputId}),faithful);
  assert.deepEqual((await call('workbench_status')).ecommerceBrief,faithful);
  const photos=await call(catalog,{sources});
  assert.deepEqual(photos.brief,faithful);
  const choice={catalogId:photos.catalogId,outputId,members};
  const preserve=await call(compose,choice);
  assert.equal(preserve.brief.photoProcessing,'faithful');
  assert.match(preserve.nextStep,/AI 保真处理.*授权.*compare:true.*photoReviews.*cover:true/);
  assert.ok(!preserve.parts);
  const repair=await call(compose,{...choice,transient:{photoProcessing:'repair'}});
  assert.equal(repair.brief.photoProcessing,'repair');
  assert.match(repair.nextStep,/AI 修复副本.*compare:true.*指定产品图.*本机对比确认.*photoReviews/);
  assert.ok(!repair.parts);
  {
    // Simulate the connected client's choices with fictional material. Neither
    // selecting a mode nor a successful preview is an approval to use a repair.
    const assetIds=preserve.assets.map(a=>a.id);
    const photoReviews=assetIds.map((asset,i)=>({asset,photoMode:i?'single':'group',cover:true,
      photoTreatment:i?'auto':'original'}));
    const photoRequest={sourceId:preserve.sourceId,outputId,photoReviews};
    const repairTool='workbench_prepare_ecommerce_repairs';
    const prepare={sourceId:repair.sourceId,outputId,assetIds:['I1'],authorized:true};
    await call(design,photoRequest,'PHOTO_REVIEW_REQUIRED');
    await call(repairTool,{...prepare,authorized:false},'REPAIR_AUTH_REQUIRED');
    await call(repairTool,{...prepare,sourceId:preserve.sourceId},'REPAIR_AUTH_REQUIRED');
    await call(repairTool,prepare,'PHOTO_REVIEW_REQUIRED');
    for (const {sourceId} of [preserve,repair]) {
      const compared=await call('workbench_view_ecommerce_assets',{sourceId,assetIds,compare:true});
      assert.equal(compared.parts.length,assetIds.length);
      assert.deepEqual(compared.comparisons.map(r=>r.asset),assetIds);
      for (const part of compared.parts) assert.equal(imageSize(Buffer.from(part.data,'base64')).width,576);
    }
    await call(design,{...photoRequest,photoReviews:photoReviews.slice(1)},'PHOTO_REVIEW_REQUIRED');
    await call(design,{...photoRequest,photoReviews:[...photoReviews,photoReviews[0]]},'PHOTO_REVIEW_REQUIRED');
    const reviewed=await call(design,photoRequest);
    assert.deepEqual(reviewed.preview.photoReview,{selected:assetIds,approvedRepairs:[]});
    for (const screen of [reviewed.preview.main[0],reviewed.preview.main[4],reviewed.preview.detail[0]]) {
      assert.equal(screen.items[0].photoTreatment,'original');
      assert.equal(screen.items[0].photoMode,'group');
      assert.equal(screen.items[0].quantity,2);
    }
    const task=await call(repairTool,prepare);
    await call(design,{...photoRequest,sourceId:repair.sourceId},'REPAIR_APPROVAL_REQUIRED');
    assert.equal(task.exportStatus,'awaiting_photo_repair');
    const updated={...photoRequest,sourceId:repair.sourceId,repairId:task.repairId,newSku:'REPAIRED-KIT'};
    const local=async (action,fields={},status=200)=>{
      const response=await fetch(url+'/api/pdp/photo-repairs',{method:'POST',
        headers:{origin:url,'X-PMW-Session':desktopSession,'content-type':'application/json'},
        body:JSON.stringify({outputId,action,...fields})});
      const result=await response.json();
      assert.equal(response.status,status,JSON.stringify(result).slice(0,150));
      return result;
    };
    const ticket={id:task.repairId};
    assert.ok((await local('list')).repairs.some(r=>r.id===ticket.id));
    await local('preview',ticket,400);
    const copy=path.join(task.inbox,task.jobs[0].filename);
    const {width,height}=imageSize(fs.readFileSync(path.join(task.inbox,task.jobs[0].original)));
    const candidate=createCanvas(width,height);
    candidate.getContext('2d').fillRect(20,20,width-40,height-40);
    fs.writeFileSync(copy,candidate.toBuffer('image/png'));
    await call(design,updated,'REPAIR_APPROVAL_REQUIRED');
    const actual=await local('preview',ticket);
    assert.equal(actual.approved,false);
    for (const key of ['originalUrl','repairedUrl']) assert.match(actual.jobs[0][key],/^data:image\/png;base64,/);
    const digests=actual.jobs.map(({asset,digest,sourceDigest})=>({asset,digest,sourceDigest}));
    await local('approve',{...ticket,digests:[]},400);
    assert.equal((await local('approve',{...ticket,digests})).approved,true);
    const ready=await call(design,updated);
    assert.deepEqual(ready.preview.photoReview.approvedRepairs,['I1']);
    const fixedSave={designId:ready.designId,outputId,save:true};
    fs.writeFileSync(copy,fs.readFileSync(path.join(task.inbox,task.jobs[0].original)));
    await call(design,fixedSave,'REPAIR_APPROVAL_REQUIRED');
    fs.writeFileSync(copy,candidate.toBuffer('image/png'));
    const result=await call(design,fixedSave);
    const repaired=path.join(rootDir,'products',result.product.sku);
    assert.ok(fs.readdirSync(path.join(repaired,'images')).some(f=>f.startsWith('pmw-repaired-')));
    const fixedOutput=await call('workbench_run_ecommerce',{...result.product,outputId});
    assert.ok(fs.readFileSync(fixedOutput.htmlPath,'utf8').includes(actual.jobs[0].repairedUrl));
    assert.deepEqual(fs.readFileSync(file),raw);
  }
  assert.deepEqual((await call('workbench_status')).ecommerceBrief,faithful);
  await call(compose,{...choice,transient:{photoProcessing:'remote'}},'KIT_BRIEF_INVALID');
  await share({brief:null,outputId});
  assert.equal((await call('workbench_status')).ecommerceBrief,null);
  // A lock on the second page must resolve to the same model without fuzzy
  // matches or needing to reload the list in a different order.
  const many=path.join(dir,'多款.csv');
  fs.writeFileSync(many,'型号,产品名称,频率响应\n'+Array.from({length:13},(_,i)=>'PA-'+(i+1)+',音箱,55–18000 Hz').join('\n'));
  fs.writeFileSync(path.join(dir,'PA-13.png'),picture('speaker'));
  await share({brief:{...brief,mode:'fixed',members:[pin('PA-13',3)]},outputId});
  const start=await call(catalog,{sources:[{file:many}]});
  assert.equal(start.pages,2);
  assert.equal(start.products.length,12);
  const end=await call(catalog,{catalogId:start.catalogId,page:2});
  assert.equal(end.products[0].id,start.locked[0].productId);
  assert.equal(end.products[0].model,'PA-13');
  await call(catalog,{catalogId:start.catalogId,page:3},true);
  const only=await call(compose,{catalogId:start.catalogId,outputId});
  assert.deepEqual(only.members.map(({model,quantity})=>({model,quantity})),[pin('PA-13',3)]);
  saveWorkbenchConfig(rootDir,{ecommerceBrief:{mode:'fixed',members:[],unsupported:'unshared-field'}});
  const broken=await call('workbench_status');
  assert.ok(broken.ecommerceBriefError);
  assert.doesNotMatch(JSON.stringify(broken),/unshared-field/);
  await call(catalog,{sources:[{file:many}]},'KIT_BRIEF_INVALID');
  await share({brief,outputId});
  assert.deepEqual((await call('workbench_status')).ecommerceBrief,brief);
  console.log('✓ MCP 多表套装通过，覆盖常用要求、临时调整、三种选款模式、设计预检、质检与实际出图。');
  if(values['out-root']) console.log(images.outDir);
} finally {
  server.close();
  child.stdin.end();
  if (child.exitCode==null) await once(child,'exit');
  if (!values['out-root'] && path.dirname(tmp)===parent && path.basename(tmp).startsWith('mcp-kit-')) fs.rmSync(tmp,{recursive:true,force:true});
}
