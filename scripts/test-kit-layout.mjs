// Local render checks with synthetic equipment. Pass --out-root to keep A/B
// samples and optionally --test-plate for an inspected, empty square scene.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { imageSize } from 'image-size';
import { addLogo } from '../core/brand-logos.mjs';
import { requireOutputRoot } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { openInbox, loadPlates, bindPlates, closeInbox } from '../core/mcp/scene-io.mjs';
import { runWorkflow } from '../core/runner.mjs';
import { revision } from '../core/studio/review.mjs';
import { normalizeComposition } from '../workflows/ecommerce-detail/composition.mjs';
import { kitNames } from '../workflows/ecommerce-detail/kit-labels.mjs';
import { buildDesignPlan } from '../workflows/ecommerce-detail/design-cards.mjs';
import { planScenes } from '../workflows/ecommerce-detail/scene-plan.mjs';
import { conferencePhoto } from './fixture-conference.mjs';
import { picture } from './kit-fixtures.mjs';

const rows = [
  ['host','other','CM-50','会议主机',1,'频率响应','60–18000','Hz'],
  ['chair','mic','CM-01C','主席单元',1,'拾音指向','心形'],
  ['delegate','mic','CM-01D','代表单元',4,'拾音指向','心形'],
  ['processor','other','DX-88','音频处理器',1,'采样率','48','kHz'],
  ['amp','amp','PA-208','功率放大器',1,'额定输出功率 RMS','80','W','8 Ω，每声道'],
  ['speaker','speaker','CS-18','吸顶音箱',4,'灵敏度','88','dB'],
  ['power','other','PS-10','电源时序器',1,'输出路数','8','路'],
  ['display','display','DP-28','显示屏',99,'分辨率','1920 × 1080','px'],
];
const photos=rows.map(([kind],i)=>kind==='display' ? picture(kind) : conferencePhoto(kind,{white:i%2===0}));
function fixture(n=7) {
  const members=[], assets=[], facts=[];
  for (const [i,[,category,model,title,quantity,name,value,unit='',condition='']] of rows.slice(0,n).entries()) {
    const productId='P'+(i+1), bytes=photos[i], {width,height}=imageSize(bytes);
    members.push({id:productId,model,category,title,quantity});
    assets.push({productId,id:'I'+(i+1),file:'images/'+model+'.png',name:model+'.png',
      bytes,digest:revision(bytes),width,height});
    facts.push({id:'F'+(i+1),productId,model,group:title,name,value,unit,condition});
  }
  return {category:'kit',model:'LAB-SET',title:'小型会议室扩声套装',brief:{requirements:'小型会议室扩声'},
    hasLogo:true,templateId:'ecom-stage-orange',members,assets,facts,sections:[]};
}
function checkItems(card,source) {
  assert.equal(card.items.length,source.members.length);
  for (const [i,m] of source.members.entries()) {
    const a=source.assets[i], item=card.items.find(it=>it.image===a.file);
    assert.equal(item.caption,m.model+' × '+m.quantity);
    assert.equal(item.quantity,m.quantity);
    assert.equal(item.kind,m.category);
    assert.equal(item.aspect,a.width/a.height);
  }
}
for (let n=1;n<=8;n++) {
  const source=fixture(n), plan=buildDesignPlan(source,{count:5});
  assert.deepEqual(buildDesignPlan(source,{count:5,kitLayout:'auto'}),plan);
  assert.deepEqual(normalizeComposition(plan),plan);
  assert.deepEqual(plan.specs.map(s=>s.model),source.members.map(m=>m.model));
  for (const card of [plan.main[0],plan.detail[0],plan.main[4]]) checkItems(card,source);
  assert.equal(plan.main[4].scene,'white');
  assert.equal(plan.main[4].kitLayout,'white');
  assert.ok(['scene','focus'].includes(plan.main[0].kitLayout));
  assert.equal(plan.detail[0].kitLayout,plan.main[0].kitLayout);
  assert.ok(!buildDesignPlan(source,{count:4}).main.some(c=>c.kitLayout==='white'));
}
const auto=source=>buildDesignPlan(source,{target:'main',count:1}).main[0].kitLayout;
assert.equal(auto(fixture(1)),'scene');
assert.equal(auto(fixture()),'focus');
assert.equal(auto({...fixture(),brief:{requirements:'舞台演出'}}),'scene');
const pair=fixture(2);
assert.equal(auto(pair),'scene');
pair.members[1].quantity=3;
assert.equal(auto(pair),'focus');
pair.assets[1].aspect=4;
assert.equal(auto(pair),'scene');
assert.throws(()=>buildDesignPlan(pair,{kitLayout:'white'}),{code:'INVALID_DESIGN'});
for (const patch of [{title:'标题'},{backgroundImage:'images/front.png'},{background:'#333333'}]) {
  const plan=buildDesignPlan(pair);
  Object.assign(plan.main[4],patch);
  assert.throws(()=>normalizeComposition(plan),{code:'INVALID_SHOP_PLAN'});
}

const {values}=parseArgs({options:{'out-root':{type:'string'},'test-plate':{type:'string'}}});
const appRoot=path.resolve(import.meta.dirname,'..');
const parent=requireOutputRoot({rootDir:appRoot,outRootOverride:values['out-root'] ?? os.tmpdir()});
function emptyScene() {
  if (values['test-plate']) return fs.readFileSync(values['test-plate']);
  const canvas=createCanvas(800,800), g=canvas.getContext('2d');
  const fill=g.createLinearGradient(0,0,800,680);
  fill.addColorStop(0,'#102134');fill.addColorStop(1,'#bca488');
  g.fillStyle=fill;g.fillRect(0,0,800,800);
  return canvas.toBuffer('image/png');
}
async function attach(rootDir,source,plan) {
  const scenes=planScenes(plan,source,{sceneBackgrounds:'auto',sceneMode:'shared'});
  assert.equal(scenes.use,'meeting');
  assert.equal(scenes.jobs.length,1);
  assert.deepEqual(scenes.skipped,[{part:'main',number:5,reason:'白底图'}]);
  const stage={...openInbox(rootDir),plan:scenes};
  fs.writeFileSync(path.join(stage.dir,scenes.jobs[0].filename),emptyScene());
  const plates=await loadPlates(rootDir,stage);
  bindPlates(rootDir,stage,plates,source,plan);
  assert.ok(closeInbox(rootDir,stage,plates));
  for (const card of [...plan.main,...plan.detail]) {
    assert.equal(card.backgroundImage,card.scene==='white'?'':plates[0].file);
  }
}
async function checkWhite(bytes) {
  const photo=await loadImage(bytes);
  assert.equal(photo.width,800);assert.equal(photo.height,800);
  const g=createCanvas(800,800).getContext('2d');
  g.drawImage(photo,0,0);
  const {data}=g.getImageData(0,0,800,800);
  for (const p of [0,799,799*800,800*800-1]) {
    assert.deepEqual([...data.slice(4*p,4*p+4)],[255,255,255,255]);
  }
  let dark=0;
  for (let i=0;i<data.length;i+=4) if (data[i]<170) dark++;
  assert.ok(dark>800*800*.02,'白底图未展示商品');
  return data;
}
async function render(rootDir,outRoot,logo,kitLayout) {
  const source=fixture(), sku='KIT-'+kitLayout;
  const ecommerce=buildDesignPlan(source,{kitLayout,count:6,size:800});
  for (const c of [ecommerce.main[0],ecommerce.detail[0]]) assert.equal(c.kitLayout,kitLayout);
  if (kitLayout==='scene') await attach(rootDir,source,ecommerce);
  const folder=path.join(rootDir,'products',sku);
  fs.mkdirSync(path.join(folder,'images'),{recursive:true});
  for (const a of source.assets) fs.writeFileSync(path.join(folder,a.file),a.bytes);
  fs.writeFileSync(path.join(folder,'spec.yaml'),JSON.stringify({meta:{title:source.title},sections:[],ecommerce}));
  const {state}=await runWorkflow({rootDir,workflowId:'ecommerce-detail',options:{
    outRoot,sku,template:source.templateId,preset:'jd-mobile',logo,logoSize:'small',logoPosition:'right',format:'png',quiet:true,
  }});
  if (values['out-root']) console.log(kitLayout,state.outDir);
  return {state,source,folder,ecommerce};
}
async function checkRender({state,source,folder,ecommerce}) {
  assert.deepEqual(state.qa.errors,[]);
  assert.equal(state.template.id,source.templateId);
  for (const a of source.assets) assert.equal(revision(fs.readFileSync(path.join(folder,a.file))),a.digest);
  const main=fs.readFileSync(state.mainHtmlPath,'utf8'), detail=fs.readFileSync(state.htmlPath,'utf8');
  assert.ok(detail.lastIndexOf('data-slice="shop-specs"')>detail.lastIndexOf('data-slice="shop-detail-'));
  for (const [html,cards] of [[main,ecommerce.main],[detail,ecommerce.detail]]) {
    assert.ok(html.includes('class="pdp-logo-row'));
    const sections=[...html.matchAll(/data-slice="shop-(?:main|detail)-\d+"[^>]*>(.*?)<\/section>/gs)];
    assert.equal(sections.length,cards.length);
    for (const [i,card] of cards.entries()) {
      assert.equal((sections[i][1].match(/class="shop-background"/g)||[]).length,Number(!!card.backgroundImage));
    }
    const names=kitNames(ecommerce);
    for (const m of source.members) {
      assert.ok(html.includes('alt="'+names.get(m.model)+'"'));
      assert.ok(!html.includes(m.model+' × ') && !html.includes(names.get(m.model)+' × '));
    }
  }
  const whiteSection=main.match(/data-slice="shop-main-05"[^>]*>(.*?)<\/section>/s)?.[1];
  assert.ok(whiteSection && !/pdp-logo|shop-background/.test(whiteSection));
  assert.equal(whiteSection.replace(/<[^>]*>/g,'').trim(),'');
  const read=n=>fs.readFileSync(path.join(state.outDir,'main','0'+n+'.png'));
  const white=read(5);
  return {lead:read(1),white:await checkWhite(white),markup:revision(whiteSection)};
}
fs.mkdirSync(parent,{recursive:true});
const tmp=fs.mkdtempSync(path.join(parent,'kit-layout-'));
try {
  const rootDir=prepareDesktopWorkspace({appRoot,workspace:path.join(tmp,'workspace')});
  const outRoot=requireOutputRoot({rootDir,outRootOverride:path.join(tmp,'samples')});
  const logo=createCanvas(180,54), g=logo.getContext('2d');
  g.fillStyle='#216585';g.fillRect(0,0,180,54);
  g.fillStyle='#fff';g.font='bold 35px sans-serif';g.fillText('LAB',49,40);
  const {id}=await addLogo(rootDir,{outRoot,name:'lab.png'},logo.toBuffer('image/png'));
  const scene=await render(rootDir,outRoot,id,'scene'), focus=await render(rootDir,outRoot,id,'focus');
  const a=await checkRender(scene), b=await checkRender(focus);
  assert.ok(!a.lead.equals(b.lead));
  assert.equal(a.markup,b.markup,'白底原图、蒙版和布局应逐字节一致');
  // Chromium can use different subpixel antialiasing for the same masked
  // photo in two independent documents. Compare decoded pixels as well.
  let delta=0;
  for (let i=0;i<a.white.length;i++) delta+=Math.abs(a.white[i]-b.white[i]);
  assert.ok(delta/a.white.length<.15,'白底像素差异不应超过边缘抗锯齿范围');
  console.log('✓ 套装场景组合、主体特写、自动选择、原件保护与纯白底实图通过。');
} finally {
  if (values['out-root']===undefined && path.dirname(fs.realpathSync(tmp))===fs.realpathSync(parent) &&
      path.basename(tmp).startsWith('kit-layout-')) fs.rmSync(tmp,{recursive:true,force:true});
}
