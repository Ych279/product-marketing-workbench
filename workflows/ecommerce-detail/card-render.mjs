// Shared by the editor and Chromium export. This file is also served as a
// browser module, so image URLs and logo markup are supplied by the caller.
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => entities[c]);

// This changes the image's view box before object-fit is applied. Browsers
// without object-view-box support keep the original, uncropped image.
function cropStyle(crop) {
  if (!crop) return '';
  const margins = ['top', 'right', 'bottom', 'left'].map(side => crop[side] ?? 0);
  if (!margins.every(n => Number.isFinite(n) && n >= 0 && n <= 99)
      || margins[0] + margins[2] >= 100 || margins[1] + margins[3] >= 100 || !margins.some(Boolean)) return '';
  return ` style="object-view-box:inset(${margins.join('% ')}%)"`;
}

export const shopCss = `
  .shop-card {
    position:relative; display:block; width:100%; padding:0; margin:0; isolation:isolate;
    overflow:hidden; container-type:inline-size; color:var(--shop-ink); background-color:var(--shop-bg);
    font-family:"Microsoft YaHei UI","Microsoft YaHei","PingFang SC",sans-serif;
  }
  .shop-card, .shop-card * { box-sizing:border-box; }
  .shop-card--square { aspect-ratio:1; }
  .shop-card img { display:block; margin:0; padding:0; max-width:100%; }
  .shop-card .shop-raw { width:100%; height:auto; object-fit:contain; }
  .shop-card--square .shop-raw { position:absolute; inset:0; height:100%; }
  .shop-card .shop-background { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; }
  .shop-card .shop-layer { position:absolute; transform-origin:center; }
  .shop-card :is(.shop-layer,.shop-tile)>img { width:100%; height:100%; object-fit:contain; }
  .shop-card .shop-grid { position:absolute; inset:0; display:grid; gap:1cqw; padding:3cqw;
    grid-template-columns:repeat(2,minmax(0,1fr)); grid-auto-rows:minmax(0,1fr); }
  .shop-card .shop-grid-1 { grid-template-columns:1fr; }
  .shop-card .shop-grid-3 .shop-tile:first-child { grid-row:span 2; }
  .shop-card .shop-tile { position:relative; overflow:hidden; border-radius:1.25cqw; }
  .shop-card .shop-copy { position:absolute; top:0; left:0; width:100%; padding:5cqw 5.5cqw 1cqw;
    overflow-wrap:anywhere; white-space:pre-line; text-align:left; pointer-events:none; }
  .shop-card .shop-title { margin:0; padding:0; font-weight:800; font-size:var(--shop-title-size);
    line-height:1.21; letter-spacing:-.018em; text-wrap:balance; color:inherit; }
  .shop-card .shop-subtitle { margin:0; padding:0; font-size:3.25cqw; line-height:1.45; font-weight:500; color:inherit; }
  .shop-card .shop-title + .shop-subtitle { margin-top:1.25cqw; }
  .shop-card:has(.shop-background) .shop-copy { padding-bottom:7cqw; color:#fff;
    background:linear-gradient(180deg,rgba(0,0,0,.81),rgba(0,0,0,.53) 60%,transparent); }
  .shop-card.shop-card--grid .shop-foreground { position:absolute; inset:0; display:flex; flex-direction:column; }
  .shop-card.shop-card--grid .shop-copy { position:relative; }
  .shop-card.shop-card--grid .shop-grid { position:relative; flex:1; min-height:0; }
  .shop-card .pdp-logo-row { position:absolute; inset:2.5cqw 4cqw auto; margin:0; pointer-events:none; }
  .shop-card .pdp-logo-row img { max-width:32cqw; max-height:8cqw; }
  .shop-card:has(.pdp-logo-row) .shop-copy { padding-top:12cqw; }
`;

// The caller validates the saved design. During editing a new slot can be
// temporarily blank; never turn an empty URL into a request to the current page.
export function renderShopCard(card, { src, square = false, id, logoHtml = '', productPhoto } = {}) {
  const color = /^#[a-f0-9]{6}$/i.test(card.background) ? card.background : '#111b2a';
  const [r, g, b] = color.slice(1).match(/../g).map(v => parseInt(v, 16));
  const ink = r * .299 + g * .587 + b * .114 > 143 ? '#101928' : '#ffffff';
  const layout = ['raw', 'grid', 'free'].includes(card.type) ? card.type : 'raw';
  const image = (file, cls, alt, { fit, crop } = {}) => {
    if (!file) return '';
    const attrs = fit && productPhoto ? productPhoto(file) : `src="${escape(src(file))}"`;
    return `<img class="${cls}" ${attrs}${cropStyle(crop)} alt="${escape(alt)}" draggable="false">`;
  };
  const items = card.items || [];
  let body = '';
  if (layout === 'raw') {
    body = image(items[0]?.image, 'shop-raw', card.title || '商品成图');
  } else {
    if (layout === 'free' && card.backgroundImage) body = image(card.backgroundImage, 'shop-background', '背景');
    const titleSize = String(card.title || '').replace(/[^\x00-\x7f]/g, 'xx').length > 24 ? '5.3cqw' : '6.6cqw';
    // Use padding so the overflow check also measures the chosen offset.
    const top = layout === 'free' && Number.isFinite(card.copyTop)
      ? ';padding-top:' + Math.max(card.copyTop, logoHtml ? 12 : 0) + 'cqw' : '';
    const left = layout === 'free' && Number.isFinite(card.copyLeft)
      ? ';padding-left:' + card.copyLeft + 'cqw' : '';
    const copy = card.title || card.subtitle
      ? `<div class="shop-copy" style="--shop-title-size:${titleSize}${top}${left}">` +
        (card.title ? `<h2 class="shop-title">${escape(card.title)}</h2>` : '') +
        (card.subtitle ? `<p class="shop-subtitle">${escape(card.subtitle)}</p>` : '') + '</div>'
      : '';
    if (layout === 'grid') {
      const tiles = items.map((it, i) => `<div class="shop-tile">${image(it.image, 'shop-photo', '拼图素材 ' + (i + 1), { fit: true })}</div>`);
      body += `<div class="shop-foreground">${copy}<div class="shop-grid shop-grid-${items.length}">${tiles.join('')}</div></div>`;
    } else {
      body += items.map((it, i) => {
        const style = `left:${Number(it.x)}%;top:${Number(it.y)}%;width:${Number(it.w)}%;height:${Number(it.h)}%;` +
          `transform:translate(-50%,-50%) rotate(${Number(it.angle || 0)}deg)` +
          (it.multiply ? ';mix-blend-mode:multiply' : '');
        return `<div class="shop-layer" data-layer="${i}" style="${style}">${image(it.image, 'shop-photo', '产品素材 ' + (i + 1), { crop: it.crop })}</div>`;
      }).join('') + copy;
    }
  }
  const slice = id ? ` data-slice="${escape(id)}"` : '';
  const shape = square || layout !== 'raw' ? ' shop-card--square' : '';
  return `<section class="shop-card shop-card--${layout}${shape}"${slice} style="--shop-bg:${color};--shop-ink:${ink}">${body}${logoHtml}</section>`;
}
