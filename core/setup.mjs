import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { activateDesktop, claimLock, prepareDesktop } from './desktop-update.mjs';
import { desktopHome, fixedPrograms } from './desktop-entries.mjs';
import { unlinkDesktop } from './desktop-shortcuts.mjs';
import { prepareDesktopWorkspace } from './desktop-workspace.mjs';
import { readDesktopArchive } from './update-archive.mjs';
import { localPath, sha256 } from './update-package.mjs';
import { compareVersions } from './update-source.mjs';

const app = path.resolve(import.meta.dirname,'..');
const packageVersion = JSON.parse(fs.readFileSync(path.join(app,'package.json'))).version;

// Offline input comes only from the installer's embedded, pinned release archive.
export async function install({workspace, archive, digest, ...options}) {
  if (!Buffer.isBuffer(archive) || sha256(archive) !== digest) throw new Error('安装包校验失败，请重新下载。');
  if (!path.isAbsolute(workspace) || path.parse(workspace).root === workspace) throw new Error('请选择独立的个人资料目录。');
  fs.mkdirSync(workspace,{recursive:true});
  if (fs.lstatSync(workspace).isSymbolicLink() || path.relative(workspace,fs.realpathSync(workspace))) throw new Error('请使用本机真实文件夹。');
  const {home,root,pointer} = desktopHome(workspace,options.profile);
  if (fs.existsSync(pointer)) {
    const bytes = fs.readFileSync(pointer);
    let newer = false;
    try { newer = compareVersions(JSON.parse(bytes).version,packageVersion)>0; }
    catch { /* activateDesktop backs up the damaged pointer before replacing it. */ }
    if (newer) throw new Error('已安装更高版本，请使用最新安装程序。');
  }
  // Check before creating history or initialising a new workspace.
  const files = fs.readdirSync(root);
  if (files.length && !files.includes('.pmw-workspace.json') &&
      !(files.includes('package.json') && files.includes('workflows'))) throw new Error('该文件夹含其他资料，请选空文件夹或原工作空间。');
  const plan = await prepareDesktop(root,packageVersion,{...options,localArchive:archive});
  const program = path.join(home,plan.slot,'app');
  try {
    prepareDesktopWorkspace({appRoot:program,workspace:root});
    return await activateDesktop(plan,options);
  } catch (error) {
    // Never remove a slot if the new process could still be starting.
    if (!error.uncertain && !fs.existsSync(path.join(home,'switch.lock'))) {
      try {
        const fresh = inspectSlot(home,plan.slot);
        if (fresh && (!fs.existsSync(pointer) || JSON.parse(fs.readFileSync(pointer)).slot !== plan.slot)) removeSlot(fresh);
      } catch { /* preserve anything that cannot be verified */ }
    }
    throw error;
  }
}

// Keep all personal data. Remove only matching files from this product's own
// release manifests. Extra user files and previous portable installs stay put.
export function removeInstalled(workspace,{profile,desktopDir}={}) {
  const {home,root,pointer} = desktopHome(workspace,profile);
  if (!fs.existsSync(pointer)) throw new Error('这个工作空间尚未通过安装程序安装。');
  const lock = localPath(home,'switch.lock');
  claimLock(lock);
  try {
    const current = JSON.parse(fs.readFileSync(pointer));
    if (compareVersions(current.version,packageVersion)>0) throw new Error('请用当前或更新版本的安装程序卸载。');
    const slots = [];
    for (const slot of fs.readdirSync(home)) {
      try {
        const verified = inspectSlot(home,slot);
        if (verified) slots.push(verified);
      } catch { /* a damaged or linked old slot is never a deletion candidate */ }
    }
    const active = slots.find(item=>item.slot===current.slot && item.version===current.version);
    if (!active) throw new Error('当前版本没有可验证的安装记录，请先运行安装修复。');
    const entries = fixedPrograms.map(name=>localPath(home,name));
    for (const file of entries) {
      if (!fs.existsSync(file)) continue;
      if (!fs.readFileSync(file).equals(active.exe)) throw new Error('固定入口已被更改，请先修复。');
      // An open MCP process will prevent this rename. Check before removing any files.
      const probe = file + '.uninstall-' + process.pid;
      if (fs.existsSync(probe)) throw new Error('上一次卸载未完成，请先修复。');
      fs.renameSync(file,probe);
      fs.renameSync(probe,file);
    }
    for (const item of slots) {
      for (const file of item.paths.filter(file=>/\.(?:exe|dll)$/i.test(file))) {
        const fd = fs.openSync(file,'r+');
        fs.closeSync(fd);
      }
    }
    for (const item of slots) if (item !== active) removeSlot(item);
    removeSlot(active);
    unlinkDesktop({workspace:root,executable:entries[0],desktopDir});
    for (const file of entries) if (fs.existsSync(file)) fs.unlinkSync(file);
    fs.unlinkSync(pointer);
  } finally { fs.unlinkSync(lock); }
}

function inspectSlot(home,slot) {
  const match = /^v(\d+\.\d+\.\d+)-[A-Za-z0-9]{6}$/.exec(slot);
  if (!match) return;
  const dir = localPath(home,slot,true);
  const info = localPath(dir,'repair.json'), zip = localPath(dir,'repair.zip');
  if (!fs.existsSync(info) || !fs.existsSync(zip)) return;
  const meta = JSON.parse(fs.readFileSync(info));
  const bytes = fs.readFileSync(zip);
  if (meta.version !== match[1] || sha256(bytes) !== meta.sha256) return;
  const files = readDesktopArchive(bytes,match[1]);
  if (!files.has('工作台.exe') || !files.has('app/package.json')) return;
  const paths = [];
  for (const [name,content] of files) {
    const file = localPath(dir,name);
    const stat = fs.lstatSync(file,{throwIfNoEntry:false});
    if (stat?.nlink === 1 && stat.size === content.length && fs.readFileSync(file).equals(content)) paths.push(file);
  }
  return {slot,dir,paths,info,zip,version:match[1],exe:files.get('工作台.exe')};
}

function removeSlot(item) {
  const folders = new Set();
  for (const file of item.paths) {
    fs.unlinkSync(file);
    for (let folder=path.dirname(file); folder!==item.dir; folder=path.dirname(folder)) folders.add(folder);
  }
  fs.unlinkSync(item.zip);
  fs.unlinkSync(item.info);
  for (const folder of [...folders].sort((a,b)=>b.length-a.length).concat(item.dir)) {
    if (!fs.readdirSync(folder).length) fs.rmdirSync(folder);
  }
}

if (process.argv[1] && path.resolve(process.argv[1])===import.meta.filename) {
  try {
    const {values} = parseArgs({options:{workspace:{type:'string'},digest:{type:'string'},remove:{type:'boolean'},
      test:{type:'string'}}});
    if (!values.workspace || !path.isAbsolute(values.workspace)) throw new Error('缺少工作空间。');
    const options = {};
    if (values.test) {
      const test = fs.realpathSync(values.test);
      if (!path.basename(test).startsWith('.pmw-setup-') || path.relative(test,values.workspace)!=='workspace') throw new Error('无效测试位置。');
      options.profile = path.join(test,'profile');
      options.desktopDir = path.join(test,'desktop');
      fs.mkdirSync(options.profile,{recursive:true});
      fs.mkdirSync(options.desktopDir,{recursive:true});
      options.smokeDir = fs.mkdtempSync(path.join(test,'.pmw-smoke-'));
      process.env.LOCALAPPDATA = options.profile;
    }
    if (values.remove) removeInstalled(values.workspace,options);
    else {
      const result = await install({workspace:values.workspace,digest:values.digest,...options,
        archive:fs.readFileSync(path.resolve(app,'..','desktop.zip'))});
      console.log(result.executable);
    }
  } catch (error) {
    console.error(error.code ? '请退出工作台和 MCP 服务，并检查目录权限与磁盘空间。错误代码 ' + error.code :
      error instanceof SyntaxError ? '配置文件格式有误，请核对工作空间。' : error.message);
    process.exitCode=1;
  }
}
