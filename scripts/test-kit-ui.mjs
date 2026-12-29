// Use only the bundled fictional demo and a throwaway Studio workspace.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../core/browser.mjs';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { demoFiles } from '../core/release-check.mjs';
import { startStudioServer } from '../core/studio/server.mjs';

const { values } = parseArgs({ options: { 'out-root': { type: 'string' } } });
const source = path.resolve(import.meta.dirname, '..');
const parent = fs.realpathSync(path.join(source, 'node_modules'));
const rootDir = fs.mkdtempSync(path.join(parent, '.workbench-kit-ui-'));
let browser, server, url, confirmClear = false;
const requests = [], errors = [];
try {
  const out = requireOutputRoot({ rootDir, outRootOverride: values['out-root'] ?? path.join(rootDir, 'test') });
  fs.mkdirSync(out, { recursive: true });
  const outputRoot = fs.mkdtempSync(path.join(out, '搭配面板-'));
  if (values['out-root']) console.log('套装界面截图', outputRoot);
  for (const file of ['core', 'workflows', 'packs', 'package.json', '.gitignore', 'workbench.config.example.json', ...demoFiles]) {
    fs.cpSync(path.join(source, file), path.join(rootDir, file), { recursive: true });
  }
  ({ server, url } = await startStudioServer({ rootDir, port: 0, autoCheck: false }));
  const config = async () => (await (await fetch(url + '/api/state')).json()).config;
  browser = await chromium.launch({ executablePath: requireLocalBrowser(), headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => confirmClear && dialog.message().startsWith('清除本工作空间') ? dialog.accept() : dialog.dismiss());
  await page.route('**/*', route => {
    const req = route.request();
    const { origin, pathname } = new URL(req.url());
    if (origin !== url) { errors.push('Unexpected outbound request'); return route.abort(); }
    if (req.method() === 'POST' && pathname.startsWith('/api/pdp/')) {
      requests.push({ pathname, body: req.postDataJSON() });
      if (!['/api/pdp/ecommerce-brief', '/api/pdp/mcp-design'].includes(pathname)) {
        errors.push('Unexpected operation ' + pathname);
        return route.abort();
      }
    }
    return route.continue();
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } } });
  });
  const el = selector => page.locator(selector);
  const click = selector => el(selector).click();
  const choose = (id, value) => el(id).selectOption(value);
  const row = index => el('#kitMembers .kit-member').nth(index);
  const model = index => row(index).locator('input[type=text]');
  const quantity = index => row(index).locator('input[type=number]');
  const writes = () => requests.filter(r => r.pathname.endsWith('/ecommerce-brief'));
  const status = state => el('#kitStatus[data-state=' + state + ']').waitFor();
  const enter = async () => {
    await page.goto(url);
    await page.waitForFunction(() => window.workbenchReady);
    await click('[data-view=ecom]');
  };
  const screenshot = async (width, name) => {
    await page.setViewportSize({ width, height: 960 });
    await el('#mcpShopBrief').evaluate(n => n.scrollIntoView({ block: 'start' }));
    for (const selector of ['#brandPane', '#mcpShopBrief', '#kitBrief', '.kit-range']) {
      assert.ok(await el(selector).evaluate(n => n.scrollWidth <= n.clientWidth + 1), selector + ' 溢出 ' + width);
    }
    if (values['out-root']) {
      await el('#toast').waitFor({ state: 'hidden' });
      await el(width <= 740 ? '#mcpShopBrief' : '#view-pdp').screenshot({ path: path.join(outputRoot, name + '.png') });
    }
  };
  const save = async expected => {
    const before = writes().length;
    await click('#kitSave');
    await status('saved');
    const state = await config();
    assert.equal(writes().length, before + 1);
    assert.deepEqual(writes().at(-1).body, { outputId: state.outputId, brief: expected });
    assert.deepEqual(state.ecommerceBrief, expected);
    assert.ok(await el('#kitSave').isDisabled());
  };

  await enter();
  assert.ok(await el('#mcpShopBrief').isHidden());
  await click('#externalMode');
  assert.ok(await el('[name=mcpShopMode][value=saved]').isChecked());
  await click('#mcpShopKit');
  assert.ok(await el('#kitLocks').isHidden() && await el('#mcpShopDetails').isHidden());
  const requirements = '小型会议室使用，优先同系列。主图先展示整套设备，再分别介绍。';
  await el('#kitRequirements').fill(requirements);
  await status('draft');
  await click('#kitSave');
  await click('#fpClose');
  await status('draft');
  assert.equal(writes().length, 0);
  assert.equal((await config()).ecommerceBrief, null);
  // Changing the default output refreshes /api/state and must leave the local draft alone.
  await click('#mcpDesignAction');
  await el('#fpQuickList button').first().waitFor();
  await el('#fpPathInput').fill(outputRoot);
  await click('#fpConfirmBtn');
  await el('#mcpSyncState[data-state=idle]').waitFor();
  assert.equal(await el('#kitRequirements').inputValue(), requirements);
  await click('#templateGrid [data-template=ecom-clean-light]');
  await el('#mcpSyncState[data-state=ready]').waitFor();
  const selections = (await config()).mcpDesigns;
  assert.equal(selections['ecommerce-detail'].template, 'ecom-clean-light');
  assert.equal(writes().length, 0);
  assert.ok(requests.every(r => !JSON.stringify(r.body).includes(requirements)));
  await click('#copyAiDesign');
  assert.equal(await page.evaluate(() => window.copied), undefined);
  const auto = { mode: 'auto', requirements, members: [], target: 'both', count: 6 };
  await save(auto);
  await screenshot(1366, '自动选品');

  await choose('#kitMode', 'partial');
  await model(0).fill('SP-D228');
  await quantity(0).fill('100');
  await click('#kitSave');
  assert.match(await el('#kitError').innerText(), /99/);
  await quantity(0).fill('2');
  await click('#kitAdd');
  await model(1).fill('sp-d228');
  await click('#kitSave');
  assert.match(await el('#kitError').innerText(), /重复/);
  await row(1).locator('button').click();
  await choose('#kitTarget', 'main');
  await choose('#kitCount', '20');
  await click('#mcpShopAuto');
  assert.equal(await el('#mcpShopCount').inputValue(), '6');
  await click('#mcpShopKit');
  await click('[data-view=pdp]');
  assert.ok(await el('#kitBrief').isHidden());
  await click('[data-view=ecom]');
  await click('#localMode');
  assert.ok(await el('#kitBrief').isHidden());
  await click('#externalMode');
  await status('draft');
  assert.equal(await model(0).inputValue(), 'SP-D228');
  assert.deepEqual((await config()).ecommerceBrief, auto);
  const partial = { ...auto, mode: 'partial', members: [{ model: 'SP-D228', quantity: 2 }], target: 'main', count: 20 };
  await save(partial);
  await enter();
  await status('saved');
  assert.equal(await el('#kitMode').inputValue(), 'partial');
  assert.equal(await el('#kitTarget').inputValue(), 'main');
  assert.equal(await el('#kitCount').inputValue(), '20');
  assert.equal(await quantity(0).inputValue(), '2');
  assert.equal(await el('#kitRequirements').inputValue(), requirements);
  await screenshot(1024, '部分指定');
  await click('#copyAiDesign');
  const text = await page.evaluate(() => window.copied);
  assert.match(text, /workbench_status.*ecommerceBrief.*renderSelections.*workbench_catalog_ecommerce.*transient.*workbench_compose_ecommerce.*sourceId.*workbench_design_ecommerce.*designId.*workbench_qa_check.*workbench_run_ecommerce/s);
  assert.ok(text.includes((await config()).outputId));
  assert.match(text,/sceneBackgrounds.*workbench_attach_ecommerce_scenes/s);
  for (const value of [requirements, 'SP-D228', 'studio-demo', rootDir, outputRoot, 'data:image', 'apiKey']) assert.ok(!text.includes(value));

  await choose('#kitMode', 'fixed');
  await click('#kitAdd');
  await model(1).fill('AMP-X12');
  await choose('#kitTarget', 'detail');
  assert.ok(await el('#kitCount').isHidden());
  const fixed = { ...partial, mode: 'fixed', members: [...partial.members, { model: 'AMP-X12', quantity: 1 }], target: 'detail' };
  await save(fixed);
  await screenshot(1440, '全部指定');
  await screenshot(390, '窄屏清单');
  for (let i = 2; i < 8; i++) await click('#kitAdd');
  assert.ok(await el('#kitAdd').isDisabled());
  await choose('#kitMode', 'partial');
  await click('#kitSave');
  assert.match(await el('#kitError').innerText(), /7 款/);
  await click('#kitReset');
  await el('#kitRequirements').fill('https://example.invalid/');
  await click('#kitSave');
  await status('error');
  assert.match(await el('#kitError').innerText(), /网址/);
  assert.deepEqual((await config()).ecommerceBrief, fixed);
  await click('#kitReset');
  await choose('#kitMode', 'auto');
  await save({ ...auto, target: 'detail', count: 20 });
  await click('#kitClear');
  assert.equal((await config()).ecommerceBrief.mode, 'auto');
  confirmClear = true;
  await click('#kitClear');
  await status('idle');
  assert.equal(writes().at(-1).body.brief, null);
  assert.equal((await config()).ecommerceBrief, null);
  assert.deepEqual((await config()).mcpDesigns, selections);

  // Invalid legacy settings are never echoed into the form and can be removed.
  saveWorkbenchConfig(rootDir, { ecommerceBrief: { mode: 'bad', requirements: 'hidden-value' } });
  await enter();
  await status('error');
  assert.equal(await el('#kitRequirements').inputValue(), '');
  await click('#kitClear');
  await status('idle');
  await enter();
  assert.ok(await el('[name=mcpShopMode][value=saved]').isChecked());
  assert.deepEqual(errors, []);
  console.log('✓ 多产品搭配三种方式、数量和范围、草稿与版式隔离、显式共享、清除、回读和指令隐私通过。');
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  if (path.dirname(fs.realpathSync(rootDir)) === parent && path.basename(rootDir).startsWith('.workbench-kit-ui-')) {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
}
