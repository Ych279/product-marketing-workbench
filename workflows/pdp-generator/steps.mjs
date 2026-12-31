import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as yaml from 'js-yaml';
import { chromium } from 'playwright-core';
import {
  formatPattern,
  getTodayString,
  requireOutputRoot,
  resolveProductsRoot,
} from '../../core/config.mjs';
import { outputParts, reserveOutputDir } from '../../core/output.mjs';
import { requireLocalBrowser } from '../../core/browser.mjs';
import { resolveLogo } from '../../core/brand-logos.mjs';
import { loadWorkflowTemplate } from '../../core/registry.mjs';
import { isDemoSkuDir, productFile, resolveAssetFile, resolveSkuDir } from './paths.mjs';
import { extractTablePlainText, getSectionTableRef, resolveSectionTablePath, loadTableFile, specColumns } from './table-loader.mjs';
import { checkPowerRatings } from './power-check.mjs';
import { mainImageSections, renderWorkflowPage, resolveTableRows, specForWorkflow } from './renderer.mjs';
import { variantGroups } from '../ecommerce-detail/variants.mjs';
import { posterOptionNames } from '../ecommerce-detail/poster.mjs';
import { imageFitSettings } from './image-fit.mjs';
import { normalizeFlyerExtras } from './flyer-extras.mjs';
import { normalizeFlyerPhotoProcessing } from './flyer-photos.mjs';
import { normalizeFlyerOutputs } from './flyer-outputs.mjs';
import { ecommerceOutputsForProduct, invalidEcommerceOutputs, normalizeEcommerceOutputs } from '../ecommerce-detail/outputs.mjs';

// An in-process-only composition for a listing. JSON bodies, MCP arguments
// and command line flags cannot supply a symbol key.
export const listingComposition = Symbol('listing composition');
export const listingScreens = Symbol('listing visual screens');
export const flyerPhotoReview = Symbol('one-time reviewed flyer photos');

const DEFAULT_RULES = {
  riskyAdWords: [
    '国家级',
    '世界级',
    '最高级',
    '最佳',
    '第一品牌',
    '全网第一',
    '销量第一',
    '顶级',
    '极品',
    '绝对',
    '永久',
    '零失真',
    '碾压',
    '完爆',
    '吊打',
  ],
  checks: {
    requireImpedanceWithPower: true,
    requirePowerType: true,
    recommendedSections: ['hero', 'image_table', 'spec_sheet'],
  },
};

export function loadRulesPack(rootDir, rulesFileRel) {
  const target = rulesFileRel
    ? path.resolve(rootDir, rulesFileRel)
    : path.join(rootDir, 'packs', 'audio-hifi', 'rules.yaml');
  if (!fs.existsSync(target)) return DEFAULT_RULES;
  const loaded = yaml.load(fs.readFileSync(target, 'utf8')) || {};
  return {
    ...DEFAULT_RULES,
    ...loaded,
    checks: { ...DEFAULT_RULES.checks, ...(loaded.checks || {}) },
  };
}

function collectImages(spec, skuDir, inputs, errors, warnings) {
  const refs = [];
  const pushImg = (location, file) => {
    const resolved = resolveAssetFile(skuDir, file);
    if (resolved.external) return;
    inputs?.add(resolved.fullPath);
    refs.push({ location, file: String(file), fullPath: resolved.fullPath, exists: resolved.exists });
  };

  for (const sec of spec.sections || []) {
    const tag = sec.id || sec.type;
    if (sec.image) pushImg(`模块 [${tag}] 主图`, sec.image);

    if (Array.isArray(sec.items)) {
      sec.items.forEach((it, i) => {
        if (it.image) pushImg(`模块 [${tag}] 第${i + 1}项图`, it.image);
      });
    }

    if (sec.type === 'image_table') {
      const imageCol = sec.image_col || '产品图';
      const nameCol = sec.name_col || '型号';
      if (getSectionTableRef(sec)) {
        const resolved = resolveSectionTablePath(skuDir, sec);
        inputs?.add(resolved.fullPath);
        if (!fs.existsSync(resolved.fullPath) || !fs.statSync(resolved.fullPath).isFile()) {
          refs.push({ location: `模块 [${tag}] 表格数据源`, file: resolved.raw, fullPath: resolved.fullPath, exists: false });
          continue;
        }
      }
      const { headers, rows } = resolveTableRows(sec, skuDir);
      if (getSectionTableRef(sec)) {
        const missing = Array.isArray(sec.columns) ? sec.columns.filter(c => !headers.includes(c)) : [];
        if (missing.length) errors.push('图文对比表 [' + tag + '] 缺少指定列「' + missing.join('、') + '」，请重新核对表头。');
        if (!rows.length) errors.push('图文对比表 [' + tag + '] 缺少产品数据。');
      }
      rows.forEach((row, i) => {
        const img = row[imageCol];
        const rowLabel = row[nameCol] || `第${i + 1}行`;
        if (!img) {
          refs.push({
            location: `图文表格 [${tag}] - ${rowLabel}`,
            file: '(未填写对应产品图)',
            fullPath: '',
            missingField: true,
          });
        } else {
          pushImg(`图文表格 [${tag}] - ${rowLabel}`, img);
        }
      });
    }

    if (sec.type === 'spec_sheet' && getSectionTableRef(sec)) {
      const resolved = resolveSectionTablePath(skuDir, sec);
      inputs?.add(resolved.fullPath);
      if (!fs.existsSync(resolved.fullPath) || !fs.statSync(resolved.fullPath).isFile()) {
        refs.push({ location: `规格表 [${tag}] 表格数据源`, file: resolved.raw, fullPath: resolved.fullPath, exists: false });
      } else {
        const fields = specColumns(loadTableFile(resolved.fullPath, { sheet: resolved.sheet }));
        if (fields.error) errors.push(resolved.raw + ' · ' + fields.error);
        else if (fields.incomplete) warnings.push(resolved.raw + ' 有 ' + fields.incomplete + ' 行参数项或数值为空，请核对。');
      }
    }
  }
  return refs;
}

function collectAllText(obj, out = []) {
  if (typeof obj === 'string') {
    out.push(obj);
  } else if (Array.isArray(obj)) {
    obj.forEach((v) => collectAllText(v, out));
  } else if (obj && typeof obj === 'object') {
    Object.values(obj).forEach((v) => collectAllText(v, out));
  }
  return out;
}

// Check what will be delivered. Editable plans include inactive cards, asset
// roles, and original table rows; these are not additional customer copy.
function qaContent(spec) {
  const visibleVariants = spec?.variants;
  if (spec?.variants) {
    const {variants, ...rest} = spec;
    spec = rest;
    if (rest.ecommerce?.target !== 'main') {
      spec.sections = [...(rest.sections || []), {id:'variant-options',type:'spec_sheet',groups:variantGroups(variants)}];
    }
  }
  if (!spec?.ecommerce?.enabled) return spec;
  const { ecommerce, ...visible } = spec;
  const sections = ecommerce.target === 'both'
    ? [...mainImageSections(ecommerce.main), ...spec.sections] : spec.sections;
  visible.sections = sections.map(sec => {
    if (sec.type !== 'shop_card') return sec;
    const { card, ...rest } = sec;
    const copy = card.type === 'raw' ? {} : { title: card.title, subtitle: card.subtitle, tags:card.tags };
    const names = posterOptionNames(card, visibleVariants);
    return { ...rest, ...copy, ...(names.length ? {variantNames:names} : {}), items: card.items.map(({ image, caption }) =>
      ({ image, ...(card.type !== 'raw' && caption ? { caption } : {}) })) };
  });
  return visible;
}

export function runAssetCheck(spec, skuDir, inputs) {
  const errors = [];
  const warnings = [];
  const passed = [];

  if (!Array.isArray(spec?.sections) || !spec.sections.length) {
    return { errors: ['spec.yaml 必须至少有一个有效模块'], warnings, passed };
  }
  const refs = collectImages(qaContent(spec), skuDir, inputs, errors, warnings);
  let validAssetCount = 0;
  for (const r of refs) {
    if (r.missingField) {
      warnings.push(`${r.location} 缺少对应的产品图文件名`);
    } else if (!r.exists || !fs.statSync(r.fullPath).isFile()) {
      errors.push(`缺失文件: ${r.location} -> "${r.file}"（期望路径: ${r.fullPath}）`);
    } else {
      validAssetCount++;
    }
  }
  passed.push(`图片与表格关联校验完成：共核对 ${refs.length} 处素材引用，正常 ${validAssetCount} 处`);
  return { errors, warnings, passed };
}

export function runComplianceCheck(spec, skuDir, rules = DEFAULT_RULES, rootDir = path.resolve(import.meta.dirname, '../..')) {
  const errors = [];
  const warnings = [];
  const passed = [];

  const composed = spec.ecommerce?.enabled;
  if (spec.variants && spec.ecommerce?.target !== 'main') {
    passed.push('同款多规格：已单独核对 ' + spec.variants.rows.length + ' 行规格格式，请确认共用图片与各型号相符。');
    if (spec.variants.rows.some(row=>row.includes(''))) warnings.push('部分规格值缺失，表内以「—」标注，未使用其他型号数据补齐。');
  }
  spec = qaContent(spec);
  const textCorpus = collectAllText(spec);
  for (const sec of spec.sections || []) {
    if (getSectionTableRef(sec)) {
      const resolved = resolveSectionTablePath(skuDir, sec);
      if (fs.existsSync(resolved.fullPath) && fs.statSync(resolved.fullPath).isFile()) {
        textCorpus.push(extractTablePlainText(resolved.fullPath, { sheet: resolved.sheet }));
      }
    }
  }
  const merged = textCorpus.join('\n');
  const hero = spec.sections?.find(section => section?.type === 'hero');
  let sampleNotice = '';
  if (isDemoSkuDir(rootDir, skuDir)) {
    sampleNotice = '当前是只读演示产品，导出的图片仅供预览。';
  } else if (/品牌名称 · 示例展示|DEMO-001\b|仅供展示排版|仅供模板预览|此页仅展示设计概念|桌面音箱（虚构示例）|M01\s+\/\s+DESK SERIES|原创矢量示意图/.test(merged)) {
    sampleNotice = '检测到演示文案或示例型号，正式交付前请核对并替换。';
    warnings.push(sampleNotice);
  } else if (hero && !hero.title && !spec.meta?.title && !hero.image) {
    sampleNotice = '首屏尚未填写产品标题或选择主图，请在「素材与文案」中补充。';
    warnings.push(sampleNotice);
  }

  const riskyWords = rules.riskyAdWords || DEFAULT_RULES.riskyAdWords;
  const foundRisky = riskyWords.filter((w) => w && merged.includes(w));
  if (foundRisky.length > 0) {
    warnings.push(`广告法敏感词提醒（建议核查或替换）：${foundRisky.join('、')}`);
  } else {
    passed.push('电商广告法违禁词预检通过（未命中规则词库）');
  }

  const power = checkPowerRatings(spec, skuDir, rules.checks);
  warnings.push(...power.warnings);
  if (power.count && !power.warnings.length) {
    passed.push(`已检查 ${power.count} 处功率标注，请另行核对原始参数与图片铭牌`);
  }

  const types = new Set((spec.sections || []).map((s) => s.type));
  for (const reqType of composed ? [] : rules.checks?.recommendedSections || []) {
    if (!types.has(reqType)) {
      warnings.push(`建议补充模块 (${reqType})`);
    }
  }

  return { errors, warnings, passed, sampleNotice };
}

export function runFullQa(skuDir, rootDir, rulesFileRel, inputs, workflowId = 'pdp-generator') {
  const specPath = productFile(skuDir, 'spec.yaml');
  if (!fs.existsSync(specPath)) {
    throw new Error(`找不到配置文件: ${specPath}`);
  }
  const spec = specForWorkflow(yaml.load(fs.readFileSync(specPath, 'utf8')), workflowId, skuDir, inputs);
  const rules = loadRulesPack(rootDir, rulesFileRel);
  const assets = runAssetCheck(spec, skuDir, inputs);
  const comp = runComplianceCheck(spec, skuDir, rules, rootDir);
  return {
    spec,
    rules,
    sampleNotice: comp.sampleNotice,
    errors: [...assets.errors, ...comp.errors],
    warnings: [...assets.warnings, ...comp.warnings],
    passed: [...assets.passed, ...comp.passed],
  };
}

export function formatQaMarkdown(skuName, qa, sliceReport = [], meta = {}) {
  const lines = [
    `# ${meta.spec?.ecommerce?.enabled ? '电商组图' : meta.ecommerceOutputs ? '电商详情页' : '详情彩页'}质检报告 — ${skuName}`,
    '',
    `- 生成时间：${new Date().toLocaleString('zh-CN')}`,
  ];
  if (meta.template) lines.push(`- 选用模板：${meta.template.name} (\`${meta.template.id}\`)`);
  if (meta.theme) lines.push(`- 配色主题：\`${meta.theme}\``);
  if (meta.logo) lines.push(`- 公司 Logo：${meta.logo.id} · ${meta.logo.position} · ${meta.logo.size}`);
  if (meta.outDir) lines.push(`- 输出目录：\`${meta.outDir}\``);
  lines.push(`- 阻断错误：${qa.errors.length} 项`, `- 风险提醒：${qa.warnings.length} 项`, '', '## 检查结果');

  if (qa.errors.length > 0) {
    lines.push('### ❌ 必须修复（阻断项）');
    qa.errors.forEach((e) => lines.push(`- ${e}`));
    lines.push('');
  }
  if (qa.warnings.length > 0) {
    lines.push('### ⚠️ 建议优化（提醒项）');
    qa.warnings.forEach((w) => lines.push(`- ${w}`));
    lines.push('');
  }
  lines.push('### ✅ 已通过校验');
  qa.passed.forEach((p) => lines.push(`- ${p}`));

  if (sliceReport.length > 0) {
    lines.push('', '## 导出图片清单');
    lines.push('| 文件名 | 类型 | 物理分辨率 (px) | 文件大小 |');
    lines.push('| :--- | :--- | :--- | :--- |');
    sliceReport.forEach((s) => {
      lines.push(`| ${s.file} | ${s.kind} | ${s.width} × ${s.height} | ${s.sizeKb} KB |`);
    });
  }
  lines.push('');
  return lines.join('\n');
}

function fileSizeKb(filePath) {
  return (fs.statSync(filePath).size / 1024).toFixed(1);
}

function planSafeCuts(secTop, secBottom, maxH, tolerance, blockBreaks, rowBreaks, keepRows = false) {
  const totalH = secBottom - secTop;
  if (totalH <= maxH + tolerance) return [[secTop, secBottom]];

  const ranges = [];
  let cur = secTop;
  const minChunk = 240;

  while (secBottom - cur > maxH + tolerance) {
    const remaining = secBottom - cur;
    const estChunks = Math.ceil(remaining / maxH);
    const idealCut = cur + Math.ceil(remaining / estChunks);
    const maxAllowed = cur + maxH;

    const pickBest = (candidates) => {
      const valid = candidates.filter(
        (y) => y >= cur + minChunk && y <= maxAllowed && secBottom - y >= minChunk
      );
      if (valid.length === 0) return null;
      return valid.reduce((best, y) =>
        Math.abs(y - idealCut) < Math.abs(best - idealCut) ? y : best
      );
    };

    let cutY = pickBest(blockBreaks) ?? pickBest(rowBreaks);
    if (keepRows && !cutY) {
      // If even a single parameter row plus its heading exceeds the target,
      // retain the complete row. A cut through the value loses its meaning.
      const boundaries = rowBreaks.filter(y => y > cur && y < secBottom);
      cutY = boundaries.filter(y => y <= maxAllowed).at(-1) ?? boundaries[0] ?? secBottom;
    }
    cutY ??= idealCut;
    ranges.push([cur, cutY]);
    cur = cutY;
  }
  if (secBottom > cur) ranges.push([cur, secBottom]);
  return ranges;
}

// Both Studio preview and export use these exact template and preset priorities.
export function resolveRenderOptions(rootDir, workflow, spec, options = {}) {
  const presetName = options.preset || (options.template ? '' : workflow.defaultPreset) || '';
  const preset = workflow.presets?.[presetName] || {};
  if (presetName && !Object.hasOwn(workflow.presets || {}, presetName)) {
    throw new Error('当前工作流不支持预设 ' + presetName + '，请检查工作流与平台选择');
  }
  const template = loadWorkflowTemplate(rootDir, workflow.id,
    options.template || preset.template || spec.template || workflow.defaultTemplate);
  if (!template) throw new Error('工作流缺少可用模板');
  const defaults = template.defaults || {};
  const overrideTheme = workflow.id==='ecommerce-detail' && options.template && options.template!==preset.template && defaults.theme;
  const theme = options.theme || overrideTheme || preset.theme || (!options.template && spec.theme) || defaults.theme || 'dark-gold';
  if (!/^[\w-]+$/.test(theme)) throw new Error('主题名无效');
  const readNumber = (key, fallback, min, max) => {
    const value = Number(options[key] ?? preset[key] ?? defaults[key] ?? fallback);
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new Error(key + ' 必须为 ' + min + ' 到 ' + max + ' 之间的整数');
    }
    return value;
  };
  const flyer = workflow.id === 'pdp-generator';
  let format = options.format || preset.format || defaults.format || 'both';
  let flyerOutputs;
  if (flyer && options.flyerOutputs !== undefined) {
    flyerOutputs = normalizeFlyerOutputs(options.flyerOutputs);
    const selected = flyerOutputs.split(',');
    format = selected.includes('png') ? (selected.includes('jpg') ? 'both' : 'png') : 'jpg';
  }
  if (!['both', 'jpg', 'png'].includes(format)) throw new Error('图片格式仅支持 both、jpg 或 png');
  return {
    template, theme, presetName, preset, format,
    ...(workflow.id === 'ecommerce-detail' && { ecommerceOutputs: normalizeEcommerceOutputs(options.ecommerceOutputs) }),
    logo: resolveLogo(rootDir, options),
    imageFit: imageFitSettings(workflow, options.imageFit),
    ...(flyer ? {
      flyerExtras: normalizeFlyerExtras(options.flyerExtras),
      flyerPhotoProcessing: normalizeFlyerPhotoProcessing(options.flyerPhotoProcessing,options.imageFit ?? workflow.productImages?.mode),
      flyerOutputs: flyerOutputs ?? normalizeFlyerOutputs(undefined, format),
    } : {}),
    width: readNumber('width', 750, 320, 4096),
    scale: readNumber('scale', 2, 1, 4),
    quality: readNumber('quality', 92, 1, 100),
    maxSliceHeight: readNumber('maxSliceHeight', 1500, 240, 16000),
  };
}

function ensureOutputDir(state) {
  if (!state.outDir) state.outDir = reserveOutputDir(state.outputRoot, state.relativeOutput);
  return state.outDir;
}

const detailImages = ['jpg', 'png', 'spec', 'slices', 'full'];
const wantsDetailImages = outputs => detailImages.some(item => outputs.has(item));
const wantsImages = outputs => outputs.has('main') || wantsDetailImages(outputs);

function selectOutputs({ workflow, state, options }) {
  const flyer = workflow.id === 'pdp-generator';
  const field = flyer ? 'flyerOutputs' : 'ecommerceOutputs';
  if (!flyer) {
    const requested = new Set(state.ecommerceOutputs.split(','));
    state.ecommerceOutputs = ecommerceOutputsForProduct(state.ecommerceOutputs, state.spec);
    if (wantsImages(requested) && !wantsImages(new Set(state.ecommerceOutputs.split(',')))) {
      const message = '勾选的图片不在当前组图方案范围内，仅导出所选文档。';
      state.outputWarnings.push(message);
      state.qa.warnings.push(message);
      if (!options.quiet) console.log('  ⚠️ ' + message);
    }
  }
  const selected = new Set(state[field].split(','));
  const steps = workflow.steps.filter(step => step.enabled !== false).map(step => step.id);
  const render = steps.indexOf('render-html');
  const images = steps.indexOf('export-images');
  const report = steps.indexOf('write-report');
  // Legacy workflows may turn off individual steps in YAML. An explicit
  // selection must never silently omit a file due to a disabled step.
  if (options[field] === undefined) {
    if (images < 0) [...detailImages, 'main'].forEach(item => selected.delete(item));
    if (render < 0) selected.delete('html');
    if (report < 0) selected.delete('md');
    state[field] = [...selected].join(',');
  }
  const needsImages = wantsImages(selected);
  const needsPage = selected.has('html') || needsImages;
  const qa = Math.max(steps.indexOf('qa-assets'), steps.indexOf('qa-compliance'));
  const invalid = message => {
    if (!flyer) throw invalidEcommerceOutputs('请检查电商 workflow.yaml，' + message);
    throw Object.assign(new Error('请检查彩页 workflow.yaml，' + message), { status: 400, code: 'INVALID_FLYER_OUTPUTS' });
  };
  if (new Set(steps).size !== steps.length) invalid('同一步骤只能启用一次。');
  if (!selected.size) invalid('未启用任何导出步骤。');
  if (needsPage && render <= qa) invalid('请启用 render-html 并排在质检之后。');
  if (needsImages && images <= render) invalid('请启用 export-images 并排在 render-html 之后。');
  if (selected.has('md') && report <= Math.max(qa, needsPage ? render : -1, needsImages ? images : -1)) {
    invalid('请启用 write-report 并排在质检及所选导出步骤之后。');
  }
  return selected;
}

function writeDocument(state, file, kind, body) {
  const output = path.join(ensureOutputDir(state), file);
  fs.writeFileSync(output, body, 'utf8');
  state.documents?.push({ file, kind, sizeKb: fileSizeKb(output) });
  return output;
}

function writeReport(state) {
  ensureOutputDir(state);
  state.reportPath = writeDocument(state, 'qa-report.md', '质检报告',
    formatQaMarkdown(state.skuLabel, state.qa, state.sliceReport, state));
}

export async function prepareContext(ctx) {
  const { rootDir, workflow, options, workbenchConfig } = ctx;

  // Hard rule #1: "未选择路径则不工作" (except read-only qaOnly checks)
  let outputRoot = null;
  if (!options.qaOnly) {
    outputRoot = requireOutputRoot({ rootDir, outRootOverride: options.outRoot });
  }
  if (workflow.id === 'pdp-generator' && workflow.steps?.find(step => step.enabled !== false)?.id !== 'load-spec') {
    throw new Error('请在彩页 workflow.yaml 中启用 load-spec 并排在第一步。');
  }
  if (workflow.id === 'ecommerce-detail' && workflow.steps?.find(step => step.enabled !== false)?.id !== 'load-spec') {
    throw invalidEcommerceOutputs('请在电商 workflow.yaml 中启用 load-spec 并排在第一步。');
  }

  const productsRoot = resolveProductsRoot(rootDir);
  const skuDir = resolveSkuDir({
    skuArg: options.sku,
    dirArg: options.dir,
    rootDir,
    productsRoot,
  });
  const skuLabel = path.basename(skuDir).replace(/[^a-zA-Z0-9._\u4e00-\u9fa5-]+/g, '-') || 'product';

  ctx.state = {
    outputRoot,
    skuDir,
    skuLabel,
    activePack: workbenchConfig.activePack || 'audio-hifi',
    qa: { errors: [], warnings: [], passed: [] },
    sliceReport: [],
    documents: [], outputWarnings: [],
  };
}

async function loadOutputPage(page, htmlPath, html) {
  if (htmlPath) await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' });
  else await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, async img => {
      try {
        await img.decode();
      } catch {
        throw new Error('图片无法解码，请更换素材：' + img.alt);
      }
    }));
    document.querySelectorAll('.shop-card').forEach((el, n) => {
      if (el.matches('.poster-white,.kit-white') && (el.innerText.trim() ||
          el.querySelector('.pdp-logo-row,.shop-background,.poster-art,.vp-environment,.ks-floor') ||
          getComputedStyle(el).backgroundColor!=='rgb(255, 255, 255)' || getComputedStyle(el).backgroundImage!=='none')) {
        throw new Error('第 '+(n+1)+' 张白底图含有额外文字、标志或背景，请检查模板样式。');
      }
      if (el.classList.contains('vp')) {
        const box=el.getBoundingClientRect();
        const rect=node=>node.getBoundingClientRect();
        const fail=message=>{throw new Error((el.classList.contains('vp-main')?'主图':'详情')+(n+1)+' · '+message);};
        const overlap=(a,b)=>a.left<b.right-1 && b.left<a.right-1 && a.top<b.bottom-1 && b.top<a.bottom-1;
        const images=[...el.querySelectorAll('.kit-object')].map(rect);
        if (!images.length || images.some(r=>r.width<2 || r.height<2 || r.top<box.top-1 ||
          r.left<box.left-1 || r.right>box.right+1 || r.bottom>box.bottom+1)) fail('产品超出画面，请减少选图。');
        const blocks=[...el.querySelectorAll('.vp-copy,.vp-data,.vp-flow,.vp-zoom,.pdp-logo-row')];
        for (const [idx,node] of blocks.entries()) {
          const r=rect(node);
          if (node.scrollWidth>node.clientWidth+2 || node.scrollHeight>node.clientHeight+Math.max(2,box.width*.003) ||
              r.bottom>box.bottom+1 || r.top<box.top-1 || images.some(b=>overlap(r,b)) ||
              blocks.slice(idx+1).some(b=>overlap(r,rect(b)))) fail('文字或图像重叠，请精简本屏标题、参数或更换版式。');
        }
      }
      const copy = el.querySelector('.shop-copy');
      const grid = el.querySelector('.shop-grid');
      for (const block of el.querySelectorAll('.kit-heading')) {
        if (block.scrollHeight>block.clientHeight+2 || block.scrollWidth>block.clientWidth+2) {
          throw new Error('第 ' + (n+1) + ' 张套装文字超出可用区域，请精简标题或卖点。');
        }
      }
      const poster = el.querySelector('.poster-copy')?.getBoundingClientRect();
      if (poster) {
        const mark = el.querySelector('.poster-mark')?.getBoundingClientRect();
        const below = el.querySelector('.poster-inset,.poster-options,.poster-focus .poster-subject');
        const limit = below ? below.getBoundingClientRect().top : el.getBoundingClientRect().bottom;
        if (poster.bottom > limit || (mark && mark.bottom>poster.top)) {
          throw new Error('第 ' + (n+1) + ' 张套版文字与画面重叠，请精简标题、正文或卖点。');
        }
      }
      if ((copy && copy.offsetHeight > el.clientHeight) || (grid && grid.clientHeight < el.clientHeight * .15)) {
        throw new Error('第 ' + (n + 1) + ' 张组图文案过长，请缩短标题或副标题。');
      }
    });
  });
}

function marketplaceName(preset) {
  if (preset==='jd-mobile' || preset==='jd-pc-png') return '京东';
  if (preset==='pdd-mobile') return '拼多多';
  return '';
}

// A bare white canvas does not guarantee an original photograph has a white
// background. Check only the outer pixels of the already-decoded local image.
async function checkWhiteSource(page, state) {
  if (!marketplaceName(state.presetName)) return;
  const flagged = await page.locator('.pdp-canvas > .shop-card').evaluateAll(cards=>{
    const surface=document.createElement('canvas');
    surface.width=32;
    surface.height=34;
    const ctx=surface.getContext('2d',{willReadFrequently:true});
    function uncertain(img) {
      try {
        ctx.fillStyle='#fff';
        ctx.fillRect(0,0,32,34);
        // Sample the actual edge strips. Rescaling the whole photograph
        // would pull dark rack panels through a narrow transparent margin.
        const w=img.naturalWidth,h=img.naturalHeight;
        ctx.imageSmoothingEnabled=false;
        ctx.drawImage(img,0,0,w,1,0,0,32,1);
        ctx.drawImage(img,0,h-1,w,1,0,1,32,1);
        ctx.drawImage(img,0,0,1,h,0,2,1,32);
        ctx.drawImage(img,w-1,0,1,h,1,2,1,32);
        const pixels=ctx.getImageData(0,0,32,34).data;
        let tinted=0;
        for (let y=0; y<34; y++) for (let x=0; x<(y<2 ? 32 : 2); x++) {
          const i=(y*32+x)*4;
          if (Math.min(pixels[i],pixels[i+1],pixels[i+2])<238) tinted++;
        }
        return tinted>64;
      } catch { return true; }
    }
    return cards.flatMap((card,i)=>card.matches('.poster-white,.kit-white') &&
      [...card.querySelectorAll('img')].some(uncertain) ? [i+1] : []);
  });
  if (flagged.length) {
    const note='第 '+flagged.join('、')+' 张白底主图的原图边缘可能带有背景，请核对成图，必要时换用白底或透明底原图。';
    state.outputWarnings.push(note);
    state.qa.warnings.push(note);
  }
}

async function exportMainImages(browser, state, html) {
  // A main image size is expressed in physical pixels. Detail-page width,
  // deviceScaleFactor and platform slice limits do not apply to this gallery.
  const { size, main } = state.spec.ecommerce;
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  try {
    await loadOutputPage(page, state.mainHtmlPath, html);
    await checkWhiteSource(page,state);
    // Capture in document coordinates without scrolling. Otherwise Chromium's
    // compositor may include a stale frame at the bottom of later images.
    const boxes = await page.locator('.pdp-canvas > .shop-card').evaluateAll(cards =>
      cards.map(card => {
        const { x, y, width, height } = card.getBoundingClientRect();
        return { x: x + scrollX, y: y + scrollY, width, height };
      }));
    if (boxes.length !== main.length) throw new Error('主图数量与组图方案不符，请核对模板。');
    fs.mkdirSync(path.join(ensureOutputDir(state), 'main'));
    for (const [i, clip] of boxes.entries()) {
      if (clip.width !== size || clip.height !== size) throw new Error('主图不是指定尺寸的正方形，请检查模板样式。');
      for (const ext of state.format === 'both' ? ['jpg', 'png'] : [state.format]) {
        const file = 'main/' + String(i + 1).padStart(2, '0') + '.' + ext;
        const output = path.join(state.outDir, file);
        await page.screenshot({ path: output, clip, fullPage: true,
          ...(ext === 'png' ? { type: 'png' } : { type: 'jpeg', quality: state.quality }) });
        state.sliceReport.push({ file, kind: '轮播主图 (' + ext.toUpperCase() + ')',
          width: size, height: size, sizeKb: fileSizeKb(output) });
      }
    }
  } finally {
    await page.close();
  }
}

async function captureImage(page, state, bounds, name, ext, kind, isSlice = false) {
  const image = await page.screenshot({
    fullPage: true,
    ...(isSlice && { clip: bounds }),
    ...(ext === 'png' ? { type: 'png' } : { type: 'jpeg', quality: state.quality }),
  });
  const folder = isSlice ? 'slices' : 'full';
  const key = isSlice ? 'sliceDir' : 'fullDir';
  if (!state[key]) {
    state[key] = path.join(ensureOutputDir(state), folder);
    fs.mkdirSync(state[key]);
  }
  const file = name + '.' + ext;
  const output = path.join(state[key], file);
  fs.writeFileSync(output, image);
  state.sliceReport.push({
    file: folder + '/' + file, kind,
    width: bounds.width * state.scale,
    height: bounds.height * state.scale,
    sizeKb: fileSizeKb(output),
  });
}

export const STEP_HANDLERS = {
  async 'load-spec'(ctx, step) {
    const { rootDir, workflow, options, state } = ctx;
    const specPath = productFile(state.skuDir, 'spec.yaml');
    if (!fs.existsSync(specPath)) {
      throw new Error(`找不到产品配置文件: ${specPath}`);
    }

    const product = yaml.load(fs.readFileSync(specPath, 'utf8'));
    if (workflow.id === 'ecommerce-detail' && options[listingComposition]) {
      product.ecommerce = options[listingComposition];
    }
    const spec = specForWorkflow(product, workflow.id, state.skuDir);
    if (options[listingComposition] && options[listingScreens]) {
      for (const kind of ['main','detail']) spec.ecommerce[kind].forEach((card,i)=>{
        const screen=options[listingScreens][kind][i];
        card.visual=screen;
        if (screen.layout==='white') card.scene='white';
      });
    }
    const rules = loadRulesPack(rootDir, step.rulesFile);

    const render = resolveRenderOptions(rootDir, workflow, spec, options);
    const { template, theme, width, presetName } = render;
    Object.assign(state, render, { spec, rules, outDir: null });
    const platform = marketplaceName(presetName);
    if (workflow.id==='ecommerce-detail' && spec.ecommerce?.enabled && platform) {
      const {main, size} = spec.ecommerce;
      const advise = message => {
        state.qa.warnings.push(message);
        state.outputWarnings.push(message);
        if (!options.quiet) console.log('  ⚠️ '+message);
      };
      if (main.length && size<800) advise(platform+'主图边长仅 '+size+' px，建议使用至少 800 px 的清晰原图并调大主图尺寸。');
      if (main.length>10 && platform==='拼多多') advise('拼多多轮播图超过 10 张，请在商家后台核对可上传数量并精选主图。');
      if (main.length && !main.some(c=>c.scene==='white' || c.type==='raw')) {
        advise(platform+'轮播未单列白底图，请核对类目要求，按需补充纯白底原图。');
      }
      if (spec.ecommerce.detail.length && width*render.scale<750) advise(platform+'详情图宽度小于 750 px，请检查手机端小字和参数表的清晰度。');
    }
    if (state.outputRoot) {
      ctx.outputs = selectOutputs(ctx);
      const pattern = workflow.output?.subDirPattern || '详情彩页/{sku}/{date}_{template}';
      if (!options.outSubDir) outputParts(pattern);
      state.relativeOutput = options.outSubDir || formatPattern(pattern, {
        workflow: workflow.id, sku: state.skuLabel, date: getTodayString(),
        template: template.id, theme, preset: presetName || 'custom',
      });
      outputParts(state.relativeOutput);
    }

    if (!options.quiet) {
      console.log(`  产品目录: ${state.skuDir}`);
      console.log(`  选用模板: ${template.name} (${template.id}) | 配色主题: ${theme} | 画布宽: ${width}px`);
    }
  },

  async 'qa-assets'(ctx, step) {
    const { state, options } = ctx;
    const res = runAssetCheck(state.spec, state.skuDir);
    state.qa.errors.push(...res.errors);
    state.qa.warnings.push(...res.warnings);
    state.qa.passed.push(...res.passed);

    if (res.errors.length > 0 && step.failOnError !== false && !options.force) {
      if (state.outputRoot && ctx.outputs.has('md')) writeReport(state);
      throw new Error(`素材校验未通过（${res.errors.length} 项错误）：\n  - ${res.errors.join('\n  - ')}`);
    }
  },

  async 'qa-compliance'(ctx, step) {
    const { state, options } = ctx;
    const res = runComplianceCheck(state.spec, state.skuDir, state.rules, ctx.rootDir);
    state.qa.errors.push(...res.errors);
    state.qa.warnings.push(...res.warnings);
    state.qa.passed.push(...res.passed);

    if (res.warnings.length > 0 && !options.quiet) {
      console.log('  ⚠️ 质检提醒：');
      res.warnings.forEach((w) => console.log(`    - ${w}`));
    }

    if (res.warnings.length > 0 && step.failOnWarning === true && !options.force) {
      throw new Error(`合规质检存在警告且已开启 failOnWarning：\n  - ${res.warnings.join('\n  - ')}`);
    }
  },

  async 'render-html'(ctx) {
    const { rootDir, state, options, outputs } = ctx;
    if (options.qaOnly || (!outputs.has('html') && !wantsImages(outputs))) return;

    const plan = state.spec.ecommerce;
    const renderOptions = {
      spec: state.spec,
      skuDir: state.skuDir,
      portable: true,
      rootDir,
      workflowId: ctx.workflow.id,
      templateObj: state.template,
      logo: state.logo,
      imageFit: state.imageFit,
      flyerPhotoProcessing: state.flyerPhotoProcessing,
      flyerPhotoReview: options[flyerPhotoReview],
      flyerExtras: state.flyerExtras,
      themeOverride: state.theme,
      activePack: state.activePack,
      defaultFooter: state.rules?.defaultFooter,
      width: state.width,
    };
    async function renderPage(file, options, label, slot = 'previewHtml') {
      const { html, adjusted, total, repaired } = await renderWorkflowPage(options);
      if (state.flyerPhotoProcessing && state.flyerPhotoProcessing !== 'off') {
        state.qa.passed.push(`彩页智能处理：${total} 张中保真取景 ${adjusted} 张，已审核修复副本 ${repaired} 张。原文件未改动。`);
      } else if (state.imageFit.mode === 'auto') {
        state.qa.passed.push(`${label}产品图智能贴合：${total} 张中调整 ${adjusted} 张，目标占比 ${state.imageFit.targetFill}%，其余完整显示。`);
      }
      if (outputs.has('html')) return writeDocument(state, file, (plan ? label : '') + '离线网页', html);
      // Keep the portable page only until Chromium has loaded it. Image-only
      // exports do not require a temporary HTML file or a delivery directory.
      ctx[slot] = html;
    }
    if (plan && plan.target !== 'detail' && (outputs.has('main') || outputs.has('html'))) {
      state.mainHtmlPath = await renderPage(plan.target === 'both' ? 'main-preview.html' : 'preview.html',
        { ...renderOptions, compositionPreview: 'main', width: plan.size }, '轮播主图 · ', 'mainPreviewHtml');
      if (plan.target === 'main') state.htmlPath = state.mainHtmlPath;
    }
    if (plan?.target !== 'main' && (outputs.has('html') || wantsDetailImages(outputs))) {
      const htmlPath = await renderPage('preview.html', renderOptions, plan ? '详情页 · ' : '');
      if (htmlPath) state.htmlPath = htmlPath;
    }
  },

  async 'export-images'(ctx, step) {
    const { state, options, outputs } = ctx;
    if (options.qaOnly || !wantsImages(outputs)) return;

    const browserPath = requireLocalBrowser();
    const browser = await chromium.launch({
      executablePath: browserPath,
      headless: true,
      args: ['--font-render-hinting=none'],
    });

    const sliverTolerance = Number(step.sliverTolerance ?? 180);

    try {
      if (outputs.has('main')) {
        await exportMainImages(browser, state, ctx.mainPreviewHtml);
        delete ctx.mainPreviewHtml;
      }
      if (!wantsDetailImages(outputs)) return;
      const context = await browser.newContext({
        viewport: { width: state.width, height: 1 },
        deviceScaleFactor: state.scale,
      });
      const page = await context.newPage();

      await loadOutputPage(page, state.htmlPath, ctx.previewHtml);
      delete ctx.previewHtml;

      const fullBounds = await page.evaluate(() => {
        const el = document.querySelector('.pdp-canvas');
        const rect = el.getBoundingClientRect();
        // Chromium rounds fractional CSS heights when capturing the scrollable document.
        return { width: Math.round(rect.width), height: document.documentElement.scrollHeight };
      });

      if (outputs.has('png') || (outputs.has('full') && state.format !== 'jpg')) {
        await captureImage(page, state, fullBounds, state.skuLabel + '-full', 'png', '完整长图 (PNG无损)');
      }
      if (outputs.has('jpg') || (outputs.has('full') && state.format !== 'png')) {
        await captureImage(page, state, fullBounds, state.skuLabel + '-full', 'jpg', '完整长图 (JPG高清)');
      }
      if (!outputs.has('spec') && !outputs.has('slices')) return;

      const flyer = ctx.workflow.id === 'pdp-generator';
      const custom = (flyer ? options.flyerOutputs : options.ecommerceOutputs) !== undefined;
      const sectionMeta = await page.evaluate(custom => {
        const sections = Array.from(document.querySelectorAll('[data-slice]'))
          .filter(el => !custom || (el.offsetWidth && el.offsetHeight));
        return sections.map((el, idx) => {
          const rect = el.getBoundingClientRect();
          const blockBreaks = Array.from(el.querySelectorAll('.spec-group, .card-table-item, .variant-band')).map(
            (child) => {
              const r = child.getBoundingClientRect();
              const mb = parseFloat(getComputedStyle(child).marginBottom) || 0;
              return Math.round(r.bottom + window.scrollY + mb / 2);
            }
          );
          // The side-by-side cover photo can span several feature rows.
          const photoBottom = el.querySelector('.stage-display .hero-stage')?.getBoundingClientRect().bottom || 0;
          const rowBreaks = Array.from(
            el.querySelectorAll('.img-table tbody tr, .spec-table tbody tr, .variant-grid tbody tr, .stage-features > .bento-card')
          ).map(row => row.getBoundingClientRect().bottom)
            .filter(bottom => bottom >= photoBottom)
            .map(bottom => Math.round(bottom + window.scrollY));
          return {
            idx,
            specSheet: el.getAttribute('data-spec-sheet'),
            name: el.getAttribute('data-slice') || `section-${idx + 1}`,
            x: Math.floor(rect.left + window.scrollX),
            y: Math.floor(rect.top + window.scrollY),
            bottom: Math.round(rect.bottom + window.scrollY),
            width: Math.round(rect.width),
            blockBreaks: [...new Set(blockBreaks)].sort((a, b) => a - b),
            rowBreaks: [...new Set(rowBreaks)].sort((a, b) => a - b),
          };
        });
      }, custom);

      const ext = state.format === 'png' ? 'png' : 'jpg';
      const exported = new Set();
      let sliceSeq = 1;
      for (const sec of sectionMeta) {
        // Determine the boundaries from all modules, including unselected
        // ones. Filtering the DOM first would leak adjacent content.
        const isSpec = sec.specSheet !== null;
        const item = isSpec ? 'spec' : 'slices';
        if (!outputs.has(item) || (custom && isSpec && sec.specSheet === 'empty')) continue;
        const safeName = sec.name.replace(/[^a-zA-Z0-9_-]+/g, '-');
        // A parameter image ends at the table module, including its notes
        // but excluding an optional page footer after the last module.
        const nextTop = sectionMeta[sec.idx + 1]?.y ?? fullBounds.height;
        const secBottom = custom && isSpec ? Math.min(sec.bottom, nextTop) : nextTop;
        const effectiveHeight = secBottom - sec.y;
        if (effectiveHeight <= 0) continue;

        const ranges = planSafeCuts(
          sec.y,
          secBottom,
          state.maxSliceHeight,
          sliverTolerance,
          sec.blockBreaks,
          sec.rowBreaks,
          (custom && isSpec) || sec.specSheet === 'variants' || (state.spec.ecommerce?.enabled && sec.name === 'shop-specs')
        );

        for (let c = 0; c < ranges.length; c++) {
          const [yOffset, yEnd] = ranges[c];
          const h = yEnd - yOffset;
          if (h <= 0) continue;

          const prefix = String(sliceSeq).padStart(2, '0');
          const suffix = ranges.length > 1 ? `-p${c + 1}` : '';
          const baseName = `${prefix}_${safeName}${suffix}`;
          const clip = {
            x: Math.max(0, sec.x),
            y: Math.max(0, yOffset),
            width: Math.min(sec.width, fullBounds.width - Math.max(0, sec.x)),
            height: h,
          };

          const kind = flyer ? (isSpec ? '参数小图' : '其他分段图') : (custom && isSpec ? '参数小图' : '电商切片');
          await captureImage(page, state, clip, baseName, ext, kind + ' (' + ext.toUpperCase() + ')', true);
          exported.add(item);
          sliceSeq++;
        }
      }
      if (flyer || custom) {
        const missing = [];
        if (outputs.has('spec') && !exported.has('spec')) missing.push('没有可见的规格参数，未生成参数小图。');
        if (outputs.has('slices') && !exported.has('slices')) missing.push('没有可见的其他模块，未生成其他分段图。');
        if (!state.sliceReport.length && !outputs.has('md') && !outputs.has('html')) {
          if (!flyer) throw invalidEcommerceOutputs(missing.join('') + '请补充内容或调整导出选择。');
          throw Object.assign(new Error(missing.join('') + '请补充内容或调整导出选择。'),
            { status: 400, code: 'INVALID_FLYER_OUTPUTS' });
        }
        state.outputWarnings.push(...missing);
        state.qa.warnings.push(...missing);
        if (!options.quiet) missing.forEach(message => console.log('  ⚠️ ' + message));
      }
    } finally {
      await browser.close();
    }
  },

  async 'write-report'(ctx) {
    const { state, options } = ctx;
    if (options.qaOnly) return;

    if (ctx.outputs.has('md')) writeReport(state);

    if (!options.quiet && state.outDir) {
      console.log(`\n✅ 导出完成！共生成 ${state.sliceReport.length} 张图片`);
      state.sliceReport.forEach((s) =>
        console.log(`  ✔ ${s.file.padEnd(34)} ${s.width}×${s.height}px (${s.sizeKb} KB)`)
      );
      console.log(`\n输出目录: ${state.outDir}`);
      if (state.htmlPath) console.log(`预览页面: ${state.htmlPath}`);
      if (state.reportPath) console.log(`质检报告: ${state.reportPath}`);
    }
  },
};
