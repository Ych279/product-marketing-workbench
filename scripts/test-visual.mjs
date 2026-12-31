import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { imageSize } from 'image-size';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { outputId, requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { mixedKit, legacyPlan } from './fixture-kit-mixed.mjs';
import { inspect,readDraft,draftImage } from '../core/listings.mjs';
import { normalizeAIListing } from '../core/listing-fields.mjs';
import { createListingApi } from '../core/studio/listing.mjs';
import { createListingTools } from '../core/mcp/listing.mjs';
import { requestPlate } from '../core/ai.mjs';
import { sceneJobs } from '../core/visual-scenes.mjs';

const appRoot=path.resolve(import.meta.dirname,'..');
const {values}=parseArgs({options:{'out-root':{type:'string'},'hero-plate':{type:'string'},'detail-plate':{type:'string'}}});
const base=requireOutputRoot({rootDir:appRoot,outRootOverride:values['out-root']??os.tmpdir()});
fs.mkdirSync(base,{recursive:true});
const tmp=fs.mkdtempSync(path.join(base,'visual-'));
function bg(index) {
  const file=values[index===0?'hero-plate':'detail-plate'];
  if(file && index<2) return fs.readFileSync(file);
  const canvas=createCanvas(1024,1024),g=canvas.getContext('2d');
  const gradient=g.createLinearGradient(0,0,1024,1024);
  gradient.addColorStop(0,'#212025');gradient.addColorStop(1,['#96959b','#cbaa92','#508694'][index]);
  g.fillStyle=gradient;g.fillRect(0,0,1024,1024);
  g.fillStyle='#514036';g.fillRect(0,775,1024,249);
  return canvas.toBuffer('image/png');
}
try {
  const rootDir=prepareDesktopWorkspace({appRoot,workspace:path.join(tmp,'ws')});
  const outputRoot=requireOutputRoot({rootDir,outRootOverride:path.join(tmp,'output')});
  const config=model=>({provider:'openai-compatible',baseUrl:'https://'+model+'.invalid/v1',model,apiKey:model+'-fictional-secret'});
  const bytes=bg(2);
  const native={...config('gallery'),provider:'gemini',baseUrl:''};
  const image=await requestPlate(native,'摄影棚',async(url,options)=>{
    assert.match(url,/gallery:generateContent$/);
    assert.equal(options.redirect,'error');
    assert.deepEqual(JSON.parse(options.body).contents[0].parts,[{text:'摄影棚'}]);
    return Response.json({candidates:[{content:{parts:[{inlineData:{data:bytes.toString('base64')}}]}}]});
  });
  assert.deepEqual(image,bytes);
  await assert.rejects(requestPlate(config('painter'),'空场景',async()=>Response.json({data:[{url:'https://example.invalid/picture'}]})),/内嵌图片/);
  saveWorkbenchConfig(rootDir,{paths:{outputRoot},ai:{text:config('writer'),image:config('painter')}});
  const fixture=await mixedKit();
  const req={platform:'jd',sku:'LAB-KIT',outputId:outputId(rootDir,outputRoot),visual:true,sceneBudget:2};
  const dir=path.join(rootDir,'products',req.sku);
  fs.mkdirSync(path.join(dir,'images'),{recursive:true});
  for(const {file,bytes} of fixture.assets) fs.writeFileSync(path.join(dir,file),bytes);
  const spec=JSON.stringify({meta:{title:fixture.title,model:fixture.model},sections:[],ecommerce:legacyPlan(fixture,'scene')});
  fs.writeFileSync(path.join(dir,'spec.yaml'),spec);
  const {context}=await inspect(rootDir,req,'studio');
  const {devices,facts}=context.visual;
  assert.equal(devices.length,7);
  const device=m=>devices.find(d=>d.model===m);
  const cover=m=>device(m).cover;
  const fact=m=>facts.find(f=>f.device===device(m).id).id;
  const shot=(layout,title,scene,models=[],extra={})=>({layout,title,scene,...(models.length?{images:models.map(cover)}:{}),...extra});
  const setting={space:'小会议室',light:'暖色侧光',surface:'胡桃木桌面'};
  const mics=['MX-140C','MX-140D'];
  const main=[
    shot('hero','会议室扩声套装','generate',[],{subtitle:'桌面发言与吸顶扩声',setting}),
    shot('focus','主席与代表发言','studio',mics),
    shot('signal','数字音频处理','ink',['EQ-84']),
    shot('metrics','吸顶扬声器','linen',['SP-18'],{facts:[fact('SP-18')]}),
    {layout:'white'},
  ];
  const detail=[
    shot('flow','会议声音怎样传递','ink',[],{subtitle:'从发言席到吸顶扬声器'}),
    shot('focus','桌面拾音与会议主机','generate',['MX-14',...mics],{setting:{...setting,space:'培训教室',light:'明亮日光'}}),
    shot('signal','音频信号处理','ink',['EQ-84'],{facts:[fact('EQ-84')]}),
    shot('metrics','功放与吸顶扩声','linen',['AM-16','SP-18'],{facts:[fact('SP-18')]}),
    shot('gallery','电源时序器','studio',['PW-08']),
  ];
  let answer={fields:{title:'会议扩声套装'},plan:{visual:{main,detail}}};
  assert.throws(()=>sceneJobs(answer,{sceneBudget:1}),/超出/);
  function invalid(fn,pattern) {
    const bad=structuredClone(answer);
    fn(bad.plan.visual);
    assert.throws(()=>normalizeAIListing({...bad,context,rootDir,platform:'jd'}),pattern);
  }
  invalid(s=>s.main[4].scene='generate',/白底/);
  invalid(s=>s.main[1].title='MX-14',/型号/);
  invalid(s=>s.main[1].images=['I345'],/原图/);
  invalid(s=>s.main[0].setting.space='客户公寓',/可选环境/);
  invalid(s=>s.main[3].facts=[fact('EQ-84')],/参数/);
  invalid(s=>s.main[1].title=s.main[0].title,/重复标题/);
  let images=0,writes=0;
  const api=createListingApi(rootDir,{fetchImpl:async(url,options)=>{
    const payload=JSON.parse(options.body);
    assert.doesNotMatch(options.body,/secret|workspace|images\/|\.jpg|\.png|LAB-KIT|data:image/i);
    if(url.includes('painter')) {
      assert.equal(url,'https://painter.invalid/v1/images/generations');
      assert.doesNotMatch(options.body,/MX-|SP-18|客户|安装|事实|秘密|主席|扩声套装|images|原图|商品资料|京东|[A-Z]:\\/);
      return Response.json({data:[{b64_json:bg(images++).toString('base64')}]});
    }
    assert.match(options.body,/visual/);
    writes++;
    return Response.json({choices:[{message:{content:JSON.stringify(answer)}}]});
  }});
  const post=(action,p=req)=>api.handle('POST',action,{outputId:req.outputId,...p});
  const read=row=>readDraft(rootDir,{id:row.id,outputId:req.outputId});
  const generate=async p=>{
    const {token}=await post('preview',p);
    return post('generate',{...p,token,confirmed:true});
  };
  const stage=await generate(req);
  assert.equal(writes,1);assert.equal(images,0);
  assert.equal(stage.status,'awaiting_scenes');assert.equal(stage.jobs.length,2);
  const result=await post('scenes',{token:stage.token,confirmed:true});
  await assert.rejects(post('scenes',{token:stage.token,confirmed:true}),/重新预览/);
  const first=read(result);
  assert.equal(images,2);assert.equal(first.main.length,5);
  assert.ok(first.detail.length>5);
  assert.equal(Object.keys(first.plates).length,2);
  const white=await loadImage(draftImage(rootDir,first,'main',4));
  const canvas=createCanvas(1500,1500),g=canvas.getContext('2d');
  g.drawImage(white,0,0);
  assert.deepEqual([...g.getImageData(1,1,1,1).data],[255,255,255,255]);
  const preview=fs.readFileSync(path.join(first.outDir,'main-preview.html'),'utf8');
  assert.match(preview,/vp-main/);
  assert.doesNotMatch(preview,/MX-14|SP-18|kit-caption">/);
  for(const f of first.main) assert.equal(imageSize(fs.readFileSync(f.path)).width,1500);
  if(values['out-root']) console.log(first.outDir);
  const saved=await post('save',{id:first.id,version:1,fields:{...first.fields,title:'商家手动修改',skus:[{name:'原套装',price:'730',stock:'35'}]},
    main:[0,2,1,3,4],detail:first.detail.map((_,i)=>i)});
  const lock=await post('lock',{id:first.id,version:saved.version,kind:'main',index:1});
  const single=(kind,index)=>({...req,redesign:{id:first.id,version:lock.version,kind,index}});
  await assert.rejects(post('preview',single('main',1)),/锁定/);
  await assert.rejects(post('preview',single('detail',5)),/参数/);
  const ext={...single('detail',1),mode:'mcp'};
  const previewTask=await post('preview',ext);
  const task=await post('task',{...ext,token:previewTask.token,confirmed:true});
  const call=createListingTools(rootDir);
  const inspected=await call('workbench_inspect_listing',{taskId:task.taskId,outputId:req.outputId});
  assert.doesNotMatch(JSON.stringify(inspected),/商家手动修改|secret|730|价格字段/);
  const ticket={listingId:inspected.listingId,outputId:req.outputId};
  const redo=await call('workbench_prepare_listing',{...ticket,plan:{screen:{...detail[1],setting:{...setting,space:'学术报告厅'}}}});
  assert.equal(redo.scenePlan.jobs.length,1);
  const attach=()=>call('workbench_prepare_listing',{...ticket,attachScenes:true});
  await assert.rejects(attach(),/临时目录/);
  fs.writeFileSync(path.join(redo.scenePlan.inbox,redo.scenePlan.jobs[0].filename),bg(2));
  const completed=await attach();
  await assert.rejects(attach(),/过期/);
  const second=read({id:completed.draftId});
  const original=read(first);
  assert.equal(second.fields.skus[0].price,'730');assert.deepEqual(second.fields,original.fields);
  assert.deepEqual(second.main.map(x=>x.sha256),original.main.map(x=>x.sha256));
  assert.deepEqual(second.locks,original.locks);
  for(const [i,f] of second.detail.entries()) assert.equal(f.sha256===original.detail[i].sha256,i!==1);
  answer={plan:{screen:{layout:'white',framing:'close'}}};
  const whiteEdit=read(await generate(single('main',4)));
  assert.equal(images,2);assert.equal(whiteEdit.parentId,original.id);
  assert.deepEqual(whiteEdit.detail.map(x=>x.sha256),original.detail.map(x=>x.sha256));
  assert.notEqual(whiteEdit.main[4].sha256,original.main[4].sha256);
  const picture=await api.handle('GET','plate',{outputId:req.outputId,id:first.id,kind:'detail',index:'1'});
  assert.ok(imageSize(picture.image).height>=512);
  await assert.rejects(api.handle('GET','plate',{outputId:req.outputId,id:first.id,kind:'main',index:'4'}),/没有生成/);
  answer={plan:{screen:{layout:'hero',title:'小型会议室扩声',scene:'keep'}}};
  const keep=read(await generate({...single('main',0),sceneBudget:0}));
  assert.deepEqual(keep.plates,original.plates);
  assert.equal(images,2);
  assert.notEqual(keep.main[0].sha256,original.main[0].sha256);
  assert.deepEqual(keep.detail.map(x=>x.sha256),original.detail.map(x=>x.sha256));
  const openDraft=row=>api.handle('GET','draft',{outputId:req.outputId,id:row.id});
  assert.equal((await openDraft(second)).parentId,original.id);
  await post('delete',{id:original.id,version:original.version,confirmed:true});
  assert.throws(()=>read(first),{status:409});
  assert.ok(fs.existsSync(original.main[0].path));
  for (const child of [second,whiteEdit,keep]) {
    assert.deepEqual(read(child),child);
    assert.equal((await openDraft(child)).parentId,undefined);
    assert.ok(draftImage(rootDir,child,'main',0).length);
  }
  await post('delete',{id:second.id,version:second.version,confirmed:true});
  assert.throws(()=>read(second),{status:409});
  assert.deepEqual(read(keep),keep);
  assert.equal(fs.readFileSync(path.join(dir,'spec.yaml'),'utf8'),spec);
  await api.close();
  console.log('✓ 双入口视觉策划、空场景确认、原图与白底、单屏重做、锁定、参数归属和未改画面字节。');
} finally {
  if(values['out-root']===undefined && path.dirname(fs.realpathSync(tmp))===fs.realpathSync(base) &&
    path.basename(tmp).startsWith('visual-')) fs.rmSync(tmp,{recursive:true,force:true});
}
