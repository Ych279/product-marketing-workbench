import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../core/browser.mjs';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { startStudioServer } from '../core/studio/server.mjs';
import { demoFiles } from '../core/release-check.mjs';
import { normalizeFact } from '../workflows/kb-manager/product-index.mjs';

const project = path.resolve(import.meta.dirname,'..');
const parent = fs.realpathSync(path.join(project,'node_modules'));
const rootDir = fs.mkdtempSync(path.join(parent,'.test-organizer-'));
const kbDir = path.join(rootDir,'合成库'), outputRoot = path.join(rootDir,'草稿');
const source = path.join(rootDir,'虚构产品'), extras = path.join(rootDir,'新资料');
let server, url;
let sends = 0;
const ai = {text:{provider:'openai-compatible',baseUrl:'https://example.invalid/v1',model:'text-test',apiKey:'fixture-only'}};
const change = (name, text) => fs.writeFileSync(path.join(source,name),text);
async function call(route,body,deny) {
  const res = await fetch(url+'/api/kb/'+route,{method:body?'POST':'GET',
    headers:{Origin:url,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data = await res.json();
  if (deny) {
    assert.ok(!res.ok,'需要拦截 '+route);
    assert.match(data.error,deny);
  } else assert.ok(res.ok,route+' '+data.error);
  return data;
}
const get = (route,params) => call('organize/'+route+'?'+new URLSearchParams(params));
const post = (route,body,deny) => call('organize/'+route,{libraryDir:kbDir,...body},deny);
const product = (model='AMP-100',filter='all')=>get('product',{model,filter});
const cite = (id,deny)=>call('organize/citation?id='+encodeURIComponent(id),undefined,deny);
const field = async name => (await product()).items.find(row=>row.field===name);
const decide = (row, optionId, deny) => post('resolve',{ model:'AMP-100',field:row.field,revision:row.revision,optionId,note:'按有出处的版本核对' },deny);
async function importAll() {
  const scan = await call('scan',{dirs:[source,extras],goal:'合成参数核对'});
  const {preview} = await call('next',{scanId:scan.scanId});
  assert.ok(preview);
  const documents = preview.documents.map(d=>({id:d.id,category:d.category,tags:d.tags,isPublic:d.name!=='内部.txt'}));
  await call('commit',{token:preview.token,documents});
  return scan;
}

async function checkUpgrade() {
  // Simulate an old library using only v1 tables from this synthetic test.
  const previous = path.join(rootDir,'旧索引');
  requireOutputRoot({rootDir});
  fs.mkdirSync(path.join(previous,'index'),{recursive:true});
  const legacy = new DatabaseSync(path.join(previous,'index','workbench.db'));
  try {
    legacy.prepare('ATTACH DATABASE ? AS src').run(path.join(kbDir,'index','workbench.db'));
    for (const table of ['settings','docs','parts']) {
      legacy.exec(legacy.prepare('SELECT sql FROM src.sqlite_master WHERE name=?').get(table).sql);
      legacy.exec('INSERT INTO '+table+' SELECT * FROM src.'+table);
    }
    legacy.exec('PRAGMA user_version=1');
  } finally { legacy.close(); }
  saveWorkbenchConfig(rootDir,{paths:{kbDir:previous}});
  const old = await get('overview');
  assert.equal(old.processed,0);
  assert.equal(old.total,6);
  await post('build',{},/切换/);
  const updated = await post('build',{libraryDir:previous});
  assert.equal(updated.processed,6);
  assert.equal((await get('overview')).conflicts,1);
  assert.equal((await post('build',{libraryDir:previous})).processed,0);
  assert.equal((await call('state')).publicCount,5);
  saveWorkbenchConfig(rootDir,{paths:{kbDir}});
}

async function browserTest() {
  const browser = await chromium.launch({executablePath:requireLocalBrowser(),headless:true});
  try {
    const errors = [];
    const p = await browser.newPage({viewport:{width:1366,height:850}});
    p.setDefaultTimeout(6500);
    p.on('pageerror',e=>errors.push(e.message));
    p.on('dialog',d=>d.accept());
    await p.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort());
    const q = s=>p.locator(s);
    await p.goto(url);
    await q('[data-view="kb"]').click();
    await q('[data-kb-tab="organize"]').click();
    await q('#orgConflicts').click();
    await q('[data-org-choice]').first().waitFor();
    const option = q('.org-candidate').filter({hasText:'80W / 8Ω RMS'}).first();
    await option.locator('[data-org-choice]').check();
    await q('[data-org-resolve]:enabled').first().click();
    await q('#orgConflicts').waitFor({state:'hidden'});
    await q('[data-org-filter="confirmed"]').click();
    await q('[data-org-write]').first().click();
    await q('#kbWrite:enabled').waitFor();
    await q('#kbWrite').click();
    await q('#kbMode:text("本地提纲")').waitFor();
    assert.match(await q('#kbPrompt').inputValue(),/80W/);
    assert.doesNotMatch(await q('#kbPrompt').inputValue(),/1200 g|100 W/);
    await q('[data-kb-tab="organize"]').click();
    await q('[data-org-undo]').first().click();
    await q('#orgConflicts').waitFor();
    await q('[data-kb-tab="write"]').click();
    await q('#kbAudit').getByText(/移除|更新|失效/).waitFor();
    assert.ok(await q('#kbSave').isDisabled());
    await q('[data-kb-tab="organize"]').click();
    await q('#kbBatch summary').first().click();
    await q('#kbScan').click();
    await q('#kbRemaining:text("没有更多")').waitFor();
    await q('#kbScanDemo').click();
    await q('#kbScan').click();
    await q('#kbNextBatch').click();
    await q('#kbReviewTitle:text("第 1 批")').waitFor();
    assert.equal(await q('[data-public]:checked').count(),0);
    await q('#kbCommit').click();
    await q('#kbRemaining:text("没有更多")').waitFor();
    change('灯架.md','型号：K-250\n颜色：灰色');
    change('滤网.txt','型号：K-251\n颜色：金色');
    await q('#kbBatchSize').fill('1');
    await q('#kbScan').click();
    await q('#kbBatchAll').click();
    await q('#kbRemaining:text("没有更多")').waitFor();
    await q('#view-kb:not([aria-busy])').waitFor();
    assert.equal((await get('documents',{q:'K-25'})).items.filter(d=>!d.isPublic).length,2);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
}

try {
  for (const n of ['core','workflows','packs','.gitignore','package.json','workbench.config.example.json',...demoFiles]) {
    fs.cpSync(path.join(project,n),path.join(rootDir,n),{recursive:true});
  }
  fs.mkdirSync(source);
  fs.mkdirSync(extras);
  change('旧资料.txt','型号：AMP-100\n输出功率：80W / 8Ω RMS\n重量：1.2 kg');
  change('内部.txt','型号：AMP-100\n输出功率：80W / 4Ω RMS\n频率响应：20Hz');
  change('缺失条件.txt','型号：AMP-100\n输出功率：120W');
  change('配件说明.txt','颜色：蓝色');
  change('升级.txt','型号：AMP-100 Pro\n颜色：红色');
  const book = path.join(extras,'参数.csv');
  fs.writeFileSync(book,'型号,输出功率,产品重量\nAMP-100,100 W（8Ω，RMS）,1200 g');
  ({server,url} = await startStudioServer({rootDir,port:0,fetchImpl:async (target,opts)=>{
    sends++;
    assert.equal(target,'https://example.invalid/v1/chat/completions');
    assert.ok(!opts.body.includes('1200 g') && !opts.body.includes('test-organizer-'));
    const reply = {products:[{model:'AMP-100',facts:[{field:'重量',value:'1.2 kg',partId:1}]}]};
    return Response.json({choices:[{message:{content:JSON.stringify(reply)},finish_reason:'stop'}]});
  }}));
  await post('build',{},/输出/);
  await call('scan',{dirs:[source]},/输出/);
  saveWorkbenchConfig(rootDir,{paths:{kbDir,outputRoot},ai});
  assert.equal((await get('overview')).processed,0);
  assert.ok(!fs.existsSync(kbDir));
  assert.equal((await importAll()).added,6);
  await checkUpgrade();
  const info = await get('overview');
  assert.equal(info.processed,6);
  assert.equal(info.products,2);
  assert.equal(info.unassigned,1);
  assert.equal(info.conflicts,1);
  assert.equal((await get('products',{filter:'conflict'})).items[0].model,'AMP-100');
  const power = '输出功率 · 8Ω RMS';
  const dispute = await field(power);
  assert.equal(dispute.status,'conflict');
  assert.equal(dispute.options.length,2);
  const valid = dispute.options.find(o=>o.name==='旧资料.txt');
  assert.equal((await field('重量')).status,'pending');
  assert.equal((await field('重量')).options.length,2);
  const low = await field('输出功率 · 4Ω RMS');
  assert.equal(low.status,'pending');
  const missing = await field('输出功率');
  await decide(missing,missing.options[0].id,/阻抗/);
  await decide(dispute,low.options[0].id,/不属于/);
  await call('write',{sourceIds:[valid.partId]},/采信/);
  await browserTest();
  const refreshed = await field(power);
  await decide(refreshed,valid.id);
  await decide(refreshed,valid.id,/变更/);
  const ref = await cite(valid.id);
  assert.ok(ref.text.includes('80W') && !ref.text.includes('重量'));
  const writing = {sourceIds:[ref.id],direction:'功率条件'};
  const draft = await call('write',writing);
  assert.deepEqual(draft.audit.issues,[]);
  await decide(low,low.options[0].id);
  await cite(low.options[0].id,/内部/);
  assert.equal(sends,0);
  await post('suggest',{id:valid.docId},/授权/);
  await post('suggest',{id:valid.docId,useAI:true,modelName:'wrong'},/配置/);
  const preview = await post('suggest',{id:valid.docId,useAI:true});
  assert.equal(sends,1);
  assert.equal(preview.products[0].facts[0].partId,valid.partId);
  await post('apply',{token:preview.token});
  await post('apply',{token:preview.token},/过期/);
  assert.equal((await field('重量')).options.length,2,'相同证据不重复入档');
  const unknown = (await get('documents',{filter:'unassigned'})).items.find(d=>d.name==='配件说明.txt');
  await post('assign',{id:unknown.id,model:'AMP-100'});
  assert.equal((await field('颜色')).options[0].value,'蓝色');
  await post('assign',{id:unknown.id,model:''});
  await post('rule',{type:'filename',match:'配件说明',replacement:'AMP-100'});
  await post('rule',{type:'field',match:'颜色',replacement:'面板颜色'});
  assert.equal((await field('面板颜色')).options[0].name,'配件说明.txt');
  await post('rule',{type:'alias',match:'AMP-100 PRO',replacement:'AMP-100'});
  await post('rule',{type:'alias',match:'AMP-100',replacement:'AMP-100 PRO'},/循环/);
  assert.equal((await field('面板颜色')).status,'conflict');
  await post('rule',{type:'ignore',match:'旧资料'});
  await call('write',writing,/引文|更新|失效/);
  await call('write',{sourceIds:[valid.partId]},/暂停/);
  assert.equal((await field(power)).status,'pending');
  const rules = (await get('rules')).items;
  await post('forget',{id:rules.find(r=>r.type==='ignore').id});
  assert.equal((await field(power)).status,'conflict');
  await decide(await field(power),valid.id);
  const earlier = await cite(valid.id);
  change('更多配件说明.md','颜色：橙色');
  change('说明.txt','型号：AMP-100\n输出功率：120W / 8Ω RMS');
  assert.equal((await importAll()).added,2);
  assert.equal((await field('面板颜色')).options.length,3);
  await call('write',{sourceIds:[earlier.id]},/引文|更新/);
  assert.equal((await field(power)).status,'conflict');
  await decide(await field(power),valid.id);
  change('旧资料.txt','型号：AMP-100\n输出功率：140W / 8Ω RMS');
  await cite(valid.id,/变化/);
  assert.equal((await importAll()).changed,1);
  assert.equal((await field(power)).status,'conflict');
  assert.ok(!(await field(power)).options.some(o=>o.id===valid.id));
  await post('build',{libraryDir:'other'},/切换/);
  assert.equal(normalizeFact('尺寸','1.2 m').valueKey,normalizeFact('尺寸','1200mm').valueKey);
  assert.equal(sends,1);
  console.log('✓ 整理中心通过跨文件归档、单位与测试条件、冲突采信、四类纠错、新旧来源失效、模型授权、分批入库与试写浏览器回归');
} finally {
  if (server) await new Promise(r=>server.close(r));
  assert.equal(path.dirname(fs.realpathSync(rootDir)),parent);
  fs.rmSync(rootDir,{recursive:true,force:true,maxRetries:3});
}
