import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { saveWorkbenchConfig } from './config.mjs';
import { desktopChildRoot } from './desktop-workspace.mjs';

function windowsPicker({ title = '请选择文件夹', initialDir = '' } = {}) {
  // Desktop launches with a user workspace as CWD. Resolve the system binary
  // explicitly, and pass user text as data rather than interpolating it into PS.
  const win = process.env.SystemRoot;
  if (!win || !path.isAbsolute(win)) throw new Error('无法定位 Windows 系统目录。');
  const exe = path.join(win, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const options = {
    encoding: 'utf8', cwd: path.dirname(exe), windowsHide: true,
    env: { ...process.env, PMW_DIALOG_TITLE: String(title),
      PMW_DIALOG_FOLDER: initialDir && fs.existsSync(initialDir) ? path.resolve(initialDir) : '' },
  };
  const script = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    'Add-Type -AssemblyName System.Windows.Forms',
    `Add-Type -Name Win32Fg -Namespace Native -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);'`,
    '[System.Windows.Forms.Application]::EnableVisualStyles()',
    '$owner = New-Object System.Windows.Forms.Form',
    '$owner.TopMost = $true',
    '$owner.Opacity = 0',
    '$owner.StartPosition = "CenterScreen"',
    '$owner.Size = New-Object System.Drawing.Size(1, 1)',
    '$owner.ShowInTaskbar = $true',
    '$owner.Show()',
    '$owner.Activate()',
    '[Native.Win32Fg]::SetForegroundWindow($owner.Handle) | Out-Null',
    '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
    '$dialog.Description = $env:PMW_DIALOG_TITLE',
    'if ($dialog.PSObject.Properties["UseDescriptionForTitle"]) { $dialog.UseDescriptionForTitle = $true }',
    'if ($dialog.PSObject.Properties["AutoUpgradeEnabled"]) { $dialog.AutoUpgradeEnabled = $true }',
    '$dialog.ShowNewFolderButton = $true',
    'if ($env:PMW_DIALOG_FOLDER) { $dialog.SelectedPath = $env:PMW_DIALOG_FOLDER }',
    '$result = $dialog.ShowDialog($owner)',
    '$owner.Close()',
    '$owner.Dispose()',
    'if ($result -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.SelectedPath }',
  ].join('; ');
  return { exe, args: ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-Command', script], options };
}

/**
 * Synchronous native Windows folder browser dialog (used by terminal CLI / interactive.mjs).
 */
export function pickFolderDialog(opts = {}) {
  if (process.platform !== 'win32') {
    throw new Error('图形弹窗选目录仅支持 Windows；其他系统请通过 --out-root "<目录>" 或编辑 workbench.config.json 配置。');
  }

  const { exe, args, options } = windowsPicker(opts);
  const output = execFileSync(exe, args, options).trim();

  return output || null;
}

/**
 * Non-blocking async native Windows folder dialog (safe for HTTP server without freezing event loop).
 */
export function pickFolderDialogAsync(opts = {}) {
  if (process.platform !== 'win32') {
    return Promise.reject(new Error('系统原生选目录弹窗仅支持 Windows'));
  }

  return new Promise((resolve, reject) => {
    const { exe, args, options } = windowsPicker(opts);
    execFile(exe, args, options, (err, stdout) => {
      if (err) return reject(err);
      resolve((stdout || '').trim() || null);
    });
  });
}

// CLI entry
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const argv = process.argv.slice(2);
  const has = (flag) => argv.includes(flag);
  const val = (flag) => {
    const idx = argv.indexOf(flag);
    return idx >= 0 && argv[idx + 1] ? argv[idx + 1] : '';
  };

  try {
    const rootDir = desktopChildRoot(path.resolve(import.meta.dirname, '..'));
    if (has('--clear-output')) {
      saveWorkbenchConfig(rootDir, { paths: { outputRoot: '' } });
      console.log('已清空已保存的默认输出目录。下次运行工作流前需重新选择路径。');
      process.exit(0);
    }

    const directOutput = val('--set-output');
    if (directOutput) {
      const resolved = path.resolve(directOutput);
      saveWorkbenchConfig(rootDir, { paths: { outputRoot: resolved } });
      console.log(`✅ 已保存默认输出目录: ${resolved}`);
      process.exit(0);
    }

    const directProducts = val('--set-products');
    if (directProducts) {
      const resolved = path.resolve(directProducts);
      saveWorkbenchConfig(rootDir, { paths: { productsDir: resolved } });
      console.log(`✅ 已保存默认产品资料目录: ${resolved}`);
      process.exit(0);
    }

    if (has('--save-output')) {
      const chosen = pickFolderDialog({ title: '请选择成品图片与文章的默认输出目录' });
      if (!chosen) {
        console.log('已取消选择，未修改配置。');
        process.exit(2);
      }
      saveWorkbenchConfig(rootDir, { paths: { outputRoot: chosen } });
      console.log(`✅ 已保存默认输出目录: ${chosen}`);
      process.exit(0);
    }

    if (has('--save-products')) {
      const chosen = pickFolderDialog({ title: '请选择产品资料根目录（留空则默认使用工作台 products/）' });
      if (!chosen) {
        console.log('已取消选择，未修改配置。');
        process.exit(2);
      }
      saveWorkbenchConfig(rootDir, { paths: { productsDir: chosen } });
      console.log(`✅ 已保存默认产品资料目录: ${chosen}`);
      process.exit(0);
    }

    const chosen = pickFolderDialog({
      title: val('--title') || '请选择目录',
      initialDir: val('--initial'),
    });
    if (!chosen) {
      process.exit(2);
    }
    process.stdout.write(chosen);
  } catch (err) {
    console.error(`❌ 选择目录失败: ${err.message}`);
    process.exit(1);
  }
}
