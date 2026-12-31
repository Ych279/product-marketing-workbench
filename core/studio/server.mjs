import fs from 'node:fs';
import { once } from 'node:events';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import * as yaml from 'js-yaml';
import {
  configuredOutputRoot,
  loadWorkbenchConfig,
  outputId,
  requireOutputRoot,
  resolveProductsRoot,
  saveWorkbenchConfig,
} from '../config.mjs';
import { missingIgnoreRules } from '../release-check.mjs';
import { normalizeEcommerceBrief, sharedBrief } from '../ecommerce-brief.mjs';
import { listRepairs, readRepair, approveRepair } from '../mcp/photo-repair.mjs';
import { isAiConfigured } from '../ai.mjs';
import { addLogo, deleteLogo, listLogos, logoLimit, previewLogoDeletion, readLogo, resolveLogo } from '../brand-logos.mjs';
import { createUpdater } from '../update.mjs';
import { assertPersonalPath, programRoot } from '../desktop-workspace.mjs';
import { installedMcp } from '../desktop-entries.mjs';
import { createTableApi } from '../../workflows/product-table/service.mjs';
import { createDailyApi } from '../../workflows/daily-content/service.mjs';
import { createListingApi } from './listing.mjs';
import { createBatchApi } from './batch.mjs';
import { makeProductGroup } from './product-groups.mjs';
import { aiReuseStatus, aiReuseControl } from '../ai-reuse.mjs';
import { createKnowledgeApi } from './kb.mjs';
import { createAssistantApi } from './assistant.mjs';
import { createSheetImport, sheetLimit } from './sheet-import.mjs';
import { exportHistory, renderDelivery } from './history.mjs';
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
  isDemoSkuDir,
  productFile,
  resolveAssetFile,
  resolveSkuDir,
} from '../../workflows/pdp-generator/paths.mjs';
import { renderWorkflowPage } from '../../workflows/pdp-generator/renderer.mjs';
import { normalizeComposition, anchorSections, prepareComposition, readShopTable } from '../../workflows/ecommerce-detail/composition.mjs';
import { normalizeVariants, variantsFor } from '../../workflows/ecommerce-detail/variants.mjs';
import { ecommerceSample } from './ecommerce-samples.mjs';
import { sceneFilePattern } from '../../workflows/ecommerce-detail/scene-plan.mjs';
import { imageFitSettings } from '../../workflows/pdp-generator/image-fit.mjs';
import { normalizeFlyerExtras } from '../../workflows/pdp-generator/flyer-extras.mjs';
import { normalizeFlyerPhotoProcessing } from '../../workflows/pdp-generator/flyer-photos.mjs';
import { normalizeFlyerOutputs } from '../../workflows/pdp-generator/flyer-outputs.mjs';
import { normalizeEcommerceOutputs } from '../../workflows/ecommerce-detail/outputs.mjs';
import {
  getSectionTableRef,
  loadTableFile,
  parseTableRef,
  resolveSectionTablePath,
  specColumns,
} from '../../workflows/pdp-generator/table-loader.mjs';
import { outputParts } from '../output.mjs';
import { checkProduct, revision, writeEditedFile, checkVersion } from './review.mjs';
import { loadRulesPack, resolveRenderOptions } from '../../workflows/pdp-generator/steps.mjs';

const STUDIO_HOST = '127.0.0.1';
const UPLOAD_IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp'];
const LIST_IMAGE_EXTS = [...UPLOAD_IMAGE_EXTS, '.svg'];
const UPLOAD_TABLE_EXTS = ['.xlsx', '.xlsm', '.csv'];
const RESERVED_WIN_NAMES = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_UPLOAD_JSON_BYTES = 16 * 1024 * 1024;
const MAX_UPLOAD_FILE_BYTES = 10 * 1024 * 1024;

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

function studioConfig(rootDir, config) {
  const ai = {};
  for (const key of ['text', 'vision','image']) {
    const { provider, baseUrl, model, apiKey } = config.ai?.[key] || {};
    ai[key] = { provider, baseUrl, model, keyConfigured: Boolean(apiKey), configured: isAiConfigured(config.ai?.[key]) };
  }
  const outputRoot = configuredOutputRoot(rootDir, config);
  return { activePack: config.activePack, paths: { ...config.paths, outputRoot }, ...sharedBrief(config),
    outputId: outputId(rootDir, outputRoot), ai, renderDefaults: config.renderDefaults || {}, mcpDesigns: config.mcpDesigns || {} };
}

async function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const mb = Math.max(1, Math.round(maxBytes / (1024 * 1024)));
      throw Object.assign(new Error(`请求内容超过 ${mb} MB`), { status: 413 });
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('请求 JSON 格式不正确'), { status: 400 });
  }
}

function isInsideDir(parentDir, targetPath) {
  const rel = path.relative(path.resolve(parentDir), path.resolve(targetPath));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function assertWritableSkuDir(rootDir, skuDir) {
  assertPersonalPath(rootDir, skuDir);
  if (isDemoSkuDir(rootDir, skuDir)) {
    throw Object.assign(
      new Error('内置演示目录 studio-demo 为只读示例，请先点击「+ 新建型号」创建您自己的产品目录后再上传素材或编辑文案。'),
      { status: 400 }
    );
  }
  if (!fs.existsSync(productFile(skuDir, 'spec.yaml'))) {
    throw Object.assign(new Error('产品目录无效（缺少 spec.yaml）'), { status: 404 });
  }
}

function sanitizeUploadFilename(rawName, allowedExts) {
  const raw = String(rawName || '').trim();
  if (!raw || raw.includes('/') || raw.includes('\\') || raw.includes('\0')) {
    throw Object.assign(new Error('文件名不合法（不能包含路径分隔符）'), { status: 400 });
  }
  const base = path.basename(raw);
  if (!base || base === '.' || base === '..' || base.endsWith('.') || base.endsWith(' ')) {
    throw Object.assign(new Error('文件名不合法'), { status: 400 });
  }
  if (/[<>:"|?*\x00-\x1f]/.test(base)) {
    throw Object.assign(new Error('文件名包含系统禁止字符 (< > : " | ? *)'), { status: 400 });
  }
  const ext = path.extname(base).toLowerCase();
  const stem = path.basename(base, ext);
  if (!stem || RESERVED_WIN_NAMES.test(stem)) {
    throw Object.assign(new Error('文件名为系统保留名称，请重命名后再上传'), { status: 400 });
  }
  if (!allowedExts.includes(ext)) {
    throw Object.assign(
      new Error(`不支持的文件类型 (${ext || '无扩展名'})，支持：${allowedExts.join(' / ')}`),
      { status: 400 }
    );
  }
  return base;
}

function decodeBase64Payload(dataBase64, maxRawBytes = MAX_UPLOAD_FILE_BYTES) {
  if (typeof dataBase64 !== 'string' || !dataBase64.trim()) {
    throw Object.assign(new Error('文件内容为空'), { status: 400 });
  }
  const cleaned = dataBase64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  if (!cleaned || !/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    throw Object.assign(new Error('文件 Base64 编码格式无效'), { status: 400 });
  }
  const buf = Buffer.from(cleaned, 'base64');
  if (!buf.length) throw Object.assign(new Error('文件内容为空'), { status: 400 });
  if (buf.length > maxRawBytes) {
    throw Object.assign(
      new Error(`单文件大小不能超过 ${Math.round(maxRawBytes / (1024 * 1024))} MB`),
      { status: 413 }
    );
  }
  return buf;
}

function registerPreviewAssets(previewAssets, skuDir, names) {
  const key = path.resolve(skuDir);
  const set = new Set(previewAssets.get(key));
  for (const name of names) {
    if (name) set.add(String(name));
  }
  previewAssets.delete(key);
  previewAssets.set(key, set);
  if (previewAssets.size > 100) previewAssets.delete(previewAssets.keys().next().value);
}

function summarizeTableFile(skuDir, fullPath, relPath, { sheet } = {}) {
  const name = path.basename(fullPath);
  const ext = path.extname(fullPath).toLowerCase();
  const sizeKb = (fs.statSync(fullPath).size / 1024).toFixed(1);
  try {
    const loaded = loadTableFile(fullPath, { sheet });
    const imageCol = loaded.headers.includes('产品图') ? '产品图' : '';
    const imageChecks = [];
    if (imageCol) {
      for (const row of loaded.records) {
        const imgName = String(row[imageCol] || '').trim();
        if (!imgName) {
          imageChecks.push({ file: '', exists: false, missingField: true });
        } else {
          try {
            const resolved = resolveAssetFile(skuDir, imgName);
            imageChecks.push({ file: imgName, exists: resolved.exists });
          } catch {
            imageChecks.push({ file: imgName, exists: false });
          }
        }
      }
    }
    return {
      name,
      relPath,
      ext,
      sizeKb,
      ok: true,
      sheets: loaded.sheets || [],
      sheetName: loaded.sheetName || '',
      headers: loaded.headers,
      rowCount: loaded.records.length,
      specColumns: specColumns(loaded),
      previewRows: loaded.records.slice(0, 8),
      imageCol,
      imageSummary: imageCol
        ? {
            total: imageChecks.length,
            matched: imageChecks.filter((c) => c.exists).length,
            missing: imageChecks.filter((c) => !c.exists && !c.missingField).map((c) => c.file),
            emptyCount: imageChecks.filter((c) => c.missingField).length,
          }
        : null,
    };
  } catch (err) {
    return {
      name,
      relPath,
      ext,
      sizeKb,
      ok: false,
      error: err.message,
      sheets: [],
      sheetName: '',
      headers: [],
      rowCount: 0,
      previewRows: [],
      imageCol: '',
      imageSummary: null,
    };
  }
}

function collectProductData(rootDir, skuDir, previewAssets) {
  const specPath = productFile(skuDir, 'spec.yaml');
  if (!fs.existsSync(specPath)) {
    throw Object.assign(new Error('未找到 spec.yaml，请先选择有效产品目录'), { status: 404 });
  }
  const rawYaml = fs.readFileSync(specPath, 'utf8');
  let spec = {};
  let yamlError = '';
  try {
    spec = yaml.load(rawYaml) || {};
  } catch (err) {
    yamlError = err.message;
  }

  const images = [], sceneImages = [];
  const assetTokens = [];
  const scanImageDir = (dirPath, location) => {
    if (!fs.existsSync(dirPath)) return;
    for (const dirent of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (!dirent.isFile()) continue;
      const ext = path.extname(dirent.name).toLowerCase();
      if (!LIST_IMAGE_EXTS.includes(ext)) continue;
      const fullPath = path.join(dirPath, dirent.name);
      const relPath = location === 'images' ? `images/${dirent.name}` : dirent.name;
      const sizeKb = (fs.statSync(fullPath).size / 1024).toFixed(1);
      assetTokens.push(relPath, dirent.name);
      const group = sceneFilePattern.test(dirent.name) ? sceneImages : images;
      group.push({
        name: dirent.name,
        relPath,
        location,
        ext,
        sizeKb,
        url: `/api/pdp/asset?skuDir=${encodeURIComponent(skuDir)}&file=${encodeURIComponent(relPath)}`,
      });
    }
  };
  scanImageDir(productFile(skuDir, 'images'), 'images');
  scanImageDir(skuDir, 'root');
  images.sort((a, b) => {
    if (a.location !== b.location) return a.location === 'images' ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
  registerPreviewAssets(previewAssets, skuDir, assetTokens);

  const tables = [];
  const scanTableDir = (dirPath, location) => {
    if (!fs.existsSync(dirPath)) return;
    for (const dirent of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (!dirent.isFile()) continue;
      const ext = path.extname(dirent.name).toLowerCase();
      if (!UPLOAD_TABLE_EXTS.includes(ext)) continue;
      const fullPath = path.join(dirPath, dirent.name);
      const relPath = location === 'tables' ? `tables/${dirent.name}` : dirent.name;
      tables.push(summarizeTableFile(skuDir, fullPath, relPath));
    }
  };
  scanTableDir(productFile(skuDir, 'tables'), 'tables');
  scanTableDir(skuDir, 'root');
  tables.sort((a, b) => a.relPath.localeCompare(b.relPath, 'zh-CN'));

  return {
    skuDir,
    isDemo: isDemoSkuDir(rootDir, skuDir),
    spec,
    rawYaml,
    revision: revision(rawYaml),
    yamlError,
    images,
    sceneImages,
    tables,
  };
}

function applySectionTableBinding(sec, skuDir, { file, sheet, columns }) {
  const cleanFile = String(file || '').trim().replace(/\\/g, '/');
  const cleanSheet = String(sheet || '').trim();
  const prevRef = getSectionTableRef(sec);
  const prevParsed = parseTableRef(prevRef, sec.sheet);

  delete sec.csv;
  delete sec.file;
  delete sec.table;
  delete sec.sheet;

  if (cleanFile) {
    const ext = path.extname(cleanFile).toLowerCase();
    if (ext === '.xlsx' || ext === '.xlsm') sec.file = cleanFile;
    else sec.csv = cleanFile;
    if (cleanSheet) sec.sheet = cleanSheet;
    if (sec.type === 'spec_sheet' && (cleanFile !== prevParsed.fileRef || cleanSheet !== prevParsed.sheet)) {
      const binding = resolveSectionTablePath(skuDir, sec);
      const fields = specColumns(loadTableFile(binding.fullPath, { sheet: binding.sheet }));
      if (fields.error) throw Object.assign(new Error(fields.error), { status: 400 });
    }
  }

  if (Array.isArray(columns)) {
    const cleanedCols = columns.map((c) => String(c || '').trim()).filter(Boolean);
    if (cleanedCols.length > 0) sec.columns = cleanedCols;
    else delete sec.columns;
  } else if (cleanFile && (cleanFile !== prevParsed.fileRef || cleanSheet !== prevParsed.sheet)) {
    // When binding a new table or sheet, drop stale explicit columns if they don't match new headers
    if (Array.isArray(sec.columns) && sec.columns.length > 0) {
      try {
        const targetPath = productFile(skuDir, cleanFile);
        if (fs.existsSync(targetPath)) {
          const loaded = loadTableFile(targetPath, { sheet: cleanSheet || undefined });
          const headerSet = new Set(loaded.headers);
          if (!sec.columns.some((col) => headerSet.has(col))) {
            delete sec.columns;
          }
        }
      } catch {
        // Keep existing columns if unreadable
      }
    }
  }
}

function applySpecFormUpdate(spec, skuDir, form) {
  const next = spec && typeof spec === 'object' && !Array.isArray(spec) ? structuredClone(spec) : {};
  next.meta = next.meta && typeof next.meta === 'object' ? next.meta : {};
  next.sections = Array.isArray(next.sections) ? next.sections : [];

  if (form.meta && typeof form.meta === 'object') {
    for (const key of ['brand', 'model', 'title', 'footer']) {
      if (typeof form.meta[key] === 'string') {
        const val = form.meta[key].trim();
        if (val) next.meta[key] = val;
        else delete next.meta[key];
      }
    }
  }

  if (form.hero && typeof form.hero === 'object') {
    let hero = next.sections.find((s) => s && s.type === 'hero');
    if (!hero) {
      hero = { id: 'cover', type: 'hero' };
      next.sections.unshift(hero);
    }
    for (const key of ['tag', 'model', 'title', 'description', 'image']) {
      if (typeof form.hero[key] === 'string') {
        const val = form.hero[key].trim();
        if (val) hero[key] = val;
        else delete hero[key];
      }
    }
    if (Array.isArray(form.hero.badges)) {
      const cleaned = form.hero.badges
        .map((b) => ({
          value: String(b?.value || '').trim(),
          label: String(b?.label || '').trim(),
        }))
        .filter((b) => b.value || b.label);
      if (cleaned.length > 0) hero.badges = cleaned;
      else delete hero.badges;
    }
  }

  if (form.imageTable && typeof form.imageTable === 'object') {
    const fileVal = typeof form.imageTable.file === 'string' ? form.imageTable.file.trim() : undefined;
    let sec = next.sections.find((s) => s && s.type === 'image_table');
    if (!sec && fileVal) {
      sec = { id: 'compare', type: 'image_table', title: '系列型号对比', eyebrow: 'SERIES LINEUP' };
      const heroIdx = next.sections.findIndex((s) => s && s.type === 'hero');
      next.sections.splice(heroIdx >= 0 ? heroIdx + 1 : next.sections.length, 0, sec);
    }
    if (sec) {
      if (typeof form.imageTable.title === 'string' && form.imageTable.title.trim()) {
        sec.title = form.imageTable.title.trim();
      }
      if (typeof form.imageTable.mode === 'string' && ['rows', 'cards-table'].includes(form.imageTable.mode)) {
        sec.mode = form.imageTable.mode;
      }
      if (fileVal !== undefined) {
        applySectionTableBinding(sec, skuDir, {
          file: fileVal,
          sheet: form.imageTable.sheet,
          columns: form.imageTable.columns,
        });
      }
    }
  }

  if (form.specSheet && typeof form.specSheet === 'object') {
    const fileVal = typeof form.specSheet.file === 'string' ? form.specSheet.file.trim() : undefined;
    let sec = next.sections.find((s) => s && s.type === 'spec_sheet');
    if (!sec && fileVal) {
      sec = { id: 'specs', type: 'spec_sheet', title: '完整技术参数', eyebrow: 'SPECIFICATION' };
      next.sections.push(sec);
    }
    for (const key of ['usage', 'footnote']) {
      if (typeof form.specSheet[key] !== 'string') continue;
      const text = form.specSheet[key].trim();
      if (!sec && text) {
        throw Object.assign(new Error('请先绑定规格表，再添加适用场景或表底附注。'), { status: 400 });
      }
      if (text) sec[key] = text;
      else if (sec) delete sec[key];
    }
    if (sec) {
      if (typeof form.specSheet.title === 'string' && form.specSheet.title.trim()) {
        sec.title = form.specSheet.title.trim();
      }
      if (fileVal !== undefined) {
        applySectionTableBinding(sec, skuDir, {
          file: fileVal,
          sheet: form.specSheet.sheet,
        });
      }
    }
  }

  if (form.notes && typeof form.notes === 'object') {
    const notices = Array.isArray(form.notes.notices)
      ? form.notes.notices.map((s) => String(s || '').trim()).filter(Boolean)
      : null;
    const packing = Array.isArray(form.notes.packing_list)
      ? form.notes.packing_list
          .map((p) => ({
            name: String(p?.name ?? p?.item ?? '').trim(),
            qty: String(p?.qty || '').trim() || '× 1',
          }))
          .filter((p) => p.name)
      : null;

    let sec = next.sections.find((s) => s && s.type === 'notes_and_box');
    const hasContent = (notices && notices.length > 0) || (packing && packing.length > 0);
    if (!sec && hasContent) {
      sec = { id: 'notes', type: 'notes_and_box', title: '使用说明与包装清单', eyebrow: 'PACKAGE & NOTES' };
      next.sections.push(sec);
    }
    if (sec) {
      if (notices !== null) sec.notices = notices;
      if (packing !== null) sec.packing_list = packing;
    }
  }

  return next;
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
      let model = '';
      let theme = '';
      let template = '';
      let productMode = 'single';
      try {
        const spec = yaml.load(fs.readFileSync(path.join(dir, 'spec.yaml'), 'utf8')) || {};
        model = String(spec.meta?.model || '');
        title = String(spec.meta?.title || model || d.name);
        theme = spec.theme || '';
        template = spec.template || '';
        if (['kit','series'].includes(spec.ecommerce?.category)) productMode=spec.ecommerce.category;
      } catch {
        // Keep defaults
      }
      return { id: d.name, model, title, theme, template, dir, productMode };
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
    { path: 'workflows/product-table/workflow.yaml', label: '智能选表与敏感列规则 (product-table/workflow.yaml)', group: '工作流配置' },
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

export function createStudioServer({
  rootDir = path.resolve(import.meta.dirname, '..', '..'), autoCheck = false, fetchImpl, desktopSession, onDesktopRestart,
} = {}) {
  const appRoot = programRoot(rootDir);
  const desktop = appRoot !== rootDir;
  if (desktop && !/^[a-f0-9]{64}$/.test(desktopSession || '')) throw new Error('桌面会话尚未初始化');
  const publicDir = path.join(import.meta.dirname, 'public');
  const recentExports = exportHistory(rootDir, 'render');
  const previewAssets = new Map();
  const updater = createUpdater(appRoot, { fetchImpl, desktop, workspace:rootDir, onDesktopRestart });
  const knowledge = createKnowledgeApi(rootDir, fetchImpl);
  const assistant = createAssistantApi(rootDir, fetchImpl);
  function createProduct({name,dir='',template}, fresh = true) {
    if (typeof name !== 'string' || (!dir && (!name.trim() || name !== name.trim() || name.startsWith('-') ||
        /[\\/]/.test(name) || name.length > 120))) {
      throw Object.assign(new Error('请填写有效的型号目录名，不能含路径分隔符或以短横线开头。'),{status:400});
    }
    if (!dir) outputParts(name);
    const target = dir ? path.resolve(dir) : path.join(resolveProductsRoot(rootDir),name);
    if (fresh && (fs.lstatSync(target,{throwIfNoEntry:false}) || fs.existsSync(path.resolve(name,'spec.yaml')))) {
      throw Object.assign(new Error('该型号目录已存在，请打开原产品后填入，或换一个目录名。'),{status:409});
    }
    const args = [path.join(appRoot, 'scripts','new-sku.mjs'),'--template',String(template || 'hifi-flagship')];
    if (dir) args.push('--dir',dir);
    else args.push(name);
    const output = execFileSync(process.execPath, args, {cwd:rootDir,encoding:'utf8',windowsHide:true,
      env: desktop ? {...process.env, PMW_DESKTOP_WORKSPACE:rootDir} : process.env});
    return {dir:target,output};
  }
  const sheetImport = createSheetImport({rootDir,fetchImpl,assertWritable:assertWritableSkuDir,
    createProduct: options => createProduct(options).dir});
  const table = createTableApi(rootDir, fetchImpl);
  const batch = createBatchApi(rootDir);
  const daily = createDailyApi(rootDir, { fetchImpl });
  const listing = createListingApi(rootDir,{fetchImpl,products:()=>listProducts(rootDir)});
  let activeWrites = 0;

  const server = http.createServer(async (req, res) => {
    let writing = false;
    try {
      const host = req.headers.host;
      const port = req.socket.localPort;
      if (desktop && (host !== STUDIO_HOST + ':' + port || req.headers['x-pmw-session'] !== desktopSession)) {
        return sendJson(res, 403, { error: '请从工作台桌面窗口访问' });
      }
      if (desktop) res.setHeader('Cache-Control', 'no-store');
      if (![STUDIO_HOST + ':' + port, 'localhost:' + port].includes(host) ||
          (req.headers.origin && req.headers.origin !== 'http://' + host) ||
          req.headers['sec-fetch-site'] === 'cross-site') {
        return sendJson(res, 403, { error: '仅允许本机工作台页面访问' });
      }
      const tableChunk = req.method === 'POST' && /^\/api\/table\/chunk\?/.test(req.url) &&
        req.headers['content-type'] === 'application/octet-stream';
      if (req.method === 'POST' && !tableChunk && !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
        return sendJson(res, 415, { error: '请使用 JSON 请求' });
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'self'; base-uri 'none'");
      const url = new URL(req.url || '/', `http://${STUDIO_HOST}`);
      const pathname = url.pathname;

      // These browser-safe modules come from the running program, never the personal workspace.
      const sharedModules = { '/shop-card.js':'card-render.mjs', '/shop-specifications.mjs':'specifications.mjs',
        '/specifications.mjs':'specifications.mjs', '/variants.mjs':'variants.mjs', '/poster.mjs':'poster.mjs',
        '/single-views.mjs':'single-views.mjs',
        '/kit-display.mjs':'kit-display.mjs', '/kit-styles.mjs':'kit-styles.mjs', '/kit-silhouette.mjs':'kit-silhouette.mjs',
        '/kit-labels.mjs':'kit-labels.mjs' };
      if (req.method === 'GET' && Object.hasOwn(sharedModules,pathname)) {
        const name = sharedModules[pathname];
        const file = path.resolve(import.meta.dirname, '../../workflows/ecommerce-detail', name);
        return sendText(res, 200, fs.readFileSync(file, 'utf8'), MIME_TYPES['.js']);
      }

      if (req.method === 'GET' && pathname === '/api/update/status') {
        return sendJson(res, 200, updater.status());
      }
      if (req.method === 'POST' && pathname === '/api/update/check') {
        await readJsonBody(req, 1024);
        return sendJson(res, 200, updater.check());
      }
      if (req.method === 'POST' && pathname === '/api/update/restart') {
        const body = await readJsonBody(req, 1024);
        if (!desktop || activeWrites) return sendJson(res,409,{ error:'请先完成桌面工作台的保存或导出。' });
        await updater.restart(body?.version);
        return sendJson(res,202,{ restarting:true });
      }
      if (req.method === 'POST' && pathname === '/api/update/install') {
        const body = await readJsonBody(req, 1024);
        if (activeWrites) return sendJson(res, 409, { error: '请等待保存或导出完成再更新。' });
        return sendJson(res, 202, updater.install(body?.version));
      }
      if (req.method === 'POST' && /^\/api\/update\/(diagnose|preview|install-local|open-desktop)$/.test(pathname)) {
        const action = pathname.split('/').at(-1);
        const body = await readJsonBody(req, action === 'preview' ? 45 * 1024 * 1024 : 2048);
        const install = action === 'install-local' || action === 'open-desktop';
        if (updater.locked() || (install && activeWrites)) return sendJson(res, 409, { error: '请等待当前操作完成。' });
        try {
          return sendJson(res, install ? 202 : 200, await updater.tools(action, body));
        } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      }
      if (req.method === 'POST') {
        if (updater.locked()) return sendJson(res, 409, { error: '工作台正在升级或需要恢复，请查看更新提示后重启。' });
        writing = true;
        activeWrites++;
      }

      if (pathname === '/api/ai-reuse') {
        res.setHeader('Cache-Control', 'no-store');
        try {
          if (req.method === 'GET') return sendJson(res, 200, aiReuseStatus(rootDir));
          if (req.method === 'POST') return sendJson(res, 200, aiReuseControl(rootDir, await readJsonBody(req, 2048)));
          return sendJson(res, 405, { error: '不支持此操作。' });
        } catch (err) {
          return sendJson(res, err.status || 400, { error: err.message });
        }
      }
      const moduleRoute = /^\/api\/(kb|table|daily|assistant|listing|batch)\/(.+)$/.exec(pathname);
      if (tableChunk) {
        try {
          return sendJson(res,200,await table.chunk(Object.fromEntries(url.searchParams),req));
        } catch (err) { return sendJson(res,err.status || 400,{error:err.message}); }
      }
      if (moduleRoute) {
        const [, feature, action] = moduleRoute;
        const handler = { kb: knowledge, table, daily, assistant, listing, batch }[feature];
        res.setHeader('Cache-Control', 'no-store');
        const limit = feature === 'daily' && action === 'local-read' ? MAX_UPLOAD_JSON_BYTES :
          feature === 'table' ? 36 * 1024 * 1024 : feature === 'assistant' ? 24 * 1024 : feature==='listing'?256*1024:undefined;
        const body = req.method === 'POST' ? await readJsonBody(req, limit) : Object.fromEntries(url.searchParams);
        try {
          let cancel;
          if (feature === 'table' && action === 'catalog-save') {
            cancel = new AbortController();
            res.once('close', () => cancel.abort());
          }
          const result = await handler.handle(req.method, action, body, cancel?.signal);
          if (result.image) {
            res.writeHead(200, { 'Content-Type': result.mime, 'Cache-Control': 'no-store' });
            return res.end(result.image);
          }
          return sendJson(res, 200, result);
        } catch (err) {
          return sendJson(res, err.status || 400, { error: err.message, code: err.code });
        }
      }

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
        const doctor = getDoctorSummary(appRoot);

        const shapeWf = (def) => ({
          id: def.id,
          revision: revision(fs.readFileSync(def.configFile)),
          name: def.name,
          defaultTemplate: def.defaultTemplate,
          defaultPreset: def.defaultPreset || '',
          productImages: imageFitSettings(def),
          output: def.output || {},
          presets: def.presets || {},
          steps: def.steps || [],
        });

        const shapeTpls = (list) =>
          list.map((t) => ({
            id: t.id,
            name: t.name,
            tagline: t.tagline,
            layout: t.layout,
            description: t.description,
            isDefault: t.isDefault,
            defaults: t.defaults,
          }));

        const mcpServerPath = path.join(appRoot, 'core', 'mcp', 'server.mjs');
        const mcpEntry = (desktop && installedMcp(rootDir, appRoot)) || {
          command: desktop ? process.execPath : 'node',
          ...(desktop ? { env: { PMW_DESKTOP_WORKSPACE: rootDir } } : {}),
          args: [mcpServerPath],
        };
        const mcpName = 'product-marketing-workbench';
        const mcpConfig = { mcpServers: { [mcpName]: mcpEntry } };
        // Each snippet is independent. A scoped connection must never also start the full server.
        const scopedMcpConfigs = Object.fromEntries(['design', 'flyer', 'ecommerce'].map(scope => [
          scope, { mcpServers: { [mcpName + '-' + scope]: { ...mcpEntry, args: [...mcpEntry.args, '--scope', scope] } } },
        ]));

        return sendJson(res, 200, {
          rootDir,
          desktop: desktop ? { workspace: rootDir, appVersion: updater.status().currentVersion } : null,
          configPath,
          configExists: exists,
          config: studioConfig(rootDir, config),
          recentExports: recentExports.load(true),
          productsRoot: resolveProductsRoot(rootDir),
          hasTemplateSample: fs.existsSync(path.join(rootDir, 'products/studio-demo/spec.yaml')),
          products,
          workflows,
          pdpWorkflow: shapeWf(pdpDef),
          ecomWorkflow: shapeWf(ecomDef),
          templates: shapeTpls(templates),
          ecomTemplates: shapeTpls(ecomTemplates),
          editableFiles,
          doctor,
          mcpConfig,
          scopedMcpConfigs,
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
        assertPersonalPath(rootDir, target);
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

      if (pathname === '/api/pdp/logos') {
        try {
          if (req.method === 'GET') {
            if (!url.searchParams.has('id')) return sendJson(res, 200, { logos: listLogos(rootDir) });
            const bytes = readLogo(rootDir, url.searchParams.get('id'));
            res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store',
              'Cross-Origin-Resource-Policy': 'same-origin' });
            return res.end(bytes);
          }
          if (req.method !== 'POST') return sendJson(res, 405, { error: '不支持此操作。' });
          const body = await readJsonBody(req, 7 * 1024 * 1024);
          let result;
          if (body.action === 'upload') {
            result = await addLogo(rootDir, body, decodeBase64Payload(body.dataBase64, logoLimit));
          } else if (body.action === 'preview-delete') {
            return sendJson(res, 200, previewLogoDeletion(rootDir, body));
          } else if (body.action === 'delete') {
            deleteLogo(rootDir, body);
          } else return sendJson(res, 400, { error: '请选择上传或删除 Logo。' });
          return sendJson(res, 200, { ...result, logos: listLogos(rootDir) });
        } catch (err) {
          const error = err.code === 'OUTPUT_PATH_REQUIRED' ? '请先选择输出目录，再管理本机 Logo。' :
            err.code === 'EBUSY' ? '文件正在被其他程序占用，请关闭占用文件的程序后重试。' :
            err.code ? '请检查工作空间的 Logo 目录及读写权限。' : err.message;
          return sendJson(res, err.status || 400, { error, code: err.code });
        }
      }

      if (req.method === 'POST' && pathname === '/api/pdp/photo-repairs') {
        const body=await readJsonBody(req,8192);
        res.setHeader('Cache-Control','no-store');
        try {
          const target=requireOutputRoot({rootDir});
          if (!body || body.outputId!==outputId(rootDir,target)) {
            return sendJson(res,409,{code:'OUTPUT_TARGET_MISMATCH',error:'请刷新工作台，重新核对输出位置。'});
          }
          const {id,action,digests}=body;
          if (body.workflowId!==undefined && body.workflowId!=='pdp-generator') throw new Error('修复工作流无效');
          const scope=body.workflowId==='pdp-generator'?'flyer:'+body.outputId:undefined;
          const fields=action==='list'?[]:action==='preview'?['id']:['id','digests'];
          if (Object.keys(body).some(k=>!['outputId','action','workflowId',...fields].includes(k))) throw new Error('请求字段错误');
          if (action==='list') return sendJson(res,200,{repairs:listRepairs(rootDir,scope)});
          if (action==='preview') {
            const {approved,jobs}=await readRepair(rootDir,id,undefined,scope);
            const data=(file,b)=>'data:'+MIME_TYPES[path.extname(file)]+';base64,'+b.toString('base64');
            return sendJson(res,200,{approved,jobs:jobs.map(j=>({asset:j.asset,sourceDigest:j.sourceDigest,digest:j.digest,
              originalUrl:data(j.original,j.originalBytes),repairedUrl:data('image.'+j.ext,j.bytes)}))});
          }
          if (action==='approve') return sendJson(res,200,await approveRepair(rootDir,id,digests,scope));
          throw new Error('未知操作');
        } catch (err) {
          return sendJson(res,400,{code:err.code,error:err.code==='REPAIR_FILE_REQUIRED'?'修复副本尚未就绪，请待外部 AI 完成后刷新。':
            '无法核对本次修复图，请检查输出目录与文件，重新打开对比。'});
        }
      }

      if (req.method === 'POST' && pathname === '/api/pdp/ecommerce-brief') {
        const body = await readJsonBody(req, 16384);
        let target;
        try { target = requireOutputRoot({ rootDir }); }
        catch (err) { return sendJson(res, 400, { code:err.code, error:'请先在工作台选择默认输出目录。' }); }
        if (!body || body.outputId !== outputId(rootDir,target) || Object.keys(body).some(k => !['outputId','brief'].includes(k))) {
          return sendJson(res, 409, {code:'OUTPUT_TARGET_MISMATCH', error:'请刷新页面核对默认目录后再保存搭配要求。'});
        }
        const brief = body.brief === null ? null : normalizeEcommerceBrief(body.brief);
        saveWorkbenchConfig(rootDir, {ecommerceBrief:brief});
        return sendJson(res, 200, {brief});
      }

      if (req.method === 'POST' && (pathname === '/api/render-defaults' || pathname === '/api/pdp/mcp-design')) {
        const body = await readJsonBody(req, 16384);
        const { workflowId, template, preset = '', outputRoot } = body;
        const forMcp = pathname === '/api/pdp/mcp-design';
        if (!['pdp-generator', 'ecommerce-detail'].includes(workflowId)) {
          return sendJson(res, 400, { error: '请选择详情彩页或电商详情页。' });
        }
        if (forMcp) {
          let target;
          try { target = requireOutputRoot({ rootDir }); }
          catch (err) { return sendJson(res, 400, { code: err.code, error: '请先在工作台选择默认输出目录。' }); }
          if (body.outputId !== outputId(rootDir, target) || outputRoot !== undefined || body.outRoot !== undefined) {
            return sendJson(res, 409, { code: 'OUTPUT_TARGET_MISMATCH', error: '默认目录已变化，请刷新页面核对后重新选择版式。' });
          }
          if (body.followLocal === true) {
            saveWorkbenchConfig(rootDir, { mcpDesigns: { [workflowId]: null } });
            return sendJson(res, 200, { selection: null });
          }
          if (!body.options || typeof body.logo !== 'string' || typeof body.imageFit !== 'string') {
            return sendJson(res, 400, { error: '请核对要同步的模板、Logo 和出图参数。' });
          }
        }
        const definition = loadWorkflowDefinition(rootDir, workflowId);
        if (!listWorkflowTemplates(rootDir, workflowId).some(t => t.id === template) ||
            typeof preset !== 'string' || (preset && (!Object.hasOwn(definition.presets || {}, preset) ||
              (forMcp && workflowId!=='ecommerce-detail' && definition.presets[preset].template !== template)))) {
          return sendJson(res, 400, { error: '模板或预设不可用，请刷新页面。' });
        }
        const settings = { template, preset, options: null };
        if (workflowId === 'ecommerce-detail' && body.ecommerceOutputs !== undefined) {
          settings.ecommerceOutputs = normalizeEcommerceOutputs(body.ecommerceOutputs);
        }
        if (workflowId === 'pdp-generator') {
          settings.flyerExtras = normalizeFlyerExtras(body.flyerExtras);
          if (body.flyerPhotoProcessing !== undefined) {
            settings.flyerPhotoProcessing = normalizeFlyerPhotoProcessing(body.flyerPhotoProcessing,body.imageFit,forMcp);
          }
          if (body.flyerOutputs !== undefined) settings.flyerOutputs = normalizeFlyerOutputs(body.flyerOutputs);
        }
        if (body.imageFit !== undefined) {
          settings.imageFit = imageFitSettings(definition, body.imageFit).mode;
        }
        if (body.logo !== undefined) {
          const logo = resolveLogo(rootDir, body);
          settings.logo = logo?.id || '';
          settings.logoPosition = logo?.position || 'left';
          settings.logoSize = logo?.size || 'medium';
        }
        if (body.options) {
          const { width, format, maxSliceHeight, theme } = body.options;
          if (!Number.isInteger(width) || width < 320 || width > 4096 ||
              !Number.isInteger(maxSliceHeight) || maxSliceHeight < 240 || maxSliceHeight > 16000 ||
              !['both', 'jpg', 'png'].includes(format) ||
              !['', 'dark-gold', 'studio-silver', 'warm-tube'].includes(theme)) {
            return sendJson(res, 400, { error: '请检查配色、图片宽度、格式与分段高度。' });
          }
          settings.options = { width, format, maxSliceHeight, theme };
        }
        if (forMcp) {
          saveWorkbenchConfig(rootDir, { mcpDesigns: { [workflowId]: settings } });
          return sendJson(res, 200, { selection: settings });
        }
        const patch = { renderDefaults: { [workflowId]: settings } };
        if (outputRoot) {
          if (!path.isAbsolute(outputRoot) || !fs.statSync(outputRoot, { throwIfNoEntry: false })?.isDirectory()) {
            return sendJson(res, 400, { error: '请选择有效的默认输出目录。' });
          }
          patch.paths = { outputRoot: path.resolve(outputRoot) };
        }
        return sendJson(res, 200, { config: studioConfig(rootDir, saveWorkbenchConfig(rootDir, patch).config) });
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
        return sendJson(res, 200, { ok: true, config: studioConfig(rootDir, saved.config) });
      }

      if (req.method === 'POST' && pathname === '/api/ai-config') {
        const body = await readJsonBody(req);
        const { config } = loadWorkbenchConfig(rootDir);
        const ai = {};
        for (const key of ['text', 'vision','image']) {
          const input = body.ai?.[key];
          if (!input) continue;
          const target = {};
          for (const field of ['provider', 'baseUrl', 'model']) {
            if (typeof input[field] === 'string') target[field] = input[field].trim();
          }
          if (input.clearKey === true) target.apiKey = '';
          else if (typeof input.apiKey === 'string' && input.apiKey.trim()) target.apiKey = input.apiKey.trim();
          const old = config.ai?.[key] || {};
          const base = value => String(value || '').trim().replace(/\/+$/, '');
          if (old.apiKey && target.apiKey === undefined &&
              ((target.provider ?? old.provider) !== old.provider || base(target.baseUrl ?? old.baseUrl) !== base(old.baseUrl))) {
            const type = key === 'text' ? '文字' : key==='image'?'场景生图':'视觉';
            return sendJson(res, 400, { error: type + '模型的协议或地址已变更。请重新填写该接口的密钥，或勾选清除旧密钥后再保存。' });
          }
          ai[key] = target;
        }
        const saved = saveWorkbenchConfig(rootDir, { ai });
        return sendJson(res, 200, { ok: true, ai: studioConfig(rootDir, saved.config).ai });
      }

      if (req.method === 'POST' && pathname === '/api/open-folder') {
        const body = await readJsonBody(req);
        const target = String(body.path || '').trim();
        if (!target || !fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
          return sendJson(res, 400, { error: '目录不存在或尚未创建' });
        }
        if (process.platform === 'win32') {
          spawn(path.join(process.env.SystemRoot, 'explorer.exe'), [path.resolve(target)], { detached: true, stdio: 'ignore' }).unref();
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
        const sample = url.searchParams.get('sample') === '1' && !sku && !dir;
        const skuDir = sample
          ? path.join(rootDir, 'products/studio-demo') : resolveSkuDir({ skuArg: sku, dirArg: dir, rootDir, productsRoot });
        const specPath = productFile(skuDir, 'spec.yaml');
        if (!fs.existsSync(specPath)) {
          return sendText(res, 404, '未找到 spec.yaml，请先选择有效产品目录');
        }

        const showcase = sample && workflowId==='ecommerce-detail' &&
          (url.searchParams.get('suite')==='1' || url.searchParams.has('productMode'));
        let spec = showcase ? {} : yaml.load(fs.readFileSync(specPath, 'utf8'));
        const { config } = loadWorkbenchConfig(rootDir);
        const workflow = loadWorkflowDefinition(rootDir, workflowId);
        const render = resolveRenderOptions(rootDir, workflow, spec, {
          template: templateId, theme, width, preset: url.searchParams.get('preset') || undefined,
          logo: url.searchParams.get('logo') ?? undefined,
          imageFit: url.searchParams.get('imageFit') ?? undefined,
          flyerPhotoProcessing: url.searchParams.get('flyerPhotoProcessing') ?? undefined,
          flyerExtras: url.searchParams.get('flyerExtras') ?? undefined,
          logoPosition: url.searchParams.get('logoPosition') ?? undefined,
          logoSize: url.searchParams.get('logoSize') ?? undefined,
        });
        const rules = loadRulesPack(rootDir, workflow.steps?.find(s => s.id === 'load-spec')?.rulesFile);
        const assets = new Set();
        let sampleImages;
        if (showcase) {
          const demo = await ecommerceSample(render.template, url.searchParams.get('productMode'));
          sampleImages = demo.images;
          spec = prepareComposition(demo.spec,skuDir,undefined,sampleImages);
          if (url.searchParams.get('thumbnail')==='1' && url.searchParams.get('compositionPreview')==='main') {
            spec.ecommerce.main = spec.ecommerce.main.slice(0,1);
          }
        }
        const { html } = await renderWorkflowPage({
          sampleImages,
          spec,
          compositionPreview: url.searchParams.get('compositionPreview') === 'main' ? 'main' : undefined,
          skuDir,
          rootDir,
          workflowId,
          templateObj: render.template,
          logo: render.logo,
          imageFit: render.imageFit,
          flyerPhotoProcessing: render.flyerPhotoProcessing,
          flyerExtras: render.flyerExtras,
          themeOverride: render.theme,
          activePack: config.activePack || 'audio-hifi',
          defaultFooter: rules.defaultFooter,
          width: render.width,
          imgUrlTransform: (filename) => {
            if (!filename) return '';
            if (sampleImages) return sampleImages.get(filename).url;
            resolveAssetFile(skuDir, filename);
            assets.add(String(filename));
            return `/api/pdp/asset?skuDir=${encodeURIComponent(skuDir)}&file=${encodeURIComponent(filename)}`;
          },
        });
        for (const asset of previewAssets.get(skuDir) || []) assets.add(asset);
        previewAssets.delete(skuDir);
        previewAssets.set(skuDir, assets);
        if (previewAssets.size > 100) previewAssets.delete(previewAssets.keys().next().value);
        return sendText(res, 200, html, 'text/html; charset=utf-8');
      }

      // ---------- API: PDP Product Material & Copy Editor ----------
      const sheetRoute = /^\/api\/pdp\/sheet\/(inspect|select|photo|apply|preview|ask|close)$/.exec(pathname);
      if (sheetRoute) {
        const action = sheetRoute[1];
        try {
          if (action === 'photo' && req.method === 'GET') {
            const image = url.searchParams.get('image');
            if (!/^\d+$/.test(image)) return sendJson(res,400,{error:'请选择图片。'});
            const {type,bytes} = sheetImport.photo(url.searchParams.get('session'),Number(image));
            res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin'});
            return res.end(bytes);
          }
          if (req.method !== 'POST' || action === 'photo') return sendJson(res,405,{error:'请求方法不支持。'});
          const input = await readJsonBody(req,action === 'inspect' ? 65*1024*1024 : 128*1024);
          if (action === 'inspect' && input.dataBase64) {
            input.bytes = decodeBase64Payload(input.dataBase64,sheetLimit);
            delete input.dataBase64;
          }
          return sendJson(res,200,await sheetImport.handle(action,input));
        } catch (err) {
          const error = err.code === 'OUTPUT_PATH_REQUIRED' ? '请先选择输出目录，再导入图片与参数表。' :
            err.code ? '无法处理表格或写入素材，请检查文件及产品目录权限。' : err.message;
          return sendJson(res,err.status >= 400 && err.status <= 599 ? err.status : 400,{error,code:err.code});
        }
      }
      if (req.method === 'GET' && pathname === '/api/pdp/product-data') {
        const sku = url.searchParams.get('sku') || undefined;
        const dir = url.searchParams.get('dir') || undefined;
        const skuDir = resolveSkuDir({
          skuArg: sku,
          dirArg: dir,
          rootDir,
          productsRoot: resolveProductsRoot(rootDir),
        });
        const data = collectProductData(rootDir, skuDir, previewAssets);
        if (url.searchParams.get('shop') === '1' && !data.yamlError) {
          if (data.spec?.ecommerce !== undefined) {
            data.spec.ecommerce = normalizeComposition(data.spec.ecommerce);
          }
          try { data.shopTable = readShopTable(data.spec, skuDir); }
          catch (error) { data.shopTable = []; data.shopTableError = error.message; }
        }
        return sendJson(res, 200, data);
      }

      if (req.method === 'POST' && pathname === '/api/pdp/product-group') {
        const body = await readJsonBody(req);
        try { return sendJson(res,200,await makeProductGroup(rootDir,body)); }
        catch (err) { return sendJson(res,err.status || 400,{error:err.message,code:err.code}); }
      }

      if (req.method === 'POST' && pathname === '/api/pdp/variants') {
        const body = await readJsonBody(req);
        if (!body.revision || Boolean(body.sku) === Boolean(body.dir)) {
          return sendJson(res,400,{error:'请先选择一个产品并读取资料版本。'});
        }
        const skuDir = resolveSkuDir({skuArg:body.sku,dirArg:body.dir,rootDir,productsRoot:resolveProductsRoot(rootDir)});
        assertWritableSkuDir(rootDir,skuDir);
        const file = productFile(skuDir,'spec.yaml');
        try {
          requireOutputRoot({rootDir,outRootOverride:body.outRoot});
          checkVersion(file, body.revision);
          const spec = yaml.load(fs.readFileSync(file,'utf8'));
          if (!Array.isArray(spec?.sections) || (spec.variants != null && spec.variants.version !== 1)) {
            throw new Error('产品资料或多规格版本不兼容，已保留原始资料。');
          }
          const wasInShop = ['shop','both'].includes(spec.variants?.scope);
          spec.variants = normalizeVariants(body.variants);
          if (spec.ecommerce?.enabled) {
            if (['kit','series'].includes(spec.ecommerce.category) && variantsFor(spec.variants,'ecommerce-detail')) {
              throw new Error('该产品已启用组合套装或同系列对比，请为单款商品设置电商规格。');
            }
            if (wasInShop && variantsFor(spec.variants,'ecommerce-detail') === null) prepareComposition(spec,skuDir);
          }
          const next = writeEditedFile(file,yaml.dump(spec,{lineWidth:120,noRefs:true}),body.revision);
          return sendJson(res,200,{ok:true,revision:next});
        } catch (err) {
          return sendJson(res,err.status || 400,{error:err.message,code:err.code});
        }
      }

      if (req.method === 'POST' && pathname === '/api/pdp/shop-plan') {
        const body = await readJsonBody(req);
        if (!body.revision || Boolean(body.sku) === Boolean(body.dir)) {
          return sendJson(res, 400, {error:'保存组合前请先载入一个明确的型号和资料版本。'});
        }
        const skuDir = resolveSkuDir({skuArg:body.sku,dirArg:body.dir,rootDir,productsRoot:resolveProductsRoot(rootDir)});
        assertWritableSkuDir(rootDir, skuDir);
        const file = productFile(skuDir,'spec.yaml');
        try {
          requireOutputRoot({rootDir,outRootOverride:body.outRoot});
          checkVersion(file,body.revision);
          const spec = yaml.load(fs.readFileSync(file,'utf8'));
          if (!Array.isArray(spec?.sections)) throw new Error('请先修复已有产品模块。');
          if (spec.ecommerce !== undefined && spec.ecommerce?.version !== 1) {
            throw new Error('电商配置格式不兼容，已保留原始资料。');
          }
          const plan = normalizeComposition(body.plan);
          if (spec.ecommerce?.category==='series' || plan.category==='series') {
            throw new Error('系列产品图与参数按型号绑定，请从「同系列产品」重新选款创建。');
          }
          spec.ecommerce = plan;
          if (plan.enabled) {
            if (plan.target !== 'main') anchorSections(plan,spec);
            prepareComposition(spec,skuDir);
          }
          const content = yaml.dump(spec, {lineWidth:120, noRefs:true});
          const next = writeEditedFile(file,content,body.revision);
          return sendJson(res,200,{ok:true,revision:next});
        } catch (err) {
          return sendJson(res,err.status || 400,{error:err.message,code:err.code});
        }
      }

      if (req.method === 'GET' && pathname === '/api/pdp/table-preview') {
        const sku = url.searchParams.get('sku') || undefined;
        const dir = url.searchParams.get('dir') || undefined;
        const relFile = String(url.searchParams.get('file') || '').trim();
        const sheet = String(url.searchParams.get('sheet') || '').trim() || undefined;
        if (!relFile) return sendJson(res, 400, { error: '请指定表格文件' });
        const skuDir = resolveSkuDir({
          skuArg: sku,
          dirArg: dir,
          rootDir,
          productsRoot: resolveProductsRoot(rootDir),
        });
        const fullPath = productFile(skuDir, relFile);
        const ext = path.extname(fullPath).toLowerCase();
        if (!UPLOAD_TABLE_EXTS.includes(ext) || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
          return sendJson(res, 404, { error: '找不到指定的表格文件' });
        }
        return sendJson(res, 200, summarizeTableFile(skuDir, fullPath, relFile.replace(/\\/g, '/'), { sheet }));
      }

      if (req.method === 'POST' && pathname === '/api/pdp/upload-image') {
        const body = await readJsonBody(req, MAX_UPLOAD_JSON_BYTES);
        if (body.shopUpload) requireOutputRoot({rootDir,outRootOverride:body.outRoot});
        const skuDir = resolveSkuDir({
          skuArg: body.sku,
          dirArg: body.dir,
          rootDir,
          productsRoot: resolveProductsRoot(rootDir),
        });
        assertWritableSkuDir(rootDir, skuDir);
        const safeName = sanitizeUploadFilename(body.filename, UPLOAD_IMAGE_EXTS);
        const buf = decodeBase64Payload(body.dataBase64);
        const imagesDir = productFile(skuDir, 'images');
        fs.mkdirSync(imagesDir, { recursive: true });
        const target = productFile(skuDir, 'images', safeName);
        if (fs.existsSync(target) && body.overwrite !== true) {
          return sendJson(res, 409, { code: 'ASSET_EXISTS', error: '已存在同名图片' });
        }
        fs.writeFileSync(target, buf, { flag: body.overwrite === true ? 'w' : 'wx' });
        const relPath = `images/${safeName}`;
        registerPreviewAssets(previewAssets, skuDir, [relPath, safeName]);
        return sendJson(res, 200, {
          ok: true,
          filename: safeName,
          relPath,
          sizeKb: (buf.length / 1024).toFixed(1),
          url: `/api/pdp/asset?skuDir=${encodeURIComponent(skuDir)}&file=${encodeURIComponent(relPath)}`,
        });
      }

      if (req.method === 'POST' && pathname === '/api/pdp/delete-image') {
        const body = await readJsonBody(req);
        const skuDir = resolveSkuDir({
          skuArg: body.sku,
          dirArg: body.dir,
          rootDir,
          productsRoot: resolveProductsRoot(rootDir),
        });
        assertWritableSkuDir(rootDir, skuDir);
        const relPath = String(body.relPath || '').trim();
        if (!relPath) return sendJson(res, 400, { error: '未指定要删除的图片路径' });
        if (!/^(?:images\/)?[^/\\:]+$/.test(relPath)) return sendJson(res, 400, { error: '请选择素材列表中的图片' });
        const target = productFile(skuDir, relPath);
        const ext = path.extname(target).toLowerCase();
        if (!LIST_IMAGE_EXTS.includes(ext)) {
          return sendJson(res, 400, { error: '仅允许删除产品目录内的图片文件' });
        }
        if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
          return sendJson(res, 404, { error: '图片文件不存在' });
        }
        fs.unlinkSync(target);
        return sendJson(res, 200, { ok: true, deleted: relPath });
      }

      if (req.method === 'POST' && pathname === '/api/pdp/upload-table') {
        const body = await readJsonBody(req, MAX_UPLOAD_JSON_BYTES);
        const skuDir = resolveSkuDir({
          skuArg: body.sku,
          dirArg: body.dir,
          rootDir,
          productsRoot: resolveProductsRoot(rootDir),
        });
        assertWritableSkuDir(rootDir, skuDir);
        const safeName = sanitizeUploadFilename(body.filename, UPLOAD_TABLE_EXTS);
        const buf = decodeBase64Payload(body.dataBase64);
        const tablesDir = productFile(skuDir, 'tables');
        fs.mkdirSync(tablesDir, { recursive: true });
        const target = productFile(skuDir, 'tables', safeName);
        const existedBefore = fs.existsSync(target);
        if (existedBefore && body.overwrite !== true) {
          return sendJson(res, 409, { code: 'ASSET_EXISTS', error: '已存在同名表格' });
        }
        const backupBuf = existedBefore ? fs.readFileSync(target) : null;
        fs.writeFileSync(target, buf, { flag: existedBefore ? 'w' : 'wx' });

        const relPath = `tables/${safeName}`;
        const summary = summarizeTableFile(skuDir, target, relPath);
        if (!summary.ok) {
          if (existedBefore && backupBuf) fs.writeFileSync(target, backupBuf);
          else if (fs.existsSync(target)) fs.unlinkSync(target);
          return sendJson(res, 400, { error: `表格解析失败，未保存：${summary.error}` });
        }
        return sendJson(res, 200, { ok: true, table: summary });
      }

      if (req.method === 'POST' && pathname === '/api/pdp/delete-table') {
        const body = await readJsonBody(req);
        const skuDir = resolveSkuDir({
          skuArg: body.sku,
          dirArg: body.dir,
          rootDir,
          productsRoot: resolveProductsRoot(rootDir),
        });
        assertWritableSkuDir(rootDir, skuDir);
        const relPath = String(body.relPath || '').trim();
        if (!relPath) return sendJson(res, 400, { error: '未指定要删除的表格路径' });
        if (!/^(?:tables\/)?[^/\\:]+$/.test(relPath)) return sendJson(res, 400, { error: '请选择素材列表中的表格' });
        const target = productFile(skuDir, relPath);
        const ext = path.extname(target).toLowerCase();
        if (!UPLOAD_TABLE_EXTS.includes(ext)) {
          return sendJson(res, 400, { error: '仅允许删除产品目录内的表格文件' });
        }
        if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
          return sendJson(res, 404, { error: '表格文件不存在' });
        }
        fs.unlinkSync(target);
        return sendJson(res, 200, { ok: true, deleted: relPath });
      }

      if (req.method === 'POST' && pathname === '/api/pdp/save-spec') {
        const body = await readJsonBody(req);
        const skuDir = resolveSkuDir({
          skuArg: body.sku,
          dirArg: body.dir,
          rootDir,
          productsRoot: resolveProductsRoot(rootDir),
        });
        assertWritableSkuDir(rootDir, skuDir);
        const specPath = productFile(skuDir, 'spec.yaml');

        checkVersion(specPath, body.revision);
        if (typeof body.rawYaml === 'string') {
          let parsed;
          try {
            parsed = yaml.load(body.rawYaml);
          } catch (err) {
            return sendJson(res, 400, { error: `YAML 语法错误: ${err.message}` });
          }
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.sections) || !parsed.sections.length) {
            return sendJson(res, 400, { error: 'spec.yaml 必须包含有效的 sections 模块列表' });
          }
          writeEditedFile(specPath, body.rawYaml, body.revision);
          return sendJson(res, 200, { ok: true, spec: parsed, rawYaml: body.rawYaml });
        }

        if (body.form && typeof body.form === 'object') {
          const existing = yaml.load(fs.readFileSync(specPath, 'utf8')) || {};
          const updated = applySpecFormUpdate(existing, skuDir, body.form);
          if (!Array.isArray(updated.sections) || !updated.sections.length) {
            return sendJson(res, 400, { error: 'spec.yaml 必须至少保留一个有效模块' });
          }
          const dumped = yaml.dump(updated, { lineWidth: 120, noRefs: true });
          writeEditedFile(specPath, dumped, body.revision);
          return sendJson(res, 200, { ok: true, spec: updated, rawYaml: dumped });
        }

        return sendJson(res, 400, { error: '请提供 form 表单数据或 rawYaml 文本' });
      }

      // ---------- API: PDP QA Check & Workflow Execution ----------
      if (req.method === 'GET' && pathname === '/api/pdp/exports') {
        const outputRoot = configuredOutputRoot(rootDir, loadWorkbenchConfig(rootDir).config);
        return sendJson(res, 200, { outputId: outputId(rootDir, outputRoot), recentExports: recentExports.load(true) });
      }

      if (req.method === 'POST' && pathname === '/api/pdp/qa') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, checkProduct(rootDir, body));
      }

      if (req.method === 'POST' && pathname === '/api/pdp/run') {
        const body = await readJsonBody(req);
        const workflowId = body.workflowId || 'pdp-generator';
        if (!['pdp-generator', 'ecommerce-detail'].includes(workflowId)) {
          return sendJson(res, 400, { ok: false, error: `不支持的出图工作流: ${workflowId}` });
        }
        if (body.review !== undefined || body.batch) {
          const latest = checkProduct(rootDir, { ...body, workflowId });
          if (!latest.ok || !latest.review || latest.review !== body.review || body.force ||
              (body.batch && latest.sampleNotice)) {
            return sendJson(res, 409, { error: '素材、规则或导出设置已变化，或包含演示内容。请重新质检。' });
          }
        }
        if (body.checkpoint !== undefined && body.batch !== true) {
          return sendJson(res, 400, { error: '请通过批量质检与出图继续任务。' });
        }
        const checkpoint = body.checkpoint !== undefined ? batch.start(body) : null;
        try {
          const ctx = await runWorkflow({
            rootDir,
            workflowId,
            options: {
              sku: body.sku || undefined,
              dir: body.dir || undefined,
              template: body.template || undefined,
              imageFit: body.imageFit,
              flyerPhotoProcessing: body.flyerPhotoProcessing,
              flyerExtras: body.flyerExtras,
              flyerOutputs: body.flyerOutputs,
              ecommerceOutputs: body.ecommerceOutputs,
              logo: body.logo,
              logoPosition: body.logoPosition,
              logoSize: body.logoSize,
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

          const delivery = renderDelivery(ctx);
          checkpoint?.complete(delivery);
          if (delivery.outDir && (delivery.sliceReport.length || delivery.documents?.length)) {
            recentExports.add(delivery);
          }
          return sendJson(res, 200, { ...delivery, qa: ctx.state.qa });
        } catch (err) {
          checkpoint?.fail();
          const status = ['OUTPUT_PATH_REQUIRED', 'INVALID_FLYER_EXTRAS', 'INVALID_FLYER_OUTPUTS', 'INVALID_ECOMMERCE_OUTPUTS'].includes(err.code) ? 400 : 500;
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
        const document = ['preview.html', 'main-preview.html', 'qa-report.md'].includes(rel);
        const allowed = recentExports.load().some(entry =>
          entry.outDir === base && (document ? entry.documents : entry.sliceReport)?.some(item => item.file === rel));
        if (!allowed) return sendText(res, 403, 'Forbidden output file');
        const target = path.resolve(base, rel);
        if (!isInsideDir(base, target) || !fs.existsSync(target) || !fs.lstatSync(target).isFile() ||
            (document && fs.statSync(target).nlink !== 1) ||
            !isInsideDir(fs.realpathSync(base), fs.realpathSync(target))) {
          return sendText(res, 404, 'File not found');
        }
        const ext = path.extname(target).toLowerCase();
        res.writeHead(200, {
          'Content-Type': document ? 'application/octet-stream' : MIME_TYPES[ext] || 'application/octet-stream',
          ...(document && {
            'Content-Disposition': 'attachment; filename="' + rel + '"',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "sandbox; default-src 'none'",
          }),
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
        return sendJson(res, 200, { ok:true,...createProduct({name,dir,template},false) });
      }

      // ---------- API: Editable Workflow / Rules / Template Files ----------
      if (req.method === 'GET' && pathname === '/api/config-file') {
        const { normalized, fullPath } = resolveEditableFile(rootDir, url.searchParams.get('path'));
        if (!fs.existsSync(fullPath)) return sendJson(res, 404, { error: '文件不存在' });
        const content = fs.readFileSync(fullPath, 'utf8');
        return sendJson(res, 200, { path: normalized, content, revision: revision(content) });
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

        const saved = writeEditedFile(fullPath, content, body.revision);
        return sendJson(res, 200, { ok: true, path: normalized, revision: saved });
      }

      if (req.method === 'POST' && pathname === '/api/workflows/pdp-steps') {
        const body = await readJsonBody(req);
        const wfId = ['pdp-generator', 'ecommerce-detail'].includes(body.workflowId)
          ? body.workflowId
          : 'pdp-generator';
        const wfPath = path.join(rootDir, 'workflows', wfId, 'workflow.yaml');
        checkVersion(wfPath, body.revision);
        const wf = yaml.load(fs.readFileSync(wfPath, 'utf8'));
        const originalTemplate = wf.defaultTemplate;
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
        writeEditedFile(wfPath, yaml.dump(wf, { lineWidth: 120, noRefs: true }), body.revision);
        if (originalTemplate !== wf.defaultTemplate && loadWorkbenchConfig(rootDir).config.renderDefaults?.[wfId]) {
          // Clear the previous template's overrides without discarding the company's logo or photo policy.
          saveWorkbenchConfig(rootDir, { renderDefaults: { [wfId]: { template: '', preset: '', options: null } } });
        }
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
      sendJson(res, err.status || 500, { ok: false, error: err.message });
    } finally {
      if (writing) activeWrites--;
    }
  });

  server.on('close', knowledge.clear);
  server.on('close', table.clear);
  server.on('close', listing.close);
  server.on('close', () => assistant.clear?.());
  server.on('close', sheetImport.clear);
  server.canClose = () => !activeWrites && updater.status().state !== 'updating';
  if (autoCheck) server.once('listening', updater.check);
  return server;
}

export async function startStudioServer({ rootDir, port = 3210, openBrowser = false, autoCheck = false, fetchImpl, desktopSession, onDesktopRestart } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('端口必须是 0 到 65535 之间的整数');
  }
  const server = createStudioServer({ rootDir, autoCheck, fetchImpl, desktopSession, onDesktopRestart });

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
  if (desktopSession) return { server, port: actualPort, host: STUDIO_HOST, url: localUrl };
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
        'no-update-check': { type: 'boolean', default: false },
      },
    });
    await startStudioServer({ port: Number(values.port), openBrowser: values.open, autoCheck: !values['no-update-check'] });
  } catch (err) {
    if (err.code?.startsWith('ERR_PARSE_ARGS')) {
      console.error('工作台仅限本机访问。支持的启动参数为 --port <端口>、--open 和 --no-update-check。');
    } else {
      console.error('❌ 启动工作台 UI 失败:', err.message);
    }
    process.exitCode = 1;
  }
}
