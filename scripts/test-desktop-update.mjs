import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createUpdater } from '../core/update.mjs';
import { installedVersion, sha256 } from '../core/update-package.mjs';
import { currentDesktop, claimLock } from '../core/desktop-update.mjs';
import { committedLegacy, pendingLegacy, scheduleLegacyHandoff } from '../core/desktop-bridge.mjs';

const source = path.resolve(import.meta.dirname,'..');
const version = installedVersion(source);
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'pmw-desktop-update-')));
const root = path.join(work,'旧工作台');
const profile = path.join(work,'user');
fs.mkdirSync(profile);
function write(name,bytes) {
  const dest = path.join(root,name);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.writeFileSync(dest,bytes);
}

async function testHandoff() {
  const manifest = {version,files:{}};
  for (const file of ['package.json','core/studio/server.mjs','core/desktop-bridge.mjs','core/doctor.mjs','core/desktop-update.mjs','工作台.bat']) {
    const bytes = fs.readFileSync(path.join(source,file));
    write(file,bytes);
    manifest.files[file] = sha256(bytes);
  }
  write('.release-files.json',JSON.stringify(manifest));
  const history = '.workbench-updates/';
  const name = 'v2.7.0-' + Date.now() + '-AbC123';
  const record = history + name + '/';
  const lock = history+'updating.lock';
  assert.equal(pendingLegacy(root),undefined);
  write(lock,String(process.pid));
  write(record+'changes.json', JSON.stringify({from:'2.7.0',to:version,replaced:Object.keys(manifest.files)}));
  assert.equal(pendingLegacy(root,process.pid+1),undefined);
  assert.equal(pendingLegacy(root,process.pid),name);
  let scheduled;
  write(lock,String(process.ppid));
  scheduleLegacyHandoff(root,(exe,argv,opts) => {
    scheduled = { exe,argv,opts };
    return { on(){},unref(){} };
  });
  assert.equal(scheduled.exe,process.execPath);
  assert.equal(scheduled.opts.cwd,root);
  assert.equal(scheduled.argv[1],'--after-install');
  assert.equal(scheduled.argv[2],name);
  write(lock,String(process.pid));
  assert.equal(await committedLegacy(root,name,0),false);
  assert.equal(await committedLegacy(root,'../other'),false);
  write('工作台.bat','broken');
  assert.equal(pendingLegacy(root,process.pid),undefined);
  const after = committedLegacy(root,name,3000);
  fs.unlinkSync(path.join(root,lock));
  assert.equal(await committedLegacy(root,name),false);
  write(record+'installed','2.7.0');
  assert.equal(await committedLegacy(root,name),false);
  write(record+'installed',version);
  assert.equal(await after,true);
  assert.equal(await committedLegacy(root,name),true);
  assert.equal(pendingLegacy(root,process.pid),undefined);
  assert.equal(currentDesktop(root,profile),null);
  assert.throws(()=>currentDesktop(root,root),/重叠/);
  const switchLock = path.join(profile,'switch.lock');
  claimLock(switchLock);
  assert.throws(()=>claimLock(switchLock), /正在安装/);
  const launch = createUpdater(root,{workspace:root});
  await assert.rejects(launch.tools('open-desktop',{version}),/确认切换/);
  await assert.rejects(launch.tools('open-desktop',{version:'0.0.0',confirmed:true}),/确认切换/);
}

async function testRestart() {
  const next = '9.0.0';
  let fail = true, starts=0, restarts=0, installations=0;
  const plan = {workspace:root,version:next,slot:'v9.0.0-Abc123'};
  const updater = createUpdater(source,{desktop:true,workspace:root,
    fetchImpl: async () => Response.json({draft:false,prerelease:false,tag_name:'v'+next,
      assets:[{name:'product-marketing-workbench-'+next+'-desktop-win-x64.zip',state:'uploaded'}]}),
    onDesktopRestart:()=>{ restarts++; },
    stageDesktop:async (workspace,v,options)=>{
      installations++;
      assert.equal(workspace,root);
      assert.equal(v,next);
      assert.equal(options.connection.proxy,'direct');
      if (fail) throw new Error('模拟校验失败');
      return plan;
    },
    startWorker:async received=>{ assert.deepEqual(received,plan); starts++; },
  });
  async function idle() {
    for (let i=0; i<50 && ['checking','updating'].includes(updater.status().state); i++) await delay(10);
    return updater.status();
  }
  updater.check();
  assert.equal((await idle()).state,'available');
  assert.equal(installations,0);
  assert.throws(()=>updater.install('1.1.1'),{status:409});
  await assert.rejects(updater.restart(next),{status:409});
  assert.equal(updater.install(next).state,'updating');
  assert.equal((await idle()).state,'error');
  assert.equal(updater.locked(),false);
  assert.equal(restarts,0);
  fail=false;
  updater.check();
  await idle();
  updater.install(next);
  assert.throws(()=>updater.install(next),{status:409});
  assert.equal((await idle()).restartReady,true);
  await assert.rejects(updater.restart(version),{status:409});
  await updater.restart(next);
  assert.equal(updater.status().restartReady,false);
  await assert.rejects(updater.restart(next),{status:409});
  await delay(470);
  assert.deepEqual([starts,restarts,installations],[1,1,2]);
}

try {
  await testHandoff();
  await testRestart();
  console.log('✓ 桌面更新通过旧版安装事务、回滚拦截、失败重试、单次安装与重启确认。');
} finally {
  if (path.dirname(work) === fs.realpathSync(os.tmpdir()) && path.basename(work).startsWith('pmw-desktop-update-')) {
    fs.rmSync(work,{recursive:true,force:true,maxRetries:3});
  }
}
