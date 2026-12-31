// Exercise only synthetic inputs in an isolated workspace. --out-root retains
// the UI screenshots and actually exports both types of detail page.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../core/browser.mjs';
import { loadWorkbenchConfig, requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { demoFiles } from '../core/release-check.mjs';
import { startStudioServer } from '../core/studio/server.mjs';
import { fitProductImages, imageFitSettings } from '../workflows/pdp-generator/image-fit.mjs';

const { values } = parseArgs({ options: { 'out-root': { type: 'string' } } });
const source = path.resolve(import.meta.dirname, '..');
const parent = fs.realpathSync(path.join(source, 'node_modules'));
const rootDir = fs.mkdtempSync(path.join(parent, '.workbench-brand-'));
const sku = 'S-02';
const dir = path.join(rootDir, 'products', sku);
const png = canvas => canvas.toBuffer('image/png');
// A shared SKU may still carry notes from an earlier AI draft or local edit.
const imageNote = '配色以实物为准。';
const usageText = '会议、教学等场合';
const specNote = '不同批次请核对铭牌。';
const footer = '* 本彩页技术参数整理自产品资料，仅用于虚构样品测试。';
const allExtras = 'usage,notes,footer';
const localExtras = 'usage,notes';
const mcpExtras = 'usage,footer';

function assertPageNotes(html, extras) {
  const body = html.slice(html.indexOf('<body'));
  assert.ok(body.includes('样品编号') && body.includes('琥珀色 / 深灰色'), '应保留参数表及实际内容');
  const enabled = new Set(extras.split(','));
  for (const [key, text] of [['usage', usageText], ['notes', imageNote], ['notes', specNote],
    ['footer', footer], ['footer', 'class="pdp-footer"']]) {
    assert.equal(body.includes(text), enabled.has(key), extras + ' 下字段显示错误 ' + text);
  }
  if (!enabled.has('notes') && !enabled.has('usage')) assert.ok(!body.includes('class="table-footnote"'));
}

function mark(color) {
  const canvas = createCanvas(520, 120);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = color;
  [38, 80, 110, 64, 28].forEach((height, i) => ctx.fillRect(8 + i * 19, (120 - height) / 2, 12, height));
  ctx.font = 'bold 70px Arial';
  ctx.fillText('DEMO LAB', 124, 84);
  return png(canvas);
}

async function fixture() {
  fs.mkdirSync(dir);
  // The two original demo speakers on transparent and white backgrounds,
  // deliberately small and off centre, as in a padded spreadsheet photo.
  const scene = fs.readFileSync(path.join(rootDir, 'products/studio-demo/images/pair.svg'), 'utf8');
  const shapes = scene.slice(0, scene.indexOf('</defs>') + 7) + scene.slice(scene.indexOf('<g transform="translate('));
  const pair = await loadImage(Buffer.from(shapes));
  const canvas = createCanvas(2600, 1800);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(pair, 460, 300, 1440, 900);
  fs.writeFileSync(path.join(dir, 'pair.png'), png(canvas));
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  fs.writeFileSync(path.join(dir, 'white.png'), png(canvas));
  const room = await loadImage(Buffer.from(scene));
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(room, 0, 0, canvas.width, canvas.height);
  fs.writeFileSync(path.join(dir, 'room.jpg'), canvas.toBuffer('image/jpeg'));
  const spec = {
    meta: { title: '桌面音箱', brand: '虚构品牌', model: sku, footer },
    sections: [
      { type: 'hero', tag: '虚构样品', title: '一对桌面音箱', model: sku, image: 'white.png', image_fit: 'contain' },
      { type: 'highlights', title: '两种配色', items: [{ title: '琥珀色与深灰色', image: 'pair.png' }] },
      { type: 'gallery_story', title: '桌面搭配', image: 'room.jpg' },
      { type: 'image_table', title: '配色组合', footnote: imageNote, rows: [{ 产品图: 'white.png', 型号: sku, 颜色: '双色' }] },
      { type: 'io_diagram', title: '示意图位置测试', image: 'pair.png', ports: [{ num: 1, x: 36.7, y: 46, name: '左侧音箱' }] },
      { type: 'spec_sheet', title: '样品资料', footnote: '* 适用：' + usageText + '。' + specNote, groups: [{ title: '展示信息', rows: [
        { label: '样品编号', value: sku }, { label: '配色组合', value: '琥珀色 / 深灰色' },
      ] }] },
    ],
  };
  fs.writeFileSync(path.join(dir, 'spec.yaml'), JSON.stringify(spec));
}

// Compare real painted pixels, not just the presence of an object-view-box rule.
async function comparePhoto(logo, outputRoot) {
  const preview = await browser.newPage({ viewport: { width: 750, height: 1050 } });
  const samples = [];
  for (const imageFit of ['template', 'auto']) {
    const params = new URLSearchParams({ sku, template: 'catalog-clean', logo, logoPosition: 'right', logoSize: 'small', imageFit });
    await preview.goto(url + '/api/pdp/preview?' + params);
    const stage = await loadImage(await preview.locator('.hero-stage img').screenshot());
    const ctx = createCanvas(stage.width, stage.height).getContext('2d');
    ctx.drawImage(stage, 0, 0);
    const row = ctx.getImageData(0, Math.floor(stage.height / 2), stage.width, 1).data;
    const isWhite = x => row[4*x] > 230 && row[4*x+1] > 230 && row[4*x+2] > 230;
    const edge = direction => {
      let white = false;
      for (let i = 0; i < stage.width; i++) {
        const x = direction === 1 ? i : stage.width - 1 - i;
        if (isWhite(x)) white = true;
        else if (white && row[4*x] < 160) return x;
      }
      throw Error('No visible speaker edges');
    };
    const width = edge(-1) - edge(1) + 1;
    const hero = await preview.locator('.pdp-section--hero').screenshot();
    samples.push({ width, hero, title: imageFit === 'auto' ? '智能贴合' : '沿用模板' });
  }
  assert.ok(samples[1].width > samples[0].width * 2 && samples[1].width < 670);
  console.log('同宽画布，音箱在图片中线的跨度', samples[0].width, '→', samples[1].width, 'px');
  if (values['out-root']) {
    await preview.setViewportSize({ width: 1260, height: 760 });
    await preview.setContent(`<html lang="zh-CN"><style>
      body { margin:0; background:#edf1f7; color:#15274f; font:18px "Microsoft YaHei"; }
      main { display:grid; grid-template-columns:1fr 1fr; padding:24px; gap:24px; }
      article { background:white; border-radius:15px; overflow:hidden; }
      header { display:flex; justify-content:space-between; align-items:center; padding:18px 24px; }
      b { font-size:23px; } span { color:#425c83; } img { width:100%; display:block; }
      article:last-child header { background:#1949c6; color:white; } article:last-child span { color:#eef3ff; }
    </style><main>${samples.map(s => `<article><header><b>${s.title}</b><span>图中主体横跨 ${s.width} px</span></header>
      <img src="data:image/png;base64,${s.hero.toString('base64')}"></article>`).join('')}</main></html>`);
    await preview.locator('main').screenshot({ path: path.join(outputRoot, '主图适配对比.png') });
  }
  await preview.close();
}

let browser, server, url, mcp;
try {
  for (const name of ['core', 'workflows', 'packs', 'package.json', '.gitignore', 'workbench.config.example.json', ...demoFiles]) {
    fs.cpSync(path.join(source, name), path.join(rootDir, name), { recursive: true });
  }
  const out = requireOutputRoot({ rootDir, outRootOverride: values['out-root'] ?? path.join(rootDir, 'test') });
  fs.mkdirSync(out, { recursive: true });
  const outputRoot = fs.mkdtempSync(path.join(out, '模板验收-'));
  if (values['out-root']) console.log('界面和出图验收目录', outputRoot);
  await fixture();
  const original = fs.readFileSync(path.join(dir, 'white.png'));
  const spec = fs.readFileSync(path.join(dir, 'spec.yaml'));
  const fits = await fitProductImages(dir, ['white.png', 'pair.png', 'room.jpg'], imageFitSettings({}));
  assert.deepEqual([...fits.keys()], ['white.png', 'pair.png']);
  assert.equal(fits.get('pair.png').transparent, true);
  assert.equal(fits.get('white.png').transparent, false);
  assert.throws(() => imageFitSettings({ productImages: { targetFill: 150 } }));
  assert.throws(() => imageFitSettings({}, 'arbitrary'));
  ({ server, url } = await startStudioServer({ rootDir, port: 0, autoCheck: false }));
  const request = (action, body) => fetch(url + '/api/pdp/' + action, body ? {
    method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify(body),
  } : {});
  const post = async (action, body) => {
    const response = await request(action, body);
    const data = await response.json();
    assert.ok(response.ok, data.error);
    return data;
  };
  const file = { name: '测试标识.png', mimeType: 'image/png', buffer: mark('#163796') };
  // Launch as a third-party client would, with an unrelated current directory.
  const client = path.join(rootDir, 'AI 客户端 # 空目录');
  fs.mkdirSync(client);
  // Keep this connection open across UI edits, output changes and page reloads.
  const env = { ...process.env };
  delete env.PMW_DESKTOP_WORKSPACE;
  mcp = spawn(process.execPath, [path.join(rootDir, 'core/mcp/server.mjs')],
    { cwd: client, windowsHide: true, env, stdio: ['pipe', 'pipe', 'inherit'] });
  const replies = createInterface({ input: mcp.stdout })[Symbol.asyncIterator]();
  let callId = 0;
  const rpc = async (name, args = {}, error = false) => {
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++callId, method: 'tools/call',
      params: { name, arguments: args } }) + '\n');
    const { result, id } = JSON.parse((await replies.next()).value);
    assert.equal(id, callId);
    const data = JSON.parse(result.content[0].text);
    assert.equal(result.isError, error, data.error || name);
    return data;
  };
  assert.equal((await rpc('workbench_run_pdp', { sku, outRoot: client }, true)).code, 'OUTPUT_PATH_REQUIRED');
  assert.equal((await rpc('workbench_status')).outputRoot, null);
  await rpc('workbench_set_output_root', { outputRoot: '.' }, true);
  await rpc('workbench_set_output_root', {}, true);
  const pdpId = 'pdp-generator', ecomId = 'ecommerce-detail';
  for (const workflow of [pdpId, ecomId]) {
    const response = await request('preview?' + new URLSearchParams({ workflow, sku }));
    assert.equal(response.status, 200);
    assertPageNotes(await response.text(), workflow === ecomId ? allExtras : 'none');
  }
  for (const flyerExtras of ['usage', 'notes', 'footer', allExtras, 'none']) {
    const response = await request('preview?' + new URLSearchParams({ workflow: pdpId, sku, flyerExtras }));
    assert.equal(response.status, 200);
    assertPageNotes(await response.text(), flyerExtras);
  }
  const selections = async () => (await rpc('workbench_status')).renderSelections;
  assert.equal((await selections())[pdpId].source, 'workflow');
  assert.equal((await selections())[pdpId].flyerExtras, 'none');
  assert.equal((await (await request('mcp-design', { workflowId: pdpId, followLocal: true })).json()).code, 'OUTPUT_PATH_REQUIRED');
  const upload = { action: 'upload', name: file.name, dataBase64: file.buffer.toString('base64') };
  assert.equal((await (await request('logos', upload)).json()).code, 'OUTPUT_PATH_REQUIRED');
  assert.equal(fs.existsSync(path.join(rootDir, 'data', 'brand-logos')), false);
  saveWorkbenchConfig(rootDir, { paths: { outputRoot: '已移动的目录' } });
  const oldTarget = await rpc('workbench_status');
  assert.equal(oldTarget.outputRoot, path.join(rootDir, '已移动的目录'));
  for (const bad of [{ name: '../image.png' }, { name: 'logo.svg' }, { dataBase64: Buffer.from('<svg/>').toString('base64') }]) {
    assert.equal((await request('logos', { ...upload, ...bad })).status, 400);
  }
  assert.equal((await request('logos?id=..%2Foutside')).status, 400);
  browser = await chromium.launch({ executablePath: requireLocalBrowser(), headless: true });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.setDefaultTimeout(10000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === url) return route.continue();
    errors.push('Unexpected network request');
    return route.abort();
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } } });
  });
  const el = selector => page.locator(selector);
  const click = selector => el(selector).click();
  const synced = () => el('#mcpSyncState[data-state="ready"]').waitFor();
  const assertOutputs = async expected => {
    assert.ok(await el('#flyerOutputs').isVisible());
    assert.ok(await el('#formatSelect').isHidden());
    assert.equal(await el('#flyerOutputs input:checked').evaluateAll(boxes => boxes.map(b => b.value).join(',')), expected);
  };
  const assertExtras = async extras => {
    assert.ok(await el('#flyerExtras').isVisible());
    const enabled = new Set(extras.split(','));
    for (const [key, selector] of [['usage', '#flyerUsage'], ['notes', '#flyerNotes'], ['footer', '#flyerFooter']]) {
      assert.equal(await el(selector).isChecked(), enabled.has(key), selector + ' 选择应与 ' + extras + ' 一致');
    }
  };
  const assertExternal = async () => {
    assert.equal(await el('#externalMode').getAttribute('aria-pressed'), 'true');
    assert.ok(await el('#copyAiDesign').isVisible() && await el('#logoCard').isVisible());
    for (const selector of ['#editOutput', '#btnRunPdp', '#btnRunQa', '#openBatch', '#skuSelect',
      '#copyDesign', '#saveDesign', '[data-subtab=editor]', '[data-subtab=qa]']) {
      assert.ok(!await el(selector).isVisible(), selector + ' 应只出现在本机制作');
    }
    assert.ok(await el('#btnRunPdp').isDisabled());
    const query = new URL(await el('#previewFrame').getAttribute('src'), url).searchParams;
    assert.equal(query.get('sample'), '1');
    assert.ok(!query.has('sku') && !query.has('dir'));
    assert.equal(await el('#exportLabel').textContent(), 'MCP 导出');
  };
  const selectFolder = async (button, folder) => {
    await click(button);
    await el('#fpQuickList button').first().waitFor();
    await el('#fpPathInput').fill(folder);
    await click('#fpConfirmBtn');
    await el('#folderPickerModal').waitFor({ state: 'hidden' });
  };
  const preview = page.frameLocator('#previewFrame');
  const ready = async (selector) => {
    await page.waitForFunction(selector => {
      const doc = document.getElementById('previewFrame').contentDocument;
      return doc?.querySelector(selector) && [...doc.images].every(img => img.complete && img.naturalWidth > 0);
    }, selector);
  };
  const screenshot = async name => {
    if (!values['out-root']) return;
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: path.join(outputRoot, name + '.png'), style: '#toast {visibility:hidden}' });
  };
  await page.goto(url);
  await page.waitForFunction(() => window.workbenchReady);
  await ready('.brand-mark');
  await assertExtras('none');
  await click('#showFlyerOutputs');
  assert.ok(await el('#flyerOutputs input').first().evaluate(box => document.activeElement === box));
  await assertOutputs('jpg,png,html,md,spec,slices');
  assert.ok(await el('#brandPane').isVisible() && !await el('#outputPane').isVisible());
  assert.ok(!await el('#copyAiDesign').isVisible());
  assert.match(await el('#btnRunPdp').innerText(), /本机生成/);
  await click('#btnPickOutput');
  await el('#fpQuickList button').first().waitFor();
  assert.ok(await el('#fpConfirmBtn').isDisabled());
  await click('#fpCancelBtn');
  await click('#btnClearOutput');
  await el('#pickDefault').waitFor();
  assert.ok(await el('#pickOnce').isVisible() && await el('#btnRunPdp').isDisabled());
  await screenshot('选择默认目录');
  const temporary = path.join(rootDir, '临时 # 旧目录');
  fs.mkdirSync(temporary);
  await selectFolder('#pickOnce', '"' + temporary + '"');
  assert.equal(await el('#pathDisplay').textContent(), temporary);
  assert.throws(() => requireOutputRoot({ rootDir }), { code: 'OUTPUT_PATH_REQUIRED' });
  await click('#externalMode');
  await assertExternal();
  await click('[data-template="compact-cards"]');
  assert.match(await el('#mcpSyncState').innerText(), /等待选择/);
  assert.equal((await selections())[pdpId].source, 'workflow');
  assert.match(await el('#copyAiDesign').innerText(), /外部 AI/);
  assert.ok(!(await el('#pathDisplay').textContent()).includes(temporary));
  await click('#copyAiDesign');
  await el('#folderPickerModal').waitFor();
  await click('#fpCancelBtn');
  assert.equal(await page.evaluate(() => window.copied), undefined);
  await click('#localMode');
  await click('#btnPickOutput');
  await click('#fpCancelBtn');
  assert.equal(await el('#pathDisplay').textContent(), temporary);
  await selectFolder('#btnPickOutput', outputRoot);
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('已设置默认输出目录'));
  assert.equal(await el('#pathDisplay').textContent(), outputRoot);
  assert.equal(await el('#tempOutRoot').inputValue(), '');
  assert.equal(await el('#pathBadge').textContent(), '默认输出目录');
  assert.equal(requireOutputRoot({ rootDir }), outputRoot);
  await click('[data-view=settings]');
  assert.ok(await el('#aiTextKey').isVisible() && !await el('#mcpConfigTextarea').isVisible());
  assert.equal(await el('#aiTextState').textContent(), '未配置');
  assert.equal(await el('#aiVisionState').textContent(), '未配置');
  await screenshot('内置AI');
  await click('[data-view=mcp]');
  assert.ok(await el('#mcpConfigTextarea').isVisible() && !await el('#aiTextKey').isVisible());
  assert.equal(await el('#mcpOutputPath').textContent(), outputRoot);
  await screenshot('外部AI');
  for (const width of [1024, 700, 398]) {
    await page.setViewportSize({ width, height: 820 });
    for (const view of ['settings', 'mcp']) {
      await click('[data-view=' + view + ']');
      assert.ok(await el('#view-' + view + ' .ai-access').evaluate(n => n.scrollWidth <= n.clientWidth + 1));
    }
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  await click('#mcpPdp');
  await el('#copyAiDesign').waitFor();
  await assertExternal();
  await synced();
  const status = await rpc('workbench_status');
  assert.equal(status.renderSelections[pdpId].template, 'compact-cards');
  assert.equal(status.renderSelections[ecomId].source, 'workflow');
  for (const invalid of [{ outputId: oldTarget.outputId }, { outRoot: client }, { outputRoot: client }]) {
    const res = await request('mcp-design', { workflowId: pdpId, followLocal: true, outputId: status.outputId, ...invalid });
    assert.equal(res.status, 409);
  }
  assert.equal((await selections())[pdpId].template, 'compact-cards');
  await click('#mcpDesignAction');
  await el('#mcpSyncState[data-state=idle]').waitFor();
  assert.equal((await selections())[pdpId].source, 'workflow');
  assert.equal(status.outputRoot, outputRoot);
  assert.equal(status.exportStatus, 'read_only');
  assert.equal(status.runTools['pdp-generator'], 'workbench_run_pdp');
  for (const name of Object.values(status.runTools)) {
    for (const wrong of [{ outRoot: client }, { outRoot: '.' }, { outputId: oldTarget.outputId }]) {
      assert.equal((await rpc(name, { sku, ...wrong }, true)).code, 'OUTPUT_TARGET_MISMATCH');
    }
  }
  assert.deepEqual((await post('exports')).recentExports, []);
  assert.deepEqual(fs.readdirSync(client), []);
  const copyForAi = async name => {
    await click('#externalMode');
    await assertExternal();
    await click('#copyAiDesign');
    const instruction = await page.evaluate(() => window.copied);
    assert.ok(instruction.includes('workbench_status') && instruction.includes(name));
    const args = JSON.parse(instruction.split('\n').find(line => line.startsWith('{')));
    assert.ok(!instruction.includes(sku) && !instruction.includes(rootDir) && !instruction.includes(outputRoot));
    assert.equal(args.outputId, status.outputId);
    assert.equal(args.outRoot, undefined);
    assert.match(instruction, /workbench_qa_check/);
    assert.match(instruction, /sku.*dir/);
    assert.equal(args.flyerExtras, name === 'workbench_run_pdp' ? mcpExtras : undefined);
    if (name === 'workbench_run_pdp') assert.ok(!('preset' in args));
    return args;
  };
  await page.waitForFunction(() => [...document.querySelectorAll('#templateGrid iframe')].every(frame => {
    const thumb = frame.parentElement.getBoundingClientRect(), box = frame.getBoundingClientRect();
    return frame.contentDocument?.querySelector('.hero-stage img')?.naturalWidth &&
      box.left >= thumb.left - 1 && box.right <= thumb.right + 1 && box.width > 35;
  }));
  await screenshot('模板面板');
  await click('#localMode');
  await el('#skuSelect').selectOption(sku);
  await click('[data-template="catalog-clean"]');
  await ready('body[data-template="catalog-clean"] .hero-stage [data-product-fit="auto"]');
  assert.equal(await preview.locator('[data-product-fit=auto]').count(), 3);
  assert.equal(await preview.locator('.io-board [data-product-fit]').count(), 0);
  assert.ok(await preview.locator('.io-pin').evaluate(pin => pin.style.left === '36.7%' && pin.style.top === '46%'));
  assert.equal(await preview.locator('.story-media img').getAttribute('data-product-fit'), 'contain');
  await el('#logoFile').setInputFiles(file);
  await ready('.pdp-logo-row--left img');
  const id = await el('#logoList [aria-pressed=true]').getAttribute('data-id');
  assert.match(id, /^[a-f0-9]{24}$/);
  assert.equal((await post('logos', upload)).duplicate, true);
  const other = await post('logos', { ...upload, dataBase64: mark('#ffdea6').toString('base64') });
  assert.notEqual(id, other.id);
  assert.equal(other.logos.length, 2);
  await comparePhoto(id, outputRoot);
  await el('#logoPosition').selectOption('right');
  await el('#logoSize').selectOption('small');
  await ready('.pdp-logo-row--right .pdp-logo--small');
  assert.equal(await preview.locator('.brand-mark').count(), 0);
  await el('#imageFit').selectOption('template');
  await ready('.hero-stage img:not([data-product-fit])');
  await screenshot('沿用模板');
  await el('#imageFit').selectOption('contain');
  await ready('.hero-stage [data-product-fit="contain"]');
  await el('#imageFit').selectOption('auto');
  await ready('.hero-stage [data-product-fit="auto"]');
  await screenshot('智能贴合');
  await assertExtras('none');
  await el('#flyerNotes').check();
  await el('#flyerUsage').check();
  await assertExtras(localExtras);
  await page.waitForFunction(({ usageText, specNote }) => {
    const text = document.getElementById('previewFrame').contentDocument?.body?.textContent;
    return text?.includes(usageText) && text.includes(specNote);
  }, { usageText, specNote });
  assertPageNotes(await preview.locator('body').evaluate(body => body.outerHTML), localExtras);
  assert.equal((await selections())[pdpId].source, 'workflow');
  await click('#flyerOutputs [data-outputs=jpg]');
  await click('#flyerOutputs input[value=jpg]');
  await assertOutputs('jpg');
  await el('#flyerOutputs input[value=html]').check();
  await assertOutputs('jpg,html');
  const saved = page.waitForResponse(r => r.url().endsWith('/api/render-defaults'));
  await click('#saveDesign');
  assert.ok((await saved).ok());
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('已保存本机默认'));
  const inherited = (await selections())[pdpId];
  assert.equal(inherited.source, 'studio');
  assert.equal(inherited.logo, id);
  assert.equal(inherited.flyerExtras, localExtras);
  assert.equal(inherited.flyerOutputs, 'jpg,html');
  await click('#externalMode');
  await synced();
  await assertExtras(localExtras);
  await assertOutputs('jpg,html');
  await click('#flyerOutputs [data-outputs=html]');
  await click('[data-template="retro-acoustic"]');
  await el('#flyerFooter').check();
  await el('#imageFit').selectOption('contain');
  await click('#logoList [data-id=""]');
  await synced();
  const changed = (await selections())[pdpId];
  assert.equal(changed.source, 'mcp');
  assert.equal(changed.logo, '');
  assert.equal(changed.template, 'retro-acoustic');
  assert.equal(changed.imageFit, 'contain');
  assert.equal(changed.flyerExtras, allExtras);
  assert.equal(changed.flyerOutputs, 'html');
  await click('#mcpDesignAction');
  await el('#mcpSyncState').filter({ hasText: '跟随本机默认' }).waitFor();
  assert.deepEqual((await selections())[pdpId], inherited);
  await assertExtras(localExtras);
  await click('[data-template="catalog-clean"]');
  await assertOutputs('jpg,html');
  await el('#flyerOutputs input[value=spec]').check();
  await el('#flyerNotes').uncheck();
  await el('#flyerFooter').check();
  await el('#logoPosition').selectOption('center');
  await el('#logoSize').selectOption('large');
  await synced();
  const activePdp = (await selections())[pdpId];
  assert.equal(activePdp.source, 'mcp');
  assert.equal(activePdp.logoPosition, 'center');
  assert.equal(activePdp.logoSize, 'large');
  assert.equal(activePdp.logo, id);
  assert.equal(activePdp.flyerExtras, mcpExtras);
  assert.equal(activePdp.flyerOutputs, 'jpg,html,spec');
  assert.equal(await page.evaluate(() => window.copied), undefined);
  const pdpTask = await copyForAi('workbench_run_pdp');
  assert.equal(pdpTask.flyerOutputs, activePdp.flyerOutputs);
  assert.equal(pdpTask.format, undefined);
  await screenshot('外部AI彩页');
  await click('#localMode');
  await assertExtras(localExtras);
  assert.equal(await el('#skuSelect').inputValue(), sku);
  assert.equal(await el('#logoPosition').inputValue(), 'right');
  assert.equal(await el('#logoSize').inputValue(), 'small');
  assert.ok(await el('#btnRunPdp').isEnabled());
  assert.equal(pdpTask.logo, id);
  assert.equal(pdpTask.template, 'catalog-clean');
  await click('#copyDesign');
  const command = await page.evaluate(() => window.copied);
  assert.ok(command.includes('--flyer-extras ' + localExtras));
  assert.ok(command.includes('--flyer-outputs jpg,html') && !command.includes('--format '));
  assert.ok(command.includes('--logo ' + id) && command.includes('--template catalog-clean') && command.includes('--image-fit auto'));
  assert.ok(!command.includes(sku) && !command.includes(rootDir) && !command.includes(file.name) && !command.includes(outputRoot));
  await page.reload();
  await page.waitForFunction(() => window.workbenchReady);
  assert.equal(await el('#pathDisplay').textContent(), outputRoot);
  await ready('.pdp-logo-row--right .pdp-logo--small');
  await assertExtras(localExtras);
  await assertOutputs('jpg,html');
  assert.equal((await request('logos', { action: 'delete', logo: id })).status, 409);
  await click('[data-view=ecom]');
  await ready('body[data-template="ecom-flagship"] .brand-mark');
  assert.ok(await el('#flyerExtras').isHidden());
  assert.ok(await el('#flyerOutputs').isHidden());
  assert.ok(await el('#showFlyerOutputs').isHidden());
  const shopOutputs = () => el('#ecommerceOutputs input:checked').evaluateAll(list => list.map(input=>input.value).join(','));
  assert.ok(await el('#showEcommerceOutputs').isVisible());
  await click('#showEcommerceOutputs');
  assert.equal(await shopOutputs(), 'main,full,slices,spec,html,md');
  assert.ok(await el('#mcpShopBrief').isHidden());
  assert.match(await el('#btnRunPdp').innerText(), /本机生成电商详情页/);
  await click('#ecommerceOutputs [data-ecom-files=html]');
  await click('#ecommerceOutputs input[value=html]');
  assert.equal(await shopOutputs(), 'html');
  assert.ok(await el('#formatSelect').isHidden());
  await click('#copyDesign');
  assert.match(await page.evaluate(() => window.copied), /--ecommerce-outputs html/);
  await click('#editOutput');
  await click('#ecommerceOutputs [data-ecom-files="main,slices,spec"]');
  assert.equal(await shopOutputs(), 'main,slices,spec');
  await el('#formatSelect').selectOption('jpg');
  await click('#showBrand');
  await click('#showEcommerceOutputs');
  await screenshot('电商导出内容');
  assert.equal(await preview.locator('.pdp-logo').count(), 0);
  await click('#externalMode');
  await click('#logoList [data-id="' + other.id + '"]');
  await page.getByRole('button', { name: /京东 PC/ }).click();
  await ready('body[data-template="ecom-warm-story"] .pdp-logo');
  assert.ok(await el('#flyerExtras').isHidden());
  await synced();
  assert.equal(await shopOutputs(), 'main,full,slices,spec,html,md');
  await click('#ecommerceOutputs [data-ecom-files=html]');
  await synced();
  assert.equal((await selections())[ecomId].ecommerceOutputs, 'html');
  assert.equal((await copyForAi('workbench_run_ecommerce')).ecommerceOutputs, 'html');
  await click('#ecommerceOutputs [data-ecom-files=all]');
  await el('#formatSelect').selectOption('jpg');
  await synced();
  assert.equal((await selections())[ecomId].format, 'jpg');
  await el('#formatSelect').selectOption('png');
  await synced();
  const current = await selections();
  assert.deepEqual(current[pdpId], activePdp);
  assert.equal(current[ecomId].preset, 'jd-pc-png');
  assert.equal(current[ecomId].logo, other.id);
  assert.equal(current[ecomId].flyerExtras, undefined);
  assert.equal(current[ecomId].flyerOutputs, undefined);
  assert.equal(current[ecomId].ecommerceOutputs, 'main,full,slices,spec,html,md');
  assert.equal((await request('logos', { action: 'delete', logo: other.id })).status, 409);
  await click('#deleteLogo');
  await el('#logoDeleteDialog[open]').waitFor();
  assert.match(await el('#logoUses').innerText(), /电商详情页 · 外部 AI/);
  await click('#cancelLogoDelete');
  await el('#logoCard[aria-busy=false]').waitFor();
  assert.deepEqual(await selections(), current);
  const ecomTask = await copyForAi('workbench_run_ecommerce');
  assert.equal(ecomTask.preset, 'jd-pc-png');
  await screenshot('电商版式');
  assert.ok(await el('#mcpShopBrief').isVisible() && await el('#mcpShopDetails').isHidden());
  await click('#mcpShopAuto');
  for (const [target, count] of [['both', 6], ['main', 20], ['detail', null]]) {
    await el('#mcpShopTarget').selectOption(target);
    assert.equal(await el('#mcpShopCount').isVisible(), Boolean(count));
    if (target === 'main') await el('#mcpShopCount').selectOption(String(count));
    await click('#copyAiDesign');
    const instruction = await page.evaluate(() => window.copied);
    const params = JSON.parse(instruction.split('\n').find(line => line.startsWith('{')));
    assert.deepEqual(params, { outputId:status.outputId, target, ...(count ? { count } : {}),sceneBackgrounds:'auto',sceneMode:'series' });
    assert.match(instruction,/白底图不加背景.*workbench_attach_ecommerce_scenes/s);
    assert.match(instruction, /workbench_status.*workbench_inspect_ecommerce.*workbench_view_ecommerce_assets.*workbench_design_ecommerce.*designId.*workbench_qa_check.*workbench_run_ecommerce/s);
    for (const secret of [sku, rootDir, outputRoot, file.name, other.id, 'apiKey', 'data:image']) {
      assert.ok(!instruction.includes(secret), '自主设计指令不应带入本机资料、Logo 或用户凭据');
    }
  }
  await screenshot('电商自主设计指令');
  await el('#mcpSceneMode').selectOption('shared');
  await click('#mcpKeepLayout');
  assert.ok(!await el('#mcpShopDetails').isVisible());
  await click('#copyAiDesign');
  const keep=await page.evaluate(()=>window.copied);
  assert.deepEqual(JSON.parse(keep.split('\n')[1]),{outputId:status.outputId,keepLayout:true,sceneMode:'shared',sceneBackgrounds:'auto'});
  await el('#mcpSceneMode').selectOption('off');
  assert.ok(await el('#mcpShopDetails').isVisible());
  await click('#copyAiDesign');
  assert.doesNotMatch(await page.evaluate(()=>window.copied),/sceneBackgrounds|workbench_attach_ecommerce_scenes/);
  assert.deepEqual(await selections(), current);
  await click('[name=mcpShopMode][value=saved]');
  assert.deepEqual(await copyForAi('workbench_run_ecommerce'), ecomTask);
  await click('[data-view=pdp]');
  await assertExternal();
  assert.ok(await el('#mcpShopBrief').isHidden());
  await page.reload();
  await page.waitForFunction(() => window.workbenchReady);
  await assertExternal();
  await assertExtras(mcpExtras);
  assert.equal(await el('#logoPosition').inputValue(), 'center');
  assert.equal(await el('#logoSize').inputValue(), 'large');
  await click('#localMode');
  await el('#skuSelect').selectOption(sku);
  await ready('.hero-stage [data-product-fit="auto"]');
  for (const width of [1024, 700, 398, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await el('#brandPane').evaluate(n => n.scrollWidth <= n.clientWidth + 1));
  }
  await screenshot('模板与公司Logo');
  await click('#editOutput');
  await assertOutputs('jpg,html');
  await screenshot('产品与导出');
  await click('#showBrand');
  await click('#openBatch');
  assert.match(await el('#batchSettings').innerText(), /测试标识/);
  assert.match(await el('#batchSettings').innerText(), /JPG 长图、离线网页 HTML/);
  await click('#batchClose');
  const opts = { sku, workflowId: 'pdp-generator', template: 'catalog-clean', logo: id, logoPosition: 'right', logoSize: 'small', flyerExtras: localExtras };
  const { review } = await post('qa', opts);
  assert.ok(review);
  for (const change of [{ logoPosition: 'left' }, { imageFit: 'template' }, { logo: '' }, { flyerExtras: 'none' }, { flyerOutputs: 'md' }]) {
    assert.equal((await request('run', { ...opts, ...change, review, batch: true })).status, 409);
  }
  const tool = includeLogos => rpc('workbench_list_templates', { includeLogos });
  const templates = await tool(false);
  assert.equal(templates.logos, undefined);
  assert.deepEqual(templates.selection, activePdp);
  assert.doesNotMatch(JSON.stringify(templates.selection), /base64|\.png|测试标识|apiKey/);
  assert.equal(templates.runTool, 'workbench_run_pdp');
  assert.equal(templates.outputRoot, outputRoot);
  assert.equal((await rpc('workbench_list_templates', { workflowId: 'ecommerce-detail' })).runTool, 'workbench_run_ecommerce');
  assert.equal((await tool(true)).logos.length, 2);
  const run = args => execFileSync(process.execPath, ['core/runner.mjs', ...args], { cwd: rootDir, encoding: 'utf8' });
  assert.ok(run(['logos']).includes(id));
  assert.match(run([...command.split(' ').slice(2), '--sku', sku, '--qa-only']), /catalog-clean/);
  if (values['out-root']) {
    // Keep a synthetic SKU for the external product-directory checks.
    const sample = path.join(outputRoot, '验收素材', sku);
    fs.cpSync(dir, sample, { recursive: true, errorOnExist: true, force: false });
    await click('#externalMode');
    await assertExternal();
    saveWorkbenchConfig(rootDir, { paths: { productsDir: path.dirname(sample) } });
    assert.ok((await rpc('workbench_status')).availableSkus.includes(sku));
    assert.deepEqual((await post('exports')).recentExports, []);
    for (const [name, task] of [['workbench_run_pdp', pdpTask], ['workbench_run_ecommerce', ecomTask]]) {
      // No template, Logo, output path, or copied instruction is supplied.
      const product = task === pdpTask ? { sku } : { dir: sample };
      assert.ok((await rpc('workbench_qa_check', product)).ok);
      const receipt = await rpc(name, product);
      assert.equal(receipt.skuDir, sample);
      assert.equal(receipt.width, task.width);
      const html = fs.readFileSync(receipt.htmlPath, 'utf8');
      assertPageNotes(html, task === ecomTask ? allExtras : mcpExtras);
      if (task === pdpTask) assert.match(html, /pdp-logo-row--center[\s\S]*pdp-logo--large/);
      assert.equal(receipt.exportStatus, 'exported');
      assert.equal(receipt.historySaved, true);
      assert.equal(receipt.outputRoot, outputRoot);
      assert.ok(receipt.outDir.startsWith(outputRoot + path.sep));
      assert.equal(receipt.outputId, status.outputId);
      assert.equal(receipt.template.id, task.template);
      assert.equal(receipt.logo, task.logo);
      assert.equal(receipt.imageCount, receipt.exportedImages.length);
      assert.ok(receipt.exportedImages.some(item => item.file.startsWith('full/')));
      assert.ok(receipt.exportedImages.some(item => item.file.startsWith('slices/')));
      assert.ok(receipt.exportedImages.every(item =>
        item.path.startsWith(receipt.outDir + path.sep) && fs.statSync(item.path).size > 0));
      assert.deepEqual(fs.readdirSync(client), []);
      assert.deepEqual(fs.readdirSync(temporary), []);
      console.log('✓', name, receipt.imageCount, '张', receipt.outDir);
      if (task === ecomTask) await click('[data-view=ecom]');
      await click('[data-subtab=exports]');
      await page.waitForFunction(folder => document.querySelector('#exportSummaryPath').textContent === folder, receipt.outDir);
      assert.match(await el('#exportHistory option:checked').textContent(), /MCP/);
      await page.waitForFunction(() => document.querySelector('#sliceGallery img')?.naturalWidth > 0);
      await screenshot(task === pdpTask ? 'MCP 彩页记录' : 'MCP 电商记录');
      await click('[data-subtab=preview]');
    }
    await click('[data-view=pdp]');
    saveWorkbenchConfig(rootDir, { paths: { productsDir: '' } });
    assert.equal((await post('exports')).recentExports.length, 2);
    const params = { ...opts, dir: sample };
    const batch = await post('run', { ...params, review: (await post('qa', params)).review, batch: true });
    const ecom = await post('run', { workflowId: 'ecommerce-detail', dir: sample, preset: 'jd-pc-png', logo: other.id, logoPosition: 'center' });
    for (const result of [batch, ecom]) {
      assert.equal(result.logo, result === ecom ? other.id : id);
      assert.deepEqual(result.qa.errors, []);
      assert.deepEqual(result.qa.warnings, []);
      const html = fs.readFileSync(result.htmlPath, 'utf8');
      assertPageNotes(html, result === ecom ? allExtras : localExtras);
      assert.match(html, /class="pdp-logo .*?src="data:image\/png;base64,/);
      assert.match(fs.readFileSync(result.reportPath, 'utf8'), /调整 2 张/);
      const first = result.sliceReport.find(s => s.file.startsWith('slices/'));
      console.log('首屏切片', path.join(result.outDir, first.file));
    }
    assert.equal((await post('exports')).recentExports.length, 4);
    await click('[data-subtab=exports]');
    await el('#exportHistory option').first().waitFor({ state: 'attached' });
    assert.equal(await el('#exportHistory option').count(), 1);
    assert.match(await el('#exportHistory option:checked').textContent(), /MCP/);
    await click('#localMode');
    await click('[data-subtab=exports]');
    await page.waitForFunction(() => document.querySelectorAll('#exportHistory option').length === 2);
    await click('[data-subtab=preview]');
    const custom = await rpc('workbench_run_pdp', { dir: sample, template: 'compact-cards', format: 'jpg', logo: '', flyerExtras: 'none' });
    assert.equal(custom.logo, undefined);
    assert.equal(custom.template.id, 'compact-cards');
    assertPageNotes(fs.readFileSync(custom.htmlPath, 'utf8'), 'none');
    assert.deepEqual((await selections())[pdpId], activePdp);
  }
  // A running external client should see a document-only edit without copying a
  // prompt. Verify the actual download from the refreshed history, including bytes.
  await click('#externalMode');
  await click('#flyerOutputs [data-outputs=html]');
  await synced();
  assert.equal((await selections())[pdpId].flyerOutputs, 'html');
  assert.ok((await rpc('workbench_qa_check', { sku })).ok);
  const webOnly = await rpc('workbench_run_pdp', { sku, outputId: status.outputId });
  assert.deepEqual(webOnly.exportedImages, []);
  assert.deepEqual(fs.readdirSync(webOnly.outDir), ['preview.html']);
  await click('[data-subtab=exports]');
  await page.waitForFunction(dir => document.querySelector('#exportSummaryPath').textContent === dir, webOnly.outDir);
  assert.equal(await el('#exportCount').innerText(), '1');
  assert.equal(await el('#sliceGallery img').count(), 0);
  const download = page.waitForEvent('download');
  await click('#exportDocuments a[download="preview.html"]');
  assert.deepEqual(fs.readFileSync(await (await download).path()), fs.readFileSync(webOnly.htmlPath));
  await click('[data-view=ecom]');
  await click('#externalMode');
  await click('#mcpDesignAction');
  await el('#mcpSyncState[data-state=idle]').waitFor();
  assert.equal((await selections())[ecomId].source, 'workflow');
  await click('#localMode');
  await click('[data-view=pdp]');
  await click('#logoList [data-id="' + other.id + '"]');
  await click('#deleteLogo');
  await el('#logoDeleteDialog[open]').waitFor();
  assert.ok(await el('#logoReferences').isHidden());
  await click('#confirmLogoDelete');
  await ready('.brand-mark');
  assert.deepEqual((await tool(true)).logos, [{ id, name: '测试标识' }]);
  // Save a new default, then immediately remove it while the MCP design is syncing.
  await click('[data-view=ecom]');
  await el('#logoFile').setInputFiles({ ...file, name: '演示品牌.png', buffer: mark('#20777c') });
  await el('#logoOptions').waitFor();
  const shared = await el('#logoList [aria-pressed=true]').getAttribute('data-id');
  assert.ok(shared && shared !== id);
  const savedShop = page.waitForResponse(r => r.url().endsWith('/api/render-defaults'));
  await click('#saveDesign');
  assert.ok((await savedShop).ok());
  await click('#externalMode');
  await click('#logoList [data-id="' + id + '"]');
  await click('#logoList [data-id="' + shared + '"]');
  await click('#deleteLogo');
  await el('#logoDeleteDialog[open]').waitFor();
  assert.deepEqual(await el('#logoUses li').allTextContents(), ['电商详情页 · 本机默认', '电商详情页 · 外部 AI（MCP）']);
  await screenshot('解除使用并删除');
  await click('#confirmLogoDelete');
  await el('#logoCard[aria-busy=false]').waitFor();
  await synced();
  assert.ok(!(await selections())[ecomId].logo);
  assert.equal((await selections())[pdpId].logo, id);
  await click('#localMode');
  assert.equal(await el('#logoList [aria-pressed=true]').getAttribute('data-id'), '');
  assert.equal(loadWorkbenchConfig(rootDir).config.renderDefaults[ecomId].logo, '');
  await click('[data-view=pdp]');
  saveWorkbenchConfig(rootDir, { paths: { productsDir: path.join(rootDir, 'empty') } });
  await page.reload();
  await page.waitForFunction(() => window.workbenchReady);
  await ready('.hero-stage img');
  assert.equal(await el('#skuSelect').inputValue(), '');
  assert.ok(await el('#btnRunPdp').isDisabled());
  assert.match(await el('#previewFrame').getAttribute('src'), /sample=1/);
  const stored = path.join(rootDir, 'data/brand-logos', id + '_测试标识.png');
  const intact = fs.readFileSync(stored);
  fs.appendFileSync(stored, ' ');
  const corrupt = await selections();
  assert.equal(corrupt[pdpId].available, false);
  assert.equal(corrupt[ecomId].available, true);
  assert.equal((await rpc('workbench_run_pdp', { dir }, true)).code, 'RENDER_SELECTION_INVALID');
  assert.equal((await request('run', { ...opts, review, batch: true })).status, 409);
  // A disconnected MCP client can still have saved preferences. Delete the
  // unselected tile without selecting it or synchronizing a new preference.
  const closed = once(mcp, 'close');
  mcp.stdin.end();
  await closed;
  fs.writeFileSync(stored, intact);
  await page.reload();
  await page.waitForFunction(() => window.workbenchReady);
  await click('#logoList [data-id=""]');
  const tile = el('.logo-item:has([data-id="' + id + '"])');
  await tile.hover();
  await tile.locator('.logo-remove').click();
  await el('#logoDeleteDialog[open]').waitFor();
  assert.deepEqual(await el('#logoUses li').allTextContents(), ['详情彩页 · 本机默认', '详情彩页 · 外部 AI（MCP）']);
  await page.keyboard.press('Escape');
  await el('#logoCard[aria-busy=false]').waitFor();
  assert.ok(fs.existsSync(stored));
  await click('#logoList [data-id="' + id + '"]');
  await click('#deleteLogo');
  await el('#logoDeleteDialog[open]').waitFor();
  await click('#confirmLogoDelete');
  await el('#logoDrop').waitFor();
  assert.ok(!fs.existsSync(stored));
  for (const key of ['renderDefaults', 'mcpDesigns']) assert.equal(loadWorkbenchConfig(rootDir).config[key][pdpId].logo, '');
  assert.deepEqual(fs.readFileSync(path.join(dir, 'white.png')), original);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'spec.yaml')), spec);
  assert.deepEqual(errors, []);
  console.log('✓ 模板与 Logo、本机保存、跨工作流隔离、主体适配、原图保留、MCP 列表及出图复核通过。');
} finally {
  if (mcp && mcp.exitCode === null) {
    const closed = once(mcp, 'close');
    mcp.stdin.end();
    await closed;
  }
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  if (path.dirname(fs.realpathSync(rootDir)) === parent && path.basename(rootDir).startsWith('.workbench-brand-')) {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
}
