import fs from 'node:fs';
import { once } from 'node:events';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import * as yaml from 'js-yaml';
import {
  loadWorkbenchConfig,
  resolveProductsRoot,
  saveWorkbenchConfig,
} from '../config.mjs';
import { missingIgnoreRules } from '../release-check.mjs';
import { findLocalBrowser } from '../browser.mjs';
import { pickFolderDialogAsync } from '../select-folder.mjs';
import {
  listWorkflows,
  listWorkflowTemplates,
  loadWorkflowDefinition,
  loadWorkflowTemplate,
} from '../registry.mjs';
import { runWorkflow } from '../runner.mjs';
import {
  productFile,
  resolveAssetFile,
  resolveSkuDir,
} from '../../workflows/pdp-generator/paths.mjs';
import { renderDetailPageHtml } from '../../workflows/pdp-generator/renderer.mjs';
import { outputParts } from '../output.mjs';
import { loadRulesPack, resolveRenderOptions, runFullQa } from '../../workflows/pdp-generator/steps.mjs';

const STUDIO_HOST = '127.0.0.1';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
  res.end(text);
}

function studioConfig(config) {
  const ai = {};
  for (const key of ['text', 'vision']) {
    const { provider, baseUrl, model, apiKey } = config.ai?.[key] || {};
    ai[key] = { provider, baseUrl, model, keyConfigured: Boolean(apiKey) };
  }
  return { activePack: config.activePack, paths: config.paths, ai };
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new Error('请求内容超过 2 MB');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function isInsideDir(parentDir, targetPath) {
  const rel = path.relative(path.resolve(parentDir), path.resolve(targetPath));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function listProducts(rootDir) {
  const prodRoot = resolveProductsRoot(rootDir);
  if (!fs.existsSync(prodRoot)) return [];
  return fs
    .readdirSync(prodRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(prodRoot, d.name, 'spec.yaml')))
    .map((d) => {
      const dir = path.join(prodRoot, d.name);
      let title = d.name;
      let theme = '';
      let template = '';
      try {
        const spec = yaml.load(fs.readFileSync(path.join(dir, 'spec.yaml'), 'utf8')) || {};
        title = spec.meta?.title || spec.meta?.model || d.name;
        theme = spec.theme || '';
        template = spec.template || '';
      } catch {
        // Keep defaults
      }
      return { id: d.name, title, theme, template, dir };
    });
}

function listSystemDrives() {
  if (process.platform !== 'win32') return ['/'];
  const drives = [];
  for (let code = 65; code <= 90; code++) {
    const drive = `${String.fromCharCode(code)}:\\`;
    try {
      if (fs.existsSync(drive)) drives.push(drive);
    } catch {
      // Skip inaccessible removable drives
    }
  }
  return drives;
}

function listQuickFolders(rootDir) {
  const home = os.homedir();
  const desktopCandidates = [
    path.join(home, 'OneDrive', '桌面'),
    path.join(home, 'OneDrive', 'Desktop'),
    path.join(home, 'Desktop'),
  ];
  const desktopDir = desktopCandidates.find((p) => fs.existsSync(p));
  const docCandidates = [
    path.join(home, 'OneDrive', '文档'),
    path.join(home, 'OneDrive', 'Documents'),
    path.join(home, 'Documents'),
  ];
  const docsDir = docCandidates.find((p) => fs.existsSync(p));

  const candidates = [
    { label: '当前工作台', path: rootDir },
    desktopDir ? { label: '桌面', path: desktopDir } : null,
    docsDir ? { label: '文档', path: docsDir } : null,
    { label: '下载', path: path.join(home, 'Downloads') },
    { label: '用户主目录', path: home },
  ].filter(Boolean);
  return candidates.filter((c) => fs.existsSync(c.path));
}

function browseDirectory(targetDir, rootDir) {
  const drives = listSystemDrives();
  const quick = listQuickFolders(rootDir);

  if (!targetDir || !targetDir.trim()) {
    return {
      currentDir: '',
      parentDir: '',
      isDriveList: true,
      drives,
      quick,
      entries: drives.map((d) => ({ name: d, path: d, isDrive: true, hasSpec: false })),
    };
  }

  const resolved = path.resolve(targetDir.trim());
  if (!fs.existsSync(resolved)) {
    throw new Error(`目录不存在: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    throw new Error(`不是有效文件夹: ${resolved}`);
  }

  const parsed = path.parse(resolved);
  const parentDir = resolved === parsed.root ? '' : path.dirname(resolved);
  const rawEntries = fs.readdirSync(resolved, { withFileTypes: true });
  const entries = [];

  for (const dirent of rawEntries) {
    if (!dirent.isDirectory()) continue;
    if (dirent.name.startsWith('$') || dirent.name === 'System Volume Information') continue;
    const full = path.join(resolved, dirent.name);
    let hasSpec = false;
    try {
      hasSpec = fs.existsSync(path.join(full, 'spec.yaml'));
    } catch {
      // Ignore permission errors
    }
    entries.push({ name: dirent.name, path: full, isDrive: false, hasSpec });
  }

  entries.sort((a, b) => {
    if (a.hasSpec !== b.hasSpec) return a.hasSpec ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });

  return {
    currentDir: resolved,
    parentDir,
    isDriveList: false,
    currentHasSpec: fs.existsSync(path.join(resolved, 'spec.yaml')),
    drives,
    quick,
    entries,
  };
}

function listEditableFiles(rootDir) {
  const files = [
    { path: 'workflows/pdp-generator/workflow.yaml', label: '详情彩页工作流配置 (pdp-generator/workflow.yaml)', group: '工作流配置' },
    { path: 'workflows/ecommerce-detail/workflow.yaml', label: '电商详情页工作流配置 (ecommerce-detail/workflow.yaml)', group: '工作流配置' },
    { path: 'workflows/daily-content/workflow.yaml', label: '每日多平台发文配置 (daily-content/workflow.yaml)', group: '工作流配置' },
    { path: 'packs/audio-hifi/rules.yaml', label: '音响行业敏感词与校验规则 (rules.yaml)', group: '行业规则' },
    { path: 'workflows/registry.json', label: '工作流总注册表 (registry.json)', group: '工作流配置' },
    { path: 'workflows/pdp-generator/templates/registry.json', label: '详情彩页模板总表 (pdp-generator)', group: '详情彩页模板' },
    { path: 'workflows/ecommerce-detail/templates/registry.json', label: '电商详情页模板总表 (ecommerce-detail)', group: '电商详情页模板' },
  ];

  for (const [wfId, groupName] of [
    ['pdp-generator', '详情彩页模板'],
    ['ecommerce-detail', '电商详情页模板'],
  ]) {
    const tpls = listWorkflowTemplates(rootDir, wfId);
    for (const t of tpls) {
      files.push({
        path: path.relative(rootDir, t.yamlPath).replace(/\\/g, '/'),
        label: `模板配置: ${t.name} (${t.id}/template.yaml)`,
        group: groupName,
      });
      if (t.cssPath) {
        files.push({
          path: path.relative(rootDir, t.cssPath).replace(/\\/g, '/'),
          label: `模板样式: ${t.name} (${t.id}/override.css)`,
          group: groupName,
        });
      }
    }
  }
  return files;
}

function resolveEditableFile(rootDir, relPath) {
  if (!relPath || typeof relPath !== 'string') {
    throw new Error('未指定配置文件路径');
  }
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const allowedPrefixes = ['workflows/', 'packs/'];
  if (!allowedPrefixes.some((p) => normalized.startsWith(p))) {
    throw new Error('仅允许编辑 workflows/ 与 packs/ 目录下的配置文件');
  }
  const fullPath = path.resolve(rootDir, normalized);
  if (!isInsideDir(rootDir, fullPath) || !isInsideDir(fs.realpathSync(rootDir), fs.realpathSync(fullPath)) ||
      !(normalized === 'workflows/kb-manager/workflow.yaml' || listEditableFiles(rootDir).some((f) => f.path === normalized))) {
    throw new Error('禁止访问工作台目录外的文件');
  }
  const ext = path.extname(fullPath).toLowerCase();
  if (!['.yaml', '.yml', '.json', '.css'].includes(ext)) {
    throw new Error('仅支持编辑 .yaml / .json / .css 文件');
  }
  return { normalized, fullPath, ext };
}

function getDoctorSummary(rootDir) {
  const browser = findLocalBrowser();
  const gitignoreSafe = missingIgnoreRules(rootDir).length === 0;
  return {
    nodeVersion: `v${process.versions.node}`,
    browserPath: browser,
    browserOk: Boolean(browser),
    gitignoreSafe,
  };
}

export function createStudioServer({ rootDir = path.resolve(import.meta.dirname, '..', '..') } = {}) {
  const publicDir = path.join(import.meta.dirname, 'public');
  const recentExports = [];
  const previewAssets = new Map();

  const server = http.createServer(async (req, res) => {
    try {
      const host = req.headers.host;
      const port = req.socket.localPort;
      if (![STUDIO_HOST + ':' + port, 'localhost:' + port].includes(host) ||
          (req.headers.origin && req.headers.origin !== 'http://' + host) ||
          req.headers['sec-fetch-site'] === 'cross-site') {
        return sendJson(res, 403, { error: '仅允许本机工作台页面访问' });
      }
      if (req.method === 'POST' && !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
        return sendJson(res, 415, { error: '请使用 JSON 请求' });
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'self'; base-uri 'none'");
      const url = new URL(req.url || '/', `http://${STUDIO_HOST}`);
      const pathname = url.pathname;

      // ---------- API: Workbench State ----------
      if (req.method === 'GET' && pathname === '/api/state') {
        const { config, configPath, exists } = loadWorkbenchConfig(rootDir);
        const workflows = listWorkflows(rootDir);
        const templates = listWorkflowTemplates(rootDir, 'pdp-generator');
        const ecomTemplates = listWorkflowTemplates(rootDir, 'ecommerce-detail');
        const pdpDef = loadWorkflowDefinition(rootDir, 'pdp-generator');
        const ecomDef = loadWorkflowDefinition(rootDir, 'ecommerce-detail');
        const products = listProducts(rootDir);
        const editableFiles = listEditableFiles(rootDir);
        const doctor = getDoctorSummary(rootDir);

        const shapeWf = (def) => ({
          id: def.id,
          name: def.name,
          defaultTemplate: def.defaultTemplate,
          defaultPreset: def.defaultPreset || '',
          output: def.output || {},
          presets: def.presets || {},
          steps: def.steps || [],
        });

        const shapeTpls = (list) =>
          list.map((t) => ({
            id: t.id,
            name: t.name,
            tagline: t.tagline,
            description: t.description,
            isDefault: t.isDefault,
            defaults: t.defaults,
          }));

        const mcpServerPath = path.join(rootDir, 'core', 'mcp', 'server.mjs');
        const mcpConfig = {
          mcpServers: {
            'product-marketing-workbench': {
              command: 'node',
              args: [mcpServerPath],
            },
          },
        };

        return sendJson(res, 200, {
          rootDir,
          configPath,
          configExists: exists,
          config: studioConfig(config),
          recentExports,
          productsRoot: resolveProductsRoot(rootDir),
          products,
          workflows,
          pdpWorkflow: shapeWf(pdpDef),
          ecomWorkflow: shapeWf(ecomDef),
          templates: shapeTpls(templates),
          ecomTemplates: shapeTpls(ecomTemplates),
          editableFiles,
          doctor,
          mcpConfig,
        });
      }

      // ---------- API: Local Visual Folder Browser (Instant, Zero Focus-Lock) ----------
      if (req.method === 'GET' && pathname === '/api/fs/list') {
        const dir = url.searchParams.get('dir') || '';
        const listing = browseDirectory(dir, rootDir);
        return sendJson(res, 200, listing);
      }

      if (req.method === 'POST' && pathname === '/api/fs/mkdir') {
        const body = await readJsonBody(req);
        const parent = String(body.parent || '').trim();
        const name = String(body.name || '').trim().replace(/[<>:"/\\|?*]+/g, '');
        if (!parent || !name || name === '.' || name === '..') {
          return sendJson(res, 400, { error: '请先进入某个父目录并输入合法的文件夹名称' });
        }
        const target = path.join(path.resolve(parent), name);
        fs.mkdirSync(target, { recursive: true });
        return sendJson(res, 200, { ok: true, path: target });
      }

      // ---------- API: Optional Native Windows Folder Picker (Non-blocking) ----------
      if (req.method === 'POST' && pathname === '/api/paths/pick-output') {
        const body = await readJsonBody(req);
        const { config } = loadWorkbenchConfig(rootDir);
        const chosen = await pickFolderDialogAsync({
          title: body.title || '请选择成品彩页与文章的输出目录',
          initialDir: body.initialDir || config.paths?.outputRoot || '',
        });
        if (!chosen) {
          return sendJson(res, 200, { cancelled: true, path: '' });
        }
        if (body.save !== false) {
          saveWorkbenchConfig(rootDir, { paths: { outputRoot: chosen } });
        }
        return sendJson(res, 200, { cancelled: false, path: chosen, saved: body.save !== false });
      }

      if (req.method === 'POST' && pathname === '/api/paths/pick-folder') {
        const body = await readJsonBody(req);
        const chosen = await pickFolderDialogAsync({
          title: body.title || '请选择文件夹',
          initialDir: body.initialDir || '',
        });
        return sendJson(res, 200, { cancelled: !chosen, path: chosen || '' });
      }

      if (req.method === 'POST' && pathname === '/api/paths/set') {
        const body = await readJsonBody(req);
        const patch = { paths: {} };
        if (typeof body.outputRoot === 'string') {
          patch.paths.outputRoot = body.outputRoot.trim() ? path.resolve(body.outputRoot.trim()) : '';
        }
        if (typeof body.productsDir === 'string') {
          patch.paths.productsDir = body.productsDir.trim() ? path.resolve(body.productsDir.trim()) : '';
        }
        if (typeof body.kbDir === 'string') {
          patch.paths.kbDir = body.kbDir.trim() ? path.resolve(body.kbDir.trim()) : '';
        }
        const saved = saveWorkbenchConfig(rootDir, patch);
        return sendJson(res, 200, { ok: true, config: studioConfig(saved.config) });
      }

      if (req.method === 'POST' && pathname === '/api/ai-config') {
        const body = await readJsonBody(req);
        const ai = {};
        for (const key of ['text', 'vision']) {
          const input = body.ai?.[key];
          if (!input) continue;
          const target = {};
          for (const field of ['provider', 'baseUrl', 'model']) {
            if (typeof input[field] === 'string') target[field] = input[field].trim();
          }
          if (input.clearKey === true) target.apiKey = '';
          else if (typeof input.apiKey === 'string' && input.apiKey.trim()) target.apiKey = input.apiKey.trim();
          ai[key] = target;
        }
        const saved = saveWorkbenchConfig(rootDir, { ai });
        return sendJson(res, 200, { ok: true, ai: studioConfig(saved.config).ai });
      }

      if (req.method === 'POST' && pathname === '/api/open-folder') {
        const body = await readJsonBody(req);
        const target = String(body.path || '').trim();
        if (!target || !fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
          return sendJson(res, 400, { error: '目录不存在或尚未创建' });
        }
        if (process.platform === 'win32') {
          spawn('explorer.exe', [path.resolve(target)], { detached: true, stdio: 'ignore' }).unref();
        }
        return sendJson(res, 200, { ok: true });
      }

      // ---------- API: PDP Live Preview & Asset Stream ----------
      if (req.method === 'GET' && pathname === '/api/pdp/asset') {
        const skuDir = url.searchParams.get('skuDir') || '';
        const file = url.searchParams.get('file') || '';
        if (!skuDir || !file) return sendText(res, 400, 'Missing skuDir or file');
        if (!previewAssets.get(path.resolve(skuDir))?.has(file)) return sendText(res, 403, 'Forbidden');
        const resolved = resolveAssetFile(path.resolve(skuDir), file);
        if (!resolved.exists || !fs.statSync(resolved.fullPath).isFile()) {
          return sendText(res, 404, 'Image not found');
        }
        if (!isInsideDir(path.resolve(skuDir), resolved.fullPath)) {
          return sendText(res, 403, 'Forbidden');
        }
        const ext = path.extname(resolved.fullPath).toLowerCase();
        res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(resolved.fullPath).pipe(res);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/pdp/preview') {
        const workflowId = url.searchParams.get('workflow') || 'pdp-generator';
        const sku = url.searchParams.get('sku') || undefined;
        const dir = url.searchParams.get('dir') || undefined;
        const templateId = url.searchParams.get('template') || undefined;
        const theme = url.searchParams.get('theme') || undefined;
        const width = url.searchParams.get('width') ? Number(url.searchParams.get('width')) : undefined;

        const productsRoot = resolveProductsRoot(rootDir);
        const skuDir = resolveSkuDir({ skuArg: sku, dirArg: dir, rootDir, productsRoot });
        const specPath = productFile(skuDir, 'spec.yaml');
        if (!fs.existsSync(specPath)) {
          return sendText(res, 404, '未找到 spec.yaml，请先选择有效产品目录');
        }

        const spec = yaml.load(fs.readFileSync(specPath, 'utf8'));
        const { config } = loadWorkbenchConfig(rootDir);
        const workflow = loadWorkflowDefinition(rootDir, workflowId);
        const render = resolveRenderOptions(rootDir, workflow, spec, {
          template: templateId, theme, width, preset: url.searchParams.get('preset') || undefined,
        });
        const rules = loadRulesPack(rootDir, workflow.steps?.find(s => s.id === 'load-spec')?.rulesFile);
        const assets = new Set(previewAssets.get(skuDir));

        const html = renderDetailPageHtml({
          spec,
          skuDir,
          rootDir,
          workflowId,
          templateObj: render.template,
          themeOverride: render.theme,
          activePack: config.activePack || 'audio-hifi',
          defaultFooter: rules.defaultFooter,
          width: render.width,
          imgUrlTransform: (filename) => {
            if (!filename) return '';
            resolveAssetFile(skuDir, filename);
            assets.add(String(filename));
            return `/api/pdp/asset?skuDir=${encodeURIComponent(skuDir)}&file=${encodeURIComponent(filename)}`;
          },
        });
        previewAssets.delete(skuDir);
        previewAssets.set(skuDir, assets);
        if (previewAssets.size > 100) previewAssets.delete(previewAssets.keys().next().value);
        return sendText(res, 200, html, 'text/html; charset=utf-8');
      }

      // ---------- API: PDP QA Check & Workflow Execution ----------
      if (req.method === 'POST' && pathname === '/api/pdp/qa') {
        const body = await readJsonBody(req);
        const skuDir = resolveSkuDir({
          skuArg: body.sku,
          dirArg: body.dir,
          rootDir,
          productsRoot: resolveProductsRoot(rootDir),
        });
        const qa = runFullQa(skuDir, rootDir);
        return sendJson(res, 200, {
          ok: qa.errors.length === 0,
          skuDir,
          errors: qa.errors,
          warnings: qa.warnings,
          passed: qa.passed,
        });
      }

      if (req.method === 'POST' && pathname === '/api/pdp/run') {
        const body = await readJsonBody(req);
        const workflowId = body.workflowId || 'pdp-generator';
        if (!['pdp-generator', 'ecommerce-detail'].includes(workflowId)) {
          return sendJson(res, 400, { ok: false, error: `不支持的出图工作流: ${workflowId}` });
        }
        try {
          const ctx = await runWorkflow({
            rootDir,
            workflowId,
            options: {
              sku: body.sku || undefined,
              dir: body.dir || undefined,
              template: body.template || undefined,
              preset: body.preset || undefined,
              theme: body.theme || undefined,
              width: body.width ? Number(body.width) : undefined,
              scale: body.scale ? Number(body.scale) : undefined,
              format: body.format || undefined,
              quality: body.quality ? Number(body.quality) : undefined,
              maxSliceHeight: body.maxSliceHeight ? Number(body.maxSliceHeight) : undefined,
              outRoot: body.outRoot || undefined,
              force: Boolean(body.force),
              quiet: true,
            },
          });

          const delivery = {
            ok: true,
            skuDir: ctx.state.skuDir,
            outDir: ctx.state.outDir,
            htmlPath: ctx.state.htmlPath,
            reportPath: ctx.state.reportPath,
            template: { id: ctx.state.template?.id, name: ctx.state.template?.name },
            theme: ctx.state.theme,
            width: ctx.state.width,
            workflowId, skuLabel: ctx.state.skuLabel, time: new Date().toISOString(),
            sliceReport: ctx.state.sliceReport,
            stepLogs: ctx.stepLogs,
          };
          if (delivery.outDir && delivery.sliceReport.length) {
            recentExports.unshift(delivery);
            if (recentExports.length > 30) recentExports.pop();
          }
          return sendJson(res, 200, { ...delivery, qa: ctx.state.qa });
        } catch (err) {
          const status = err.code === 'OUTPUT_PATH_REQUIRED' ? 400 : 500;
          return sendJson(res, status, {
            ok: false,
            code: err.code || 'WORKFLOW_ERROR',
            error: err.message,
          });
        }
      }

      if (req.method === 'GET' && pathname === '/api/output-file') {
        const base = path.resolve(url.searchParams.get('base') || '');
        const rel = url.searchParams.get('rel') || '';
        const allowed = recentExports.some(entry =>
          entry.outDir === base && entry.sliceReport.some(item => item.file === rel));
        if (!allowed) return sendText(res, 403, 'Forbidden output file');
        const target = path.resolve(base, rel);
        if (!isInsideDir(base, target) || !fs.existsSync(target) || !fs.statSync(target).isFile() ||
            !isInsideDir(fs.realpathSync(base), fs.realpathSync(target))) {
          return sendText(res, 404, 'File not found');
        }
        const ext = path.extname(target).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(target).pipe(res);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/pdp/new-sku') {
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        const dir = String(body.dir || '').trim();
        const template = String(body.template || 'hifi-flagship').trim();
        if (!dir && (name.startsWith('-') || /[\\/]/.test(name))) {
          return sendJson(res, 400, { error: '型号名不能含路径分隔符或以短横线开头' });
        }
        if (!name && !dir) {
          return sendJson(res, 400, { error: '请输入新型号目录名或选择外部目录' });
        }
        if (!dir) outputParts(name);
        const args = [path.join(rootDir, 'scripts', 'new-sku.mjs'), '--template', template];
        if (dir) args.push('--dir', dir);
        else args.push(name);
        const out = execFileSync(process.execPath, args, { cwd: rootDir, encoding: 'utf8' });
        const targetDir = dir ? path.resolve(dir) : path.join(resolveProductsRoot(rootDir), name);
        return sendJson(res, 200, { ok: true, dir: targetDir, output: out });
      }

      // ---------- API: Editable Workflow / Rules / Template Files ----------
      if (req.method === 'GET' && pathname === '/api/config-file') {
        const { normalized, fullPath } = resolveEditableFile(rootDir, url.searchParams.get('path'));
        if (!fs.existsSync(fullPath)) return sendJson(res, 404, { error: '文件不存在' });
        return sendJson(res, 200, {
          path: normalized,
          content: fs.readFileSync(fullPath, 'utf8'),
        });
      }

      if (req.method === 'POST' && pathname === '/api/config-file') {
        const body = await readJsonBody(req);
        const { normalized, fullPath, ext } = resolveEditableFile(rootDir, body.path);
        const content = String(body.content ?? '');

        // Validate YAML / JSON syntax before writing to prevent breaking configs
        if (ext === '.yaml' || ext === '.yml') {
          const parsed = yaml.load(content);
          if (parsed?.output?.subDirPattern) outputParts(parsed.output.subDirPattern);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return sendJson(res, 400, { error: 'YAML 内容不能为空或格式不正确' });
          }
        } else if (ext === '.json') {
          JSON.parse(content);
        }

        fs.writeFileSync(fullPath, content, 'utf8');
        return sendJson(res, 200, { ok: true, path: normalized });
      }

      if (req.method === 'POST' && pathname === '/api/workflows/pdp-steps') {
        const body = await readJsonBody(req);
        const wfId = ['pdp-generator', 'ecommerce-detail'].includes(body.workflowId)
          ? body.workflowId
          : 'pdp-generator';
        const wfPath = path.join(rootDir, 'workflows', wfId, 'workflow.yaml');
        const wf = yaml.load(fs.readFileSync(wfPath, 'utf8'));
        if (Array.isArray(body.steps)) {
          const toggleMap = new Map(body.steps.map((s) => [s.id, Boolean(s.enabled)]));
          wf.steps = (wf.steps || []).map((s) => ({
            ...s,
            enabled: toggleMap.has(s.id) ? toggleMap.get(s.id) : s.enabled,
          }));
        }
        if (typeof body.subDirPattern === 'string' && body.subDirPattern.trim()) {
          outputParts(body.subDirPattern.trim());
          wf.output = { ...(wf.output || {}), subDirPattern: body.subDirPattern.trim() };
        }
        if (typeof body.defaultTemplate === 'string' && body.defaultTemplate.trim()) {
          wf.defaultTemplate = body.defaultTemplate.trim();
        }
        fs.writeFileSync(wfPath, yaml.dump(wf, { lineWidth: 120, noRefs: true }), 'utf8');
        return sendJson(res, 200, { ok: true, workflowId: wfId, workflow: wf });
      }

      if (req.method === 'POST' && pathname === '/api/templates/clone') {
        const body = await readJsonBody(req);
        const wfId = ['pdp-generator', 'ecommerce-detail'].includes(body.workflowId)
          ? body.workflowId
          : 'pdp-generator';
        const baseId = String(body.baseId || (wfId === 'ecommerce-detail' ? 'ecom-flagship' : 'hifi-flagship')).trim();
        const newId = String(body.newId || '')
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9-_]+/g, '-');
        const newName = String(body.name || '').trim() || newId;

        if (!newId) return sendJson(res, 400, { error: '请输入合法的英文/数字模板 ID（如 my-brand-clean）' });

        const tplRoot = path.join(rootDir, 'workflows', wfId, 'templates');
        const regPath = path.join(tplRoot, 'registry.json');
        const baseDir = loadWorkflowTemplate(rootDir, wfId, baseId)?.dir;
        if (!baseDir || !isInsideDir(tplRoot, baseDir)) return sendJson(res, 400, { error: '请先选择现有模板' });
        const newDir = path.join(tplRoot, newId);

        if (!fs.existsSync(baseDir)) return sendJson(res, 404, { error: `基础模板不存在: ${baseId}` });
        if (fs.existsSync(newDir)) return sendJson(res, 400, { error: `模板 ID "${newId}" 已存在` });

        fs.cpSync(baseDir, newDir, { recursive: true });
        const tplYamlPath = path.join(newDir, 'template.yaml');
        const tplMeta = yaml.load(fs.readFileSync(tplYamlPath, 'utf8'));
        tplMeta.id = newId;
        tplMeta.name = newName;
        if (body.tagline) tplMeta.tagline = String(body.tagline).trim();
        fs.writeFileSync(tplYamlPath, yaml.dump(tplMeta, { lineWidth: 120 }), 'utf8');

        const reg = JSON.parse(fs.readFileSync(regPath, 'utf8'));
        reg.templates.push({ id: newId, dir: newId, enabled: true });
        fs.writeFileSync(regPath, JSON.stringify(reg, null, 2) + '\n', 'utf8');

        return sendJson(res, 200, { ok: true, workflowId: wfId, id: newId, name: newName });
      }

      if (pathname === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }

      // ---------- Static Frontend Assets ----------
      let relAsset = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const staticPath = path.resolve(publicDir, relAsset);
      if (isInsideDir(publicDir, staticPath) && fs.existsSync(staticPath) && fs.statSync(staticPath).isFile()) {
        const ext = path.extname(staticPath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(staticPath).pipe(res);
        return;
      }

      sendText(res, 404, 'Not Found');
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message });
    }
  });

  return server;
}

export async function startStudioServer({ rootDir, port = 3210, openBrowser = false } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('端口必须是 0 到 65535 之间的整数');
  }
  const server = createStudioServer({ rootDir });

  // Adjacent Windows ports may belong to a reserved range. Let the OS choose.
  try {
    server.listen(port, STUDIO_HOST);
    await once(server, 'listening');
  } catch (err) {
    if (!port || !['EADDRINUSE', 'EACCES'].includes(err.code)) throw err;
    server.listen(0, STUDIO_HOST);
    await once(server, 'listening');
  }

  const actualPort = server.address().port;
  const localUrl = `http://${STUDIO_HOST}:${actualPort}`;
  console.log(`\n========================================================`);
  console.log(`  个人产品营销工作台 UI 已启动`);
  console.log(`  仅限本机访问: ${localUrl}`);
  console.log(`  按 Ctrl + C 可随时关闭本地服务`);
  console.log(`========================================================\n`);
  if (openBrowser && process.platform === 'win32') {
    spawn('cmd.exe', ['/c', 'start', '', localUrl], { detached: true, stdio: 'ignore' }).unref();
  }
  return { server, port: actualPort, host: STUDIO_HOST, url: localUrl };
}

// Standalone CLI launch: node core/studio/server.mjs [--port 3210] [--open]
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  try {
    const { values } = parseArgs({
      options: {
        port: { type: 'string', default: '3210' },
        open: { type: 'boolean', default: false },
      },
    });
    await startStudioServer({ port: Number(values.port), openBrowser: values.open });
  } catch (err) {
    if (err.code?.startsWith('ERR_PARSE_ARGS')) {
      console.error('工作台仅限本机访问。支持的启动参数为 --port <端口> 和 --open。');
    } else {
      console.error('❌ 启动工作台 UI 失败:', err.message);
    }
    process.exitCode = 1;
  }
}
