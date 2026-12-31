import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../core/browser.mjs';
import { outputId, requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { demoFiles } from '../core/release-check.mjs';
import { createBatchApi } from '../core/studio/batch.mjs';
import { startStudioServer } from '../core/studio/server.mjs';

const { values } = parseArgs({ options: { 'out-root': { type: 'string' } } });
const project = path.resolve(import.meta.dirname, '..');
const parent = fs.realpathSync(path.join(project, 'node_modules'));
const rootDir = fs.mkdtempSync(path.join(parent, '.workbench-batch-'));
const origin = requireOutputRoot({ rootDir, outRootOverride: values['out-root'] || path.join(rootDir, 'test') });
const errors = [], runs = [];
let browser, server, url;
try {
  for (const name of ['core', 'workflows', 'packs', 'package.json', '.gitignore', 'workbench.config.example.json', ...demoFiles]) {
    fs.cpSync(path.join(project, name), path.join(rootDir, name), { recursive: true });
  }
  fs.mkdirSync(origin, { recursive: true });
  const outRoot = fs.mkdtempSync(path.join(origin, 'resume-'));
  if (values['out-root']) console.log('断点验收目录', outRoot);
  const dirs = ['alpha', 'bravo'].map(name => {
    const dir = path.join(rootDir, 'products', name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'spec.yaml'), JSON.stringify({
      meta: { model: name, title: name + ' 虚构配色样本' },
      sections: [
        { id: 'cover', type: 'hero', image: 'pair.svg', title: name + ' 桌面配色', description: '仅用于工作台回归测试' },
        { id: 'specs', type: 'spec_sheet', csv: 'specs.csv', title: '设计信息' },
      ],
    }));
    fs.writeFileSync(path.join(dir, 'specs.csv'), '分组,参数,数值\n外观,颜色,深灰\n');
    fs.copyFileSync(path.join(rootDir, 'products/studio-demo/images/pair.svg'), path.join(dir, 'pair.svg'));
    return dir;
  });
  const api = createBatchApi(rootDir);
  const post = (action, body) => api.handle('POST', action, body);
  const workflowId = 'ecommerce-detail', config = { workflowId, outRoot, template: 'ecom-flagship' };
  const summary = () => api.handle('GET', 'summary', { outputId: outputId(rootDir, outRoot) }).tasks;
  assert.throws(() => post('create', { config: { workflowId }, dirs }));
  assert.throws(summary);
  saveWorkbenchConfig(rootDir, { paths: { outputRoot: outRoot } });
  const { checkpoint } = post('create', { config: { ...config, secret: 'PRIVATE_DATA' }, dirs });
  const req = { ...config, dir: dirs[0], batch: true, review: 'unit-test', checkpoint };
  const held = api.start(req);
  const [live] = summary();
  assert.equal(live.active, true);
  assert.throws(() => api.start(req));
  assert.throws(() => post('clear', { ...live, config, confirmed: true }));
  held.fail();
  assert.equal(summary()[0].failed, 1);
  assert.throws(() => post('resume', { config, dirs, ...live }));
  assert.throws(() => post('create', { config, dirs: [dirs[0], dirs[0]] }));
  assert.equal(post('list', { config: { ...config, outRoot: outRoot + '-other' } }).tasks.length, 0);
  assert.equal(post('list', { config: { ...config, workflowId: 'pdp-generator' } }).tasks.length, 0);

  // Exit the rendering process before any completion acknowledgement.
  execFileSync(process.execPath, ['--input-type=module', '-e',
    "import { createBatchApi } from './core/studio/batch.mjs'; const [root,request]=JSON.parse(process.argv[1]); createBatchApi(root).start(request);",
    JSON.stringify([rootDir, req])], { cwd: project, windowsHide: true });
  const [interrupted] = summary();
  assert.equal(interrupted.unknown, 1);
  assert.equal(interrupted.active, false);
  const modified = { ...config, format: 'png' };
  assert.equal(post('list', { config: modified }).tasks[0].changed, true);
  const resumed = post('resume', { ...interrupted, dirs: [dirs[0]], config: modified });
  assert.equal(resumed.missing, 1);
  assert.deepEqual(resumed.matches, [{ index: 0, unknown: true }]);
  assert.throws(() => api.start(req));
  const next = { ...req, checkpoint: resumed.checkpoint };
  assert.throws(() => api.start(next));
  assert.throws(() => api.start({ ...next, dir: dirs[1], ...modified }));
  api.start({ ...next, confirmRetry: true }).complete({ outDir: outRoot, documents: [{ file: 'preview.html' }] });
  assert.throws(() => api.start({ ...next, confirmRetry: true }));
  const last = summary()[0];
  assert.equal(last.done, 1);
  assert.equal(last.pending, 1);
  assert.throws(() => post('clear', { ...last, config }));
  post('clear', { ...last, config, confirmed: true });
  assert.deepEqual(summary(), []);
  const db = fs.readFileSync(path.join(rootDir, 'data', 'batch-progress.db'));
  for (const s of [...dirs, 'PRIVATE_DATA', outRoot, 'unit-test']) assert.equal(db.includes(s), false);

  // Discard the first successful HTTP response. Reload Studio from disk and
  // verify the completed SKU never goes through the renderer a second time.
  browser = await chromium.launch({ executablePath: requireLocalBrowser(), headless: true });
  const open = async () => {
    ({ server, url } = await startStudioServer({ rootDir, port: 0, autoCheck: false, fetchImpl: () => { throw Error('offline'); } }));
    const page = await browser.newPage({ viewport: { width: 1366, height: 810 } });
    page.setDefaultTimeout(20000);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', async route => {
      const loc = new URL(route.request().url());
      if (loc.origin !== url) { errors.push('Unexpected network access'); return route.abort(); }
      if (loc.pathname === '/api/pdp/run') {
        runs.push(route.request().postDataJSON().dir);
        if (runs.length === 1) {
          const r = await route.fetch({ timeout: 30000 });
          if (!r.ok()) errors.push(await r.text());
          return route.abort('connectionfailed');
        }
      }
      return route.continue();
    });
    await page.goto(url);
    await page.waitForFunction(() => window.workbenchReady);
    await page.click('#openBatch');
    return page;
  };
  const shutdown = async page => {
    await page.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  };
  const run = async page => {
    await page.locator('#batchNext').getByText(/^生成 /).waitFor();
    if (await page.isVisible('#batchWarning')) await page.check('#batchAck');
    await page.click('#batchNext');
    await page.locator('#batchNext').getByText('完成', { exact: true }).waitFor({ timeout: 40000 });
  };
  const before = await open();
  await before.click('#batchSelect');
  await before.click('#batchNext');
  await run(before);
  assert.deepEqual(errors, []);
  assert.match(await before.innerText('.batch-note'), /中断/);
  assert.equal(summary()[0].done, 1);
  assert.equal(runs.length, 1);
  await shutdown(before);

  const after = await open();
  await after.waitForSelector('#batchResume');
  assert.match(await after.innerText('#batchResumeHint'), /跳过已生成的 1 款/);
  if (values['out-root']) await after.screenshot({ path: path.join(outRoot, '恢复批量任务.png') });
  await after.click('#batchResume');
  await after.locator('#batchNext').getByText('生成 1 款', { exact: true }).waitFor();
  assert.equal(runs.length, 1);
  assert.equal(await after.locator('#batchList .batch-row').count(), 1);
  assert.ok(!((await after.innerText('#batchList')).includes(path.basename(runs[0]))));
  await run(after);
  assert.deepEqual(runs.sort(), [...dirs].sort());
  assert.deepEqual(summary(), []);
  const history = (await (await fetch(url + '/api/state')).json()).recentExports;
  assert.equal(history.length, 2);
  console.log('验收样图', history[0].outDir);
  await after.click('#batchNext');
  await after.click('#openBatch');
  await after.click('#batchSelect');
  await after.click('#batchNext');
  await after.locator('#batchNext').getByText(/^生成 /).waitFor();
  await after.click('#batchClose');
  await after.click('#openBatch');
  await after.click('#batchForget');
  assert.equal(summary().length, 1);
  await after.click('#batchForget');
  await after.waitForSelector('#batchResume', { state: 'hidden' });
  assert.equal(summary().length, 0);
  assert.ok(history.every(h => fs.existsSync(h.outDir)));
  assert.deepEqual(errors, []);
  console.log('✓ 批次断线、重启、强退后核对、切换目录、设置变化、清除记录和成品保护通过。');
} finally {
  await browser?.close();
  if (server) { server.closeAllConnections(); server.close(); }
  const checked = fs.realpathSync(rootDir);
  assert.equal(path.dirname(checked), parent);
  assert.ok(path.basename(checked).startsWith('.workbench-batch-'));
  fs.rmSync(checked, { recursive: true, force: true, maxRetries: 3 });
}
