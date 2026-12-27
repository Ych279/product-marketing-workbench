import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { compareVersions } from './update-source.mjs';
import { installedVersion, localPath, manifestName, sha256, verifyPackage } from './update-package.mjs';

const exec = promisify(execFile);
const history = '.workbench-updates';
const editable = /^(?:products\/|packs\/|templates\/|workflows\/(?:.*\/templates\/|.*\.(?:css|ya?ml|json)$))/i;
// v2.1 had no manifest. Upgrade only the three unchanged, superseded demo texts.
// The 2.1–2.3 archives shared this stock KB placeholder. Never replace a
// custom workflow in a manifestless install on the strength of its name alone.
const legacyKb = 'd0efde58a5a4e4eba14750bbfaa69a0a078c7d12bc56902b553da6bab3439d6c';
// Stock placeholder shipped unchanged in Windows v2.1.0 through v2.5.0.
const legacyDaily = 'b709813cec5c1f5961d0e9de320106b54626db59e759c7efff19cd6ebae5bb65';
const legacyDemo = {
  'products/studio-demo/spec.yaml': '087ac2254a7b7369b035eeb568e8fd3f14679dc16c7d410c5a3fb130ce3a51ba',
  'products/studio-demo/tables/series-models.csv': '4098c6a964696ed179a1f0729959d6791ab8cae5ca07d41dc96c6e1d2f9ccab3',
  'products/studio-demo/tables/specs.csv': '6e9d5956da192e2de7a46071124503821d6c29a872ac0e71074a3c33805685ab',
};

// Match only configured subdirectories in this installation. Choosing the
// installation itself or a parent as output root must not block all updates.
function dataDirectories(root) {
  const config = localPath(root, 'workbench.config.json');
  if (!fs.existsSync(config)) return [];
  const paths = JSON.parse(fs.readFileSync(config, 'utf8'))?.paths;
  return [paths?.outputRoot, paths?.productsDir, paths?.kbDir]
    .filter(value => typeof value === 'string' && value.trim())
    .map(value => path.relative(root, path.resolve(root, value.trim())))
    .filter(dir => dir && !path.isAbsolute(dir) && dir !== '..' && !dir.startsWith('..' + path.sep))
    .map(dir => dir.replaceAll('\\', '/').toLowerCase() + '/');
}

function planChanges(root, files, version, directories) {
  const manifest = localPath(root, manifestName);
  const hasManifest = fs.existsSync(manifest);
  const original = hasManifest ? JSON.parse(fs.readFileSync(manifest, 'utf8')).files : {};
  const changes = [];
  const preserved = [];
  for (const [name, bytes] of files) {
    const target = localPath(root, name);
    const exists = fs.existsSync(target);
    // New official workflows can collide with an existing user workflow. Do
    // not replace its code, or anything in a user-selected data directory.
    const inDataDir = directories.some(dir => name.toLowerCase().startsWith(dir));
    const localWorkflow = hasManifest && name.startsWith('workflows/');
    const previous = exists ? fs.readFileSync(target) : null;
    if (previous?.equals(bytes)) continue;
    if (exists && (editable.test(name) || inDataDir || localWorkflow)) {
      const stock = original[name] === sha256(previous) ||
        (name === 'workflows/daily-content/workflow.yaml' && !inDataDir && !original[name] &&
          /^2\.[1-5]\.0$/.test(version) && legacyDaily === sha256(previous.toString().replaceAll('\r\n', '\n'))) ||
        (name === 'workflows/kb-manager/workflow.yaml' && !original[name] &&
          ['2.1.0','2.2.0','2.3.0'].includes(version) && legacyKb === sha256(previous.toString().replaceAll('\r\n','\n'))) ||
        (version === '2.1.0' && legacyDemo[name] === sha256(previous.toString().replaceAll('\r\n', '\n')));
      if (!stock) {
        preserved.push(name);
        continue;
      }
    }
    changes.push({ name, bytes, previous });
  }
  // Write the installed version last.
  changes.sort((a, b) => Number(a.name === 'package.json') - Number(b.name === 'package.json'));
  return { changes, preserved };
}

function needsDependencies(root, files) {
  const lock = JSON.parse(files.get('package-lock.json'));
  const old = localPath(root, 'package-lock.json');
  if (!fs.existsSync(old)) return true;
  const previous = JSON.parse(fs.readFileSync(old, 'utf8'));
  const modules = packages => Object.entries(packages).filter(([name]) => name);
  if (JSON.stringify(modules(previous.packages)) !== JSON.stringify(modules(lock.packages))) return true;
  return Object.entries(lock.packages[''].dependencies).some(([name, version]) => {
    const pkg = localPath(root, 'node_modules/' + name + '/package.json');
    return !fs.existsSync(pkg) || JSON.parse(fs.readFileSync(pkg, 'utf8')).version !== version;
  });
}

async function prepareDependencies(dir) {
  const args = ['ci', '--include=optional', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline'];
  const win = process.platform === 'win32';
  try {
    await exec(win ? 'cmd.exe' : 'npm', win ? ['/d', '/c', 'npm.cmd', ...args] : args,
      { cwd: dir, timeout: 180_000, windowsHide: true });
  } catch {
    throw new Error('新版依赖准备失败，原安装未改动。请检查 npm 和网络后重试。');
  }
}

async function selfCheck(root) {
  const options = { cwd: root, windowsHide: true, timeout: 45_000 };
  try {
    // This installer owns startup. Only pre-3.x clients require the
    // compatibility handoff from the validation step.
    await exec(process.execPath, ['core/doctor.mjs'], { ...options,env:{...process.env,PMW_NO_DESKTOP_HANDOFF:'1'} });
    await exec(process.execPath, ['--check', 'core/studio/public/app.js'], options);
    await exec(process.execPath, ['--input-type=module', '-e',
      "import {createStudioServer} from './core/studio/server.mjs'; createStudioServer()"], options);
  } catch {
    throw new Error('新版自检失败。请检查本机环境与工作流配置。');
  }
}

function writeNew(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data, { flag: 'wx' });
}

async function apply(root, files, version, currentVersion, dir, progress) {
  const backup = path.join(dir, 'backup');
  const stage = path.join(dir, 'stage');
  const directories = dataDirectories(root);
  const { changes, preserved } = planChanges(root, files, currentVersion, directories);
  const swap = needsDependencies(root, files);
  if (swap && directories.some(dir => dir.startsWith('node_modules/'))) {
    throw new Error('个人资料目录位于将被替换的 node_modules 内。请先移出资料并修改目录设置，原安装未改动。');
  }
  const modules = localPath(root, 'node_modules', true);
  const journal = {
    from: currentVersion, to: version, preserved, dependenciesChanged: swap,
    added: changes.filter(entry => !entry.previous).map(entry => entry.name),
    replaced: changes.filter(entry => entry.previous).map(entry => entry.name),
  };
  progress('正在备份将要替换的文件…');
  for (const { name, previous, bytes } of changes) {
    if (previous) writeNew(path.join(backup, name), previous);
    writeNew(path.join(stage, name), bytes);
  }
  const record = path.join(dir, 'changes.json');
  writeNew(record, JSON.stringify(journal, null, 2));
  if (swap) {
    progress('正在单独准备新版依赖…');
    for (const name of ['package.json', 'package-lock.json']) {
      if (!fs.existsSync(path.join(stage, name))) writeNew(path.join(stage, name), files.get(name));
    }
    await prepareDependencies(stage);
  }

  const undo = [];
  try {
    progress('正在安装新版，请勿关闭启动窗口…');
    // Keep the swap synchronous. All replacement files and backups are on the same volume.
    if (swap) {
      if (fs.existsSync(modules)) {
        const old = path.join(backup, 'node_modules');
        fs.renameSync(modules, old);
        undo.push(() => fs.renameSync(old, modules));
      }
      const fresh = path.join(stage, 'node_modules');
      fs.renameSync(fresh, modules);
      undo.push(() => fs.renameSync(modules, fresh));
    }
    for (const { name, previous, bytes } of changes) {
      const target = localPath(root, name);
      if (previous ? !fs.readFileSync(target).equals(previous) : fs.existsSync(target)) {
        throw new Error('安装期间文件发生变化，请停止其他操作后重试。');
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const fresh = path.join(stage, name);
      fs.renameSync(fresh, target);
      undo.push(() => {
        if (!fs.readFileSync(localPath(root, name)).equals(bytes)) {
          throw new Error('文件已被其他程序改动，已停止覆盖。');
        }
        if (previous) {
          fs.copyFileSync(path.join(backup, name), fresh, fs.constants.COPYFILE_EXCL);
          fs.renameSync(fresh, target);
        } else fs.renameSync(target, fresh);
      });
    }
    progress('正在检查依赖、工作流和启动入口…');
    await selfCheck(root);
    writeNew(path.join(dir, 'installed'), version);
    return { version, backup: dir, preserved };
  } catch (err) {
    let failed = false;
    for (const restore of undo.reverse()) {
      try { restore(); } catch { failed = true; }
    }
    if (failed) {
      throw Object.assign(new Error('自动回滚未完成。请停止使用工作台，按 .workbench-updates 中的 changes.json 和 backup 恢复。'),
        { recoveryRequired: true });
    }
    throw new Error((err.code ? '文件被占用或不可写。' : err.message) + ' 已回滚到 v' + currentVersion + '。');
  }
}

export function updatePending(root) {
  return fs.existsSync(path.join(root, history, 'updating.lock'));
}

export async function installPackage({ rootDir, files, version, currentVersion, progress = () => {} }) {
  const root = fs.realpathSync(rootDir);
  if (fs.existsSync(path.join(root, '.git'))) throw new Error('Git 克隆版请使用一键更新工作台.bat。');
  if (installedVersion(root) !== currentVersion || compareVersions(version, currentVersion) <= 0) {
    throw new Error('安装版本已变化或无需升级，请重新打开工作台。');
  }
  verifyPackage(files, version);
  const base = localPath(root, history, true);
  fs.mkdirSync(base, { recursive: true });
  const lock = path.join(base, 'updating.lock');
  try {
    writeNew(lock, String(process.pid));
  } catch (err) {
    if (err.code === 'EEXIST') throw new Error('已有更新任务，或上次更新意外中断。请查看 README 中的恢复说明。');
    throw err;
  }
  let dir;
  let recoveryRequired = false;
  try {
    dir = fs.mkdtempSync(path.join(base, 'v' + currentVersion + '-' + Date.now() + '-'));
    return await apply(root, files, version, currentVersion, dir, progress);
  } catch (err) {
    recoveryRequired = err.recoveryRequired;
    throw err;
  } finally {
    // Only temporary files in this transaction. Keep backup and changes.json.
    if (!recoveryRequired) {
      if (dir) try { fs.rmSync(path.join(dir, 'stage'), { recursive: true, force: true }); } catch {}
      fs.unlinkSync(lock);
    }
  }
}
