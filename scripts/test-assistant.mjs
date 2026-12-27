import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createAssistantApi } from '../core/studio/assistant.mjs';
import { saveWorkbenchConfig, requireOutputRoot } from '../core/config.mjs';
import { withLibrary, changeDocument, commitPlan, hash } from '../workflows/kb-manager/store.mjs';

const project = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'wb-assistant-'));
const root = path.join(tmp, '测试空间');
const other = path.join(tmp, '另一个空间');
const kbDir = path.join(tmp, '知识库');
const outputRoot = requireOutputRoot({ rootDir: root, outRootOverride: path.join(tmp, '成品') });
const text = { provider: 'openai-compatible', baseUrl: 'https://model.invalid/v1/', apiKey: 'test-model-credential', model: 'text-test' };
const calls = [];
const fetchImpl = async (url, options) => {
  calls.push({ url, ...options });
  if (url.startsWith('https://generativelanguage.googleapis.com/')) {
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{text: '建议对照两种配色。'}] } }] });
  }
  return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '建议把两种配色放在一起看。[1]' } }] });
};
let now = Date.now();
const api = createAssistantApi(root, fetchImpl, () => now);
const get = (action, body) => api.handle('GET', action, body);
const post = (action, body) => api.handle('POST', action, body);
const save = (revision, item) => post('save', { revision, item });
const preview = overrides => post('preview', { question: '怎么介绍桌面配色？', scope: 'zhihu', ...overrides });
const ask = ({ticket}) => post('ask', {ticket, confirmed:true});
const writeLibrary = fn => withLibrary(root, true, fn);
function fixture(name, contents, isPublic) {
  const id = randomUUID(), sourcePath = path.join(tmp, name);
  fs.writeFileSync(sourcePath, contents);
  const stat = fs.statSync(sourcePath);
  const item = { id, sourcePath, name, digest:hash(contents), size:stat.size, modified:stat.mtimeMs, kind:'text',
    warnings:[], parts:[{ location: '第 1 段', text:contents }] };
  return writeLibrary(db => {
    commitPlan(db, { documents:[item], categories:[], questions:[], goal:'' },
      { documents:[{id,isPublic,category:'不应外发的分类',tags:['不应外发的标签']}] });
    return db.prepare('SELECT d.id docId,p.id FROM docs d JOIN parts p ON d.id=p.docId WHERE d.sourcePath=?').get(sourcePath);
  });
}

try {
  fs.mkdirSync(root);
  fs.mkdirSync(other);
  for (const file of ['workflows/registry.json','workflows/product-table/workflow.yaml',
    'workflows/pdp-generator/workflow.yaml','workflows/pdp-generator/templates']) {
    fs.cpSync(path.join(project,file),path.join(root,file),{recursive:true});
  }
  const initial = await get('state');
  assert.deepEqual(initial.items,[]);
  assert.equal(initial.aiReady,false);
  assert.deepEqual(await get('sources'),{sources:[]});
  await assert.rejects(preview(),/配置文字模型/);
  assert.ok(!fs.existsSync(path.join(root,'data')));
  const rule = { scope:'daily',kind:'style',label:'日常文风',value:'不要写亲测，不提价格', enabled:true };
  for (const item of [{scope:'table'}, {kind:'approve'}, {enabled:1}, {value:' '},
    {value:'你可以读 ' + tmp}, {value:'历史成本 15'}, {value:'API_KEY=xxx'}, {value:'用户电话 139-0000-0000'},
    {label:'客户信息'}, {kind:['style']}, {value:'自动投稿'}, {kind:'keywords', value:'A'.repeat(51)},
    {scope:'table',kind:'columns',value:'型号,内部编号', enabled:false}]) {
    await assert.rejects(save(initial.revision,{...rule,...item}));
  }
  let state = await save(initial.revision,{...rule, confirmed:true, apiKey:'must-not-store'});
  const id = state.items[0].id;
  const pref = path.join(root,'data','assistant-preferences.json');
  assert.doesNotMatch(fs.readFileSync(pref,'utf8'),/confirmed|must-not-store/);
  assert.deepEqual((await createAssistantApi(root,fetchImpl).handle('GET','state')).items,state.items);
  assert.deepEqual((await createAssistantApi(other,fetchImpl).handle('GET','state')).items,[]);
  await assert.rejects(save(initial.revision,rule),{status:409});
  state = await save(state.revision,{...rule, id, enabled:false});
  assert.equal(state.items[0].enabled,false);
  saveWorkbenchConfig(root,{ paths:{ kbDir, outputRoot }, ai:{text} });
  await assert.rejects(preview({memoryIds:[id]}),{status:409});
  state = await save(state.revision,{...rule,id});
  state = await save(state.revision,{scope:'table',kind:'columns',label:'对比',value:'型号, 颜色、型号'});
  assert.equal(state.items[1].value,'型号，颜色');
  await assert.rejects(preview({memoryIds:[state.items[1].id]}),{status:409});
  state = await save(state.revision,{scope:'pdp',kind:'template',label:'商务版',value:'catalog-clean'});
  await assert.rejects(save(state.revision,{scope:'pdp',kind:'template',label:'错误',value:'not-there'}));
  assert.doesNotMatch(JSON.stringify(state), /test-model-credential/);
  assert.equal(state.endpoint,'https://model.invalid');
  await assert.rejects(preview({question:'报价 1000 元'}),/敏感/);
  const mobile = await preview({question:'确认下手机连接音箱的文案能不能更自然，不提价格。'});
  assert.match(mobile.prompt,/手机连接/);
  await assert.rejects(preview({question:'测试 ' + text.apiKey}),/敏感/);
  await assert.rejects(preview({scope:'unknown'}));
  await assert.rejects(preview({memoryIds:[id,id]}));
  await assert.rejects(preview({sourceIds:Array.from({length:7},()=>randomUUID())}));
  const expired = await preview();
  now += 300001;
  await assert.rejects(ask(expired),{status:409});
  const visible = fixture('介绍.txt','桌面有深灰和琥珀两种配色。',true);
  const privateItem = fixture('设计草稿.txt','深灰草稿仅可内部查看。',false);
  const sensitive = fixture('对照.txt','深灰配色，采购单价 200。',true);
  const raw = fixture('样本.txt','型号：A100\n颜色：深灰\n材质：塑料',true);
  const choices = writeLibrary(db => db.prepare("SELECT id,model,field FROM org_entries WHERE partId=? AND field!=''").all(raw.id));
  assert.equal(choices.length,2);
  const all = await get('sources',{ q:'深灰' });
  assert.deepEqual(all.sources,[{id:visible.id,title:'介绍.txt',location:'第 1 段',text:'桌面有深灰和琥珀两种配色。'}]);
  await assert.rejects(preview({sourceIds:[raw.id]}),/未采信/);
  await assert.rejects(preview({sourceIds:[sensitive.id]}),/敏感/);
  await assert.rejects(preview({sourceIds:[privateItem.id]}),{status:403});
  const accepted = choices.find(c=>c.field === '颜色');
  writeLibrary(db=>db.prepare('INSERT INTO org_choices VALUES (?,?,?,?,?)')
    .run(accepted.model,accepted.field,accepted.id,randomUUID(),''));
  const fact = (await get('sources',{q:'样本'})).sources[0];
  assert.match(fact.id,/^fact:/);
  assert.doesNotMatch(fact.text,/塑料/);
  const acceptedPreview = await preview({sourceIds:[fact.id]});
  writeLibrary(db=>db.exec('DELETE FROM org_choices'));
  await assert.rejects(ask(acceptedPreview),{status:409});

  const input = { memoryIds:[id], sourceIds:[visible.id] };
  const proposal = await preview(input);
  assert.match(proposal.prompt,/深灰/);
  assert.match(proposal.prompt,/不提价格/);
  assert.ok(!proposal.prompt.includes(tmp));
  assert.doesNotMatch(proposal.prompt,/采购|草稿|目录|分类|标签|对比|商务版/);
  await assert.rejects(post('ask',{ticket:proposal.ticket,confirmed:'true'}),/确认/);
  assert.equal(calls.length,0);
  const once = ask(proposal);
  await assert.rejects(ask(proposal),{status:409});
  assert.match((await once).answer,/两种配色/);
  assert.equal(calls.length,1);
  assert.equal(calls[0].redirect,'error');
  assert.equal(calls[0].url,'https://model.invalid/v1/chat/completions');
  assert.deepEqual(JSON.parse(calls[0].body).messages.map(m=>m.content),[proposal.instructions,proposal.prompt]);
  assert.ok(!fs.readFileSync(pref,'utf8').includes('桌面配色'));

  const old = await preview(input);
  state = await post('delete',{revision:state.revision,id});
  assert.equal(state.items.length,2);
  await assert.rejects(ask(old),{status:409});
  const direct = {sourceIds:[visible.id]};
  const privatePreview = await preview(direct);
  writeLibrary(db=>changeDocument(db,'edit',{id:visible.docId,isPublic:false}));
  await assert.rejects(ask(privatePreview),{status:403});
  writeLibrary(db=>changeDocument(db,'edit',{id:visible.docId,isPublic:true}));
  const copy = await preview(direct);
  saveWorkbenchConfig(root,{paths:{kbDir:path.join(tmp,'另一库')}});
  await assert.rejects(ask(copy),{status:409});
  saveWorkbenchConfig(root,{paths:{kbDir}});
  const altered = await preview(direct);
  fs.appendFileSync(path.join(tmp,'介绍.txt'),'已修改。');
  await assert.rejects(ask(altered),{status:409});
  const swapped = await preview();
  saveWorkbenchConfig(root,{ai:{text:{...text,apiKey:'new-test-credential'}}});
  await assert.rejects(ask(swapped),{status:409});
  assert.equal(calls.length,1);
  saveWorkbenchConfig(root,{ai:{text:{...text,provider:'gemini',baseUrl:'',model:'gemini-test'}}});
  const gemini = await preview({scope:'settings'});
  assert.equal(gemini.endpoint,'https://generativelanguage.googleapis.com');
  assert.match((await ask(gemini)).answer,/建议/);
  assert.equal(calls.length,2);
  assert.equal(JSON.parse(calls[1].body).contents[0].parts[0].text,gemini.prompt);
  const cancelled = await preview({scope:'workflows'});
  api.clear();
  await assert.rejects(ask(cancelled),{status:409});
  saveWorkbenchConfig(root,{ai:{text:{...text,baseUrl:'https://model.invalid/v1/?credential=never-expose'}}});
  assert.equal((await get('state')).aiReady,false);
  assert.doesNotMatch(JSON.stringify(await get('state')),/never-expose/);
  fs.symlinkSync(path.join(root,'data'),path.join(other,'data'),'junction');
  await assert.rejects(createAssistantApi(other,fetchImpl).handle('GET','state'),/链接/);
  assert.equal(calls.length,2);
  console.log('✓ 助手已验证偏好隔离、冲突和遗忘，公开摘录、撤权与原件变更，双协议逐次授权、票据复用拦截和敏感内容检查。');
} finally {
  fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
}
