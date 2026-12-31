// Use only the bundled fictional demo and a throwaway Studio workspace.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { createCanvas } from '@napi-rs/canvas';
import { requireLocalBrowser } from '../core/browser.mjs';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { demoFiles } from '../core/release-check.mjs';
import { startStudioServer } from '../core/studio/server.mjs';
import { normalizeComposition } from '../workflows/ecommerce-detail/composition.mjs';
import { conferencePhoto } from './fixture-conference.mjs';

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
  // This ordinary selection must not be sent after switching to a kit
  // before the first output directory has been confirmed.
  await click('#templateGrid [data-template=ecom-clean-light]');
  await click('#mcpShopKit');
  assert.match(await el('#mcpShopHint').innerText(), /用途.*外形.*数量.*场景组合.*主体特写.*白底图不加背景/);
  assert.equal(await el('#kitPhotoProcessing').inputValue(), '');
  assert.match(await el('#kitPhotoHint').innerText(), /不会授权/);
  assert.ok(await el('#kitLocks').isHidden() && await el('#mcpShopDetails').isHidden());
  const requirements = '小型会议室使用，优先同系列。主图先展示整套设备，再分别介绍。';
  await el('#kitRequirements').fill(requirements);
  await status('draft');
  await click('#kitSave');
  await click('#fpClose');
  await status('draft');
  assert.equal(writes().length, 0);
  assert.equal(requests.length, 0);
  assert.equal((await config()).ecommerceBrief, null);
  // Changing the default output refreshes /api/state and must leave the local draft alone.
  await click('#mcpDesignAction');
  await el('#fpQuickList button').first().waitFor();
  await el('#fpPathInput').fill(outputRoot);
  await click('#fpConfirmBtn');
  await el('#mcpSyncState[data-state=ready]').waitFor();
  assert.deepEqual(requests.map(r=>r.body.template), ['ecom-kit-studio']);
  assert.equal((await config()).mcpDesigns['ecommerce-detail'].template,'ecom-kit-studio');
  assert.equal(await el('#kitRequirements').inputValue(), requirements);
  await click('#templateGrid [data-template=ecom-kit-light]');
  await el('#mcpSyncState[data-state=ready]').waitFor();
  const selections = (await config()).mcpDesigns;
  assert.equal(selections['ecommerce-detail'].template, 'ecom-kit-light');
  assert.equal(writes().length, 0);
  assert.ok(requests.every(r => !JSON.stringify(r.body).includes(requirements)));
  await click('#copyAiDesign');
  assert.equal(await page.evaluate(() => window.copied), undefined);
  const auto = { mode: 'auto', requirements, members: [], target: 'both', count: 6 };
  await save(auto);
  await screenshot(1366, '自动选品');

  await choose('#kitPhotoProcessing', 'faithful');
  assert.match(await el('#kitPhotoHint').innerText(), /授权看图.*缩略图.*白边.*反光.*合照/);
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
  await el('#mcpSyncState[data-state=ready]').waitFor();
  assert.equal((await config()).mcpDesigns['ecommerce-detail'].template,'ecom-clean-light');
  assert.equal(await el('#mcpShopCount').inputValue(), '6');
  await click('#mcpShopKit');
  await el('#mcpSyncState[data-state=ready]').waitFor();
  assert.equal((await config()).mcpDesigns['ecommerce-detail'].template,'ecom-kit-light');
  await click('[data-view=pdp]');
  assert.ok(await el('#kitBrief').isHidden());
  await click('[data-view=ecom]');
  await click('#localMode');
  assert.ok(await el('#kitBrief').isHidden());
  await click('#externalMode');
  await status('draft');
  assert.equal(await model(0).inputValue(), 'SP-D228');
  assert.deepEqual((await config()).ecommerceBrief, auto);
  const partial = { ...auto, mode: 'partial', members: [{ model: 'SP-D228', quantity: 2 }], target: 'main', count: 20, photoProcessing:'faithful' };
  await save(partial);
  await enter();
  await status('saved');
  assert.equal(await el('#kitMode').inputValue(), 'partial');
  assert.equal(await el('#kitPhotoProcessing').inputValue(), 'faithful');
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
  assert.match(text,/aspect.*suggestedKitLayout.*kitLayout="scene".*kitLayout="focus".*原图.*第 5 张为纯白底/s);
  assert.match(text,/photoProcessing.*不代表授权.*faithful.*repair.*compare:true.*photoReviews.*cover:true.*本机对比确认/s);
  for (const value of [requirements, 'SP-D228', 'studio-demo', rootDir, outputRoot, 'data:image', 'apiKey']) assert.ok(!text.includes(value));

  await choose('#kitMode', 'fixed');
  await choose('#kitPhotoProcessing', 'repair');
  assert.match(await el('#kitPhotoHint').innerText(), /明确指定并授权.*候选副本.*本机对比确认/);
  await click('#kitAdd');
  await model(1).fill('AMP-X12');
  await choose('#kitTarget', 'detail');
  assert.ok(await el('#kitCount').isHidden());
  const fixed = { ...partial, mode: 'fixed', members: [...partial.members, { model: 'AMP-X12', quantity: 1 }], target: 'detail', photoProcessing:'repair' };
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
  assert.equal(await el('#kitPhotoProcessing').inputValue(), 'repair');
  await choose('#kitPhotoProcessing', '');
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
  await click('#localMode');
  await page.setViewportSize({ width: 1366, height: 960 });

  // 本机老方案只在用户切换时改稿，测试保存回调，不写入真实产品。
  const images = ['chair', 'host', 'speaker'].map(key => ({
    name: key + '.png', relPath: 'images/' + key + '.png', location: 'images',
    url: 'data:image/png;base64,' + conferencePhoto(key,{white:key==='host'}).toString('base64'),
  }));
  const original = {
    type: 'free', title: '会议设备组合', subtitle: '测试用套装', background: '#273c51',
    backgroundImage: 'images/pmw-scene-demo.jpg',
    items: [
      { image: images[0].relPath, role: '代表单元', caption: 'MC-A × 3', x: 25, y: 50, w: 32, h: 65, multiply: true },
      { image: images[1].relPath, caption: 'R-A × 1', x: 75, y: 50, w: 40, h: 65 },
    ],
  };
  const plan = {
    version: 1, enabled: true, target: 'main', size: 800, category: 'kit',
    main: [original, { ...structuredClone(original), type: 'grid' }], detail: [], specs: [],
  };
  const openEditor = async (draft,imageFit='auto') => page.evaluate(async ({ images, draft, imageFit }) => {
    await Promise.all([import('/shop-specs.js'), import('/shop.js')]);
    const root = document.getElementById('shopDialog');
    const sceneImages = [{ name: 'pmw-scene-demo.jpg', relPath: draft.main[0].backgroundImage,
      url: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><rect width="800" height="800" fill="#526278"/></svg>') }];
    root.showModal();
    window.kitSession = window.ShopComposer.open({
      root, imageFit, data: { images, sceneImages, spec: { meta: { model: '测试套装' } } }, plan: draft,
      template: { name: '测试版式' }, save: value => { window.savedKit = value; root.close(); }, close: () => root.close(),
    });
  }, { images, draft, imageFit });
  const layout = key => choose('#shopKitLayout', key);
  await openEditor(plan);
  assert.equal(await page.evaluate(() => window.kitSession.isDirty()), false);
  assert.equal(await el('#shopKitLayout').inputValue(), '');
  assert.ok(await el('#shopMultiply').isChecked());
  await layout('scene');
  await el('.sc-picture [data-kit-layout=scene]').waitFor();
  await el('.sc-picture .kit-object[style*="--kit-mask"]').first().waitFor({timeout:5000});
  assert.equal(await el('.sc-picture .kit-object').count(), 4);
  assert.equal(await el('#shopKitQuantity').inputValue(), '3');
  assert.equal(await el('#shopKitModel').inputValue(), 'MC-A');
  assert.equal(await el('#shopKitTreatment').inputValue(),'');
  await choose('#shopSlot','1');
  await el('.sc-compare .sc-result[style*="--sc-mask"]').waitFor();
  assert.match(await el('.sc-compare figcaption').first().innerText(),/1360 × 214 px/);
  assert.match(await el('.sc-compare figcaption').last().innerText(),/\d+ × \d+ px/);
  assert.equal(await el('.sc-compare img').evaluateAll(images=>new Set(images.map(i=>i.src)).size),1);
  for (const width of [1366,860,480]) {
    await page.setViewportSize({width,height:960});
    for (const s of ['.sc-treatment','.sc-compare','.sc-inspector']) {
      assert.ok(await el(s).evaluate(n=>n.scrollWidth<=n.clientWidth+1),s+' 溢出 '+width);
    }
    if (values['out-root']) await el('.sc-treatment').screenshot({path:path.join(outputRoot,'原图处理-'+width+'.png')});
  }
  await page.setViewportSize({width:1366,height:960});
  await choose('#shopKitTreatment','original');
  assert.equal(await el('.sc-picture .kit-object[style*="--kit-mask"]').count(),0);
  assert.equal(await el('.sc-compare figure.is-current .sc-result').count(),0);
  await choose('#shopKitTreatment','auto');
  assert.equal(await el('.sc-picture .kit-object[style*="--kit-mask"]').count(),1);
  await choose('#shopSlot','0');
  await choose('#shopKitTreatment','original');
  assert.ok(!(await el('.sc-picture').innerText()).includes('MC-A'));
  await el('#shopKitRole').fill('会议代表单元');
  assert.equal(await el('.sc-picture .kit-original[alt="会议代表单元"]').count(),3);
  assert.doesNotMatch(await el('.sc-picture').innerText(),/MC-A|会议代表单元|× 3/);
  assert.equal(await el('#shopMultiply,[data-shop-axis],[data-shop-inset]').count(), 0);
  await choose('#shopKitKind', 'mic');
  await choose('#shopKitPhotoMode','group');
  assert.equal(await el('.sc-picture .kit-object').count(), 2);
  assert.equal(await el('#shopKitQuantity').inputValue(),'3');
  await choose('#shopKitPhotoMode','single');
  assert.equal(await el('.sc-picture .kit-object').count(), 4);
  await layout('white');
  assert.equal(await el('#shopTitle,#shopSubtitle,#shopBg,#shopBackdrop,#shopKitModel').count(), 0);
  assert.equal(await el('.sc-picture [data-kit-layout=white]').innerText(), '');
  assert.equal(await el('.sc-picture .shop-background,.sc-picture .pdp-logo-row').count(), 0);
  if (values['out-root']) await el('#shopDialog').screenshot({ path: path.join(outputRoot, '套装白底.png') });
  await layout('focus');
  await el('.sc-picture [data-kit-layout=focus]').waitFor();
  assert.equal(await el('#shopTitle').inputValue(), original.title);
  assert.equal(await el('#shopBackdrop').inputValue(), original.backgroundImage);
  if (values['out-root']) await el('#shopDialog').screenshot({ path: path.join(outputRoot, '套装版式.png') });
  await layout('');
  assert.ok(await el('#shopMultiply').isChecked());
  await layout('white');
  await click('[data-shop-view=detail]');
  await choose('#shopDialog [data-category]', 'other');
  assert.equal(await el('#shopDialog [data-category]').inputValue(), 'kit');
  assert.match(await el('#shopDialog [data-notice]').innerText(), /原编排/);
  await click('[data-shop-view=main]');
  await click('[data-shop-item="1"]');
  assert.equal(await el('#shopKitLayout').inputValue(), '');
  await layout('scene');
  assert.equal(await el('#shopKitTreatment').inputValue(),'original');
  await choose('#shopSlot','1');
  assert.equal(await el('#shopKitTreatment').inputValue(),'auto');
  await choose('#shopKitTreatment','original');
  await choose('#shopSlot','0');
  await choose('#shopKitPhotoMode','group');
  await click('[data-shop-image="images/speaker.png"]');
  assert.equal(await el('#shopKitTreatment').inputValue(),'');
  assert.equal(await el('#shopKitPhotoMode').inputValue(),'');
  assert.equal(await el('#shopKitModel').inputValue(), '');
  assert.equal(await el('#shopKitKind').inputValue(), 'other');
  assert.equal(await el('#shopKitQuantity').inputValue(), '1');
  await el('#shopKitModel').fill('SP-A');
  await choose('#shopKitKind', 'speaker');
  await el('#shopKitQuantity').fill('2');
  await el('#shopKitQuantity').blur();
  await click('[data-shop-action=save]');
  const [white, scene] = normalizeComposition(await page.evaluate(() => window.savedKit)).main;
  assert.deepEqual([white.scene, white.kitLayout, white.title, white.subtitle, white.backgroundImage, white.background],
    ['white', 'white', '', '', '', '#ffffff']);
  assert.deepEqual(white.items.map(it => it.image), original.items.map(it => it.image));
  assert.equal(white.items[0].kind, 'mic');
  assert.equal(white.items[0].photoMode,'single');
  assert.equal(white.items[0].photoTreatment,'original');
  assert.equal(white.items[1].photoTreatment,'original');
  assert.equal(scene.items[1].photoTreatment,'original');
  assert.equal(scene.items[0].photoTreatment,undefined);
  assert.equal(white.items[0].quantity, 3);
  assert.ok(white.items[0].aspect < 1);
  assert.equal(scene.items[0].caption, 'SP-A × 2');
  assert.equal(scene.items[0].kind, 'speaker');
  assert.equal(scene.items[0].role, '音箱');
  assert.equal(scene.items[0].image, images[2].relPath);
  assert.equal(scene.items[0].aspect, 1);
  assert.equal(scene.items[0].quantity, 2);
  assert.equal(scene.kitLayout, 'scene');
  assert.equal(scene.backgroundImage, original.backgroundImage);
  await openEditor({...plan,main:[white,scene]},'contain');
  await choose('#shopSlot','1');
  await el('.sc-compare .sc-result[style*="--sc-mask"]').waitFor();
  await choose('#shopKitTreatment','auto');
  assert.equal(await el('.sc-picture .kit-object[style*="--kit-mask"]').count(),1);
  await choose('#shopKitTreatment','');
  assert.equal(await el('.sc-picture .kit-object[style*="--kit-mask"]').count(),0);
  await click('[data-shop-action=save]');
  assert.ok(await page.evaluate(()=>window.savedKit.main.every(c=>!('photoTreatment' in c.items[1]))));
  const tiny=createCanvas(84,56), g=tiny.getContext('2d');
  g.fillStyle='#213047'; g.fillRect(0,0,84,56);
  images.push({name:'tiny.png',relPath:'images/tiny.png',location:'images',url:tiny.toDataURL('image/png')});
  const tinyCard={...white,items:[{image:'images/tiny.png',aspect:1.5}]};
  await openEditor({...plan,main:[tinyCard]});
  await el('.sc-compare .is-warning').waitFor();
  assert.match(await el('.sc-compare p').innerText(),/边缘不确定.*放大.*换高清原图/);
  assert.equal(await page.evaluate(() => window.kitSession.isDirty()),false);
  await click('[data-shop-action=close]');
  images.at(-1).url='data:image/png;base64,AA==';
  await openEditor({...plan,main:[tinyCard]});
  await el('.sc-compare .is-warning').waitFor();
  assert.match(await el('.sc-compare p').innerText(),/无法载入/);
  await click('[data-shop-action=close]');
  images.pop();
  await openEditor({ ...plan, category: 'other' });
  assert.equal(await el('#shopKitTreatment').count(),0);
  assert.equal(await el('#shopKitLayout').count(), 0);
  await click('[data-shop-action=close]');
  assert.deepEqual(errors, []);
  console.log('✓ 多产品搭配三种方式、数量和范围、草稿与版式隔离、显式共享、清除、回读、指令隐私、套装试排及白底保存通过。');
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  if (path.dirname(fs.realpathSync(rootDir)) === parent && path.basename(rootDir).startsWith('.workbench-kit-ui-')) {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
}
