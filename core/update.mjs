import fs from 'node:fs';
import path from 'node:path';
import { pickFolderDialog } from './select-folder.mjs';
import { getLatestRelease, downloadRelease, probeDownload, compareVersions, packageInfo } from './update-source.mjs';
import { updateConnection } from './update-network.mjs';
import { localPreviews } from './update-local.mjs';
import { readReleaseArchive } from './update-archive.mjs';
import { installedVersion, readLocalPackage } from './update-package.mjs';
import { installPackage, updatePending } from './update-install.mjs';

function friendlyError(err) {
  if (err instanceof SyntaxError) return '安装文件或本机配置格式不正确，请检查后重试。';
  if (err.code) return '更新文件读写失败，请检查安装目录、访问权限和剩余空间。';
  return err.message;
}

async function installRelease(rootDir, currentVersion, release, progress, options, localBytes) {
  progress(localBytes ? '正在重新校验本地 ZIP…' : '正在下载并校验 Windows 更新包…');
  const bytes = localBytes || await downloadRelease(release, options);
  const files = readReleaseArchive(bytes, release.version);
  return installPackage({ rootDir, currentVersion, files, version: release.version, progress });
}

// Online installs are pinned to the server's GitHub metadata. Local installs
// require a separate, confirmed digest for the already inspected in-memory ZIP.
export function createUpdater(rootDir, { fetchImpl } = {}) {
  const currentVersion = installedVersion(rootDir);
  const mode = fs.existsSync(path.join(rootDir, '.git')) ? 'git' : 'zip';
  const officialHashes = new Map();
  const previews = localPreviews(currentVersion, officialHashes);
  let connection = updateConnection();
  let release;
  let state = updatePending(rootDir) ? 'error' : 'idle';
  let message = state === 'idle' ? '' : '检测到更新锁，请等待更新完成。异常中断请参阅 README 中的恢复说明。';
  const status = () => ({
    currentVersion, mode, state, message, connection: { ...connection },
    latestVersion: release?.version || '', releaseUrl: release?.releaseUrl || '',
  });
  const locked = () => state === 'updating' || state === 'updated' || updatePending(rootDir);
  function failed(err) {
    state = 'error';
    message = friendlyError(err);
  }
  async function refresh(diagnose = false) {
    release = undefined;
    state = 'checking';
    message = '正在检查 GitHub 正式版…';
    const options = { fetchImpl, connection };
    try {
      release = await getLatestRelease(options);
      officialHashes.set(release.version, release.sha256);
      if (diagnose) {
        message = '版本接口已连通，正在检查官方下载地址…';
        await probeDownload(release, options);
      }
      state = compareVersions(release.version, currentVersion) > 0 ? 'available' : 'current';
      message = state === 'current' ? '已是最新版本。' : '发现新版 v' + release.version;
    } catch (err) {
      failed(err);
      if (diagnose) message = (release ? '版本接口已连通，下载地址检查失败。' : '版本接口检查失败。') + message;
    }
    return status();
  }
  function check() {
    if (!locked() && state !== 'checking') void refresh();
    return status();
  }
  function start(localBytes) {
    previews.clear();
    state = 'updating';
    const options = { fetchImpl, connection };
    installRelease(rootDir, currentVersion, release, text => { message = text; }, options, localBytes).then(() => {
      state = 'updated';
      message = '安装成功，请关闭原启动窗口，重新打开工作台.bat。';
    }).catch(failed);
    return status();
  }
  function install(version) {
    if (mode !== 'zip' || locked() || state !== 'available' || release.version !== version) {
      throw Object.assign(new Error('请在 ZIP 版工作台中重新检查并确认最新版本。'), { status: 409 });
    }
    return start();
  }
  async function tools(action, body) {
    if (locked() || (state === 'checking' && action !== 'preview')) {
      throw Object.assign(new Error('请先等待当前更新操作结束，或检查是否需要恢复。'), { status: 409 });
    }
    try {
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('更新参数无效。');
      if (action === 'diagnose') {
        connection = updateConnection(body);
        return refresh(true);
      }
      if (mode !== 'zip') throw new Error('Git 克隆版不能安装 ZIP，请使用一键更新工作台.bat。');
      if (action === 'preview') return previews.preview(body);
      if (action === 'install-local') {
        const { version, bytes } = previews.take(body);
        release = { version, releaseUrl: packageInfo(version).releaseUrl };
        return start(bytes);
      }
      throw new Error('未知的更新操作。');
    } catch (err) {
      throw Object.assign(new Error(friendlyError(err)), { status: 400 });
    }
  }
  return { status, check, install, locked, tools };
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
    : await installRelease(rootDir, currentVersion, release, console.log);
  console.log('备份目录 ' + result.backup);
  console.log('升级成功。请在原目录双击工作台.bat 启动 v' + result.version + '。');
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main().catch(err => {
    console.error('未完成升级。' + friendlyError(err));
    process.exitCode = 1;
  });
}
