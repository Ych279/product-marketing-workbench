// Exercise the actual Windows selector, local repair payload and MCP pipes.
// The launcher's --self-test checks the chosen EXE without opening a window.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { requireOutputRoot } from '../core/config.mjs';
import { desktopHome, installedMcp, installEntries } from '../core/desktop-entries.mjs';
import { prepareDesktop } from '../core/desktop-update.mjs';
import { installedVersion, sha256 } from '../core/update-package.mjs';
import { compareVersions } from '../core/update-source.mjs';

const rootDir = path.resolve(import.meta.dirname,'..');
const version = installedVersion(rootDir);
const { values } = parseArgs({ options: { 'out-root': {type:'string'}, zip: {type:'string'} } });

async function run(base) {
  const profile = path.join(base,'profile');
  const workspace = path.join(base,'试听 空间');
  const sentinel = path.join(workspace,'workbench.config.json');
  const outputRoot = path.join(base,'虚构成品');
  for (const folder of [profile,workspace,outputRoot]) fs.mkdirSync(folder);
  const localArchive = fs.readFileSync(values.zip);
  const { home, pointer } = desktopHome(workspace,profile);
  const first = await prepareDesktop(workspace,version,{profile,localArchive});
  const folder = path.join(home,first.slot);
  const executable = path.join(folder,'工作台.exe');
  const { launcher } = installEntries(home,executable);
  const select = slot => fs.writeFileSync(pointer,JSON.stringify({slot,version}));
  select(first.slot);
  const config = installedMcp(workspace,path.join(folder,'app'),profile);
  assert.deepEqual(config,{command:path.join(home,'MCP.exe'),args:['--workspace',workspace]});
  const env = { ...process.env, LOCALAPPDATA:profile, NODE_OPTIONS:'--require invalid-module', PMW_DESKTOP_WORKSPACE:base };
  const options = { cwd:base, windowsHide:true, timeout:30000, env };
  const temporary = () => fs.mkdtempSync(path.join(base,'.pmw-smoke-'));
  function check(ok) {
    const result = spawnSync(launcher,[...config.args,'--self-test',temporary()],options);
    if (result.error) throw result.error;
    assert.equal(result.status,ok ? 0 : 1,'固定入口预检或修复结果不正确');
  }
  function blocked(args = config.args) {
    const result = spawnSync(config.command,args,options);
    if (result.error) throw result.error;
    assert.equal(result.status,1);
    assert.equal(result.stdout.length,0);
  }
  async function connect(scope) {
    const args = scope ? [...config.args,'--scope',scope] : config.args;
    const child = spawn(config.command,args,options);
    const close = once(child,'close');
    const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
    try {
      async function request(id,method,params) {
        child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params}) + '\n');
        const {value} = await lines.next();
        assert.ok(value,'未收到 MCP 回复');
        const response = JSON.parse(value);
        assert.equal(response.id,id);
        assert.equal(response.error,undefined);
        return response.result;
      }
      const init = await request(1,'initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'test',version:'1'}});
      assert.equal(init.serverInfo.name,'product-marketing-workbench' + (scope ? '-' + scope : ''));
      const listed = await request(2,'tools/list',{});
      const tools = new Set(listed.tools.map(tool=>tool.name));
      assert.ok(tools.has('workbench_status'));
      assert.equal(tools.has('workbench_run_pdp'),scope !== 'ecommerce');
      assert.equal(tools.has('workbench_run_ecommerce'),scope !== 'flyer');
      assert.equal(tools.has('workbench_set_output_root'),!scope);
      if (scope) {
        assert.ok(!tools.has('workbench_prepare_listing') && !tools.has('workbench_new_sku'));
        assert.ok(![...tools].some(name=>name.startsWith('workbench_table_')));
      }
      const status = await request(3,'tools/call',{name:'workbench_status',arguments:{}});
      assert.equal(status.isError,false);
      const data = JSON.parse(status.content[0].text);
      assert.equal(data.rootDir,workspace);
      assert.equal(data.outputRoot,fs.existsSync(sentinel) ? outputRoot : null);
      if (scope) {
        const denied = await request(4,'tools/call',{name:'workbench_set_output_root',arguments:{}});
        assert.equal(denied.isError,true);
        assert.equal(JSON.parse(denied.content[0].text).code,'MCP_SCOPE_DENIED');
      }
      child.stdin.end();
      assert.deepEqual(await close,[0,null]);
    } finally {
      if (child.exitCode === null && !child.killed) child.kill();
    }
  }
  check(true);
  await connect();
  const settings = JSON.stringify({paths:{outputRoot}});
  fs.writeFileSync(sentinel,settings,{flag:'wx'});
  blocked(['--workspace',outputRoot]);
  console.log('✓ 固定 MCP 入口、中文目录、启动环境、连续请求与关闭通过。');

  function invalid(command,args) {
    const result = spawnSync(command,args,options);
    if (result.error) throw result.error;
    assert.equal(result.status,2);
    assert.equal(result.stdout.length,0);
  }
  invalid(launcher,[...config.args,'--scope','design']);
  invalid(config.command,['--scope','design',...config.args]);
  for (const args of [['--scope'],['--scope',''],['--scope','full'],['--scope','FLYER'],
    ['--scope','design --extra'],['--scope','flyer','--scope','ecommerce'],['--self-test','design']]) {
    invalid(config.command,[...config.args,...args]);
  }
  // v3.10.0 and earlier hosts reject the extra argument pair with code 2.
  // Keep their original ZIP tests usable while requiring every new release to implement scopes.
  const legacy = compareVersions(version,'3.10.0') <= 0 &&
    spawnSync(config.command,[...config.args,'--scope','design'],options).status === 2;
  if (!legacy) {
    for (const scope of ['design','flyer','ecommerce']) await connect(scope);
    blocked(['--workspace',outputRoot,'--scope','flyer']);
    console.log('✓ 专用 MCP 三种范围、固定工作空间和非法参数拒绝通过。');
  }

  const dll = path.join(folder,'Microsoft.Web.WebView2.WinForms.dll');
  const core = path.join(folder,'Microsoft.Web.WebView2.Core.dll');
  const mcp = path.join(folder,'app/core/mcp/server.mjs');
  const hash = file => sha256(fs.readFileSync(file));
  const dllHash = hash(dll), coreHash = hash(core), mcpHash = hash(mcp);
  fs.renameSync(dll,dll + '.missing');
  fs.writeFileSync(core,'模拟损坏');
  await connect(); // MCP operates independently of the broken WebView controls.
  fs.writeFileSync(mcp,'模拟损坏');
  blocked();
  if (!legacy) blocked([...config.args,'--scope','design']);
  assert.equal(fs.existsSync(dll),false,'MCP 不应自行修复或启动窗口');
  const smoke = temporary();
  const missing = spawnSync(executable,['--self-test',smoke],options);
  if (missing.error) throw missing.error;
  assert.equal(missing.status,1);
  assert.match(fs.readFileSync(path.join(smoke,'error.txt'),'utf8'),/缺少 Microsoft.Web.WebView2.WinForms.dll/);
  const archive = path.join(folder,'repair.zip');
  fs.appendFileSync(archive,'损坏');
  check(false);
  assert.equal(fs.existsSync(dll),false,'不得从受损修复包提取任何组件');
  fs.writeFileSync(archive,localArchive);
  check(true);
  assert.equal(hash(dll),dllHash);
  assert.equal(hash(core),coreHash);
  assert.equal(hash(mcp),mcpHash);
  await connect();
  console.log('✓ 直接启动缺件提示、损坏缓存拒绝、离线恢复缺失与损坏的 DLL 通过。');

  const next = await prepareDesktop(workspace,version,{profile,localArchive});
  assert.notEqual(next.slot,first.slot);
  select(next.slot);
  fs.writeFileSync(dll,'旧版本故障');
  check(true);
  assert.equal(fs.readFileSync(dll,'utf8'),'旧版本故障');
  await connect();
  if (!legacy) await connect('ecommerce');
  const redirected = 'v' + version + '-Link01';
  fs.symlinkSync(path.join(home,next.slot),path.join(home,redirected),'junction');
  for (const slot of [redirected,'../' + next.slot,'v3.4.0-abcdef']) {
    select(slot);
    check(false);
    blocked();
  }
  select(next.slot);
  const target = path.join(home,next.slot,'WebView2Loader.dll');
  fs.linkSync(target,path.join(base,'reference.dll'));
  check(false);
  assert.equal(fs.readFileSync(sentinel,'utf8'),settings);
  console.log('✓ 固定入口跟随新版本目录，错误版本、目录越界、联接点与多链接文件拒绝通过。');
}

try {
  const dest = requireOutputRoot({rootDir,outRootOverride:values['out-root']});
  if (!values.zip || process.platform !== 'win32') throw new Error('请在 Windows 上指定 --zip 桌面版安装档案。');
  fs.mkdirSync(dest,{recursive:true});
  const base = fs.realpathSync(dest);
  const temp = fs.mkdtempSync(path.join(base,'.stable-'));
  try { await run(temp); }
  finally {
    if (path.dirname(fs.realpathSync(temp)) === base && path.basename(temp).startsWith('.stable-')) {
      fs.rmSync(temp,{recursive:true,force:true,maxRetries:4});
    }
  }
} catch (error) {
  console.error(error);
  process.exitCode = error.code === 'OUTPUT_PATH_REQUIRED' ? 2 : 1;
}
