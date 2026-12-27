import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { requireOutputRoot } from '../core/config.mjs';
import { demoFiles, checkGitIndex } from '../core/release-check.mjs';
import { readReleaseArchive } from '../core/update-archive.mjs';
import { installedVersion, makeManifest, manifestName, verifyPackage, sha256 } from '../core/update-package.mjs';

const rootDir = path.resolve(import.meta.dirname, '..');
const { values } = parseArgs({ options: { 'out-root': { type: 'string' } } });
try {
  const dest = requireOutputRoot({ rootDir, outRootOverride: values['out-root'] });
  const version = installedVersion(rootDir);
  const name = 'product-marketing-workbench-' + version;
  const git = (...args) => execFileSync('git', args, { cwd: rootDir, maxBuffer: 32 * 1024 * 1024 });
  const index = checkGitIndex(rootDir);
  if (!index || index.blocked.length || git('status', '--porcelain', '--untracked-files=no').length) {
    throw new Error('发布前请提交已审核的文件，并检查 Git 索引。');
  }
  const commit = git('rev-parse', 'HEAD').toString().trim();
  const args = ['archive', '--format=zip', '--prefix=' + name + '/'];
  const files = readReleaseArchive(git(...args, commit), version);
  if (index.count !== files.size || demoFiles.some(f => !files.has(f))) throw new Error('发布包与 Git 索引不一致或示例缺失。');
  const manifest = makeManifest(files, version);
  fs.mkdirSync(dest, { recursive: true });
  const stage = fs.mkdtempSync(path.join(dest, '.package-'));
  const extra = path.join(stage, manifestName);
  try {
    fs.writeFileSync(extra, manifest, { flag: 'wx' });
    const zip = git(...args, '--add-file=' + extra, commit);
    verifyPackage(readReleaseArchive(zip, version), version);
    const target = path.join(dest, name + '-windows.zip');
    fs.writeFileSync(target, zip, { flag: 'wx' });
    console.log(JSON.stringify({ commit, target, trackedFiles: files.size, size: zip.length, sha256: sha256(zip) }, null, 2));
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = err.code === 'OUTPUT_PATH_REQUIRED' ? 2 : 1;
}
