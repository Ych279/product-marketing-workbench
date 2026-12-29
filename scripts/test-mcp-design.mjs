// Real local stdio client with fictional fixtures. No API keys or online services.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { createCanvas } from '@napi-rs/canvas';
import { imageSize } from 'image-size';
import ExcelJS from 'exceljs';
import * as yaml from 'js-yaml';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { exportHistory } from '../core/studio/history.mjs';

const {values}=parseArgs({options:{'out-root':{type:'string'}}});
const appRoot=path.resolve(import.meta.dirname,'..');
const parent=requireOutputRoot({rootDir:appRoot,outRootOverride:values['out-root']||os.tmpdir()});
fs.mkdirSync(parent,{recursive:true});
const tmp=fs.mkdtempSync(path.join(parent,'mcp-design-'));
const rootDir=prepareDesktopWorkspace({appRoot,workspace:path.join(tmp,'workspace')});
const outputRoot=requireOutputRoot({rootDir,outRootOverride:path.join(tmp,'成品')});
const raw=path.join(tmp,'测试音响');
const sku='LAB-SP';
const dir=path.join(rootDir,'products',sku);
const spec=path.join(dir,'spec.yaml');
const inspect='workbench_inspect_ecommerce',design='workbench_design_ecommerce',view='workbench_view_ecommerce_assets';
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
function png(color,side=false){
  const canvas=createCanvas(600,800),g=canvas.getContext('2d');
  g.fillStyle='white';g.fillRect(0,0,600,800);
  g.fillStyle=color;g.beginPath();g.roundRect(110,48,380,704,24);g.fill();
  for(const [y,r] of [[183,76],[497,162]]) {
    for(const [ratio,fill] of [[1,'#121823'],[0.9,side?'#354e55':'#434966'],[.78,'#19252d'],[.33,color]]) {
      g.fillStyle=fill;g.beginPath();g.arc(300,y,r*ratio,0,Math.PI*2);g.fill();
    }
  }
  return canvas.toBuffer('image/png');
}
try {
  const intro=await rpc('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'offline-test',version:'1'}});
  assert.match(intro.instructions,/workbench_design_ecommerce/);
  const tools=(await rpc('tools/list')).tools;
  for(const name of [inspect,design,view])assert.ok(tools.find(t=>t.name===name));
  fs.mkdirSync(raw);
  const photo=png('#293649');
  fs.writeFileSync(path.join(raw,'主视图.png'),photo);
  fs.writeFileSync(path.join(raw,'侧面.png'),png('#295059',true));
  fs.writeFileSync(path.join(raw,'内部价格.png'),photo);
  const sheet=path.join(raw,'参数.csv');
  const csv='型号,参数项,参数值,单位,测试条件\nLAB-SP,额定功率（RMS）,80,W,8 Ω\nLAB-SP,频率响应,55–18000,Hz,±3 dB\nLAB-SP,底价,987654,,\nLAB-B,频率响应,77–16666,Hz,±3 dB\n';
  fs.writeFileSync(sheet,csv);
  const input={dir:raw,model:sku,category:'speaker'};
  const before=await call(inspect,input);
  assert.equal(before.outputId,null);
  await call(design,{outputId:'none',sourceId:before.sourceId},'OUTPUT_PATH_REQUIRED');
  const layout={template:'ecom-clean-light',options:{theme:'studio-silver',format:'jpg',width:750}};
  saveWorkbenchConfig(rootDir,{paths:{outputRoot},mcpDesigns:{'ecommerce-detail':layout}});
  const {outputId}=await call('workbench_status');
  assert.ok(outputId);
  await call(inspect,{},'PRODUCT_SOURCE_REQUIRED');
  await call(inspect,{sku:'studio-demo'},'DEMO_READ_ONLY');
  await call(inspect,{sku,dir:raw},'PRODUCT_SOURCE_CONFLICT');
  await call(inspect,{dir:rootDir},true);
  await call(inspect,{dir:raw,table:'../secret.csv'},true);
  const ambiguous=await call(inspect,{dir:raw});
  assert.ok(ambiguous.needsModel);
  assert.deepEqual(ambiguous.assets,[]);
  await call(design,{sourceId:ambiguous.sourceId,outputId},'DESIGN_MODEL_REQUIRED');
  saveWorkbenchConfig(rootDir,{mcpDesigns:{'ecommerce-detail':{...layout,template:'ecom-stage-orange'}}});
  const forSuite=await call(inspect,input);
  const suite=await call(design,{sourceId:forSuite.sourceId,outputId});
  assert.deepEqual(suite.preview.main.map(c=>c.scene),['cover','focus','live','tech','white','extras']);
  assert.deepEqual(suite.preview.detail.map(c=>c.scene),['cover','focus','live','tech','extras']);
  assert.equal(suite.detailCount,6);
  assert.doesNotMatch(JSON.stringify(suite.preview),/987654|底价|内部价格|16666|base64|LAB-B/);
  saveWorkbenchConfig(rootDir,{mcpDesigns:{'ecommerce-detail':layout}});
  const source=await call(inspect,input);
  const {sourceId}=source;
  assert.equal(source.assets.length,2);
  assert.equal(source.facts.length,2,JSON.stringify(source));
  assert.doesNotMatch(JSON.stringify(source),/987654|底价|内部价格|16666|base64|LAB-B/);
  assert.equal(source.selection.template,layout.template);
  assert.equal(source.selection.format,'jpg');
  const thumbs=await call(view,{sourceId,assetIds:['I2','I1']});
  assert.equal(thumbs.parts.length,2);
  assert.equal(thumbs.parts[0].type,'image');
  assert.equal(imageSize(Buffer.from(thumbs.parts[0].data,'base64')).height,384);
  await call(view,{sourceId,assetIds:['../主视图.png']},true);
  await call(design,{sourceId,outputId:'wrong'},'OUTPUT_TARGET_MISMATCH');
  await call(design,{sourceId,outputId,main:[{type:'raw',items:[{asset:'I99'}]}]},true);
  await call(design,{sourceId,outputId,factIds:['F99']},true);
  await call(design,{sourceId,outputId,template:'bad'},true);
  const draft=await call(design,{sourceId,outputId,count:6});
  assert.equal(draft.exportStatus,'preview');
  assert.equal(draft.mainCount,6);
  assert.equal(draft.preview.parameters.length,2);
  assert.ok(!fs.existsSync(dir)&&!fs.existsSync(outputRoot));
  const save={save:true,outputId,designId:draft.designId};
  await call(design,{...save,target:'main'},true);
  fs.writeFileSync(sheet,csv.replace('18000','19000'));
  await call(design,save,'DESIGN_STALE');
  fs.writeFileSync(sheet,csv);
  fs.writeFileSync(path.join(raw,'主视图.png'),png('#545863'));
  await call(design,save,'DESIGN_STALE');
  fs.writeFileSync(path.join(raw,'主视图.png'),photo);
  saveWorkbenchConfig(rootDir,{mcpDesigns:{'ecommerce-detail':{...layout,template:'ecom-flagship'}}});
  await call(design,save,'DESIGN_STALE');
  saveWorkbenchConfig(rootDir,{mcpDesigns:{'ecommerce-detail':layout}});
  const receipt=await call(design,save);
  assert.deepEqual(receipt.product,{sku});
  assert.equal(receipt.exportStatus,'saved');
  await call(design,save,'DESIGN_EXPIRED');
  assert.equal(fs.existsSync(path.join(raw,'spec.yaml')),false);
  assert.equal(fs.existsSync(path.join(dir,'参数.csv')),false);
  const original=fs.readFileSync(spec,'utf8');
  const product=yaml.load(original);
  assert.equal(product.ecommerce.main.length,6);
  assert.doesNotMatch(original,/底价|987654|16666|内部价格/);
  const qa=await call('workbench_qa_check',receipt.product);
  assert.ok(qa.ecommerce.ok,JSON.stringify(qa.ecommerce));
  const images=await call('workbench_run_ecommerce',{sku,outputId});
  assert.equal(images.exportStatus,'exported');
  assert.ok(images.historySaved);
  assert.equal(images.template.id,layout.template);
  assert.equal(images.exportedImages.filter(i=>i.file.startsWith('main/')).length,6);
  assert.ok(images.exportedImages.some(i=>i.file.startsWith('full/')));
  assert.ok(images.exportedImages.some(i=>i.file.includes('shop-specs')));
  const html=fs.readFileSync(images.htmlPath,'utf8');
  assert.match(html,/80 W（8 Ω）/);
  assert.match(html,/产品技术参数/);
  assert.ok(html.lastIndexOf('data-slice="shop-specs"')>html.lastIndexOf('data-slice="shop-detail-'));
  for(const item of images.exportedImages){
    assert.ok(item.path.startsWith(outputRoot+path.sep));
    const {width,height}=imageSize(fs.readFileSync(item.path));
    assert.equal(width,item.width);assert.equal(height,item.height);
  }
  const src=await call(inspect,{sku});
  const proposal={sourceId:src.sourceId,outputId,
    main:[{type:'free',title:'音箱组合',background:'#ebeef1',items:[{asset:'I2',x:68,y:55,w:56,h:80,angle:-3,multiply:true},{asset:'I1',x:26,y:70,w:36,h:50,multiply:true}]},
      {type:'grid',title:'外观展示',items:[{asset:'I1'},{asset:'I2'}]}],
    detail:[{type:'section',section:'S1'},{type:'raw',items:[{asset:'I1'}]},{type:'grid',fact:src.facts[0].id,items:[{asset:'I2'}]}]};
  const custom=await call(design,proposal);
  assert.equal(custom.detailCount,4);
  assert.equal(custom.preview.main[0].items[0].asset,'I2');
  const pending={outputId,save:true,designId:custom.designId};
  fs.appendFileSync(spec,'\n# edited\n');
  await call(design,pending,'DESIGN_STALE');
  fs.writeFileSync(spec,original);
  const stored=await call(design,pending);
  assert.equal(fs.readFileSync(path.join(rootDir,'data','ecommerce-backups',stored.backupId+'.yaml'),'utf8'),original);
  assert.deepEqual(yaml.load(fs.readFileSync(spec,'utf8')).sections,product.sections);
  const second=await call('workbench_run_ecommerce',{sku,outputId});
  assert.notEqual(second.outDir,images.outDir);
  assert.equal(second.exportedImages.filter(i=>i.file.startsWith('main/')).length,2);
  assert.equal(exportHistory(rootDir,'render').load(true).length,2);
  const customized=yaml.load(fs.readFileSync(spec,'utf8'));
  const variants={version:1,scope:'shop',columns:['外观'],rows:[['LAB-A-1','灰色'],['LAB-A-2','黑色']]};
  fs.writeFileSync(spec,yaml.dump({...customized,variants}));
  const check=await call('workbench_qa_check',{sku});
  assert.equal(check.ecommerce.variantCount,2);
  assert.equal(check.ecommerce.detailCount,5);
  assert.ok(!check.passed?.some(line=>line.includes('同款多规格')));
  const withTable=await call(inspect,{sku});
  const withoutFacts=await call(design,{sourceId:withTable.sourceId,outputId,factIds:[]});
  assert.equal(withoutFacts.variantCount,2);
  assert.equal(withoutFacts.detailCount,withoutFacts.preview.detail.length+1);
  assert.deepEqual(yaml.load(fs.readFileSync(spec,'utf8')).variants,variants);
  const book=new ExcelJS.Workbook(),tab=book.addWorksheet('产品');
  tab.addRows([['型号','产品名称','屏幕尺寸','产品图','进价'],['LCD-A','触摸屏','23 英寸','','987654'],['LCD-B','显示屏','42 英寸','','554433']]);
  for (const [row,buffer] of [[1,photo],[2,png('#735512')]]) {
    const id=book.addImage({buffer,extension:'png'});
    tab.addImage(id,{tl:{col:3,row},ext:{width:70,height:70}});
  }
  const excel=path.join(tmp,'单表素材');
  fs.mkdirSync(excel);
  await book.xlsx.writeFile(path.join(excel,'选型.xlsx'));
  const lcd=await call(inspect,{dir:excel,model:'LCD-A',category:'display'});
  assert.equal(lcd.assets.length,1,JSON.stringify(lcd));
  assert.doesNotMatch(JSON.stringify(lcd),/987654|554433|42 英寸/);
  const screen=await call(design,{sourceId:lcd.sourceId,outputId,target:'detail'});
  const imported=await call(design,{designId:screen.designId,outputId,save:true});
  const importedDir=path.join(rootDir,'products',imported.product.sku);
  const savedPhoto=fs.readdirSync(path.join(importedDir,'images'))[0];
  assert.deepEqual(fs.readFileSync(path.join(importedDir,'images',savedPhoto)),photo);
  assert.ok((await call('workbench_qa_check',imported.product)).ecommerce.ok);
  assert.deepEqual(fs.readdirSync(excel),['选型.xlsx']);
  console.log('✓ MCP 自主设计通过，覆盖多型号图表、选图与预检、实际导出、历史、保留原件、备份及冲突保护。');
  if(values['out-root'])console.log('自动编排',images.outDir,'\n手动指定卡片',second.outDir);
} finally {
  child.stdin.end();
  if(child.exitCode==null) await once(child,'exit');
  if(!values['out-root']&&path.dirname(tmp)===parent&&path.basename(tmp).startsWith('mcp-design-')) {
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}
