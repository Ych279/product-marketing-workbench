import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { requireOutputRoot } from '../core/config.mjs';
import { linkDesktop, linkLauncher } from '../core/desktop-shortcuts.mjs';

const { values } = parseArgs({ options: { 'out-root': { type: 'string' } } });
const rootDir = path.resolve(import.meta.dirname, '..');

function readLink(file) {
  return JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $sc = (New-Object -ComObject WScript.Shell).CreateShortcut($env:PMW_TEST_LNK)
    @{target=$sc.TargetPath;args=$sc.Arguments;dir=$sc.WorkingDirectory} | ConvertTo-Json -Compress
  `], { encoding: 'utf8', env: { ...process.env, PMW_TEST_LNK: file }, windowsHide: true }));
}

function test(temp) {
  const dir = name => { const file = path.join(temp, name); fs.mkdirSync(file); return file; };
  const desktopDir = dir('假桌面');
  const workspace = dir("旧 工作台 & '#' $");
  const other = dir('另一份资料');
  const executable = path.join(dir('桌面 程序'), '工作台.exe');
  const next = path.join(dir('下一版'), '工作台.exe');
  const bat = path.join(workspace, '工作台.bat');
  for (const file of [bat, executable, next]) fs.writeFileSync(file, '测试占位', { flag: 'wx' });
  const options = () => ({ workspace, executable, desktopDir, backupDir: fs.mkdtempSync(path.join(temp, '备份-')) });
  const primary = path.join(desktopDir, '产品营销工作台.lnk');
  const original = linkLauncher(options());
  assert.equal(original.path, primary);
  assert.equal(readLink(primary).target, bat);
  const bytes = fs.readFileSync(primary);
  const migration = options();
  const first = linkDesktop(migration);
  assert.equal(first.path, primary);
  const args = '--workspace "' + workspace + '"';
  assert.deepEqual(readLink(primary), { target: executable, args, dir: path.dirname(executable) });
  assert.deepEqual(fs.readFileSync(path.join(migration.backupDir, path.basename(primary) + '.bak')), bytes);
  const installed = fs.readFileSync(primary);
  const repeat = linkDesktop(options());
  repeat.undo();
  assert.deepEqual(fs.readFileSync(primary), installed);
  assert.deepEqual(fs.readdirSync(desktopDir), [path.basename(primary)]);
  const upgrade = linkDesktop({ ...options(), executable: next, previousExe: executable });
  assert.equal(upgrade.path, primary);
  assert.equal(readLink(primary).target, next);
  upgrade.undo();
  assert.deepEqual(fs.readFileSync(primary), installed);

  // A second workspace can use the same executable without hijacking the first.
  const secondary = linkDesktop({ ...options(), executable: next, previousExe: executable, workspace: other });
  assert.notEqual(secondary.path, primary);
  assert.equal(readLink(secondary.path).args, '--workspace "' + other + '"');
  assert.equal(linkDesktop({ ...options(), executable: next, workspace: other }).path, secondary.path);
  assert.deepEqual(fs.readFileSync(primary), installed);
  secondary.undo();
  secondary.undo();
  assert.ok(!fs.existsSync(secondary.path));
  first.undo();
  assert.deepEqual(fs.readFileSync(primary), bytes);
  original.undo();

  const unknown = path.join(temp, '不相关');
  fs.writeFileSync(unknown, '保留', { flag: 'wx' });
  fs.linkSync(unknown, primary);
  const alternate = linkDesktop(options());
  assert.notEqual(alternate.path, primary);
  assert.equal(fs.readFileSync(primary, 'utf8'), '保留');
  fs.writeFileSync(alternate.path, '用户修改');
  assert.throws(alternate.undo, /停止删除/);
  assert.equal(fs.readFileSync(alternate.path, 'utf8'), '用户修改');
  assert.throws(() => linkDesktop({ ...options(), shortcutName:'../其他文件夹' }), /名称无效/);
  assert.throws(() => linkDesktop({ ...options(), workspace: '' }), /绝对路径/);
  const junction = path.join(temp, '桌面链接');
  fs.symlinkSync(desktopDir, junction, 'junction');
  assert.throws(() => linkDesktop({ ...options(), desktopDir: junction }), /路径含链接/);
  fs.unlinkSync(junction);
}

if (process.platform !== 'win32' || !values['out-root']) {
  console.log('Windows 快捷方式实测请在 Windows 指定 --out-root，使用独立的虚构桌面。');
} else {
  const selected = requireOutputRoot({ rootDir, outRootOverride: values['out-root'] });
  fs.mkdirSync(selected, { recursive: true });
  const base = fs.realpathSync(selected);
  const temp = fs.mkdtempSync(path.join(base, '.test-shortcut-'));
  try {
    test(temp);
    console.log('✓ 快捷方式已通过旧版迁移、跨版本更新、备份回滚、多空间隔离、冲突保护及重复启动测试。');
  } finally {
    if (path.dirname(fs.realpathSync(temp)) === base && path.basename(temp).startsWith('.test-shortcut-')) {
      fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
