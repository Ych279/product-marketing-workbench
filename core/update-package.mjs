import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { validateReleasePaths } from './update-archive.mjs';
import { compareVersions } from './update-source.mjs';
import { privateFile } from './release-check.mjs';

export const manifestName = '.release-files.json';
const appName = 'product-marketing-workbench';
const requiredFiles = ['package.json', 'package-lock.json', 'core/doctor.mjs', 'core/update.mjs',
  'core/studio/server.mjs', 'core/studio/public/app.js', 'core/studio/public/index.html',
  '工作台.bat', '一键更新工作台.bat', '升级旧版.bat', 'scripts/ensure-deps.bat', '.gitignore'];
const allowed = /^(?:(?:core|scripts|workflows|products|packs|skills|templates)\/.+|[\w\-一-龥]+\.(?:md|bat)|package(?:-lock)?\.json|workbench\.config\.example\.json|\.gitattributes|\.gitignore|LICENSE)$/;

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Check every component, including dangling junctions, before reading or replacing files.
export function localPath(root, relative, directory = false) {
  let current = root;
  const parts = relative.split('/');
  for (const [i, part] of parts.entries()) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!stat) continue;
    if (stat.isSymbolicLink() || (directory || i < parts.length - 1 ? !stat.isDirectory() : !stat.isFile())) {
      throw new Error('更新路径含链接或文件类型冲突，请检查 ' + relative);
    }
  }
  return current;
}

export function installedVersion(root) {
  const pkg = JSON.parse(fs.readFileSync(localPath(root, 'package.json'), 'utf8'));
  if (pkg.name !== appName || !fs.existsSync(localPath(root, 'core/studio/server.mjs'))) {
    throw new Error('请选择包含工作台.bat 的产品营销工作台安装目录。');
  }
  compareVersions(pkg.version, pkg.version);
  return pkg.version;
}

function checkList(paths) {
  const keys = new Set(paths);
  validateReleasePaths(keys);
  if (keys.size > 4096 || requiredFiles.some(f => !keys.has(f))) throw new Error('安装包不完整，请重新下载 Windows 版。');
  for (const name of keys) {
    if (!allowed.test(name) || privateFile(name)) throw new Error('安装包含非发布文件，已停止更新。');
  }
}

export function makeManifest(files, version) {
  checkList(files.keys());
  const hashes = Object.fromEntries([...files].map(([name, bytes]) => [name, sha256(bytes)]));
  return Buffer.from(JSON.stringify({ version, files: hashes }, null, 2) + '\n');
}

// Only files in the original release manifest can be transferred from an extracted
// Windows package. Local settings, user-added products and backups are never enumerated.
export function readLocalPackage(root) {
  const manifest = localPath(root, manifestName);
  if (!fs.existsSync(manifest)) throw new Error('请下载 Releases 中的 Windows ZIP，完整解压后再运行升级旧版.bat。');
  const bytes = fs.readFileSync(manifest);
  const names = Object.keys(JSON.parse(bytes).files);
  checkList(names);
  const files = new Map([[manifestName, bytes]]);
  for (const name of names) files.set(name, fs.readFileSync(localPath(root, name)));
  return files;
}

export function verifyPackage(files, version) {
  if (!files.has(manifestName)) throw new Error('更新包缺少文件校验清单。');
  const info = JSON.parse(files.get(manifestName));
  const pkg = JSON.parse(files.get('package.json'));
  const lock = JSON.parse(files.get('package-lock.json'));
  const names = Object.keys(info.files);
  checkList(names);
  if (pkg.name !== appName || [info.version, pkg.version, lock.version, lock.packages[''].version].some(v => v !== version)) {
    throw new Error('安装包与目标版本不一致。');
  }
  if (names.length + 1 !== files.size || names.some(name => !files.has(name) || sha256(files.get(name)) !== info.files[name])) {
    throw new Error('安装文件校验失败，请重新解压官方 Windows ZIP 后重试。');
  }
}
