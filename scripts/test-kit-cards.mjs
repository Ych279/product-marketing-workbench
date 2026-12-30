// Fictional local fixtures. Pass --out-root to retain a four-template visual run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createCanvas } from '@napi-rs/canvas';
import { picture } from './kit-fixtures.mjs';
import { imageSize } from 'image-size';
import { addLogo } from '../core/brand-logos.mjs';
import { requireOutputRoot } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { runWorkflow } from '../core/runner.mjs';
import { renderShopCard } from '../workflows/ecommerce-detail/card-render.mjs';
import { kitNames, kitCopy } from '../workflows/ecommerce-detail/kit-labels.mjs';
import { getSpecGroups } from '../workflows/ecommerce-detail/specifications.mjs';
import { normalizeComposition, prepareComposition } from '../workflows/ecommerce-detail/composition.mjs';
import { buildDesignPlan } from '../workflows/ecommerce-detail/design-cards.mjs';
import { runComplianceCheck } from '../workflows/pdp-generator/steps.mjs';

const products = [
  ['speaker','SP','音频性能','频率响应','55–18000','Hz','±3 dB'],
  ['amp','AM','功率与负载','额定输出功率 RMS','80','W','8 Ω，每声道'],
  ['mic','MC','无线与拾音','拾音指向','心形'],
  ['display','DP','显示与操作','分辨率','1920 × 1080','px'],
];
function fixture(n,templateId='ecom-flagship') {
  const members=[], assets=[], facts=[];
  for (let i=0; i<n; i++) {
    const [category,prefix,group,name,value,unit='',condition=''] = products[i%4];
    const productId='P'+(i+1), model=prefix+'-'+(30+i);
    members.push({id:productId,model,category,quantity:i===0 ? 2 : 1});
    assets.push({productId,id:'I'+(i+1),file:'images/'+model+'.png',name:model+'.png'});
    facts.push({id:'F'+(i+1),productId,model,group,name,value,unit,condition});
  }
  return {category:'kit',model:'LAB-SET',title:'桌面设备组合',hasLogo:true,templateId,members,assets,facts,sections:[]};
}
const templates = ['ecom-flagship','ecom-clean-light','ecom-conversion','ecom-warm-story','ecom-stage-orange'];
const source=fixture(4);
const untouched=structuredClone(source);
const all=buildDesignPlan(source);
assert.equal(all.main.length,6);
assert.equal(all.detail.length,5);
assert.equal(all.includeTable,false);
assert.equal(all.category,'kit');
assert.equal(all.main[0].subtitle,'');
assert.equal(all.detail[0].subtitle,'');
assert.ok(all.main[0].items.every(item=>!Object.hasOwn(item,'photoTreatment')));
assert.deepEqual(normalizeComposition(all),all);
assert.deepEqual(buildDesignPlan(source),all);
assert.deepEqual(source,untouched);
assert.equal(new Set(templates.map(templateId=>buildDesignPlan({...source,templateId}).main[0].background)).size,templates.length);
assert.match(all.detail[2].subtitle,/额定输出功率 RMS  80 W（8 Ω，每声道）/);
assert.doesNotMatch(JSON.stringify(all),/装箱|随箱|兼容|附送/);
const staged=new Set(source.assets.map(a=>a.file));
const prepared=prepareComposition({ecommerce:all},'',undefined,staged);
assert.equal(prepared.sections.at(-1).id,'shop-specs');
const displayNames=kitNames(all);
assert.deepEqual([...displayNames.values()],['音箱','功放','话筒','显示屏']);
assert.deepEqual(prepared.sections.at(-1).groups.map(g=>g.title),source.facts.map(f=>displayNames.get(f.model)+' · '+f.group));
const modelRow={name:'产品型号',model:'PX-1',value:'PX-1'};
const freq={name:'频率范围',group:'无线与拾音',value:'610–670',unit:'MHz',model:'PX-1'};
const labeled={category:'kit',specs:[modelRow,freq],main:[{items:[
  {caption:'PX-1 × 1',role:'背面'}, {caption:'UX-2 × 2',role:'UHF 话筒',kind:'mic'},
  {caption:'UX-3 × 3',role:'UHF 话筒',kind:'mic'}, {caption:'UX-4 × 4',role:'UX-4 主机',kind:'amp'},
  {caption:'DX-2 × 1',role:'待确认'}, {caption:'TX-2×4',role:'代表单元',quantity:4},
  {caption:'480×44',role:'尺寸',quantity:44},{caption:'自定义图注'},
]}],detail:[{items:[{caption:'PX-1',role:'会议主机'}]}]};
const table=[{...freq,model:'UX-2'},{...freq,model:'UX-3',value:'710–780'},{...freq,model:'VX-5'}];
assert.deepEqual([...kitNames(labeled,table).values()],
  ['会议主机','UHF 话筒 1','UHF 话筒 2','功放','设备 1','代表单元','设备 2']);
const namedGroups=getSpecGroups(labeled,table);
assert.deepEqual(namedGroups.map(g=>g.title),['会议主机','UHF 话筒 1','UHF 话筒 2','设备 2'].map(n=>n+' · 无线与拾音'));
assert.deepEqual(namedGroups.map(g=>g.rows[0].value),['610–670 MHz','610–670 MHz','710–780 MHz','610–670 MHz']);
assert.equal(getSpecGroups({...labeled,includeTable:false},table).length,1);
assert.equal(getSpecGroups({category:'kit',specs:[freq]})[0].title,'无线与拾音 · PX-1');
assert.equal(getSpecGroups({...labeled,category:'mic'})[0].rows[0].value,'PX-1');
assert.throws(()=>getSpecGroups(labeled,[{...modelRow,value:'UX-4'}]),/冲突/);
assert.throws(()=>getSpecGroups(labeled,[{...freq,value:'99'}]),/冲突/);
const names=new Map([['SP-1','音箱'],['80','功放'],['W','其他'],['MK(2)+','话筒']]);
assert.equal(kitCopy('SP-1 · 额定功率 80 W（8 Ω）',names),'额定功率 80 W（8 Ω）');
assert.equal(kitCopy('SP-10 及 SP-1A，SP-1-X 与 ASP-1',names),'SP-10 及 SP-1A，SP-1-X 与 ASP-1');
assert.equal(kitCopy('音箱（SP-1）\nMK(2)+ · 频率响应 80 Hz',names),'音箱\n频率响应 80 Hz');
assert.equal(kitCopy('型号：SP-1',names),'');
assert.equal(kitCopy('480×44 mm',names),'480×44 mm');
assert.equal(kitCopy('功率与负载 · TEST-A',new Map([['TEST-A','功放']])),'功率与负载');
assert.equal(kitCopy('支持主机级联',new Map([['主机','设备 1']])),'支持主机级联');
const label=all.main[0].items[0];
assert.equal(label.caption,'SP-30 × 2');
assert.match(renderShopCard({...all.main[0],items:[{...label,caption:'<物件>'}]},{src:f=>f}),/&lt;物件&gt;/);
prepared.ecommerce.main[0].items[0].caption='测试敏感字';
assert.ok(runComplianceCheck(prepared,process.cwd(),{riskyAdWords:['测试敏感字']}).warnings.some(v=>v.includes('测试敏感字')));
for (let n=1; n<=8; n++) {
  const src=fixture(n);
  const plan=buildDesignPlan(src,{count:1});
  for (const first of [plan.main[0],plan.detail[0]]) {
    assert.deepEqual(first.items.map(i=>i.image),src.assets.map(a=>a.file));
    assert.deepEqual(first.items.map(i=>i.caption),src.members.map(m=>m.model+' × '+m.quantity));
    if (first.type==='free') for (const item of first.items) {
      assert.ok(item.x>=item.w/2 && item.x+item.w/2<=100);
      assert.ok(item.y-item.h/2>30 && item.y+item.h/2<=100);
    }
  }
  assert.equal(plan.detail.length,n+1);
  assert.equal(buildDesignPlan({...src,facts:[]},{target:'main',count:20}).main.length,20);
  assert.equal(buildDesignPlan(src,{target:'detail'}).main.length,0);
}
const pair=fixture(2);
const item = asset => ({asset});
const first={type:'grid',items:[item('I1')]};
const second={type:'free',items:[item('I2')],fact:'F2',title:'AM-31'};
const both={type:'grid',items:[item('I1'),item('I2')],title:'组合展示'};
const treated=[{asset:'I1',photoTreatment:'auto'},{asset:'I2',photoTreatment:'original'}];
const mixedPhotos=buildDesignPlan(pair,{main:[{...both,items:treated},{type:'free',kitLayout:'white',items:treated}]});
for (const card of mixedPhotos.main) {
  assert.deepEqual(card.items.map(it=>it.photoTreatment),['auto','original']);
  assert.deepEqual(card.items.map(it=>it.quantity),[2,1]);
}
assert.deepEqual(normalizeComposition(mixedPhotos),mixedPhotos);
assert.throws(()=>buildDesignPlan({assets:pair.assets,category:'speaker'},{target:'main',main:[{...both,items:treated}]}),{code:'INVALID_DESIGN'});
const custom=buildDesignPlan(pair,{main:[both],detail:[second,first],factIds:['F2','F1']});
assert.equal(custom.detail[0].items[0].caption,'AM-31 × 1');
assert.match(custom.detail[0].subtitle,/AM-31 · 额定输出功率 RMS  80 W（8 Ω，每声道）/);
assert.deepEqual(custom.specs.map(s=>s.model),['SP-30','AM-31']);
assert.equal(custom.main[0].background,all.main[0].background);
const overrides=buildDesignPlan(pair,{kitLayout:'scene',main:[
  {...both,kitLayout:'focus'}, {...both,kitLayout:'white',title:''},
  {...both,type:'free',items:[{asset:'I1',x:19,y:60,w:34,h:55},item('I2')]},
]});
assert.deepEqual(overrides.main.map(c=>c.kitLayout),['focus','white',undefined]);
assert.equal(overrides.main[2].items[0].x,19);
assert.equal(overrides.detail[0].kitLayout,'scene');
const plain=buildDesignPlan(pair,{main:[{...both,title:'',background:'#FFFFFF'}]}).main[0];
assert.equal(plain.kitLayout,'white');
const clean=renderShopCard(plain,{src:f=>f,logoHtml:'<b>LOGO</b>'});
assert.equal(clean.replace(/<[^>]*>/g,''),'');
assert.doesNotMatch(clean,/shop-background|kit-light|kit-legend|LOGO/);
const many=fixture(2);
many.members[0].quantity=99;
const samples=renderShopCard(buildDesignPlan(many).main[0],{src:f=>f});
assert.equal(samples.match(/class="kit-original"/g).length,2);
assert.match(samples,/alt="音箱"/);
assert.doesNotMatch(samples,/kit-legend|kit-index|× 99/);
assert.doesNotMatch(samples.replace(/<[^>]*>/g,''),/SP-30|音箱/);
const alternateAngles=buildDesignPlan(pair,{main:[{...both,items:[item('I1'),item('I1'),item('I2')]}]});
assert.equal(renderShopCard(alternateAngles.main[0],{src:f=>f}).match(/class="kit-original"/g).length,3);
for (const invalid of [
  {...both,kitLayout:'white'},
  {...both,kitLayout:'other'},
  {...both,type:'free',copyLeft:10,kitLayout:'focus'},
  {...both,type:'free',kitLayout:'scene',items:[{asset:'I1',x:22},item('I2')]},
  {...both,type:'free',kitLayout:'white',title:'',backgroundAsset:'I1'},
  {...both,type:'free',copyTop:8,items:treated},
  {...both,type:'free',items:[treated[0],{asset:'I2',multiply:false}]},
  {...both,items:[{asset:'I1',photoTreatment:'remote'},item('I2')]},
]) assert.throws(()=>buildDesignPlan(pair,{main:[invalid]}),{code:'INVALID_DESIGN'});
const similar=fixture(2);
for (const [i,model] of ['SP-1','SP-10'].entries()) {
  similar.members[i].model=model;
  similar.facts[i].model=model;
}
assert.equal(buildDesignPlan(similar,{main:[first,{...second,title:'SP-10'}]}).main[1].title,'SP-10');
assert.throws(()=>buildDesignPlan(similar,{main:[first,{...second,title:'SP-1'}]}),/型号/);
const free=buildDesignPlan(pair,{main:[{...both,type:'free',title:''}]}).main[0];
assert.ok(free.items.every(it=>it.y-it.h/2>=12));
const long=fixture(8);
for (const [i,m] of long.members.entries()) {
  m.model='设备'.repeat(39)+'-'+i;
  long.facts[i].model=m.model;
}
const longPlan=buildDesignPlan(long);
// Long model legends must never consume the last row of product photos.
for (const kitLayout of ['scene','focus','white']) {
  const card={...longPlan.main[0],kitLayout,title:'会议发言\n扩声套装',subtitle:'产品简介'.repeat(35)};
  card.items=card.items.map((it,i)=>({...it,quantity:1,aspect:i<2?8.8:.7,kind:'speaker'}));
  const kitPhotos=new Map(card.items.map(i=>[i.image,{isolated:false,aspect:i.aspect}]));
  const html=renderShopCard(card,{src:f=>f,kitPhotos,logoHtml:'<b>LAB</b>'});
  const boxes=[...html.matchAll(/kit-object" style="left:([-.\d]+)%;top:([-.\d]+)%;width:([-.\d]+)%;height:([-.\d]+)%/g)]
    .map(m=>m.slice(1).map(Number));
  assert.equal(boxes.length,8);
  for(const [i,[x,y,w,h]] of boxes.entries()) {
    assert.ok(w>0 && h>0 && x>=0 && y>=0 && x+w<=100.001 && y+h<=100.001);
    for(const [a,b,c,d] of boxes.slice(i+1)) assert.ok(x+w<=a+.001 || a+c<=x+.001 || y+h<=b+.001 || b+d<=y+.001);
  }
}
assert.ok(longPlan.main[0].items.every((item,i)=>item.caption.startsWith(long.members[i].model)));
assert.deepEqual(longPlan.specs.map(s=>s.model),long.members.map(m=>m.model));
for (const options of [
  {main:[first]}, {detail:[second]}, {factIds:['F1']}, {main:[{...first,fact:'F2'},second]},
  {main:[{...both,title:'SP-30',fact:'F2'}]}, {main:[{...first,title:'AM-31'},second]},
  {detail:[{type:'section',section:'S1'}]}, {main:[{...first,type:'raw'},second]},
  {main:[{...both,items:[{asset:'I1',caption:'伪造'},item('I2')]}]},
  ...['随箱附赠','蓝牙直连','赠品','支持三台','兼容所有音箱','800 W','SP-30 × 8'].map(title=>({main:[{...both,title}]})),
]) assert.throws(()=>buildDesignPlan(pair,options),{code:'INVALID_DESIGN'});
for (const patch of [
  {members:[]}, {members:fixture(9).members}, {members:[pair.members[1],pair.members[1]]},
  {members:[pair.members[0],{...pair.members[1],model:'sp-30'}]},
  {facts:[pair.facts[0],{...pair.facts[1],model:'SP-30'}]}, {assets:pair.assets.slice(0,1)},
  {facts:[pair.facts[0],{...pair.facts[1],name:'品牌',value:'测试',unit:'',condition:''}]},
  ...[0,1.5,100].map(quantity=>({members:[{...pair.members[0],quantity},pair.members[1]]})),
]) assert.throws(()=>buildDesignPlan({...pair,...patch}),{code:'INVALID_DESIGN'});
console.log('✓ 套装编排通过 1 至 8 款、主图与详情独立导出、模板、数量、质检、参数归属与遗漏拦截测试。');

const {values}=parseArgs({options:{'out-root':{type:'string'}}});
if (values['out-root']!==undefined) {
  const appRoot=path.resolve(import.meta.dirname,'..');
  const out=requireOutputRoot({rootDir:appRoot,outRootOverride:values['out-root']});
  fs.mkdirSync(out,{recursive:true});
  const temp=fs.mkdtempSync(path.join(out,'kit-cards-'));
  const rootDir=prepareDesktopWorkspace({appRoot,workspace:path.join(temp,'workspace')});
  const outRoot=requireOutputRoot({rootDir,outRootOverride:path.join(temp,'samples')});
  const logo=createCanvas(180,54), g=logo.getContext('2d');
  g.fillStyle='#3d7195';g.fillRect(0,0,180,54);
  g.font='bold 35px sans-serif';g.fillStyle='white';g.fillText('LAB',49,40);
  const {id}=await addLogo(rootDir,{outRoot,name:'lab.png'},logo.toBuffer('image/png'));
  for (const [i,template] of templates.entries()) {
    const ctx=fixture([3,2,8,4,7][i],template), sku='LAB-'+i;
    const ecommerce=buildDesignPlan(ctx,{count:2,size:750});
    const folder=path.join(rootDir,'products',sku);
    fs.mkdirSync(path.join(folder,'images'),{recursive:true});
    for (const [idx,a] of ctx.assets.entries()) fs.writeFileSync(path.join(folder,a.file),picture(ctx.members[idx].category));
    fs.writeFileSync(path.join(folder,'spec.yaml'),JSON.stringify({meta:{title:ctx.title},sections:[],ecommerce}));
    const {state}=await runWorkflow({rootDir,workflowId:'ecommerce-detail',options:{
      outRoot,sku,template,preset:['taobao-mobile','jd-mobile','douyin-fast','jd-pc-png','jd-mobile'][i],
      logo:id,logoSize:'large',logoPosition:['left','right','center','left','right'][i],format:'jpg',quiet:true,
    }});
    assert.deepEqual(state.qa.errors,[]);
    assert.equal(state.template.id,template);
    const html=fs.readFileSync(state.htmlPath,'utf8');
    assert.ok(html.lastIndexOf('data-slice="shop-specs"')>html.lastIndexOf('data-slice="shop-detail-'));
    const names=kitNames(ecommerce);
    for (const m of ctx.members) {
      assert.ok(html.includes('alt="'+names.get(m.model)+'"'));
      assert.ok(!html.includes(m.model+' × '));
      assert.ok(!html.includes(names.get(m.model)+' × '));
    }
    const size=imageSize(fs.readFileSync(path.join(state.outDir,'main','01.jpg')));
    assert.equal(size.width,750);assert.equal(size.height,750);
    console.log(template,state.outDir);
  }
}
