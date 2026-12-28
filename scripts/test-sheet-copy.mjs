import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { saveWorkbenchConfig } from '../core/config.mjs';
import { createSheetCopy } from '../core/studio/sheet-copy.mjs';

const temp = fs.realpathSync(os.tmpdir());
const root = fs.mkdtempSync(path.join(temp, 'pmw-sheet-copy-'));
const calls = [];
const hero = { tag:'桌面音箱', title:'试样 AX-120 桌面音箱', description:'深灰色箱体，适合桌面摆放。' };
let answer = hero;
let clock = 0;
const copy = createSheetCopy(root, async (url, options) => {
  const body = JSON.parse(options.body);
  calls.push({ url, body });
  const text = typeof answer === 'string' ? answer : JSON.stringify(answer);
  if (answer === null) return new Response('private upstream diagnostics', { status:503 });
  return Response.json(body.messages
    ? { choices:[{ finish_reason:'stop', message:{ content:text } }] }
    : { candidates:[{ finishReason:'STOP', content:{ parts:[{ text }] } }] });
}, () => clock);

const fields = [
  { name:'型号', value:'AX-120', source:'private-workbook.xlsx!A2' },
  { name:'名称', value:'试样桌面音箱', image:'private-image.jpg' },
  { name:'颜色', value:'深灰色' },
  { name:'功率', value:'50 W RMS（4 Ω）' },
  { name:'峰值（8 Ω）', value:'160 W' },
];
const binding = 'example-selection';
const input = { fields, binding, workflowId:'pdp-generator' };
const settings = { provider:'openai-compatible', model:'example-writer', apiKey:'fictional-credential', baseUrl:'https://model.invalid/v1' };
const confirm = (ticket, extra = {}) => copy.ask({ ticket, confirmed:true, binding, ...extra });

try {
  assert.throws(() => copy.preview(input), /文字模型/);
  saveWorkbenchConfig(root, { ai:{ text:settings } });
  assert.throws(() => copy.preview({ ...input, workflowId:'constructor' }), /详情彩页/);
  assert.throws(() => copy.preview({ ...input, fields:[] }), /勾选/);
  assert.throws(() => copy.preview({ ...input, binding:'' }), /来源/);
  for (const [name, value] of [
    ['采购价','4'], ['收货地址','虚构街道'], ['备注','name@example.invalid'],
    ['备注','D:\\demo\\abc.jpg'], ['资料','https://model.invalid/file'],
    ['备注',settings.apiKey], ['图','=DISPIMG("demo")'], ['图','data:image/png;base64,demo'],
  ]) {
    assert.throws(() => copy.preview({ ...input, fields:[{ name,value }] }), /敏感/);
  }
  const initial = copy.preview(input);
  assert.equal(initial.endpoint, 'https://model.invalid');
  assert.equal(initial.model, settings.model);
  assert.match(initial.instructions, /详情彩页/);
  assert.deepEqual(JSON.parse(initial.prompt), { 产品字段:fields.map(({name,value}) => ({name,value})) });
  assert.doesNotMatch(JSON.stringify(initial), /private-|fictional-credential|example-selection/);
  await assert.rejects(confirm(initial.ticket,{ confirmed:'true' }), /确认/);
  await assert.rejects(confirm(initial.ticket,{ binding:'different-selection' }), /变化/);
  await assert.rejects(confirm(initial.ticket), /失效/);
  const stale = copy.preview(input);
  clock += 300000;
  await assert.rejects(confirm(stale.ticket), /失效/);
  const cleared = copy.preview(input);
  copy.clear();
  await assert.rejects(confirm(cleared.ticket), /失效/);
  const changed = copy.preview(input);
  saveWorkbenchConfig(root,{ ai:{ text:{ apiKey:'another-credential' } } });
  await assert.rejects(confirm(changed.ticket), /变更/);
  saveWorkbenchConfig(root,{ ai:{ text:settings } });
  assert.equal(calls.length, 0);

  const data = structuredClone(input);
  const page = copy.preview(data);
  data.fields[0].value = 'edited after preview';
  const flight = confirm(page.ticket,{ prompt:'alternate', fields:[] });
  await assert.rejects(confirm(page.ticket), /失效/);
  const result = await flight;
  assert.deepEqual(result.hero,hero);
  assert.match(result.warnings[0], /核对/);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0],{
    url:'https://model.invalid/v1/chat/completions',
    body:{ model:page.model,messages:[{ role:'system',content:page.instructions },{ role:'user',content:page.prompt }] },
  });

  saveWorkbenchConfig(root,{ ai:{ text:{ ...settings,provider:'gemini' } } });
  const shop = copy.preview({ ...input, workflowId:'ecommerce-detail' });
  assert.match(shop.instructions, /电商/);
  answer = { ...hero, description:'4Ω 负载下，RMS 输出功率为 50W。' };
  assert.deepEqual((await confirm(shop.ticket)).hero,answer);
  assert.deepEqual(calls[1].body,{
    systemInstruction:{ parts:[{ text:shop.instructions }] },
    contents:[{ role:'user',parts:[{ text:shop.prompt }] }],
  });
  answer = { ...hero, description:'8Ω 下峰值 160 W。' };
  assert.deepEqual((await confirm(copy.preview(input).ticket)).hero,answer);

  for (const [reply, pattern] of [
    ['not JSON', /JSON/],
    [{ ...hero, image:'changed.jpg' }, /只能返回/],
    [{ ...hero, action:'export' }, /只能返回/],
    [{ ...hero, params:{} }, /只能返回/],
    [{ title:'<img src=x>' }, /敏感/],
    [{ title:'客户电话' }, /敏感/],
    [{ title:'全网第一' }, /风险/],
    [{ title:'亲测音质出色' }, /风险/],
    [{ title:'支持 HDMI 和蓝牙' }, /接口/],
    [{ title:'BX-120' }, /型号/],
    [{ title:'60W RMS（4Ω）' }, /数字/],
    [{ title:'五十瓦输出' }, /数字/],
    [{ title:'50 dB' }, /数字/],
    [{ title:'输出功率 50W' }, /功率/],
    [{ title:'输出功率 50 W RMS' }, /功率/],
    [{ title:'8Ω 下输出 50 W RMS' }, /功率/],
    [{ title:'4Ω 下输出 50 W 峰值' }, /功率/],
    [null, /HTTP 503/],
  ]) {
    answer = reply;
    const { ticket } = copy.preview(input);
    await assert.rejects(confirm(ticket), pattern);
    await assert.rejects(confirm(ticket), /失效/);
  }
  const noBluetooth = copy.preview({ ...input, fields:[...fields,{ name:'蓝牙',value:'不支持' }] });
  answer = { title:'支持蓝牙' };
  await assert.rejects(confirm(noBluetooth.ticket), /选配/);
  const pack = path.join(root,'packs','audio-hifi');
  fs.mkdirSync(pack,{ recursive:true });
  fs.writeFileSync(path.join(pack,'rules.yaml'), 'riskyAdWords: [本机禁词]\n');
  answer = { title:'本机禁词' };
  await assert.rejects(confirm(copy.preview(input).ticket), /风险/);
  console.log('Sheet copy checks passed (mocked OpenAI-compatible and Gemini).');
} finally {
  copy.clear();
  if (path.dirname(root) === temp && path.basename(root).startsWith('pmw-sheet-copy-')) {
    fs.rmSync(root,{ recursive:true, force:true, maxRetries:3 });
  }
}
