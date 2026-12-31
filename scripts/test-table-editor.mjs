import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import ExcelJS from 'exceljs';
import { requireLocalBrowser } from '../core/browser.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { startStudioServer } from '../core/studio/server.mjs';
import { speaker } from './fixture-large-table.mjs';

const { values } = parseArgs({ options: { 'out-root': { type: 'string' } } });
const appRoot = path.resolve(import.meta.dirname, '..');
const parent = fs.realpathSync(os.tmpdir());
const tmp = fs.mkdtempSync(path.join(parent, 'pmw-table-editor-'));
let server, browser, shots;
try {
  const rootDir = prepareDesktopWorkspace({ appRoot, workspace: path.join(tmp, 'workspace') });
  const outputRoot = requireOutputRoot({ rootDir, outRootOverride: path.join(tmp, 'output') });
  saveWorkbenchConfig(rootDir, { paths: { outputRoot } });
  if (values['out-root']) {
    const out = requireOutputRoot({ rootDir, outRootOverride: values['out-root'] });
    fs.mkdirSync(out, { recursive: true });
    shots = fs.mkdtempSync(path.join(out, 'editor-'));
    console.log(shots);
  }
  const file = path.join(tmp, '模拟设备报价.xlsx');
  const book = new ExcelJS.Workbook();
  const tab = book.addWorksheet('会议音箱');
  tab.addRows([
    ['型号', '产品名称', '产品参数', '净重', '备注', '产品图片', '市场报价'],
    ['LAB-100', '原始名称', '双分频', 4, '', '', 1380],
    ['LAB-200', '壁挂音箱', '全频', 4, '', '', 1590],
  ]);
  const png = speaker('#285a88');
  const id = book.addImage({ buffer: png, extension: 'png' });
  tab.addImage(id, { tl: { row: 1, col: 5 }, ext: { width: 120, height: 80 } });
  await book.xlsx.writeFile(file);
  const original = fs.readFileSync(file);

  const desktopSession = randomBytes(32).toString('hex');
  const errors = [], posts = [];
  const studio = await startStudioServer({ rootDir, port: 0, autoCheck: false, desktopSession,
    fetchImpl: () => { errors.push('Unexpected network request'); throw Error('offline'); } });
  server = studio.server;
  browser = await chromium.launch({ executablePath: requireLocalBrowser(), headless: true,
    args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'] });
  const page = await browser.newPage({ viewport: { width: 1580, height: 900 } });
  page.setDefaultTimeout(10000);
  page.on('pageerror', e => errors.push(e.message));
  let accept = true;
  page.on('dialog', d => accept ? d.accept() : d.dismiss());
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => { window.copied = value; } } });
  });
  await page.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== studio.url) return route.abort();
    if (req.method() === 'POST' && url.pathname.startsWith('/api/table/')) posts.push(url.pathname);
    return route.continue({ headers: { ...req.headers(), 'x-pmw-session': desktopSession } });
  });
  const ui = selector => page.locator(selector);
  const click = selector => ui(selector).click();
  const shot = async (name, selector) => {
    if (shots) await ui(selector).screenshot({ path: path.join(shots, name + '.png'), animations: 'disabled' });
  };
  const edit = '[data-ts-edit-row][data-ts-edit-col]';
  const cell = (row, col, grid = '#tablePreview') => ui(grid + ' tbody tr').nth(row).locator('td' + edit).nth(col);
  const input = ui('#tsCellValue');
  const apply = async (target, value) => {
    await target.click();
    await input.fill(value);
    await click('#tsCellSave');
  };
  const close = () => click('#tableDialog .ts-titlebar [data-ts-close]');
  const response = action => page.waitForResponse(r => r.url() === studio.url + '/api/table/' + action);
  await page.goto(studio.url);
  await page.waitForFunction(() => window.workbenchReady);
  await click('[data-view=table]');
  await ui('#tableFile').setInputFiles(file);
  await ui('#tableDesk:visible, #tableStatus[data-tone=err]:visible').first().waitFor();
  assert.ok(await ui('#tableDesk').isVisible(), await ui('#tableStatus').textContent());
  await click('#tableSelectAll');
  const first = cell(0, 1);
  const note = cell(0, 4);
  const edited = ui('#tablePreview .ts-edited');
  assert.equal(await first.textContent(), '原始名称');
  const changesBefore = posts.length;
  await ui('#tableShowLevels').check();
  await ui('[data-ts-column=sourceSheet]').check();
  assert.equal(await ui('#tablePreview tbody tr').first().locator('td').count(), 8);
  assert.equal(await ui('#tablePreview tbody tr').first().locator('td' + edit).count(), 6);
  assert.equal(await ui('[data-ts-edit-col=sourceSheet]').count(), 0);
  await ui('[data-ts-column=sourceSheet]').uncheck();
  await ui('#tableShowLevels').uncheck();

  await first.press('F2');
  await input.fill('多'.repeat(32768));
  assert.ok(await ui('#tsCellSave').isDisabled());
  await input.fill('取消草稿');
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  assert.ok(await input.isVisible(), '输入法组词时回车不能提前提交');
  await input.press('Escape');
  await first.click();
  assert.equal(await input.inputValue(), '原始名称');
  await click('#tsCellCancel');
  await first.click();
  await input.fill('桌面会议音箱');
  // Simulate a delayed table state response repainting the preview during editing.
  await ui('#tablePreview table').evaluate(el => el.replaceWith(el.cloneNode(true)));
  await input.press('Tab');
  assert.equal(await input.inputValue(), '双分频');
  await input.fill('额定功率 60 W（8 Ω）');
  await input.press('End');
  await input.press('Shift+Enter');
  await input.pressSequentially('55 Hz - 18 kHz');
  const spec = '额定功率 60 W（8 Ω）\n55 Hz - 18 kHz';
  assert.equal(await input.inputValue(), spec);
  await shot('01-修改参数', '#tsCellEditor');
  await input.press('Enter');
  assert.equal(await edited.count(), 2);
  assert.equal(await cell(0, 2).textContent(), spec);
  await click('#tableUndo');
  assert.equal(await cell(0, 2).textContent(), '双分频');
  await click('#tableRedo');
  assert.equal(await cell(0, 2).textContent(), spec);
  await first.click();
  await click('#tsCellRevert');
  assert.equal(await first.textContent(), '原始名称');
  await click('#tableUndo');
  assert.equal(await first.textContent(), '桌面会议音箱');

  // Filtering uses the edited value, while product details still show the source.
  await ui('#tableHideEmpty').check();
  const cols = () => ui('#tablePreview thead').innerText();
  assert.doesNotMatch(await cols(), /备注/);
  await ui('#tableHideEmpty').uncheck();
  await apply(note, '模拟补充说明');
  await ui('#tableHideEmpty').check();
  assert.match(await cols(), /备注/);
  await apply(note, '');
  assert.doesNotMatch(await cols(), /备注/);
  await ui('#tableHideEmpty').uncheck();
  await ui('[data-ts-detail]').first().click();
  const details = await ui('#tsDialogBody').innerText();
  assert.match(details, /原始名称/);
  assert.doesNotMatch(details, /桌面会议音箱/);
  await close();
  await click('#tableCompare');
  await ui('#tableDifferences').check();
  assert.doesNotMatch(await ui('#tablePreview tbody').innerText(), /净重/);
  await ui('#tableDifferences').uncheck();
  const weights = ui('#tablePreview tbody tr').filter({ hasText: '净重' });
  await apply(weights.locator('td' + edit).last(), '4.5');
  await ui('#tableDifferences').check();
  assert.match(await weights.innerText(), /4\.5/);
  await ui('#tableDifferences').uncheck();
  await apply(ui('#tablePreview thead ' + edit).last(), 'LAB-200A');
  await shot('02-对比表', '#tsPreviewPanel');
  await click('#tableNormal');
  assert.equal(await cell(1, 0).textContent(), 'LAB-200A');
  assert.equal(await cell(1, 3).textContent(), '4.5');

  await click('#tableExpand');
  await apply(cell(0, 4, '#tsWideGrid'), '适用中小会议室');
  await apply(cell(1, 2, '#tsWideGrid'), '');
  await click('#tsWideUndo');
  assert.equal(await cell(1, 2, '#tsWideGrid').textContent(), '全频');
  await click('#tsWideRedo');
  assert.equal(await cell(1, 2, '#tsWideGrid').textContent(), '');
  await shot('03-放大编辑', '#tableDialog');
  await close();
  assert.equal(await note.textContent(), '适用中小会议室');
  assert.equal(await cell(1, 2).textContent(), '');
  await shot('04-成表预览', '#tsPreviewPanel');
  const reset = '#tsPreviewPanel [data-ts-clear-edits]';
  accept = false;
  await click(reset);
  assert.equal(await edited.count(), 6);
  accept = true;
  await click(reset);
  assert.equal(await edited.count(), 0);
  assert.equal(await first.textContent(), '原始名称');
  await click('#tableUndo');
  assert.equal(await edited.count(), 6);
  assert.equal(await note.textContent(), '适用中小会议室');

  // Only edited cells still in the result should reach copy/export.
  const literal = '=1+2 <strong>纯文字</strong>';
  await apply(note, literal);
  assert.equal(await note.locator('strong').count(), 0);
  assert.equal(await note.textContent(), literal);
  const prices = ui('#tableColumns .ts-column').filter({ hasText: '市场报价' }).locator('input');
  await prices.check();
  await apply(cell(0, 6), '内部专用');
  await prices.uncheck();
  const second = ui('#tableTree [data-ts-row]').nth(1);
  await second.uncheck();
  assert.equal(posts.length, changesBefore, '单元格编辑只在本机页面进行');
  const copied = response('copy');
  await click('#tableCopy');
  const copy = await copied;
  const changes = copy.request().postDataJSON().edits;
  assert.equal(changes.length, 3);
  assert.ok(changes.every(c => c.rowId === changes[0].rowId));
  await page.waitForFunction(() => typeof window.copied === 'string');
  const text = await page.evaluate(() => window.copied);
  assert.match(text, /桌面会议音箱/);
  assert.match(text, /'=1\+2 <strong>纯文字<\/strong>/);
  assert.doesNotMatch(text, /内部专用|LAB-200|原始名称/);
  await second.check();
  await click('#tableExport');
  await ui('#tsAcknowledge').check();
  const exported = response('export');
  await click('#tableExportGo');
  const result = await exported;
  const edits = result.request().postDataJSON().edits;
  assert.equal(edits.length, 6);
  assert.ok(edits.some(e => e.value === '') && !edits.some(e => e.value === '内部专用'));
  const receipt = await result.json();
  assert.ok(receipt.files?.length, receipt.error);
  const output = new ExcelJS.Workbook();
  await output.xlsx.readFile(receipt.files[0]);
  const sheet = output.worksheets[0];
  assert.deepEqual(sheet.getRow(2).values.slice(1, 6), ['LAB-100', '桌面会议音箱', spec, 4, literal]);
  assert.equal(sheet.getCell('A3').value, 'LAB-200A');
  assert.equal(sheet.getCell('C3').text, '');
  assert.equal(sheet.getCell('D3').value, '4.5');
  assert.equal(sheet.getImages().length, 1);
  assert.ok(Buffer.from(output.getImage(sheet.getImages()[0].imageId).buffer).equals(png));
  assert.ok(original.equals(fs.readFileSync(file)), '原始 Excel 不得被改写');
  assert.deepEqual(errors, []);
  console.log('✓ 成表修改、补填、清空、撤销重做、字段过滤、对比、放大、复制与 Excel 导出保真');
} finally {
  await browser?.close();
  server?.close();
  if (path.dirname(fs.realpathSync(tmp)) === parent && path.basename(tmp).startsWith('pmw-table-editor-')) {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
