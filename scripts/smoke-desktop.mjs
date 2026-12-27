import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { requireOutputRoot } from '../core/config.mjs';
try {
  const rootDir = path.resolve(import.meta.dirname, '..');
  const { values } = parseArgs({ options: { 'out-root': { type: 'string' }, 'app-dir': { type: 'string' } } });
  const output = requireOutputRoot({ rootDir, outRootOverride: values['out-root'] });
  if (!values['app-dir']) throw new Error('请指定 --app-dir 桌面包目录。');
  const app = fs.realpathSync(values['app-dir']);
  const test = fs.mkdtempSync(path.join(output, '.pmw-smoke-'));
  console.log('桌面窗口验收',test);
  const result = spawnSync(path.join(app,'工作台.exe'),['--self-test',test],{ cwd: app, windowsHide: true, timeout: 90000 });
  const errors = path.join(test,'error.txt');
  if (result.error) throw result.error;
  if (result.status || !fs.existsSync(path.join(test,'ready.txt')) || !fs.statSync(path.join(test,'window.png')).size ||
      !fs.statSync(path.join(test,'start.png')).size || !fs.readFileSync(path.join(test,'ready.txt'),'utf8').includes('assistant, unsaved')) {
    throw new Error(fs.existsSync(errors) ? fs.readFileSync(errors,'utf8') : '窗口退出码 ' + result.status);
  }
  console.log('Windows 独立窗口已通过启动、加载虚构产品、预览图片、打开助手、显示偏好、未保存提醒与关闭测试。');

  // A real handoff can only finish when the WebView has opened the requested
  // workspace. Run with an isolated profile, no automatic network check.
  const executable = path.join(app,'工作台.exe');
  const workspace = path.join(test,'workspace');
  assert.equal(fs.readFileSync(path.join(test,'workspace.txt'),'utf8'),workspace);
  const challenge = randomUUID();
  const profile = () => fs.mkdtempSync(path.join(test,'.pmw-smoke-'));
  const incoming = profile();
  const child = spawn(executable,['--workspace',workspace,'--handoff',challenge,'--self-test',incoming],{
    cwd: app, windowsHide: true, timeout: 90000, detached: true, stdio: ['ignore','pipe','ignore'],
  });
  let signal = '', whileRunning = false;
  child.stdout.on('data', data => {
    signal += data.toString('ascii');
    if (signal.includes('\n') && child.exitCode === null) whileRunning = true;
  });
  const [exit] = await once(child,'close');
  assert.equal(exit,0,'接力打开失败，请检查 ' + incoming);
  assert.equal(signal,'READY ' + challenge + '\n');
  assert.ok(whileRunning,'应在桌面窗口退出前收到启动成功通知。');
  assert.equal(fs.readFileSync(path.join(incoming,'workspace.txt'),'utf8'),workspace);

  // A bad target must neither report success nor replace the remembered path.
  const invalid = path.join(test,'无效的旧版目录');
  fs.mkdirSync(invalid);
  fs.writeFileSync(path.join(invalid,'保留.txt'),'原资料');
  for (const dir of [invalid, 'relative',path.join(test,'不存在')]) {
    const rejected = profile();
    const failure = spawnSync(executable,['--workspace',dir,'--handoff',randomUUID(),'--self-test',rejected],{
      cwd: app, windowsHide: true, timeout: 45000,
    });
    if (failure.error) throw failure.error;
    assert.ok([1,2].includes(failure.status));
    assert.equal(failure.stdout.length,0);
    assert.equal(fs.existsSync(path.join(rejected,'workspace.txt')),false);
  }
  assert.deepEqual(fs.readdirSync(invalid),['保留.txt']);
  console.log('桌面接力通过页面就绪回执和原工作空间重开测试，错误路径不发回执、不改默认位置。');
} catch (error) {
  console.error(error.message);
  process.exitCode = error.code === 'OUTPUT_PATH_REQUIRED' ? 2 : 1;
}
