import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { startStudioServer } from '../core/studio/server.mjs';

const appRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pmw-session-'));
const workspace = path.join(tmp,'personal');
const next = '3.99.99';
const asset = { name: 'product-marketing-workbench-' + next + '-desktop-win-x64.zip', state: 'uploaded' };
const desktopSession = randomBytes(32).toString('hex');
const headers = { 'x-pmw-session': desktopSession, 'content-type':'application/json' };

async function checkUpdate() {
  const rootDir = prepareDesktopWorkspace({ appRoot,workspace });
  let count = 0;
  const fetchImpl = async (url, opts) => {
    count++;
    assert.equal(url, 'https://api.github.com/repos/Ych279/product-marketing-workbench/releases/latest');
    assert.equal(opts.body,undefined);
    assert.ok(!JSON.stringify(opts).includes(desktopSession));
    if (count === 3) throw new Error('offline');
    if (count === 4) throw new Error('timeout', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } });
    return Response.json({
      draft:false, prerelease:false, tag_name:'v' + next, html_url:'https://example.invalid/',
      assets:count === 1 || count === 5 ? [asset] : [],
    });
  };
  const { server,url } = await startStudioServer({ rootDir,desktopSession,fetchImpl,port:0,autoCheck:true });
  try {
    const post = name => fetch(url+'/api/'+name,{method:'POST',headers,body:'{}'});
    const state = async () => {
      for (let i=0; i<80; ++i) {
        const value = await (await fetch(url + '/api/update/status',{headers})).json();
        if (value.state !== 'checking') return value;
        await delay(10);
      }
      throw Error('等待更新超时');
    };
    const status = await state();
    assert.equal(count,1);
    assert.equal(status.mode,'desktop');
    assert.equal(status.state,'available');
    assert.equal(status.releaseUrl,'https://github.com/Ych279/product-marketing-workbench/releases/tag/v'+next);
    for(const action of ['install','install-local','preview']) {
      assert.equal((await post('update/'+action)).status,409);
    }
    const diagnosed = await post('update/diagnose');
    assert.equal(diagnosed.status,200);
    assert.equal((await diagnosed.json()).connection.proxy,'direct');
    assert.equal((await state()).state,'error');
    await post('update/check');
    assert.equal((await state()).state,'error');
    assert.equal((await fetch(url+'/api/state',{headers})).status,200);
    await post('update/check');
    assert.equal((await state()).state,'available');
    assert.equal(count,5);
    assert.equal((await fetch(url+'/api/state',{headers:{...headers,origin:'https://example.invalid'}})).status,403);
    assert.equal((await fetch(url+'/app.js')).status,403);
    const denied = await fetch(url+'/api/fs/mkdir',{method:'POST',headers,body:JSON.stringify({parent:appRoot,name:'core'})});
    assert.equal(denied.status,400);
    assert.equal(server.canClose(),true);
  } finally { server.close(); }
}

async function lifecycle(command) {
  const child = spawn(process.execPath,['core/desktop.mjs','--no-update-check'],{
    cwd:appRoot, env:{...process.env,PMW_DESKTOP_WORKSPACE:workspace},windowsHide:true,stdio:['pipe','pipe','inherit'],
  });
  const closed = once(child,'close');
  const deadline = setTimeout(()=>child.kill(),20000);
  try {
    const output = createInterface({input:child.stdout});
    const line = await Promise.race([once(output,'line').then(record=>record[0]),closed.then(()=>null)]);
    const parsed = /^READY (\d+) ([a-f0-9]{64})$/.exec(line);
    assert.ok(parsed,'桌面服务未就绪');
    const url='http://127.0.0.1:'+parsed[1];
    const sessionHeaders = { 'x-pmw-session':parsed[2] };
    const response=await fetch(url + '/api/state',{headers:sessionHeaders});
    assert.equal(response.status,200);
    assert.ok(!(await response.text()).includes(parsed[2]));
    assert.equal((await fetch(url,{headers})).status,403);
    if (command) child.stdin.write('CLOSE\n');
    else child.stdin.end();
    assert.deepEqual(await closed,[0,null]);
    await assert.rejects(fetch(url,{headers:sessionHeaders,signal:AbortSignal.timeout(1000)}));
    return parsed[2];
  } finally {
    clearTimeout(deadline);
    if (child.exitCode === null && !child.killed) child.kill();
  }
}
try {
  await checkUpdate();
  assert.ok(await lifecycle(true) !== await lifecycle(false));
  console.log('✓ 桌面启动联网检查、断网降级、更新包隔离、临时会话、窗口关闭与异常断开通过。');
} finally {
  fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
}
