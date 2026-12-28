import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { localPath, sha256 } from './update-package.mjs';

export const fixedPrograms = ['Launcher.exe', 'MCP.exe'];
const repairFiles = ['工作台.exe', 'Microsoft.Web.WebView2.WinForms.dll', 'Microsoft.Web.WebView2.Core.dll',
  'WebView2Loader.dll', 'runtime/node.exe', 'app/core/desktop.mjs', 'app/core/mcp/server.mjs'];

export function desktopHome(workspace, profile = process.env.LOCALAPPDATA) {
  if (!profile || !path.isAbsolute(profile)) throw new Error('无法定位当前账户的本地应用目录。');
  const root = fs.realpathSync(workspace);
  const base = fs.realpathSync(profile);
  const id = sha256(root.toLowerCase()).slice(0, 24);
  const home = localPath(base, 'ProductMarketingWorkbench/apps/' + id, true);
  const rel = path.relative(root, home);
  const back = path.relative(path.join(base,'ProductMarketingWorkbench'),root);
  const inside = r => !path.isAbsolute(r) && r !== '..' && !r.startsWith('..' + path.sep);
  if (inside(rel) || inside(back)) throw new Error('程序安装位置与工作空间重叠，请使用独立的工作空间。');
  return { home, root, pointer: localPath(home, 'current.json') };
}

export function seedRepair(folder, archive, version) {
  const files = Object.fromEntries(repairFiles.map(name=>[name,sha256(fs.readFileSync(localPath(folder,name)))]));
  fs.writeFileSync(path.join(folder,'repair.zip'),archive,{flag:'wx'});
  fs.writeFileSync(path.join(folder,'repair.json'),JSON.stringify({version,sha256:sha256(archive),files}),{flag:'wx'});
}

// Both launchers are the audited host. Execution mode is selected by the basename.
// Never resolve an executable from the workspace. Restore both on a failed handoff.
export function installEntries(home, exe) {
  const bytes = fs.readFileSync(exe);
  const changed = [];
  function replace(file, data) {
    const tmp = file + '.' + randomUUID();
    try {
      fs.writeFileSync(tmp,data,{flag:'wx'});
      fs.renameSync(tmp,file);
    } finally { fs.rmSync(tmp,{force:true}); }
  }
  function undo() {
    for (const {file,prior} of changed.reverse()) {
      if (!fs.readFileSync(file).equals(bytes)) continue;
      if (prior) replace(file,prior);
      else fs.unlinkSync(file);
    }
  }
  try {
    for (const name of fixedPrograms) {
      const file = localPath(home,name);
      const stat = fs.lstatSync(file,{throwIfNoEntry:false});
      if (stat && (stat.nlink !== 1 || stat.size > 8*1024*1024)) throw new Error('固定启动文件异常，请检查安装目录。');
      const prior = stat && fs.readFileSync(file);
      if (prior?.equals(bytes)) continue;
      replace(file,bytes);
      changed.push({file,prior});
    }
    return {launcher:path.join(home,fixedPrograms[0]),undo};
  } catch (err) {
    undo();
    if (['EPERM','EBUSY','EACCES'].includes(err.code)) throw new Error('请先关闭正在运行的工作台和外部 AI 中的工作台 MCP 服务，再重试。');
    throw err;
  }
}

export function installedMcp(root, appRoot, profile) {
  try {
    const {home} = desktopHome(root,profile);
    const folder = path.dirname(appRoot);
    const slot = path.basename(folder);
    if (path.relative(home,path.dirname(folder)) || !/^v\d+\.\d+\.\d+-[a-zA-Z0-9]{6}$/.test(slot) ||
        path.relative(fs.realpathSync(localPath(home,slot + '/app',true)),appRoot)) return null;
    const command = localPath(home,'MCP.exe');
    const info=fs.lstatSync(command);
    if (info.nlink !== 1 || info.size>8*1024*1024 ||
        !fs.readFileSync(command).equals(fs.readFileSync(localPath(folder,'工作台.exe')))) return null;
    return { command, args:['--workspace',root] };
  } catch { return null; }
}
