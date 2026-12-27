import fs from 'node:fs';
import { readDesktopArchive } from './update-archive.mjs';
import { localPath } from './update-package.mjs';
import { privateFile } from './release-check.mjs';

export { fetchDesktop } from './update-source.mjs';

const binaries = ['工作台.exe', 'WebView2Loader.dll', 'runtime/node.exe',
  'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll'];
const fixed = new Set([...binaries, '使用说明.txt', 'runtime/LICENSE', 'runtime/WebView2-LICENSE.txt']);
const appEntries = ['package.json', 'package-lock.json', 'core/desktop.mjs', 'core/desktop-workspace.mjs',
  'core/studio/server.mjs', 'core/studio/public/index.html', 'core/studio/public/app.js',
  'workflows/registry.json', 'workbench.config.example.json', 'node_modules/js-yaml/package.json'];
const product = 'product-marketing-workbench';

// These checks supplement the official release SHA-256. Do not execute any of
// the staged files to discover the version or the CPU architecture.
function verifyBinary(bytes, name, version) {
  const pe = bytes.length >= 64 ? bytes.readUInt32LE(60) : 0;
  if (pe < 64 || pe + 24 > bytes.length || bytes.readUInt16LE() !== 0x5a4d ||
      bytes.readUInt32LE(pe) !== 0x4550 || (bytes.readUInt16LE(pe + 4) !== 0x8664 &&
        !(name.startsWith('Microsoft.Web.WebView2.') && bytes.readUInt16LE(pe + 4) === 0x14c))) {
    throw new Error('桌面更新包中 Windows x64 程序或运行库不正确。');
  }
  if (name === '工作台.exe') {
    // VS_FIXEDFILEINFO signature, structure version, then file version words.
    const pos = bytes.indexOf(Buffer.from('bd04effe00000100', 'hex'));
    if (pos < 0 || pos + 16 > bytes.length ||
        [10, 8, 14, 12].map(offset => bytes.readUInt16LE(pos + offset)).join('.') !== version + '.0') {
      throw new Error('工作台.exe 的版本与桌面更新包不一致。');
    }
  }
}

function verifyContents(files, version) {
  for (const name of [...fixed, ...appEntries.map(file => 'app/' + file)]) {
    if (!files.get(name)?.length) throw new Error('桌面更新包缺少必需文件 ' + name);
  }
  for (const name of files.keys()) {
    if (fixed.has(name)) continue;
    if (!name.startsWith('app/') || /\.(exe|dll)$/i.test(name) ||
        (!name.startsWith('app/node_modules/') && privateFile(name.slice(4)))) {
      throw new Error('桌面更新包包含非程序文件。');
    }
  }
  for (const name of binaries) verifyBinary(files.get(name), name, version);
  let pkg, lock;
  try {
    pkg = JSON.parse(files.get('app/package.json'));
    lock = JSON.parse(files.get('app/package-lock.json'));
  } catch { throw new Error('桌面更新包中的应用信息无法读取。'); }
  if (pkg?.name !== product || lock?.name !== product || pkg.version !== version ||
      lock.version !== version || lock.packages?.['']?.version !== version) {
    throw new Error('桌面应用版本与所选更新包不一致。');
  }
}

// The installer creates an empty, private sibling of its final target and is
// responsible for discarding that directory if writing or startup fails.
export function unpackDesktop(bytes, stagingDir, version) {
  if (!fs.lstatSync(stagingDir).isDirectory() || fs.readdirSync(stagingDir).length) {
    throw new Error('桌面更新需要独立的空暂存目录。');
  }
  const root = fs.realpathSync(stagingDir);
  const files = readDesktopArchive(bytes, version);
  verifyContents(files, version);
  const folders = new Set();
  for (const [name, data] of files) {
    const subdir = name.slice(0, Math.max(0, name.lastIndexOf('/')));
    if (subdir && !folders.has(subdir)) {
      fs.mkdirSync(localPath(root, subdir, true), { recursive: true });
      folders.add(subdir);
    }
    fs.writeFileSync(localPath(root, name), data, { flag: 'wx' });
  }
}
