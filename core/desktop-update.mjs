import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn, fork, execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { compareVersions } from './update-source.mjs';
import { installedVersion, localPath, sha256 } from './update-package.mjs';
import { fetchDesktop, unpackDesktop } from './desktop-payload.mjs';
import { linkDesktop } from './desktop-shortcuts.mjs';

// Executables and the version selector belong to the Windows user, never to
// the writable workspace. A downloaded workspace cannot redirect the EXE.
function location(workspace, profile = process.env.LOCALAPPDATA) {
  if (!profile || !path.isAbsolute(profile)) throw new Error('无法定位当前账户的本地应用目录。');
  const root = fs.realpathSync(workspace);
  const base = fs.realpathSync(profile);
  const id = sha256(root.toLowerCase()).slice(0, 24);
  const home = localPath(base, 'ProductMarketingWorkbench/apps/' + id, true);
  const rel = path.relative(root, home);
  if (!rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep))) {
    throw new Error('程序安装位置与工作空间重叠，请使用独立的工作空间。');
  }
  return { home, root, pointer: localPath(home, 'current.json') };
}

function candidate(home, version, slot) {
  compareVersions(version, version);
  if (typeof slot !== 'string' || !slot.startsWith('v' + version + '-') ||
      !/^v\d+\.\d+\.\d+-[a-zA-Z0-9]{6}$/.test(slot)) throw new Error('桌面版目录标识无效。');
  const folder = localPath(home, slot, true);
  const executable = localPath(folder, '工作台.exe');
  if (!fs.existsSync(executable) || !fs.existsSync(localPath(folder, 'runtime/node.exe')) ||
      installedVersion(localPath(folder, 'app', true)) !== version) throw new Error('桌面版程序缺失或版本不一致。');
  return { slot, version, executable };
}

export function currentDesktop(workspace, profile) {
  const { home, pointer } = location(workspace, profile);
  if (!fs.existsSync(pointer)) return null;
  try {
    const { version, slot } = JSON.parse(fs.readFileSync(pointer));
    return candidate(home,version,slot);
  } catch {
    // Never trust a missing or corrupt program. Recover by re-downloading
    // into a new directory, preserving the old selector until startup.
    return null;
  }
}

// The old ZIP installer already backs up replaced code. Never move, copy or
// restore a live SQLite database. Only snapshot the small settings and templates.
function backupSettings(root, version) {
  const history = localPath(root, '.workbench-updates', true);
  fs.mkdirSync(history, { recursive:true });
  const dir = fs.mkdtempSync(path.join(history, 'desktop-v' + version + '-'));
  let remaining = 64 * 1024 * 1024;
  function copy(name, depth = 0) {
    const file = path.join(root, name);
    const stat = fs.lstatSync(file, { throwIfNoEntry:false });
    if (!stat) return;
    if (stat.isSymbolicLink() || depth > 8) throw new Error('模板备份遇到目录链接或过深的子目录。');
    if (stat.isDirectory()) {
      for (const part of fs.readdirSync(file)) copy(path.join(name, part), depth + 1);
    } else if (/\.(?:json|css|ya?ml)$/i.test(name)) {
      if (!stat.isFile() || stat.nlink !== 1 || (remaining -= stat.size) < 0) throw new Error('请核对模板文件类型及备份大小。');
      const target = path.join(dir,'settings',name);
      fs.mkdirSync(path.dirname(target), { recursive:true });
      fs.copyFileSync(file,target,fs.constants.COPYFILE_EXCL);
    }
  }
  copy('workbench.config.json');
  for (const id of ['pdp-generator','ecommerce-detail']) {
    const name = 'workflows/' + id + '/templates';
    localPath(root, name, true);
    copy(name);
  }
  return dir;
}

function discard(home, dir) {
  // Only remove this attempt's fresh directory, never a previous installation.
  if (path.dirname(dir) !== home || !/^v\d+\.\d+\.\d+-[a-zA-Z0-9]{6}$/.test(path.basename(dir)) ||
      fs.realpathSync(dir) !== dir || fs.lstatSync(dir).isSymbolicLink()) return;
  fs.rmSync(dir, { recursive:true, force:true, maxRetries:2 });
}

export async function prepareDesktop(workspace, version, options = {}) {
  if (compareVersions(version,'3.2.0') < 0) throw new Error('旧桌面预览版不支持直接迁移。');
  const { home, root } = location(workspace, options.profile);
  const previous = currentDesktop(root,options.profile);
  if (previous && compareVersions(previous.version,version) >= 0) throw new Error('已有相同或更新的桌面版本，请从桌面快捷方式打开。');
  options.progress?.('正在下载官方桌面包并核对 SHA-256…');
  const bytes = await fetchDesktop(version, options);
  options.progress?.('正在展开独立桌面程序，原程序和资料保持在原处…');
  fs.mkdirSync(home, {recursive:true});
  const dir = fs.mkdtempSync(path.join(home,'v' + version + '-'));
  try {
    unpackDesktop(bytes, dir, version);
    const { slot } = candidate(home, version, path.basename(dir));
    return { workspace:root, version, slot, previous:previous?.slot || null };
  } catch (error) {
    try { discard(home,dir); } catch {}
    throw error;
  }
}

export function launchReady(executable, workspace, smokeDir) {
  const token = randomUUID();
  const args = ['--workspace',workspace,'--handoff',token];
  if (smokeDir) args.push('--self-test',smokeDir);
  return new Promise((resolve,reject) => {
    const app = spawn(executable,args,{ cwd:path.dirname(executable), detached:true, windowsHide:Boolean(smokeDir),
      stdio:['ignore','pipe','ignore'] });
    let result = '';
    const timer = setTimeout(() => finish(Object.assign(
      new Error('桌面窗口未及时就绪，请先检查任务栏和 WebView2 运行时。'),{ uncertain:true })), 90000);
    const fail = code => finish(Object.assign(new Error(code === 3 ? '工作台已打开，请回到原窗口。' :
      '桌面窗口启动失败，请检查 WebView2 运行时和工作空间。'), { alreadyOpen:code === 3 }));
    function finish(error) {
      clearTimeout(timer);
      app.off('exit',fail);
      app.stdout.destroy();
      app.unref();
      if (error) reject(error); else resolve();
    }
    app.once('error', fail);
    app.once('exit', fail);
    app.stdout.setEncoding('utf8').on('data',chunk => {
      result += chunk;
      if (result.includes('\n')) finish(result.trim() === 'READY ' + token ? null : new Error('启动确认不匹配。'));
      else if (result.length > 128) fail();
    });
  });
}

// Commit the shortcut and the selector as one reversible operation. The
// persistent selector changes only after the actual WebView reports ready.
export async function activateDesktop(plan, options = {}) {
  const { workspace, version, slot, previous } = plan;
  const {home, root, pointer} = location(workspace, options.profile);
  const target = candidate(home,version,slot);
  const before = currentDesktop(root,options.profile);
  if ((before?.slot || null) !== previous) throw new Error('其他窗口已升级，请重新检查版本。');
  const lock = localPath(home,'switch.lock');
  claimLock(lock);
  const temp = pointer + '.' + randomUUID();
  let link;
  try {
    const backup = backupSettings(root,version);
    if (fs.existsSync(pointer)) fs.copyFileSync(pointer,path.join(backup,'previous.json'),fs.constants.COPYFILE_EXCL);
    const shortcutBackup = path.join(backup,'shortcut');
    fs.mkdirSync(shortcutBackup);
    fs.writeFileSync(temp, JSON.stringify({slot,version}), {flag:'wx'});
    options.progress?.('正在切换桌面快捷方式并验证原工作空间…');
    link = linkDesktop({workspace:root, executable:target.executable, backupDir:shortcutBackup,
      desktopDir:options.desktopDir, previousExe:before?.executable || options.previousExe});
    await (options.launch || launchReady)(target.executable, root, options.smokeDir);
    fs.renameSync(temp,pointer);
    return { ...target, backup, shortcut:link.path };
  } catch (error) {
    link?.undo();
    throw error;
  } finally {
    fs.rmSync(temp,{force:true});
    fs.unlinkSync(lock);
  }
}

export function running(pid) {
  try { process.kill(pid,0); return true; } catch (error) { return error.code !== 'ESRCH'; }
}

export function claimLock(lock) {
  if (fs.existsSync(lock)) {
    const id = Number(fs.readFileSync(lock,'utf8'));
    if (!Number.isSafeInteger(id) || id <= 0 || running(id)) {
      throw Object.assign(new Error('桌面版正在安装或启动，请稍候。'), {alreadyOpen:true});
    }
    fs.unlinkSync(lock);
  }
  fs.writeFileSync(lock,String(process.pid),{flag:'wx'});
}

export function notice(message) {
  const shell = path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  execFile(shell, ['-NoProfile','-NonInteractive','-Command',
    'Add-Type -AssemblyName System.Windows.Forms; [void][Windows.Forms.MessageBox]::Show($env:PMW_UPDATE_NOTE,"产品营销工作台")'],
  { windowsHide:true, env:{ ...process.env, PMW_UPDATE_NOTE:message } }).unref();
}

// A worker in the old immutable program folder survives the normal close of
// the current desktop. No downloads or executable locations come from the UI.
export function restartAfterClose(plan) {
  const child = fork(import.meta.filename, ['--wait-for-desktop'], {
    detached:true, windowsHide:true, stdio:['ignore','ignore','ignore','ipc'],
  });
  return new Promise((resolve,reject) => {
    const timeout = setTimeout(() => { child.disconnect(); reject(new Error('重启准备超时，请重新打开工作台。')); },15000);
    function fail() { clearTimeout(timeout); reject(new Error('无法启动桌面更新程序。')); }
    child.once('error',fail);
    child.once('exit',fail);
    child.once('message',msg => {
      clearTimeout(timeout);
      child.off('exit',fail);
      child.disconnect();
      child.unref();
      if (msg === 'ready') resolve(); else fail();
    });
    child.send({ plan, parent:process.ppid });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename &&
    process.argv[2] === '--wait-for-desktop' && process.send) {
  process.once('message',async ({plan,parent}) => {
    const old = path.resolve(import.meta.dirname,'..','..','工作台.exe');
    if (!Number.isInteger(parent) || parent < 1 || !fs.existsSync(old)) return process.send('error');
    process.send('ready');
    for (let i=0; i<300 && running(parent); i++) await delay(200);
    if (running(parent)) return notice('原窗口未关闭，已取消切换。请保存后重试。');
    try { await activateDesktop(plan,{previousExe:old}); }
    catch (error) {
      if (!error.alreadyOpen) {
        if (!error.uncertain) try { await launchReady(old, plan.workspace); } catch {}
        notice('新版未能启动，已保留原桌面版本和工作空间。\n' + error.message);
      }
    }
  });
}
