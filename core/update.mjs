import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pickFolderDialog } from './select-folder.mjs';
import { getLatestRelease, downloadRelease, probeDownload, compareVersions, packageInfo } from './update-source.mjs';
import { updateConnection } from './update-network.mjs';
import { localPreviews } from './update-local.mjs';
import { readReleaseArchive } from './update-archive.mjs';
import { installedVersion, localPath, readLocalPackage, sha256 } from './update-package.mjs';
import { installPackage, updatePending } from './update-install.mjs';
import { prepareDesktop, restartAfterClose } from './desktop-update.mjs';

function friendlyError(err) {
  if (err instanceof SyntaxError) return '安装文件或本机配置格式不正确，请检查后重试。';
  if (err.code) return '更新文件读写失败，请检查安装目录、访问权限和剩余空间。';
  return err.message;
}

async function installRelease(rootDir, currentVersion, release, progress, options, localBytes) {
  progress(localBytes ? '正在重新校验本地 ZIP…' : '正在下载并校验 Windows 更新包…');
  const bytes = localBytes || await downloadRelease(release, {...options,progress});
  const files = readReleaseArchive(bytes, release.version);
  return installPackage({ rootDir, currentVersion, files, version: release.version, progress });
}

// Keep network preferences outside transferable workspaces. Only a mode and
// (for manual loopback) a port can survive a restart. Resolve the system or
// environment setting again on every request.
function connectionPreferences(workspace, profile) {
  function filename() {
    if (!profile || !path.isAbsolute(profile)) throw new Error('当前账户配置目录不可用。');
    const id = sha256(fs.realpathSync(workspace).toLowerCase()).slice(0, 24);
    return localPath(fs.realpathSync(profile), 'ProductMarketingWorkbench/network/' + id + '.json');
  }
  let saved;
  try {
    const target = filename();
    const stat = fs.lstatSync(target, { throwIfNoEntry: false });
    if (stat?.isFile() && stat.nlink === 1 && stat.size < 256) {
      saved = updateConnection(JSON.parse(fs.readFileSync(target, 'utf8')));
    }
  } catch {} // Missing, unreadable or malformed settings must not block startup.
  return {
    get saved() { return saved; },
    set(choice) {
      if (!choice && !saved) return;
      const target = filename();
      if (choice) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const temp = target + '.' + randomUUID();
        fs.writeFileSync(temp, JSON.stringify(updateConnection(choice)), { flag: 'wx' });
        try { fs.renameSync(temp, target); }
        finally { fs.rmSync(temp, { force: true }); }
      } else {
        fs.rmSync(target, { force: true });
      }
      saved = choice;
    },
  };
}

// Online installs are pinned to the server's GitHub metadata. Local installs
// require a separate, confirmed digest for the already inspected in-memory ZIP.
export function createUpdater(rootDir, { fetchImpl, desktop = false, workspace, onDesktopRestart,
  stageDesktop = prepareDesktop, startWorker = restartAfterClose, profile = process.env.LOCALAPPDATA } = {}) {
  const currentVersion = installedVersion(rootDir);
  const mode = desktop ? 'desktop' : fs.existsSync(path.join(rootDir, '.git')) ? 'git' : 'zip';
  const officialHashes = new Map();
  const previews = localPreviews(currentVersion, officialHashes);
  const preferences = connectionPreferences(workspace || rootDir, profile);
  let connection = preferences.saved || updateConnection();
  let release;
  let staged;
  const resume={};
  let downloadPercent;
  const progress=(text,percent)=>{message=text;downloadPercent=percent;};
  let switched = false;
  let restarting = false;
  let state = updatePending(rootDir) ? 'error' : 'idle';
  let message = state === 'idle' ? '' : '检测到更新锁，请等待更新完成。异常中断请参阅 README 中的恢复说明。';
  const status = () => ({
    currentVersion, mode, state, message, connection: { ...connection }, rememberConnection: Boolean(preferences.saved),
    ...(state==='updating' && Number.isFinite(downloadPercent) && {downloadPercent}),
    ...(desktop && { restartReady: Boolean(staged) && !restarting }),
    ...(switched && { switched:true }),
    latestVersion: release?.version || '', releaseUrl: release?.releaseUrl || '',
  });
  const locked = () => state === 'updating' || state === 'updated' || updatePending(rootDir);
  function failed(err) {
    state = 'error';
    message = friendlyError(err);
  }
  async function refresh(diagnose = false, remember) {
    release = undefined;
    state = 'checking';
    message = '正在检查 GitHub 正式版…';
    downloadPercent=undefined;
    const options = { fetchImpl, connection, desktop, diagnose };
    try {
      try {
        release = await getLatestRelease(options);
      } catch (error) {
        // A slow first connection must not block local work. Only retry the
        // read-only desktop version lookup, never a download or a publication.
        if (!desktop || diagnose || !error.timedOut) throw error;
        message = '连接 GitHub 较慢，正在重试一次…';
        release = await getLatestRelease(options);
      }
      if (!desktop) officialHashes.set(release.version, release.sha256);
      if (diagnose) {
        message = '版本接口已连通，正在检查官方下载地址…';
        await probeDownload(release, options);
      }
      state = compareVersions(release.version, currentVersion) > 0 ? 'available' : 'current';
      message = state === 'current'
        ? desktop && compareVersions(release.version, currentVersion) < 0 ? '当前为本机预览版，GitHub 正式版为 v' + release.version + '。' : '已是最新版本。'
        : '发现新版 v' + release.version;
      if (diagnose && typeof remember === 'boolean') {
        try {
          preferences.set(remember ? connection : undefined);
          message += remember ? ' 已记住更新连接。' : ' 下次启动将使用直连。';
        } catch {
          message += ' 本机连接偏好保存失败，仅本次生效。';
        }
      }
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
    const options = { fetchImpl, connection, resume };
    installRelease(rootDir, currentVersion, release, progress, options, localBytes).then(() => {
      state = 'updated';
      message = '安装成功，请关闭原启动窗口，重新打开工作台.bat。';
    }).catch(failed);
    return status();
  }
  function install(version) {
    if (desktop) {
      if (!workspace || !onDesktopRestart || locked() || state !== 'available' || release.version !== version ||
          compareVersions(version,currentVersion) <= 0) {
        throw Object.assign(new Error('请在桌面版重新检查并确认最新版本。'), { status:409 });
      }
      state = 'updating';
      message = '准备安装桌面版…';
      stageDesktop(workspace,version,{ fetchImpl,connection,progress,resume }).then(plan => {
        staged = plan;
        state = 'updated';
        message = '校验完成，即将重启并打开原工作空间。';
      }).catch(failed);
      return status();
    }
    if (mode !== 'zip' || locked() || state !== 'available' || release.version !== version) {
      throw Object.assign(new Error('请在 ZIP 版工作台中重新检查并确认最新版本。'), { status: 409 });
    }
    return start();
  }
  async function tools(action, body) {
    if (desktop && action !== 'diagnose') throw Object.assign(new Error('桌面版不使用浏览器版 ZIP 更新。'), { status: 409 });
    if (locked() || (state === 'checking' && action !== 'preview')) {
      throw Object.assign(new Error('请先等待当前更新操作结束，或检查是否需要恢复。'), { status: 409 });
    }
    try {
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('更新参数无效。');
      if (action === 'diagnose') {
        connection = updateConnection(body);
        return refresh(true, body.remember);
      }
      if (action === 'open-desktop') {
        if (process.platform !== 'win32' || body.confirmed !== true || body.version !== currentVersion ||
            compareVersions(currentVersion,'3.2.0') < 0) throw new Error('请核对 Windows 工作台版本并确认切换。');
        state = 'updating';
        message = '正在打开桌面版…';
        import('./desktop-bridge.mjs').then(({openDesktop}) =>
          openDesktop(rootDir,{fetchImpl,connection,progress,resume})).then(() => {
          switched = true;
          state = 'updated';
          message = '已在桌面版打开原工作空间。可以关闭浏览器页面及原启动窗口。';
        }).catch(failed);
        return status();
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
  async function restart(version) {
    if (!desktop || !staged || restarting || state !== 'updated' || version !== release.version) {
      throw Object.assign(new Error('请先完成桌面包下载和校验。'),{ status:409 });
    }
    restarting = true;
    try {
      await startWorker(staged);
      setTimeout(onDesktopRestart,350).unref();
      setTimeout(() => {
        // The host may have refused a normal close. Do not leave it locked.
        restarting = false;
        staged = null;
        failed(new Error('原窗口未关闭。请保存后重试。'));
      }, 65000).unref();
    } catch (error) {
      staged = null;
      restarting = false;
      failed(error);
      throw Object.assign(new Error(message), { status:409 });
    }
  }
  return { status, check, install, locked, tools, restart };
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
  const options = { connection: connectionPreferences(rootDir, process.env.LOCALAPPDATA).saved, progress: console.log };
  const release = offline ? { version: installedVersion(source) } : await getLatestRelease(options);
  if (compareVersions(release.version, currentVersion) <= 0) {
    console.log('当前版本无需更新。');
    const { openDesktop } = await import('./desktop-bridge.mjs');
    return openDesktop(rootDir, options);
  }
  console.log('将原目录从 v' + currentVersion + ' 更新到 v' + release.version + '\n' + rootDir);
  const result = offline
    ? await installPackage({ rootDir, currentVersion, files: readLocalPackage(source), version: release.version, progress: console.log })
    : await installRelease(rootDir, currentVersion, release, console.log, options);
  console.log('备份目录 ' + result.backup);
  console.log('升级成功。正在切换到桌面版。');
  const { openDesktop } = await import('./desktop-bridge.mjs');
  await openDesktop(rootDir, options);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main().catch(err => {
    console.error('未完成升级。' + friendlyError(err));
    process.exitCode = 1;
  });
}
