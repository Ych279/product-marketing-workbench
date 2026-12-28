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
import { renderWorkflowPage, resolveTableRows } from './renderer.mjs';
import { imageFitSettings } from './image-fit.mjs';
import { normalizeFlyerExtras } from './flyer-extras.mjs';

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

export function runAssetCheck(spec, skuDir, inputs) {
  const errors = [];
  const warnings = [];
  const passed = [];

  if (!Array.isArray(spec?.sections) || !spec.sections.length) {
    return { errors: ['spec.yaml 必须至少有一个有效模块'], warnings, passed };
  }
  const refs = collectImages(spec, skuDir, inputs, errors, warnings);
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
  for (const reqType of rules.checks?.recommendedSections || []) {
    if (!types.has(reqType)) {
      warnings.push(`建议补充模块 (${reqType})`);
    }
  }

  return { errors, warnings, passed, sampleNotice };
}

export function runFullQa(skuDir, rootDir, rulesFileRel, inputs) {
  const specPath = productFile(skuDir, 'spec.yaml');
  if (!fs.existsSync(specPath)) {
    throw new Error(`找不到配置文件: ${specPath}`);
  }
  const spec = yaml.load(fs.readFileSync(specPath, 'utf8'));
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
    `# 详情彩页质检报告 — ${skuName}`,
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

function planSafeCuts(secTop, secBottom, maxH, tolerance, blockBreaks, rowBreaks) {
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

    const cutY = pickBest(blockBreaks) ?? pickBest(rowBreaks) ?? idealCut;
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
  const theme = options.theme || preset.theme || (!options.template && spec.theme) || defaults.theme || 'dark-gold';
  if (!/^[\w-]+$/.test(theme)) throw new Error('主题名无效');
  const readNumber = (key, fallback, min, max) => {
    const value = Number(options[key] ?? preset[key] ?? defaults[key] ?? fallback);
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new Error(key + ' 必须为 ' + min + ' 到 ' + max + ' 之间的整数');
    }
    return value;
  };
  const format = options.format || preset.format || defaults.format || 'both';
  if (!['both', 'jpg', 'png'].includes(format)) throw new Error('图片格式仅支持 both、jpg 或 png');
  return {
    template, theme, presetName, preset, format,
    logo: resolveLogo(rootDir, options),
    imageFit: imageFitSettings(workflow, options.imageFit),
    ...(workflow.id === 'pdp-generator' ? { flyerExtras: normalizeFlyerExtras(options.flyerExtras) } : {}),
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

export async function prepareContext(ctx) {
  const { rootDir, workflow, options, workbenchConfig } = ctx;

  // Hard rule #1: "未选择路径则不工作" (except read-only qaOnly checks)
  let outputRoot = null;
  if (!options.qaOnly) {
    outputRoot = requireOutputRoot({ rootDir, outRootOverride: options.outRoot });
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
  };
}

export const STEP_HANDLERS = {
  async 'load-spec'(ctx, step) {
    const { rootDir, workflow, options, state } = ctx;
    const specPath = productFile(state.skuDir, 'spec.yaml');
    if (!fs.existsSync(specPath)) {
      throw new Error(`找不到产品配置文件: ${specPath}`);
    }

    const spec = yaml.load(fs.readFileSync(specPath, 'utf8'));
    const rules = loadRulesPack(rootDir, step.rulesFile);

    const render = resolveRenderOptions(rootDir, workflow, spec, options);
    const { template, theme, width, presetName } = render;
    Object.assign(state, render, { spec, rules, outDir: null });
    if (state.outputRoot) {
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
      if (state.outputRoot) {
        ensureOutputDir(state);
        fs.writeFileSync(
          path.join(state.outDir, 'qa-report.md'),
          formatQaMarkdown(state.skuLabel, state.qa, [], state),
          'utf8'
        );
      }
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
    const { rootDir, state, options } = ctx;
    if (options.qaOnly) return;

    ensureOutputDir(state);
    const fullDir = path.join(state.outDir, 'full');
    const sliceDir = path.join(state.outDir, 'slices');
    fs.mkdirSync(fullDir, { recursive: true });
    fs.mkdirSync(sliceDir, { recursive: true });

    const { html, adjusted, total } = await renderWorkflowPage({
      spec: state.spec,
      skuDir: state.skuDir,
      outDir: state.outDir,
      rootDir,
      workflowId: ctx.workflow.id,
      templateObj: state.template,
      logo: state.logo,
      imageFit: state.imageFit,
      flyerExtras: state.flyerExtras,
      themeOverride: state.theme,
      activePack: state.activePack,
      defaultFooter: state.rules?.defaultFooter,
      width: state.width,
    });

    if (state.imageFit.mode === 'auto') {
      state.qa.passed.push(`产品图智能贴合：${total} 张中调整 ${adjusted} 张，目标占比 ${state.imageFit.targetFill}%，其余完整显示。`);
    }
    const htmlPath = path.join(state.outDir, 'preview.html');
    fs.writeFileSync(htmlPath, html, 'utf8');
    state.htmlPath = htmlPath;
    state.fullDir = fullDir;
    state.sliceDir = sliceDir;
  },

  async 'export-images'(ctx, step) {
    const { state, options } = ctx;
    if (options.qaOnly) return;

    const browserPath = requireLocalBrowser();
    const browser = await chromium.launch({
      executablePath: browserPath,
      headless: true,
      args: ['--font-render-hinting=none'],
    });

    const sliverTolerance = Number(step.sliverTolerance ?? 180);

    try {
      const context = await browser.newContext({
        viewport: { width: state.width, height: 1 },
        deviceScaleFactor: state.scale,
      });
      const page = await context.newPage();

      await page.goto(pathToFileURL(state.htmlPath).href, { waitUntil: 'networkidle' });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(Array.from(document.images, async (img) => {
          try {
            await img.decode();
          } catch {
            throw new Error('图片无法解码，请更换素材：' + img.alt);
          }
        }));
      });

      const fullBounds = await page.evaluate(() => {
        const el = document.querySelector('.pdp-canvas');
        const rect = el.getBoundingClientRect();
        // Chromium rounds fractional CSS heights when capturing the scrollable document.
        return { width: Math.round(rect.width), height: document.documentElement.scrollHeight };
      });

      if (state.format === 'png' || state.format === 'both') {
        const fullPng = path.join(state.fullDir, `${state.skuLabel}-full.png`);
        await page.screenshot({ path: fullPng, fullPage: true, type: 'png' });
        state.sliceReport.push({
          file: `full/${state.skuLabel}-full.png`,
          kind: '完整长图 (PNG无损)',
          width: fullBounds.width * state.scale,
          height: fullBounds.height * state.scale,
          sizeKb: fileSizeKb(fullPng),
        });
      }
      if (state.format === 'jpg' || state.format === 'both') {
        const fullJpg = path.join(state.fullDir, `${state.skuLabel}-full.jpg`);
        await page.screenshot({ path: fullJpg, fullPage: true, type: 'jpeg', quality: state.quality });
        state.sliceReport.push({
          file: `full/${state.skuLabel}-full.jpg`,
          kind: '完整长图 (JPG高清)',
          width: fullBounds.width * state.scale,
          height: fullBounds.height * state.scale,
          sizeKb: fileSizeKb(fullJpg),
        });
      }

      const sectionMeta = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('[data-slice]')).map((el, idx) => {
          const rect = el.getBoundingClientRect();
          const blockBreaks = Array.from(el.querySelectorAll('.spec-group, .card-table-item')).map(
            (child) => {
              const r = child.getBoundingClientRect();
              const mb = parseFloat(getComputedStyle(child).marginBottom) || 0;
              return Math.round(r.bottom + window.scrollY + mb / 2);
            }
          );
          // The side-by-side cover photo can span several feature rows.
          const photoBottom = el.querySelector('.stage-display .hero-stage')?.getBoundingClientRect().bottom || 0;
          const rowBreaks = Array.from(
            el.querySelectorAll('.img-table tbody tr, .spec-table tbody tr, .stage-features > .bento-card')
          ).map(row => row.getBoundingClientRect().bottom)
            .filter(bottom => bottom >= photoBottom)
            .map(bottom => Math.round(bottom + window.scrollY));
          return {
            idx,
            name: el.getAttribute('data-slice') || `section-${idx + 1}`,
            x: Math.floor(rect.left + window.scrollX),
            y: Math.floor(rect.top + window.scrollY),
            width: Math.round(rect.width),
            blockBreaks: [...new Set(blockBreaks)].sort((a, b) => a - b),
            rowBreaks: [...new Set(rowBreaks)].sort((a, b) => a - b),
          };
        });
      });

      let sliceSeq = 1;
      for (const sec of sectionMeta) {
        const safeName = sec.name.replace(/[^a-zA-Z0-9_-]+/g, '-');
        // Use the next section's start as the shared boundary, including the footer in the final slice.
        const secBottom = sectionMeta[sec.idx + 1]?.y ?? fullBounds.height;
        const effectiveHeight = secBottom - sec.y;
        if (effectiveHeight <= 0) continue;

        const ranges = planSafeCuts(
          sec.y,
          secBottom,
          state.maxSliceHeight,
          sliverTolerance,
          sec.blockBreaks,
          sec.rowBreaks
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

          if (state.format === 'jpg' || state.format === 'both') {
            const outJpg = path.join(state.sliceDir, `${baseName}.jpg`);
            await page.screenshot({
              path: outJpg,
              clip,
              fullPage: true,
              type: 'jpeg',
              quality: state.quality,
            });
            state.sliceReport.push({
              file: `slices/${baseName}.jpg`,
              kind: '电商切片 (JPG)',
              width: clip.width * state.scale,
              height: clip.height * state.scale,
              sizeKb: fileSizeKb(outJpg),
            });
          }
          if (state.format === 'png') {
            const outPng = path.join(state.sliceDir, `${baseName}.png`);
            await page.screenshot({ path: outPng, clip, fullPage: true, type: 'png' });
            state.sliceReport.push({
              file: `slices/${baseName}.png`,
              kind: '电商切片 (PNG)',
              width: clip.width * state.scale,
              height: clip.height * state.scale,
              sizeKb: fileSizeKb(outPng),
            });
          }
          sliceSeq++;
        }
      }
    } finally {
      await browser.close();
    }
  },

  async 'write-report'(ctx) {
    const { state, options } = ctx;
    if (options.qaOnly) return;

    const reportPath = path.join(ensureOutputDir(state), 'qa-report.md');
    fs.writeFileSync(
      reportPath,
      formatQaMarkdown(state.skuLabel, state.qa, state.sliceReport, state),
      'utf8'
    );
    state.reportPath = reportPath;

    if (!options.quiet) {
      console.log(`\n✅ 导出完成！共生成 ${state.sliceReport.length} 张图片：`);
      state.sliceReport.forEach((s) =>
        console.log(`  ✔ ${s.file.padEnd(34)} ${s.width}×${s.height}px (${s.sizeKb} KB)`)
      );
      console.log(`\n输出目录: ${state.outDir}`);
      console.log(`预览页面: ${state.htmlPath}`);
      console.log(`质检报告: ${state.reportPath}\n`);
    }
  },
};
