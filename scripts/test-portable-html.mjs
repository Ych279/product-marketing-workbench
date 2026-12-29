// Offline regression using only the public demo artwork and fictional data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { chromium } from 'playwright-core';
import { addLogo } from '../core/brand-logos.mjs';
import { requireLocalBrowser } from '../core/browser.mjs';
import { requireOutputRoot } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { runWorkflow } from '../core/runner.mjs';
import { renderWorkflowPage } from '../workflows/pdp-generator/renderer.mjs';

const { values } = parseArgs({ options: { 'out-root': { type: 'string' } } });
const appRoot = path.resolve(import.meta.dirname, '..');
const parent = requireOutputRoot({ rootDir: appRoot, outRootOverride: values['out-root'] ?? os.tmpdir() });
fs.mkdirSync(parent, { recursive: true });
const tmp = fs.mkdtempSync(path.join(parent, 'portable-html-'));
let browser;
try {
  const rootDir = prepareDesktopWorkspace({ appRoot, workspace: path.join(tmp, '原工作空间') });
  const outRoot = requireOutputRoot({ rootDir, outRootOverride: path.join(tmp, '导出') });
  const skuDir = path.join(rootDir, 'products', 'LAB-PORTABLE');
  const images = path.join(skuDir, 'images');
  fs.mkdirSync(images, { recursive: true });
  const demo = name => fs.readFileSync(path.join(rootDir, 'products', 'studio-demo', 'images', name));
  const photo = '音箱 #1.png';
  const canvas = createCanvas(480, 300);
  const g = canvas.getContext('2d');
  g.drawImage(await loadImage(demo('pair.svg')), 0, 0, 480, 300);
  fs.writeFileSync(path.join(images, photo), canvas.toBuffer('image/png'));
  fs.writeFileSync(path.join(skuDir, 'story.JPEG'), canvas.toBuffer('image/jpeg'));
  fs.writeFileSync(path.join(images, 'table.webp'), canvas.toBuffer('image/webp'));
  fs.writeFileSync(path.join(images, 'detail.svg'), demo('amber.svg'));
  fs.writeFileSync(path.join(skuDir, '型号.csv'), '型号,产品图,颜色\nLAB-PORTABLE,table.webp,示例色\n');
  const logo = await addLogo(rootDir, { name: '样品标识.png', outRoot }, canvas.toBuffer('image/png'));
  const spec = {
    meta: { model: 'LAB-PORTABLE', title: '虚构音箱' },
    sections: [
      { type: 'hero', image: photo },
      { type: 'highlights', items: [{ title: '外观示意', image: 'images/detail.svg' }] },
      { type: 'gallery_story', title: '桌面搭配', image: 'story.JPEG', image_fit: 'template' },
      { type: 'image_table', csv: '型号.csv' },
      { type: 'io_diagram', image: 'detail.svg', ports: [{ name: '示意位置', x: 50, y: 40 }] },
      { type: 'spec_sheet', id: 'dimensions', title: '参数',
        groups: [{ title: '型号信息', rows: [{ label: '类型', value: '示例音箱' }] }] },
      { type: 'spec_sheet', id: 'extra', footnote: '仅用于演示。' },
    ],
    ecommerce: {
      version: 1, enabled: true, category: 'speaker', target: 'both', size: 600,
      main: [
        { type: 'free', backgroundImage: 'story.JPEG', items: [{ image: 'detail.svg' }] },
        { type: 'raw', items: [{ image: photo }] },
      ],
      detail: [
        { type: 'grid', items: [{ image: photo }, { image: 'detail.svg' }] },
        { type: 'section', index: 2 },
      ],
    },
  };
  fs.writeFileSync(path.join(skuDir, 'spec.yaml'), JSON.stringify(spec));
  const pageOptions = { rootDir, skuDir, spec, templateId: 'catalog-clean', flyerExtras: 'notes' };
  const preview = await renderWorkflowPage({ ...pageOptions, imgUrlTransform: name => '/assets/' + name });
  assert.match(preview.html, /src="\/assets\/音箱 #1.png"/);
  assert.match(preview.html, /data-slice="dimensions" data-spec-sheet="true"/);
  assert.match(preview.html, /data-slice="extra" data-spec-sheet="empty"/);
  assert.doesNotMatch(preview.html, /data:image\//);

  fs.writeFileSync(path.join(skuDir, 'wrong.png'), 'not an image');
  fs.writeFileSync(path.join(skuDir, 'photo.jpg'), canvas.toBuffer('image/png'));
  const mislabeled = await renderWorkflowPage({
    ...pageOptions, portable: true, spec: { sections: [{ type: 'hero', image: 'photo.jpg' }] },
  });
  assert.match(mislabeled.html, /src="data:image\/png;base64,/);
  fs.writeFileSync(path.join(skuDir, 'disguised.jpg'), demo('amber.svg'));
  fs.writeFileSync(path.join(skuDir, 'page.svg'), '<html><body>' + demo('amber.svg') + '</body></html>');
  const outside = path.join(rootDir, 'products', 'outside.png');
  fs.writeFileSync(outside, canvas.toBuffer('image/png'));
  const invalid = ['../outside.png', 'https://invalid.test/file.jpg', 'file:///photo.png', 'data:image/png;base64,AA==',
    'spec.yaml', 'wrong.png', 'page.svg', 'disguised.jpg', 'missing.jpg', 'file:alternate.png'];
  try {
    fs.linkSync(outside, path.join(images, 'linked.png'));
    invalid.push('linked.png');
  } catch (err) {
    if (!['ENOSYS', 'ENOTSUP', 'EPERM'].includes(err.code)) throw err;
  }
  for (const image of invalid) {
    await assert.rejects(renderWorkflowPage({
      ...pageOptions, portable: true, imageFit: { mode: 'auto' },
      spec: { sections: [{ type: 'hero', image }] },
    }), /产品图|本地图片/);
  }
  await assert.rejects(renderWorkflowPage({
    ...pageOptions, portable: true, logo: { src: 'file:///logo.png' },
  }), /Logo/);

  const options = { dir: skuDir, outRoot, quiet: true };
  const flyer = await runWorkflow({ rootDir, workflowId: 'pdp-generator',
    options: { ...options, template: 'stage-teal', logo: logo.id, flyerOutputs: 'html', flyerExtras: 'notes' } });
  const shop = await runWorkflow({ rootDir, workflowId: 'ecommerce-detail',
    options: { ...options, template: 'ecom-clean-light', format: 'jpg', scale: 1 } });
  const targets = [
    [flyer.state.htmlPath, '彩页', 6, ['true', 'empty']],
    [shop.state.mainHtmlPath, '电商主图', 3, []],
    [shop.state.htmlPath, '电商详情', 3, ['true']],
  ];
  // Make both the original files and the original directory layout unavailable.
  fs.renameSync(rootDir, path.join(tmp, '已移走的工作空间'));
  browser = await chromium.launch({ executablePath: requireLocalBrowser(), headless: true });
  for (const [file, label, imageCount, markers] of targets) {
    const folder = path.join(tmp, label + ' # 单文件');
    fs.mkdirSync(folder);
    const moved = path.join(folder, path.basename(file));
    fs.copyFileSync(file, moved);
    const html = fs.readFileSync(moved, 'utf8');
    assert.match(html, /img-src data:;/);
    assert.doesNotMatch(html, /file:|原工作空间|音箱 #1.png|story\.JPEG|detail\.svg|table\.webp/);
    const page = await browser.newPage({ offline: true, viewport: { width: 750, height: 600 } });
    const requests = [];
    page.on('request', req => requests.push(req.url()));
    await page.goto(pathToFileURL(moved).href);
    const result = await page.evaluate(async () => {
      const images = Array.from(document.images);
      await Promise.all(images.map(image => image.decode()));
      return {
        count: images.length,
        visible: images.every(image => image.currentSrc.startsWith('data:image/') &&
          image.naturalWidth && image.naturalHeight && image.offsetWidth && image.offsetHeight),
        markers: Array.from(document.querySelectorAll('[data-spec-sheet]'), el => el.dataset.specSheet),
      };
    });
    assert.deepEqual(result, { count: imageCount, visible: true, markers }, label);
    assert.deepEqual(requests, [pathToFileURL(moved).href]);
    if (values['out-root']) await page.screenshot({ path: path.join(tmp, label + '.png'), fullPage: true });
    await page.close();
    console.log('✓', label, imageCount, '张内嵌图片均能离线显示');
  }
  if (values['out-root']) console.log('虚构样品验收目录', tmp);
} finally {
  await browser?.close();
  if (!values['out-root'] && path.dirname(tmp) === parent && path.basename(tmp).startsWith('portable-html-')) {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
