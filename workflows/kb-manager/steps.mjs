import fs from 'node:fs';
import path from 'node:path';
import { isAiConfigured } from '../../core/ai.mjs';
import { extractDocument, supportedExtensions } from './extract.mjs';
import { planLibrary, describeImage } from './assistant.mjs';
import { paths, hash, field, withLibrary, previous, stale, commitPlan, no } from './store.mjs';

const images = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp']);
export function kind(ext) {
  if (images.has(ext)) return 'image';
  if (['.xlsx', '.xlsm', '.csv'].includes(ext)) return 'table';
  if (ext === '.pdf') return 'pdf';
  return ext === '.docx' ? 'word' : 'text';
}

export function ignoredEntry(name) {
  return /^[.~]/.test(name) ||
    /^(?:node_modules|workspace-out|published-log\.csv|workbench\.config.*|知识库草稿|(?:credentials?|secrets?|api[-_]?keys?|tokens?|passwords?)\..*)$/i.test(name);
}

export function sourceFolder(rootDir, value) {
  const source = field(value, 4096, '资料目录');
  if (!source || /^[\\/]{2}/.test(source) || (!path.isAbsolute(source) && source !== 'products/studio-demo')) {
    no('请指定本机资料目录的完整路径。');
  }
  const abs = path.resolve(rootDir, source);
  const stat = fs.lstatSync(abs, { throwIfNoEntry: false });
  if (!stat?.isDirectory() || stat.isSymbolicLink() || abs === path.parse(abs).root ||
      ignoredEntry(path.basename(abs)) || path.relative(abs, fs.realpathSync(abs))) {
    no('请指定有效的本机资料文件夹，不支持隐藏目录、链接或整个磁盘。');
  }
  return fs.realpathSync(abs);
}

export function enabledSteps(workflow) {
  const enabled = workflow.steps.filter(s => s.enabled !== false).map(s => s.id);
  if (enabled[0] !== 'scan-inbox' || enabled.at(-1) !== 'update-sqlite-index' || enabled.at(-2) !== 'plan-library') {
    no('请将扫描放在第一步，分类规划与确认入库放在最后两步。');
  }
  return enabled;
}

export function prepareContext(ctx) {
  const { options, rootDir, workflow, state } = ctx;
  const { config, kbDir, outputRoot } = paths(rootDir, options, true);
  const ai = config.ai;
  if (options.useAI && !isAiConfigured(ai.text)) no('请先完成文字模型配置。');
  if (options.useVision && !isAiConfigured(ai.vision)) no('请先完成视觉模型配置。');
  const sourceDir = sourceFolder(rootDir, options.dir);
  enabledSteps(workflow);
  const goal = field(options.goal, 500, '建库目的');
  Object.assign(state, { kbDir, outputRoot, sourceDir, goal, warnings: [], documents: [], files: [], totalChars: 0,
    seen: new Set(), ai: options.useAI ? ai : null, vision: options.useVision ?
      payload => describeImage({ ...payload, ai, fetchImpl: options.fetchImpl }) : undefined });
}

async function scan({ state, workflow }) {
  const config = workflow.ingest || {};
  const limit = Math.min(100, Math.max(1, Number(config.batchLimit) || 100));
  const allowed = new Set(supportedExtensions.filter(ext => config.supportedExtensions?.includes(ext)));
  let size = 0, entries = 0;
  async function walk(dir, depth) {
    if (depth > 20) no('资料子目录过深，请改选更具体的文件夹。');
    const files = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const item of files) {
      if (++entries > 20000) no('目录下文件过多，请改选具体的子目录。');
      if (item.isSymbolicLink() || ignoredEntry(item.name)) continue;
      const sourcePath = path.join(dir, item.name);
      if (item.isDirectory()) {
        if (path.relative(path.join(state.kbDir, 'index'), sourcePath) !== '') await walk(sourcePath, depth + 1);
        continue;
      }
      const ext = path.extname(item.name).toLowerCase();
      if (!item.isFile() || !allowed.has(ext)) continue;
      const stat = await fs.promises.lstat(sourcePath);
      if (!stat.isFile() || stat.nlink > 1 || !stat.size || stat.size > 64 * 1024 * 1024) {
        state.warnings.push(item.name + ' 为空、不是普通文件或超过 64 MiB，已跳过。');
        continue;
      }
      size += stat.size;
      if (state.files.length >= limit || size > 512 * 1024 * 1024) no('每批最多 ' + limit + ' 份、合计 512 MiB，请按子文件夹分批整理。');
      state.files.push({ name: item.name, sourcePath, kind: kind(ext), size: stat.size, modified: stat.mtimeMs });
    }
  }
  await walk(state.sourceDir, 0);
  if (!state.files.length) no(state.warnings[0] || '目录里没有可读取的资料，请检查文件格式和入库配置。');
}

function chunks(parts) {
  const result = [];
  for (const { location, text } of parts) {
    let rest = text.trim(), n = 0;
    while (rest) {
      let cut = Math.min(rest.length, 1800);
      if (rest.length > cut) {
        const boundary = Math.max(...['。', '！', '？', '\n', '；'].map(c => rest.lastIndexOf(c, cut - 1)));
        if (boundary > 800) cut = boundary + 1;
        else if (/[\uD800-\uDBFF]/.test(rest[cut - 1])) cut--;
      }
      n++;
      result.push({ location: location + (n > 1 || rest.length > cut ? ' · 片段 ' + n : ''), text: rest.slice(0, cut) });
      rest = rest.slice(cut).trim();
    }
  }
  return result;
}

async function extract(ctx, kinds) {
  const { state, workflow, rootDir, options } = ctx;
  for (const file of state.files.filter(f => kinds.includes(f.kind))) {
    let parsed, digest;
    try {
      const stat = await fs.promises.lstat(file.sourcePath);
      if (!stat.isFile() || stat.nlink > 1 || path.relative(file.sourcePath, fs.realpathSync(file.sourcePath))) no('文件路径含有链接。');
      if (stat.size !== file.size || stat.mtimeMs !== file.modified) no('读取时文件发生变化，请重新规划。');
      const bytes = await fs.promises.readFile(file.sourcePath);
      if (bytes.length !== file.size) no('读取时文件发生变化，请重新规划。');
      digest = hash(bytes);
      if (file.digest && file.digest !== digest) no('文件内容有变，请重新扫描。');
      if (state.seen.has(digest)) {
        state.warnings.push(file.name + ' 与本批其他文件内容相同，已合并。');
        continue;
      }
      state.seen.add(digest);
      const same = withLibrary(rootDir, false, db => previous(db, { ...file, digest }), options);
      const recognized = new Map();
      if (same?.digest === digest && (same.kind === 'image' || same.kind === 'pdf')) {
        const existing = withLibrary(rootDir, false, db => db.prepare(
          'SELECT location,text FROM parts WHERE docId=? ORDER BY position').all(same.id));
        for (const part of existing) {
          const match = /^(原图|第 \d+ 页) · 视觉识别/.exec(part.location);
          if (match) recognized.set(match[1], (recognized.get(match[1]) || '') + part.text);
        }
      }
      if (same?.digest === digest && !stale(same)) {
        const retry = state.vision && same.sourcePath === file.sourcePath && same.warnings.includes('待识别');
        if (!retry) {
          state.documents.push({ ...file, id: String(state.documents.length + 1), digest, duplicate: true,
            category: same.category, tags: JSON.parse(same.tags), isPublic: !!same.isPublic,
            parts: [], warnings: ['资料库中已存在相同文件，保留原记录。'] });
          continue;
        }
      }
      parsed = await extractDocument(file.sourcePath, { bytes, vision: state.vision, recognized,
        pdfScanThresholdCharsPerPage: workflow.ingest?.pdfScanThresholdCharsPerPage });
      const added = parsed.parts.filter(p => p.location.endsWith(' · 视觉识别')).length;
      if (added < recognized.size) no('原有视觉识别结果未能完整保留，已停止更新该文件。');
      parsed.enriched = added > recognized.size;
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      state.warnings.push(file.name + ' 未解析。' + (error.code ? '请检查文件是否可读。' : error.message));
      continue;
    }
    const parts = chunks(parsed.parts);
    state.totalChars += parts.reduce((sum, item) => sum + item.text.length, 0);
    if (state.totalChars > 8_000_000) no('提取内容超过 800 万字，请按目录分批处理。');
    state.documents.push({ ...file, ...parsed, parts, digest, id: String(state.documents.length + 1),
      isPublic: false, duplicate: false });
  }
}

// 队列只持有文件信息。按需读取当前批次，始终在本机解析和分类，不接收任何模型参数。
export async function previewLocalBatch({ rootDir, workflow, kbDir, outputRoot, goal, files, check }) {
  const state = { kbDir, outputRoot, goal, documents: [], warnings: [], seen: new Set(), totalChars: 0 };
  const ctx = { rootDir, workflow, options: { kbDir, quiet: true }, state };
  let consumed = 0, bytes = 0, parts = 0, duplicates = 0;
  for (const file of files) {
    check();
    // 单份提取上限为 300 万字，给下一份留足空间，避免超限后整页重试。
    if (bytes + file.size > 512 * 1024 * 1024 || state.totalChars > 5_000_000 || parts >= 20_000) break;
    bytes += file.size;
    consumed++;
    state.files = [file];
    const index = state.documents.length;
    await extract(ctx, [file.kind]);
    const doc = state.documents[index];
    if (doc?.duplicate) {
      state.documents.pop();
      duplicates++;
    } else if (doc) parts += doc.parts.length;
  }
  if (state.documents.length) await plan(ctx);
  return { plan: state.plan ?? null, consumed, duplicates, failures: state.warnings };
}

async function plan({ state, options }) {
  if (!state.documents.length) no(state.warnings.slice(0, 3).join(' ') || '没有成功解析的文件，请检查已启用的解析步骤。');
  const documents = state.documents.filter(doc => !doc.duplicate);
  const result = await planLibrary({ ai: documents.length ? state.ai : null, goal: state.goal, documents,
    categoryNames: options.categoryNames, fetchImpl: options.fetchImpl });
  for (const assignment of result.assignments) {
    const doc = documents.find(d => d.id === assignment.id);
    doc.category = assignment.category;
    doc.tags = assignment.tags;
  }
  state.plan = { documents: state.documents, warnings: state.warnings, goal: state.goal, kbDir: state.kbDir,
    outputRoot: state.outputRoot, mode: result.mode, categories: result.categories, questions: result.questions };
  if (!options.quiet) {
    for (const d of state.documents) console.log('  ' + d.name + ' → ' + d.category + (d.duplicate ? '（重复）' : ''));
    for (const warning of state.warnings) console.warn(warning);
  }
}

function confirm({ state, rootDir, options }) {
  if (!options.confirmImport) {
    if (!options.quiet) console.log('仅预览，未写入。确认后可在工作台入库或使用 --confirm-import。');
    return;
  }
  state.result = withLibrary(rootDir, true, db => commitPlan(db, state.plan, {
    documents: state.documents,
  }), options);
  if (!options.quiet) console.log('已写入本机知识库', state.result);
}

export const STEP_HANDLERS = {
  'scan-inbox': scan,
  'parse-pdf': ctx => extract(ctx, ['pdf']),
  'catalog-images': ctx => extract(ctx, ['image']),
  'parse-office': ctx => extract(ctx, ['word', 'table', 'text']),
  'plan-library': plan,
  'update-sqlite-index': confirm,
};
