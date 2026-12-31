// Use only a synthetic writeLargeTable fixture. --file reuses it read-only,
// --out-root keeps just the screenshots. Never intercept the upload body.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../core/browser.mjs';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { demoFiles } from '../core/release-check.mjs';
import { startStudioServer } from '../core/studio/server.mjs';
import { writeLargeTable } from './fixture-large-table.mjs';
import { openFileZip } from '../workflows/product-table/file-zip.mjs';
import ExcelJS from 'exceljs';

const { values } = parseArgs({ options: { file: { type: 'string' }, 'out-root': { type: 'string' } } });
const project = path.resolve(import.meta.dirname, '..');
const parent = fs.realpathSync(os.tmpdir());
const rootDir = fs.mkdtempSync(path.join(parent, 'wb-large-table-ui-'));
const errors = [], actions = [], chunks = [];
let server, browser;
try {
  for (const file of ['core/studio/public', 'core/studio/server.mjs', 'workflows', 'packs',
    'package.json', '.gitignore', 'workbench.config.example.json', ...demoFiles]) {
    fs.cpSync(path.join(project, file), path.join(rootDir, file), { recursive: true });
  }
  const outputRoot = requireOutputRoot({ rootDir, outRootOverride: path.join(rootDir, 'output') });
  saveWorkbenchConfig(rootDir, { paths: { outputRoot } });
  let screenshots;
  if (values['out-root']) {
    const out = requireOutputRoot({ rootDir, outRootOverride: values['out-root'] });
    fs.mkdirSync(out, { recursive: true });
    screenshots = fs.mkdtempSync(path.join(out, 'large-table-ui-'));
    console.log('大表界面验收目录', screenshots);
  }
  const fixture = values.file ? path.resolve(values.file) : path.join(rootDir, '模拟产品图册.xlsx');
  const generated = values.file ? null : await writeLargeTable(fixture, 26, true);
  const before = fs.lstatSync(fixture);
  assert.ok(before.isFile() && before.size > 24 * 1024 ** 2);
  const studio = await startStudioServer({ rootDir, port: 0, autoCheck: false, fetchImpl: () => {
    errors.push('Unexpected outbound request');
    throw Error('offline');
  } });
  server = studio.server;
  // Observe only the server's request line and length. Reading chunks here
  // would defeat both the memory test and the actual upload handler.
  server.prependListener('request', req => {
    const { pathname, searchParams } = new URL(req.url, studio.url);
    if (!pathname.startsWith('/api/table/')) return;
    const action = pathname.slice('/api/table/'.length);
    if (action === 'chunk') {
      chunks.push([req.method, searchParams.get('index'), searchParams.get('offset'), Number(req.headers['content-length'])]);
    } else if (action !== 'state') actions.push(action);
  });
  browser = await chromium.launch({ executablePath: requireLocalBrowser(), headless: true,
    args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'] });
  const page = await browser.newPage({ viewport: { width: 1480, height: 940 } });
  page.setDefaultTimeout(30_000);
  page.on('pageerror', err => errors.push(err.message));
  page.on('dialog', async dialog => {
    if (dialog.message().startsWith('重新载入数据会丢失当前未导出的选表结果')) return dialog.accept();
    errors.push(dialog.message());
    await dialog.dismiss();
  });
  const ui = selector => page.locator(selector);
  const snap = async name => {
    if (screenshots) await page.screenshot({ path: path.join(screenshots, name + '.png'), style: '#toast{visibility:hidden}' });
  };
  const checkPhoto = async (sku, blue) => {
    const img = ui('#tsWideGrid tbody tr').filter({ hasText: sku }).locator('img');
    await img.scrollIntoViewIfNeeded();
    const isBlue = await img.evaluate(async el => {
      await el.decode();
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.drawImage(el, 0, 0, 100, 100);
      const [r,,b] = ctx.getImageData(35, 12, 1, 1).data;
      return b > r;
    });
    assert.equal(isBlue, blue, '型号与产品配图不一致 ' + sku);
  };
  await page.goto(studio.url);
  await page.waitForFunction(() => window.workbenchReady);
  await ui('[data-view=table]').click();
  const start = performance.now();
  await page.setInputFiles('#tableFile', fixture, { timeout: 120_000 });
  if (generated) {
    const sheets = page.getByLabel('可见工作表');
    await sheets.waitFor();
    assert.equal(await sheets.locator('option').count(),3);
    await sheets.selectOption('模拟音箱');
    await page.getByRole('button',{name:'读取所选工作表'}).click();
  }
  await ui('#tableDesk:visible, #tableStatus[data-tone=err]:visible').first().waitFor({ timeout: 180_000 });
  assert.ok(await ui('#tableDesk').isVisible(), await ui('#tableStatus').textContent());
  const elapsed = Math.round(performance.now() - start);
  const startActions = generated ? ['begin','finish','finish'] : ['begin','finish'];
  assert.deepEqual(actions,startActions);
  const block = 4 * 1024 ** 2;
  const count = Math.ceil(before.size / block);
  assert.equal(chunks.length, count);
  chunks.forEach((chunk, i) => assert.deepEqual(chunk, ['POST', '0', String(i * block), Math.min(block, before.size - i * block)]));
  const rows = Number((await ui('#tableMatches').innerText()).match(/匹配 (\d+) 行/)[1]);
  if (generated) assert.equal(rows, generated.visibleRows);
  assert.equal(await ui('#tableRowCount').innerText(), '已选 0 款 · 6 列');
  const last = 'LAB-' + String(rows + 1).padStart(4, '0');
  const search = ui('#tableSearch');
  await search.fill('LAB-0003');
  assert.equal(await ui('[data-ts-row]').count(), 0, '隐藏行不得出现在搜索结果中');
  for (const sku of ['LAB-0001', last]) {
    await search.fill(sku);
    await ui('#tableTree label').filter({ hasText: sku }).locator('[data-ts-row]').click();
  }
  await search.fill('');
  assert.equal(await ui('#tableRowCount').innerText(), '已选 2 款 · 6 列');
  await ui('#tableExpand').click();
  await checkPhoto('LAB-0001', true);
  await checkPhoto(last, false);
  assert.doesNotMatch(await ui('#tsWideGrid').innerText(), /HIDDEN|内部编号/);
  await snap('01-首尾产品与配图');
  await ui('#tableDialog .ts-titlebar [data-ts-close]').click();
  await ui('#tableExport').click();
  assert.ok(await ui('#tsIncludeImages').isChecked());
  await ui('#tsAcknowledge').check();
  const receipt = page.waitForResponse(response => response.url() === studio.url + '/api/table/export');
  await ui('#tableExportGo').click();
  const output = await (await receipt).json();
  assert.equal(output.files?.length,1,output.error);
  const saved = new ExcelJS.Workbook();
  await saved.xlsx.readFile(output.files[0]);
  const result = saved.worksheets[0];
  assert.equal(result.rowCount,3);
  const zip = openFileZip(fixture);
  try {
    const pictures = result.getImages();
    assert.equal(pictures.length,2);
    for (const [i,key] of [1,rows+1].entries()) {
      assert.equal(result.getCell(i+2,1).value,i?last:'LAB-0001');
      assert.equal(pictures[i].range.tl.nativeRow,i+1);
      assert.ok(Buffer.from(saved.getImage(pictures[i].imageId).buffer).equals(zip.getBytes('xl/media/image'+key+'.png')));
    }
  } finally { zip.close(); }
  await ui('#tsDialogBody [data-ts-close]').click();
  await ui('#tableSheets').click();
  assert.equal(await ui('[data-ts-sheet]').count(),generated ? 3 : 2);
  assert.doesNotMatch(await ui('#tsDialogBody').innerText(), /隐藏工作表/);
  await ui('[data-ts-sheet]:checked').uncheck();
  await ui('[data-ts-sheet]').last().check();
  await snap('02-切换工作表');
  await ui('#tsReparse').click();
  await ui('#tableDialog').waitFor({ state: 'hidden' });
  assert.match(await ui('#tableTree').innerText(), /AUX-0001/);
  assert.equal(await ui('#tableRowCount').innerText(), '已选 0 款 · 3 列');
  await ui('[data-ts-row]').click();
  assert.match(await ui('#tablePreview').innerText(), /模拟支架/);
  await snap('03-配件预览');
  assert.deepEqual(actions.filter(a => a !== 'image'), [...startActions, 'export', 'reparse']);
  assert.ok(actions.includes('image'));
  assert.equal(chunks.length, count, '切换工作表不应再次传输文件');
  assert.equal(fs.statSync(fixture).mtimeMs, before.mtimeMs);
  assert.deepEqual(errors, []);
  console.log(`✓ ${before.size} 字节，${count} 个分块，${rows} 个可见产品，导入 ${elapsed} 毫秒。首尾配图、隐藏行列和换表复用通过。`);
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
  const dir = fs.realpathSync(rootDir);
  assert.equal(path.dirname(dir), parent);
  assert.ok(path.basename(dir).startsWith('wb-large-table-ui-'));
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
