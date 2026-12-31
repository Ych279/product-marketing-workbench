// A local, user-selected copy of business data. Never load a module, program
// path or database schema supplied by a workspace or a transfer folder.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { once } from 'node:events';
import { requireOutputRoot } from './config.mjs';
import { pickFolderDialog } from './select-folder.mjs';
import { withLibrary } from '../workflows/kb-manager/store.mjs';
import { normalizeFlyerExtras } from '../workflows/pdp-generator/flyer-extras.mjs';
import { normalizeFlyerPhotoProcessing } from '../workflows/pdp-generator/flyer-photos.mjs';
import { normalizeFlyerOutputs } from '../workflows/pdp-generator/flyer-outputs.mjs';
import { normalizeEcommerceOutputs } from '../workflows/ecommerce-detail/outputs.mjs';

const app = fs.realpathSync(path.resolve(import.meta.dirname, '..'));
const install = path.basename(app) === 'app' && fs.existsSync(path.join(app, '../工作台.exe')) ? path.dirname(app) : app;
const manifest = '工作台迁移清单.json';
const configName = 'workbench.config.json';
const marker = '.pmw-workspace.json';
const mb = 1024 * 1024;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const stat = name => fs.lstatSync(name, { throwIfNoEntry: false });
const inside = (base, file) => {
  const rel = path.relative(base, file);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
};
function check(ok, message = '迁移资料不完整或格式不受支持，请重新导出。') {
  if (!ok) throw new Error(message);
}

function directory(name) {
  check(typeof name === 'string' && path.isAbsolute(name) &&
    (process.platform !== 'win32' || /^[a-z]:[\\/]/i.test(name)), '请选择本地磁盘上的文件夹。');
  const folder = path.resolve(name);
  for (let at = folder; path.dirname(at) !== at; at = path.dirname(at)) {
    check(stat(at)?.isDirectory(), '请选择存在的文件夹，不支持目录链接。');
  }
  const real = fs.realpathSync(folder);
  check(!inside(install, real) || (fs.existsSync(path.join(app, '.git')) && inside(path.join(app,'workspace-out'),real)),
    '请选择程序文件夹以外的位置。');
  if (process.env.LOCALAPPDATA) {
    check(!inside(path.resolve(process.env.LOCALAPPDATA,'ProductMarketingWorkbench'),real),
      '请将资料和工作空间放在本机安装与缓存目录以外。');
  }
  return real;
}

function relative(name) {
  check(typeof name === 'string' && name.length <= 600 && name.split('/').every(part =>
    part && !/[<>:"\\|?*\x00-\x1f]|[. ]$/.test(part) &&
    !/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(part)), '迁移文件名或相对路径无效。');
  return name;
}

function entry(root, name, dir = false) {
  const parts = relative(name).split('/');
  let at = root;
  for (const [i,part] of parts.entries()) {
    at = path.join(at, part);
    const info = stat(at);
    if (info) check(!info.isSymbolicLink() &&
      (dir || i + 1 !== parts.length ? info.isDirectory() : info.isFile() && info.nlink === 1),
    '迁移目录含链接或文件类型冲突，请检查 ' + name);
  }
  return at;
}

function read(root, name, limit = 128 * mb) {
  const file = entry(root, name);
  const info = stat(file);
  check(info && info.size <= limit, '文件缺失或超出迁移大小限制，请检查 ' + name);
  const fd = fs.openSync(file,'r');
  try {
    const same = () => {
      const current = fs.fstatSync(fd);
      return current.ino === info.ino && current.dev === info.dev && current.nlink === 1 &&
        current.mtimeMs === info.mtimeMs && current.size === info.size;
    };
    const message = '文件正在变化，请关闭相关程序后重试。';
    check(same(),message);
    const bytes = fs.readFileSync(fd);
    check(bytes.length === info.size && same() && stat(file)?.ino === info.ino,message);
    return bytes;
  } finally { fs.closeSync(fd); }
}
const json = (root, name) => JSON.parse(read(root, name, 32 * mb).toString('utf8'));
function write(root, name, bytes) {
  const file = entry(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes, { flag:'wx', mode:0o600 });
}

function fresh(source, outRoot, action, fn) {
  const parent = directory(requireOutputRoot({ rootDir:app, outRootOverride:outRoot ?? '' }));
  check(typeof outRoot === 'string' && path.isAbsolute(outRoot), '请选择完整的目标目录。');
  check(!inside(source,parent), '请将迁移目标放在来源文件夹以外。');
  const prefix = action + '-' + new Date().toISOString().slice(0,10) + '-';
  const folder = fs.mkdtempSync(path.join(parent,prefix));
  const id = stat(folder);
  try {
    fn(folder);
    return folder;
  } catch (error) {
    // Remove only our own newly allocated folder. Keep the source and prior
    // backups even if a different process has changed the destination.
    const now = stat(folder);
    if (now?.isDirectory() && now.ino === id.ino && now.dev === id.dev &&
        path.dirname(folder) === parent && fs.realpathSync(folder) === folder) {
      fs.rmSync(folder, { recursive:true, force:true });
    }
    throw error;
  }
}

const ignored = /^(?:\.|output|node_modules$|workspace-out$|index$|(?:详情彩页|电商详情页|产品选表|每日发文|发布台账)$)|(?:^|[. _-])(?:credentials?|secrets?|api[-_ ]?keys?|passwords?|tokens?|cookies?)(?:[. _-]|$)|密钥|密码|令牌/i;
function portable(name) {
  if (name.split('/').some(part => ignored.test(part))) return false;
  return name === 'data/assistant-preferences.json' ||
    /^data\/brand-logos\/[a-f0-9]{24}_[^/]+\.png$/.test(name) ||
    /^data\/table-schemas\/[a-f0-9-]{36}\.json$/.test(name) ||
    /^packs\/audio-hifi\/(?:rules\.yaml|themes\/[^/]+\.css)$/.test(name) ||
    /^workflows\/(?:registry\.json|(?:pdp-generator|ecommerce-detail|product-table|daily-content|kb-manager)\/workflow\.yaml)$/.test(name) ||
    /^workflows\/(?:pdp-generator|ecommerce-detail)\/templates\/(?:registry\.json|[^/]+\/(?:template\.yaml|override\.css))$/.test(name) ||
    /^(?:inbox|kb|drafts)\/.+\.(?:pdf|png|jpe?g|webp|gif|bmp|docx|xlsx|xlsm|csv|md|txt|ya?ml)$/i.test(name) ||
    /^products\/[^/]+\/(?:spec\.yaml|(?:images\/|tables\/)?[^/]+\.(?:jpe?g|png|webp|gif|avif|bmp|svg|csv|xlsx|xlsm))$/i.test(name);
}

// Reconstruct just the presentation settings. Neither the complete config
// nor secrets, provider endpoints, publishing credentials or drive paths move.
function design(config) {
  const safe = {};
  for (const kind of ['renderDefaults','mcpDesigns']) {
    for (const workflow of ['pdp-generator','ecommerce-detail']) {
      const src = config?.[kind]?.[workflow];
      if (!src || typeof src !== 'object') continue;
      const item = {};
      if (workflow === 'ecommerce-detail' && src.ecommerceOutputs !== undefined) {
        item.ecommerceOutputs = normalizeEcommerceOutputs(src.ecommerceOutputs);
      }
      for (const key of ['template','preset','logo','logoPosition','logoSize','imageFit']) {
        if (typeof src[key] === 'string' && /^[\w-]{0,128}$/.test(src[key])) item[key] = src[key];
      }
      if (workflow === 'pdp-generator' && src.flyerExtras !== undefined) {
        item.flyerExtras = normalizeFlyerExtras(src.flyerExtras);
      }
      if (workflow === 'pdp-generator' && src.flyerPhotoProcessing !== undefined) {
        item.flyerPhotoProcessing = normalizeFlyerPhotoProcessing(src.flyerPhotoProcessing,item.imageFit,kind==='mcpDesigns');
      }
      if (workflow === 'pdp-generator' && src.flyerOutputs !== undefined) {
        item.flyerOutputs = normalizeFlyerOutputs(src.flyerOutputs);
      }
      if (src.options) {
        const options = {};
        for (const key of ['width','maxSliceHeight']) if (Number.isInteger(src.options[key])) options[key] = src.options[key];
        for (const key of ['format','theme']) if (typeof src.options[key] === 'string' &&
          /^[\w-]{0,64}$/.test(src.options[key])) options[key] = src.options[key];
        item.options = options;
      }
      (safe[kind] ??= {})[workflow] = item;
    }
  }
  return safe;
}

function subfolder(root, value, fallback) {
  if (typeof value === 'string' && value.trim()) {
    const file = path.resolve(root,value.trim());
    const rel = path.relative(root,file).split(path.sep).join('/');
    if (rel && inside(root,file) && !rel.split('/').some(part => ignored.test(part))) return rel;
  }
  return fallback;
}

function collect(root, config, put, watch) {
  const output = config?.paths?.outputRoot;
  const skip = typeof output === 'string' && output.trim() ? path.resolve(root,output) : '';
  function walk(src, dest, depth) {
    const folder = entry(root,src,true);
    if (!stat(folder) || (skip && path.relative(root,skip) && inside(skip,folder) && inside(root,skip))) return;
    watch(folder);
    for (const child of fs.readdirSync(folder,{withFileTypes:true})) {
      if (ignored.test(child.name)) continue;
      const name = dest + '/' + child.name;
      const actual = src + '/' + child.name;
      check(!child.isSymbolicLink(), '迁移目录包含链接，请检查 ' + name);
      if (child.isDirectory() && depth > 0) {
        if (dest === 'products' && !stat(entry(root,actual + '/spec.yaml'))) continue;
        walk(actual,name,depth-1);
      } else if (child.isFile() && portable(name)) {
        watch(entry(root,actual));
        put(name,read(root,actual));
      }
    }
  }
  for (const [src,depth] of [['data/brand-logos',0],['data/table-schemas',0],['packs/audio-hifi',1],['workflows',3]]) {
    walk(src,src,depth);
  }
  const prefs = 'data/assistant-preferences.json';
  if (watch(entry(root,prefs))) {
    const saved = json(root,prefs);
    check(saved.schema === 1 && Array.isArray(saved.items) && saved.items.length <= 80, '助手偏好格式无效。');
    const items = saved.items.map(({id,scope,kind,label,value,enabled}) => ({id,scope,kind,label,value,enabled}));
    put(prefs, Buffer.from(JSON.stringify({schema:1,items})));
  }
  walk(subfolder(root,config?.paths?.productsDir,'products'),'products',2);
  for (const dir of ['inbox','drafts','kb']) walk(dir,dir,20);
}

// Portable records, never an executable SQL dump. A new library is built with
// this app's own schema. Absolute source paths and scan directories stay local.
const fields = {
  settings:'key,value',
  docs:'id,name,digest,size,modified,kind,category,tags,warnings,partsCount,width,height,indexedAt',
  parts:'id,docId,position,location,text',
  org_sources:'docId,assigned,ignored',
  org_entries:'id,docId,partId,method,rawModel,rawField,value,model,field,valueKey,warning',
  org_rules:'id,type,match,replacement',
  org_choices:'model,field,optionId,decision,note',
};
const kbSettings = ['voice','keywords','categories','questions','goal'];
const chunkName = i => 'library/' + String(i).padStart(6,'0') + '.json';
function exportLibrary(root, config, put) {
  const name = subfolder(root,config?.paths?.kbDir,'kb') + '/index/workbench.db';
  const file = entry(root,name);
  const before = stat(file);
  if (!before) return;
  const busy = () => ['-wal','-journal','-shm'].some(ext => stat(file+ext));
  const message = '知识库正在使用或尚未正常关闭，请先关闭工作台和 MCP 后重试。';
  check(!busy(),message);
  // SQLite may create WAL sidecars even for a read-only connection. Workbench
  // libraries use rollback journals. Refuse a different mode without opening.
  const fd = fs.openSync(file,'r'), header = Buffer.alloc(20);
  try {
    check(fs.readSync(fd,header) === header.length && header[18] === 1 && header[19] === 1,
      '本机知识库文件不兼容。请先核对数据库和日志模式。');
  } finally { fs.closeSync(fd); }
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const db = new DatabaseSync(file,{readOnly:true});
  try {
    db.exec('PRAGMA trusted_schema=OFF; BEGIN');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    check(version === 1 || version === 2, '知识库版本不兼容，已停止迁移。');
    let seq = 0;
    for (const [table, columns] of Object.entries(fields)) {
      if (version < 2 && table.startsWith('org_')) continue;
      let rows = [], size = 0;
      const flush = () => {
        put(chunkName(seq++),Buffer.from(JSON.stringify({table,rows})));
        rows = []; size = 0;
      };
      for (const row of db.prepare('SELECT ' + columns + ' FROM ' + table).iterate()) {
        if (table === 'settings' && !kbSettings.includes(row.key)) continue;
        rows.push(Object.values(row));
        size += JSON.stringify(row).length;
        if (size > mb || rows.length >= 2000) flush();
      }
      if (rows.length || table === 'settings') flush();
    }
  } finally { db.close(); }
  check(stat(file)?.mtimeMs === before.mtimeMs && !busy(),message);
}

function importLibrary(root,chunks,verified,originals) {
  if (!chunks.length) return;
  const kbDir = path.join(root,'kb');
  withLibrary(root,true,db => {
    for (const [i,file] of chunks.entries()) {
      check(file.name === chunkName(i));
      const {table,rows} = JSON.parse(verified(file).toString('utf8'));
      check(typeof table === 'string' && Object.hasOwn(fields,table) && Array.isArray(rows));
      const columns = fields[table].split(',');
      const extra = table === 'docs' ? ['sourcePath','isPublic'] : [];
      const names = columns.concat(extra);
      const stmt = db.prepare('INSERT INTO ' + table + '(' + names.join(',') + ') VALUES (' + names.map(()=>'?').join(',') + ')');
      for (const row of rows) {
        check(Array.isArray(row) && row.length === columns.length);
        if (table === 'settings') check(kbSettings.includes(row[0]));
        // Keep full-text search and classifications, but require fresh
        // verification and authorization before using an original or a quote.
        if (table === 'docs') {
          const match = originals.get(row[columns.indexOf('digest')]);
          if (match) row[columns.indexOf('modified')] = stat(match).mtimeMs;
          row.push(match || path.join(kbDir,'.unlinked',digest(row[0])),0);
        }
        stmt.run(...row);
      }
    }
  },{ kbDir,outRoot:root });
}

export function exportWorkspace({ workspace, outRoot }) {
  const root = directory(workspace);
  check(stat(entry(root, marker)) ? json(root,marker).schema === 1 :
    stat(entry(root,'package.json')) && json(root,'package.json').name === 'product-marketing-workbench' &&
      stat(entry(root,'workflows/registry.json')), '请选择原个人工作空间或旧版工作台目录。');
  // A browser or an MCP client can still be open independently of the
  // desktop host. Do not publish a manifest for a mixed-revision export.
  const watched = new Map();
  function watch(file) {
    const info = stat(file);
    watched.set(file,info);
    return info;
  }
  const config = watch(entry(root,configName)) ? json(root,configName) : {};
  const keys = ['text','vision','image'].map(type => config.ai?.[type]?.apiKey)
    .filter(value => typeof value === 'string' && value.trim().length >= 6).map(key => key.trim());
  return fresh(root,outRoot,'工作台迁移',dest => {
    const files = [];
    function put(name, bytes) {
      check(files.length < 50000 && bytes.length <= 128 * mb, '迁移文件过多或单文件超过 128 MiB。');
      check(!keys.some(key => name.includes(key) || bytes.includes(key)), '待迁移资料中发现工作台模型密钥，请核对资料内容后重试。');
      write(dest,name,bytes);
      files.push({name,size:bytes.length,sha256:digest(bytes)});
    }
    put('design.json',Buffer.from(JSON.stringify(design(config))));
    collect(root,config,put,watch);
    exportLibrary(root,config,put);
    for (const [file,prior] of watched) {
      const now = stat(file);
      check(now?.ino === prior?.ino && now?.mtimeMs === prior?.mtimeMs && now?.size === prior?.size &&
        now?.nlink === prior?.nlink, '工作空间资料正在变化，请关闭工作台和 MCP 服务后重试。');
    }
    const bytes = Buffer.from(JSON.stringify({schema:1,files}));
    check(bytes.length <= 32 * mb, '迁移清单过大，请分批整理资料。');
    write(dest,'迁移说明.txt',[
      '产品营销工作台 · 个人资料迁移',
      '此文件夹含未加密的业务资料，请妥善保管。请复制整个文件夹到新电脑，不要单独挑选文件。',
      '运行 v3.5.0 或以上版本的安装程序，选择导入，选中本文件夹。导入会创建全新的工作空间。',
      '模板与资料只包括迁移清单所列文件。外部目录、成品和登录信息需另外处理。',
      '重新选择输出目录并检查产品、Logo、内置 AI 和 MCP 设置。知识库资料需要重新核对公开权限。',
    ].join('\r\n'));
    write(dest,manifest,bytes);
  });
}

export function importWorkspace({ backup, outRoot }) {
  const root = directory(backup);
  const {schema,files} = json(root,manifest);
  check(schema === 1 && Array.isArray(files) && files.length <= 50000 && files[0]?.name === 'design.json');
  const seen = new Set();
  const verified = file => {
    const bytes = read(root,file.name);
    check(bytes.length === file.size && digest(bytes) === file.sha256, '迁移文件校验失败，请检查 ' + file.name);
    return bytes;
  };
  return fresh(root,outRoot,'个人工作空间',dest => {
    const chunks = [], originals = new Map();
    const config = design(JSON.parse(verified(files[0]).toString('utf8')));
    for (const file of files.slice(1)) {
      const name = relative(file.name);
      check(!seen.has(name.toLowerCase()));
      seen.add(name.toLowerCase());
      if (name.startsWith('library/')) chunks.push(file);
      else {
        check(portable(name),'迁移清单含非工作台资料，已停止导入。');
        write(dest,name,verified(file));
        if (/^(?:inbox|kb|drafts|products)\//.test(name)) originals.set(file.sha256, entry(dest,name));
      }
    }
    importLibrary(dest,chunks,verified,originals);
    if (chunks.length) config.paths = { kbDir:'kb' };
    write(dest,configName,JSON.stringify(config,null,2));
    write(dest,marker,'{"schema":1}\n');
  });
}

const shell = path.join(process.env.SystemRoot || '', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
function message(body, confirm = false) {
  const script = 'Add-Type -AssemblyName System.Windows.Forms; ' +
    '[Windows.Forms.MessageBox]::Show($env:PMW_TEXT,"工作空间迁移",' +
    (confirm ? '"YesNo","Question","Button2"' : '"OK","Information","Button1"') +
    ',[Windows.Forms.MessageBoxOptions]::DefaultDesktopOnly).ToString()';
  const result = execFileSync(shell,['-NoProfile','-STA','-Command',script], {
    cwd:path.dirname(shell), env:{...process.env,PMW_TEXT:body}, windowsHide:true, encoding:'utf8',
  });
  return result.trim() === 'Yes';
}

// Hold the desktop's existing mutex throughout the copy, without writing a
// lock into the source. The lock is released on EOF even if Node stops early.
async function migrate() {
  check(process.platform === 'win32' && path.isAbsolute(shell),'请在 Windows 中使用迁移工具。');
  const {values,positionals} = parseArgs({options:{workspace:{type:'string'}},allowPositionals:true});
  const exporting = positionals[0] === 'export';
  check(positionals.length === 1 && (exporting || positionals[0] === 'import'),'请选择导出或导入工作空间。');
  const source = exporting && values.workspace ? values.workspace : pickFolderDialog({title:exporting
    ? '请选择要导出的个人工作空间或旧版工作台文件夹'
    : '请选择从自己电脑导出的文件夹，里面应有「工作台迁移清单.json」'});
  if (!source) return;
  const target = pickFolderDialog({title: exporting
    ? '请选择迁移资料的保存位置。将自动创建新文件夹。'
    : '请选择新工作空间的保存位置。将自动创建新文件夹，不覆盖原资料。'});
  if (!target) return;
  if (!message([
    exporting ? '请先退出工作台和 MCP 服务。导出的个人资料未加密，仅限自己保管。' :
      '请退出工作台和 MCP 服务。只导入自己创建并保管的可信备份。',
    '', '来源  ' + source, '保存位置  ' + target, '',
    '包含工作空间内的产品资料、模板、Logo、偏好、选表方案、知识库索引及 inbox、kb、drafts 中常见文档与图片。',
    '不含外部目录、内置 AI 配置、发布账号及队列、历史成品。请核对原件中可能含有的敏感内容。',
    '导入后需重新选择输出目录、设置模型、核对知识库原件和公开权限。', '',
    exporting ? '确认导出吗？' : '确认导入为新的个人工作空间吗？',
  ].join('\r\n'),true)) return;
  const code = '$fresh=$false; $m=[Threading.Mutex]::new($true,"Local\\ProductMarketingWorkbench3",[ref]$fresh); ' +
    'if ($fresh) { try { [Console]::WriteLine("OK"); [void][Console]::ReadLine() } finally { $m.ReleaseMutex() } }; $m.Dispose()';
  const guard = spawn(shell,['-NoProfile','-NonInteractive','-Command',code],{
    windowsHide:true, cwd:path.dirname(shell), stdio:['pipe','pipe','ignore'],
  });
  let result;
  try {
    const granted = await Promise.race([once(guard.stdout,'data').then(([buf]) => buf.toString().trim() === 'OK'),
      once(guard,'exit').then(() => false)]);
    check(granted,'请先关闭工作台及相关 MCP 服务，确认没有其他迁移操作，再重试。');
    result = exporting ? exportWorkspace({workspace:source,outRoot:target}) : importWorkspace({backup:source,outRoot:target});
  } finally {
    guard.stdin.end();
  }
  message((exporting ? '导出完成。请将以下整个文件夹复制到另一台电脑。' :
    '已创建新工作空间。请在安装程序中核对路径并重新设置输出目录。') + '\r\n\r\n' + result);
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    const result = await migrate();
    if (result) process.stdout.write(result + '\n');
    else process.exitCode = 2;
  } catch (error) {
    const reason = error instanceof SyntaxError ? '资料格式错误，请检查工作空间配置或重新导出。' :
      error.code ? '请检查来源文件、目标磁盘空间和读写权限。错误代码 ' + error.code : error.message;
    try { message('迁移失败。' + reason); } catch { console.error(reason); }
    process.exitCode = 1;
  }
}
