import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadWorkflowDefinition, listWorkflows, listWorkflowTemplates } from './registry.mjs';
import { loadWorkbenchConfig } from './config.mjs';
import { desktopChildRoot, workflowEntry } from './desktop-workspace.mjs';
import { listLogos } from './brand-logos.mjs';

export function parseCliArgs(argv) {
  const positional = [];
  const flags = {};

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

export async function runWorkflow({ rootDir, workflowId, options = {} }) {
  const wf = loadWorkflowDefinition(rootDir, workflowId);
  if (!wf.enabled) {
    throw new Error(`工作流 "${workflowId}" 当前已在配置中停用（可在 workflows/registry.json 或 workflow.yaml 中启用）。`);
  }

  const stepsModulePath = workflowEntry(rootDir, workflowId, wf);
  if (wf.status !== 'active' || !fs.existsSync(stepsModulePath)) {
    throw new Error(
      `工作流 "${wf.name}" (${workflowId}) 目前处于规划占位状态（status: ${wf.status}），尚未安装执行模块。\n` +
        `您现在就可以提前编辑其配置文件: ${wf.configFile}`
    );
  }

  const mod = await import(pathToFileURL(stepsModulePath).href);
  const handlers = mod.STEP_HANDLERS || {};
  const { config } = loadWorkbenchConfig(rootDir);

  const ctx = {
    rootDir,
    workflow: wf,
    workbenchConfig: config,
    options,
    state: {},
    stepLogs: [],
  };

  if (typeof mod.prepareContext === 'function') {
    await mod.prepareContext(ctx);
  }

  const steps = wf.steps || [];
  const enabledSteps = steps.filter((s) => s.enabled !== false);
  const total = enabledSteps.length;
  let seq = 0;

  try {
    for (const step of steps) {
      if (step.enabled === false) {
        ctx.stepLogs.push({ id: step.id, name: step.name, status: 'skipped' });
        if (!options.quiet) {
          console.log(`  [跳过] ${step.name} (${step.id}: enabled=false)`);
        }
        continue;
      }

      seq++;
      const handler = handlers[step.id];
      if (typeof handler !== 'function') {
        throw new Error(`工作流 "${workflowId}" 的 workflow.yaml 引用了未知步骤 "${step.id}"`);
      }

      if (!options.quiet) {
        console.log(`\n[${seq}/${total}] ${step.name} (${step.id})...`);
      }

      const started = Date.now();
      await handler(ctx, step);
      ctx.stepLogs.push({
        id: step.id,
        name: step.name,
        status: 'done',
        durationMs: Date.now() - started,
      });
    }
  } finally {
    if (typeof mod.cleanupContext === 'function') {
      await mod.cleanupContext(ctx);
    }
  }

  return ctx;
}

function printHelp() {
  console.log(`
用法:
  node core/runner.mjs list
  node core/runner.mjs templates [pdp-generator]
  node core/runner.mjs logos
  node core/runner.mjs inspect <workflow-id>
  node core/runner.mjs run <workflow-id> [参数...]
  node core/runner.mjs run daily-content --demo --platform xiaohongshu --out-root "<输出目录>"
  发文命令仅在本机导出演示或 --file 指定的 JSON 稿件，不提交平台。
  node core/runner.mjs run product-table --file "<本机表格>" --group-by "分类,系列" [--columns "型号,颜色"] [--sheet "工作表"] [--no-images] [--title "产品选表"] --out-root "<输出目录>"
  node core/runner.mjs run kb-manager --dir "<资料目录>" --kb-dir "<知识库目录>" --out-root "<输出目录>" [--goal "<用途>"] [--confirm-import]
  知识库命令默认只作本地预览。--confirm-import 按预览规则入库，均为内部资料。

详情彩页工作流 (pdp-generator) 常用参数:
  --sku <型号名>            产品型号（如 studio-demo）
  --dir <产品目录>          任意外部产品目录路径
  --template <模板ID>       选择彩页模板（hifi-flagship | catalog-clean | compact-cards | retro-acoustic | stage-teal）
  --logo <本机Logo编号>      在首屏使用工作空间中的公司 Logo，省略则保留品牌文字
  --logo-position <位置>   left | center | right（默认 left）
  --logo-size <尺寸>       small | medium | large（默认 medium）
  --image-fit <适配模式>    auto 智能贴合 | contain 完整原图 | template 沿用模板
  --flyer-photo-processing <模式>  详情彩页 off 沿用原图 | local 本机保真去底（需智能贴合）
  --flyer-extras <内容>     彩页默认 none 全部隐藏，可用英文逗号组合 usage 适用场景、notes 表底附注、footer 页脚声明
  --flyer-outputs <内容>    彩页仅交付所选文件，英文逗号组合 jpg,png,html,md,spec（参数小图）,slices（其他分段图）
  --ecommerce-outputs <内容> 电商按商品方案范围导出，英文逗号组合 main（主图）,full（长图）,slices（其他切片）,spec（参数小图）,html,md
  --preset <预设名>         电商详情页专用（ecommerce-detail，如 taobao-mobile | jd-pc-png）
  --out-dir <子目录>        自选输出根目录之内的相对路径，同名自动保留新版本
  --qa-only                仅检查，不写文件
  --theme <主题名>          覆盖配色主题（dark-gold | studio-silver | warm-tube）
  --width <像素>            画布逻辑宽（如 750 | 990）
  --format <格式>           both | jpg | png
  --out-root <输出根目录>    本次使用的输出目录（若未在 workbench.config.json 中配置则必填）
  --force                  即使存在质检阻断错误仍强行继续渲染
`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const rootDir = desktopChildRoot(path.resolve(import.meta.dirname, '..'));
  const { positional, flags } = parseCliArgs(process.argv.slice(2));
  const cmd = positional[0];

  if (!cmd || cmd === 'help' || flags.help) {
    printHelp();
    process.exit(0);
  }

  if (cmd === 'list') {
    const items = listWorkflows(rootDir);
    items.forEach((w) => {
      console.log(`${w.status === 'active' ? '✅' : '🚧'} ${w.id.padEnd(16)} ${w.name} (${w.configFile})`);
    });
    process.exit(0);
  }

  if (cmd === 'logos') {
    const items = listLogos(rootDir);
    if (!items.length) console.log('请先在工作台「模板与 Logo」中上传公司 Logo。');
    for (const item of items) console.log(item.id + '  ' + item.name);
    process.exit(0);
  }

  if (cmd === 'templates') {
    const wfId = positional[1] || 'pdp-generator';
    const items = listWorkflowTemplates(rootDir, wfId);
    items.forEach((t, idx) => {
      console.log(`[${idx + 1}] ${t.id.padEnd(16)} ${t.name}${t.isDefault ? ' (默认)' : ''} — ${t.tagline}`);
    });
    process.exit(0);
  }

  if (cmd === 'inspect') {
    const wfId = positional[1] || 'pdp-generator';
    const wf = loadWorkflowDefinition(rootDir, wfId);
    console.log(`\n工作流: ${wf.name} (${wf.id}) [${wf.status}]`);
    console.log(`配置文件: ${wf.configFile}`);
    console.log('\n当前步骤编排（可直接在 workflow.yaml 开关或调整顺序）：');
    (wf.steps || []).forEach((s, i) => {
      console.log(`  ${i + 1}. [${s.enabled === false ? '关' : '开'}] ${s.id.padEnd(16)} ${s.name}`);
    });
    console.log('');
    process.exit(0);
  }

  if (cmd === 'run') {
    const workflowId = positional[1];
    if (!workflowId) {
      console.error('❌ 请指定要运行的工作流 ID，例如: node core/runner.mjs run pdp-generator --sku studio-demo');
      process.exit(1);
    }

    const options = {
      sku: flags.sku || positional[2],
      dir: flags.dir,
      file: flags.file,
      demo: flags.demo === true,
      platform: flags.platform,
      sheet: flags.sheet,
      title: flags.title,
      groupBy: flags['group-by'],
      includeImages: flags['no-images'] ? false : undefined,
      columns: flags.columns,
      kbDir: flags['kb-dir'],
      goal: flags.goal,
      confirmImport: flags['confirm-import'] === true,
      template: flags.template,
      logo: flags.logo,
      logoPosition: flags['logo-position'],
      logoSize: flags['logo-size'],
      imageFit: flags['image-fit'],
      flyerPhotoProcessing: flags['flyer-photo-processing'],
      flyerExtras: flags['flyer-extras'],
      flyerOutputs: flags['flyer-outputs'],
      ecommerceOutputs: flags['ecommerce-outputs'],
      preset: flags.preset,
      theme: flags.theme,
      width: flags.width ? Number(flags.width) : undefined,
      scale: flags.scale ? Number(flags.scale) : undefined,
      format: flags.format,
      quality: flags.quality ? Number(flags.quality) : undefined,
      maxSliceHeight: flags['max-slice-height'] ? Number(flags['max-slice-height']) : undefined,
      outRoot: flags['out-root'],
      outSubDir: flags['out-dir'],
      force: Boolean(flags.force),
      qaOnly: Boolean(flags['qa-only']),
    };

    runWorkflow({ rootDir, workflowId, options }).catch((err) => {
      console.error(`\n❌ ${err.message}\n`);
      process.exit(err.code === 'OUTPUT_PATH_REQUIRED' ? 2 : 1);
    });
  } else {
    console.error(`未知命令: ${cmd}`);
    printHelp();
    process.exit(1);
  }
}
