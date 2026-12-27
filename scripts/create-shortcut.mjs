import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const rootDir = path.resolve(import.meta.dirname, '..');
const targetBat = path.join(rootDir, '工作台.bat');
const shortcutName = process.argv[2] || '产品营销工作台';

if (process.platform !== 'win32') {
  console.error('桌面快捷方式脚本仅支持 Windows 系统。');
  process.exit(1);
}

if (!fs.existsSync(targetBat)) {
  console.error(`找不到工作台启动脚本: ${targetBat}`);
  process.exit(1);
}

const safeTarget = targetBat.replace(/'/g, "''");
const safeWorkDir = rootDir.replace(/'/g, "''");
const safeName = shortcutName.replace(/[<>:"/\\|?*]+/g, '-').replace(/'/g, "''");

const psScript = [
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  '$desktop = [Environment]::GetFolderPath("Desktop")',
  `$lnkPath = Join-Path $desktop ('${safeName}.lnk')`,
  '$ws = New-Object -ComObject WScript.Shell',
  '$sc = $ws.CreateShortcut($lnkPath)',
  `$sc.TargetPath = '${safeTarget}'`,
  `$sc.WorkingDirectory = '${safeWorkDir}'`,
  '$sc.Description = "个人产品营销工作台 (详情彩页 / 电商详情页 / 可编辑工作流)"',
  '$sc.IconLocation = "%SystemRoot%\\System32\\imageres.dll,109"',
  '$sc.Save()',
  'Write-Output $lnkPath',
].join('; ');

const createdPath = execFileSync('powershell.exe', ['-NoProfile', '-Command', psScript], {
  encoding: 'utf8',
}).trim();

console.log(`✅ 已在桌面创建快捷方式: ${createdPath}`);
console.log(`   指向目标: ${targetBat}`);
console.log('   以后直接双击桌面图标即可启动本地可视化工作台 UI。\n');
