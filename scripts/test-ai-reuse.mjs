import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { createSheetCopy } from '../core/studio/sheet-copy.mjs';
import { createListingAI } from '../core/studio/listing-ai.mjs';
import { aiReuseControl, aiReuseStatus, reuseFor } from '../core/ai-reuse.mjs';
import { createDailyApi } from '../workflows/daily-content/service.mjs';
import { createTableApi } from '../workflows/product-table/service.mjs';

const appRoot=path.resolve(import.meta.dirname,'..');
const parent=fs.realpathSync(requireOutputRoot({rootDir:appRoot,outRootOverride:os.tmpdir()}));
const temp=fs.mkdtempSync(path.join(parent,'wb-reuse-'));
const rootDir=prepareDesktopWorkspace({appRoot,workspace:path.join(temp,'work')});
const outputRoot=path.join(temp,'first');
const text={provider:'openai-compatible',baseUrl:'https://mock.invalid',model:'mock-writer',apiKey:'mock-credential-only'};
const status=()=>aiReuseStatus(rootDir);
let calls=0, result;
async function fetchImpl() {
  calls++;
  if(result===null) throw Error('No model expected!');
  return Response.json({choices:[{message:{content:JSON.stringify(result)}}]});
}
const dbPath=path.join(rootDir,'data','ai-reuse.db');
try {
  assert.equal(status().enabled,false);
  assert.equal(reuseFor(rootDir,'table',[]).save({a:1}),false);
  assert.ok(!fs.existsSync(dbPath));
  saveWorkbenchConfig(rootDir,{paths:{outputRoot},ai:{text}});
  const {outputId}=status();
  const control=(action,extra)=>aiReuseControl(rootDir,{outputId,confirmed:true,action,...extra});
  assert.equal(status().count,0);
  assert.ok(status().enabled);
  assert.throws(()=>control('clear',{confirmed:'true'}),/确认/);
  assert.throws(()=>control('clear',{outputId:'bad'}),{status:409});

  // Fresh per-session tickets and renewed field checks. Never include the
  // filename, other source fields, prompt, API key or ticket in local storage.
  const sheet={workflowId:'pdp-generator',binding:'new-ticket1',source:'same-workbook-item',
    fields:[{name:'型号',value:'AX-120'},{name:'说明',value:'仅用于核对的说明',file:'untouched.xlsx'}]};
  const ask=(client,preview,reuse,extra)=>client.ask({ticket:preview.ticket,confirmed:true,binding:sheet.binding,reuse,...extra});
  let copy=createSheetCopy(rootDir,fetchImpl);
  const bad=copy.preview(sheet);
  assert.equal(bad.reuse.available,false);
  result={title:'未经验证的 USB 接口'};
  await assert.rejects(ask(copy,bad,false),/接口/);
  assert.equal(status().count,0);
  const first=copy.preview(sheet);
  result={title:'设备怎样摆放',tag:'音箱',description:'桌面摆放'};
  const written=await ask(copy,first,false);
  copy.clear();
  copy=createSheetCopy(rootDir,fetchImpl);
  sheet.binding='new-ticket2';
  result=null;
  const next=copy.preview(sheet);
  assert.ok(next.reuse.available);
  assert.deepEqual((await ask(copy,next,true)).hero,written.hero);
  await assert.rejects(ask(copy,next,true),/失效/);
  await assert.rejects(ask(copy,copy.preview(sheet),true,{binding:'stale'}),/变化/);
  assert.equal(calls,2);
  assert.equal(status().hits,1);
  for(const changed of [{workflowId:'ecommerce-detail'},{source:'other-source'},{fields:[{name:'型号',value:'AX-121'}]}]) {
    assert.equal(copy.preview({...sheet,...changed}).reuse.available,false);
  }
  for(const patch of [{model:'new'},{baseUrl:'https://other.invalid'},{apiKey:'rotated-credential'}]) {
    saveWorkbenchConfig(rootDir,{ai:{text:patch}});
    assert.equal(copy.preview(sheet).reuse.available,false);
    saveWorkbenchConfig(rootDir,{ai:{text}});
  }
  result={...written.hero,title:'摆放建议'};
  await ask(copy,copy.preview(sheet),false);
  assert.equal((await ask(copy,copy.preview(sheet),true)).hero.title,result.title);
  assert.equal(calls,3);
  assert.equal(status().count,1);
  const dbContent=fs.readFileSync(dbPath).toString();
  for(const value of ['untouched.xlsx','仅用于核对的说明',sheet.binding,sheet.source,text.apiKey,text.model,first.ticket,
    first.instructions,rootDir,outputRoot]) assert.ok(!dbContent.includes(value));

  const listing=createListingAI({rootDir,fetchImpl});
  const item={outputId,platform:'jd',brief:'适合桌面',fingerprint:'v1',context:{name:'桌面音箱',model:'X-70'}};
  const make=(input,reuseText=false)=>listing.generate({...input,token:listing.preview(input).token,confirmed:true,reuseText});
  result={fields:{title:'桌面音箱'},plan:{title:'桌面音箱'}};
  const initial=await make(item);
  result=null;
  const second=await make(item,true);
  assert.deepEqual(initial,second);
  assert.equal(calls,4);
  assert.equal(second.fields.skus[0].price,'');
  for(const change of [{platform:'pdd'},{brief:'另一种要求'},{fingerprint:'v2'}]) {
    const input={...item,...change};
    assert.equal(listing.preview(input).reuse.available,false);
    await assert.rejects(make(input,true),{status:409});
  }
  assert.equal(calls,4);

  const tableApi=createTableApi(rootDir,fetchImpl);
  const tab=()=>tableApi.handle('POST','load',{text:'型号\t名称\nX-70\t桌面音箱\nX-71\t会议系统'});
  const table=await tab();
  const rowIds=table.rows.map(r=>r.id), columns=table.columns.map(c=>c.id);
  const ai=(action,extra)=>tableApi.handle('POST','ai',{token:table.token,rowIds,columns,
    access:Object.fromEntries(columns.map(id=>[id,'public'])),action,instruction:'按场景分组',...extra});
  result={version:1,sourceHash:table.sourceHash,rowPaths:{[rowIds[0]]:['桌面'],[rowIds[1]]:['会议']},ignored:'unexpected-property'};
  const original=await ai('model',{useAI:true});
  const reopened=await tab();
  result=null;
  assert.equal((await ai('estimate',{token:reopened.token})).reuse.available,true);
  assert.equal((await ai('estimate',{rowIds:rowIds.slice(0,1)})).reuse.available,false);
  await assert.rejects(ai('reuse',{confirmed:true,access:{}}),/公开/);
  await assert.rejects(ai('reuse',{confirmed:false}),/确认/);
  const applied=await ai('reuse',{confirmed:true,token:reopened.token});
  assert.ok(applied.reused);
  assert.notEqual(original.schemaId,applied.schemaId);
  assert.deepEqual(original.rowPaths,applied.rowPaths);
  assert.equal(calls,5);
  assert.ok(!fs.readFileSync(dbPath).toString().includes('unexpected-property'));
  tableApi.clear();

  const daily=createDailyApi(rootDir,{fetchImpl});
  const post=(action,body)=>daily.handle('POST',action,body);
  const {draftSpace:space}=await daily.handle('GET','state');
  const article={platform:'sohu',local:{space,excerpts:[{location:'段落',text:'这台设备的正面有指示灯。'}],photos:[]}};
  await post('local-bind',{article,confirmed:true});
  const preview=extra=>post('local-preview',{article,mode:'text',...extra});
  const write=async reuse=>post('local-fill',{token:(await preview()).token,confirmed:true,reuse});
  result={title:'设备朝向',body:'这台设备的正面有指示灯。[1]',extra:'指示灯方向',captions:[],cover:0};
  const fresh=await write(false);
  assert.deepEqual(fresh.audit.issues,[]);
  result=null;
  const hit=await write(true);
  assert.ok(hit.reused);
  assert.equal(hit.body,fresh.body);
  assert.equal((await preview({voice:'朴实'})).reuse.available,false);
  assert.equal(calls,6);
  assert.equal(status().count,4);
  assert.equal(status().hits,4);
  saveWorkbenchConfig(rootDir,{paths:{outputRoot:path.join(temp,'second')}});
  assert.equal(status().count,0);
  assert.equal(copy.preview(sheet).reuse.available,false);
  assert.throws(()=>control('clear'),{status:409});
  saveWorkbenchConfig(rootDir,{paths:{outputRoot}});
  assert.equal(status().count,4);
  const pending=copy.preview(sheet);
  assert.equal(control('clear').count,0);
  await assert.rejects(ask(copy,pending,true),{status:409});
  assert.equal(calls,6);
  const before=reuseFor(rootDir,'table','inflight');
  assert.equal(control('disable').enabled,false);
  assert.equal(copy.preview(sheet).reuse.enabled,false);
  assert.ok(control('enable').enabled);
  assert.equal(before.save({title:'迟到的建议'}),false);

  const sample=()=>reuseFor(rootDir,'table','item');
  assert.equal(sample().save({title:text.apiKey}),false);
  assert.equal(sample().save({title:'供应商报价'}),false);
  assert.equal(sample().save({title:'A'.repeat(300000)}),false);
  assert.ok(sample().save({title:'测试'}));
  const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite');
  const db=new DatabaseSync(dbPath);
  try {
    db.exec("UPDATE results SET body='{}'");
    assert.throws(()=>sample().read(JSON.parse),{status:409});
    db.exec('UPDATE results SET saved=1');
    assert.equal(sample().notice.available,false);
    assert.equal(status().count,0);
  } finally { db.close(); }
  const limit=status().maxEntries;
  for(let i=0;i<limit+2;i++) assert.ok(reuseFor(rootDir,'table',i).save({title:'分类'}));
  assert.equal(status().count,limit);
  assert.ok(!reuseFor(rootDir,'table',0).notice.available);
  assert.equal(control('disable').count,0);
  copy.clear();
  listing.clear();
  console.log('✓ AI 结果复用通过四类任务、按资料与要求核对、重复调用与重新生成、审核、目录隔离、清除、限量和过期测试。');
} finally {
  const dir=fs.realpathSync(temp);
  assert.equal(path.dirname(dir),parent);
  assert.ok(path.basename(dir).startsWith('wb-reuse-'));
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
}
