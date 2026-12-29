// No browser, external service, real product or persistent export is used here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createCanvas } from '@napi-rs/canvas';
import { load as parseYaml } from 'js-yaml';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { demoFiles } from '../core/release-check.mjs';
import { startStudioServer } from '../core/studio/server.mjs';
import { anchorSections, normalizeComposition, prepareComposition, readShopTable } from '../workflows/ecommerce-detail/composition.mjs';
import { getSpecGroups, normalizeSpecs } from '../workflows/ecommerce-detail/specifications.mjs';

const power = { group: '功放', name: '额定输出功率（RMS）', value: '80 × 2', unit: 'W', condition: '8 Ω，1 kHz', model: 'TEST-A' };
const specs = (...rows) => getSpecGroups({ category: 'kit', specs: rows });
assert.deepEqual(specs({ name: '空白', value: '' }), []);
assert.deepEqual(specs(power, power), [{ title: '功放 · TEST-A', rows: [{ label: power.name, value: '80 × 2 W（8 Ω，1 kHz）' }] }]);
assert.equal(specs(power, { ...power, model: 'TEST-B' }).length, 2);
assert.equal(specs(power, { ...power, condition: '4 Ω，1 kHz' })[0].rows.length, 2);
assert.equal(specs({ ...power, name: '峰值功率', value: '120' })[0].rows[0].value, '120 W（8 Ω，1 kHz）');
assert.throws(() => getSpecGroups({ category: 'mic' }, [{ name: '供应商', value: '示例' }]), /绑定规格表/);
assert.deepEqual(getSpecGroups({ includeTable:false }, [{ name: '供应商', value: '示例' }]), []);
assert.equal(specs({ name: '净重', value: '2 kg', unit: 'kg' })[0].rows[0].value, '2 kg');
assert.equal(specs({ name: '偏差', value: 0, unit: 'dB' })[0].rows[0].value, '0 dB');
assert.throws(() => normalizeSpecs([{ value: { raw: true } }]));
assert.throws(() => normalizeSpecs(new Array(301)));
assert.throws(() => specs(power, { ...power, value: '90 × 2' }), /冲突/);
for (const [patch, pattern] of [
  [{ model: '' }, /型号/], [{ name: '功率' }, /类型/], [{ condition: '1 kHz' }, /阻抗/],
  [{ condition: '0 Ω' }, /阻抗/], [{ name: '峰值功率 RMS' }, /分行/],
  [{ name: '采购成本' }, /价格/], [{ value: '=SUM(A1:A2)' }, /公式/],
]) assert.throws(() => specs({ ...power, ...patch }), pattern);

const source = path.resolve(import.meta.dirname, '..');
const parent = fs.realpathSync(path.join(source, 'node_modules'));
const rootDir = fs.mkdtempSync(path.join(parent, '.workbench-shop-'));
const sku = 'TEST-' + randomUUID();
const dir = path.join(rootDir, 'products', sku);
const specPath = path.join(dir, 'spec.yaml');
const sheet = path.join(dir, 'tables', 'specs.csv');
const mainPhoto = path.join(dir, 'images', '话筒 #1.png');
const background = path.join(dir, 'images', '背景.png');
const csv = '分组,参数项,参数值,单位,测试条件,设备型号\n话筒,频率响应,30–15000,Hz,±3 dB,TEST-M\n';
const original = {
  meta: { model: sku, title: '虚构设备', footer: '原始页脚' },
  sections: [
    { type: 'hero', id: 'cover', title: '原始彩页', image: 'cover.png' },
    { type: 'gallery_story', id: 'room', title: '图文搭配', image: 'cover.png' },
    { type: 'spec_sheet', id: 'parameters', title: '原表', csv: 'tables/specs.csv' },
  ],
};
const raw = image => ({ type: 'raw', items: [{ image }] });
const free = {
  type: 'free', title: '轮播 <测试>', backgroundImage: 'images/背景.png',
  copyTop:16, copyLeft:7.5,
  items: [{ image: 'images/话筒 #1.png', angle: -13, x: 38, w: 62, role: '主商品', multiply:true, crop:{ left:3, right:4 } }],
};
const plan = {
  version: 1, enabled: true, category: 'kit', target: 'both', size: 800,
  main: [free, raw('cover.png')],
  detail: [raw('cover.png'), { type: 'section', index: 1 },
    { type: 'grid', title: '组合图', items: [{ image: 'cover.png' }, { image: 'cover.png' }] }],
  specs: [power], includeTable: true,
};
const png = color => {
  const canvas = createCanvas(80, 60);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 80, 60);
  return canvas.toBuffer('image/png');
};

function checkComposition() {
  assert.deepEqual(readShopTable(original, dir), [{ group: '话筒', name: '频率响应', value: '30–15000',
    unit: 'Hz', condition: '±3 dB', model: 'TEST-M' }]);
  const bound = anchorSections(normalizeComposition(plan), original);
  assert.throws(() => normalizeComposition({...plan,main:[{...free,copyLeft:108}]}), /超出范围/);
  assert.equal(bound.detail[1].sectionId, 'room');
  const rows = new Set();
  const resolved = prepareComposition({ ...original, ecommerce: bound }, dir, rows);
  for (const file of [sheet, mainPhoto, background, path.join(dir, 'cover.png')]) assert.ok(rows.has(file), file);
  assert.deepEqual(resolved.sections.map(s => s.type), ['shop_card', 'gallery_story', 'shop_card', 'spec_sheet']);
  assert.equal(resolved.sections.at(-1).groups.length, 2);
  assert.equal(prepareComposition(resolved, dir), resolved);
  assert.equal(original.sections[1].id, 'room');
  const moved = { ...original, sections: [original.sections[1], original.sections[0], original.sections[2]] };
  assert.equal(prepareComposition({ ...moved, ecommerce: bound }, dir).sections[1].title, '图文搭配');
  assert.throws(() => prepareComposition({ sections: [original.sections[0]], ecommerce: bound }, dir), /失效|改变/);
  assert.throws(() => anchorSections(normalizeComposition({ ...plan, detail: [{type:'section', index:2}] }), original));
  const main = prepareComposition({ ...original, ecommerce: { ...plan, target:'main', detail:[], specs:[] } }, dir);
  assert.ok(main.sections.every(s => s.type === 'shop_card'));
  const detail = prepareComposition({ ...original, ecommerce: { ...plan, target:'detail', main:[] } }, dir);
  assert.deepEqual(detail.ecommerce.main, []);
  const manualFiles = new Set();
  const manual = prepareComposition({ ...original, ecommerce: { ...plan, includeTable:false } }, dir, manualFiles);
  assert.equal(manualFiles.has(sheet), false);
  assert.equal(manual.sections.at(-1).groups.length, 1);
  for (const patch of [{ main:[] }, { detail:[] }, { main:[raw('')] }]) {
    assert.throws(() => prepareComposition({ ...original, ecommerce: { ...plan, ...patch } }, dir));
  }
  assert.throws(() => prepareComposition({ ...original, ecommerce: { ...plan, specs:[], includeTable:false } }, dir), /参数/);
  for (const image of ['../cover.png', 'https://invalid.test/cover.png', 'file:cover.png', 'other.yml', 'missing.png']) {
    assert.throws(() => prepareComposition({ ...original, ecommerce: { ...plan, main:[raw(image)] } }, dir));
  }
  for (const patch of [{ size: 599 }, { size: 2401 }, { target: 'unknown' }, { main: Array(21).fill(free) },
    { main: [{ ...free, background:'url(x)' }] }, { main:[{ ...free, items:[{ image:'cover.png', x:101 }] }] },
    { main:[{ ...free, items:[{ image:'cover.png', crop:{ left:40, right:60 } }] }] }]) {
    assert.throws(() => normalizeComposition({ ...plan, ...patch }));
  }
}

let server;
try {
  const out = requireOutputRoot({ rootDir, outRootOverride: path.join(rootDir, '隔离输出') });
  for (const name of ['workflows', 'packs', 'package.json', 'core/studio/server.mjs', ...demoFiles]) {
    fs.cpSync(path.join(source, name), path.join(rootDir, name), { recursive: true });
  }
  for (const folder of [out, path.dirname(sheet), path.dirname(mainPhoto)]) fs.mkdirSync(folder, { recursive:true });
  fs.writeFileSync(specPath, JSON.stringify(original));
  fs.writeFileSync(mainPhoto, png('#ececec'));
  fs.writeFileSync(background, png('#7834aa'));
  fs.writeFileSync(path.join(dir, 'cover.png'), png('#0055ff'));
  fs.writeFileSync(sheet, csv);
  checkComposition();

  const studio = await startStudioServer({ rootDir, port: 0, autoCheck: false });
  server = studio.server;
  const request = (action, body) => fetch(studio.url + '/api/pdp/' + action, body ? {
    method: 'POST', headers: { 'content-type': 'application/json', origin: studio.url }, body: JSON.stringify(body),
  } : {});
  async function json(action, body, status = 200) {
    const res = await request(action, body);
    const data = await res.json();
    assert.equal(res.status, status, action + ' ' + (data.error || res.status));
    return data;
  }
  const product = (folder = dir) => json('product-data?shop=1&dir=' + encodeURIComponent(folder));
  const preview = async (workflow, main = false) => {
    const res = await request('preview?' + new URLSearchParams({
      workflow, sku, imageFit:'contain', compositionPreview:main ? 'main' : 'detail',
    }));
    const html = await res.text();
    assert.equal(res.status, 200, html.slice(0, 150));
    if (main) {
      const size = parseYaml(fs.readFileSync(specPath,'utf8')).ecommerce.size;
      assert.ok(html.includes('name="shop-target" content="both" data-main-size="' + size + '"'));
      assert.ok(html.includes('--page-width: ' + size + 'px'));
    }
    return html.slice(html.indexOf('<body'));
  };
  const query = { workflowId:'ecommerce-detail', sku, imageFit:'contain' };
  const qa = async () => {
    const r = await json('qa', query);
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.match(r.review, /^[a-f\d]{64}$/);
    return r.review;
  };
  const before = await product();
  const flyer = await preview('pdp-generator');
  const legacy = await preview('ecommerce-detail');
  const save = { sku, revision:before.revision, plan };
  assert.equal((await json('shop-plan', save, 400)).code, 'OUTPUT_PATH_REQUIRED');
  assert.equal(fs.readFileSync(specPath, 'utf8'), before.rawYaml);
  saveWorkbenchConfig(rootDir, { paths:{ outputRoot:out } });
  const demo = await product(path.join(rootDir, 'products', 'studio-demo'));
  assert.match((await json('shop-plan', { dir:demo.skuDir, revision:demo.revision, plan }, 400)).error, /只读/);
  await json('shop-plan', { ...save, revision:undefined }, 400);
  await json('shop-plan', { ...save, dir }, 400);
  await json('shop-plan', { ...save, plan:{ ...plan, specs:[{ ...power, condition:'' }] } }, 400);

  // Simulate two editors saving against the exact same snapshot.
  const results = await Promise.all([request('shop-plan', save), request('shop-plan', { ...save, plan:{ ...plan, size:1200 } })]);
  assert.deepEqual(results.map(r => r.status).sort(), [200,409]);
  const saved = await product();
  assert.deepEqual(saved.spec.sections, original.sections);
  assert.deepEqual(parseYaml(saved.rawYaml), saved.spec);
  assert.deepEqual(saved.spec.ecommerce.main[0].items[0].crop, { left:3, top:0, right:4, bottom:0 });
  assert.equal(saved.spec.ecommerce.detail[1].sectionId, 'room');
  assert.equal(saved.shopTable[0].model, 'TEST-M');
  assert.equal((await json('product-data?sku=' + sku)).shopTable, undefined);
  assert.equal(await preview('pdp-generator'), flyer);
  const detail = await preview('ecommerce-detail');
  const main = await preview('ecommerce-detail', true);
  assert.match(main, /轮播 &lt;测试&gt;/);
  assert.match(main, /padding-top:16cqw;padding-left:7.5cqw/);
  assert.match(main, /mix-blend-mode:multiply/);
  assert.match(main, /rotate\(-13deg\)/);
  assert.doesNotMatch(main, /产品技术参数/);
  assert.doesNotMatch(detail, /原始页脚|轮播|原始彩页/);
  assert.match(detail, /图文搭配[\s\S]*组合图[\s\S]*产品技术参数/);
  assert.equal(detail.match(/data-slice="shop-specs"/g)?.length, 1);
  assert.match(detail, /30–15000 Hz（±3 dB）/);

  const first = await qa();
  fs.writeFileSync(sheet, csv.replace('15000', '14000'));
  assert.notEqual(await qa(), first);
  await json('run', { ...query, review:first, batch:true }, 409);
  assert.match(await preview('ecommerce-detail'), /14000 Hz/);
  fs.writeFileSync(sheet, csv);
  assert.equal(await qa(), first);
  for (const file of [mainPhoto, background]) {
    const prior = fs.readFileSync(file);
    fs.writeFileSync(file, png('#ea7340'));
    assert.notEqual(await qa(), first, '主图独有的引用也应纳入复核');
    fs.writeFileSync(file, prior);
  }
  const disabled = await json('shop-plan', { dir, revision:saved.revision, plan:{ ...saved.spec.ecommerce, enabled:false } });
  assert.equal(await preview('ecommerce-detail'), legacy);
  const off = await product();
  assert.deepEqual(off.spec.ecommerce.main, saved.spec.ecommerce.main);
  assert.equal(off.revision, disabled.revision);
  await json('shop-plan', { ...save, plan:saved.spec.ecommerce, revision:disabled.revision });
  assert.equal(await preview('ecommerce-detail'), detail);
  assert.equal(await preview('pdp-generator'), flyer);
  assert.deepEqual(fs.readdirSync(out), []);
  console.log('✓ 电商组合、参数规范、素材与表格复核、并发保存、只读与输出门禁、工作流隔离和重新启用通过。');
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  if (path.dirname(fs.realpathSync(rootDir)) === parent && path.basename(rootDir).startsWith('.workbench-shop-')) {
    fs.rmSync(rootDir, { recursive:true, force:true });
  }
}
