import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../core/browser.mjs';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { demoFiles } from '../core/release-check.mjs';
import { assist } from '../workflows/product-table/hierarchy.mjs';

const columns = ['型号', '分类', '系列', '颜色', '尺寸', '重量', '材质', '配件'].map((name,i) =>
  ({ id:'s1c'+(i+1), name, access:'public' }));
const rows = Array.from({length:300}, (_,i) => {
  const values = ['X-'+i, '桌面收纳', '系列'+(i%3), '雾蓝', '100 × 80', '25 g', '铝合金', i%2?'':'一对"镜架"\n🌻'];
  return { id:'s1r'+(i+2), cells:Object.fromEntries(columns.map((c,j)=>[c.id,values[j]])) };
});
const table = { columns:[...columns,{id:'p',name:'采购价',sensitive:true}], rows, sourceHash:'0'.repeat(64) };
const base = { rowIds:rows.map(r=>r.id), columns:columns.map(c=>c.id) };
let calls = 0;
const run = (action, patch={}) => assist({ table, body:{...base,action,...patch}, fetchImpl:()=>{ calls++; } });
const meter = await run('estimate');
const { prompt } = await run('prompt');
const data = JSON.parse(prompt.split('\n').at(-1));
assert.equal(Buffer.byteLength(prompt),meter.bytes);
assert.ok(meter.suggestedRows>0 && meter.suggestedRows<rows.length && !meter.tooLarge);
assert.ok((await run('estimate',{rowIds:base.rowIds.slice(0,meter.suggestedRows)})).bytes<=meter.budget);
assert.deepEqual(data.columns,columns.map(c=>[c.id,c.name]));
assert.deepEqual(data.rows,rows.map(r=>[r.id,...columns.map(c=>r.cells[c.id])]));
const oldBytes = Buffer.byteLength(JSON.stringify({ columns:columns.map(({id,name})=>({id,name})), rows }));
const newBytes = Buffer.byteLength(JSON.stringify(data));
assert.ok(newBytes<oldBytes*.8);
console.log('✓ 300 行 × 8 列，资料区 UTF-8 字节 '+oldBytes+' → '+newBytes+'。');
await assert.rejects(run('estimate',{columns:['p'],access:{p:'public'}}),/公开/);
await assert.rejects(run('model'),/授权/);
const before = rows.map(r=>r.cells.s1c1);
for (const r of rows) r.cells.s1c1='产品说明'.repeat(250);
const long = await run('estimate');
assert.ok(long.tooLarge && long.suggestedRows>0);
await assert.rejects(run('model',{useAI:true}),/缩|减少/);
assert.equal(calls,0);
rows.forEach((r,i)=>{ r.cells.s1c1=before[i]; });

const { startStudioServer } = await import('../core/studio/server.mjs');
const project = path.resolve(import.meta.dirname,'..');
const parent = fs.realpathSync(os.tmpdir());
const rootDir = fs.mkdtempSync(path.join(parent,'wb-table-prompt-'));
const errors = [];
let server, browser;
try {
  for (const file of ['core/studio/public','core/studio/server.mjs','workflows','packs',
    'package.json','.gitignore','workbench.config.example.json',...demoFiles]) {
    fs.cpSync(path.join(project,file), path.join(rootDir,file),{recursive:true});
  }
  const outputRoot = requireOutputRoot({rootDir,outRootOverride:path.join(rootDir,'模拟输出')});
  saveWorkbenchConfig(rootDir,{paths:{outputRoot},ai:{text:{
    provider:'openai-compatible',model:'mock-text',apiKey:'unit-test-placeholder',baseUrl:'https://mock.invalid'
  }}});
  let authorized = false, expected;
  const start = await startStudioServer({ rootDir,port:0,autoCheck:false,fetchImpl:async (url,init)=>{
    calls++;
    const { messages } = JSON.parse(init.body);
    assert.equal(authorized,true);
    assert.equal(messages.map(m=>m.content).join('\n'),expected);
    const header = JSON.parse(expected.split('\n').find(line => line.startsWith('{"version":')));
    const input = JSON.parse(expected.split('\n').at(-1));
    header.rowPaths = Object.fromEntries(input.rows.map(([id])=>[id,['笔座']]));
    return Response.json({choices:[{message:{content:JSON.stringify(header)}}]});
  }});
  server = start.server;
  browser = await chromium.launch({executablePath:requireLocalBrowser(),headless:true});
  const page = await browser.newPage({viewport:{width:1366,height:850}});
  page.setDefaultTimeout(25000);
  page.on('pageerror', e=>errors.push(e.message));
  page.on('dialog', dialog=> dialog.message().startsWith('确认以下列允许公开引用') ||
    (authorized && dialog.message().startsWith('本次将向')) ? dialog.accept() : dialog.dismiss());
  await page.route('**/*',route=>new URL(route.request().url()).origin===start.url?route.continue():route.abort());
  const ui = selector => page.locator(selector);
  const click = selector => ui(selector).click();
  await page.goto(start.url);
  await click('[data-view=table]');
  await click('#tablePaste');
  const inputs = Array.from({length:120},(_,i)=>'T-'+i+'\t'+'桌面收纳'.repeat(72)+'\t不应发送\t成本数据');
  await ui('#tableText').fill(['型号\t用途\t备注\t采购价',...inputs].join('\n'));
  await click('#tablePasteLoad');
  await click('#tableAccess');
  for (const i of [0,1]) await ui('[data-ts-permission="'+i+'"]').selectOption('public');
  await click('#tsSaveAccess');
  await click('#tableAI');
  assert.equal(await ui('[data-ts-send]').count(),2);
  assert.equal(await ui('[data-ts-send]:checked').count(),0);
  await ui('#tsInstruction').fill('按使用场景分组，优先选出适合办公桌收纳的款式。');
  await ui('[data-ts-send]').first().check();
  await ui('[data-ts-send]').last().check();
  await ui('#tsAIFit').waitFor();
  assert.equal(await ui('#tsAISize').inputValue(),'100');
  const outArg = process.argv.indexOf('--out-root');
  let shots;
  if (outArg!==-1) {
    const output = requireOutputRoot({rootDir,outRootOverride:process.argv[outArg+1]});
    fs.mkdirSync(output,{recursive:true});
    shots = fs.mkdtempSync(path.join(output,'table-prompt-'));
    const screenshot = path.join(shots,'preview.png');
    await page.screenshot({path:screenshot,animations:'disabled'});
    console.log(screenshot);
  }
  await click('#tsAIFit');
  const n = Number(await ui('#tsAISize').inputValue());
  assert.ok(n>0 && n<100);
  await click('#tsMakePrompt');
  await ui('#tsPrompt').waitFor();
  expected = await ui('#tsPrompt').inputValue();
  assert.doesNotMatch(expected,/不应发送|采购价|成本数据|备注/);
  assert.equal(JSON.parse(expected.split('\n').at(-1)).rows.length,n);
  await click('#tsRunAI');
  assert.equal(calls,0);
  authorized = true;
  await click('#tsRunAI');
  await ui('#tsReuseAI').waitFor();
  authorized = false;
  await ui('#tsInstruction').fill('根据用户场景换个分组方式');
  await ui('#tsReuseAI').waitFor({state:'hidden'});
  await ui('#tsInstruction').fill('按使用场景分组，优先选出适合办公桌收纳的款式。');
  await ui('#tsReuseAI').waitFor();
  if (shots) await page.screenshot({path:path.join(shots,'reuse.png'),animations:'disabled'});
  await click('#tsReuseAI');
  await ui('#tsProposal').getByText('已复用本机方案',{exact:false}).waitFor();
  await click('#tsApplyAI');
  assert.equal(calls,1);
  await click('#tableAI');
  await ui('#tsAISkip').check();
  await ui('[data-ts-send]').first().check();
  await click('#tsMakePrompt');
  await ui('#tsPrompt').waitFor();
  assert.equal(JSON.parse((await ui('#tsPrompt').inputValue()).split('\n').at(-1)).rows[0][1],'T-'+n);
  await click('#tsLocalLevels');
  await ui('#tsLevelList').waitFor();
  assert.equal(calls,1);
  assert.deepEqual(errors,[]);
  console.log('✓ 公开列、精简批次、未分类筛选、本机按列分级、提示词与单次授权一致。');
} finally {
  if (browser) await browser.close();
  if (server) server.close();
  const dir = fs.realpathSync(rootDir);
  assert.equal(path.dirname(dir),parent);
  assert.ok(path.basename(dir).startsWith('wb-table-prompt-'));
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
}
