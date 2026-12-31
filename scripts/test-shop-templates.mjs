// Full previews and exports use only the workbench's fictional illustrations.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { imageSize } from 'image-size';
import { createCanvas } from '@napi-rs/canvas';
import { startStudioServer } from '../core/studio/server.mjs';
import { requireLocalBrowser } from '../core/browser.mjs';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { runWorkflow } from '../core/runner.mjs';
import { demoFiles } from '../core/release-check.mjs';
import { listWorkflowTemplates } from '../core/registry.mjs';
import { ecommerceSample } from '../core/studio/ecommerce-samples.mjs';
import { conferencePhoto } from '../core/studio/conference-art.mjs';

const {values} = parseArgs({options:{'out-root':{type:'string'}}});
const project = path.resolve(import.meta.dirname,'..');
const parent = fs.realpathSync(path.join(project,'node_modules'));
const rootDir = fs.mkdtempSync(path.join(parent,'.workbench-shop-templates-'));
const workflowId='ecommerce-detail';
const standard=['ecom-flagship','ecom-conversion','ecom-clean-light','ecom-warm-story','ecom-stage-orange'];
const kits=['ecom-kit-studio','ecom-kit-light','ecom-kit-focus'];
const modes={single:standard,series:standard,kit:kits};
let browser,server;
try {
  for (const file of ['core','workflows','packs','package.json','.gitignore','workbench.config.example.json',...demoFiles]) {
    fs.cpSync(path.join(project,file),path.join(rootDir,file),{recursive:true});
  }
  const out = requireOutputRoot({rootDir,outRootOverride:values['out-root'] || path.join(rootDir,'test')});
  fs.mkdirSync(out,{recursive:true});
  const outputRoot=fs.mkdtempSync(path.join(out,'模板验收-'));
  console.log(outputRoot);
  saveWorkbenchConfig(rootDir,{paths:{outputRoot}});
  const catalog=listWorkflowTemplates(rootDir,workflowId);
  assert.deepEqual(catalog.map(t=>t.id),[...standard,...kits]);
  const studio=await startStudioServer({rootDir,port:0,autoCheck:false});
  server=studio.server;
  browser=await chromium.launch({executablePath:requireLocalBrowser(),headless:true});
  const page=await browser.newPage({viewport:{width:1366,height:900}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{if(r.status()>=400 && r.url().includes('/api/pdp/preview')) errors.push(r.url());});
  page.setDefaultTimeout(12000);
  await page.goto(studio.url);
  await page.waitForFunction(()=>window.workbenchReady);
  const click=s=>page.locator(s).click();
  const checkGrid=async (selector,mode)=>{
    await page.waitForFunction(({selector,mode,n})=>{
      const frames=[...document.querySelectorAll(selector+' iframe')];
      return frames.length===n && frames.every(f=>{
        const doc=f.contentDocument;
        return f.src.includes('productMode='+mode) && doc?.querySelectorAll('.shop-card').length===1 &&
          doc.images.length && [...doc.images].every(img=>img.naturalWidth>0);
      });
    },{selector,mode,n:modes[mode].length});
    assert.deepEqual(await page.locator(selector+' [data-template]').evaluateAll(list=>list.map(b=>b.dataset.template)),modes[mode]);
  };
  await click('[data-view=ecom]');
  for(const mode of ['kit','series']){
    await click('#productModes [data-product-mode='+mode+']');
    await checkGrid('#pmTemplates',mode);
    await click('#pmTemplates [data-template="'+modes[mode].at(-1)+'"]');
    await click('#pmSuite');
    await page.frameLocator('[data-suite=main]').locator('#shop-main-01,.shop-card').first().waitFor();
    await click('#closeSuite');
    await click('#pmClose');
  }
  await click('#externalMode');
  for (const [mode,id] of [['kit','Kit'],['series','Series'],['single','Auto'],['kit','Kit']]) {
    await click('#mcpShop'+id);
    await checkGrid('#templateGrid',mode);
  }
  await click('#templateGrid [data-template=ecom-kit-focus]');
  for(const preset of ['jd-mobile','pdd-mobile']) {
    await click('#presetChips [data-preset='+preset+']');
    await page.waitForFunction(()=>document.querySelector('#templateGrid .is-selected')?.dataset.template==='ecom-kit-focus');
    await page.waitForFunction(async preset=>{
      const {config}=await (await fetch('/api/state')).json();
      const d=config.mcpDesigns?.['ecommerce-detail'];
      return d?.template==='ecom-kit-focus' && d.preset===preset;
    },preset);
  }
  assert.deepEqual(errors,[]);
  await page.close();

  const preview=await browser.newPage({viewport:{width:1000,height:1000}});
  const boards={};
  for(const [productMode,ids] of Object.entries(modes)) {
    const covers=[];
    for (const template of ids) {
      const params = new URLSearchParams({workflow:workflowId,template,sample:'1',productMode,suite:'1'});
      for(const part of ['main','detail']) {
        params.set('compositionPreview',part);
        params.set('preset',part==='main'?'jd-mobile':'pdd-mobile');
        const res=await preview.goto(studio.url+'/api/pdp/preview?'+params);
        assert.ok(res.ok(),template+' '+part);
        await preview.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(i=>i.decode()));});
        const cards=preview.locator('.pdp-canvas > .shop-card');
        assert.equal(await cards.count(),part==='main'?6:productMode==='series'?4:5);
        if (part==='main') {
          assert.ok(await cards.evaluateAll(list=>list.every(e=>e.offsetWidth===1000 && e.offsetHeight===1000)));
          assert.ok(await cards.nth(4).evaluate(e=>!e.innerText.trim() && !e.querySelector('.pdp-logo-row,.shop-background,.poster-art,.ks-floor') &&
            getComputedStyle(e).backgroundColor==='rgb(255, 255, 255)' && getComputedStyle(e).backgroundImage==='none'));
          if(productMode==='kit') assert.doesNotMatch((await cards.allInnerTexts()).join(' '),/MX-10|AX-20|DX-40|CX-60|×\s*\d/);
          const screen=await cards.first().screenshot({type:'jpeg',quality:93});
          covers.push(screen.toString('base64'));
        } else {
          assert.ok(await preview.locator('[data-slice=shop-specs]').count());
          if(productMode==='series') {
            const comparison=await preview.locator('.series-panel--compare').innerText();
            for (const key of ['Desk A','Desk S','琥珀金','石墨灰']) assert.ok(comparison.includes(key));
          }
          assert.ok(await cards.evaluateAll(list=>list.every(e=>e.offsetWidth===750)));
        }
        const overflow=await preview.evaluate(()=>[...document.querySelectorAll('.kit-heading,.series-head,.poster-copy')]
          .filter(e=>e.scrollWidth>e.clientWidth+2 || e.scrollHeight>e.clientHeight+2)
          .map(e=>[e.innerText,e.clientWidth,e.scrollWidth,e.clientHeight,e.scrollHeight]));
        assert.deepEqual(overflow,[],template+' '+part+' 文案溢出 '+JSON.stringify(overflow));
      }
    }
    assert.equal(new Set(covers).size,ids.length);
    boards[productMode]=covers;
  }
  if (values['out-root']) {
    const sheet=async (file,cols,width,rows)=>{
      await preview.setViewportSize({width,height:400});
      await preview.setContent('<style>body{margin:0;background:#ebeef2;display:grid;gap:6px;grid-template-columns:repeat('+cols+',1fr)}img{width:100%;display:block}</style>'+
        rows.map(jpg=>'<img src="data:image/jpeg;base64,'+jpg+'">').join(''));
      await preview.screenshot({path:path.join(outputRoot,file+'.jpg'),quality:95,fullPage:true});
    };
    await sheet('套装主图',3,1272,boards.kit);
    await sheet('单品与同系列',5,1504,[...boards.single,...boards.series]);
  }
  await browser.close();
  browser=null;
  for (const [mode,template,preset] of [['kit',kits[0],'jd-mobile'],['series',standard[2],'pdd-mobile'],['single',standard[0],'jd-mobile']]) {
    const {spec,images}=await ecommerceSample(catalog.find(t=>t.id===template),mode);
    const sku='DEMO-'+mode, dir=path.join(rootDir,'products',sku);
    fs.mkdirSync(path.join(dir,'images'),{recursive:true});
    for (const [name,{url}] of images) fs.writeFileSync(path.join(dir,'images',name),Buffer.from(url.split(',')[1],'base64'));
    const file=path.join(dir,'spec.yaml');
    fs.writeFileSync(file,JSON.stringify(spec));
    const options={sku,template,preset,format:'jpg',outRoot:outputRoot,quiet:true,ecommerceOutputs:'main,full,slices,spec'};
    const {state}=await runWorkflow({rootDir,workflowId,options});
    assert.equal(state.template.id,template);
    assert.equal(state.presetName,preset);
    assert.ok(!state.outputWarnings.some(w=>w.includes('原图边缘')));
    assert.equal(fs.readFileSync(file,'utf8'),JSON.stringify(spec));
    const slides=state.sliceReport.filter(i=>i.file.startsWith('main/'));
    assert.equal(slides.length,6);
    for (const {file} of state.sliceReport) {
      const {width,height}=imageSize(fs.readFileSync(path.join(state.outDir,file)));
      if (file.startsWith('main/')) assert.deepEqual([width,height],[1000,1000]);
      else assert.equal(width,preset==='jd-mobile'?1500:750);
    }
    assert.ok(state.sliceReport.some(i=>i.file.includes('shop-specs')));
    if (mode==='kit') {
      spec.ecommerce.size=650;
      fs.writeFileSync(file,JSON.stringify(spec));
      const qa=await runWorkflow({rootDir,workflowId,options:{...options,qaOnly:true}});
      assert.ok(qa.state.qa.warnings.some(w=>w.includes('650 px')));
    } else if (mode==='single') {
      // Confirmed white borders may be masked on a scene card. The original
      // file and the white card are never replaced by a generated product.
      const white=conferencePhoto('chair',{white:true});
      const desk=createCanvas(400,400);
      const g=desk.getContext('2d');
      g.fillStyle='#3a302b';g.fillRect(0,0,400,400);
      fs.writeFileSync(path.join(dir,'images','mic.png'),white);
      fs.writeFileSync(path.join(dir,'images','desk.png'),desk.toBuffer('image/png'));
      const gallery=spec.ecommerce;
      gallery.target='main';
      gallery.main=[gallery.main[0],gallery.main[4]];
      gallery.main[0].items[0].image='mic.png';
      gallery.main[1].items[0].image='desk.png';
      fs.writeFileSync(file,JSON.stringify(spec));
      const check=await runWorkflow({rootDir,workflowId,options:{...options,outRoot:path.join(rootDir,'diagnostics'),
        preset:'pdd-mobile',ecommerceOutputs:'main,html'}});
      const rendered=fs.readFileSync(check.state.mainHtmlPath,'utf8').split('<body').at(-1);
      assert.ok(rendered.includes('data-shop-cutout'));
      assert.ok(!rendered.split('data-slice="shop-main-02"').at(-1).includes('data-shop-cutout'));
      assert.equal(check.state.outputWarnings.filter(w=>w.includes('原图边缘')).length,1);
      assert.deepEqual(fs.readFileSync(path.join(dir,'images','mic.png')),white);
    }
  }
  console.log('✓ 本机和外部 AI 模板切换、平台同步、13 套主图与详情、白底、参数对比及京东拼多多文件实测通过。');
} finally {
  await browser?.close();
  if (server) await new Promise(resolve=>server.close(resolve));
  if (path.dirname(fs.realpathSync(rootDir))===parent && path.basename(rootDir).startsWith('.workbench-shop-templates-')) {
    fs.rmSync(rootDir,{recursive:true,force:true});
  }
}
