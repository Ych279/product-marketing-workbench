// Only synthetic product data is used, including the images and brand.
// --out-root retains a set of examples. Normal regression runs are disposable.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { load as yaml } from 'js-yaml';
import { imageSize } from 'image-size';
import { requireLocalBrowser } from '../core/browser.mjs';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { runWorkflow } from '../core/runner.mjs';
import { startStudioServer } from '../core/studio/server.mjs';
import { demoFiles } from '../core/release-check.mjs';
import { listWorkflowTemplates } from '../core/registry.mjs';
import { renderDetailPageHtml } from '../workflows/pdp-generator/renderer.mjs';
import { normalizeVariants, parseVariantPaste, variantMarkup } from '../workflows/ecommerce-detail/variants.mjs';
import { normalizeComposition, prepareComposition } from '../workflows/ecommerce-detail/composition.mjs';
import { buildDesignPlan } from '../workflows/ecommerce-detail/design-cards.mjs';
import { scenes,posterForProduct } from '../workflows/ecommerce-detail/poster.mjs';
import { speakerArt } from './fixture-speaker.mjs';

const { values } = parseArgs({options:{'out-root':{type:'string'}}});
const source = path.resolve(import.meta.dirname,'..'), sku = 'Aurora-S';
const text = '型号\t低音单元\t额定功率 RMS\t净重\nS-08\t8 英寸\t60 W · 8 Ω\t9.2 kg\nS-10\t10 英寸\t90 W · 8 Ω\t11.5 kg\nS-12\t12 英寸\t120 W · 8 Ω\t';
const table = parseVariantPaste(text,'both');
assert.deepEqual(table.rows[2],['S-12','12 英寸','120 W · 8 Ω','']);
assert.match(variantMarkup(table),/— 表示资料未提供/);
for (const bad of [text.replace('S-12','Ｓ-１０'),text.replace('90 W · 8 Ω','90 W'),text.replace(' RMS',''),
  text.replace('S-08',''),text.replace('8 英寸','=A1'),text.replace('低音单元','采购价'),text.replace('型号','成本'),
  text.replace('净重','低音单元'),text.replace('S-12\t',''),text.split('\n').slice(0,2).join('\n')]) {
  assert.throws(()=>parseVariantPaste(bad,'both'),/./);
}
assert.throws(()=>normalizeVariants({...table,scope:'anything'}));
assert.throws(()=>normalizeVariants({...table,rows:table.rows.concat(Array(22).fill([]))}));
const long = parseVariantPaste('规格\ta\tb\tc\td\nA\t0\t1\t2\t3\nB\t<svg>\tB\tC\tD','shop');
assert.equal(variantMarkup(long).match(/<table /g).length,2);
assert.ok(!variantMarkup(long).includes('<svg>'));

const template='ecom-stage-orange', wf='ecommerce-detail', flyer='pdp-generator';
const original = {
  meta:{brand:'AURORA  /  LAB',model:'S 系列',title:'舞台音箱 · 虚构样机'},
  sections:[
    {type:'hero',id:'cover',title:'便携舞台\n扩声音箱',image:'images/unit.svg',
      description:'同款外观，提供三种单元尺寸。',badges:['金属网罩','侧置提手','双路输入','独立调节'].map(label=>({label}))},
    {type:'highlights',id:'features',title:'产品细节',items:[
      {title:'金属防护网罩',description:'透过细密网孔，可以看到单元的轮廓。'},
      {title:'随行提手\n灵活布置',description:'侧边预留握持空间，适合排练室与小型舞台之间移动。'},
      {title:'双路输入',description:'两个独立旋钮，分别调节两路输入的音量。'},
    ]},
    {type:'spec_sheet',id:'data',title:'系列共同参数',groups:[{title:'连接与结构',rows:[
      {label:'音频输入',value:'2 路'},{label:'网罩材质',value:'金属'},{label:'机身颜色',value:'石墨黑'},
    ]}]},
  ],
};
const set=posterForProduct(original,'images/unit.svg');
const plan={version:1,category:'speaker',enabled:true,target:'both',size:800,...set};
assert.deepEqual(set.main.map(c=>c.scene),Object.keys(scenes));
assert.equal(set.detail.length,5);
assert.throws(()=>normalizeComposition({...plan,main:[{...set.main[0],scene:'bad'}]}));
assert.throws(()=>normalizeComposition({...plan,main:[{...set.main[4],subtitle:'文字'}]}));
assert.throws(()=>prepareComposition({...original,ecommerce:{...plan,category:'kit'},variants:table},''),/套装/);
const mcp={layout:'stage-orange',title:'舞台音箱',model:'S',category:'speaker',
  facts:[{id:'F1',name:'机身颜色',value:'石墨黑'}],assets:[{id:'I1',name:'正面.png',file:'images/a.png'}]};
const auto=buildDesignPlan(mcp);
assert.deepEqual(auto.main.map(c=>c.scene),Object.keys(scenes));
assert.equal(auto.detail[1].subtitle,'石墨黑');
assert.equal(buildDesignPlan({...mcp,facts:[],spec:{variants:table}}).detail.length,5);
assert.throws(()=>buildDesignPlan({...mcp,facts:[],spec:{variants:{...table,scope:'flyer'}}}),/技术参数/);
assert.match(buildDesignPlan({...mcp,facts:[{id:'F1',name:'功率 RMS',value:'60 W · 8 Ω'}]}).main[1].subtitle,/RMS.*60 W.*8 Ω/);
assert.equal(buildDesignPlan(mcp,{target:'detail'}).main.length,0);
assert.equal(buildDesignPlan(mcp,{target:'main',count:3}).main.length,3);
assert.equal(buildDesignPlan({...mcp,assets:[{...mcp.assets[0],name:'成图1.jpg'}]}).main[0].type,'raw');

const parent = fs.realpathSync(path.join(source,'node_modules'));
const rootDir = fs.mkdtempSync(path.join(parent,'.workbench-variants-'));
const dir=path.join(rootDir,'products',sku), specFile=path.join(dir,'spec.yaml');
let server,browser;
try {
  const out = requireOutputRoot({rootDir,outRootOverride:values['out-root'] || path.join(rootDir,'test')});
  fs.mkdirSync(out,{recursive:true});
  const outputRoot=fs.mkdtempSync(path.join(out,'系列套版-'));
  if (values['out-root']) console.log('虚构样品验收目录',outputRoot);
  for (const file of ['core','workflows','packs','package.json','.gitignore','workbench.config.example.json',...demoFiles]) {
    fs.cpSync(path.join(source,file),path.join(rootDir,file),{recursive:true});
  }
  fs.mkdirSync(path.join(dir,'images'),{recursive:true});
  fs.writeFileSync(specFile,JSON.stringify(original));
  for (const [file,box] of [['unit','0 0 422 645'],['cone','30 260 272 272'],['grip','305 150 100 202']]) {
    fs.writeFileSync(path.join(dir,'images',file+'.svg'),speakerArt(box));
  }
  const studio=await startStudioServer({rootDir,port:0,autoCheck:false});
  server=studio.server;
  const post = (payload) => fetch(studio.url+'/api/pdp/variants',{
    method:'POST',headers:{'content-type':'application/json',origin:studio.url},body:JSON.stringify(payload),
  });
  const before=await (await fetch(studio.url+'/api/pdp/product-data?sku='+sku)).json();
  const save={sku,revision:before.revision,variants:table};
  assert.equal((await post(save)).status,400);
  saveWorkbenchConfig(rootDir,{paths:{outputRoot}});
  assert.equal((await post({...save,variants:{...table,rows:[]}})).status,400);
  assert.deepEqual(yaml(fs.readFileSync(specFile,'utf8')),original);
  browser=await chromium.launch({executablePath:requireLocalBrowser(),headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:940}});
  const errors=[];
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  page.on('dialog',d=>/^(以「|用当前画面的图片)/.test(d.message())?d.accept():d.dismiss());
  page.on('response',r=>{if(r.status()>=400)console.log('Studio HTTP',r.status(),new URL(r.url()).pathname);});
  const el=s=>page.locator(s), click=s=>el(s).click();
  const snap=async (s,file)=>{if(values['out-root'])await el(s).screenshot({path:path.join(outputRoot,file+'.png')});};
  await page.goto(studio.url);
  await page.waitForFunction(()=>window.workbenchReady);
  await click('[data-view=ecom]');
  await click('#localMode');
  await el('#skuSelect').selectOption(sku);
  await click('[data-template="'+template+'"]');
  await click('#openVariants');
  await el('#variantScope').selectOption('both');
  await click('#variantDialog summary');
  await el('#variantDialog textarea').fill(text);
  await click('#variantDialog [data-do=paste]');
  assert.equal(await el('#variantDialog .variant-grid tbody tr').count(),3);
  await snap('#variantDialog','规格录入');
  await click('#variantDialog [data-do=save]');
  await el('#variantDialog').waitFor({state:'hidden'});
  assert.deepEqual(yaml(fs.readFileSync(specFile,'utf8')).variants,table);
  await el('#openVariants span').filter({hasText:'3 种规格可选'}).waitFor();
  assert.equal((await post(save)).status,409);
  await click('#openShop');
  await el('#shopDialog[open]').waitFor();
  assert.equal(await el('.sc-rail [data-shop-item]').count(),6);
  await click('[data-shop-action=apply-set]');
  assert.equal(await el('.sc-tiles .shop-card--poster').count(),6);
  assert.equal(await el('.sc-whole .shop-card--poster').count(),5);
  assert.equal(await el('.sc-whole .variant-grid').count(),1);
  await click('[data-shop-open=main][data-index="5"]');
  for (const file of ['cone','grip']) {
    await click('[data-shop-action=add-layer]');
    assert.match(await el('#shopSlot :checked').textContent(),/需要换图/);
    await click('[data-shop-image="images/'+file+'.svg"]');
  }
  await click('[data-shop-action=sync-poster]');
  await click('[data-shop-item="4"]');
  assert.equal(await el('[data-shop-action=sync-poster]').count(),0);
  await click('[data-shop-item="1"]');
  await click('[data-shop-image="images/cone.svg"]');
  await click('[data-shop-action=sync-poster]');
  await click('[data-shop-item="2"]');
  await click('[data-shop-action=add-layer]');
  await click('[data-shop-image="images/grip.svg"]');
  await click('[data-shop-action=sync-poster]');
  await click('[data-shop-item="0"]');
  await el('#shopTags').fill('金属网罩\n侧置提手\n双路输入\n独立调节');
  await snap('#shopDialog','组图编辑');
  await click('[data-shop-view=all]');
  await snap('#shopDialog','整套预览');
  await click('[data-shop-action=save]');
  await el('#shopDialog').waitFor({state:'hidden'});
  const saved=yaml(fs.readFileSync(specFile,'utf8'));
  assert.deepEqual(saved.variants,table);
  assert.deepEqual(saved.sections,original.sections);
  assert.equal(saved.ecommerce.main[5].items.length,3);
  assert.equal(saved.ecommerce.detail.length,5);
  for (const index of [1,2,5]) {
    assert.deepEqual(saved.ecommerce.detail[index===5?4:index],saved.ecommerce.main[index]);
  }
  const preview=page.frameLocator('#previewFrame');
  await preview.locator('.poster-cover').waitFor();
  assert.equal(await preview.locator('.variant-grid tbody tr').count(),3);
  await click('[data-shop-preview=main]');
  await preview.locator('.poster-white').waitFor();
  assert.equal(await preview.locator('.variant-grid').count(),0);
  await click('#externalMode');
  assert.ok(await el('#openVariants').isHidden());
  assert.ok(await el('#shopLaunch').isHidden());
  await click('[data-template="'+template+'"]');
  await click('#suiteSample');
  await page.waitForFunction(()=>[...document.querySelectorAll('#suiteDialog iframe')].every(f=>
    f.contentDocument?.querySelector('.poster-focus') && f.clientHeight>220));
  assert.equal(await page.frameLocator('[data-suite=main]').locator('.shop-card').count(),6);
  assert.equal(await page.frameLocator('[data-suite=detail]').locator('.shop-card').count(),5);
  assert.ok(!await page.frameLocator('[data-suite=main]').locator('body').innerText().then(t=>t.includes('AURORA')));
  await snap('#suiteDialog','套版示例');
  await click('#closeSuite');
  assert.deepEqual(errors,[]);
  const render = (workflowId,templateId,spec,extra={}) => renderDetailPageHtml({rootDir,skuDir:dir,spec,workflowId,templateId,...extra}).split('<body')[1];
  for (const id of [flyer,wf]) {
    for (const t of listWorkflowTemplates(rootDir,id)) {
      const normal=render(id,t.id,saved);
      assert.equal((normal.match(/class="variant-grid"/g)||[]).length,1);
      assert.equal(normal.includes('poster-cover'),id===wf);
      if(id===flyer) assert.equal((normal.match(/<img /g)||[]).length,1);
      else assert.ok(normal.indexOf('variant-options')<normal.indexOf('shop-specs'));
      assert.ok(!render(id,t.id,{...saved,variants:{...table,scope:id===wf?'flyer':'shop'}}).includes('variant-grid'));
    }
  }
  const only={...saved,ecommerce:{...saved.ecommerce,includeTable:false,specs:[]}};
  const body=render(wf,template,only);
  assert.equal((body.match(/class="variant-grid"/g)||[]).length,1);
  assert.ok(body.indexOf('shop-specs')>body.indexOf('poster-extras'));
  assert.throws(()=>render(wf,template,{...only,variants:{...table,scope:'off'}}),/参数/);
  const whiteFirst = main=>({...saved,ecommerce:{...saved.ecommerce,main,target:'main'}});
  const logo={src:'data:image/png;base64,AA==',position:'left',size:'small'};
  const withMark=render(wf,template,whiteFirst([set.main[4],set.main[0]]),{logo});
  assert.ok(withMark.indexOf('pdp-logo-row')>withMark.indexOf('poster-cover'));
  assert.throws(()=>render(wf,template,whiteFirst([set.main[4]]),{logo}),/Logo/);

  const go=(workflowId,template,extra={})=>runWorkflow({rootDir,workflowId,
    options:{sku,outRoot:outputRoot,template,quiet:true,format:'png',...extra}});
  const {state}=await go(wf,template);
  const mainDir=path.join(state.outDir,'main');
  assert.equal(fs.readdirSync(mainDir).length,6);
  for (const file of fs.readdirSync(mainDir)) {
    const {width,height}=imageSize(fs.readFileSync(path.join(mainDir,file)));
    assert.deepEqual([width,height],[800,800]);
  }
  const html=fs.readFileSync(path.join(state.outDir,'main-preview.html'),'utf8').split('<body')[1];
  assert.match(html,/3 种规格可选/);
  assert.doesNotMatch(html,/file:\/\/|\/api\/pdp\//);
  assert.ok(fs.readdirSync(path.join(state.outDir,'slices')).some(f=>f.includes('variant-options')));
  const {state:pdp}=await go(flyer,'stage-teal',{flyerOutputs:'jpg,spec,html'});
  assert.ok(fs.readdirSync(path.join(pdp.outDir,'slices')).some(f=>f.includes('variant-options')));
  assert.ok(!fs.existsSync(path.join(pdp.outDir,'main')));
  if(values['out-root']) {
    const sheet=await browser.newPage({viewport:{width:1216,height:808}});
    const pictures=fs.readdirSync(mainDir).sort().map(name=>
      '<img width="400" height="400" src="data:image/png;base64,'+fs.readFileSync(path.join(mainDir,name)).toString('base64')+'">');
    await sheet.setContent('<style>body{margin:0;display:grid;grid-template-columns:repeat(3,400px);gap:8px;background:#e8ecf2}</style>'+pictures.join(''));
    await sheet.screenshot({path:path.join(outputRoot,'六张主图一览.png')});
    console.log('主图及详情',state.outDir,'\n详情彩页',pdp.outDir);
  }
  console.log('✓ 同款多规格、Excel 粘贴、单图复用、隐私与功率检查、工作流隔离、六图套版、编辑保存、预览与真实出图通过。');
} finally {
  await browser?.close();
  if(server) await new Promise(resolve=>server.close(resolve));
  if(path.dirname(fs.realpathSync(rootDir))===parent && path.basename(rootDir).startsWith('.workbench-variants-')) {
    fs.rmSync(rootDir,{recursive:true,force:true});
  }
}
