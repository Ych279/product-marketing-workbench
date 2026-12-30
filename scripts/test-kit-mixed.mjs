// Synthetic mixed-device regression. Pass --out-root to retain both sets;
// optionally pass --test-plate for an already inspected empty scene.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { chromium } from 'playwright-core';
import { addLogo } from '../core/brand-logos.mjs';
import { requireLocalBrowser } from '../core/browser.mjs';
import { requireOutputRoot } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { openInbox, loadPlates, bindPlates, closeInbox } from '../core/mcp/scene-io.mjs';
import { runWorkflow } from '../core/runner.mjs';
import { revision } from '../core/studio/review.mjs';
import { normalizeComposition } from '../workflows/ecommerce-detail/composition.mjs';
import { kitNames } from '../workflows/ecommerce-detail/kit-labels.mjs';
import { planScenes } from '../workflows/ecommerce-detail/scene-plan.mjs';
import { mixedKit, legacyPlan } from './fixture-kit-mixed.mjs';

const {values}=parseArgs({options:{'out-root':{type:'string'},'test-plate':{type:'string'}}});
const appRoot=path.resolve(import.meta.dirname,'..');
const parent=requireOutputRoot({rootDir:appRoot,outRootOverride:values['out-root']??os.tmpdir()});

function emptyScene() {
  if (values['test-plate']) return fs.readFileSync(values['test-plate']);
  const canvas=createCanvas(1000,1000),g=canvas.getContext('2d');
  const fill=g.createLinearGradient(100,0,700,800);
  fill.addColorStop(0,'#102033'); fill.addColorStop(1,'#ac9682');
  g.fillStyle=fill; g.fillRect(0,0,1000,1000);
  g.fillStyle='#b49677'; g.fillRect(0,780,1000,220);
  return canvas.toBuffer('image/png');
}

async function render(rootDir,outRoot,logo,fixture,kitLayout) {
  const source={...fixture,assets:[...fixture.assets]};
  const sku='MIX-'+kitLayout;
  const ecommerce=legacyPlan(source,kitLayout);
  assert.deepEqual(normalizeComposition(ecommerce),ecommerce);
  assert.deepEqual(ecommerce.main[0].items.map(i=>i.caption),source.members.map(m=>m.model+' × '+m.quantity));
  assert.equal(ecommerce.main[0].items.reduce((n,i)=>n+i.quantity,0),13);
  assert.deepEqual(ecommerce.detail[2].items.map(i=>i.caption),['EQ-84 × 1','EQ-84']);
  assert.equal(ecommerce.detail[0].items[1].kind,'other');
  assert.equal(ecommerce.detail[0].items[2].kind,'mic');
  assert.ok(ecommerce.detail[2].subtitle.split('\n')[0].length>=40);
  const plan=planScenes(ecommerce,source,{sceneBackgrounds:'auto',sceneMode:'shared'});
  assert.equal(plan.jobs.length,1);
  assert.deepEqual(plan.skipped,[{part:'main',number:5,reason:'白底图'}]);
  const stage={...openInbox(rootDir),plan};
  fs.writeFileSync(path.join(stage.dir,plan.jobs[0].filename),emptyScene());
  const plates=await loadPlates(rootDir,stage);
  bindPlates(rootDir,stage,plates,source,ecommerce);
  assert.ok(closeInbox(rootDir,stage,plates));
  const folder=path.join(rootDir,'products',sku);
  fs.mkdirSync(path.join(folder,'images'),{recursive:true});
  for (const a of source.assets) fs.writeFileSync(path.join(folder,a.file),a.bytes);
  fs.writeFileSync(path.join(folder,'spec.yaml'),JSON.stringify({meta:{title:source.title},sections:[],ecommerce}));
  const {state}=await runWorkflow({rootDir,workflowId:'ecommerce-detail',options:{
    outRoot,sku,template:source.templateId,preset:'jd-mobile',logo,logoSize:'small',logoPosition:'left',format:'png',quiet:true,
  }});
  if (values['out-root']) console.log(kitLayout,state.outDir);
  assert.deepEqual(state.qa.errors,[]);
  for (const a of source.assets) assert.equal(revision(fs.readFileSync(path.join(folder,a.file))),a.digest);
  const main=n=>fs.readFileSync(path.join(state.outDir,'main','0'+n+'.png'));
  return {state,ecommerce,lead:main(1),white:main(5)};
}

async function checkWhite(bytes) {
  const img=await loadImage(bytes);
  assert.deepEqual([img.width,img.height],[1000,1000]);
  const g=createCanvas(1000,1000).getContext('2d');
  g.drawImage(img,0,0);
  const {data}=g.getImageData(0,0,1000,1000);
  let dark=0;
  for (let i=0;i<data.length;i+=4) {
    const x=i/4%1000,y=Math.floor(i/4000);
    if (x<3 || y<3 || x>=997 || y>=997) assert.equal(data[i]+data[i+1]+data[i+2]+data[i+3],1020);
    if (data[i]<160) dark++;
  }
  assert.ok(dark>20000,'纯白底应保留清晰的产品主体');
}

// Bounds are fractions of the card, independent of preview or export size.
function checkPlacement({boxes,copyBottom,layout,slice},names,overview) {
  const find=model=>boxes.find(b=>b.alt===names.get(model));
  const check=(ok,message)=>assert.ok(ok,layout+' '+slice+' '+message);
  const speaker=find('SP-18'), power=find('PW-08');
  if (speaker) {
    const ratio=speaker.w/speaker.h;
    check(overview ? Math.abs(ratio-1)<.18 : ratio>1.7 && ratio<2.4,
      '总览只展示圆形音箱正面，白底与分组图保留左右双视角');
  }
  if (power) {
    const ratio=power.w/power.h;
    check(overview ? ratio>6 : ratio>2.5 && ratio<5,
      '总览只展示时序器前面板，白底与单品图保留上下双视角');
  }
  if (layout==='white' || !find('MX-140C')) return;
  const mics=boxes.filter(b=>b.alt==='主席单元' || b.alt==='代表单元');
  check(mics.length===5,'应展示五支话筒');
  check(boxes.every(b=>b.y>=copyBottom-.003),'设备应在文案下方');
  check(mics.every(b=>b.cx>.5 && b.bottom>.75),'话筒底座应落在右侧桌面');
  // In this fixture the capsules are at the upper left of each cutout.
  // Allow staggered rows, including a foreground chair near a rear stem.
  const heads=mics.map(b=>({x:b.x+b.w*.08,y:b.y+b.h*.05}));
  for (const [j,a] of heads.entries()) for (const b of heads.slice(j+1))
    check(Math.hypot(a.x-b.x,a.y-b.y)>.03,'相邻话筒头过近');
  const xs=heads.map(b=>b.x);
  check(Math.max(...xs)-Math.min(...xs)>.16,'话筒应横向展开');
  const rack=overview ? [find('MX-14'),find('EQ-84'),find('AM-16'),power] : [find('MX-14')];
  check(rack.every(b=>b.cx<.45),'机架设备应靠左摆放');
  const base=Math.max(...rack.map(b=>b.bottom));
  check(base>.75 && mics.every(b=>b.bottom>=base-.06) && Math.max(...mics.map(b=>b.bottom))>base+.01,
    '话筒应与机架在同一桌面，前排底座应在主机前方');
  if (overview) check(speaker.cx>.4 && speaker.cx<.65 && speaker.bottom>=base-.02,
    '音箱应在机架和话筒之间靠前摆放');
}

async function checkPage(page,{state,ecommerce}) {
  const names=kitNames(ecommerce);
  assert.equal(names.get('MX-14'),'会议主机');
  assert.equal(names.get('MX-140C'),'主席单元');
  assert.equal(names.get('MX-140D'),'代表单元');
  let whiteDigest;
  for (const [file,cards] of [[state.mainHtmlPath,ecommerce.main],[state.htmlPath,ecommerce.detail]]) {
    await page.goto(pathToFileURL(file).href);
    const frames=await page.evaluate(async()=>{
      await document.fonts.ready;
      return Array.from(document.querySelectorAll('.shop-card[data-kit-layout]'),card=>{
        const frame=card.getBoundingClientRect();
        const errors=[];
        const images=Array.from(card.querySelectorAll('.kit-original'));
        if (card.querySelector('.kit-legend,.kit-index,.shop-caption')) errors.push('产品图下不应再生成文字栏');
        const copy=card.cloneNode(true);
        copy.querySelector('.kit-heading')?.remove();
        if (copy.textContent.trim()) errors.push('产品下方含有文字');
        for (const el of card.querySelectorAll('.kit-object,.kit-original,.kit-title,.kit-sub,.pdp-logo-row img')) {
          const rect=el.getBoundingClientRect();
          if (!rect.width || !rect.height || rect.x<frame.x-1 || rect.y<frame.y-1 ||
              rect.right>frame.right+1 || rect.bottom>frame.bottom+1) {
            errors.push(card.dataset.slice+' 超出画面或为空 '+(el.alt||el.textContent||el.className));
          }
        }
        for (const img of card.querySelectorAll('img')) if (!img.naturalWidth) errors.push('未载入 '+img.alt);
        const boxes=images.map(img=>{
          const rect=img.getBoundingClientRect();
          const x=(rect.x-frame.x)/frame.width,y=(rect.y-frame.y)/frame.height;
          const w=rect.width/frame.width,h=rect.height/frame.height;
          return {alt:img.alt,x,y,w,h,cx:x+w/2,bottom:y+h};
        });
        const copyBottom=Math.max(0,...Array.from(card.querySelectorAll('.kit-title,.kit-sub'),
          el=>(el.getBoundingClientRect().bottom-frame.y)/frame.height));
        return {errors,boxes,copyBottom,slice:card.dataset.slice,
          layout:card.dataset.kitLayout,text:card.innerText.trim(),alts:images.map(img=>img.alt),
          logo:!!card.querySelector('.pdp-logo-row'),background:!!card.querySelector('.shop-background')};
      });
    });
    assert.equal(frames.length,cards.length);
    assert.ok(frames[0].logo);
    for (const [i,frame] of frames.entries()) {
      const card=cards[i],white=card.kitLayout==='white';
      assert.deepEqual(frame.errors,[]);
      assert.equal(frame.layout,card.kitLayout);
      assert.equal(frame.background,!white);
      if (white) {
        assert.equal(frame.text,'');
        assert.ok(!frame.logo);
        // Identical HTML verifies exact positions, masks and product pixels.
        // Chromium may use slightly different antialiasing on the two runs.
        whiteDigest=revision(await page.locator('[data-kit-layout="white"]').innerHTML());
      }
      for (const item of card.items) {
        const [model]=item.caption.split(' × ');
        const label=names.get(model);
        assert.ok(frame.alts.includes(label),'缺少原图 '+label);
        assert.ok(!frame.text.includes(model) && frame.alts.every(v=>!v.includes(model)));
        assert.ok(!frame.text.includes(label+' × '));
      }
      if (i===0 || white) {
        assert.equal(frame.alts.filter(a=>a===names.get('SP-18')).length,1,'音箱正背合照只应摆一次');
        assert.equal(frame.alts.filter(a=>a==='代表单元').length,4);
      }
      checkPlacement(frame,names,i===0);
    }
    if (file===state.htmlPath) {
      const specs=await page.locator('[data-slice="shop-specs"]').innerText();
      for (const row of ecommerce.specs) {
        assert.ok(!specs.includes(row.model));
        assert.ok(specs.includes(names.get(row.model)) && specs.includes(row.value));
      }
    }
  }
  return whiteDigest;
}

fs.mkdirSync(parent,{recursive:true});
const tmp=fs.mkdtempSync(path.join(parent,'kit-mixed-'));
let browser;
try {
  const rootDir=prepareDesktopWorkspace({appRoot,workspace:path.join(tmp,'workspace')});
  const outRoot=requireOutputRoot({rootDir,outRootOverride:path.join(tmp,'samples')});
  const logo=createCanvas(80,80),g=logo.getContext('2d');
  g.fillStyle='#d74623'; g.fillRect(0,0,80,80);
  g.fillStyle='white'; g.font='bold 30px sans-serif'; g.fillText('LAB',9,51);
  const {id}=await addLogo(rootDir,{outRoot,name:'lab.png'},logo.toBuffer('image/png'));
  const fixture=await mixedKit();
  const a=await render(rootDir,outRoot,id,fixture,'scene');
  const b=await render(rootDir,outRoot,id,fixture,'focus');
  assert.ok(!a.lead.equals(b.lead),'场景与特写应采用不同排版');
  await checkWhite(a.white);
  await checkWhite(b.white);
  browser=await chromium.launch({executablePath:requireLocalBrowser(),headless:true});
  const page=await browser.newPage();
  await page.route(/^https?:/,route=>route.abort());
  const whiteA=await checkPage(page,a),whiteB=await checkPage(page,b);
  assert.ok(whiteA && whiteA===whiteB,'两版纯白底的原图、遮罩及布局应一致');
  console.log('✓ 七款十三件混排、合照、双视角、文案边界与白底实图通过。');
} finally {
  await browser?.close();
  if (values['out-root']===undefined && path.dirname(fs.realpathSync(tmp))===fs.realpathSync(parent) &&
      path.basename(tmp).startsWith('kit-mixed-')) fs.rmSync(tmp,{recursive:true,force:true});
}
