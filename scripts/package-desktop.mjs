import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { requireOutputRoot } from '../core/config.mjs';
import { checkGitIndex, demoFiles, privateFile } from '../core/release-check.mjs';
import { readReleaseArchive } from '../core/update-archive.mjs';
import { installedVersion, localPath, sha256 } from '../core/update-package.mjs';

const source = path.resolve(import.meta.dirname, '..');
const shellFiles = ['工作台.exe', 'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll'];
const extra = ['core/desktop.mjs', 'core/desktop-workspace.mjs', 'core/desktop-update.mjs',
  'core/setup.mjs', 'core/workspace-transfer.mjs', 'core/desktop-entries.mjs',
  'workflows/pdp-generator/sheet-media.mjs','workflows/pdp-generator/sheet-products.mjs',
  'workflows/pdp-generator/flyer-extras.mjs', 'workflows/pdp-generator/flyer-outputs.mjs',
  'workflows/pdp-generator/portable-html.mjs',
  'core/studio/sheet-import.mjs','core/studio/sheet-copy.mjs','core/studio/public/sheet-fill.js','core/studio/public/sheet-fill.css',
  'core/desktop-payload.mjs','core/desktop-bridge.mjs','core/desktop-shortcuts.mjs',
  'core/studio/assistant.mjs', 'core/studio/public/assistant.js', 'core/studio/public/assistant.css',
  'core/studio/public/desktop.js', 'core/studio/public/desktop.css'];
const execute = (bin, args, cwd, options = {}) => execFileSync(bin, args, {
  cwd, windowsHide: true, timeout: 180_000, maxBuffer: 32 * 1024 * 1024, ...options,
});
const read = (root, name) => {
  const file = localPath(root, name);
  if (fs.lstatSync(file).nlink !== 1) throw new Error('不允许打包硬链接 ' + name);
  return fs.readFileSync(file);
};
function write(root, name, bytes) {
  if (!bytes.length && !name.startsWith('app/')) throw new Error('桌面版组件或许可为空 ' + name);
  if (/\.(exe|dll)$/i.test(name)) {
    const pe = bytes.length >= 64 ? bytes.readUInt32LE(60) : 0;
    if (!pe || pe + 6 > bytes.length || bytes.readUInt16LE() !== 0x5a4d ||
        bytes.readUInt32LE(pe) !== 0x4550 ||
        (['runtime/node.exe', 'WebView2Loader.dll'].includes(name) && bytes.readUInt16LE(pe + 4) !== 0x8664)) {
      throw new Error('请核对 Windows x64 程序文件 ' + name);
    }
  }
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes, { flag: 'wx' });
}

// The portable build can be tested before committing desktop code. Use Git's
// immutable copy for editable templates, demos and defaults. Never enumerate
// a user's live products, workspaces, dependency folders or build directories.
export function desktopSources(root, version) {
  const index = checkGitIndex(root);
  if (!index || index.blocked.length) throw new Error('请核对 Git 索引和本机隐私文件。');
  const archive = execute('git', ['archive', '--format=zip', '--prefix=product-marketing-workbench-' + version + '/',
    'HEAD', '--', '.gitignore', 'LICENSE', 'workbench.config.example.json', 'package.json', 'package-lock.json',
    'core', 'templates', 'workflows', 'packs', 'products/studio-demo', 'scripts/new-sku.mjs'], root);
  const files = readReleaseArchive(archive, version);
  const locked = JSON.parse(files.get('package-lock.json'));
  const defaults = JSON.parse(files.get('workbench.config.example.json'));
  if (Object.values(defaults.paths).some(Boolean) || Object.values(defaults.ai).some(item => item.apiKey)) {
    throw new Error('示例配置必须移除本机路径和密钥。');
  }
  for (const name of extra) if (!files.has(name) && fs.existsSync(path.join(root, name))) files.set(name, null);
  for (const name of files.keys()) {
    if (privateFile(name)) throw new Error('发现不可分发的文件。');
    if (name.endsWith('.mjs') || name.startsWith('core/studio/public/') || /^package(-lock)?\.json$/.test(name)) {
      const bytes = read(root, name);
      if (/sk-[a-zA-Z0-9_-]{20,}|AIza[a-zA-Z0-9_-]{25,}|gh[pousr]_[a-zA-Z0-9]{30,}|github_pat_[a-zA-Z0-9_]{30,}|-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(bytes.toString())) {
        throw new Error('请先排查文件中的疑似凭据 ' + name);
      }
      files.set(name, bytes);
    }
  }
  for (const name of [...demoFiles, 'core/desktop.mjs', 'core/desktop-workspace.mjs', 'core/studio/server.mjs']) {
    if (!files.has(name)) throw new Error('缺少桌面版文件 ' + name);
  }
  const pkg = JSON.parse(files.get('package.json')), lock = JSON.parse(files.get('package-lock.json'));
  if ([pkg.version, lock.version, lock.packages[''].version].some(value => value !== version)) {
    throw new Error('请同步 package.json 和 package-lock.json 版本。');
  }
  // Only the version may change in the working copy of the audited lockfile.
  locked.version = locked.packages[''].version = version;
  if (JSON.stringify(locked) !== JSON.stringify(lock)) throw new Error('依赖锁文件已变更，请审核并提交后再打包。');
  return files;
}

function installRuntime(app, bin) {
  // npm verifies cached tarballs against the lock. Local node_modules can
  // contain private test fixtures, symlinks and platform-specific leftovers.
  execute(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'npm.cmd', 'ci', '--offline', '--ignore-scripts',
    '--include=optional', '--omit=dev', '--no-bin-links', '--no-audit', '--no-fund', '--logs-max=0'], app);
  const lock = JSON.parse(read(app, 'package-lock.json'));
  const supported = (list, name) => !list || list.includes(name);
  for (const [name, pkg] of Object.entries(lock.packages)) {
    if (!name) continue;
    const file = localPath(app, name + '/package.json');
    if (pkg.dev || !supported(pkg.os, 'win32') || !supported(pkg.cpu, 'x64')) {
      if (fs.existsSync(file)) throw new Error('不应包含的运行依赖 ' + name);
    } else if (!fs.existsSync(file) || JSON.parse(fs.readFileSync(file)).version !== pkg.version) {
      throw new Error('缺少锁定版本的 Windows 运行依赖 ' + name);
    }
  }
  execute(bin, ['--check', 'core/desktop.mjs'], app);
  execute(bin, ['--input-type=module', '-e', `
    import { DatabaseSync } from 'node:sqlite';
    import { createCanvas } from '@napi-rs/canvas';
    import { createStudioServer } from './core/studio/server.mjs';
    if (process.arch !== 'x64' || process.platform !== 'win32') throw new Error('需要 Windows x64 Node.js');
    const db = new DatabaseSync(':memory:');
    db.exec("CREATE VIRTUAL TABLE test USING fts5(result, tokenize='trigram')");
    db.close();
    createCanvas(1, 1);
    createStudioServer();
  `], app);
}

// Windows' built-in ZIP writer supports UTF-8 names and large runtime files.
// Read back every entry and compare it to the source before delivery.
const compress = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$dir = $env:PMW_BUILD_ROOT
$archive = $env:PMW_BUILD_ZIP
[IO.Compression.ZipFile]::CreateFromDirectory($dir, $archive, [IO.Compression.CompressionLevel]::Optimal, $true, [Text.Encoding]::UTF8)
$zip = [IO.Compression.ZipFile]::OpenRead($archive)
$sha = [Security.Cryptography.SHA256]::Create()
try {
  $checked = 0
  foreach ($entry in $zip.Entries) {
    if (!$entry.Name) { continue }
    $original = [IO.File]::OpenRead([IO.Path]::Combine([IO.Path]::GetDirectoryName($dir), $entry.FullName))
    $stream = $entry.Open()
    try {
      if ([Convert]::ToBase64String($sha.ComputeHash($original)) -cne [Convert]::ToBase64String($sha.ComputeHash($stream))) { throw 'ZIP contents differ' }
      $checked++
    } finally { $stream.Dispose(); $original.Dispose() }
  }
  if ($checked -ne [IO.Directory]::GetFiles($dir, '*', [IO.SearchOption]::AllDirectories).Length) { throw 'Incomplete ZIP' }
} finally { $sha.Dispose(); $zip.Dispose() }
`;

export function destination(root, version) {
  const base = 'product-marketing-workbench-' + version + '-desktop-win-x64';
  for (let n = 1; n <= 10000; n++) {
    const name = base + (n === 1 ? '' : '-' + n);
    if (!['', '.zip'].some(ext => fs.lstatSync(path.join(root, name + ext), { throwIfNoEntry: false }))) return name;
  }
  throw new Error('同名桌面包过多，请更换输出目录。');
}

function build() {
  const { values } = parseArgs({ options: { 'out-root': { type: 'string' }, 'shell-dir': { type: 'string' },
    'node-dir': { type: 'string' }, 'node-license': { type: 'string' } } });
  const output = requireOutputRoot({ rootDir: source, outRootOverride: values['out-root'] });
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('请在 Windows x64 上构建。');
  if (!values['shell-dir']) throw new Error('请指定 --shell-dir 桌面窗口编译输出目录。');
  const shell = fs.realpathSync(values['shell-dir']);
  const node = fs.realpathSync(values['node-dir'] || path.dirname(process.execPath));
  const license = values['node-license'] || (fs.existsSync(path.join(node, 'LICENSE')) ?
    path.join(node, 'LICENSE') : path.join(shell, 'node-LICENSE'));
  const version = installedVersion(source);
  const files = desktopSources(source, version);
  fs.mkdirSync(output, { recursive: true });
  const dest = fs.realpathSync(output), name = destination(dest, version);
  const temp = fs.mkdtempSync(path.join(dest, '.desktop-build-'));
  const stage = path.join(temp, name), app = path.join(stage, 'app');
  const target = path.join(dest, name), zip = target + '.zip';
  try {
    for (const entry of shellFiles) write(stage, entry, read(shell, entry));
    write(stage, 'runtime/node.exe', read(node, 'node.exe'));
    write(stage, 'runtime/LICENSE', read(path.dirname(license), path.basename(license)));
    write(stage, 'runtime/WebView2-LICENSE.txt', read(shell, 'WebView2-LICENSE.txt'));
    write(stage, '使用说明.txt', read(source, 'scripts/desktop/使用说明.txt'));
    for (const [entry, content] of files) write(app, entry, content);
    installRuntime(app, path.join(stage, 'runtime', 'node.exe'));
    execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', compress], temp, {
      env: { ...process.env, PMW_BUILD_ROOT: stage, PMW_BUILD_ZIP: stage + '.zip' },
    });
    const bytes = fs.readFileSync(stage + '.zip');
    fs.renameSync(stage, target);
    fs.copyFileSync(stage + '.zip', zip, fs.constants.COPYFILE_EXCL);
    console.log(JSON.stringify({ version, target, zip, size: bytes.length, sha256: sha256(bytes) }, null, 2));
  } finally {
    if (path.dirname(fs.realpathSync(temp)) === dest && path.basename(temp).startsWith('.desktop-build-')) {
      fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try { build(); }
  catch (error) {
    console.error(error.message);
    process.exitCode = error.code === 'OUTPUT_PATH_REQUIRED' ? 2 : 1;
  }
}
