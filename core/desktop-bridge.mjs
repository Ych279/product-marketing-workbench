// The published 2.x updater installs only the small windows.zip. Its final
// validation launches the new doctor, then writes "installed" and unlocks.
// Wait for both signals before opening the SAME workspace in the desktop app.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { installedVersion, localPath, manifestName, sha256 } from './update-package.mjs';
import { compareVersions } from './update-source.mjs';
import { activateDesktop, currentDesktop, launchReady, prepareDesktop, claimLock, notice } from './desktop-update.mjs';

const app = path.resolve(import.meta.dirname,'..');
const transaction = /^v(2\.\d+\.\d+)-\d{13}-[a-z0-9]{6}$/i;
const read = file => fs.readFileSync(file,'utf8');
const history = root => localPath(root,'.workbench-updates',true);

export function pendingLegacy(root, parent = process.ppid) {
  if (fs.existsSync(path.join(root,'.git'))) return;
  const base = history(root);
  const lock = localPath(base,'updating.lock');
  if (!fs.existsSync(lock) || read(lock) !== String(parent)) return;
  const start = fs.statSync(lock).mtimeMs;
  if (Math.abs(Date.now()-start) > 600000) return;
  const version = installedVersion(root);
  const manifest = JSON.parse(read(localPath(root,manifestName)));
  if (manifest.version !== version || compareVersions(version,'3.2.0') < 0) return;
  for (const name of ['core/desktop-bridge.mjs','core/doctor.mjs','core/desktop-update.mjs','工作台.bat']) {
    if (manifest.files[name] !== sha256(fs.readFileSync(localPath(root,name)))) return;
  }
  for (const name of fs.readdirSync(base)) {
    const from = transaction.exec(name)?.[1];
    if (!from) continue;
    const dir = localPath(base,name,true);
    const journal = localPath(dir,'changes.json');
    if (!fs.existsSync(journal) || fs.statSync(journal).mtimeMs < start - 2000 ||
        fs.existsSync(localPath(dir,'installed'))) continue;
    const record = JSON.parse(read(journal));
    if (record.from === from && record.to === version && record.replaced?.includes('package.json') &&
        record.replaced.includes('core/doctor.mjs') && record.replaced.includes('工作台.bat')) return name;
  }
}

export function scheduleLegacyHandoff(root, start = spawn) {
  try {
    const name = pendingLegacy(root);
    if (!name) return;
    const child = start(process.execPath,[import.meta.filename,'--after-install',name],{
      cwd:root, windowsHide:true, detached:true, stdio:'ignore',
    });
    child.on('error',() => console.error('桌面接力未启动，请在原目录打开工作台.bat。'));
    child.unref();
    console.log('旧版升级完成后将校验桌面包并重开原工作空间。');
  } catch {
    console.warn('未能确认旧版升级事务。下次启动时可继续切换。');
  }
}

export async function committedLegacy(root, name, timeout = 90000) {
  if (typeof name !== 'string' || !transaction.test(name)) return false;
  const base = history(root);
  const end = Date.now()+timeout;
  const lock = localPath(base,'updating.lock');
  while (fs.existsSync(lock) && Date.now() < end) await delay(250);
  const dir = localPath(base,name,true);
  const done = localPath(dir,'installed');
  if (fs.existsSync(lock) || !fs.existsSync(done)) return false;
  const journal = JSON.parse(read(localPath(dir,'changes.json')));
  return journal.to === installedVersion(root) && read(done) === journal.to && transaction.exec(name)[1] === journal.from;
}

export async function openDesktop(root, options = {}) {
  const version = installedVersion(root);
  const installed = currentDesktop(root,options.profile);
  if (installed && compareVersions(installed.version,version) >= 0) {
    if (!options.afterInstall) await (options.launch || launchReady)(installed.executable,root,options.smokeDir);
    return installed;
  }
  const base = history(root);
  fs.mkdirSync(base,{recursive:true});
  const lock = localPath(base,'desktop-download.lock');
  claimLock(lock);
  try {
    const plan = await prepareDesktop(root,version,options);
    return await activateDesktop(plan,options);
  } finally { fs.unlinkSync(lock); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const afterInstall = process.argv[2] === '--after-install';
  try {
    if (!afterInstall || await committedLegacy(app,process.argv[3])) {
      if (fs.existsSync(path.join(history(app),'updating.lock'))) throw new Error('请先等待旧版更新完成。');
      console.log('正在打开 Windows 桌面工作台。首次切换需要下载桌面包，请稍候…');
      await openDesktop(app,{afterInstall,progress:console.log});
      console.log('桌面版已就绪。');
    }
  } catch (error) {
    if (error.alreadyOpen) console.log(error.message);
    else {
      const message = '未完成桌面切换。原有资料和启动方式已保留。\n' +
        (error.code ? '请检查磁盘空间和文件写入权限。' : error.message) +
        '\n可重开工作台.bat 重试。需要代理时请打开「工作台-浏览器版.bat」，在网络诊断里应用连接方式，再点「切换到桌面版」。';
      if (afterInstall) notice(message);
      else console.error(message);
      process.exitCode = 1;
    }
  }
}
