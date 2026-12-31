// Local one-product editing, model comparison and kits share the same Studio.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomBytes} from 'node:crypto';
import {parseArgs} from 'node:util';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {chromium} from 'playwright-core';
import {load as yaml} from 'js-yaml';
import {requireLocalBrowser} from '../core/browser.mjs';
import {prepareDesktopWorkspace} from '../core/desktop-workspace.mjs';
import {requireOutputRoot, saveWorkbenchConfig} from '../core/config.mjs';
import {startStudioServer} from '../core/studio/server.mjs';
import {speakerArt} from './fixture-speaker.mjs';

const {values}=parseArgs({options:{'out-root':{type:'string'}}});
const appRoot=path.resolve(import.meta.dirname,'..');
const parent=requireOutputRoot({rootDir:appRoot,outRootOverride:values['out-root'] || os.tmpdir()});
fs.mkdirSync(parent,{recursive:true});
const tmp=fs.mkdtempSync(path.join(parent,'product-modes-'));
const rootDir=prepareDesktopWorkspace({appRoot,workspace:path.join(tmp,'workspace')});
const outputRoot=requireOutputRoot({rootDir,outRootOverride:path.join(tmp,'export')});
const file=(sku,ref='spec.yaml')=>path.join(rootDir,'products',sku,ref);
const original=new Map();
let browser,server;
try {
  if (values['out-root']) console.log(tmp);
  for (const [i,n] of [8,10,12].entries()) {
    const sku='speaker-'+(i+1),model='CX-'+n;
    fs.mkdirSync(file(sku,'images'),{recursive:true});
    const photo='images/front.png';
    const canvas=createCanvas(422,645);
    const art=speakerArt().replaceAll('#eb7132',['#eb7132','#2288ff','#ee3344'][i]);
    canvas.getContext('2d').drawImage(await loadImage(Buffer.from(art)),0,0,422,645);
    const spec={meta:{title:'CX 舞台音箱',model,brand:'CX'},sections:[
      {type:'hero',id:'cover',image:photo,title:'CX 舞台音箱'},
      {type:'spec_sheet',id:'specs',title:'技术参数',groups:[{title:'音频性能',rows:[
        {label:'低音单元',value:n+' 英寸'},{label:'灵敏度',value:(88+i)+' dB'}]}]}
    ]};
    original.set(file(sku,photo),canvas.toBuffer('image/png'));
    original.set(file(sku),Buffer.from(JSON.stringify(spec)));
  }
  for (const [name,data] of original) fs.writeFileSync(name,data);
  const desktopSession=randomBytes(32).toString('hex');
  const headers={'x-pmw-session':desktopSession};
  const studio=await startStudioServer({rootDir,port:0,autoCheck:false,desktopSession});
  server=studio.server;
  const post=async(body,name='product-group')=>{
    const response=await fetch(studio.url+'/api/pdp/'+name,{method:'POST',headers:{...headers,'content-type':'application/json',origin:studio.url},body:JSON.stringify(body)});
    return {status:response.status,data:await response.json()};
  };
  const members=['speaker-1','speaker-2'].map(sku=>({sku}));
  const request={mode:'series',members,target:'both',count:6,template:'ecom-flagship',seriesName:'CX 系列舞台音箱'};
  assert.ok((await post(request)).status>=400);
  const preview=await post({...request,outRoot:outputRoot});
  assert.equal(preview.status,200,JSON.stringify(preview.data.error));
  assert.match(preview.data.products[0].facts.join(','),/8 英寸/);
  assert.equal(fs.existsSync(file(preview.data.sku)),false);
  saveWorkbenchConfig(rootDir,{paths:{outputRoot}});
  for (const extra of [{members:[members[0]]},{members:[...members,members[0]]},{members:[members[0],{sku:'../bad'}]},
    {members:[members[0],{...members[1],quantity:2}]},{members:[members[0],{sku:'studio-demo'}]},{mode:'oops'},{plan:{}}]) {
    assert.equal((await post({...request,...extra})).status,400);
  }
  fs.appendFileSync(file('speaker-1'),'\n');
  assert.equal((await post({...request,review:preview.data.review})).status,409);
  fs.writeFileSync(file('speaker-1'),original.get(file('speaker-1')));
  assert.equal(fs.existsSync(file(preview.data.sku)),false);
  const kit={mode:'kit',members:members.map((m,i)=>({...m,quantity:i+1})),template:'ecom-flagship',target:'main',count:5};
  const checkKit=await post(kit);
  assert.equal(checkKit.status,200,checkKit.data.error);
  assert.deepEqual(checkKit.data.products.map(p=>p.quantity),[1,2]);
  const savedKit=await post({...kit,review:checkKit.data.review});
  assert.equal(savedKit.status,200,savedKit.data.error);
  assert.equal(yaml(fs.readFileSync(file(savedKit.data.sku),'utf8')).ecommerce.category,'kit');
  assert.equal((await post({...request,members:[members[0],{sku:savedKit.data.sku}]})).status,400);
  browser=await chromium.launch({executablePath:requireLocalBrowser(),headless:true});
  const page=await browser.newPage({viewport:{width:1400,height:920}});
  await page.route('**/*',route=>new URL(route.request().url()).origin===studio.url?
    route.continue({headers:{...route.request().headers(),...headers}}):route.abort());
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  page.on('dialog',d=>d.accept());
  page.setDefaultTimeout(10000);
  const el=s=>page.locator(s),click=s=>el(s).click();
  const shot=async name=>{if(values['out-root'])await page.screenshot({path:path.join(tmp,name+'.png')});};
  await page.goto(studio.url);
  await page.waitForFunction(()=>window.workbenchReady);
  assert.ok(await el('#productModes').isHidden());
  await click('[data-view=ecom]');
  await click('[data-product-mode=single]');
  await click('[name=pmPick][value=speaker-1]');
  await click('#pmNext');
  await el('#shopDialog[open]').waitFor();
  assert.equal(await el('.sc-rail [data-shop-item]').count(),6);
  assert.equal(await el('#shopTitleBar').innerText(),'单个产品');
  await click('[data-shop-action=close]');
  await click('[data-product-mode=series]');
  await el('#pmName').fill(request.seriesName);
  assert.equal(await el('[name=pmPick]').count(),3);
  await el('#pmFilter').fill('CX-10');
  await click('[name=pmPick][value=speaker-2]');
  await el('#pmFilter').fill('');
  await click('[name=pmPick][value=speaker-3]');
  await shot('选择系列型号');
  await click('#pmNext');
  await el('#pmReview img').first().waitFor();
  assert.equal(await el('#pmReview img').count(),3);
  assert.match(await el('#pmReview').textContent(),/CX-8.*8 英寸.*CX-10.*10 英寸.*CX-12.*12 英寸/s);
  await click('#pmReturn');
  assert.equal(await el('[name=pmPick]:checked').count(),3);
  await el('#pmFirst').selectOption('speaker-2');
  await click('#pmNext');
  await el('#pmReview img').first().waitFor();
  assert.equal(await el('#pmReview .pm-check strong').first().innerText(),'CX-10');
  await click('#pmReturn');
  await el('#pmFirst').selectOption('speaker-1');
  await click('#pmNext');
  await el('#pmReview img').first().waitFor();
  await shot('核对原图');
  const response=page.waitForResponse(r=>r.url().endsWith('/api/pdp/product-group'));
  await click('#pmNext');
  const res=await response, saved=await res.json();
  assert.equal(res.status(),200,saved.error);
  await el('[data-product-mode=series][aria-current=true]').waitFor();
  const frame=page.frameLocator('#previewFrame');
  await frame.locator('[data-slice=series-comparison]').waitFor();
  assert.ok(await el('#openVariants').isHidden());
  const spec=yaml(fs.readFileSync(file(saved.sku),'utf8'));
  assert.equal(spec.ecommerce.category,'series');
  assert.equal(spec.ecommerce.main[4].scene,'white');
  assert.equal(spec.ecommerce.main[4].items[0].image,spec.ecommerce.series.members[0].image);
  for (const [i,member] of spec.ecommerce.series.members.entries()) {
    assert.deepEqual(fs.readFileSync(file(saved.sku,member.image)),original.get(file('speaker-'+(i+1),'images/front.png')));
  }
  const data=await (await fetch(studio.url+'/api/pdp/product-data?shop=1&sku='+encodeURIComponent(saved.sku),{headers})).json();
  assert.equal((await post({sku:saved.sku,revision:data.revision,plan:spec.ecommerce},'shop-plan')).status,400);
  await shot('系列预览');
  await click('[data-shop-preview=main]');
  await frame.locator('.shop-card').first().waitFor();
  await click('#openShop');
  assert.equal(await el('#pmSaved').inputValue(),saved.sku);
  await click('#pmReopen');
  await click('[data-product-mode=kit]');
  assert.ok(await el('#pmName').count()===0);
  await click('[name=pmPick][value=speaker-1]');
  assert.equal(await el('#pmList input[type=number]:visible').count(),1);
  await click('#pmClose');
  await click('#externalMode');
  assert.ok(await el('#productModes').isHidden());
  await click('#localMode');
  await page.reload();
  await page.waitForFunction(()=>window.workbenchReady);
  await click('[data-view=ecom]');
  await click('[data-product-mode=series]');
  assert.equal(await el('#pmSaved').inputValue(),saved.sku);
  await click('#pmReopen');
  await frame.locator('[data-slice=series-comparison]').waitFor();
  for (const [name,bytes] of original) assert.deepEqual(fs.readFileSync(name),bytes);
  await click('[data-product-mode=single]');
  await click('[name=pmPick][value=speaker-2]');
  await click('#pmNext');
  await click('[data-shop-action=save]');
  await el('#shopDialog').waitFor({state:'hidden'});
  const single=yaml(fs.readFileSync(file('speaker-2'),'utf8'));
  assert.equal(single.ecommerce.main.length,6);
  assert.equal(single.ecommerce.main[4].scene,'white');
  assert.equal(single.ecommerce.detail.length,5);
  assert.ok([...single.ecommerce.main,...single.ecommerce.detail].every(c=>c.items[0].image==='images/front.png'));
  // A new local suite uses the same automatic angle assignment as MCP.
  // The bound hero takes precedence over an earlier alphabetic front photo.
  const photos=['01正面','CX-8侧面','细节','背面','接口','白底','CX-10特写','道具特写','配件侧面','场景图','海报'];
  for (const [i,label] of photos.entries()) {
    const canvas=createCanvas(422,645);
    const art=speakerArt().replaceAll('#eb7132','#cd81'+(50+i));
    canvas.getContext('2d').drawImage(await loadImage(Buffer.from(art)),0,0,422,645);
    fs.writeFileSync(file('speaker-1','images/'+label+'.png'),canvas.toBuffer('image/png'));
  }
  const openSingle=async()=>{
    await click('[data-product-mode=single]');
    const choice=el('[name=pmPick][value=speaker-1]');
    if (!await choice.isChecked()) await choice.click();
    await click('#pmNext');
    await el('#shopDialog[open]').waitFor();
  };
  const saveSingle=async()=>{
    await click('[data-shop-action=save]');
    await el('#shopDialog').waitFor({state:'hidden'});
    return yaml(fs.readFileSync(file('speaker-1'),'utf8')).ecommerce;
  };
  await openSingle();
  const angles=await saveSingle();
  const expected=['front','细节','CX-8侧面','接口','白底'].map(n=>'images/'+n+'.png');
  assert.deepEqual(angles.main.slice(0,5).map(c=>c.items[0].image),expected);
  assert.deepEqual(angles.detail.slice(0,4).map(c=>c.items[0].image),expected.slice(0,4));
  assert.doesNotMatch(JSON.stringify(angles),/CX-10|道具|配件|场景图|海报/);
  await openSingle();
  await click('[data-shop-item="1"]');
  await click('[data-shop-image="images/背面.png"]');
  const edited=await saveSingle();
  assert.equal(edited.main[1].items[0].image,'images/背面.png');
  await openSingle();
  assert.deepEqual(await saveSingle(),edited);
  assert.deepEqual(fs.readFileSync(file('speaker-1','images/front.png')),original.get(file('speaker-1','images/front.png')));
  assert.deepEqual(yaml(fs.readFileSync(file(saved.sku),'utf8')),spec);
  assert.deepEqual(errors,[]);
  console.log('✓ 单品套版、同系列原图和参数核对、切换与重开、资料版本保护、搭配数量与隔离通过。');
} finally {
  await browser?.close();
  server?.close();
  if (!values['out-root'] && path.dirname(fs.realpathSync(tmp))===fs.realpathSync(parent) &&
      path.basename(tmp).startsWith('product-modes-')) fs.rmSync(tmp,{recursive:true,force:true});
}
