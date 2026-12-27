import fs from 'node:fs';
import path from 'node:path';
import { linkDesktop, linkLauncher } from '../core/desktop-shortcuts.mjs';
import { currentDesktop } from '../core/desktop-update.mjs';
import { localPath } from '../core/update-package.mjs';

try {
  if (process.platform !== 'win32') throw new Error('桌面快捷方式仅支持 Windows。');
  const workspace = fs.realpathSync(path.resolve(import.meta.dirname, '..'));
  const active = currentDesktop(workspace);
  const history = localPath(workspace, '.workbench-updates', true);
  fs.mkdirSync(history, { recursive: true });
  const backupDir = fs.mkdtempSync(path.join(history, 'shortcut-'));
  try {
    const options = { workspace, shortcutName: process.argv[2], backupDir };
    const created = active
      ? linkDesktop({ ...options, executable: active.executable })
      : linkLauncher(options);
    console.log('桌面快捷方式已就绪', created.path);
    console.log('启动程序', active?.executable || path.join(workspace, '工作台.bat'));
  } finally {
    if (!fs.readdirSync(backupDir).length) fs.rmdirSync(backupDir);
  }
} catch (error) {
  console.error('未能创建桌面快捷方式。', error.message);
  process.exitCode = 1;
}
