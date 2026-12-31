import fs from 'node:fs';
import path from 'node:path';
import { demoFiles } from './release-check.mjs';

// Desktop workspaces own data, not executable modules. The mapping is set by
// the trusted launcher, never by a workspace file or a workflow declaration.
const roots = new Map();
const marker = '.pmw-workspace.json';
const workflows = ['pdp-generator', 'ecommerce-detail', 'kb-manager', 'daily-content', 'product-table'];
const templates = {
  'pdp-generator': ['hifi-flagship', 'catalog-clean', 'compact-cards', 'retro-acoustic', 'stage-teal'],
  'ecommerce-detail': ['ecom-flagship', 'ecom-conversion', 'ecom-clean-light', 'ecom-warm-story', 'ecom-stage-orange',
    'ecom-kit-studio', 'ecom-kit-light', 'ecom-kit-focus'],
};
// Only these public files are seeded. Never copy a whole products, workflows,
// or application directory (it may contain local edits, credentials, or code).
const defaults = [
  ...demoFiles, 'workflows/registry.json', 'workflows/product-table/sample/demo-catalog.csv',
  ...workflows.map(id => 'workflows/' + id + '/workflow.yaml'),
  'packs/audio-hifi/rules.yaml',
  ...['base', 'dark-gold', 'studio-silver', 'warm-tube'].map(name => 'packs/audio-hifi/themes/' + name + '.css'),
];
for (const [id, names] of Object.entries(templates)) {
  const prefix = 'workflows/' + id + '/templates/';
  defaults.push(prefix + 'registry.json');
  for (const name of names) defaults.push(prefix + name + '/template.yaml', prefix + name + '/override.css');
}

function inside(root, target) {
  const rel = path.relative(root, target);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}

function key(dir) {
  const resolved = path.resolve(dir);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function programRoot(rootDir) {
  return roots.get(key(rootDir)) || rootDir;
}

function installRoot(app) {
  return path.basename(app).toLowerCase() === 'app' && fs.existsSync(path.join(app, '..', '工作台.exe'))
    ? path.dirname(app) : app;
}

function insideApplication(app, target) {
  const install = installRoot(app);
  // Only developers running the source checkout can use its ignored test area.
  const dev = install === app && fs.existsSync(path.join(app, '.git')) && inside(path.join(app, 'workspace-out'), target);
  return !dev && inside(install, target);
}

// Resolve the nearest existing parent so a junction cannot hide a new folder
// inside the desktop application. Allow disconnected drives in old settings.
function resolvedTarget(dir, workspace = false) {
  let ancestor = dir;
  while (!fs.lstatSync(ancestor, { throwIfNoEntry: false })) {
    if (path.dirname(ancestor) === ancestor) {
      if (!workspace) return dir;
      throw new Error('工作空间所在磁盘不可用。');
    }
    ancestor = path.dirname(ancestor);
  }
  if (workspace) {
    const info = fs.lstatSync(ancestor);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('请选择真实文件夹，不支持链接。');
  }
  return path.join(fs.realpathSync(ancestor), path.relative(ancestor, dir));
}

export function assertPersonalPath(rootDir, target) {
  if (!target || !roots.size) return;
  const app = roots.get(key(rootDir));
  if (!app) return;
  const dir = path.resolve(rootDir, target);
  if (insideApplication(app, dir) || insideApplication(app, resolvedTarget(dir))) {
    throw Object.assign(new Error('请选择桌面版程序文件夹以外的目录保存个人资料，避免升级时丢失。'), {
      code: 'DESKTOP_PROGRAM_PATH', status: 400,
    });
  }
}

// Reject links in every existing component before seeding anything, including
// empty junctions and dangling links. Never inspect the user's product tree.
function checked(root, relative, directory = false) {
  const parts = relative.split('/');
  let file = root;
  for (const [i, part] of parts.entries()) {
    file = path.join(file, part);
    const info = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!info) continue;
    const folder = directory || i < parts.length - 1;
    if (info.isSymbolicLink() || (folder ? !info.isDirectory() : !info.isFile() || info.nlink !== 1)) {
      throw new Error('工作空间包含链接或文件类型冲突，请检查 ' + relative);
    }
  }
  return file;
}

function workspaceKind(dir) {
  if (!fs.existsSync(dir) || !fs.readdirSync(dir).length) return 'new';
  const file = checked(dir, marker);
  if (fs.existsSync(file)) {
    if (JSON.parse(fs.readFileSync(file, 'utf8')).schema !== 1) throw new Error('工作空间格式不受支持，请检查桌面版版本。');
    return 'desktop';
  }
  const pkg = checked(dir, 'package.json');
  if (fs.existsSync(pkg) && fs.existsSync(checked(dir, 'workflows/registry.json')) &&
      JSON.parse(fs.readFileSync(pkg, 'utf8')).name === 'product-marketing-workbench') return 'legacy';
  throw new Error('该文件夹已有其他资料。请选择空文件夹、已有工作空间或旧版工作台安装目录。');
}

export function prepareDesktopWorkspace({ appRoot, workspace }) {
  if (typeof workspace !== 'string' || !path.isAbsolute(workspace)) {
    throw new Error('请先选择个人工作空间的完整路径。');
  }
  const app = fs.realpathSync(appRoot);
  const root = resolvedTarget(path.resolve(workspace), true);
  if (inside(root, installRoot(app)) || insideApplication(app, root)) {
    throw new Error('请将个人工作空间放在桌面版程序文件夹以外，避免更新或删除程序时丢失资料。');
  }

  const kind = workspaceKind(root);
  for (const name of ['data', 'kb', 'drafts', 'inbox']) checked(root, name, true);
  checked(root, 'workbench.config.json');
  checked(root, 'workbench.config.example.json');
  const missing = [];
  for (const entry of defaults) {
    const target = checked(root, entry);
    if (fs.existsSync(target)) continue;
    const source = checked(app, entry);
    if (!fs.existsSync(source)) throw new Error('桌面版缺少内置资料，请重新解压完整程序。' + entry);
    missing.push({ source, target });
  }
  if (kind === 'new') {
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, marker), '{"schema":1}\n', { flag: 'wx' });
  }
  // Reopening an interrupted setup only adds files that are still missing.
  // Do not replace user customizations or write settings on their behalf.
  for (const { source, target } of missing) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
  }
  roots.set(key(root), app);
  return root;
}

export function desktopChildRoot(appRoot) {
  const workspace = process.env.PMW_DESKTOP_WORKSPACE;
  if (workspace === undefined) return appRoot;
  const root = prepareDesktopWorkspace({ appRoot, workspace });
  process.chdir(root); // Preserve relative paths saved by earlier ZIP versions.
  return root;
}

export function workflowEntry(rootDir, id, definition) {
  const app = programRoot(rootDir);
  if (app === rootDir) return path.join(definition.dir, 'steps.mjs');
  if (!workflows.includes(id) || definition.id !== id) {
    throw new Error('桌面版只执行与内置工作流编号一致的程序模块。');
  }
  return checked(app, 'workflows/' + id + '/steps.mjs');
}
