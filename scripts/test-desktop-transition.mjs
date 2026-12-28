// Run only on locally built release artifacts. Every writable path, including
// the two test profiles and the Windows shortcuts, belongs to this test run.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { requireOutputRoot } from '../core/config.mjs';
import { committedLegacy, pendingLegacy } from '../core/desktop-bridge.mjs';
import { linkLauncher } from '../core/desktop-shortcuts.mjs';
import { activateDesktop, currentDesktop, prepareDesktop } from '../core/desktop-update.mjs';
import { readReleaseArchive } from '../core/update-archive.mjs';
import { installedVersion, sha256, verifyPackage } from '../core/update-package.mjs';
import { packageInfo } from '../core/update-source.mjs';

const source = path.resolve(import.meta.dirname, '..');
const version = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname,'../package.json'),'utf8')).version;
const oldVersion = '2.7.0';
const oldHash = 'ba946e7f219c5b4eb77f61efc33d9f9422aa6de831bebf941d0e7f489ad6a136';
const { values } = parseArgs({ options: {
  'out-root': { type: 'string' }, zip: { type: 'string' }, old: { type: 'string' }, bridge: { type: 'string' },
} });
const read = file => fs.readFileSync(file);
const json = file => JSON.parse(read(file));
const load = (dir, relative) => import(pathToFileURL(path.join(dir, relative)).href);
const write = (file, contents) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents, { flag:'wx' });
};

function mockRelease() {
  const { name, url, digestUrl } = packageInfo(version);
  const desktopName = name.replace('-windows.zip', '-desktop-win-x64.zip');
  const assets = [], bodies = new Map();
  function add(filename, remote, local) {
    const bytes = read(local);
    assets.push({ name:filename, state:'uploaded', browser_download_url:remote,
      digest:'sha256:' + sha256(bytes), size:bytes.length });
    bodies.set(remote,bytes);
  }
  add(desktopName,url.replace(name,desktopName),values.zip);
  if (values.bridge) add(name,url,values.bridge);
  return async address => {
    if (address === digestUrl || address === digestUrl.replace('/tags/v' + version, '/latest')) {
      return Response.json({ tag_name:'v' + version, prerelease:false, draft:false, assets });
    }
    assert.ok(bodies.has(address), '出现意外下载地址');
    return new Response(bodies.get(address));
  };
}

async function oldWorkspace(temp, workspace) {
  const bytes = read(values.old);
  // Only import the pinned v2.7.0 release, never a user's modified files.
  assert.equal(sha256(bytes),oldHash,'请使用原始 v2.7.0 Windows 正式包');
  const files = readReleaseArchive(bytes,oldVersion);
  verifyPackage(files,oldVersion);
  for (const [name, data] of files) write(path.join(workspace, name), data);
  assert.equal(installedVersion(workspace),oldVersion);
  if (values.bridge) {
    execFileSync(process.env.ComSpec, ['/d','/c','npm.cmd','ci','--offline','--include=optional',
      '--ignore-scripts','--no-audit','--no-fund','--no-bin-links','--logs-max=0'],
    { cwd:workspace, windowsHide:true, timeout:120000, stdio:'pipe' });
  }
  const outputRoot = path.join(temp, '已选输出');
  const kbDir = path.join(temp, '已有知识库');
  const renderDefaults = {};
  const keep = new Map();
  const remember = file => keep.set(file,sha256(read(file)));
  for (const [workflow, original, id] of [['pdp-generator','catalog-clean','personal-sheet'],
    ['ecommerce-detail','ecom-clean-light','personal-store']]) {
    const templates = path.join(workspace,'workflows',workflow,'templates');
    const registry = path.join(templates,'registry.json');
    const catalog = json(registry);
    catalog.templates.push({ id,dir:id,enabled:true });
    fs.writeFileSync(registry,JSON.stringify(catalog,null,2));
    remember(registry);
    const css = path.join(templates,id,'override.css');
    const template = path.join(templates,id,'template.yaml');
    write(css,'/* 虚构的自建模板 ' + id + ' */');
    write(template,read(path.join(templates,original,'template.yaml')).toString().replace('id: ' + original,'id: ' + id));
    remember(css);
    remember(template);
    renderDefaults[workflow] = { template:id, options:{width:750,format:'png'} };
  }
  const file = path.join(workspace,'workbench.config.json');
  write(file,JSON.stringify({ paths:{outputRoot,kbDir}, renderDefaults }));
  remember(file);
  const output = path.join(outputRoot,'历史成品.txt');
  write(output,'虚构成品');
  remember(output);
  const sourcePath = path.join(workspace,'inbox','资料.md');
  const text = '虚构产品的面板采用琥珀色。';
  write(sourcePath,text);
  remember(sourcePath);
  const stat = fs.statSync(sourcePath);
  const doc = { id:'mock', sourcePath, name:path.basename(sourcePath), kind:'text', digest:sha256(read(sourcePath)),
    size:stat.size, modified:stat.mtimeMs, warnings:[], parts:[{ location:'第一段',text }] };
  const store = await load(workspace,'workflows/kb-manager/store.mjs');
  store.withLibrary(workspace,true,db => {
    const plan = { documents:[doc], categories:['已整理'] };
    const result = store.commitPlan(db,plan,{ documents:[{ id:'mock', category:'已整理', isPublic:false }] });
    assert.equal(result.imported,1);
  });
  remember(path.join(kbDir,'index','workbench.db'));
  return { outputRoot,kbDir,renderDefaults,keep };
}

async function oldUpdater(workspace,fetchImpl) {
  const { createUpdater } = await load(workspace,'core/update.mjs');
  const updater = createUpdater(workspace,{fetchImpl});
  assert.equal(updater.status().mode,'zip');
  let transaction;
  async function wait(expected) {
    for (let i = 0; i < 4800; ++i) {
      const { state,message } = updater.status();
      if (state === expected) return;
      assert.notEqual(state,'error',message);
      if (!transaction && state === 'updating' && installedVersion(workspace) === version) {
        transaction = pendingLegacy(workspace,process.pid);
      }
      await delay(25);
    }
    assert.fail('旧版更新器等待超时 ' + expected);
  }
  updater.check();
  await wait('available');
  updater.install(version);
  await wait('updated');
  assert.equal(installedVersion(workspace),version);
  assert.ok(transaction,'未识别到实际 v2.7.0 更新事务');
  assert.equal(await committedLegacy(workspace,transaction,0),true);
  console.log('✓ 原版 v2.7.0 更新器已从模拟发布页下载、校验并安装新版 Windows ZIP，已核对真实更新事务及完成标记。');
}

// Reopen the same workspace through the installed runtime. A file comparison
// alone cannot prove that the new program actually uses the retained database.
async function inspect(executable,workspace,{outputRoot,kbDir,renderDefaults}) {
  const program = path.dirname(executable);
  const child = spawn(path.join(program,'runtime','node.exe'),['core/desktop.mjs','--no-update-check'],{
    cwd:path.join(program,'app'), env:{...process.env,PMW_DESKTOP_WORKSPACE:workspace},
    windowsHide:true, timeout:45000, stdio:['pipe','pipe','inherit'],
  });
  const done = once(child,'close');
  try {
    const lines = createInterface({input:child.stdout});
    const first = await Promise.race([once(lines,'line').then(([line])=>line),done.then(()=>'')]);
    if (!/^READY [0-9]+ [0-9a-f]{64}$/.test(first)) throw new Error('安装后的内置服务未就绪。');
    const [,port,key] = first.split(' ');
    async function get(name) {
      const response = await fetch('http://127.0.0.1:' + port + '/api/' + name,
        { headers:{'x-pmw-session':key}, redirect:'error', signal:AbortSignal.timeout(15000) });
      assert.equal(response.status,200,name);
      return response.json();
    }
    const state = await get('state');
    assert.deepEqual(state.desktop,{workspace,appVersion:version});
    assert.deepEqual(state.config.renderDefaults,renderDefaults);
    assert.ok(state.templates.some(t => t.id === 'personal-sheet'));
    assert.ok(state.ecomTemplates.some(t => t.id === 'personal-store'));
    const kb = await get('kb/state');
    assert.equal(kb.kbDir,kbDir);
    assert.equal(kb.outputRoot,outputRoot);
    const docs = await get('kb/search?q=' + encodeURIComponent('琥珀色'));
    assert.equal(docs.total,1);
    assert.equal(docs.items[0].isPublic,false);
    assert.equal(docs.items[0].stale,false);
    assert.match(docs.items[0].preview,/琥珀色/);
  } finally {
    child.stdin.end();
    await done;
  }
}

async function run(temp) {
  const mkdir = name => { const file = path.join(temp,name); fs.mkdirSync(file); return file; };
  const profile = mkdir('profile');
  const desktopDir = mkdir('测试桌面');
  const workspace = mkdir('旧版 工作台');
  const fetchImpl = mockRelease();
  const saved = await oldWorkspace(temp,workspace);
  const shortcut = linkLauncher({workspace,desktopDir,backupDir:mkdir('初始备份')}).path;
  const original = read(shortcut);
  function unchanged() {
    for (const [file,digest] of saved.keep) assert.equal(sha256(read(file)),digest,file);
  }
  if (values.bridge) await oldUpdater(workspace,fetchImpl);
  unchanged();
  const plan = await prepareDesktop(workspace,version,{profile,fetchImpl});
  assert.equal(currentDesktop(workspace,profile),null);
  await assert.rejects(activateDesktop(plan,{profile,desktopDir,launch(exe,dir) {
    assert.equal(dir,workspace);
    assert.ok(fs.existsSync(exe));
    assert.notDeepEqual(read(shortcut),original);
    assert.equal(currentDesktop(workspace,profile),null);
    throw new Error('模拟启动失败');
  }}),/模拟启动失败/);
  assert.deepEqual(read(shortcut),original);
  assert.equal(currentDesktop(workspace,profile),null);
  unchanged();
  const smokeDir = fs.mkdtempSync(path.join(temp,'.pmw-smoke-'));
  const active = await activateDesktop(plan,{profile,desktopDir,smokeDir});
  assert.equal(currentDesktop(workspace,profile).executable,active.executable);
  assert.equal(fs.readFileSync(path.join(smokeDir,'workspace.txt'),'utf8'),workspace);
  assert.equal(active.shortcut,shortcut);
  assert.notDeepEqual(read(shortcut),original);
  assert.deepEqual(fs.readdirSync(desktopDir),[path.basename(shortcut)]);
  for (const [file,digest] of saved.keep) {
    const rel = path.relative(workspace,file);
    if (rel.startsWith('workflows' + path.sep) || rel === 'workbench.config.json') {
      assert.equal(sha256(read(path.join(active.backup,'settings',rel))),digest,rel);
    }
  }
  await assert.rejects(prepareDesktop(workspace,version,{profile,fetchImpl:assert.fail}),/相同或更新/);
  await inspect(active.executable,workspace,saved);
  unchanged();
}

try {
  const selected = requireOutputRoot({rootDir:source,outRootOverride:values['out-root']});
  if (!values.old || !values.zip) throw new Error('请指定 --old 2.7.0-windows.zip 和 --zip 新版桌面包。');
  // The original updater runs the new doctor after swapping files. Do not
  // start a second, unsandboxed handoff while testing the individual phases.
  process.env.PMW_NO_DESKTOP_HANDOFF = '1';
  fs.mkdirSync(selected,{recursive:true});
  const base = fs.realpathSync(selected);
  const temp = fs.mkdtempSync(path.join(base,'.pmw-migrate-'));
  try { await run(temp); }
  finally {
    // READY arrives before the host exits. Let WebView2 release its files.
    if (fs.readdirSync(temp).some(name => name.startsWith('.pmw-smoke-'))) await delay(2200);
    if (path.dirname(fs.realpathSync(temp)) === base && path.basename(temp).startsWith('.pmw-migrate-')) {
      await fs.promises.rm(temp,{recursive:true,force:true,maxRetries:8,retryDelay:300});
    }
  }
  console.log('✓ 已验证真实桌面窗口就绪、原工作空间接入、快捷方式切换及失败回滚，两个自建模板、默认选项、输出目录、旧文件和 SQLite 原文检索均保留。');
} catch (error) {
  console.error(error.message);
  process.exitCode = error.code === 'OUTPUT_PATH_REQUIRED' ? 2 : 1;
}
