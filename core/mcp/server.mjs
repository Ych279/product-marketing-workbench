import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import {
  loadWorkbenchConfig,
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
import { tableTool, tableTools } from '../../workflows/product-table/steps.mjs';
import { resolveSkuDir } from '../../workflows/pdp-generator/paths.mjs';
import { runFullQa, formatQaMarkdown } from '../../workflows/pdp-generator/steps.mjs';

const appRoot = path.resolve(import.meta.dirname, '..', '..');
const rootDir = desktopChildRoot(appRoot);

const TOOLS = [
  ...tableTools,
  {
    name: 'workbench_status',
    description:
      '查询个人产品营销工作台的本机状态：当前已选输出路径、产品目录、已注册工作流列表、可用产品型号以及 Chrome/Edge 环境检测。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'workbench_list_templates',
    description:
      '列出详情彩页 (pdp-generator) 或电商详情页 (ecommerce-detail) 的全部可选版式模板与平台预设。',
    inputSchema: {
      type: 'object',
      properties: {
        workflowId: {
          type: 'string',
          enum: ['pdp-generator', 'ecommerce-detail'],
          description: '工作流 ID，默认 pdp-generator',
        },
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
          description: '初始彩页模板 ID，例如 hifi-flagship / catalog-clean / compact-cards / retro-acoustic',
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
      properties: {
        sku: { type: 'string', description: '内置 products/ 下的型号名，如 studio-demo' },
        dir: { type: 'string', description: '外部产品资料目录绝对路径（优先于 sku）' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'workbench_run_pdp',
    description:
      '运行「详情彩页生成 (pdp-generator)」工作流，按选定模板导出 2x 高清长图与模块切图。严格遵循“未选择路径则不工作”规则：未配置默认输出目录时必须传 outRoot。',
    inputSchema: {
      type: 'object',
      properties: {
        sku: { type: 'string', description: '产品型号名（如 studio-demo）' },
        dir: { type: 'string', description: '外部产品资料目录绝对路径（优先于 sku）' },
        template: { type: 'string', description: '彩页模板 ID（hifi-flagship / catalog-clean / compact-cards / retro-acoustic）' },
        theme: { type: 'string', enum: ['dark-gold', 'studio-silver', 'warm-tube'], description: '可选覆盖配色主题' },
        width: { type: 'number', description: '画布逻辑宽度，如 750 或 990' },
        format: { type: 'string', enum: ['both', 'jpg', 'png'], description: '导出图片格式，默认 both' },
        outRoot: { type: 'string', description: '本次输出根目录（未设置本机默认路径时必填）' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'workbench_run_ecommerce',
    description:
      '运行「电商详情页生成 (ecommerce-detail)」工作流，按电商平台预设与高转化模板导出防截断切片。严格遵循“未选择路径则不工作”规则。',
    inputSchema: {
      type: 'object',
      properties: {
        sku: { type: 'string', description: '产品型号名（如 studio-demo）' },
        dir: { type: 'string', description: '外部产品资料目录绝对路径（优先于 sku）' },
        preset: {
          type: 'string',
          description: '电商平台预设（taobao-mobile / douyin-fast / jd-mobile / jd-pc-png）',
        },
        template: {
          type: 'string',
          description: '电商模板 ID（ecom-flagship / ecom-conversion / ecom-clean-light / ecom-warm-story）',
        },
        theme: { type: 'string', enum: ['dark-gold', 'studio-silver', 'warm-tube'], description: '可选覆盖配色主题' },
        width: { type: 'number', description: '画布逻辑宽度，如 750 或 990' },
        format: { type: 'string', enum: ['both', 'jpg', 'png'], description: '导出图片格式' },
        outRoot: { type: 'string', description: '本次输出根目录（未设置本机默认路径时必填）' },
      },
      additionalProperties: false,
    },
  },
];

function listAvailableSkus() {
  const prodRoot = resolveProductsRoot(rootDir);
  if (!fs.existsSync(prodRoot)) return [];
  return fs
    .readdirSync(prodRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(prodRoot, d.name, 'spec.yaml')))
    .map((d) => d.name);
}

async function handleToolCall(name, args = {}) {
  if (tableTools.some(t => t.name === name)) return tableTool(rootDir, name, args);
  switch (name) {
    case 'workbench_status': {
      const { config, configPath } = loadWorkbenchConfig(rootDir);
      const workflows = listWorkflows(rootDir).map((w) => ({
        id: w.id,
        name: w.name,
        status: w.status,
        configFile: path.relative(rootDir, w.configFile),
      }));
      return {
        rootDir,
        configPath,
        outputRoot: config.paths?.outputRoot || null,
        kbDir: config.paths?.kbDir || null,
        productsRoot: resolveProductsRoot(rootDir),
        availableSkus: listAvailableSkus(),
        browserPath: findLocalBrowser(),
        workflows,
      };
    }

    case 'workbench_list_templates': {
      const wfId = args.workflowId || 'pdp-generator';
      const wf = loadWorkflowDefinition(rootDir, wfId);
      const templates = listWorkflowTemplates(rootDir, wfId).map((t) => ({
        id: t.id,
        name: t.name,
        isDefault: t.isDefault,
        tagline: t.tagline,
        defaults: t.defaults,
      }));
      return {
        workflowId: wfId,
        workflowName: wf.name,
        defaultTemplate: wf.defaultTemplate,
        presets: wf.presets || {},
        templates,
      };
    }

    case 'workbench_set_output_root': {
      const raw = String(args.outputRoot ?? '').trim();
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
      const skuDir = resolveSkuDir({
        skuArg: args.sku,
        dirArg: args.dir,
        rootDir,
        productsRoot: resolveProductsRoot(rootDir),
      });
      const qa = runFullQa(skuDir, rootDir);
      return {
        ok: qa.errors.length === 0,
        skuDir,
        errors: qa.errors,
        warnings: qa.warnings,
        passed: qa.passed,
        markdown: formatQaMarkdown(path.basename(skuDir), qa),
      };
    }

    case 'workbench_run_pdp':
    case 'workbench_run_ecommerce': {
      const workflowId = name === 'workbench_run_ecommerce' ? 'ecommerce-detail' : 'pdp-generator';
      const ctx = await runWorkflow({
        rootDir,
        workflowId,
        options: {
          sku: args.sku,
          dir: args.dir,
          template: args.template,
          preset: args.preset,
          theme: args.theme,
          width: args.width ? Number(args.width) : undefined,
          format: args.format,
          outRoot: args.outRoot,
          quiet: true,
        },
      });
      return {
        ok: true,
        workflowId,
        skuDir: ctx.state.skuDir,
        outDir: ctx.state.outDir,
        template: { id: ctx.state.template?.id, name: ctx.state.template?.name },
        theme: ctx.state.theme,
        width: ctx.state.width,
        htmlPath: ctx.state.htmlPath,
        reportPath: ctx.state.reportPath,
        qaErrors: ctx.state.qa.errors.length,
        qaWarnings: ctx.state.qa.warnings,
        exportedImages: ctx.state.sliceReport,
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
          serverInfo: {
            name: 'product-marketing-workbench',
            version: JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8')).version,
          },
        },
      });
    }

    if (method === 'ping') {
      return sendResponse({ jsonrpc: '2.0', id, result: {} });
    }

    if (method === 'tools/list') {
      return sendResponse({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      try {
        const result = await handleToolCall(toolName, toolArgs);
        return sendResponse({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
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
