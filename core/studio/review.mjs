import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { loadWorkflowDefinition } from '../registry.mjs';
import { ecommerceOutputsForProduct } from '../../workflows/ecommerce-detail/outputs.mjs';
import { resolveSkuDir, productFile } from '../../workflows/pdp-generator/paths.mjs';
import { resolveThemeDir } from '../../workflows/pdp-generator/renderer.mjs';
import { loadWorkbenchConfig, resolveProductsRoot } from '../config.mjs';
import { runFullQa, resolveRenderOptions } from '../../workflows/pdp-generator/steps.mjs';

export const revision = data => createHash('sha256').update(data).digest('hex');

export function checkVersion(file, expected) {
  if (expected !== undefined && revision(fs.readFileSync(file)) !== expected) {
    throw Object.assign(new Error('文件已在其他窗口变更。本次未覆盖，请先复制保留修改，再重新载入。'), { status: 409 });
  }
}

// Validate the version again just before the same-directory replacement.
export function writeEditedFile(file, content, expected) {
  const temp = path.join(path.dirname(file), '.workbench-config-' + randomUUID() + '.tmp');
  const info = fs.lstatSync(file);
  if (!info.isFile() || info.nlink !== 1) throw new Error('请直接编辑原文件，不支持覆盖链接。');
  try {
    fs.writeFileSync(temp, content, { flag: 'wx', mode: info.mode & 0o777 });
    checkVersion(file, expected);
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
  return revision(content);
}

// Hash the actual references, including photos from spreadsheet rows, without
// loading whole image files into memory or recursively scanning the SKU folder.
function contentHash(file, buffer) {
  const fd = fs.openSync(file, 'r');
  try {
    const h = createHash('sha256');
    for (;;) {
      const n = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (!n) return h.digest('hex');
      h.update(buffer.subarray(0, n));
    }
  } finally { fs.closeSync(fd); }
}

export function checkProduct(rootDir, body) {
  const skuDir = resolveSkuDir({ rootDir, skuArg: body.sku, dirArg: body.dir, productsRoot: resolveProductsRoot(rootDir) });
  const files = new Set([productFile(skuDir, 'spec.yaml')]);
  const id = body.workflowId || 'pdp-generator';
  if (!['pdp-generator', 'ecommerce-detail'].includes(id)) throw new Error('请先选择出图工作流。');
  const workflow = loadWorkflowDefinition(rootDir, id);
  const rulesFile = workflow.steps?.find(s => s.id === 'load-spec')?.rulesFile;
  const qa = runFullQa(skuDir, rootDir, rulesFile, files, id);
  const result = { ok: !qa.errors.length, sampleNotice: qa.sampleNotice, skuDir,
    errors: qa.errors, warnings: qa.warnings, passed: qa.passed };
  if (!body.workflowId || !result.ok) return result;
  if (!workflow.enabled || workflow.status !== 'active') throw new Error('当前出图工作流未启用。');
  const render = resolveRenderOptions(rootDir, workflow, qa.spec, body);
  if (id === 'ecommerce-detail') ecommerceOutputsForProduct(render.ecommerceOutputs, qa.spec);
  const pack = loadWorkbenchConfig(rootDir).config.activePack || 'audio-hifi';
  if (!/^[\w-]+$/.test(pack)) throw new Error('规则包名无效');
  const themeDir = resolveThemeDir(rootDir, pack);
  files.add(path.join(themeDir, 'base.css'));
  files.add(path.join(themeDir, render.theme + '.css'));
  const buffer = Buffer.allocUnsafe(128 * 1024);
  const assets = [...files].map(file => [file, contentHash(file, buffer)]);
  const css = path.join(render.template.dir, 'override.css');
  const style = fs.existsSync(css) ? contentHash(css, buffer) : '';
  const output = body.outRoot || '';
  result.review = revision(JSON.stringify([skuDir, assets, workflow, render, style, qa.rules, result, output]));
  return result;
}
