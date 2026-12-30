import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { outputId, requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { normalizeAIListing, normalizeListingFields, listingIssues } from '../core/listing-fields.mjs';
import { createListingAI } from '../core/studio/listing-ai.mjs';

const temp = fs.realpathSync(os.tmpdir());
const rootDir = fs.mkdtempSync(path.join(temp,'pmw-listing-ai-'));
const target = path.join(rootDir,'test-output');
const settings = {provider:'openai-compatible',model:'fictional-writer',apiKey:'test-only-private-key',baseUrl:'https://model.invalid/v1'};
const attributes = [{name:'颜色',value:'深灰色'},{name:'输出功率',value:'50 W RMS（4 Ω）'}];
const context = {
  name:'样品桌面音箱',brand:'虚构品牌',model:'X-70',category:'音箱',description:'适合书桌使用。',
  attributes,variants:['深灰款','浅灰款'],isKit:false,hasSavedLayout:true,
  images:[{id:'I1',role:'正面',width:800,height:800,file:'local-only.png',bytes:[1,2,3]},
    {id:'I2',role:'背面',width:800,height:400}],source:'incidentals.csv',wholesalePrice:'888888',
};
const input = {platform:'jd',context,brief:'侧重桌面使用',fingerprint:'source-v1',outputId:outputId(rootDir,target)};
const fields = {title:'虚构品牌 X-70 桌面音箱',category:'音响设备 > 音箱',description:'适合书桌使用。',attributes};
const plan = {title:'桌面音箱',subtitle:'深灰色箱体',main:['I1','I2'],detail:['I2','I1']};
const calls = [];
let answer = {fields,plan};
let elapsed = 0;
const ai = createListingAI({rootDir,now:()=>elapsed,fetchImpl:async(url,options)=>{
  const body = JSON.parse(options.body);
  calls.push({url,body});
  if (answer===null) return new Response('do not expose diagnostics',{status:503});
  const text = typeof answer==='string'?answer:JSON.stringify(answer);
  return Response.json(body.messages
    ? {choices:[{message:{content:text},finish_reason:'stop'}]}
    : {candidates:[{content:{parts:[{text}]},finishReason:'STOP'}]});
}});
const generate = (preview,extra={})=>ai.generate({...input,token:preview.token,confirmed:true,...extra});

try {
  assert.throws(()=>ai.preview(input),/输出路径/);
  requireOutputRoot({rootDir,outRootOverride:target});
  saveWorkbenchConfig(rootDir,{paths:{outputRoot:target}});
  assert.throws(()=>ai.preview(input),/文字模型/);
  saveWorkbenchConfig(rootDir,{ai:{text:settings}});
  for (const unsafe of ['客户电话','成本 100 元','https://example.invalid','file:///private','原始图.png',
      path.join(rootDir,'unsafe'),settings.apiKey,'data:image/png;base64,AAAA']) {
    assert.throws(()=>ai.preview({...input,brief:unsafe}),/敏感/);
    assert.throws(()=>ai.preview({...input,context:{...context,description:unsafe}}),/敏感/);
  }
  const stale=ai.preview(input);
  await assert.rejects(generate(stale,{confirmed:1}),/确认/);
  elapsed+=300000;
  await assert.rejects(generate(stale),/失效/);
  for (const change of [{platform:'pdd'},{brief:'changed'},{fingerprint:'source-v2'},
      {context:{...context,brand:'不同品牌'}},{outputId:'other'}]) {
    const preview=ai.preview(input);
    await assert.rejects(generate(preview,change),/变化/);
    await assert.rejects(generate(preview),/失效/);
  }
  const old=ai.preview(input);
  saveWorkbenchConfig(rootDir,{ai:{text:{apiKey:'changed-test-key'}}});
  await assert.rejects(generate(old),/变化/);
  saveWorkbenchConfig(rootDir,{ai:{text:settings}});
  assert.equal(calls.length,0);
  const page=ai.preview(input);
  assert.doesNotMatch(JSON.stringify(page),/local-only|incidentals|private-key|888888|source-v1|bytes/);
  assert.equal(page.endpoint,'https://model.invalid');
  const pending=generate(page);
  await assert.rejects(generate(page),/失效|等待/);
  const result=await pending;
  await assert.rejects(generate(page),/失效/);
  assert.deepEqual(result.plan,plan);
  assert.equal(result.fields.brand,context.brand);
  assert.equal(result.fields.model,context.model);
  assert.deepEqual(result.fields.skus,context.variants.map(name=>({name,code:'',stock:'',price:'',groupPrice:''})));
  assert.deepEqual(calls,[{url:'https://model.invalid/v1/chat/completions',body:{
    model:settings.model,messages:[{role:'system',content:page.instructions},{role:'user',content:page.prompt}],
  }}]);
  saveWorkbenchConfig(rootDir,{ai:{text:{provider:'gemini'}}});
  const kit={...input,platform:'pdd',context:{...context,isKit:true,variants:[]}};
  const kitPreview=ai.preview(kit);
  answer={fields,plan:{title:'会议扩声组合',kitLayout:'focus'}};
  const reply=await generate(kitPreview,kit);
  assert.equal(reply.plan.kitLayout,'focus');
  assert.equal(reply.fields.skus.length,1);
  assert.deepEqual(calls[1].body,{
    systemInstruction:{parts:[{text:kitPreview.instructions}]},
    contents:[{role:'user',parts:[{text:kitPreview.prompt}]}],
  });
  for (const [bad,pattern] of [
    [null,/HTTP 503/],['not JSON',/JSON/],[{fields,publish:true},/只能返回/],
    [{fields:{...fields,price:'2'}},/字段/],
    [{fields:{...fields,skus:[{name:'浅灰款',price:'10'}]}},/库存/],
    [{fields:{...fields,skus:[{name:'虚构颜色'}]}},/规格/],
    [{fields:{...fields,freight:'包邮'}},/运费/],
    [{fields:{...fields,afterSale:'无条件保修'}},/售后/],
    [{fields:{...fields,brand:'其他'}},/品牌/],
    [{fields:{...fields,attributes:[{name:'颜色',value:'绿色'}]}},/属性/],
    [{fields:{...fields,description:'全 网 第 一'}},/风险/],
    [{fields:{...fields,description:'支持蓝牙'}},/功能/],
    [{fields:{...fields,title:'客户电话'}},/内部/],
    [{fields:{...fields,title:'800 路音箱'}},/数字/],
    [{fields:{...fields,title:'50W 音箱'}},/功率/],
    [{fields:{...fields,title:'50W RMS（8Ω）'}},/数字|功率/],
    [{fields,plan:{main:['I1','I1']}},/编号/],
    [{fields,plan:{detail:['I9']}},/编号/],
    [{fields,plan:{title:'HDMI 输出'}},/功能/],
    [{fields,plan:{caption:'extra'}},/编排/],
  ]) {
    answer=bad;
    await assert.rejects(generate(ai.preview(input)),pattern);
  }
  assert.throws(()=>normalizeAIListing({...kit,rootDir,fields,plan}),/套装/);
  assert.throws(()=>normalizeAIListing({...kit,rootDir,fields,plan:{title:'X-70'}}),/型号/);
  assert.throws(()=>normalizeListingFields({title:'<script>alert(1)</script>'},'pdd'),/纯文本/);
  assert.throws(()=>normalizeListingFields({skus:Array(25).fill({})},'pdd'),/24/);
  assert.throws(()=>normalizeListingFields({skus:[{stock:1}]},'pdd'),/库存/);
  const complete={...fields,skus:[{name:'深灰款',stock:'10',price:'288.50'}]};
  const minimal=normalizeAIListing({...input,rootDir,fields:{title:'书桌音箱',category:'家电 / 音箱'}});
  assert.deepEqual(minimal.fields.attributes,attributes);
  const review=(changes,platform='jd')=>listingIssues({...complete,...changes},platform,rootDir);
  assert.deepEqual(review({}).errors,[]);
  assert.match(review({title:'',category:''}).errors.join(' '),/标题.*类目/);
  assert.match(review({skus:[{}]}).errors.join(' '),/售价.*库存/);
  assert.match(review({skus:[{price:'8.899',stock:'-1'}]}).errors.join(' '),/售价.*库存/);
  assert.match(review({skus:[...complete.skus,...complete.skus]}).errors.join(' '),/重复/);
  assert.match(review({},'pdd').errors.join(' '),/拼团价/);
  const pdd=(groupPrice)=>review({skus:[{...complete.skus[0],stock:'0',groupPrice}]},'pdd');
  assert.match(pdd('289').errors.join(' '),/低于/);
  assert.deepEqual(pdd('260').errors,[]);
  assert.match(pdd('260').warnings.join(' '),/库存/);
  const pack=path.join(rootDir,'packs','audio-hifi');
  fs.mkdirSync(pack,{recursive:true});
  fs.writeFileSync(path.join(pack,'rules.yaml'),'riskyAdWords: [本机禁词]\n');
  assert.match(review({subtitle:'本机禁词'}).errors.join(' '),/风险/);
  console.log('✓ 京东、拼多多商品字段与编排审核，内置 AI 单次确认和双协议模拟请求通过。');
} finally {
  ai.clear();
  if (path.dirname(rootDir)===temp && path.basename(rootDir).startsWith('pmw-listing-ai-')) {
    fs.rmSync(rootDir,{recursive:true,force:true,maxRetries:3});
  }
}
