import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../core/browser.mjs';
import { requireOutputRoot } from '../core/config.mjs';
import { demoFiles } from '../core/release-check.mjs';
import { startStudioServer } from '../core/studio/server.mjs';

const { values } = parseArgs({ options: { 'out-root': { type: 'string' } } });
const project = path.resolve(import.meta.dirname, '..');
const parent = fs.realpathSync(path.join(project, 'node_modules'));
const rootDir = fs.mkdtempSync(path.join(parent, '.workbench-review-'));
const outputRoot = requireOutputRoot({ rootDir, outRootOverride: values['out-root'] ?? path.join(rootDir, '测试交付') });
const errors = [];
let browser, server, url;
try {
  for (const name of ['core', 'workflows', 'packs', 'package.json', '.gitignore', 'workbench.config.example.json', ...demoFiles]) {
    fs.cpSync(path.join(project, name), path.join(rootDir, name), { recursive: true });
  }
  // Synthetic products only. The test never copies any other product folders.
  fs.mkdirSync(outputRoot, { recursive: true });
  const makeProduct = (dir, id, missing) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'spec.yaml'), JSON.stringify({
      meta: { model: 'F-' + id, title: id + ' 虚构配色样本' },
      sections: [
        { id: 'cover', type: 'hero', image: 'pair.svg', title: id + ' 桌面配色', description: '仅用于工作台回归测试' },
        { id: 'specs', type: 'spec_sheet', csv: 'specs.csv', title: '设计信息' },
      ],
    }));
    fs.writeFileSync(path.join(dir, 'specs.csv'), '分组,参数,数值\n外观,颜色,深灰\n');
    if (!missing) fs.copyFileSync(path.join(rootDir, 'products/studio-demo/images/pair.svg'), path.join(dir, 'pair.svg'));
    return dir;
  };
  const first = makeProduct(path.join(rootDir, 'products/alpha'), 'A11');
  makeProduct(path.join(rootDir, 'products/beta'), 'B12', true);
  const incoming = path.join(rootDir, '外部组');
  const extra = makeProduct(path.join(incoming, 'gamma'), 'C13');
  const spec = path.join(first, 'spec.yaml');
  const changed = path.join(extra, 'pair.svg');
  ({ server, url } = await startStudioServer({ rootDir, port: 0, autoCheck: false, fetchImpl: () => {
    errors.push('Unexpected network access');
    throw Error('offline');
  } }));
  const request = (action, body) => fetch(url + '/api/' + action, body ? {
    method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify(body),
  } : {});
  const data = async (action, body) => {
    const res = await request(action, body);
    const result = await res.json();
    assert.ok(res.ok, result.error);
    return result;
  };
  const params = { dir: first, workflowId: 'pdp-generator', template: 'catalog-clean', outRoot: outputRoot };
  const check = await data('pdp/qa', params);
  assert.ok(check.ok && check.review);
  assert.equal((await request('pdp/run', { ...params, batch: true })).status, 409);
  for (const file of ['pair.svg', 'specs.csv', 'spec.yaml']) {
    const target = path.join(first, file);
    const original = fs.readFileSync(target);
    fs.appendFileSync(target, ' ');
    const reply = await request('pdp/run', { ...params, review: check.review, batch: true });
    assert.equal(reply.status, 409, 'should catch stale ' + file);
    fs.writeFileSync(target, original);
  }
  const preview = await fetch(url + '/api/pdp/preview?sku=alpha&template=catalog-clean');
  const previewHtml = await preview.text();
  assert.match(previewHtml, /<th>颜色<\/th>/);
  assert.match(previewHtml, /<td class="num">深灰<\/td>/);
  const csv = path.join(first, 'specs.csv');
  const validRows = fs.readFileSync(csv);
  for (const ambiguous of ['型号,价格,成本\n虚构,20,10', '参数,参数项,值\n颜色,尺寸,5', '参数,数值\n颜色,']) {
    fs.writeFileSync(csv, ambiguous);
    const failed = await data('pdp/qa', params);
    assert.equal(failed.ok, false);
    assert.match(failed.errors.join(' '), /规格表/);
  }
  fs.writeFileSync(csv, validRows);
  const sample = { ...params, dir: path.join(rootDir, 'products/studio-demo') };
  assert.equal((await request('pdp/run', { ...sample, batch: true, review: (await data('pdp/qa', sample)).review })).status, 409);
  const config = await data('config-file?path=workflows/daily-content/workflow.yaml');
  const cfgFile = path.join(rootDir, config.path);
  fs.appendFileSync(cfgFile, '\n# edited\n');
  assert.equal((await request('config-file', config)).status, 409);
  assert.match(fs.readFileSync(cfgFile, 'utf8'), /edited/);
  browser = await chromium.launch({ executablePath: requireLocalBrowser(), headless: true });
  const page = await browser.newPage({ viewport: { width: 1366, height: 810 } });
  page.setDefaultTimeout(9000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.type() === 'beforeunload' ? d.accept() : d.dismiss());
  let runs = 0;
  await page.context().route('**/*', r => {
    const loc = new URL(r.request().url());
    if (loc.origin !== url || loc.pathname === '/api/daily/submit') { errors.push('unwanted request'); return r.abort(); }
    if (loc.pathname === '/api/pdp/run') runs++;
    return r.continue();
  });
  const sel = s => page.locator(s);
  const click = s => sel(s).click();
  const fill = (s, txt) => sel(s).fill(txt);
  const quick = async name => {
    await page.keyboard.press('Control+k');
    await fill('#quickInput', name);
    await sel('#quickResults [role=option]').first().waitFor();
    await page.keyboard.press('Enter');
    await sel('#quickDialog').waitFor({ state: 'hidden' });
  };
  await page.goto(url);
  await page.waitForFunction(() => document.getElementById('skuSelect').options.length === 3);
  await quick('F-A11');
  assert.equal(await sel('#skuSelect').inputValue(), 'alpha');
  await click('[data-subtab=editor]');
  await page.waitForFunction(() => document.querySelector('#edHeroTitle').value.includes('A11'));
  await fill('#edHeroTitle', '编辑中的内容');
  await sel('#skuSelect').selectOption('beta');
  assert.equal(await sel('#skuSelect').inputValue(), 'alpha');
  const replacement = fs.readFileSync(spec, 'utf8').replace('A11 桌面配色', 'A11 桌面音箱 · 深灰配色');
  fs.writeFileSync(spec, replacement);
  const saved = page.waitForResponse(r => r.url().endsWith('/api/pdp/save-spec'));
  await click('#btnSaveSpecForm');
  assert.equal((await saved).status(), 409);
  assert.equal(await sel('#edHeroTitle').inputValue(), '编辑中的内容');
  assert.equal(fs.readFileSync(spec, 'utf8'), replacement);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#skuSelect').options.length === 3);
  await click('[data-view=workflows]');
  await sel('#fileEditorTextarea:not([readonly])').waitFor();
  await fill('#fileEditorTextarea', '# retain my edits');
  await click('[data-view=settings]');
  await fill('#aiTextModel', '仅测试未保存的输入');
  await click('[data-view=pdp]');
  await click('#editOutput');
  await sel('#themeSelect').selectOption('studio-silver');
  await sel('#widthSelect').selectOption('990');
  await sel('#flyerOutputs input[value=jpg]').uncheck();
  await fill('#maxSliceInput', '1200');
  await click('#btnSaveRenderDefaults');
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('已保存本机默认'));
  assert.equal(await sel('#fileEditorTextarea').inputValue(), '# retain my edits');
  assert.equal(await sel('#aiTextModel').inputValue(), '仅测试未保存的输入');
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#widthSelect').value === '990');
  assert.equal(await sel('#flyerOutputs input[value=png]').isChecked(), true);
  assert.equal(await sel('#flyerOutputs input[value=jpg]').isChecked(), false);
  for (const [id, v] of Object.entries({ themeSelect: 'studio-silver', maxSliceInput: '1200' })) {
    assert.equal(await sel('#' + id).inputValue(), v);
  }
  await quick('检索原文');
  await sel('[data-kb-pane=search]').waitFor();
  await quick('从知识库选取参数');
  await sel('#tableKnowledge').waitFor();
  // The browser dispatches close asynchronously, sometimes after reopening.
  await page.evaluate(() => {
    const trigger = document.querySelector('#quickOpen');
    trigger.click();
    document.querySelector('#quickDialog').close();
    trigger.click();
  });
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.ok(await sel('#quickResults [role=option]').count() > 0);
  await page.keyboard.press('Escape');
  await quick('批量质检');
  await click('#batchSources');
  await sel('#fpQuickList button').first().waitFor();
  await fill('#fpPathInput', incoming);
  await click('#fpConfirmBtn');
  await sel('#batchDialog[open]').waitFor();
  assert.equal(await sel('#batchList label input:checked').count(), 0);
  assert.equal(await sel('#batchList label').count(), 3);
  await click('#batchSelect');
  await fill('#batchFilter', 'alpha');
  assert.match(await sel('#batchCount').innerText(), /2 款被筛选隐藏/);
  await click('#batchNext');
  await sel('#batchWarning:visible').waitFor();
  assert.match(await sel('#batchCount').innerText(), /可生成 2 款.*跳过 1 款/);
  await sel('#batchAck').check();
  assert.ok(await sel('#batchNext').isDisabled());
  assert.equal(runs, 0);
  await click('#batchChoose');
  await sel('#fpQuickList button').first().waitFor();
  await fill('#fpPathInput', outputRoot);
  await click('#fpConfirmBtn');
  await click('#batchNext');
  await sel('#batchWarning:visible').waitFor();
  assert.ok(await sel('#batchNext').isDisabled());
  await sel('#batchAck').check();
  assert.ok(await sel('#batchNext').isEnabled());
  fs.appendFileSync(changed, ' ');
  if (!values['out-root']) fs.appendFileSync(spec, ' ');
  await click('#batchNext');
  await sel('#batchNext').getByText('完成', { exact: true }).waitFor({ timeout: 40000 });
  assert.equal(runs, 2);
  assert.match(await sel('#batchList').innerText(), /已变化/);
  const entries = (await data('state')).recentExports;
  assert.equal(entries.length, values['out-root'] ? 1 : 0);
  if (entries.length) {
    assert.equal(entries[0].skuLabel, 'alpha');
    assert.ok(entries[0].outDir.startsWith(outputRoot + path.sep));
    assert.equal(entries[0].sliceReport[0].width, 1980);
    assert.match(fs.readFileSync(entries[0].htmlPath, 'utf8'), /<td class="num">深灰<\/td>/);
    console.log('验收样图', entries[0].outDir);
  }
  await click('#batchNext');
  await data('paths/set', { outputRoot });
  const { draftSpace } = await data('daily/state');
  await data('daily/save-draft', { platform: 'sohu', draftSpace, revision: '',
    article: { platform: 'sohu', title: '临时续写', body: '虚构桌面外观稿' } });
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#skuSelect').options.length === 3);
  await quick('续写搜狐');
  await page.waitForFunction(() => document.querySelector('#dailyBody').value === '虚构桌面外观稿');
  await page.setViewportSize({ width: 398, height: 820 });
  await click('#quickOpen');
  assert.ok(await sel('#quickDialog').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  assert.deepEqual(errors, []);
  console.log('✓ 工作台查找、跨模块跳转、保存冲突、导出偏好、混合批次、变更拦截与续写通过。');
} finally {
  if (browser) await browser.close();
  if (server) { server.closeAllConnections(); server.close(); }
  const checked = fs.realpathSync(rootDir);
  assert.equal(path.dirname(checked), parent);
  assert.ok(path.basename(checked).startsWith('.workbench-review-'));
  fs.rmSync(checked, { recursive: true, force: true, maxRetries: 3 });
}
