import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadWorkbenchConfig, resolveProductsRoot } from './config.mjs';
import { findLocalBrowser } from './browser.mjs';
import { missingIgnoreRules, checkGitIndex } from './release-check.mjs';
import { listWorkflows } from './registry.mjs';

const rootDir = path.resolve(import.meta.dirname, '..');

function runDoctor() {
  console.log('\n======================================================');
  console.log('  个人营销工作台 — 环境自检与开源安全核查 (Doctor)');
  console.log('======================================================\n');

  let issues = 0;

  // 1. Node version
  const major = Number(process.versions.node.split('.')[0]);
  console.log(`[环境] Node.js: v${process.versions.node} ${major >= 22 ? '✔' : '⚠️ 需要 >= 22'}`);
  if (major < 22) issues++;

  const readJson = file => JSON.parse(fs.readFileSync(path.join(rootDir, file), 'utf8'));
  const pkg = readJson('package.json');
  const lock = readJson('package-lock.json');
  if (pkg.version !== lock.version || pkg.version !== lock.packages[''].version) {
    console.error('[环境] package.json 与锁文件版本不匹配');
    issues++;
  }
  for (const [name, version] of Object.entries(pkg.dependencies)) {
    const dir = 'node_modules/' + name;
    const installed = fs.existsSync(path.join(rootDir, dir, 'package.json')) && readJson(dir + '/package.json').version;
    if (version !== installed || version !== lock.packages[dir]?.version ||
        version !== lock.packages[''].dependencies[name]) {
      console.error('[环境] ' + name + ' 与锁定版本不一致，请检查锁文件并执行 npm.cmd ci --ignore-scripts');
      issues++;
    } else console.log('[环境] ' + name + ' ' + version + ' ✔');
  }

  const require = createRequire(import.meta.url);
  try {
    const db = new (require('node:sqlite').DatabaseSync)(':memory:');
    try {
      db.exec("CREATE VIRTUAL TABLE probe USING fts5(content, tokenize='trigram')");
      console.log('[知识库] SQLite FTS5 中文检索 ✔');
    } finally { db.close(); }
  } catch {
    console.warn('[知识库] 当前无法使用 SQLite FTS5，请安装 Node.js 22.13 或更高版本。');
  }
  try {
    require('@napi-rs/canvas').createCanvas(1, 1);
    console.log('[知识库] 图片与扫描页处理组件 ✔');
  } catch {
    console.error('[知识库] 缺少本机图像组件，请执行 npm.cmd ci --include=optional --ignore-scripts');
    issues++;
  }

  // 2. Local Chrome/Edge
  const browser = findLocalBrowser();
  if (browser) {
    console.log(`[环境] 渲染浏览器: ${browser} ✔`);
  } else {
    console.log('[环境] 渲染浏览器: ❌ 未找到 Chrome/Edge（可设置环境变量 BROWSER_PATH）');
    issues++;
  }

  // 3. Workbench config & output path
  const { config, configPath, exists } = loadWorkbenchConfig(rootDir);
  const outRoot = (config.paths?.outputRoot || '').trim();
  console.log(`[配置] 配置文件: ${configPath} (${exists ? '已存在' : '尚未创建'})`);
  if (outRoot) {
    console.log(`[路径] 默认输出目录: ${outRoot} (${fs.existsSync(outRoot) ? '目录存在 ✔' : '首次运行时将自动创建'})`);
  } else {
    console.log('[路径] 默认输出目录: ⚠️ 尚未选择（规则：未选择路径则工作流不会启动）');
    console.log('       -> 请运行「工作台.bat」或 `node core/select-folder.mjs --save-output` 选择目录');
  }
  console.log(`[路径] 产品资料目录: ${resolveProductsRoot(rootDir)}`);

  // 4. Workflows & templates
  console.log('\n[工作流注册清单]');
  const workflows = listWorkflows(rootDir);
  for (const wf of workflows) {
    const icon = wf.status === 'active' ? '✅' : '🚧';
    console.log(`  ${icon} ${wf.id.padEnd(16)} ${wf.name} (${wf.status}) -> ${wf.configFile}`);
  }

  // 5. Open-source safety check
  console.log('\n[开源防泄密检查]');
  const missing = missingIgnoreRules(rootDir);
  if (missing.length) {
    console.error('  ❌ .gitignore 缺少以下规则 ' + missing.join(', '));
    issues++;
  } else console.log('  ✔ 已设置本机配置、产品资料、输出与索引的忽略规则');

  const example = readJson('workbench.config.example.json');
  if (Object.values(example.ai || {}).some(entry => entry?.apiKey) ||
      Object.values(example.paths || {}).some(Boolean)) {
    console.error('  ❌ 示例配置中的路径和密钥必须留空');
    issues++;
  } else console.log('  ✔ 示例配置未设置本机路径或密钥');

  try {
    const index = checkGitIndex(rootDir);
    if (!index) {
      console.log('  未发现 .git，跳过 Git 索引检查');
    } else if (index.blocked.length) {
      console.error('  ❌ 以下 Git 文件含受限资料或疑似密钥，请先移出提交', index.blocked);
      issues++;
    } else console.log('  ✔ Git 索引检查完成，共 ' + index.count + ' 个文件，请在发布前人工确认清单');
  } catch (err) {
    console.error('  ❌ ' + err.message);
    issues++;
  }

  console.log(`\n自检结束：${issues === 0 ? '环境正常 ✔' : `发现 ${issues} 项待处理问题`}\n`);
  if (issues > 0) process.exit(1);
}

runDoctor();

// v2.3–2.7 call this as their last on-disk compatibility check. Schedule
// the desktop handoff only for an active, confirmed v2 install transaction.
// Ordinary diagnostics, git, tests and interrupted upgrades never launch it.
if (process.platform === 'win32' && process.env.PMW_NO_DESKTOP_HANDOFF !== '1' &&
    fs.existsSync(path.join(rootDir,'.workbench-updates','updating.lock'))) {
  const { scheduleLegacyHandoff } = await import('./desktop-bridge.mjs');
  scheduleLegacyHandoff(rootDir);
}
