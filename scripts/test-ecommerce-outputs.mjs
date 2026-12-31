// Exercise a real Studio API, a separate stdio client and the CLI against one
// disposable desktop workspace. No model, external store or live product is used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { parseArgs } from 'node:util';
import { imageSize } from 'image-size';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { startStudioServer } from '../core/studio/server.mjs';
import { exportWorkspace } from '../core/workspace-transfer.mjs';
import { normalizeEcommerceOutputs } from '../workflows/ecommerce-detail/outputs.mjs';

const { values } = parseArgs({ options: { 'out-root': { type: 'string' } } });
const appRoot = path.resolve(import.meta.dirname, '..');
const parent = requireOutputRoot({ rootDir: appRoot, outRootOverride: values['out-root'] ?? os.tmpdir() });
fs.mkdirSync(parent, { recursive: true });
const tmp = fs.mkdtempSync(path.join(parent, 'shop-outputs-'));
const workflowId = 'ecommerce-detail', sku = 'LAB-BOX', run = 'workbench_run_ecommerce';
const rootDir = prepareDesktopWorkspace({ appRoot, workspace: path.join(tmp, 'workspace') });
const outputRoot = requireOutputRoot({ rootDir, outRootOverride: path.join(tmp, '导出') });
const product = path.join(rootDir, 'products', sku);
const hero = { type: 'hero', title: '桌面音箱', image: 'pair.svg' };
const plan = {
  version: 1, enabled: true, category: 'speaker', size: 600, includeTable: false,
  main: [
    { type: 'grid', title: '桌面立体声', items: [{ image: 'pair.svg' }] },
    { type: 'raw', items: [{ image: 'amber.svg' }] },
  ],
  detail: [{ type: 'grid', title: '箱体细节', items: [{ image: 'amber.svg' }] }],
  specs: [{ group: '外观', name: '箱体颜色', value: '琥珀色' }],
};
function save(target, extra = {}) {
  const spec = { meta: { model: sku, title: '桌面音箱' }, sections: [hero], ...extra };
  if (target) spec.ecommerce = { ...plan, target };
  fs.writeFileSync(path.join(product, 'spec.yaml'), JSON.stringify(spec));
}

const desktopSession = randomBytes(32).toString('hex');
const { server, url } = await startStudioServer({ rootDir, port: 0, desktopSession, autoCheck: false });
const request = (endpoint, body) => fetch(url + '/api/' + endpoint, {
  method: body ? 'POST' : 'GET',
  headers: { origin: url, 'X-PMW-Session': desktopSession, 'content-type': 'application/json' },
  body: body && JSON.stringify(body),
});
async function api(endpoint, body, expected = 200) {
  const response = await request(endpoint, body);
  const data = await response.json();
  assert.equal(response.status, expected, endpoint + ' ' + data.error);
  return data;
}
const client = path.join(tmp, '外部客户端');
fs.mkdirSync(client);
const env = { ...process.env, PMW_DESKTOP_WORKSPACE: rootDir };
const child = spawn(process.execPath, [path.join(appRoot, 'core/mcp/server.mjs')], {
  cwd: client, env, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'],
});
const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
let id = 0;
async function call(name, args = {}, error = false) {
  child.stdin.write(JSON.stringify({ id: ++id, jsonrpc: '2.0', method: 'tools/call', params: { name, arguments: args } }) + '\n');
  const line = (await lines.next()).value;
  assert.ok(line, 'MCP 意外退出');
  const rpc = JSON.parse(line);
  assert.equal(rpc.id, id);
  assert.ok(!rpc.error, JSON.stringify(rpc.error));
  const result = JSON.parse(rpc.result.content[0].text);
  assert.equal(rpc.result.isError, Boolean(error), name + ' ' + result.error);
  if (typeof error === 'string') assert.equal(result.code, error, result.error);
  return result;
}

function files(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).flatMap(item => {
    const file = path.join(item.parentPath, item.name);
    if (item.isFile()) return [path.relative(dir, file).split(path.sep).join('/')];
    assert.ok(item.isDirectory() && fs.readdirSync(file).length, '空文件夹或链接 ' + file);
    return [];
  }).sort();
}

// A receipt must describe exactly the files on disk, including documents
// when no images were selected. Check physical pixels, not just extensions.
function verify(result, outputs, expected) {
  const { outDir } = result;
  assert.ok(outDir.startsWith(outputRoot + path.sep));
  const actual = files(outDir);
  assert.deepEqual(actual, [...expected].sort());
  assert.equal(result.ecommerceOutputs, outputs);
  assert.equal(result.flyerOutputs, undefined);
  const mcp = result.exportStatus !== undefined;
  const images = mcp ? result.exportedImages : result.sliceReport;
  const documents = mcp ? result.exportedDocuments : result.documents;
  assert.deepEqual([...images, ...documents].map(item => item.file).sort(), actual);
  if (mcp) {
    assert.equal(result.exportStatus, 'exported');
    assert.equal(result.historySaved, true);
    assert.equal(result.qaErrors, 0);
    assert.equal(result.imageCount, images.length);
    assert.equal(result.documentCount, documents.length);
    assert.equal(result.fileCount, actual.length);
    assert.deepEqual(result.exportedFiles, [...images, ...documents]);
    for (const item of result.exportedFiles) assert.equal(item.path, fs.realpathSync(path.join(outDir, item.file)));
  } else assert.deepEqual(result.qa.errors, []);
  for (const item of images) {
    const { width, height, type } = imageSize(fs.readFileSync(path.join(outDir, item.file)));
    assert.deepEqual([width, height], [item.width, item.height]);
    assert.ok(item.file.endsWith('.' + type));
    if (item.file.startsWith('main/')) assert.deepEqual([width, height], [600, 600]);
  }
  for (const { file } of documents) {
    const text = fs.readFileSync(path.join(outDir, file), 'utf8');
    if (file.endsWith('.html')) {
      assert.match(text, /src="data:image\//);
      assert.doesNotMatch(text, /src="(?:file:|https?:|\/api\/)/);
    } else assert.match(text, /质检/);
  }
  assert.equal(result.reportPath, actual.includes('qa-report.md') ? path.join(outDir, 'qa-report.md') : undefined);
  assert.equal(result.htmlPath, actual.includes('preview.html') ? path.join(outDir, 'preview.html') : undefined);
  if (!actual.some(f => f.endsWith('.html'))) assert.equal(result.mainHtmlPath, undefined);
  if (values['out-root']) console.log(outputs, outDir);
}

try {
  const all = 'main,full,slices,spec,html,md';
  assert.equal(normalizeEcommerceOutputs(), all);
  for (let mask = 1; mask < 64; mask++) {
    const chosen = all.split(',').filter((_, index) => mask & (1 << index));
    assert.equal(normalizeEcommerceOutputs([...chosen].reverse().join(', ')), chosen.join(','));
  }
  for (const bad of [null, '', [], 'MAIN', 'md,md', 'jpg', 'full,', 'spec,../x']) {
    assert.throws(() => normalizeEcommerceOutputs(bad), { code: 'INVALID_ECOMMERCE_OUTPUTS' });
  }
  fs.mkdirSync(path.join(product, 'images'), { recursive: true });
  for (const name of ['pair.svg', 'amber.svg']) {
    fs.copyFileSync(path.join(rootDir, 'products/studio-demo/images', name), path.join(product, 'images', name));
  }
  save('both');
  await call(run, { sku, ecommerceOutputs: 'md' }, 'OUTPUT_PATH_REQUIRED');
  saveWorkbenchConfig(rootDir, { paths: { outputRoot } });
  const { outputId, renderSelections } = await call('workbench_status');
  assert.ok(outputId);
  assert.equal(renderSelections['pdp-generator'].ecommerceOutputs, undefined);
  const settings = { workflowId, template: 'ecom-clean-light', logo: '', imageFit: 'auto',
    options: { width: 600, format: 'both', theme: '', maxSliceHeight: 1500 } };
  const sync = ecommerceOutputs => api('pdp/mcp-design', { ...settings, outputId, ecommerceOutputs });
  const args = { sku, outputId };
  await api('pdp/mcp-design', { ...settings, outputId, ecommerceOutputs: '' }, 400);
  await call(run, { sku, outputId: 'wrong', ecommerceOutputs: 'md' }, 'OUTPUT_TARGET_MISMATCH');
  await call(run, { ...args, ecommerceOutputs: 'html,pdf' }, 'RENDER_SELECTION_INVALID');
  assert.ok(!fs.existsSync(outputRoot) || !files(outputRoot).length);
  await api('render-defaults', { ...settings, ecommerceOutputs: 'md' });
  assert.equal((await call('workbench_status')).renderSelections[workflowId].source, 'studio');
  const report = await call(run, args);
  verify(report, 'md', ['qa-report.md']);
  await sync('md,html');
  const selection = (await call('workbench_status')).renderSelections[workflowId];
  assert.equal(selection.source, 'mcp');
  assert.equal(selection.ecommerceOutputs, 'html,md');
  assert.deepEqual((await call('workbench_list_templates', { workflowId })).selection, selection);
  const docs = await call(run, { ...args, format: 'png' });
  verify(docs, 'html,md', ['main-preview.html', 'preview.html', 'qa-report.md']);
  assert.match(fs.readFileSync(docs.mainHtmlPath, 'utf8'), /桌面立体声/);
  assert.match(fs.readFileSync(docs.htmlPath, 'utf8'), /箱体细节/);
  const history = (await api('pdp/exports')).recentExports;
  const entry = history.find(h => h.outDir === docs.outDir);
  assert.equal(entry?.ecommerceOutputs, 'html,md');
  assert.equal(entry.documents.length, 3);
  const download = (base, rel) => request('output-file?' + new URLSearchParams({ base, rel }));
  for (const doc of docs.exportedDocuments) {
    const response = await download(docs.outDir, doc.file);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('Content-Disposition'), /^attachment;/);
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), fs.readFileSync(doc.path));
  }
  assert.equal((await download(report.outDir, 'main-preview.html')).status, 403);
  assert.equal((await download(docs.outDir, '../preview.html')).status, 403);
  const backup = exportWorkspace({ workspace: rootDir, outRoot: tmp });
  const prefs = JSON.parse(fs.readFileSync(path.join(backup, 'design.json'), 'utf8'));
  assert.equal(prefs.renderDefaults[workflowId].ecommerceOutputs, 'md');
  assert.equal(prefs.mcpDesigns[workflowId].ecommerceOutputs, 'html,md');
  console.log('✓ 电商文档独立导出、同步、跨进程历史、下载权限和迁移。');

  // Both pages must remain distinct in memory without temporary HTML files.
  await sync('md,slices,main');
  const mixed = await call(run, args);
  verify(mixed, 'main,slices,md', [
    'main/01.jpg', 'main/01.png', 'main/02.jpg', 'main/02.png',
    'slices/01_shop-detail-01.jpg', 'qa-report.md',
  ]);
  const onlySpec = await call(run, { ...args, ecommerceOutputs: 'spec' });
  verify(onlySpec, 'spec', ['slices/01_shop-specs.jpg']);
  assert.equal((await call('workbench_status')).renderSelections[workflowId].ecommerceOutputs, 'main,slices,md');
  await api('pdp/mcp-design', { workflowId, outputId, followLocal: true });
  assert.equal((await call('workbench_status')).renderSelections[workflowId].ecommerceOutputs, 'md');

  const local = { workflowId, sku, template: 'ecom-clean-light', format: 'jpg', scale: 1, width: 600, maxSliceHeight: 1500 };
  // No explicit selection must retain everything on disk for older clients.
  const legacy = await api('pdp/run', local);
  verify(legacy, all, [
    'main/01.jpg', 'main/02.jpg', 'full/' + sku + '-full.jpg',
    'slices/01_shop-detail-01.jpg', 'slices/02_shop-specs.jpg',
    'main-preview.html', 'preview.html', 'qa-report.md',
  ]);
  save('detail');
  const batch = { ...local, ecommerceOutputs: 'main,full,spec', format: 'png' };
  const qa = await api('pdp/qa', batch);
  assert.ok(qa.ok && qa.review && !qa.sampleNotice);
  const reviewed = { ...batch, batch: true, review: qa.review };
  await api('pdp/run', { ...reviewed, ecommerceOutputs: 'full' }, 409);
  const detail = await api('pdp/run', reviewed);
  verify(detail, 'full,spec', ['full/' + sku + '-full.png', 'slices/01_shop-specs.png']);
  save('main');
  const main = await call(run, { ...args, format: 'jpg', ecommerceOutputs: 'main,full,spec,slices' });
  verify(main, 'main', ['main/01.jpg', 'main/02.jpg']);
  await call(run, { ...args, ecommerceOutputs: 'full' }, 'INVALID_ECOMMERCE_OUTPUTS');
  const mainDoc = await call(run, { ...args, ecommerceOutputs: 'html' });
  verify(mainDoc, 'html', ['preview.html']);
  assert.match(fs.readFileSync(mainDoc.htmlPath, 'utf8'), /桌面立体声/);
  console.log('✓ 主图、长图、切片、参数小图、旧版默认输出与批量质检版本。');

  // A product without a gallery can still request detail-page documents or
  // its own variant comparison. A missing sheet is never an empty success.
  save(null, { variants: { version: 1, scope: 'shop', columns: ['颜色'], rows: [['浅色', '白'], ['深色', '黑']] } });
  verify(await call(run, { ...args, ecommerceOutputs: 'spec' }), 'spec', ['slices/01_variant-options.jpg']);
  save(null);
  const before = files(outputRoot);
  await call(run, { ...args, ecommerceOutputs: 'main' }, 'INVALID_ECOMMERCE_OUTPUTS');
  const fallbackDoc = await call(run, { ...args, ecommerceOutputs: 'main,md' });
  verify(fallbackDoc, 'md', ['qa-report.md']);
  assert.match(fallbackDoc.outputWarnings.join(''),/仅导出所选文档/);
  const withDoc = files(outputRoot);
  assert.equal(withDoc.length, before.length + 1);
  await call(run, { ...args, ecommerceOutputs: 'spec' }, 'INVALID_ECOMMERCE_OUTPUTS');
  assert.deepEqual(files(outputRoot), withDoc);
  const partial = await call(run, { ...args, ecommerceOutputs: 'md,spec,main' });
  verify(partial, 'spec,md', ['qa-report.md']);
  assert.ok(partial.outputWarnings.some(text => /参数/.test(text)));
  assert.ok(partial.qaWarnings.some(text => /参数/.test(text)));

  const cli = path.join(outputRoot, 'cli');
  execFileSync(process.execPath, [path.join(appRoot, 'core/runner.mjs'), 'run', workflowId, '--sku', sku,
    '--ecommerce-outputs', 'html', '--out-root', cli], { cwd: client, env, windowsHide: true });
  assert.equal(files(cli).length, 1);
  assert.ok(files(cli)[0].endsWith('/preview.html'));
  save(null, { sections: [{ ...hero, image: 'missing.png' }] });
  const intact = files(outputRoot);
  await call(run, { ...args, ecommerceOutputs: 'html' }, true);
  assert.deepEqual(files(outputRoot), intact);
  assert.deepEqual(fs.readdirSync(client), []);
  console.log('✓ 普通详情、规格对比、空参数提示、命令行和未选报告时的质检。');
  if (values['out-root']) {
    save('both'); // Keep the sample reusable after the missing-image check.
    console.log('验收目录', tmp);
  }
} finally {
  child.stdin.end();
  if (child.exitCode === null) await once(child, 'exit');
  await new Promise(resolve => server.close(resolve));
  if (!values['out-root'] && path.dirname(tmp) === parent && path.basename(tmp).startsWith('shop-outputs-')) {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
