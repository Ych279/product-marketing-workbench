import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { requireOutputRoot } from '../core/config.mjs';
import { createListingBrowser } from '../core/studio/listing-browser.mjs';

const rootDir = path.resolve(import.meta.dirname, '..');
const testParent = fs.realpathSync(path.join(rootDir, 'node_modules'));
const output = requireOutputRoot({ rootDir, outRootOverride: testParent });
const temp = fs.mkdtempSync(path.join(output, '.listing-browser-'));
const image = path.join(temp, '私有目录和名称.png');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const main = [{ path: image, sha256: createHash('sha256').update(png).digest('hex') }];
const detail = [...main, ...main];
const fields = {
  title: '测试商品标题', subtitle: '副标题', description: '演示商品', model: '测试型号',
  category: '音响设备', freight: '标准', brand: '测试品牌',
  attributes: [{name: '防水等级',value: '测试等级'}, { name: '密码', value: '不得填写' }],
  skus: [
    { name: '小号', code: 'test1', price: '50.01', groupPrice: '41.10', stock: '10' },
    { name: '大号', code: 'test2', price: '52.02', groupPrice: '42.20', stock: '0' },
  ],
};
const editor = `<!doctype html><meta charset="utf-8"><form>
<label>商品名称<input id=t></label>
<textarea placeholder="请输入商品描述"></textarea>
<input aria-label="副标题" readonly>
<input aria-label="型号" value="保留已有值">
<input aria-label="品牌"><input aria-label="品牌">
<input aria-label="防水等级">
<input aria-label="密码"><input type="hidden" name="hidden">
<label for="freight">运费模板</label><select id="freight"><option value="">请选择</option><option value="1">标准</option></select>
<table><thead><tr><th>规格名称</th><th>商家编码</th><th>单买价（元）</th><th>拼团价</th><th>库存</th></tr></thead>
<tbody><tr><td>大号</td><td><input></td><td><input></td><td><input></td><td><input type=number></td></tr>
<tr><td>小号</td><td><input></td><td><input></td><td><input></td><td><input type=number></td></tr></tbody></table>
<fieldset><legend>商品轮播图</legend><input type=file hidden accept="image/*"></fieldset>
<fieldset><legend>商品详情图</legend><input type=file multiple accept=".png,.jpg"></fieldset>
<input type=file aria-label="营业执照"><button type=submit>确认发布</button></form>
<script>window.changes = 0;window.clicks = 0;
document.addEventListener('click', () => clicks++);
document.addEventListener('submit', e=>{clicks++; e.preventDefault()});
document.addEventListener('input', () => changes++);</script>`;
let engine, requests = 0;
const contexts = [];
// Intercept every request, including the first navigation. Never contact either platform.
const session = createListingBrowser({
  launch: async options => {
    engine = await chromium.launch({ ...options, headless: true });
    return {
      isConnected: () => engine.isConnected(),
      close: () => engine.close(),
      async newContext(opts) {
        const context = await engine.newContext({ ...opts, serviceWorkers: 'block' });
        await context.route('**/*', route => {
          if (route.request().resourceType() === 'document' && route.request().method() === 'GET') {
            return route.fulfill({ contentType: 'text/html', body: editor });
          }
          requests++;
          return route.abort();
        });
        contexts.push(context);
        return context;
      },
    };
  },
});
try {
  fs.writeFileSync(image, png, { flag: 'wx' });
  const fill = (platform = 'pdd', data = fields) => session.fill({ platform, fields: data, main, detail });
  await assert.rejects(session.open('https://invalid.example/'), /京东或拼多多/);
  await assert.rejects(fill(), /请先打开/);
  await session.open('pdd');
  const [page] = contexts[0].pages();
  assert.equal(page.url(), 'https://mms.pinduoduo.com/');
  const route = 'https://mms.pinduoduo.com/goods/goods_add/index';
  for (const address of ['https://mms.pinduoduo.com/login/', route.replace('https:', 'http:'),
    route.replace('.com/', '.com.invalid/'), 'https://mms.pinduoduo.com/goods/list',
    'https://mms.pinduoduo.com/goods/address', 'https://mms.pinduoduo.com/goods/preview?from=add',
    'https://mms.pinduoduo.com/login/?from=/goods/goods_add', 'https://shop.jd.com/ware/add']) {
    await page.goto(address);
    await assert.rejects(fill(), /未识别/);
    assert.equal(await page.locator('#t').inputValue(), '');
  }
  await page.goto(route);
  const second = await contexts[0].newPage();
  await second.goto(route);
  await assert.rejects(fill(), /多个商品编辑页/);
  await second.close();
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<input type=password>'));
  await assert.rejects(fill(), /登录或验证/);
  await page.reload();
  await page.locator('#t').fill('不同商品');
  await assert.rejects(fill(), /混填/);
  assert.equal(await page.locator('textarea').inputValue(), '');
  await page.reload();
  const result = await fill();
  assert.equal(await page.locator('#t').inputValue(), fields.title);
  assert.equal(await page.locator('textarea').inputValue(), fields.description);
  assert.equal(await page.locator('[aria-label="型号"]').inputValue(), '保留已有值');
  assert.equal(await page.locator('[aria-label="密码"]').inputValue(), '');
  assert.ok(result.skipped.includes('副标题') && result.skipped.includes('品牌'));
  assert.equal(await page.locator('[aria-label="防水等级"]').inputValue(), '测试等级');
  assert.equal(await page.locator('#freight').inputValue(), '1');
  assert.deepEqual(await page.locator('tr input').evaluateAll(els => els.map(el=>el.value)),
    ['test2','52.02','42.20','0','test1','50.01','41.10','10']);
  assert.deepEqual(await page.locator('[type=file]').evaluateAll(els => els.map(el=>Array.from(el.files, f=>f.name))),
    [['main-01.png'],['detail-01.png','detail-02.png'],[]]);
  assert.equal(await page.evaluate(()=>window.clicks), 0);
  const changes = await page.evaluate(()=>window.changes);
  assert.ok(changes > 0);
  assert.equal((await fill()).filled.length, 0);
  assert.equal(await page.evaluate(()=>window.changes), changes);
  await session.open('jd');
  assert.notEqual(contexts[0], contexts[1]);
  const [jd] = contexts[1].pages();
  assert.equal(jd.url(), 'https://shop.jd.com/');
  await jd.goto('https://ware.shop.jd.com/rest/ware/add');
  await jd.setContent(`<form><input placeholder="请输入商品标题"><input aria-label="京东价"><input aria-label="库存">
    <fieldset><legend>主图</legend><input type=file multiple></fieldset>
    <fieldset><legend>商品详情</legend><input type=file></fieldset></form>`);
  const single = { ...fields, skus:[fields.skus[0]] };
  fs.writeFileSync(image, 'tamper');
  await assert.rejects(fill('jd',single), /已变化/);
  fs.writeFileSync(image, png);
  await jd.evaluate(()=>document.querySelector('fieldset').insertAdjacentHTML('beforeend', '<img src="data:,">'));
  const partial = await fill('jd',single);
  assert.equal(await jd.locator('[aria-label="京东价"]').inputValue(), '50.01');
  assert.equal(await jd.locator('[aria-label="库存"]').inputValue(), '10');
  assert.ok(partial.skipped.some(s=>s.startsWith('主图')) && partial.skipped.some(s=>s.startsWith('详情图')));
  assert.equal(await jd.locator('[type=file]').evaluateAll(els=>els.flatMap(el=>Array.from(el.files)).length), 0);
  await jd.goto('https://shop.jd.com/');
  await jd.setContent('<input autocomplete="one-time-code"><iframe src="https://ware.shop.jd.com/rest/ware/warePublish"></iframe>');
  const inner = jd.frameLocator('iframe');
  await inner.locator('#t').waitFor();
  await assert.rejects(fill('jd',single), /变化/);
  assert.equal(await inner.locator('#t').inputValue(), '');
  await jd.locator('input').evaluate(el=>el.remove());
  await fill('jd',single);
  assert.equal(await inner.locator('#t').inputValue(), fields.title);
  assert.equal(await inner.locator('tr input').first().inputValue(), '');
  assert.equal(await inner.locator('tr input').nth(1).inputValue(), '');
  assert.equal(await inner.locator('tr input').nth(2).inputValue(), '');
  assert.equal(requests, 0);
  await session.close();
  await assert.rejects(fill(), /请先打开/);
  console.log('✓ 京东与拼多多离线辅助填写、SKU 识别、图片分区与摘要、登录拦截、空值保护、拒绝误站点与多个编辑页，全程无点击和提交。');
} finally {
  await session.close();
  if (path.dirname(fs.realpathSync(temp)) === testParent && path.basename(temp).startsWith('.listing-browser-')) {
    if (fs.existsSync(image)) fs.unlinkSync(image);
    fs.rmdirSync(temp);
  }
}
