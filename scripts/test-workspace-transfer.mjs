import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { exportWorkspace, importWorkspace } from '../core/workspace-transfer.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { loadWorkflowTemplate } from '../core/registry.mjs';
import { loadWorkbenchConfig, requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { hash, withLibrary, remember, overview, setting, verifiedBytes } from '../workflows/kb-manager/store.mjs';

const appRoot = fs.realpathSync(path.resolve(import.meta.dirname,'..'));
const {values} = parseArgs({ options: { 'out-root': { type:'string' } } });
const selected = requireOutputRoot({ rootDir:appRoot, outRootOverride:values['out-root'] ?? os.tmpdir() });
fs.mkdirSync(selected,{recursive:true});
const parent = fs.realpathSync(selected);
const temp = fs.mkdtempSync(path.join(parent,'pmw-transfer-'));
const p = (...names) => path.join(temp,...names);
function add(name, value) {
  fs.mkdirSync(path.dirname(p(name)),{recursive:true});
  fs.writeFileSync(p(name), typeof value === 'string' ? value : JSON.stringify(value), {flag:'wx'});
}
const read = (root,file) => fs.readFileSync(path.join(root,file),'utf8');
const put = (file,value) => add(path.join('原空间',file),value);
try {
  const workspace = prepareDesktopWorkspace({appRoot, workspace:p('原空间')});
  const outRoot = temp;
  const transfer = () => exportWorkspace({workspace,outRoot});
  const logo = '0123456789abcdef01234567';
  const template = 'workflows/pdp-generator/templates/catalog-clean/override.css';
  const custom = { template:'catalog-clean', preset:'', logo, logoPosition:'left', logoSize:'small', flyerExtras:'usage,footer',
    imageFit:'auto', options:{ width:750, format:'png', theme:'studio-silver', maxSliceHeight:1500 } };
  const external = { ...custom, template:'stage-teal', flyerExtras:'notes', flyerOutputs:'png,html' };
  saveWorkbenchConfig(workspace,{
    paths:{ kbDir:path.join(workspace,'kb'), outputRoot:path.join(workspace,'inbox','成品') },
    ai:{ text:{apiKey:'test-secret-value', baseUrl:'test-secret-value'} },
    renderDefaults:{'pdp-generator':custom},
    mcpDesigns:{'pdp-generator':{ ...external, apiKey:'test-secret-value' }},
    unknown:'test-secret-value',
  });
  const before = read(workspace,'workbench.config.json');
  const pref = {schema:1,items:[{ id:randomUUID(), scope:'pdp', kind:'template', label:'默认', value:'catalog-clean', enabled:true }]};
  const files = {
    'products/示范型号/spec.yaml':'theme: dark-gold',
    'products/示范型号/images/音箱 #.png':'test-png',
    'products/示范型号/tables/带图.xlsx':'test-sheet',
    ['data/brand-logos/' + logo + '_示范.png']:'test-logo',
    'data/assistant-preferences.json':JSON.stringify(pref),
    ['data/table-schemas/' + randomUUID() + '.json']:'{"version":1}',
    'drafts/演示.md':'test-draft',
    'kb/原件/手册.pdf':'test-pdf',
    'inbox/演示文件.txt':'test-body',
  };
  for (const [file,contents] of Object.entries(files)) put(file,contents);
  fs.appendFileSync(path.join(workspace,template),'\n/* 自定义 */');
  for (const file of ['.env','scripts/run.js','workflows/pdp-generator/steps.mjs','.workbench-updates/old.json',
    'products/示范型号/output/长图.png','data/daily.db','data/render-history.json','inbox/成品/图片.png',
    'inbox/credentials.txt','kb/index/scratch.txt','drafts/登录.exe','inbox/.env.txt','inbox/禁用.bat']) {
    put(file,'test-secret-value');
  }
  const doc = randomUUID();
  withLibrary(workspace,true,db => {
    remember(db,'goal','虚构样本');
    remember(db,'scanDirs',['test-secret-value']);
    db.prepare('INSERT INTO docs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
      doc,path.join(workspace,'inbox/演示文件.txt'),'演示文件.txt',hash('test-body'),9,0,'txt','资料','[]',1,'[]',1,null,null,'now');
    db.prepare('INSERT INTO parts VALUES(?,?,?,?,?)').run(randomUUID(),doc,0,'首行','虚构样本文件');
    db.prepare('INSERT INTO org_sources(docId) VALUES(?)').run(doc);
    db.prepare('INSERT INTO org_rules VALUES(?,?,?,?)').run(randomUUID(),'field','颜色','色彩');
    const choice = randomUUID();
    db.prepare('INSERT INTO org_entries VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(
      choice,doc,null,'manual','M01','颜色','蓝','M01','色彩','蓝','');
    db.prepare('INSERT INTO org_choices VALUES(?,?,?,?,?)').run('M01','色彩',choice,'confirmed','已核对');
    db.prepare('INSERT INTO docs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
      randomUUID(),p('外部/保留.txt'),'保留.txt',hash('outside'),7,0,'txt','资料','[]',1,'[]',0,null,null,'now');
  });
  const originalDb = path.join(workspace,'kb/index/workbench.db');
  const dbHash = hash(fs.readFileSync(originalDb));
  assert.throws(() => exportWorkspace({workspace}),{code:'OUTPUT_PATH_REQUIRED'});
  assert.throws(() => exportWorkspace({workspace,outRoot:workspace}),/来源文件夹/);
  const backup = transfer();
  assert.equal(hash(fs.readFileSync(originalDb)),dbHash);
  assert.equal(read(workspace,'workbench.config.json'),before);
  const manifest = path.join(backup,'工作台迁移清单.json');
  const list = JSON.parse(fs.readFileSync(manifest,'utf8'));
  for (const {name} of list.files) {
    assert.ok(!read(backup,name).includes('test-secret-value'),name);
    assert.ok(!read(backup,name).includes(JSON.stringify(workspace).slice(1,-1)),name);
    assert.ok(!/\.(exe|bat|js|mjs|db|dll)$/i.test(name));
  }
  assert.throws(() => importWorkspace({backup}),{code:'OUTPUT_PATH_REQUIRED'});
  const restore = () => importWorkspace({backup,outRoot});
  const dest = restore();
  assert.notEqual(dest,restore());
  assert.equal(prepareDesktopWorkspace({appRoot,workspace:dest}),dest);
  for (const [file,contents] of Object.entries(files)) assert.equal(read(dest,file),contents);
  assert.match(read(dest,template),/自定义/);
  const {config} = loadWorkbenchConfig(dest);
  assert.deepEqual(config.renderDefaults['pdp-generator'],custom);
  assert.deepEqual(config.mcpDesigns['pdp-generator'],external);
  assert.equal(loadWorkflowTemplate(dest,'pdp-generator',config.mcpDesigns['pdp-generator'].template).layout,'stage-teal');
  assert.equal(config.ai.text.apiKey,'');
  assert.throws(() => requireOutputRoot({rootDir:dest}),{code:'OUTPUT_PATH_REQUIRED'});
  withLibrary(dest,false,db => {
    const summary = overview(db);
    assert.equal(summary.total,2);
    assert.equal(summary.publicCount,0);
    assert.equal(summary.goal,'虚构样本');
    assert.deepEqual(setting(db,'scanDirs',[]),[]);
    assert.equal(db.prepare("SELECT count(*) n FROM part_search WHERE part_search MATCH '虚构样本'").get().n,1);
    assert.equal(db.prepare('SELECT replacement FROM org_rules').get().replacement,'色彩');
    assert.equal(db.prepare('SELECT note FROM org_choices').get().note,'已核对');
    assert.equal(verifiedBytes(db.prepare('SELECT * FROM docs WHERE id=?').get(doc)).toString(),'test-body');
    const outside = db.prepare('SELECT * FROM docs WHERE id<>?').get(doc);
    assert.ok(outside.sourcePath.startsWith(path.join(dest,'kb','.unlinked')));
    assert.throws(()=>verifiedBytes(outside),/原文件/);
  });
  const saved = fs.readdirSync(temp);
  for (const name of ['../unsafe.txt','workbench.config.json','core/desktop.mjs','products/sku/images/f.png:other',
    'data/BRAND-LOGOS/../../unsafe.png','kb/index/workbench.db','inbox/con.txt','drafts/password.txt']) {
    fs.writeFileSync(manifest, JSON.stringify({...list, files:[...list.files,{name}]}));
    assert.throws(restore,/清单|相对路径/);
    assert.deepEqual(fs.readdirSync(temp),saved);
  }
  fs.writeFileSync(manifest, JSON.stringify(list));
  fs.appendFileSync(path.join(backup,template),'tamper');
  assert.throws(restore,/校验失败/);
  fs.writeFileSync(path.join(backup,template),read(workspace,template));
  assert.deepEqual(fs.readdirSync(temp),saved);
  assert.equal(read(workspace,'workbench.config.json'),before);
  put('kb/index/workbench.db-journal','busy');
  assert.throws(transfer,/正常关闭/);
  fs.unlinkSync(p('原空间/kb/index/workbench.db-journal'));
  put('inbox/误放.txt','test-secret-value');
  assert.throws(transfer,/模型密钥/);
  fs.unlinkSync(p('原空间/inbox/误放.txt'));
  add('外部/保留.txt','test-secret-value');
  fs.linkSync(p('外部/保留.txt'),p('原空间/inbox/链接.txt'));
  assert.throws(transfer,/链接/);
  fs.unlinkSync(p('原空间/inbox/链接.txt'));
  fs.symlinkSync(p('外部'),p('原空间/inbox/跳转'),'junction');
  assert.throws(transfer,/链接/);
  assert.throws(()=>exportWorkspace({workspace:p('原空间/inbox/跳转'),outRoot}),/链接/);
  assert.equal(read(p('外部'),'保留.txt'),'test-secret-value');
  fs.unlinkSync(p('原空间/inbox/跳转'));
  add('旧版/package.json',{name:'product-marketing-workbench'});
  add('旧版/workflows/registry.json',{workflows:[]});
  add('旧版/workbench.config.json',{paths:{productsDir:p('外部'),kbDir:p('外部')}});
  add('旧版/工作台.bat','test-secret-value');
  const legacy = exportWorkspace({workspace:p('旧版'),outRoot});
  assert.deepEqual(JSON.parse(read(legacy,'工作台迁移清单.json')).files.map(f=>f.name),['design.json','workflows/registry.json']);
  console.log('工作空间迁移通过独立导入、资料和索引复核、目录隔离、凭据过滤、校验失败与链接保护。');
} finally {
  if (path.dirname(temp) === parent && fs.realpathSync(temp) === temp && !values['out-root']) {
    fs.rmSync(temp,{recursive:true,force:true});
  }
}
