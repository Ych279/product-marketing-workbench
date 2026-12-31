// Shared by the editor and Chromium export. This file is also served as a
// browser module, so image URLs and logo markup are supplied by the caller.
import { posterCss, renderPoster, shopSkin } from './poster.mjs';
import { kitCss, renderKit } from './kit-display.mjs';
import { kitCopy, kitNames } from './kit-labels.mjs';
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
  .shop-card .shop-labelled { display:flex; flex-direction:column; gap:1.6cqw; }
  .shop-card .shop-media { flex:1; min-height:0; padding:1.5cqw; border-radius:1.4cqw;
    background:#fff; overflow:hidden; }
  .shop-card .shop-media img { width:100%; height:100%; object-fit:contain; }
  .shop-card .shop-caption { color:inherit; text-align:center; font:650 3.1cqw/1.22 "Segoe UI","Microsoft YaHei",sans-serif;
    font-variant-numeric:tabular-nums; overflow-wrap:anywhere; text-wrap:balance; }
  .shop-card:has(.shop-caption) .shop-grid { padding:3.5cqw 5.5cqw 5cqw; gap:3cqw; }
  .shop-card:has(.shop-caption) .shop-title { border-inline-start:.75cqw solid var(--accent,#ba914c); padding-left:2.2cqw; }
  .shop-card:has(.shop-caption) .shop-subtitle { margin-top:2.1cqw; font-variant-numeric:tabular-nums; }
  .shop-card:has(.pdp-logo-row):has(.shop-caption) .shop-grid:first-child { padding-top:12cqw; }
  [data-template="ecom-warm-story"] .shop-card:has(.shop-caption) .shop-copy { text-align:center; }
  [data-template="ecom-warm-story"] .shop-card:has(.shop-caption) .shop-title {
    font-family:"Source Han Serif SC","Songti SC","SimSun",serif; border:none; padding:0; }
  [data-template="ecom-conversion"] .shop-card:has(.shop-caption) .shop-title { font-weight:900; color:#ffbc75; }
  [data-template="ecom-conversion"] .shop-card:has(.shop-caption) .shop-grid { padding:2cqw 3.5cqw 4cqw; }
  .series-panel {display:flex;flex-direction:column;background:white;color:#112039;text-align:left}
  .series-head {position:relative;isolation:isolate;display:flex;flex-direction:column;align-items:flex-start;
    flex:none;padding:5.25cqw 6cqw;color:#fff;background:linear-gradient(115deg,#101824,#274668)}
  [data-template="ecom-warm-story"] .series-head {background:linear-gradient(115deg,#392b22,#835a44)}
  [data-template="ecom-conversion"] .series-head {background:linear-gradient(115deg,#260e1b,#881c35)}
  .series-head .shop-background {z-index:-2}
  .series-head:has(.shop-background)::before {position:absolute;inset:0;z-index:-1;content:"";
    background:linear-gradient(100deg,#0c1426f5,#0c142690 60%,#0c142629)}
  .series-panel:has(.pdp-logo-row) .series-head {padding-top:13cqw}
  .series-head h2 {font:800 var(--headline,5.1cqw)/1.15 "Microsoft YaHei UI","Microsoft YaHei",sans-serif;
    letter-spacing:-.026em;color:inherit;margin:0;overflow-wrap:anywhere;max-width:100%}
  .series-head p {font-size:3.15cqw;line-height:1.38;font-weight:550;margin:1.9cqw 0 0;color:inherit;
    overflow-wrap:anywhere;max-width:100%;border-left:.55cqw solid #ffbf70;padding-left:1.9cqw}
  .series-line {display:flex;flex:1;min-height:0;flex-wrap:wrap;justify-content:center;padding:3cqw}
  .series-line figure {margin:0;padding:2.4cqw 1.2cqw;display:flex;flex-direction:column;min-height:0;
    align-items:stretch;gap:1.6cqw;width:var(--slot);height:var(--height)}
  .series-line .series-frame {display:grid;grid-template:100% / 100%;overflow:hidden;flex:1;min-height:0}
  .series-line .series-photo {width:100%;height:100%;object-fit:contain}
  .series-panel--wide figure {padding-block:1.25cqw;gap:.6cqw}
  .series-line figcaption {text-align:center;font-weight:700;line-height:1.24;overflow-wrap:anywhere;
    font-family:"Segoe UI","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
  .series-panel--focus .series-head {order:1;background:#eff3f8;color:#112039}
  .series-panel--focus .series-head:has(.shop-background) {color:white}
  .series-panel--compare {display:block;padding:5%;color:#142238;background:#f2f5f9}
  .series-panel--compare h2 {font-size:5.15cqw;line-height:1.25;font-weight:800;margin:0 0 3.5cqw;color:inherit}
  .series-panel--compare p {margin:2cqw 0 0;font-size:2.65cqw;color:#3d4c60}
  .series-panel--compare table {width:100%;border-collapse:collapse;table-layout:fixed;background:#fff;
    font-size:3cqw;line-height:1.45;text-align:left;font-variant-numeric:tabular-nums}
  .series-panel--compare :is(th,td) {text-align:left;padding:2.6cqw 1.7cqw;color:inherit;background:none;
    font-size:inherit;vertical-align:middle;overflow-wrap:anywhere;border:0;border-bottom:1px solid #dfe6ee}
  .series-panel--compare thead {background:#14253a;color:#fff}
  .series-panel--compare tbody th {color:#16426f;font-weight:700}
  /* Honor saved coordinates and colors. Only flowing grids may change alignment. */
  .shop-card--grid[data-shop-style] .shop-grid {padding:4cqw 5cqw 6cqw;gap:2cqw}
  .shop-card--grid[data-shop-style] .shop-subtitle {font-size:3.6cqw}
  .shop-card--grid[data-shop-style="ecom-flagship"] .shop-copy {text-align:center}
  .shop-card--grid[data-shop-style="ecom-flagship"] .shop-title:after {
    content:"";display:block;width:12cqw;height:.33cqw;background:var(--beam);margin:2cqw auto}
  .shop-card--grid[data-shop-style="ecom-clean-light"] .shop-title {
    padding-left:1.8cqw;border-left:.65cqw solid var(--beam)}
  .shop-card--grid[data-shop-style="stage-orange"] .shop-subtitle {
    display:inline-block;background:#9a350c;color:white;padding:.6cqw 1.75cqw}
  [data-shop-style="ecom-conversion"] .shop-title {font-weight:900;font-style:italic}
  [data-shop-style="ecom-conversion"] .shop-subtitle {font-weight:650}

  /* The shared series has one gallery, one panel per model and a final
     comparison. Keep the same type treatment across all three. */
  .series-panel[data-shop-style] {color:var(--stage)}
  .series-panel[data-shop-style] .series-head {
    background:linear-gradient(120deg,var(--stage),var(--floor));color:white}
  .series-panel[data-shop-style] .series-head h2 {text-wrap:balance}
  .series-panel[data-shop-style] .series-head p {font-size:3.5cqw;border-color:var(--glow)}
  .series-panel[data-shop-style] .series-line:not(:has([style*="background-color:white"])) {
    background:linear-gradient(165deg,white 38%,var(--paper))}
  .series-panel--focus:has(.pdp-logo-row) .series-line {padding-top:12cqw}
  .series-panel--focus:has(.pdp-logo-row) .series-head {padding-top:5.25cqw}
  .series-panel[data-shop-style="ecom-flagship"] .series-head {
    align-items:center;text-align:center;border-bottom:.42cqw solid var(--beam);background:var(--stage)}
  .series-panel[data-shop-style="ecom-flagship"] .series-head p {color:var(--glow);padding:0;border:none}
  .series-panel[data-shop-style="ecom-conversion"] .series-head {
    background:linear-gradient(115deg,var(--spot),var(--beam))}
  .series-panel[data-shop-style="ecom-conversion"] .series-head h2 {font-style:italic}
  .series-panel[data-shop-style="ecom-conversion"] .series-head p {
    padding:.4cqw 1.4cqw;background:white;color:var(--spot);border:none}
  .series-panel[data-shop-style="ecom-conversion"] figcaption {color:var(--spot)}
  .series-panel[data-shop-style="ecom-clean-light"] .series-head:not(:has(.shop-background)) {
    background:var(--paper);color:var(--stage);border-top:.5cqw solid var(--spot);order:1}
  .series-panel[data-shop-style="ecom-clean-light"] .series-head:not(:has(.shop-background)) p {
    padding:0;border:none;color:var(--spot)}
  .series-panel[data-shop-style="ecom-clean-light"]:has(.pdp-logo-row) .series-head:not(:has(.shop-background)) {
    padding-top:5.25cqw}
  .series-panel[data-shop-style="ecom-clean-light"]:has(.pdp-logo-row) .series-head:not(:has(.shop-background)) + .series-line {
    padding-top:12cqw}
  .series-panel[data-shop-style="ecom-warm-story"] .series-head:not(:has(.shop-background)) {
    background:linear-gradient(111deg,#fffaf3,var(--paper) 68%,#edd4b7);color:var(--stage)}
  .series-panel[data-shop-style="ecom-warm-story"] .series-head:not(:has(.shop-background)) p {
    color:var(--spot);border-color:var(--beam)}
  .series-panel[data-shop-style="stage-orange"] .series-head {
    background:linear-gradient(115deg,var(--stage) 44%,var(--spot));border-bottom:.62cqw solid var(--beam)}
  .series-panel--compare[data-shop-style] {background:var(--paper)}
  .series-panel--compare[data-shop-style] table {font-size:3.3cqw}
  .series-panel--compare[data-shop-style] thead {background:var(--stage)}
  .series-panel--compare[data-shop-style] tbody th {color:var(--spot)}
  .series-panel--compare[data-shop-style] tbody tr:nth-child(even) {background:#00000006}
  .series-panel--compare:is([data-shop-style="ecom-clean-light"],[data-shop-style="ecom-conversion"]) thead {
    background:var(--spot)}
  ${posterCss}
  ${kitCss}
`;

// The caller validates the saved design. During editing a new slot can be
// temporarily blank; never turn an empty URL into a request to the current page.
function displayKit(card,names) {
  // Copy the presentation layer only. The original captions are also the
  // keys used for editing, fact validation and changing the kit quantity.
  const items=card.items.map(it=>{
    const model=it.caption?.replace(/\s*×\s*[1-9]\d?$/,'').trim();
    const role=names.get(model);
    const label=role || kitCopy(it.role || '',names);
    const caption=role || kitCopy(it.caption || '',names);
    return {...it,key:role ? model : undefined,role:label,caption:card.kitLayout?caption:''};
  });
  const title=kitCopy(card.title||'',names);
  const subtitle=(card.subtitle||'').split('\n').map(line=>{
    const fact=line.indexOf(' · ');
    const device=fact>0 && names.get(line.slice(0,fact));
    if (device) return (items.some(it=>it.role!==device)?device+' · ':'')+line.slice(fact+3);
    return kitCopy(line,names);
  }).filter(Boolean).join('\n');
  return {...card,items,title,subtitle};
}

// A comparison is derived only after validating all series rows. It has a
// separate export slice and never claims the models share a product photo.
function renderComparison({columns,rows},slice,skin) {
  const header=columns.map(label=>'<th scope="col">'+escape(label)+'</th>').join('');
  const body=rows.map(([model,...values])=>'<tr><th scope="row">'+escape(model)+'</th>'+
    values.map(value=>'<td>'+escape(value || '—')+'</td>').join('')+'</tr>').join('');
  const missing=rows.some(row=>row.includes(''))?'<p>— 表示该型号资料未提供。</p>':'';
  return '<section class="shop-card series-panel series-panel--compare"'+slice+skin+'><h2>系列选型对比</h2>'+
    '<table><thead><tr><th scope="col">型号</th>'+header+'</tr></thead><tbody>'+body+'</tbody></table>'+missing+'</section>';
}

function renderSeries(card,image,slice,logoHtml,skin) {
  const units=s=>s.replace(/[^\x00-\x7f]/g,'xx').length;
  const n=card.items.length;
  const cols=card.seriesLayout==='wide' ? (n<=3?1:2) : n<=3?n:Math.ceil(n/2);
  const size=Math.max(3.7,Math.min(7.4,161/units(card.title)));
  const background=card.backgroundImage?image(card.backgroundImage,'shop-background',''):'';
  const photos=card.items.map(({image:file,caption})=>{
    const font=caption?Math.max(2.35,Math.min(3.75,163/(cols*units(caption)))):0;
    return '<figure><div class="series-frame">'+image(file,'series-photo',caption || card.title,{fit:true})+'</div>'+
      (caption?'<figcaption style="font-size:'+font+'cqw">'+escape(caption)+'</figcaption>':'')+'</figure>';
  }).join('');
  return '<section class="shop-card shop-card--square series-panel series-panel--'+escape(card.seriesLayout)+'"'+slice+skin+'>'+
    '<div class="series-head" style="--headline:'+size+'cqw">'+background+'<h2>'+escape(card.title)+'</h2>'+
    '<p>'+escape(card.subtitle)+'</p></div><div class="series-line" style="--slot:'+(100/cols-.01)+'%;--height:'+
    (100/Math.ceil(n/cols)-.01)+'%">'+photos+'</div>'+logoHtml+'</section>';
}

export function renderShopCard(card, { src, square = false, id, logoHtml = '', productPhoto, style, brand, variants, kitPhotos, names } = {}) {
  if (names || card.kitLayout) card=displayKit(card,names || kitNames({category:'kit',main:[card]}));
  const color = /^#[a-f0-9]{6}$/i.test(card.background) ? card.background : '#111b2a';
  const [r, g, b] = color.slice(1).match(/../g).map(v => parseInt(v, 16));
  const ink = r * .299 + g * .587 + b * .114 > 143 ? '#101928' : '#ffffff';
  const layout = ['raw', 'grid', 'free'].includes(card.type) ? card.type : 'raw';
  const image = (file, cls, alt, { fit, crop } = {}) => {
    if (!file) return '';
    const info = card.type==='poster' && card.scene!=='white' && fit ? kitPhotos?.get(file) : null;
    const url = () => `src="${escape(src(file))}"`;
    let attrs;
    if (info?.enabled && info.isolated && info.mask && info.inset) {
      // Use the full silhouette, never the kit shortcut for a front/rear pair.
      attrs=url()+' data-shop-cutout style="--shop-view:inset('+escape(info.inset)+');--shop-mask:url('+escape(info.mask)+')"';
    } else attrs = fit && productPhoto ? productPhoto(file) : url();
    if (info?.aspect>=1.8) attrs+=' data-wide-product';
    return `<img class="${cls}" ${attrs}${cropStyle(crop)} alt="${escape(alt)}" draggable="false">`;
  };
  const slice = id ? ` data-slice="${escape(id)}"` : '';
  const layoutStyle = shopSkin(style);
  const skin = layoutStyle ? ' data-shop-style="'+layoutStyle+'"' : '';
  if (card.type==='series-comparison') return renderComparison(card.comparison,slice,skin);
  if (card.seriesLayout) return renderSeries(card,image,slice,logoHtml,skin);
  if (card.type==='poster') return renderPoster(card,{image,style,brand,variants,logoHtml,shape:'shop-card--square',slice});
  if (card.kitLayout) return renderKit(card,{image,escape,logoHtml,kitPhotos,slice,color,style,square});
  const items = card.items || [];
  const labelled = (it, markup, width) => {
    if (!it.caption) return markup;
    const length = String(it.caption).replace(/[^\x00-\x7f]/g, 'xx').length;
    const size = Math.max(1, Math.min(width < 32 ? 2.4 : 3.1, width*2.7/length));
    return `<div class="shop-media">${markup}</div><div class="shop-caption" style="font-size:${size}cqw">${escape(it.caption)}</div>`;
  };
  let body = '';
  if (layout === 'raw') {
    body = image(items[0]?.image, 'shop-raw', card.title || '商品成图');
  } else {
    if (card.backgroundImage) body = image(card.backgroundImage, 'shop-background', '背景');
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
      const tiles = items.map((it, i) => {
        const photo = image(it.image, 'shop-photo', '拼图素材 ' + (i + 1), { fit:true });
        return `<div class="shop-tile${it.caption ? ' shop-labelled' : ''}">${labelled(it, photo, items.length===1 ? 89 : 42)}</div>`;
      });
      body += `<div class="shop-foreground">${copy}<div class="shop-grid shop-grid-${items.length}">${tiles.join('')}</div></div>`;
    } else {
      body += items.map((it, i) => {
        const style = `left:${Number(it.x)}%;top:${Number(it.y)}%;width:${Number(it.w)}%;height:${Number(it.h)}%;` +
          `transform:translate(-50%,-50%) rotate(${Number(it.angle || 0)}deg)` +
          (it.multiply ? ';mix-blend-mode:multiply' : '');
        const photo = image(it.image, 'shop-photo', '产品素材 ' + (i + 1), { crop: it.crop });
        return `<div class="shop-layer${it.caption ? ' shop-labelled' : ''}" data-layer="${i}" style="${style}">${labelled(it,photo,it.w)}</div>`;
      }).join('') + copy;
    }
  }
  const shape = square || layout !== 'raw' ? ' shop-card--square' : '';
  // Preserve full artwork, manual coordinates, chosen colors and bare white cards.
  const theme = !names && layout!=='raw' && (card.title || card.subtitle) ? skin : '';
  return `<section class="shop-card shop-card--${layout}${shape}"${slice}${theme} style="--shop-bg:${color};--shop-ink:${ink}">${body}${logoHtml}</section>`;
}
