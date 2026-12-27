import fs from 'node:fs';
import path from 'node:path';
import { pickFolderDialog } from './select-folder.mjs';
import { getLatestRelease, downloadRelease, compareVersions } from './update-source.mjs';
import { readReleaseArchive } from './update-archive.mjs';
import { installedVersion, readLocalPackage } from './update-package.mjs';
import { installPackage, updatePending } from './update-install.mjs';

function friendlyError(err) {
  if (err instanceof SyntaxError) return '安装文件或本机配置格式不正确，请检查后重试。';
  if (err.code) return '更新文件读写失败，请检查安装目录、访问权限和剩余空间。';
  return err.message;
}

async function installOnline(rootDir, currentVersion, release, progress, fetchImpl) {
  progress('正在下载并校验 Windows 更新包…');
  const bytes = await downloadRelease(release, { fetchImpl });
  const files = readReleaseArchive(bytes, release.version);
  return installPackage({ rootDir, currentVersion, files, version: release.version, progress });
}

// The browser can only confirm a version found by this server. URLs, target paths,
// digests and executable commands are never taken from an HTTP request.
export function createUpdater(rootDir, { fetchImpl } = {}) {
  const currentVersion = installedVersion(rootDir);
  const mode = fs.existsSync(path.join(rootDir, '.git')) ? 'git' : 'zip';
  let release;
  let state = updatePending(rootDir) ? 'error' : 'idle';
  let message = state === 'idle' ? '' : '检测到更新锁，请等待更新完成。异常中断请参阅 README 中的恢复说明。';
  const status = () => ({
    currentVersion, mode, state, message,
    latestVersion: release?.version || '', releaseUrl: release?.releaseUrl || '',
  });
  const locked = () => state === 'updating' || state === 'updated' || updatePending(rootDir);
  function failed(err) {
    state = 'error';
    message = friendlyError(err);
  }
  function check() {
    if (locked() || state === 'checking') return status();
    release = undefined;
    state = 'checking';
    message = '正在检查 GitHub 正式版…';
    getLatestRelease({ fetchImpl }).then(result => {
      release = result;
      state = compareVersions(result.version, currentVersion) > 0 ? 'available' : 'current';
      message = state === 'current' ? '已是最新版本。' : '发现新版 v' + result.version;
    }).catch(failed);
    return status();
  }
  function install(version) {
    if (mode !== 'zip' || state !== 'available' || release.version !== version) {
      throw Object.assign(new Error('请在 ZIP 版工作台中重新检查并确认最新版本。'), { status: 409 });
    }
    state = 'updating';
    installOnline(rootDir, currentVersion, release, text => { message = text; }, fetchImpl).then(() => {
      state = 'updated';
      message = '安装成功，请关闭原启动窗口，重新打开工作台.bat。';
    }).catch(failed);
    return status();
  }
  return { status, check, install, locked };
}

async function main() {
  const source = path.resolve(import.meta.dirname, '..');
  const offline = process.argv[2] === '--upgrade-old';
  const target = offline ? pickFolderDialog({ title: '请选择旧版本的安装目录（包含工作台.bat）' }) : source;
  if (!target) return console.log('已取消，未更改任何文件。');
  const rootDir = fs.realpathSync(target);
  if (fs.existsSync(path.join(rootDir, '.git'))) throw new Error('Git 克隆版请在原目录运行一键更新工作台.bat。');
  if (offline && fs.realpathSync(source) === rootDir) throw new Error('选中了新版目录，请改选原来的旧版目录。');
  const currentVersion = installedVersion(rootDir);
  const release = offline ? { version: installedVersion(source) } : await getLatestRelease();
  if (compareVersions(release.version, currentVersion) <= 0) return console.log('当前版本无需更新。');
  console.log('将原目录从 v' + currentVersion + ' 更新到 v' + release.version + '\n' + rootDir);
  const result = offline
    ? await installPackage({ rootDir, currentVersion, files: readLocalPackage(source), version: release.version, progress: console.log })
    : await installOnline(rootDir, currentVersion, release, console.log);
  console.log('备份目录 ' + result.backup);
  console.log('升级成功。请在原目录双击工作台.bat 启动 v' + result.version + '。');
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main().catch(err => {
    console.error('未完成升级。' + friendlyError(err));
    process.exitCode = 1;
  });
}
