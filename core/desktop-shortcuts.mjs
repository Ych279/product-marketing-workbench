import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Never interpolate a workspace name, command line or shortcut path into
// PowerShell source. Windows PowerShell 5.1 defaults to a legacy input encoding.
function shell(script, data = {}) {
  const bin = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const command = `
    $ErrorActionPreference = 'Stop'
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $request = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())) | ConvertFrom-Json
    $shell = New-Object -ComObject WScript.Shell
    ${script}
  `;
  try {
    return execFileSync(bin, ['-NoProfile', '-NonInteractive', '-Command', command], {
      cwd: path.dirname(bin), input: Buffer.from(JSON.stringify(data)).toString('base64'),
      windowsHide: true, timeout: 20000, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
  } catch (cause) {
    throw new Error('Windows 未能读写快捷方式。请检查目录权限、路径长度及 Windows Script Host。', { cause });
  }
}

function desktopFolder() {
  const dir = shell(`
    $folder = [Environment]::GetFolderPath('DesktopDirectory')
    if (!$folder) { $folder = $shell.SpecialFolders.Item('Desktop') }
    [Console]::Write($folder)
  `);
  if (!dir) throw new Error('无法定位当前用户的桌面，请检查 Windows 桌面目录。');
  return dir;
}

function safePath(value, directory) {
  if (typeof value !== 'string' || !/^[a-z]:[\\/]/i.test(value) || /["\x00-\x1f]/.test(value)) {
    throw new Error('快捷方式需要本机绝对路径。');
  }
  const full = path.resolve(value);
  const info = fs.lstatSync(full);
  if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1) ||
      path.relative(full, fs.realpathSync.native(full))) {
    throw new Error('快捷方式路径含链接或文件类型冲突。');
  }
  return full;
}

function linkBytes(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) return null;
  return fs.readFileSync(file);
}

function publish(file, bytes, previous) {
  const temp = path.join(path.dirname(file), '.pmw-' + randomUUID() + '.tmp');
  fs.writeFileSync(temp, bytes, { flag: 'wx' });
  try {
    if (!previous) return fs.copyFileSync(temp, file, fs.constants.COPYFILE_EXCL);
    if (!linkBytes(file)?.equals(previous)) throw new Error('快捷方式已被其他程序修改，已停止覆盖。');
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

// Write a new shortcut in isolation. WScript.Shell.Save() is never used on
// an existing desktop file, including one that belongs to another workspace.
function link({ workspace, executable, backupDir, desktopDir, previousExe, shortcutName = '产品营销工作台' }, desktop) {
  if (process.platform !== 'win32') throw new Error('桌面快捷方式仅支持 Windows。');
  const root = safePath(workspace, true);
  const backup = safePath(backupDir, true);
  const folder = safePath(desktopDir ?? desktopFolder(), true);
  const bat = path.join(root, '工作台.bat');
  const target = safePath(desktop ? executable : bat, false);
  if (desktop && !['工作台.exe','launcher.exe'].includes(path.basename(target).toLowerCase())) throw new Error('请核对桌面版程序文件。');
  const args = desktop ? '--workspace "' + root.replace(/\\$/, '\\\\') + '"' : '';
  if (!shortcutName || /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(shortcutName) ||
      /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(shortcutName)) throw new Error('快捷方式名称无效。');
  const candidates = [];
  let vacant;
  for (let i = 0; i < 64; i++) {
    const suffix = i ? '（桌面版' + (i === 1 ? '' : ' ' + i) + '）' : '';
    const file = path.join(folder, shortcutName + suffix + '.lnk');
    if (!fs.lstatSync(file, { throwIfNoEntry: false })) { vacant ??= file; continue; }
    const bytes = linkBytes(file);
    if (bytes) candidates.push({ file, bytes });
  }
  const staged = path.join(backup, randomUUID() + '.lnk');
  let info, fresh;
  try {
    info = JSON.parse(shell(`
      function Read-Link($file) {
        $item = $shell.CreateShortcut($file)
        return @{ target=$item.TargetPath; args=$item.Arguments }
      }
      $links = @()
      foreach ($file in $request.files) {
        try { $links += Read-Link $file } catch { $links += $null }
      }
      $sc = $shell.CreateShortcut($request.staged)
      $sc.TargetPath = $request.target
      $sc.WorkingDirectory = $request.directory
      $sc.Arguments = $request.args
      $sc.Description = '产品营销工作台'
      if (!$request.args) { $sc.IconLocation = '%SystemRoot%\\System32\\imageres.dll,109' }
      $sc.Save()
      @{ links=$links; fresh=(Read-Link $request.staged) } | ConvertTo-Json -Compress -Depth 4
    `, { files: candidates.map(c => c.file), staged, target, args, directory: path.dirname(target) }));
    fresh = linkBytes(staged);
  } finally {
    if (fs.existsSync(staged)) fs.unlinkSync(staged);
  }
  const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
  const matches = item => same(item?.target, target) && same(item.args, args);
  if (!fresh?.length || !matches(info.fresh)) throw new Error('系统未能准确保存快捷方式，请检查目录名和路径长度。');
  const installed = info.links.findIndex(matches);
  if (installed >= 0) return { path: candidates[installed].file, undo() {} };
  const old = desktop && candidates[info.links.findIndex(item =>
    (same(item?.target, bat) && !item.args) || (same(item?.target, previousExe) && same(item.args, args)))];
  const file = old?.file || vacant;
  if (!file) throw new Error('未找到可用的快捷方式名称。');
  if (old) fs.writeFileSync(path.join(backup, path.basename(file) + '.bak'), old.bytes, { flag: 'wx' });
  publish(file, fresh, old?.bytes);
  let done = false;
  return { path: file, undo() {
    if (done) return;
    safePath(folder, true);
    if (old) publish(file, old.bytes, fresh);
    else {
      if (!linkBytes(file)?.equals(fresh)) throw new Error('快捷方式已被其他程序修改，已停止删除。');
      fs.unlinkSync(file);
    }
    done = true;
  } };
}

export function linkDesktop(options) { return link(options, true); }
export function linkLauncher(options) { return link(options, false); }

// Only remove our own unchanged shortcuts, never arbitrary .lnk files.
export function unlinkDesktop({ workspace, executable, desktopDir }) {
  const folder = safePath(desktopDir ?? desktopFolder(),true);
  const files = fs.readdirSync(folder).filter(n=>/^产品营销工作台(?:（桌面版(?: \d+)?）)?\.lnk$/i.test(n))
    .map(name=>path.join(folder,name)).filter(file=>linkBytes(file));
  if (!files.length) return;
  const saved = files.map(linkBytes);
  const data = JSON.parse(shell(
    '$matchesFound=@(); foreach($file in $request.files){ try { $link=$shell.CreateShortcut($file); ' +
    'if($link.TargetPath -eq $request.target -and $link.Arguments -eq $request.args){$matchesFound+=$file} } catch {} }; ' +
    '@{ list=$matchesFound } | ConvertTo-Json -Compress',
    {files,target:executable,args:'--workspace "' + workspace + '"'}));
  for (const file of data.list) {
    const i = files.indexOf(file);
    if (i >= 0 && linkBytes(file)?.equals(saved[i])) fs.unlinkSync(file);
  }
}
