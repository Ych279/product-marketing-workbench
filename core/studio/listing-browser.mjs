import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../browser.mjs';
import { assistEditor } from './listing-fill.mjs';

// Only Studio creates this session. No cookie import, saved profile, remote debugging
// address, arbitrary navigation target, page content or browser handles are exposed.
const shops = {
  jd: { name: '京东', home: 'https://shop.jd.com/', hosts: ['shop.jd.com', 'ware.shop.jd.com'] },
  pdd: { name: '拼多多', home: 'https://mms.pinduoduo.com/', hosts: ['mms.pinduoduo.com'] },
};

function merchantRoute(shop, url) {
  if (!URL.canParse(url)) return '';
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.port || u.username || u.password || !shop.hosts.includes(u.hostname)) return '';
  const route = u.pathname + (u.hash.startsWith('#/') ? u.hash.slice(1).split('?')[0] : '');
  return /login|passport|captcha|verify|security|oauth/i.test(route) ? '' : route;
}

function editRoute(route) {
  // The shop's shell may use a hash router. Ignore query, tracking and return URLs.
  const parts = route.replace(/([a-z])([A-Z])/g, '$1/$2').toLowerCase().split(/[/_.-]+/);
  return parts.some(part => ['goods', 'ware', 'product', 'item'].includes(part)) &&
    parts.some(part => ['new', 'add', 'publish', 'create', 'edit', 'modify', 'release', 'update'].includes(part));
}

async function editor(context, shop) {
  const matches = [];
  for (const page of context.pages()) {
    if (!merchantRoute(shop, page.url())) continue;
    for (const frame of page.frames()) {
      const url = frame.url(), route = merchantRoute(shop, url);
      if (!editRoute(route)) continue;
      if (frame.parentFrame()) {
        if (frame.parentFrame() !== page.mainFrame()) continue;
        const visible = await frame.frameElement().then(async el => {
          try { return await el.isVisible(); } finally { await el.dispose(); }
        }).catch(() => false);
        if (!visible) continue;
      }
      matches.push({ frame, url, top: page.url() });
    }
  }
  if (matches.length > 1) throw new Error('检测到多个商品编辑页。请仅保留本次要填写的页面，再核对店铺。');
  if (!matches.length) throw new Error(`请在工作台打开的${shop.name}窗口完成登录和验证，核对店铺，选择类目并进入发布商品编辑页。当前页面尚未识别。`);
  return matches[0];
}

function imagePayloads(files, slot) {
  let total = 0;
  return files.map(({ path: file, sha256 }, i) => {
    const ext = path.extname(file).toLowerCase();
    if (!path.isAbsolute(file) || !['.jpg', '.jpeg', '.png'].includes(ext)) throw new Error('请使用本地成品图。');
    const info = fs.lstatSync(file);
    if (!info.isFile() ||
        (total += info.size) > 48 * 1024 ** 2) throw new Error('无法安全交给网页的图片。');
    const buffer = fs.readFileSync(file);
    if (createHash('sha256').update(buffer).digest('hex') !== sha256) throw new Error('成品有变化。');
    return { buffer, name: slot + '-' + String(i + 1).padStart(2, '0') + ext,
      mimeType: ext === '.png' ? 'image/png' : 'image/jpeg' };
  });
}

async function assist(context, shop, { platform, fields, main, detail }) {
  const { frame, url, top } = await editor(context, shop);
  const current = () => !frame.isDetached() && frame.page().url() === top && frame.url() === url;
  const changed = new Error('商家页面有变化，部分内容可能已填写。请先在后台核对，避免重复上传。');
  const ready = async () => {
    if (!current() || frame.parentFrame() &&
        !await frame.page().evaluate(assistEditor, { url: top, checkOnly: true }).catch(() => false)) throw changed;
  };
  await ready();
  const { filled, skipped, problem } = await frame.evaluate(assistEditor, { platform, fields, url }).catch(() => { throw changed; });
  if (problem) throw new Error(problem);
  for (const [slot, label, files] of [['main', '主图', main], ['detail', '详情图', detail]]) {
    if (!files?.length) continue;
    await ready();
    const formats = files.map(file => path.extname(file.path).toLowerCase());
    const handle = await frame.evaluateHandle(assistEditor, { slot, url, formats, expectedTitle: fields.title })
      .catch(() => { throw changed; });
    try {
      if (!handle.asElement()) {
        skipped.push(label + '（请在后台检查已有图片或手动上传）');
        continue;
      }
      let payload;
      try { payload = imagePayloads(files, slot); }
      catch { throw new Error(label + '内容已变化、格式无效或这组超过 48 MiB。请重新核对已填内容及成品后手动上传。'); }
      if (!current()) throw changed;
      // Pin the actual input, not a selector that might resolve on a new page.
      await handle.asElement().setInputFiles(payload, { timeout: 8_000 }).catch(() => { throw changed; });
      filled.push(label + '（已选择 ' + files.length + ' 张，请核对上传结果）');
    } finally { await handle.dispose().catch(() => {}); }
  }
  if (!current()) throw changed;
  return { platform, filled, skipped, message: '仅在商家页面辅助填写，未提交。请检查店铺、字段、图片顺序和上传结果，补齐未填项后在平台本人确认发布。' };
}

export function createListingBrowser({ launch = options => chromium.launch(options) } = {}) {
  let browser, busy = false;
  const contexts = new Map();
  async function run(platform, action) {
    if (!['jd', 'pdd'].includes(platform)) throw new Error('请先选择京东或拼多多。');
    if (busy) throw new Error('正在操作商家窗口，请勿重复执行。');
    busy = true;
    try { return await action(shops[platform]); }
    finally { busy = false; }
  }
  return {
    open(platform) {
      return run(platform, async shop => {
        const executablePath = requireLocalBrowser();
        try {
          if (!browser?.isConnected()) {
            contexts.clear();
            browser = await launch({ executablePath, headless: false, chromiumSandbox: true });
          }
          let context = contexts.get(platform);
          if (!context?.pages().length) {
            await context?.close().catch(() => {});
            context = await browser.newContext({ viewport: null, acceptDownloads: false });
            contexts.set(platform, context);
          }
          const pages = context.pages().filter(p => merchantRoute(shop, p.url()));
          const page = pages.find(p => editRoute(merchantRoute(shop, p.url()))) || pages[0] || await context.newPage();
          if (page.url() === 'about:blank') {
            await page.goto(shop.home, { waitUntil: 'commit', timeout: 20_000 });
          }
          await page.bringToFront();
          return { platform, message: `请在${shop.name}窗口登录、核对店铺并进入唯一的商品发布编辑页。选择类目后，回到工作台确认填写。` };
        } catch { throw new Error('无法打开商家后台，请检查浏览器和网络连接后重试。'); }
      });
    },
    fill(draft) {
      return run(draft.platform, async shop => {
        const context = contexts.get(draft.platform);
        if (!browser?.isConnected() || !context?.pages().length) throw new Error(`请先打开${shop.name}商家窗口。`);
        return assist(context, shop, draft);
      });
    },
    async close() {
      contexts.clear();
      await browser?.close().catch(() => {});
      browser = undefined;
    },
  };
}
