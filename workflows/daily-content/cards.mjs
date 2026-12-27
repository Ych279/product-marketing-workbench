import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../../core/browser.mjs';

// No automatic label or slogan. The two text nodes below are the exact
// strings counted as a second appearance by the editorial review.
function layout(image, hasCaption) {
  const photo = image ? 'data:' + image.mimeType + ';base64,' + image.bytes.toString('base64') : '';
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<style>
* {box-sizing:border-box;margin:0}
body {width:540px;height:720px;background:#faf6ed;color:#152634;
  font-family:"Microsoft YaHei","PingFang SC",system-ui,sans-serif}
main {position:relative;width:100%;height:100%;overflow:hidden;display:grid;padding:32px 32px 30px;
  grid-template-rows:18px auto minmax(240px,1fr) auto;gap:20px}
header {display:flex;align-items:center;gap:8px}
header i {width:18px;height:18px;background:#d96533;border-radius:50%}
header i + i {background:#152634}
header::after {content:"";flex:1;border-top:1.5px solid currentColor;margin-left:6px}
h1, p {font-weight:800;line-height:1.19;overflow-wrap:anywhere;text-wrap:balance}
h1 {letter-spacing:-.035em;max-height:202px}
p {font-weight:500;line-height:1.42;max-height:150px;text-wrap:pretty}
footer {border-left:5px solid #d96533;padding-left:16px;align-self:center}
figure {isolation:isolate;position:relative;overflow:hidden;border-radius:6px}
img {position:absolute;inset:0;width:100%;height:100%;object-fit:contain}
.plain {grid-template-rows:18px minmax(220px,1fr) auto 150px;align-items:center;gap:30px}
.plain h1 {max-height:260px}
.plain footer {grid-row:3}
.plain figure {grid-row:4;height:100%;background:none;border-radius:0}
.plain figure::before,.plain figure::after {content:"";position:absolute;width:294px;height:294px;border-radius:50%;
  left:0;top:0;background:repeating-radial-gradient(circle at center,#163544 0 2px,transparent 3px 11px)}
.plain figure::after {width:250px;height:250px;background:#d96533;left:auto;right:0;top:24px;mix-blend-mode:multiply}
.plain p {max-height:172px}
.no-caption:not(.plain) {grid-template-rows:18px auto minmax(280px,1fr)}
.no-caption footer {display:none}
.no-caption.plain {grid-template-rows:18px 1fr 180px}
.no-caption.plain figure {grid-row:3}
</style></head>
<body><main class="${photo ? '' : 'plain'} ${hasCaption ? '' : 'no-caption'}">
<header><i></i><i></i></header><h1></h1>
<figure>${photo ? '<img alt="" src="' + photo + '">' : ''}</figure>
<footer><p></p></footer></main></body></html>`;
}

export async function renderCard({ article, image }) {
  if (article.platform !== 'xiaohongshu' || !article.title?.trim()) throw new Error('请先填写小红书卡片标题。');
  if (image && (!Buffer.isBuffer(image.bytes) || !['image/png', 'image/jpeg', 'image/svg+xml'].includes(image.mimeType))) {
    throw new Error('当前配图不可用。');
  }
  if (image?.mimeType === 'image/svg+xml' && !article.demo) throw new Error('请使用已核对的 PNG 或 JPEG 图片。');
  const browser = await chromium.launch({ executablePath: requireLocalBrowser(), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 540, height: 720 }, deviceScaleFactor: 2, offline: true });
    await page.route('**/*', route => route.abort());
    await page.setContent(layout(image, !!article.extra));
    await page.evaluate(async ({ title, extra }) => {
      const heading = document.querySelector('h1'), caption = document.querySelector('p');
      heading.textContent = title;
      caption.textContent = extra;
      await document.fonts.ready;
      for (const img of document.images) {
        try { await img.decode(); } catch { throw new Error('无法解码卡片配图，请重新选择。'); }
      }
      function fit(el, initial, minimum) {
        if (!el.textContent) return;
        const limit = parseFloat(getComputedStyle(el).maxHeight);
        el.style.maxHeight = 'none';
        for (let n = initial; n >= minimum; n -= 1) {
          el.style.fontSize = n + 'px';
          if (el.getBoundingClientRect().height <= limit && el.scrollWidth <= el.clientWidth + 1) return;
        }
        throw new Error('卡片文字过多，请精简标题或附文后再试。');
      }
      fit(heading, document.images.length ? 68 : 75, 26);
      fit(caption, 29, 15);
      const main = document.querySelector('main');
      const photo = document.images[0];
      if (photo) {
        const box = photo.parentElement;
        const available = box.clientHeight;
        const natural = box.clientWidth * photo.naturalHeight / photo.naturalWidth;
        if (available > natural) {
          const diff = available - natural;
          main.style.gridTemplateRows = '18px auto minmax(0, 1fr)' + (extra ? ' auto' : '');
          main.style.rowGap = Math.min(42, 20 + diff / (extra ? 3 : 2)) + 'px';
        }
      }
      if (main.scrollHeight > main.clientHeight + 1) throw new Error('卡片超出画布，请精简文字。');
    }, { title: article.title, extra: article.extra || '' });
    return await page.screenshot({ type: 'png', animations: 'disabled', scale: 'device' });
  } finally { await browser.close(); }
}
