// Exercise a live Studio session and a separate, long-lived stdio client.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { parseArgs } from 'node:util';
import readline from 'node:readline';
import * as yaml from 'js-yaml';
import { imageSize } from 'image-size';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { startStudioServer } from '../core/studio/server.mjs';
import { normalizeFlyerOutputs } from '../workflows/pdp-generator/flyer-outputs.mjs';

const { values } = parseArgs({ options: { 'out-root': { type: 'string' } } });
const appRoot = path.resolve(import.meta.dirname, '..');
const parent = requireOutputRoot({ rootDir: appRoot, outRootOverride: values['out-root'] || os.tmpdir() });
fs.mkdirSync(parent, { recursive: true });
const temp = fs.mkdtempSync(path.join(parent, 'flyer-'));
const rootDir = prepareDesktopWorkspace({ appRoot, workspace: path.join(temp, 'workspace') });
const outputRoot = requireOutputRoot({ rootDir, outRootOverride: path.join(temp, '导出结果') });
const workflowId = 'pdp-generator', sku = 'DEMO-001', run = 'workbench_run_pdp';
const product = path.join(rootDir, 'products', sku);
const desktopSession = randomBytes(32).toString('hex');
const { server, url } = await startStudioServer({ rootDir, port: 0, desktopSession, autoCheck: false });
const client = path.join(temp, '外部客户端');
fs.mkdirSync(client);
const env = { ...process.env, PMW_DESKTOP_WORKSPACE: rootDir };
const child = spawn(process.execPath, [path.join(appRoot, 'core/mcp/server.mjs')], {
  cwd: client, env, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'],
});
const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
let id = 0;
async function call(name, args = {}, code) {
  child.stdin.write(JSON.stringify({ id: ++id, jsonrpc: '2.0', method: 'tools/call', params: { name, arguments: args } }) + '\n');
  const line = (await lines.next()).value;
  assert.ok(line, 'MCP 意外退出');
  const rpc = JSON.parse(line);
  assert.equal(rpc.id, id);
  assert.ok(!rpc.error, JSON.stringify(rpc.error));
  const result = JSON.parse(rpc.result.content[0].text);
  assert.equal(rpc.result.isError, Boolean(code), name + ' ' + result.error);
  if (typeof code === 'string') assert.equal(result.code, code, result.error);
  return result;
}
const request = (action, body) => fetch(url + '/api/' + action, {
  method: body ? 'POST' : 'GET', headers: { origin: url, 'X-PMW-Session': desktopSession, 'content-type': 'application/json' },
  body: body && JSON.stringify(body),
});
async function api(action, body, status = 200) {
  const response = await request(action, body);
  const result = await response.json();
  assert.equal(response.status, status, action + ' ' + result.error);
  return result;
}
function names(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => {
    if (f.isFile()) return true;
    assert.ok(f.isDirectory() && fs.readdirSync(path.join(f.parentPath, f.name)).length, '空目录或链接 ' + f.name);
    return false;
  }).map(f => path.relative(dir, path.join(f.parentPath, f.name)).split(path.sep).join('/')).sort();
}
function check(receipt, outputs) {
  const { outDir, exportedImages, exportedDocuments, exportedFiles } = receipt;
  assert.equal(receipt.flyerOutputs, outputs);
  assert.equal(receipt.exportStatus, 'exported');
  assert.equal(receipt.historySaved, true);
  assert.equal(receipt.qaErrors, 0);
  assert.equal(receipt.imageCount, exportedImages.length);
  assert.equal(receipt.documentCount, exportedDocuments.length);
  assert.equal(receipt.fileCount, exportedFiles.length);
  assert.deepEqual(exportedFiles, [...exportedImages, ...exportedDocuments]);
  assert.ok(outDir.startsWith(outputRoot + path.sep));
  const files = names(outDir);
  assert.deepEqual(files, exportedFiles.map(item => item.file).sort());
  const selected = outputs.split(',');
  assert.equal(receipt.htmlPath, selected.includes('html') ? path.join(outDir, 'preview.html') : undefined);
  assert.equal(receipt.reportPath, selected.includes('md') ? path.join(outDir, 'qa-report.md') : undefined);
  const kinds = new Set();
  for (const item of exportedFiles) {
    assert.equal(item.path, fs.realpathSync(path.join(outDir, item.file)));
    if (item.file === 'preview.html') {
      assert.match(fs.readFileSync(item.path, 'utf8'), /src="data:image\//);
      kinds.add('html');
    } else if (item.file === 'qa-report.md') {
      assert.match(fs.readFileSync(item.path, 'utf8'), /质检/);
      kinds.add('md');
    } else {
      const { width, height } = imageSize(fs.readFileSync(item.path));
      assert.equal(width, item.width);
      assert.equal(height, item.height);
      if (item.file.startsWith('full/')) kinds.add(path.extname(item.file).slice(1));
      else {
        assert.ok(item.file.startsWith('slices/'));
        assert.equal(path.extname(item.file), selected.includes('png') && !selected.includes('jpg') ? '.png' : '.jpg');
        kinds.add(item.file.includes('custom-table') ? 'spec' : 'slices');
      }
    }
  }
  assert.deepEqual(kinds, new Set(selected));
}
try {
  assert.equal(normalizeFlyerOutputs(), 'jpg,png,html,md,spec,slices');
  assert.equal(normalizeFlyerOutputs(undefined, 'png'), 'png,html,md,spec,slices');
  const choices = normalizeFlyerOutputs().split(',');
  for (let mask = 1; mask < 2 ** choices.length; mask++) {
    const keys = choices.filter((_, i) => mask & (1 << i));
    assert.equal(normalizeFlyerOutputs([...keys].reverse().join(', ')), keys.join(','));
  }
  for (const invalid of [null, '', [], 'jpg,', 'JPG', 'pdf', 'png,png', 'md,../x']) {
    assert.throws(() => normalizeFlyerOutputs(invalid), { code: 'INVALID_FLYER_OUTPUTS' });
  }
  fs.cpSync(path.join(rootDir, 'products/studio-demo'), product, { recursive: true });
  const specFile = path.join(product, 'spec.yaml');
  const spec = yaml.load(fs.readFileSync(specFile, 'utf8'));
  // The spec sheet is identified by module type, independent of IDs and translated titles.
  spec.sections.find(s => s.type === 'spec_sheet').id = 'custom-table';
  spec.sections[0].id = 'specs';
  fs.writeFileSync(specFile, yaml.dump(spec));
  await call(run, { sku, flyerOutputs: 'md' }, 'OUTPUT_PATH_REQUIRED');
  saveWorkbenchConfig(rootDir, { paths: { outputRoot } });
  const { outputId, renderSelections } = await call('workbench_status');
  assert.ok(outputId);
  assert.equal(renderSelections['ecommerce-detail'].flyerOutputs, undefined);
  const settings = { workflowId, template: 'stage-teal', logo: '', imageFit: 'auto',
    options: { width: 750, format: 'both', theme: '', maxSliceHeight: 1500 } };
  const sync = flyerOutputs => api('pdp/mcp-design', { ...settings, outputId, flyerOutputs });
  await api('render-defaults', { ...settings, flyerOutputs: 'jpg' });
  await api('pdp/mcp-design', { ...settings, outputId, flyerOutputs: '' }, 400);
  await call(run, { sku, outputId: 'wrong', flyerOutputs: 'html' }, 'OUTPUT_TARGET_MISMATCH');
  await call(run, { sku, outputId, flyerOutputs: 'png,pdf' }, 'RENDER_SELECTION_INVALID');
  await call(run, { sku, outputId, format: 'html' }, 'RENDER_SELECTION_INVALID');
  assert.ok(!fs.existsSync(outputRoot) || !names(outputRoot).length);
  assert.ok((await call('workbench_qa_check', { sku })).ok);
  for (const outputs of ['jpg', 'html', 'md', 'png', 'spec', 'slices', 'png,html,spec', 'jpg,md,slices']) {
    if (outputs !== 'jpg') await sync(outputs.split(',').reverse().join(','));
    const selection = (await call('workbench_status')).renderSelections[workflowId];
    assert.equal(selection.source, outputs === 'jpg' ? 'studio' : 'mcp');
    assert.equal(selection.flyerOutputs, outputs);
    assert.deepEqual((await call('workbench_list_templates', { workflowId })).selection, selection);
    const result = await call(run, { sku, outputId });
    check(result, outputs);
    if (outputs === 'html') check(await call(run, { sku, outputId, format: 'jpg' }), 'html');
    const history = (await api('pdp/exports')).recentExports;
    assert.ok(history.some(h => h.outDir === result.outDir && h.flyerOutputs === outputs));
    const download = rel => request('output-file?' + new URLSearchParams({ base: result.outDir, rel }));
    for (const doc of result.exportedDocuments) {
      const file = await download(doc.file);
      assert.equal(file.status, 200);
      assert.match(file.headers.get('Content-Disposition'), /^attachment;/);
      assert.equal(file.headers.get('X-Content-Type-Options'), 'nosniff');
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), fs.readFileSync(doc.path));
    }
    if (!result.htmlPath) assert.equal((await download('preview.html')).status, 403);
    assert.equal((await download('../workbench.config.json')).status, 403);
    console.log('✓', outputs, result.fileCount, '个文件', values['out-root'] ? result.outDir : '');
  }
  check(await call(run, { sku, outputId, format: 'png' }), 'png,md,slices');
  check(await call(run, { sku, outputId, template: 'catalog-clean', flyerOutputs: 'spec' }), 'spec');
  await api('pdp/mcp-design', { workflowId, outputId, followLocal: true });
  assert.equal((await call('workbench_status')).renderSelections[workflowId].flyerOutputs, 'jpg');

  const local = { workflowId, sku, template: 'catalog-clean', flyerOutputs: 'html,md' };
  const { review } = await api('pdp/qa', local);
  assert.ok(review);
  await api('pdp/run', { ...local, review, flyerOutputs: 'jpg' }, 409);
  const result = await api('pdp/run', { ...local, review });
  assert.deepEqual(names(result.outDir), ['preview.html', 'qa-report.md']);
  assert.equal(result.sliceReport.length, 0);
  assert.equal(result.documents.length, 2);
  const cli = path.join(outputRoot, 'cli');
  execFileSync(process.execPath, [path.join(appRoot, 'core/runner.mjs'), 'run', workflowId, '--sku', sku,
    '--flyer-outputs', 'md', '--out-root', cli], { cwd: client, env, windowsHide: true });
  assert.equal(names(cli).length, 1);
  assert.ok(names(cli)[0].endsWith('/qa-report.md'));

  spec.sections = spec.sections.filter(s => s.type !== 'spec_sheet');
  fs.writeFileSync(specFile, yaml.dump(spec));
  const missing = await call(run, { sku, outputId, flyerOutputs: 'spec' }, true);
  assert.match(missing.error, /参数/);
  const partial = await call(run, { sku, outputId, flyerOutputs: 'html,spec' });
  assert.ok(partial.qaWarnings.some(text => /参数/.test(text)));
  assert.ok(partial.outputWarnings.some(text => /未生成参数小图/.test(text)));
  assert.deepEqual(names(partial.outDir), ['preview.html']);
  spec.sections[0].image = 'missing.png';
  fs.writeFileSync(specFile, yaml.dump(spec));
  const before = names(outputRoot);
  await call(run, { sku, outputId, flyerOutputs: 'jpg' }, true);
  assert.deepEqual(names(outputRoot), before);
  assert.deepEqual(fs.readdirSync(client), []);
  console.log('✓ 已核对默认与同步选择、文件内容、质检、异常、历史及下载权限。');
} finally {
  child.stdin.end();
  if (child.exitCode == null) await once(child, 'exit');
  await new Promise(resolve => server.close(resolve));
  if (!values['out-root'] && path.dirname(temp) === parent && path.basename(temp).startsWith('flyer-')) {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
