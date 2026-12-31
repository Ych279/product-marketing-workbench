// Isolated, fictional series. No external model, store, or workstation data.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { createCanvas,loadImage } from '@napi-rs/canvas';
import { requireOutputRoot } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { runWorkflow } from '../core/runner.mjs';
import { addLogo } from '../core/brand-logos.mjs';
import { buildDesignPlan } from '../workflows/ecommerce-detail/design-cards.mjs';
import { normalizeComposition,prepareComposition,compositionCounts } from '../workflows/ecommerce-detail/composition.mjs';
import { planScenes } from '../workflows/ecommerce-detail/scene-plan.mjs';
import { speakerArt } from './fixture-speaker.mjs';

function fixture(n=3) {
  const members=[],assets=[],facts=[];
  for (let i=0;i<n;i++) {
    const productId='P'+(i+1),model='AX-'+(8+i*2);
    members.push({id:productId,model,category:'speaker',title:'舞台音箱'});
    assets.push({id:'I'+i,productId,name:'正面.svg',file:'images/'+model+'.svg'});
    const spec=(name,value,unit,condition='')=>facts.push({id:'F'+facts.length,productId,model,
      group:'扬声器',name,value,unit,condition});
    spec('低音单元',String(8+i*2),'英寸');
    spec('额定功率 RMS',String(60+i*30),'W','8 Ω');
    if (i!==1) spec('净重',String(9+i),'kg');
  }
  return {category:'series',title:'AX 系列舞台音箱',members,assets,facts};
}
const prepare=(p,assets)=>prepareComposition({ecommerce:p},'',undefined,new Set(assets.map(a=>a.file)));
for (let n=2;n<=8;n++) {
  const ctx=fixture(n);
  const p=buildDesignPlan(ctx,{count:5});
  assert.deepEqual(normalizeComposition(structuredClone(p)),p);
  assert.equal(p.main.length,5);
  assert.equal(p.main[4].scene,'white');
  assert.equal(p.main[4].items[0].image,ctx.assets[0].file);
  assert.ok(!p.main[4].title && !p.main[4].subtitle && !p.main[4].backgroundImage);
  assert.equal(p.detail.length,n+1);
  assert.deepEqual(p.detail.slice(1).map(c=>c.items[0].image),ctx.assets.map(a=>a.file));
  assert.deepEqual(p.main[0].items.map(i=>i.caption),ctx.members.map(m=>m.model));
  assert.ok(!p.main.some(c=>c.kitLayout || c.items.some(i=>'quantity' in i)));
  assert.ok(!p.includeTable);
  const prepared=prepare(p,ctx.assets);
  assert.equal(compositionCounts(prepared).seriesCount,n);
  assert.equal(compositionCounts(prepared).detailCount,n+3);
  assert.equal(prepared.sections.at(-1).id,'shop-specs');
  assert.equal(prepared.sections[1].id,'series-comparison');
  assert.equal(prepared.variants,null);
  const scene=planScenes(p,ctx,{sceneBackgrounds:'stage'});
  assert.deepEqual(scene.skipped,[{part:'main',number:5,reason:'白底图'}]);
  assert.ok(scene.jobs.every(job=>!job.prompt.includes('AX-')));
  p.main[0].backgroundImage='images/pmw-scene-'+'1'.repeat(64)+'.jpg';
  assert.deepEqual(normalizeComposition(p),p);
}
const ctx=fixture();
const wide=buildDesignPlan({...ctx,assets:ctx.assets.map(a=>({...a,width:1200,height:240}))});
assert.equal(wide.main[0].seriesLayout,'wide');
assert.deepEqual(normalizeComposition(wide),wide);
const main=buildDesignPlan({...ctx,facts:[]},{target:'main',count:1});
assert.equal(main.main[0].items.length,3);
assert.equal(main.detail.length,0);
const detail=buildDesignPlan(ctx,{target:'detail'});
assert.equal(detail.main.length,0);
const compare=prepare(detail,ctx.assets).sections[1].card.comparison;
assert.deepEqual(compare.rows[1],['AX-10','10 英寸','90 W（8 Ω）','']);
assert.equal(compare.rows[2][3],'11 kg');
for (const patch of [{members:ctx.members.slice(0,1)}, {assets:ctx.assets.slice(1)}, {title:'随箱套装'},
    {members:[ctx.members[0],{...ctx.members[1],category:'mic'},ctx.members[2]]},
    {facts:ctx.facts.slice(3)}, {title:'客户单号'}, {members:[{...ctx.members[0],quantity:1},...ctx.members.slice(1)]},
    {facts:ctx.facts.map((f,i)=>i?f:{...f,productId:'P2'})},
    {facts:ctx.facts.map((f,i)=>i===1?{...f,condition:''}:f)},
    {facts:ctx.facts.map((f,i)=>i?f:{...f,name:'采购价'})},
    {members:[ctx.members[0],{...ctx.members[1],model:'ＡＸ-８'}]}]) {
  assert.throws(()=>buildDesignPlan({...ctx,...patch}));
}
for (const options of [{main:main.main},{detail:detail.detail},{kitLayout:'scene'},{factIds:['F0','F1']}]) {
  assert.throws(()=>buildDesignPlan(ctx,options));
}
for (const change of [p=>p.includeTable=true,p=>p.specs[0].model='其他型号',
  p=>p.detail[1].items[0].image=ctx.assets[1].file,p=>p.detail[1].subtitle='借用参数',
  p=>p.main[0].backgroundImage=ctx.assets[0].file,p=>p.main[4].title='文字']) {
  const p=buildDesignPlan(ctx);
  change(p);
  assert.throws(()=>normalizeComposition(p));
}

const {values}=parseArgs({options:{'out-root':{type:'string'}}});
const appRoot=path.resolve(import.meta.dirname,'..');
const parent=requireOutputRoot({rootDir:appRoot,outRootOverride:values['out-root'] ?? os.tmpdir()});
fs.mkdirSync(parent,{recursive:true});
const tmp=fs.mkdtempSync(path.join(parent,'series-test-'));
try {
  const rootDir=prepareDesktopWorkspace({appRoot,workspace:path.join(tmp,'workspace')});
  const outRoot=requireOutputRoot({rootDir,outRootOverride:path.join(tmp,'samples')});
  const sku='AX-series',dir=path.join(rootDir,'products',sku);
  fs.mkdirSync(path.join(dir,'images'),{recursive:true});
  const ecommerce=buildDesignPlan(ctx,{size:800});
  const originals=ctx.assets.map((a,i)=>speakerArt().replaceAll('#eb7132',['#eb7132','#2288ff','#ee3344'][i]));
  for (const [i,a] of ctx.assets.entries()) fs.writeFileSync(path.join(dir,a.file),originals[i]);
  fs.writeFileSync(path.join(dir,'spec.yaml'),JSON.stringify({meta:{title:ctx.title},sections:[],ecommerce}));
  const logo=createCanvas(100,40),g=logo.getContext('2d');
  g.fillStyle='#ff7900';g.fillRect(0,0,100,40);g.fillStyle='#fff';g.font='bold 24px sans-serif';g.fillText('AX',33,29);
  const {id}=await addLogo(rootDir,{outRoot,name:'AX.png'},logo.toBuffer('image/png'));
  const {state}=await runWorkflow({rootDir,workflowId:'ecommerce-detail',options:{
    sku,outRoot,logo:id,logoPosition:'right',template:'ecom-flagship',preset:'jd-mobile',format:'png',quiet:true,
  }});
  assert.deepEqual(state.qa.errors,[]);
  const html=fs.readFileSync(state.htmlPath,'utf8'), gallery=fs.readFileSync(state.mainHtmlPath,'utf8');
  assert.match(html,/data-slice="series-comparison".*系列选型对比.*90 W（8 Ω）.*— 表示.*data-slice="shop-specs"/s);
  assert.ok(!html.includes('共用外观') && !html.includes('套装'));
  for (const [i,a] of ctx.assets.entries()) {
    assert.equal(fs.readFileSync(path.join(dir,a.file),'utf8'),originals[i]);
    assert.ok(html.includes('alt="'+ctx.members[i].model+'"'));
  }
  const white=gallery.match(/data-slice="shop-main-05"[^>]*>(.*?)<\/section>/s)?.[1];
  assert.ok(white && !/pdp-logo|shop-background/.test(white));
  assert.equal(white.replace(/<[^>]*>/g,'').trim(),'');
  const pic=await loadImage(fs.readFileSync(path.join(state.outDir,'main','05.png')));
  const canvas=createCanvas(800,800).getContext('2d');
  canvas.drawImage(pic,0,0);
  assert.deepEqual([...canvas.getImageData(0,0,1,1).data],[255,255,255,255]);
  if (values['out-root']) console.log(state.outDir);
  console.log('✓ 同系列逐款原图、型号归属、独立选型对比、白底、背景和电商导出通过。');
} finally {
  if (!values['out-root'] && path.dirname(fs.realpathSync(tmp))===fs.realpathSync(parent) &&
      path.basename(tmp).startsWith('series-test-')) fs.rmSync(tmp,{recursive:true,force:true});
}
