// Fictional, offline end-to-end renders for both listing entry points.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { imageSize } from 'image-size';
import * as yaml from 'js-yaml';
import { loadWorkflowDefinition, listWorkflows } from '../core/registry.mjs';
import { outputId, requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { inspectListingSource, renderListingMedia } from '../core/listing-media.mjs';
import { mixedKit, legacyPlan } from './fixture-kit-mixed.mjs';

const appRoot=path.resolve(import.meta.dirname,'..');
const {values}=parseArgs({options:{'out-root':{type:'string'}}});
const parent=requireOutputRoot({rootDir:appRoot,outRootOverride:values['out-root'] ?? os.tmpdir()});
fs.mkdirSync(parent,{recursive:true});
const tmp=fs.mkdtempSync(path.join(parent,'listing-media-'));
try {
  const rootDir=prepareDesktopWorkspace({appRoot,workspace:path.join(tmp,'workspace')});
  const workflowFile=path.join(rootDir,'workflows/ecommerce-detail/workflow.yaml');
  const original=yaml.load(fs.readFileSync(workflowFile,'utf8'));
  original.presets['pdd-mobile'].width=820;
  fs.writeFileSync(workflowFile,yaml.dump(original));
  assert.equal(loadWorkflowDefinition(rootDir,'ecommerce-detail').presets['pdd-mobile'].width,820);
  delete original.presets['pdd-mobile'];
  const older=yaml.dump(original);
  fs.writeFileSync(workflowFile,older);
  assert.equal(listWorkflows(rootDir).find(w=>w.id==='ecommerce-detail').presets['pdd-mobile'].width,750);
  assert.equal(fs.readFileSync(workflowFile,'utf8'),older);
  const outputRoot=requireOutputRoot({rootDir,outRootOverride:path.join(tmp,'output')});
  const jd={rootDir,platform:'jd',sku:'LAB-A',mode:'studio'};
  const pdd={rootDir,platform:'pdd',sku:'LAB-KIT',mode:'mcp'};
  assert.throws(()=>inspectListingSource(jd),{code:'OUTPUT_PATH_REQUIRED'});
  saveWorkbenchConfig(rootDir,{paths:{outputRoot},mcpDesigns:{'ecommerce-detail':{template:'ecom-stage-orange'}}});
  for (const sku of ['','..','studio-demo','../LAB-A','C:/test']) assert.throws(()=>inspectListingSource({...jd,sku}));
  const fixture=await mixedKit();
  const folder=path.join(rootDir,'products',jd.sku);
  fs.mkdirSync(path.join(folder,'images'),{recursive:true});
  const images=['front','rear'];
  images.forEach((key,i)=>fs.writeFileSync(path.join(folder,'images',key+'.jpg'),
    fixture.assets.find(a=>a.id===['processor','rear'][i]).bytes));
  const file=path.join(folder,'spec.yaml');
  const single={
    meta:{brand:'音响实验室',title:'音频处理器',model:'LAB-A'},
    sections:[
      {type:'hero',title:'数字音频处理器',image:'front.jpg',description:'客户电话 13012345678'},
      {type:'spec_sheet',groups:[{title:'信号接口',rows:[{label:'输入通道',value:'8 路'},{label:'成本',value:'123789'}]}]},
    ],
    variants:{version:1,scope:'shop',columns:['颜色'],rows:[['灰色款','灰色'],['深色款','黑色']]},
  };
  fs.writeFileSync(file,JSON.stringify(single));
  fs.writeFileSync(path.join(folder,'unbound.csv'),'型号,参数项,参数值\nLAB-A,输出通道,9999路\n');
  const {fingerprint,context}=inspectListingSource(jd);
  assert.deepEqual(context.attributes,[{name:'输入通道',value:'8 路'}]);
  assert.deepEqual(context.variants,['灰色款','深色款']);
  assert.equal(context.brand,'音响实验室');
  assert.equal(context.isKit,false);
  assert.equal(context.hasSavedLayout,false);
  assert.deepEqual(context.images.map(im=>im.id),['I1','I2']);
  assert.doesNotMatch(JSON.stringify(context),/客户|123789|13012345678|9999|\.jpg|unbound|spec\.yaml|directory|workspace/i);
  const args={...jd,fingerprint,outputId:outputId(rootDir,outputRoot)};
  await assert.rejects(renderListingMedia({...args,outputId:'other'}),{code:'OUTPUT_TARGET_MISMATCH'});
  await assert.rejects(renderListingMedia({...args,plan:{main:['I9']}}),/图片编号/);
  await assert.rejects(renderListingMedia({...args,plan:{dir:folder}}),/组图字段/);
  await assert.rejects(renderListingMedia({...args,plan:{title:'sk-my-secret-api-key'}}),/公开/);
  fs.writeFileSync(file,JSON.stringify({...single,meta:{...single.meta,title:'变更后'}}));
  await assert.rejects(renderListingMedia(args),{code:'LISTING_STALE'});
  fs.writeFileSync(file,JSON.stringify(single));
  const product=await renderListingMedia({...args,plan:{main:['I2','I1'],detail:['I1','I2'],title:'数字音频处理器',subtitle:'输入与输出接口展示'}});
  assert.equal(product.preset,'jd-mobile');
  assert.equal(product.template,'ecom-clean-light');
  assert.equal(product.main.length,5);
  assert.ok(product.detail.length>=2);
  assert.equal(imageSize(fs.readFileSync(product.detail[0])).width,1500);
  const preview=fs.readFileSync(path.join(product.outDir,'main-preview.html'),'utf8');
  assert.ok(preview.includes('输入与输出接口展示'));
  const first=preview.split('data-slice="shop-main-01"')[1].split('</section>')[0];
  assert.ok(first.includes(fixture.assets.find(a=>a.id==='rear').bytes.toString('base64')));
  const detail=fs.readFileSync(path.join(product.outDir,'preview.html'),'utf8');
  assert.ok(detail.split('data-slice="shop-detail-01"')[1].split('</section>')[0]
    .includes(fixture.assets.find(a=>a.id==='processor').bytes.toString('base64')));
  assert.equal(fs.readFileSync(file,'utf8'),JSON.stringify(single));

  const kitDir=path.join(rootDir,'products',pdd.sku);
  fs.mkdirSync(path.join(kitDir,'images'),{recursive:true});
  for (const {file,bytes} of fixture.assets) fs.writeFileSync(path.join(kitDir,file),bytes);
  const kit=JSON.stringify({meta:{title:fixture.title,model:fixture.model},sections:[],ecommerce:legacyPlan(fixture,'scene')});
  fs.writeFileSync(path.join(kitDir,'spec.yaml'),kit);
  const inspected=inspectListingSource(pdd);
  assert.ok(inspected.context.isKit && inspected.context.hasSavedLayout);
  const kitArgs={...pdd,outputId:args.outputId,fingerprint:inspected.fingerprint};
  await assert.rejects(renderListingMedia({...kitArgs,plan:{title:'设备 × 3'}}),/型号和数量/);
  await assert.rejects(renderListingMedia({...kitArgs,plan:{detail:['I1']}}),/套装/);
  const combo=await renderListingMedia({...kitArgs,plan:{kitLayout:'focus',title:'会议室发言与扩声'}});
  assert.equal(combo.preset,'pdd-mobile');
  assert.equal(combo.template,'ecom-stage-orange');
  assert.equal(combo.main.length,5);
  assert.ok(combo.detail.length>=6);
  assert.equal(imageSize(fs.readFileSync(combo.detail[0])).width,750);
  const desktop=fs.readFileSync(path.join(combo.outDir,'main-preview.html'),'utf8');
  assert.ok(desktop.includes('会议室发言与扩声'));
  assert.ok(desktop.includes('data-kit-layout="focus" data-slice="shop-main-01"'));
  assert.ok(desktop.includes('data-kit-layout="white" data-slice="shop-main-05"'));
  assert.ok(!desktop.includes('SP-18 ×'));
  assert.equal(fs.readFileSync(path.join(kitDir,'spec.yaml'),'utf8'),kit);
  // A kit selection is not reused on the next JD single, and the single
  // render does not overwrite the kit choice for subsequent requests.
  saveWorkbenchConfig(rootDir,{mcpDesigns:{'ecommerce-detail':{template:'ecom-kit-focus'}}});
  const asSingle={...jd,mode:'mcp'};
  const switched=await renderListingMedia({...asSingle,outputId:args.outputId,
    fingerprint:inspectListingSource(asSingle).fingerprint});
  assert.equal(switched.template,'ecom-clean-light');
  assert.ok(switched.warnings.some(text=>text.includes('套装模板')));
  const picked=await renderListingMedia({...kitArgs,fingerprint:inspectListingSource(pdd).fingerprint});
  assert.equal(picked.template,'ecom-kit-focus');
  assert.match(fs.readFileSync(path.join(picked.outDir,'main-preview.html'),'utf8'),/data-shop-style="kit-focus"/);
  for (const result of [product,combo]) {
    assert.ok(result.main.every(f=>path.dirname(f)===path.join(result.outDir,'main')));
    assert.ok(result.detail.every(f=>path.dirname(f)===path.join(result.outDir,'slices')));
    if (values['out-root']) console.log(result.preset,result.outDir);
  }
  console.log('✓ 京东与拼多多上架实图、单品选图与套装、隐私、版本及原稿保护。');
} finally {
  if (values['out-root']===undefined && path.dirname(fs.realpathSync(tmp))===fs.realpathSync(parent) &&
      path.basename(tmp).startsWith('listing-media-')) fs.rmSync(tmp,{recursive:true,force:true});
}
