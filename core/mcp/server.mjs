import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import * as yaml from 'js-yaml';
import { productFile } from '../../workflows/pdp-generator/paths.mjs';
import { execFileSync } from 'node:child_process';
import {
  configuredOutputRoot,
  loadWorkbenchConfig,
  outputId,
  requireOutputRoot,
  resolveProductsRoot,
  saveWorkbenchConfig,
} from '../config.mjs';
import { findLocalBrowser } from '../browser.mjs';
import { desktopChildRoot } from '../desktop-workspace.mjs';
import {
  listWorkflows,
  listWorkflowTemplates,
  loadWorkflowDefinition,
} from '../registry.mjs';
import { runWorkflow } from '../runner.mjs';
import { exportHistory, renderDelivery } from '../studio/history.mjs';
import { listLogos } from '../brand-logos.mjs';
import { tableTool, tableTools } from '../../workflows/product-table/steps.mjs';
import { runFullQa, formatQaMarkdown, resolveRenderOptions } from '../../workflows/pdp-generator/steps.mjs';
import { normalizeFlyerOutputs } from '../../workflows/pdp-generator/flyer-outputs.mjs';
import { compositionCounts } from '../../workflows/ecommerce-detail/composition.mjs';
import { createDesigner, designTools, designInstructions } from './design.mjs';
import { createFlyerPhotos, flyerPhotoTools, flyerReviewFields, flyerPhotoInstructions } from './flyer-photos.mjs';
import { sharedBrief } from '../ecommerce-brief.mjs';
import { createListingTools, listingTools } from './listing.mjs';

// Only a launch with no arguments gets the legacy, unrestricted tool set.
const argv = process.argv.slice(2);
if (argv.length && (argv.length !== 2 || argv[0] !== '--scope' || !['design', 'flyer', 'ecommerce'].includes(argv[1]))) {
  process.stderr.write('用法：server.mjs [--scope design|flyer|ecommerce]\n');
  process.exit(2);
}
const scope = argv[1];
const canFlyer = scope !== 'ecommerce';
const canShop = scope !== 'flyer';
const renderTools = {
  ...(canFlyer && { 'pdp-generator': 'workbench_run_pdp' }),
  ...(canShop && { 'ecommerce-detail': 'workbench_run_ecommerce' }),
};
const workflowIds = Object.keys(renderTools);
const defaultWorkflow = workflowIds[0];
const qaHint = scope === 'design' ? '两项质检独立判断，详情彩页看顶层 ok，电商详情页看 ecommerce.ok。' : '';

const appRoot = path.resolve(import.meta.dirname, '..', '..');
const rootDir = desktopChildRoot(appRoot);
// Also anchor legacy relative product references to the selected workspace.
process.chdir(rootDir);

const exportInstructions = '用户要求交付成品时，先查 workbench_status。读取模板或质检不会生成文件。' +
  (scope ? '此连接仅用于出图。' :
    '用户要京东或拼多多上架草稿时，已建档产品用 workbench_inspect_listing 和 workbench_prepare_listing，交由用户确认发布。视觉策划传 visual:true，按授权用 sceneBudget；有 taskId 时只传 taskId 与 outputId。按返回的场景任务生成空背景，禁止外发产品原件。') +
  (canShop ? designInstructions +
    '电商按 ecommerceOutputs 交付勾选文件。已保存组图方案时另核对质检中的 ecommerce 字段，只输出方案允许的内容。仅文档时无需图片。多表套装请用保存回执中的新 sku。' : '') +
  (canFlyer ? flyerPhotoInstructions +
    '详情彩页按工作台 flyerExtras 选择显示适用场景、表底附注和页脚声明，默认全部隐藏。只用已有资料，不把隐藏内容移到卖点或图片，保留真实技术参数及其测量条件。' +
    '彩页按 flyerOutputs 交付所选文件，HTML 已内嵌图片。不要另存网页、报告、参数小图或其他未选文件。' : '') +
  '质检和出图只传一种产品来源，使用 availableSkus 中的目录名 sku 或用户授权的产品目录绝对路径 dir。' +
  '查看 renderSelections 和 outputRoot。workbench_qa_check 仅传该来源。' + qaHint + '质检通过后，' +
  [canFlyer && '详情彩页调用 workbench_run_pdp', canShop && '电商详情页调用 workbench_run_ecommerce'].filter(Boolean).join('，') + '。' +
  '出图只需同一产品来源，工作台自动读取当前工作流的模板、Logo 和导出参数。不要自行指定版式或把查询结果整包传入。仅在用户明确指定时覆盖相应参数。' +
  '请沿用已核对的 outputId。目录不匹配或选择失效时停下说明。' +
  '成品由工作台写入用户选定的默认输出目录。不要改写默认目录、在 AI 工作区自行渲染或用产品资料目录代替输出目录。' +
  '没有默认目录请提示用户在工作台选择。交付须核对 exportStatus 为 exported、outDir 和非空 exportedFiles，报告实际路径。仅选网页或报告时 exportedImages 为空。';

function readOnlyTarget(workflowId, config = loadWorkbenchConfig(rootDir).config) {
  const outputRoot = configuredOutputRoot(rootDir, config);
  // Scoped clients already receive the detailed design rules at initialize.
  const nextStep = scope
    ? '核对选择和 outputId。workbench_qa_check 只传 sku 或授权目录 dir。对应质检通过后按同一来源及 outputId 调用 ' +
      (workflowId ? renderTools[workflowId] : Object.values(renderTools).join(' 或 ')) + '，核对 exportedFiles。'
    : exportInstructions;
  return {
    outputRoot: outputRoot || null,
    outputId: outputId(rootDir, outputRoot) || null,
    exportStatus: 'read_only',
    ...(workflowId ? { runTool: renderTools[workflowId] } : { runTools: renderTools }),
    nextStep: qaHint + (outputRoot ? nextStep : '尚未选择输出目录。请用户在工作台顶部选择默认输出目录，再调用出图工具。禁止自行指定 AI 工作区。'),
  };
}

// The MCP caller owns its working directory, not the user's delivery location.
// Legacy outRoot is an assertion only. CLI --out-root stays a separate override.
function renderTarget(args) {
  let outputRoot;
  try {
    outputRoot = requireOutputRoot({ rootDir });
  } catch (error) {
    if (error.code === 'OUTPUT_PATH_REQUIRED') {
      error.message = '请先在工作台顶部选择默认输出目录。临时目录仅用于当前页面，MCP 不会回退到 AI 工作区。';
    }
    throw error;
  }
  if ((args.outputId !== undefined && args.outputId !== outputId(rootDir, outputRoot)) ||
      (args.outRoot !== undefined && (typeof args.outRoot !== 'string' || !path.isAbsolute(args.outRoot) ||
        path.relative(outputRoot, args.outRoot) !== ''))) {
    throw Object.assign(new Error('工作空间或输出目录不匹配，未生成图片。请重新核对 workbench_status 和用户指定的工作台，不要改写默认目录。'),
      { code: 'OUTPUT_TARGET_MISMATCH' });
  }
  return outputRoot;
}

// Read on each call, including calls made by a long-running stdio client.
// Pass only supported fields to the runner. A changed layout starts with its
// own export settings, while the company mark and photo sizing still apply.
function renderSelection(workflowId, config, args = {}) {
  const synced = config.mcpDesigns?.[workflowId];
  const saved = synced ?? config.renderDefaults?.[workflowId];
  const source = synced != null ? 'mcp' : saved != null ? 'studio' : 'workflow';
  const changed = (args.template && args.template !== saved?.template) ||
    (args.preset && args.preset !== saved?.preset);
  const layout = changed ? undefined : saved;
  const options = {
    template: args.template ?? layout?.template,
    preset: args.preset ?? layout?.preset,
    theme: args.theme ?? layout?.options?.theme,
    width: args.width ?? layout?.options?.width,
    format: args.format ?? layout?.options?.format,
    maxSliceHeight: args.maxSliceHeight ?? layout?.options?.maxSliceHeight,
    ...(workflowId === 'ecommerce-detail' && {
      ecommerceOutputs: args.ecommerceOutputs === undefined ? saved?.ecommerceOutputs : args.ecommerceOutputs,
    }),
    logo: args.logo ?? saved?.logo,
    logoPosition: args.logoPosition ?? saved?.logoPosition,
    logoSize: args.logoSize ?? saved?.logoSize,
    imageFit: args.imageFit ?? saved?.imageFit,
    ...(workflowId === 'pdp-generator' ? {
      flyerExtras: args.flyerExtras === undefined ? saved?.flyerExtras : args.flyerExtras,
      flyerPhotoProcessing: saved?.flyerPhotoProcessing,
      flyerOutputs: args.flyerOutputs === undefined ? saved?.flyerOutputs : args.flyerOutputs,
    } : {}),
  };
  try {
    const workflow = loadWorkflowDefinition(rootDir, workflowId);
    if (!workflow.enabled || workflow.status !== 'active') throw new Error();
    if (synced != null && !changed && !options.template) throw new Error();
    // Older clients only know format. They can change a selected long image's
    // format without adding a long image to a document-only delivery.
    if (options.flyerOutputs !== undefined && args.flyerOutputs === undefined && args.format !== undefined) {
      if (!['jpg', 'png', 'both'].includes(args.format)) throw new Error('图片格式无效。');
      const files = normalizeFlyerOutputs(options.flyerOutputs).split(',');
      const other = files.filter(key => key !== 'jpg' && key !== 'png');
      if (other.length !== files.length) {
        const formats = args.format === 'both' ? ['jpg', 'png'] : [args.format];
        options.flyerOutputs = [...formats, ...other].join(',');
      }
    }
    // Validate with the production resolver. Never send its template paths,
    // embedded PNG, or arbitrary fields from workbench.config.json over MCP.
    const render = resolveRenderOptions(rootDir, workflow, {}, options);
    const selection = {
      source, available: true, template: render.template.id, templateName: render.template.name,
      preset: render.presetName, theme: render.theme, width: render.width, format: render.format,
      maxSliceHeight: render.maxSliceHeight, imageFit: render.imageFit.mode,
      ...(workflowId === 'ecommerce-detail' && { ecommerceOutputs: render.ecommerceOutputs }),
      ...(workflowId === 'pdp-generator' ? { flyerExtras: render.flyerExtras, flyerOutputs: render.flyerOutputs } : {}),
      ...(workflowId === 'pdp-generator' && { flyerPhotoProcessing: render.flyerPhotoProcessing }),
      logo: render.logo?.id || '', logoPosition: render.logo?.position || 'left', logoSize: render.logo?.size || 'medium',
      ...(source === 'workflow' ? { note: '尚未保存版式。这里显示工作流默认值，实际出图也会按工作流规则读取产品设置。' } : {}),
    };
    return { selection, options };
  } catch {
    return { selection: { source, available: false, error: '请核对工作流是否启用、模板和公司 Logo 是否可用，以及版式和导出参数是否有效。' } };
  }
}

// Resolve once against the same products root advertised by workbench_status.
// The CLI's cwd lookup and implicit demo fallback do not apply to MCP calls.
function productDirectory({ sku, dir }, {allowRaw=false}={}) {
  const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
  if ((sku != null && typeof sku !== 'string') || (dir != null && typeof dir !== 'string')) {
    fail('PRODUCT_SOURCE_INVALID', 'sku 或 dir 必须是字符串。');
  }
  sku = sku?.trim();
  dir = dir?.trim();
  if (!sku && !dir) {
    fail('PRODUCT_SOURCE_REQUIRED', '请指定产品来源，传入 workbench_status 的 availableSkus 中的目录名 sku，或用户授权的产品目录绝对路径 dir。不会自动使用示例。');
  }
  if (sku && dir) {
    fail('PRODUCT_SOURCE_CONFLICT', '每款只能指定一个产品来源，请在 sku 和 dir 中保留一项。');
  }
  if (sku && (sku === '.' || sku === '..' || /[\\/:\0]/.test(sku))) {
    fail('PRODUCT_SOURCE_INVALID', 'sku 只能填写产品目录名。外部产品请改用 dir 传入绝对路径。');
  }
  if (dir && (dir.includes('\0') || !path.isAbsolute(dir) || (process.platform === 'win32' && path.parse(dir).root.length < 2))) {
    fail('PRODUCT_SOURCE_INVALID', 'dir 必须是用户授权的产品目录绝对路径，不能使用相对路径。');
  }
  const folder = sku ? path.join(resolveProductsRoot(rootDir), sku) : path.resolve(dir);
  if (allowRaw && dir) return folder;
  if (!fs.statSync(path.join(folder, 'spec.yaml'), { throwIfNoEntry: false })?.isFile()) {
    fail('PRODUCT_SOURCE_INVALID', '产品目录中未找到 spec.yaml。请核对 workbench_status 的 availableSkus 或指定含 spec.yaml 的产品目录 dir。');
  }
  return folder;
}

function checkedFiles(state, documents) {
  if (!state.outDir || (!state.sliceReport.length && !documents.length)) {
    throw Object.assign(new Error('工作流未导出文件，请检查导出内容及对应步骤是否启用。'), { code: 'NO_EXPORTED_IMAGES' });
  }
  const root = fs.realpathSync(state.outputRoot);
  const inside = (parent, child) => {
    const rel = path.relative(parent, child);
    return rel && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
  };
  const folder = fs.realpathSync(state.outDir);
  if (!inside(root, folder)) throw new Error('成品目录超出工作台所选目录，请核对实际输出位置。');
  const check = item => {
    const target = path.join(folder, item.file);
    const file = fs.realpathSync(target);
    const stat = fs.lstatSync(target);
    if (!inside(folder, file) || !stat.isFile() || !stat.size || stat.nlink !== 1) throw new Error('无法核实成品，请检查导出目录。');
    return { ...item, path: file };
  };
  return { exportedImages: state.sliceReport.map(check), exportedDocuments: documents.map(check) };
}

const productFields = {
  sku: { type: 'string', description: '与 dir 二选一。填写 workbench_status 返回的 availableSkus 中的产品目录名。' },
  dir: { type: 'string', description: '与 sku 二选一。填写用户授权的外部产品目录绝对路径，目录内须有 spec.yaml。' },
};
const designFields = {
  outputId: { type: 'string', description: '可用 workbench_status 的 outputId 核对工作空间和默认目录。如用户指令中提供，须原样传入。' },
  outRoot: { type: 'string', description: '通常省略。仅兼容核对已保存的绝对目录，不能用来改写导出位置。' },
  maxSliceHeight: { type: 'integer', minimum: 240, maximum: 16000, description: '目标分段高度（逻辑像素）。' },
  logo: { type: 'string', description: '省略时沿用工作台选择。仅当用户要求更换或不使用 Logo 时，传入指定编号或空字符串。' },
  logoPosition: { type: 'string', enum: ['left', 'center', 'right'] },
  logoSize: { type: 'string', enum: ['small', 'medium', 'large'] },
  imageFit: { type: 'string', enum: ['auto', 'contain', 'template'], description: '智能贴合、完整原图或沿用模板。' },
};
const TOOLS = [
  ...tableTools,
  ...listingTools,
  ...designTools,
  ...flyerPhotoTools,
  {
    name: 'workbench_status',
    description: '出图前查询工作台默认输出路径、可用型号、' + (canShop ? '套装常用要求 ecommerceBrief 及' : '') +
      '当前选择 renderSelections。优先用外部 AI 模式同步的设置，其次用本机已保存的默认设置，最后按工作流规则。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'workbench_list_templates',
    description:
      '只读查询当前模板、Logo 编号和导出设置 selection，以及可选模板、平台预设和默认目录。交付图片需调用 runTool。',
    inputSchema: {
      type: 'object',
      properties: {
        workflowId: {
          type: 'string',
          enum: workflowIds,
          description: '工作流 ID，默认 ' + defaultWorkflow,
        },
        ...(canShop && { productMode:{type:'string',enum:['single','series','kit'],description:'电商模板可按单品、同系列、多产品搭配筛选。'} }),
        includeLogos: { type: 'boolean', description: '用户需要选择公司 Logo 时才开启，仅列出本机编号和名称。' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'workbench_set_output_root',
    description:
      '将用户明确指定的输出根目录保存到本机 workbench.config.json（不会上传 GitHub）。请务必在用户明确给出目标目录后再调用。',
    inputSchema: {
      type: 'object',
      properties: {
        outputRoot: {
          type: 'string',
          description: '绝对目录路径，例如 D:\\产品营销交付；传空字符串表示清空。',
        },
      },
      required: ['outputRoot'],
      additionalProperties: false,
    },
  },
  {
    name: 'workbench_new_sku',
    description:
      '创建或初始化一个新产品型号目录（生成标准 spec.yaml 和示例 CSV 表格，不覆盖已有图片或配置）。',
    inputSchema: {
      type: 'object',
      properties: {
        sku: { type: 'string', description: '新型号目录名（与 dir 二选一），例如 AMP-K200' },
        dir: { type: 'string', description: '外部产品目录绝对路径（与 sku 二选一）' },
        template: {
          type: 'string',
          description: '初始彩页模板 ID，例如 hifi-flagship / catalog-clean / compact-cards / retro-acoustic / stage-teal',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'workbench_qa_check',
    description:
      '对指定产品目录执行素材完整性、表格对应产品图关联、广告法违禁词及音响功率/阻抗口径体检（只读操作，无需输出路径）。',
    inputSchema: {
      type: 'object',
      properties: productFields,
      additionalProperties: false,
    },
  },
  {
    name: 'workbench_run_pdp',
    description:
      '指定 sku 或 dir。沿用工作台彩页模板、Logo 和导出内容。启用 AI 处理时先调用 workbench_inspect_flyer_photos，按本次授权核对后追加 sourceId、photoReviews 及适用的 repairId。返回 outDir 和 exportedFiles。',
    inputSchema: {
      type: 'object',
      properties: {
        ...productFields,
        template: { type: 'string', description: '彩页模板 ID（hifi-flagship / catalog-clean / compact-cards / retro-acoustic / stage-teal）' },
        ...flyerReviewFields,
        ...designFields,
        flyerOutputs: {
          type: 'string', minLength: 2, maxLength: 64,
          description: '默认省略，自动读取工作台勾选。仅按用户要求传一种或用英文逗号组合 jpg、png（长图）、html（离线网页）、md（质检报告）、spec（参数小图）、slices（其他分段图）。',
        },
        flyerExtras: {
          type: 'string', enum: ['none', 'usage', 'notes', 'footer', 'usage,notes', 'usage,footer', 'notes,footer', 'usage,notes,footer'],
          description: '省略时沿用工作台设置。仅按用户要求覆盖。usage 适用场景，notes 表底附注，footer 页脚声明，none 全部隐藏。',
        },
        theme: { type: 'string', enum: ['dark-gold', 'studio-silver', 'warm-tube'], description: '可选覆盖配色主题' },
        width: { type: 'number', description: '画布逻辑宽度，如 750 或 990' },
        format: { type: 'string', enum: ['both', 'jpg', 'png'], description: '兼容旧客户端。仅修改已选长图的格式，指定 flyerOutputs 时以其为准。' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'workbench_run_ecommerce',
    description:
      '只需指定 sku 或 dir。沿用工作台电商模板、平台、Logo 和导出内容，在商品方案范围内交付。仅按用户要求覆盖。返回 outDir 和 exportedFiles 中的实际路径，仅选文档时允许没有图片。',
    inputSchema: {
      type: 'object',
      properties: {
        ...productFields,
        preset: {
          type: 'string',
          description: '电商平台预设（taobao-mobile / douyin-fast / jd-mobile / jd-pc-png / pdd-mobile）',
        },
        template: {
          type: 'string',
          description: '优先沿用已同步的电商模板。需换版时通过 workbench_list_templates 按 productMode 查模板 ID，套装可选 ecom-kit-studio、ecom-kit-light、ecom-kit-focus。',
        },
        ...designFields,
        theme: { type: 'string', enum: ['dark-gold', 'studio-silver', 'warm-tube'], description: '可选覆盖配色主题' },
        width: { type: 'number', description: '画布逻辑宽度，如 750 或 990' },
        format: { type: 'string', enum: ['both', 'jpg', 'png'], description: '导出图片格式' },
        ecommerceOutputs: { type: 'string', description: '默认沿用电商导出内容。英文逗号组合 main 轮播主图、full 详情长图、slices 非参数切片、spec 参数小图、html 离线网页、md 质检报告。未启用主图时不会生成主图。' },
      },
      additionalProperties: false,
    },
  },
];

// Use the same allowlist for discovery and dispatch, including direct calls
// made by clients that cached a different connection's tools/list result.
const scopeNames = new Set([
  'workbench_status', 'workbench_list_templates', 'workbench_qa_check', ...Object.values(renderTools),
  ...(canFlyer ? flyerPhotoTools.map(tool => tool.name) : []),
  ...(canShop ? designTools.map(tool => tool.name) : []),
]);
const availableTools = TOOLS.filter(tool => !scope || scopeNames.has(tool.name));
function denyScope() {
  throw Object.assign(new Error('此出图连接不支持该工具、工作流或参数，请核对 tools/list。'), { code: 'MCP_SCOPE_DENIED' });
}

function listAvailableSkus() {
  const prodRoot = resolveProductsRoot(rootDir);
  if (!fs.existsSync(prodRoot)) return [];
  return fs
    .readdirSync(prodRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(prodRoot, d.name, 'spec.yaml')))
    .map((d) => d.name);
}

const design = canShop && createDesigner({
  rootDir, productDirectory, renderTarget,
  readTarget() {
    const {config}=loadWorkbenchConfig(rootDir);
    const id='ecommerce-detail';
    const {outputId,exportStatus}=readOnlyTarget(id,config);
    return {outputId,exportStatus,selection:renderSelection(id,config).selection,...sharedBrief(config)};
  },
});

const listing = !scope && createListingTools(rootDir);
const flyerPhotos = canFlyer && createFlyerPhotos({
  rootDir, productDirectory, renderTarget,
  readTarget() {
    const {config}=loadWorkbenchConfig(rootDir);
    const id='pdp-generator';
    return {outputId:readOnlyTarget(id,config).outputId,selection:renderSelection(id,config).selection};
  },
});
async function handleToolCall(name, args = {}) {
  if (scope) {
    const tool = availableTools.find(t => t.name === name);
    if (!tool || typeof args !== 'object' || Array.isArray(args) ||
        Object.keys(args).some(key => !Object.hasOwn(tool.inputSchema.properties, key))) denyScope();
  }
  if (flyerPhotoTools.some(t=>t.name===name)) return flyerPhotos.call(name,args);
  if (listingTools.some(t=>t.name===name)) return listing(name,args);
  if (designTools.some(t=>t.name===name)) return design(name,args);
  if (tableTools.some(t => t.name === name)) return tableTool(rootDir, name, args);
  switch (name) {
    case 'workbench_status': {
      const { config, configPath } = loadWorkbenchConfig(rootDir);
      const definitions = scope ? workflowIds.map(id => loadWorkflowDefinition(rootDir, id)) : listWorkflows(rootDir);
      const workflows = definitions.map((w) => ({
        id: w.id,
        name: w.name,
        status: w.status,
        configFile: path.relative(rootDir, w.configFile),
      }));
      return {
        rootDir,
        ...(scope ? { scope } : { configPath, kbDir: config.paths?.kbDir || null, browserPath: findLocalBrowser() }),
        ...readOnlyTarget(undefined, config),
        renderSelections: Object.fromEntries(workflowIds.map(id => [id, renderSelection(id, config).selection])),
        productsRoot: resolveProductsRoot(rootDir),
        availableSkus: listAvailableSkus(),
        ...(canShop && { ecommerceDesignTools: designTools.map(t=>t.name), ...sharedBrief(config) }),
        ...(canFlyer && { flyerPhotoTools: flyerPhotoTools.map(t=>t.name) }),
        workflows,
      };
    }

    case 'workbench_list_templates': {
      if (scope && args.workflowId !== undefined && !workflowIds.includes(args.workflowId)) denyScope();
      const wfId = args.workflowId || (canShop && args.productMode ? 'ecommerce-detail' : defaultWorkflow);
      if (args.productMode !== undefined && (wfId!=='ecommerce-detail' || !['single','series','kit'].includes(args.productMode))) {
        throw new Error('仅电商工作流支持按 single、series 或 kit 查询模板。');
      }
      if (!Object.hasOwn(renderTools, wfId)) throw new Error('请选择详情彩页或电商详情页工作流。');
      const { config } = loadWorkbenchConfig(rootDir);
      const wf = loadWorkflowDefinition(rootDir, wfId);
      const templates = listWorkflowTemplates(rootDir, wfId).map((t) => ({
        ...(wfId==='ecommerce-detail' && {productModes: t.layout.startsWith('kit-') ? ['kit'] : ['single','series']}),
        id: t.id,
        name: t.name,
        isDefault: t.isDefault,
        tagline: t.tagline,
        defaults: t.defaults,
      })).filter(t=>!args.productMode || t.productModes.includes(args.productMode));
      return {
        workflowId: wfId,
        ...readOnlyTarget(wfId, config),
        selection: renderSelection(wfId, config).selection,
        ...(wfId==='ecommerce-detail' ? sharedBrief(config) : {}),
        workflowName: wf.name,
        defaultTemplate: wf.defaultTemplate,
        presets: wf.presets || {},
        templates,
        ...(args.includeLogos === true ? { logos: listLogos(rootDir) } : {}),
      };
    }

    case 'workbench_set_output_root': {
      if (typeof args.outputRoot !== 'string') throw new Error('请提供用户明确指定的绝对目录，不能省略 outputRoot。');
      const raw = args.outputRoot.trim();
      if (args.outputRoot !== '' && !path.isAbsolute(raw)) throw new Error('需要用户明确指定的绝对目录，不能使用相对路径或空白。');
      const resolved = raw ? path.resolve(raw) : '';
      const saved = saveWorkbenchConfig(rootDir, { paths: { outputRoot: resolved } });
      return {
        ok: true,
        outputRoot: saved.config.paths.outputRoot || null,
        configPath: saved.configPath,
      };
    }

    case 'workbench_new_sku': {
      const cliArgs = [path.join(appRoot, 'scripts', 'new-sku.mjs')];
      if (args.template) cliArgs.push('--template', String(args.template));
      if (args.dir) cliArgs.push('--dir', String(args.dir));
      else if (args.sku) cliArgs.push(String(args.sku));
      else throw new Error('请提供 sku（型号名）或 dir（外部目录路径）');

      const out = execFileSync(process.execPath, cliArgs, { cwd: rootDir, encoding: 'utf8' });
      return { ok: true, message: out.trim() };
    }

    case 'workbench_qa_check': {
      const skuDir = productDirectory(args);
      // In the dual connection, either layout can fail independently. Keep the
      // legacy server's conditional ecommerce checks and error handling intact.
      let flyerQa;
      if (canFlyer) {
        try {
          flyerQa = runFullQa(skuDir, rootDir);
        } catch (err) {
          if (scope !== 'design') throw err;
          flyerQa = {errors:[err.message], warnings:[], passed:[]};
        }
      }
      const source = scope ? null : yaml.load(fs.readFileSync(productFile(skuDir, 'spec.yaml'), 'utf8'));
      let shopQa;
      let ecommerce;
      if (canShop && (scope || source?.ecommerce?.enabled || ['shop','both'].includes(source?.variants?.scope))) {
        try {
          const id = 'ecommerce-detail';
          const wf = loadWorkflowDefinition(rootDir,id);
          shopQa = runFullQa(skuDir,rootDir,wf.steps?.find(s=>s.id==='load-spec')?.rulesFile,undefined,id);
          ecommerce = {ok:!shopQa.errors.length,target:shopQa.spec.ecommerce?.target || 'detail',...compositionCounts(shopQa.spec),
            errors:shopQa.errors,warnings:shopQa.warnings,passed:shopQa.passed};
        } catch (err) {
          shopQa = {errors:[err.message], warnings:[], passed:[]};
          ecommerce = {ok:false,errors:shopQa.errors};
        }
      }
      const qa = flyerQa || shopQa;
      return {
        ok: qa.errors.length === 0,
        ...(ecommerce && {ecommerce}),
        ...readOnlyTarget(),
        skuDir,
        errors: qa.errors,
        warnings: qa.warnings,
        passed: qa.passed,
        markdown: formatQaMarkdown(path.basename(skuDir), qa, [], canFlyer ? {} : { spec: qa.spec, ecommerceOutputs: true }),
      };
    }

    case 'workbench_run_pdp':
    case 'workbench_run_ecommerce': {
      const workflowId = name === 'workbench_run_ecommerce' ? 'ecommerce-detail' : 'pdp-generator';
      const outputRoot = renderTarget(args);
      const dir = productDirectory(args);
      const { selection, options } = renderSelection(workflowId, loadWorkbenchConfig(rootDir).config, args);
      if (!selection.available) throw Object.assign(new Error(selection.error), { code: 'RENDER_SELECTION_INVALID' });
      const photoReview = workflowId === 'pdp-generator' && await flyerPhotos.forRun(args,dir,selection,options);
      const ctx = await runWorkflow({
        rootDir,
        workflowId,
        options: { ...options, dir, outRoot: outputRoot, quiet: true },
      });
      const delivery = renderDelivery(ctx, 'mcp');
      const { exportedImages, exportedDocuments } = checkedFiles(ctx.state, delivery.documents ?? []);
      const exportedFiles = [...exportedImages, ...exportedDocuments];
      const historySaved = exportHistory(rootDir, 'render').add(delivery);
      const { sliceReport, documents, ...receipt } = delivery;
      return {
        ...receipt,
        ...(photoReview && {photoReview}),
        outputRoot, outputId: outputId(rootDir, outputRoot),
        exportStatus: 'exported', imageCount: sliceReport.length, historySaved,
        documentCount: exportedDocuments.length, fileCount: exportedFiles.length,
        ...(!historySaved ? { historyNotice: '成品已写入导出目录，工作台未能保存历史记录。请按 outDir 查看。' } : {}),
        qaErrors: ctx.state.qa.errors.length,
        qaWarnings: ctx.state.qa.warnings,
        exportedImages, exportedDocuments, exportedFiles,
      };
    }

    default:
      throw new Error(`未知工具: ${name}`);
  }
}

function sendResponse(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handleMessage(msg) {
  const { id, method, params } = msg;

  // Notifications have no id and require no response
  if (id === undefined || id === null) {
    return;
  }

  try {
    if (method === 'initialize') {
      return sendResponse({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: { tools: {} },
          instructions: exportInstructions,
          serverInfo: {
            name: 'product-marketing-workbench' + (scope ? '-' + scope : ''),
            version: JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8')).version,
          },
        },
      });
    }

    if (method === 'ping') {
      return sendResponse({ jsonrpc: '2.0', id, result: {} });
    }

    if (method === 'tools/list') {
      return sendResponse({ jsonrpc: '2.0', id, result: { tools: availableTools } });
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      try {
        const result = await handleToolCall(toolName, toolArgs);
        const isGallery=toolName==='workbench_view_ecommerce_assets' || toolName==='workbench_view_flyer_photos';
        const summary=isGallery ? { ...result,images:undefined } : result;
        return sendResponse({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(summary, null, 2) },
              ...(isGallery ? result.images : [])],
            isError: false,
          },
        });
      } catch (toolErr) {
        return sendResponse({
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  { ok: false, code: toolErr.code || 'TOOL_ERROR', error: toolErr.message },
                  null,
                  2
                ),
              },
            ],
            isError: true,
          },
        });
      }
    }

    return sendResponse({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  } catch (err) {
    return sendResponse({
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err.message },
    });
  }
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const parsed = JSON.parse(trimmed);
    handleMessage(parsed);
  } catch (err) {
    sendResponse({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: `Parse error: ${err.message}` },
    });
  }
});
