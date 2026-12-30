// Two independent stdio clients, a fictional product and a real local render.
// No merchant pages or model providers are contacted during this test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { parseArgs } from 'node:util';
import { imageSize } from 'image-size';
import { outputId, requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { draftImage, inspect, issueTask, listDrafts, readDraft } from '../core/listings.mjs';
import { picture } from './kit-fixtures.mjs';

const appRoot=path.resolve(import.meta.dirname,'..');
const {values}=parseArgs({options:{'out-root':{type:'string'}}});
const parent=requireOutputRoot({rootDir:appRoot,outRootOverride:values['out-root'] ?? os.tmpdir()});
fs.mkdirSync(parent,{recursive:true});
const tmp=fs.mkdtempSync(path.join(parent,'listing-mcp-'));
const children=[];
const inspectName='workbench_inspect_listing', prepareName='workbench_prepare_listing';
async function connect(rootDir) {
  const child=spawn(process.execPath,[path.join(appRoot,'core/mcp/server.mjs')],{
    cwd:tmp,windowsHide:true,stdio:['pipe','pipe','inherit'],env:{...process.env,PMW_DESKTOP_WORKSPACE:rootDir},
  });
  children.push(child);
  const lines=readline.createInterface({input:child.stdout})[Symbol.asyncIterator]();
  let id=0;
  async function rpc(method,params={}) {
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n');
    const {value}=await lines.next();
    assert.ok(value,'MCP service exited unexpectedly');
    const message=JSON.parse(value);
    assert.equal(message.id,id);
    assert.ok(!message.error,JSON.stringify(message.error));
    return message.result;
  }
  const intro=await rpc('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'listing-test',version:'1'}});
  assert.match(intro.instructions,/workbench_inspect_listing/);
  const {tools}=await rpc('tools/list');
  const names=tools.map(t=>t.name);
  assert.deepEqual(names.filter(name=>name.includes('listing')).sort(),[inspectName,prepareName]);
  const prepareSchema=tools.find(t=>t.name===prepareName).inputSchema;
  assert.doesNotMatch(JSON.stringify(prepareSchema),/price|grade|stock|publish|confirmed|upload|afterSale|freight/i);
  return async (name,args={},error=false)=>{
    const reply=await rpc('tools/call',{name,arguments:args});
    assert.equal(reply.content.length,1);
    assert.equal(reply.content[0].type,'text');
    const body=JSON.parse(reply.content[0].text);
    assert.equal(reply.isError,Boolean(error),name+' '+reply.content[0].text.slice(0,250));
    if (error instanceof RegExp) assert.match(body.error,error);
    return body;
  };
}
try {
  const rootDir=prepareDesktopWorkspace({appRoot,workspace:path.join(tmp,'workspace')});
  const root=requireOutputRoot({rootDir,outRootOverride:path.join(tmp,'exports')});
  const sku='LAB-LIST';
  const dir=path.join(rootDir,'products',sku);
  fs.mkdirSync(path.join(dir,'images'),{recursive:true});
  const product={meta:{brand:'试样声学',model:sku,title:'书架音箱'},sections:[
    {type:'hero',title:'桌面书架音箱',image:'front.png',description:'适合书桌使用'},
    {type:'spec_sheet',groups:[{title:'结构',rows:[{label:'阻抗',value:'8 Ω'},{label:'成本',value:'123789'}]}]},
  ]};
  const file=path.join(dir,'spec.yaml');
  fs.writeFileSync(file,JSON.stringify(product));
  fs.writeFileSync(path.join(dir,'images','front.png'),picture('speaker'));
  const first=await connect(rootDir);
  await first(inspectName,{outputId:'other',sku,platform:'jd'},/输出路径/);
  saveWorkbenchConfig(rootDir,{paths:{outputRoot:root}});
  const scope=outputId(rootDir,root);
  assert.equal((await first('workbench_status')).outputId,scope);
  const source={sku,outputId:scope,platform:'jd'};
  for (const change of [{sku:'studio-demo'},{sku:'../LAB-LIST'},{platform:'market'},{dir},{outputId:'wrong'}]) {
    await first(inspectName,{...source,...change},true);
  }
  const details=await first(inspectName,source);
  assert.equal(details.platform,'jd');
  assert.deepEqual(details.context.attributes,[{name:'阻抗',value:'8 Ω'}]);
  assert.deepEqual(details.context.images.map(i=>i.id),['I1']);
  assert.doesNotMatch(JSON.stringify(details.context),/成本|123789|\.png|workspace|spec\.yaml|sourcePath/i);
  const fields={title:'试样声学 书架音箱',category:'音箱',attributes:details.context.attributes};
  const plan={title:'书桌上的声音',main:['I1'],detail:['I1']};
  const args={outputId:scope,listingId:details.listingId,fields,plan};
  const second=await connect(rootDir);
  await second(prepareName,args,true);
  await first(prepareName,{...args,outputId:'other'},true);
  await first('workbench_publish_listing',args,true);
  await first(prepareName,{...args,publish:true,confirmed:true},true);
  await first(prepareName,{...args,fields:{...fields,skus:[{name:sku,price:'120',stock:'45'}]}},/价格|库存/);
  await first(prepareName,args,true);
  const read=async()=>({...args,listingId:(await first(inspectName,source)).listingId});
  const changedTarget=await read();
  saveWorkbenchConfig(rootDir,{paths:{outputRoot:path.join(tmp,'other')}});
  await first(prepareName,changedTarget,/目录/);
  saveWorkbenchConfig(rootDir,{paths:{outputRoot:root}});
  const changedInput=await read();
  fs.writeFileSync(file,JSON.stringify({...product,meta:{...product.meta,title:'已修改'}}));
  await first(prepareName,changedInput,/变化/);
  fs.writeFileSync(file,JSON.stringify(product));
  await first(prepareName,{...await read(),plan:{main:['I9']}},/编号/);
  assert.deepEqual(listDrafts(rootDir,scope),[]);

  // A task created by Studio fixes both the SKU and platform. A client may
  // inspect it only in this workspace and cannot turn the task into a sale.
  const sourceInfo=await inspect(rootDir,source,'mcp');
  const brief='突出书桌使用场景';
  const {taskId,instruction}=issueTask(rootDir,{...sourceInfo,brief});
  assert.ok(!instruction.includes(brief) && !instruction.includes(sku));
  const task={taskId,outputId:scope};
  await first(inspectName,{...task,platform:'pdd'},true);
  await first(inspectName,{...task,sku},true);
  const approved=await first(inspectName,task);
  assert.equal(approved.brief,brief);
  const final={...args,listingId:approved.listingId};
  const result=await first(prepareName,final);
  assert.equal(result.status,'draft');
  assert.equal(result.platform,'京东');
  assert.ok(result.mainCount>0 && result.detailCount>0);
  assert.match(result.errors.join(' '),/售价.*库存/);
  assert.doesNotMatch(JSON.stringify(result),/\.jpg|workspace|spec\.yaml|123789/i);
  await first(prepareName,final,true);
  assert.equal(listDrafts(rootDir,scope).length,1);
  const draft=readDraft(rootDir,{outputId:scope,id:result.draftId});
  assert.equal(draft.fields.title,fields.title);
  assert.equal(draft.fields.skus[0].price,'');
  assert.equal(draft.mode,'mcp');
  assert.equal(draft.preset,'jd-mobile');
  assert.equal(draft.status,'draft');
  assert.deepEqual(draft.plan,plan);
  assert.equal(draft.main.length,result.mainCount);
  assert.equal(draft.detail.length,result.detailCount);
  for (const kind of ['main','detail']) {
    for (const index of draft[kind].keys()) assert.ok(imageSize(draftImage(rootDir,draft,kind,index)).width>0);
  }
  assert.equal(fs.readFileSync(file,'utf8'),JSON.stringify(product));
  if (values['out-root']) console.log(draft.outDir);
  console.log('✓ 外部 AI 从 stdio 读取单品并生成京东真实组图草稿，检查会话、目录、来源、交易信息和发布边界。');
} finally {
  await Promise.all(children.map(async child=>{
    child.stdin.end();
    if (child.exitCode==null && child.signalCode==null) await once(child,'exit');
  }));
  if (values['out-root']===undefined && path.dirname(fs.realpathSync(tmp))===fs.realpathSync(parent) &&
      path.basename(tmp).startsWith('listing-mcp-')) fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
}
