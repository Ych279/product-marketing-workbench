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
  async function connect() {
    const child = spawn(config.command,config.args,options);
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
      assert.ok(init.serverInfo.name);
      const listed = await request(2,'tools/list',{});
      assert.ok(listed.tools.some(tool=>tool.name === 'workbench_status'));
      const status = await request(3,'tools/call',{name:'workbench_status',arguments:{}});
      assert.equal(status.isError,false);
      const data = JSON.parse(status.content[0].text);
      assert.equal(data.rootDir,workspace);
      assert.equal(data.outputRoot,fs.existsSync(sentinel) ? outputRoot : null);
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
