// Studio service + real local rendering and SQLite. Both remote boundaries are fakes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { outputId, requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { createListingApi } from '../core/studio/listing.mjs';
import { mixedKit } from './fixture-kit-mixed.mjs';

const appRoot = path.resolve(import.meta.dirname, '..');
const parent = fs.realpathSync(requireOutputRoot({ rootDir:appRoot, outRootOverride:os.tmpdir() }));
const tmp = fs.mkdtempSync(path.join(parent,'pmw-listing-service-'));
const openings = [], uploads = [];
let aiCalls = 0, closed = false, api;
const hold = Promise.withResolvers(), started = Promise.withResolvers();
const browser = {
  async open(platform) {
    openings.push(platform);
    return {platform, message:'测试商家窗口'};
  },
  async fill(draft) {
    uploads.push(draft);
    started.resolve();
    await hold.promise;
    return {filled:['商品标题'], skipped:['品牌'], message:'测试中，未发布'};
  },
  async close() { closed = true; },
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const answer = {
  fields:{title:'数字音频处理器', category:'音响设备', description:'音频信号处理',
    attributes:[{name:'输入通道',value:'8 路'}]},
  plan:{title:'数字音频处理器', main:['I2','I1'], detail:['I1','I2']},
};
try {
  const rootDir = prepareDesktopWorkspace({appRoot,workspace:path.join(tmp,'workspace')});
  const outputRoot = requireOutputRoot({rootDir,outRootOverride:path.join(tmp,'output')});
  const sku = 'LAB-A', folder = path.join(rootDir,'products',sku);
  const target = {outputId:outputId(rootDir,outputRoot)};
  api = createListingApi(rootDir,{
    browser,products:()=>[{id:'studio-demo'},{id:sku,title:'测试产品'}],
    fetchImpl: async (url,options) => {
      assert.equal(url,'https://model.invalid/v1/chat/completions');
      aiCalls++;
      assert.doesNotMatch(options.body,/\.jpg|\.yaml|base64|private-key|13012345678/);
      return Response.json({choices:[{message:{content:JSON.stringify(answer)},finish_reason:'stop'}]});
    },
  });
  const get = (action,data={}) => api.handle('GET',action,{...target,...data});
  const post = (action,data) => api.handle('POST',action,{...target,...data});
  await assert.rejects(get('list'),{code:'OUTPUT_PATH_REQUIRED'});
  saveWorkbenchConfig(rootDir,{paths:{outputRoot},ai:{text:{
    provider:'openai-compatible',baseUrl:'https://model.invalid/v1',apiKey:'only-test-private-key',model:'test-writer',
  }}});
  await assert.rejects(get('list',{outputId:'different'}),/输出目录/);
  assert.deepEqual((await get('list')).products,[{id:sku,title:'测试产品'}]);
  const fixture = await mixedKit();
  fs.mkdirSync(path.join(folder,'images'),{recursive:true});
  for (const [file,id] of [['front','processor'],['rear','rear']]) {
    fs.writeFileSync(path.join(folder,'images',file+'.jpg'),fixture.assets.find(asset=>asset.id===id).bytes);
  }
  const specFile = path.join(folder,'spec.yaml');
  const spec = JSON.stringify({
    meta:{brand:'测试品牌',model:sku,title:'数字音频处理器'},
    sections:[
      {type:'hero',title:'数字音频处理器',image:'front.jpg',description:'客户电话 13012345678'},
      {type:'spec_sheet',groups:[{title:'信号接口',rows:[{label:'输入通道',value:'8 路'}]}]},
    ],
  });
  fs.writeFileSync(specFile,spec);

  const request = {sku,platform:'pdd',brief:'突出信号接口'};
  const external = {...request,mode:'mcp'};
  const grant = async()=>({...external,confirmed:true,token:(await post('preview',external)).token});
  await assert.rejects(post('task',{...await grant(),brief:'另一套要求'}),/核对/);
  const approved = await grant();
  const code = await post('task',approved);
  assert.ok(code.taskId && !code.instruction.includes(sku));
  await assert.rejects(post('task',approved),/核对/);
  const preview = await post('preview',request);
  assert.equal(aiCalls,0);
  assert.doesNotMatch(JSON.stringify(preview),/13012345678|private-key|\.jpg/);
  const generate = {...request,token:preview.token,confirmed:true};
  await assert.rejects(post('generate',{...generate,confirmed:false}),/确认/);
  const initial = await post('generate',generate);
  await assert.rejects(post('generate',generate),/失效/);
  assert.equal(aiCalls,1);
  assert.equal(initial.fields.title,answer.fields.title);
  assert.equal(initial.preset,'pdd-mobile');
  assert.equal(initial.main,5);
  assert.ok(initial.detail>=2);
  assert.deepEqual(initial.plan,answer.plan);
  assert.equal(initial.status,'draft');
  assert.equal(initial.fields.skus[0].price,'');
  assert.equal(initial.fields.skus[0].stock,'');
  const ref = ({id,version})=>({id,version});
  const order = n=>Array.from({length:n},(_,i)=>i);
  const edit = (row,changes)=>({
    ...ref(row),main:order(row.main),detail:order(row.detail),
    fields:{...row.fields,skus:[{...row.fields.skus[0],...changes}]},
  });
  const image = async (row,kind,index) => (await get('image',{...ref(row),kind,index})).image;
  await assert.rejects(post('open',ref(initial)),/售价.*拼团价.*库存/);
  const invalid = await post('save',edit(initial,{price:'80',groupPrice:'90',stock:'-1'}));
  await assert.rejects(post('open',ref(invalid)),/拼团价.*库存/);
  assert.equal(openings.length,0);
  const update = edit(invalid,{price:'80.50',groupPrice:'75',stock:'15'});
  await assert.rejects(post('save',{...update,main:Array(initial.main).fill(0)}),/组图/);
  await assert.rejects(post('save',{...update,detail:[1]}),/组图/);
  const firstMain = await image(invalid,'main',0), firstDetail = await image(invalid,'detail',0);
  const ready = await post('save',{...update,main:update.main.toReversed(),detail:update.detail.toReversed()});
  assert.deepEqual(ready.errors,[]);
  assert.deepEqual(await image(ready,'main',ready.main-1),firstMain);
  assert.deepEqual(await image(ready,'detail',ready.detail-1),firstDetail);
  const {folder:manual}=await post('export',ref(ready));
  for (const [group,num,bytes] of [['主图',ready.main,firstMain],['详情',ready.detail,firstDetail]]) {
    const files=fs.readdirSync(path.join(manual,group)).sort();
    assert.equal(files.length,num);
    assert.deepEqual(fs.readFileSync(path.join(manual,group,files.at(-1))),bytes);
  }
  await assert.rejects(post('save',update),{status:409});
  await assert.rejects(image(invalid,'main',0),{status:409});
  await assert.rejects(image(ready,'main',-1));
  const ticket = async row=>({...ref(row),token:(await post('open',ref(row))).token,confirmed:true});
  const stale = await ticket(ready);
  const changed = await post('save',edit(ready,{price:'85.50'}));
  await assert.rejects(post('fill',stale),{status:409});
  await assert.rejects(post('fill',{...stale,...ref(changed)}),/重新打开/);
  const replaced = await ticket(changed);
  const file = path.join(changed.outDir,'main',fs.readdirSync(path.join(changed.outDir,'main'))[0]);
  const original = fs.readFileSync(file);
  fs.writeFileSync(file,'替换后的成品');
  await assert.rejects(post('fill',replaced),/图片已被替换/);
  fs.writeFileSync(file,original);
  await assert.rejects(post('fill',replaced),/重新打开/);
  assert.equal(uploads.length,0);

  const expired = await ticket(changed);
  const confirmed = await ticket(changed);
  assert.deepEqual(openings,['pdd','pdd','pdd','pdd']);
  await assert.rejects(post('fill',expired),/重新打开/);
  await assert.rejects(post('fill',{...confirmed,confirmed:false}),/重新打开/);
  assert.equal(uploads.length,0);
  const pending = post('fill',confirmed);
  await Promise.race([started.promise,pending.then(()=>assert.fail('未调用商家适配器'))]);
  await assert.rejects(post('fill',confirmed),/正在操作/);
  await assert.rejects(post('save',edit(changed,{stock:'20'})),/填表结束/);
  await assert.rejects(post('delete',{...ref(changed),confirmed:true}),/填表结束/);
  hold.resolve();
  const result = await pending;
  assert.equal(result.status,'awaiting_user');
  assert.deepEqual(result.skipped,['品牌']);
  await assert.rejects(post('fill',confirmed),/重新打开/);
  assert.equal(uploads.length,1);
  const [sent] = uploads;
  assert.equal(sent.platform,'pdd');
  assert.deepEqual(sent.fields.skus,[{name:sku,code:'',price:'85.50',groupPrice:'75',stock:'15'}]);
  assert.equal(sent.main.at(-1).sha256,hash(firstMain));
  assert.equal(sent.detail.at(-1).sha256,hash(firstDetail));
  for (const {path:file,sha256} of [...sent.main,...sent.detail]) {
    assert.equal(hash(fs.readFileSync(file)),sha256);
  }
  assert.equal((await get('draft',ref(changed))).status,'draft');
  await assert.rejects(post('record',{...ref(changed),goodsId:'789'}),/核对/);
  await assert.rejects(post('record',{...ref(changed),goodsId:'abc',confirmed:true}),/核对/);
  const prior = await ticket(changed);
  const recorded = await post('record',{...ref(changed),goodsId:'789',confirmed:true});
  assert.equal(recorded.status,'recorded');
  assert.equal(recorded.goodsId,'789');
  await assert.rejects(post('open',ref(recorded)),/已登记/);
  await assert.rejects(post('save',edit(recorded,{stock:'7'})),/已登记/);
  await assert.rejects(post('fill',prior),{status:409});
  await assert.rejects(post('fill',{...prior,...ref(recorded)}),/重新打开/);
  assert.equal(uploads.length,1);
  assert.equal((await get('list')).drafts[0].status,'recorded');
  await assert.rejects(post('delete',{...ref(recorded),confirmed:true}),/已登记/);
  await assert.rejects(post('delete',{id:code.taskId,version:1,confirmed:true}),{status:409});
  const copy=await post('local',request);
  const remove={...ref(copy),confirmed:true};
  await assert.rejects(post('delete',ref(copy)),/确认删除/);
  await assert.rejects(post('delete',{...remove,outputId:'different'}),/输出目录/);
  await assert.rejects(post('delete',{id:copy.id,confirmed:true}),/刷新/);
  const changes=edit(copy,{price:'80',groupPrice:'70',stock:'5'});
  changes.fields.category='音响设备';
  const revised=await post('save',changes);
  await assert.rejects(post('delete',remove),{status:409});
  const listed=(await get('list')).drafts.find(d=>d.id===copy.id);
  assert.deepEqual(ref(listed),ref(revised));
  const exported=(await post('export',ref(revised))).folder;
  const pendingTicket=await ticket(revised);
  const removeRevised={...ref(listed),confirmed:true};
  assert.deepEqual(await post('delete',removeRevised),{deleted:copy.id});
  await assert.rejects(post('delete',removeRevised),{status:409});
  await assert.rejects(get('draft',ref(revised)),{status:409});
  await assert.rejects(post('fill',pendingTicket),{status:409});
  assert.deepEqual((await get('list')).drafts.map(ref),[ref(recorded)]);
  assert.equal((await get('draft',ref(recorded))).goodsId,'789');
  assert.equal(fs.readdirSync(path.join(exported,'主图')).length,revised.main);
  assert.equal(fs.readdirSync(path.join(revised.outDir,'main')).length,revised.main);
  assert.equal(uploads.length,1);
  assert.equal(fs.readFileSync(specFile,'utf8'),spec);
  console.log('✓ 模拟内置 AI、实图与草稿、价格库存、版本冲突、调序与替换、单次授权、防重放、单条删除与人工登记后锁定。未接触真实商家。');
} finally {
  hold.resolve();
  await api?.close();
  if (path.dirname(fs.realpathSync(tmp))===parent && path.basename(tmp).startsWith('pmw-listing-service-')) {
    fs.rmSync(tmp,{recursive:true,force:true});
  }
  if (api) assert.equal(closed,true);
}
