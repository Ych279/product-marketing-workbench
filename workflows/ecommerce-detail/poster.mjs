// Pure data and markup shared by Studio, MCP planning and Chromium.
export const scenes = {
  cover:'品牌首图', focus:'卖点特写', live:'应用场景', tech:'技术亮点', white:'纯白底图', extras:'细节组合',
};
export const sceneLimit = {cover:1, focus:1, live:2, tech:2, white:1, extras:7};
const units = s => s.replace(/[^\x00-\x7f]/g,'xx').length;
const short = (v,n) => typeof v === 'string' && units(v.trim())<=n ? v.trim() : '';
const h = s => String(s ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const defaults = {cover:'产品展示',focus:'设计细节',live:'使用场景',tech:'产品特点',white:'',extras:'外观展示'};

// Only the explicitly chosen subject is reused. Accent pictures and the
// contents of the detail tray are optional, never guessed from nearby files.
export function posterSet({image,title,model,description,features=[],tags=[]}) {
  if (!image) throw new Error('请先选定一张该产品的主体图。');
  const item = {image,role:'主商品',x:50,y:50,w:90,h:90,angle:0};
  const headline = short(title,32) || short(model,32) || defaults.cover;
  const label = short(model,40);
  const chips = tags.map(t=>short(t,22)).filter(Boolean).slice(0,4);
  const main = Object.keys(scenes).map((scene,i) => {
    const feature = i>0 && i<4 ? features[i-1] : null;
    const hero = scene==='cover' || scene==='extras';
    const name = hero ? headline : short(feature?.title,36) || defaults[scene];
    const note = hero ? (label!==headline ? label : '') :
      short(feature?.description,96) || (scene==='focus' && !feature ? short(description,96) : '');
    return {type:'poster', scene, title:name, subtitle:note, tags:hero?chips.slice(0,i===0?4:1):[],
      background:'#ffffff',backgroundImage:'', items:[{...item}]};
  });
  return {main,detail:main.filter(c=>c.scene!=='white').map(c=>structuredClone(c))};
}

export function posterForProduct(spec, image) {
  const sections = spec.sections || [];
  const hero = sections.find(s=>s?.type==='hero') || {};
  const features = sections.flatMap(s=>s?.type==='highlights' && Array.isArray(s.items) ? s.items :
    s?.type==='gallery_story' ? [s] : []);
  const tags = (Array.isArray(hero.badges)?hero.badges:[]).map(b=>[b?.value,b?.label].filter(Boolean).join(' '));
  return posterSet({image,title:hero.title||spec.meta?.title,model:spec.meta?.model || hero.model,
    description:hero.description,features,tags});
}

export function posterOptionNames(card, variants) {
  if (!variants || card?.type!=='poster' || card.scene!=='extras' || card.items.length!==1) return [];
  const names = variants.rows.slice(0,4).map(row=>row[0]);
  return names.every(s=>units(s)<=20) ? names : [];
}

// Only known layouts may opt into these styles. Copied templates retain
// their layout even when the store owner changes the template identifier.
export function shopSkin(style) {
  if (style==='ecom-stage-orange') return 'stage-orange';
  return ['ecom-flagship','ecom-warm-story','ecom-conversion','ecom-clean-light','stage-orange'].includes(style) ? style : '';
}

export function renderPoster(card,{image,style,brand,logoHtml,variants,shape,slice}) {
  const {scene,items} = card;
  if (!Object.hasOwn(scenes,scene)) throw new Error('未知套版画面。');
  const skin = shopSkin(style) || 'stage-orange';
  const open = '<section class="shop-card shop-card--poster '+shape+' poster-'+scene+'" data-poster="'+skin+'"'+slice+'>';
  let product = image(items[0]?.image,'poster-product',card.title || '产品展示',{fit:true});
  if (scene==='white') return open + '<div class="poster-subject">'+product+'</div></section>';
  const lead = scene==='cover';
  const mark = !logoHtml && lead && brand ? '<div class="poster-mark">'+h(brand)+'</div>' : '';
  const tags = (card.tags || []).filter(Boolean);
  const title = String(card.title || '');
  const desc = String(card.subtitle || '');
  // Preserve an intentional two-line stage headline. Short lines leave
  // room for a full-height portrait instead of pushing it below the copy.
  const lines=title.split('\n');
  const split = skin==='stage-orange' && lead && !card.backgroundImage &&
    lines.length===2 && lines.every(line=>units(line)<=12) && units(desc)<=18 &&
    !desc.includes('\n') && tags.every(tag=>!tag.includes('\n') && units(tag)<=18);
  const size = split ? Math.min(8.5,78/Math.max(1,...lines.map(units))) :
    Math.min(lead?8.5:7.8, Math.max(4.4,158/Math.max(1,units(title))));
  const noteSize = Math.min(lead?4.3:3.75,Math.max(3,198/Math.max(1,units(desc))));
  const copy = '<div class="poster-copy'+(split?' poster-split':'')+'" style="--headline:'+size+'cqw;--note:'+noteSize+'cqw">' +
    (title?'<h2>'+h(title)+'</h2>':'') + (desc?'<p>'+h(desc)+'</p>':'') +
    (tags.length ? '<div class="poster-tags">'+tags.map(tag=>'<span>'+h(tag)+'</span>').join('')+'</div>' : '') +
    (lead && variants ? '<strong class="poster-count">'+variants.rows.length+' 种规格可选</strong>' : '') + '</div>';
  const back = card.backgroundImage ? image(card.backgroundImage,'shop-background','场景背景') :
    '<div class="poster-art" aria-hidden="true"></div>';
  const extra = items.slice(1);
  let inset = '';
  if (scene==='extras' && extra.length===1) {
    // Give a second view real space instead of leaving a tiny thumbnail
    // in an otherwise empty strip. Wide chassis use two rows.
    product+=image(extra[0].image,'poster-product','细节图',{fit:true});
  } else if (extra.length) {
    inset = '<div class="poster-inset" data-photos="'+extra.length+'">'+extra.map((it,i)=>
      image(it.image,'poster-extra','细节图 '+(i+1),{fit:true})).join('')+'</div>';
  } else if (scene==='extras' && variants) {
    const names = posterOptionNames(card,variants);
    if (names.length) {
      inset = '<div class="poster-options"><strong>'+variants.rows.length+' 种规格可选</strong>'+
        names.map(name=>'<span>'+h(name)+'</span>').join('')+(variants.rows.length>4?'<span>…</span>':'')+'</div>';
    }
  }
  return open+back+'<div class="poster-subject">'+product+'</div>'+mark+copy+inset+logoHtml+'</section>';
}

export const posterCss = `
/* A shared palette follows the layout into custom grids and series pages. */
:is([data-shop-style],[data-poster]) {
  --spot:#b64913;--stage:#2f2322;--beam:#ff6124;--glow:#ffce89;--floor:#9c583c;--paper:#fff5ed;
}
:is([data-shop-style="ecom-flagship"],[data-poster="ecom-flagship"]) {
  --spot:#845b24;--stage:#17181b;--beam:#c49755;--glow:#f4d49c;--floor:#73634d;--paper:#f7f4ee;
}
:is([data-shop-style="ecom-conversion"],[data-poster="ecom-conversion"]) {
  --spot:#bd1433;--stage:#371121;--beam:#ed2944;--glow:#ffd9c7;--floor:#b72747;--paper:#fff2f0;
}
:is([data-shop-style="ecom-clean-light"],[data-poster="ecom-clean-light"]) {
  --spot:#1455af;--stage:#122948;--beam:#3778cd;--glow:#d2ebff;--floor:#1d568e;--paper:#edf5ff;
}
:is([data-shop-style="ecom-warm-story"],[data-poster="ecom-warm-story"]) {
  --spot:#864322;--stage:#402219;--beam:#b16a3b;--glow:#ffdfb9;--floor:#714a34;--paper:#fbf3e7;
}
.shop-card--poster {
  display:flex;flex-direction:column;isolation:isolate;background:white;text-align:left;
  --header:6cqw;--ink:white;--detail:var(--glow);color:var(--ink);
}
.shop-card--poster .poster-art,.shop-card--poster .shop-background {position:absolute;inset:0;z-index:-1}
.shop-card--poster .poster-art {
  background:linear-gradient(180deg,transparent 87%,#0005 87.3%,#341d16 100%),
    radial-gradient(ellipse 65% 48% at 50% 82%,var(--glow) 8%,var(--beam) 54%,transparent 90%),
    linear-gradient(135deg,var(--stage) 32%,var(--floor));
}
[data-poster="stage-orange"]:is(.poster-cover,.poster-focus) .poster-art::after {
  content:"";position:absolute;inset:79% 4% -14%;border-radius:50%;
  background:linear-gradient(168deg,#ffe7be 9%,var(--floor) 42%,var(--stage) 57%);
  box-shadow:inset 0 .4cqw .5cqw #fff9;
}
.shop-card--poster .poster-subject {
  order:1;display:grid;grid-template:100% / 100%;flex:1;min-height:0;margin:2cqw 5cqw 6cqw;
}
.shop-card--poster .poster-product {width:100%;height:100%;object-fit:contain}
.poster-extras .poster-subject:has(.poster-product + .poster-product) {
  grid-template:100% / repeat(2,minmax(0,1fr));gap:2cqw;
}
.poster-extras .poster-subject:has([data-wide-product]):has(.poster-product + .poster-product) {
  grid-template:repeat(2,minmax(0,1fr)) / 100%;
}
@supports (object-view-box:inset(1%)) {
  .shop-card--poster [data-shop-cutout] {
    object-view-box:var(--shop-view);mask:var(--shop-mask) center/contain no-repeat;
  }
}
.shop-card--poster:has(.poster-art) .poster-subject:has([style*="background-color:white"]) {
  margin:0;padding:3cqw 5cqw;background:white;
}
.shop-card--poster:not(.poster-white) .poster-product:not([style*="background-color:white"]) {
  filter:drop-shadow(.7cqw 1.5cqw 1.4cqw #110d142e);
}
.shop-card--poster .poster-mark {
  align-self:flex-start;max-width:88%;margin:4cqw 6cqw 0;font:750 3.4cqw/1.15 "Segoe UI","Microsoft YaHei",sans-serif;
  color:var(--detail);letter-spacing:.08em;overflow-wrap:anywhere;
}
.shop-card--poster:has(.poster-mark) {--header:2cqw}
.shop-card--poster:has(.pdp-logo-row) {--header:12cqw}
.shop-card--poster .poster-copy {flex:none;padding:var(--header) 6cqw 2cqw;white-space:pre-line;overflow-wrap:anywhere}
.shop-card--poster .poster-copy h2 {
  margin:0;font-size:var(--headline);font-weight:900;letter-spacing:-.024em;line-height:1.2;color:inherit;text-wrap:balance;
}
.shop-card--poster .poster-copy p {margin:1.5cqw 0 0;color:inherit;font-size:var(--note);line-height:1.4;font-weight:500}
.shop-card--poster .poster-tags {display:flex;gap:1.4cqw 0;flex-wrap:wrap;margin-top:2.5cqw;color:var(--detail)}
.shop-card--poster .poster-tags span {
  max-width:100%;font-size:3.15cqw;line-height:1.25;font-weight:650;padding:0 2cqw;border-left:.18cqw solid currentColor;
}
.shop-card--poster .poster-tags span:first-child {padding-left:0;border:none}
.shop-card--poster .poster-count {display:block;margin-top:1.8cqw;font-size:3.25cqw;line-height:1.3}
.shop-card--poster :is(.poster-inset,.poster-options) {order:2;display:grid;gap:1.4cqw;margin:0 5cqw 5cqw}
.shop-card--poster .poster-inset {
  flex:0 0 19%;min-height:0;grid-template-columns:none;grid-template-rows:100%;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);
}
.shop-card--poster .poster-extra {width:100%;height:100%;min-height:0;object-fit:contain}
.shop-card--poster .poster-inset:has([style*="background-color:white"]) {background:white}
.shop-card--poster .poster-options {
  flex:none;grid-template-columns:repeat(2,minmax(0,1fr));font-size:3cqw;font-weight:650;line-height:1.3;
  color:var(--stage);padding:2.7cqw 3cqw;background:var(--paper);text-align:center;overflow-wrap:anywhere;
}
.shop-card--poster .poster-options strong {grid-column:1/-1;font-size:3.25cqw;color:var(--spot)}
.shop-card--poster .poster-options span {background:white;padding:.65cqw}

/* Distinct storefront compositions. The copy, subject and inset always
   occupy separate space, even when seller-supplied facts wrap. */
[data-poster="ecom-flagship"] {text-align:center}
[data-poster="ecom-flagship"] .poster-mark {align-self:center;letter-spacing:.18em}
[data-poster="ecom-flagship"] .poster-tags {justify-content:center}
[data-poster="ecom-flagship"] .poster-art {
  background:linear-gradient(180deg,transparent 86%,#efd7aa70 86.2%,#101014c7 87%,#19191b),
    radial-gradient(ellipse 74% 63% at 50% 86%,var(--glow),var(--floor) 46%,transparent 86%),var(--stage);
}
[data-poster="ecom-conversion"] {--detail:#fff}
[data-poster="ecom-conversion"] .poster-art {background:linear-gradient(148deg,#fff 38%,#ffdfd6 80%,#ffbeb7)}
[data-poster="ecom-conversion"]:has(.poster-art) .poster-copy {
  color:white;background:linear-gradient(120deg,var(--spot),var(--beam));padding-bottom:3cqw;
}
[data-poster="ecom-conversion"]:has(.poster-art) .poster-mark {color:var(--spot);margin-bottom:2cqw}
[data-poster="ecom-conversion"] .poster-copy h2 {font-size:calc(var(--headline)*1.08);font-style:italic}
[data-poster="ecom-conversion"] .poster-tags {gap:1.2cqw}
[data-poster="ecom-conversion"] .poster-tags span {background:white;color:var(--spot);border:0;padding:.7cqw 1.3cqw}
[data-poster="ecom-conversion"] .poster-subject {margin-top:3.5cqw}
[data-poster="ecom-clean-light"] {--ink:var(--stage);--detail:var(--spot)}
[data-poster="ecom-clean-light"] .poster-art {background:linear-gradient(155deg,var(--paper),white 56%)}
[data-poster="ecom-clean-light"]:is(.poster-cover,.poster-live) .poster-subject {margin:var(--header) 5cqw 3cqw}
[data-poster="ecom-clean-light"]:is(.poster-cover,.poster-live) .poster-copy {
  order:2;padding:3.8cqw 6cqw 5cqw;background:var(--paper);border-top:.46cqw solid var(--spot);color:var(--stage);--detail:var(--spot);
}
[data-poster="ecom-warm-story"] {--ink:var(--stage);--detail:var(--spot)}
[data-poster="ecom-warm-story"] .poster-art {
  background:linear-gradient(0deg,#82462233,transparent 14%,#9e673824 14.3%,transparent 15%),
    linear-gradient(119deg,#fff5e8 36%,transparent 58%,#dbb99285 69%,transparent 69.4%),
    linear-gradient(126deg,#fbefdb,#fff9ee 75%,#d4b18b);
}
:is([data-shop-style="ecom-warm-story"],[data-poster="ecom-warm-story"]) :is(.shop-title,.poster-copy h2,.series-head h2),
[data-shop-style="ecom-warm-story"].series-panel--compare h2 {
  font-family:"Source Han Serif SC","Noto Serif SC","Songti SC","SimSun",Georgia,serif;letter-spacing:.025em;
}
[data-poster="ecom-warm-story"] .poster-copy p {border-left:.35cqw solid var(--beam);padding-left:2cqw}
.poster-cover:has(.poster-split):not(:has([style*="background-color:white"])) .poster-subject {
  position:absolute;inset:12% 3% 6% 46%;margin:0;
}
.poster-cover:has(.poster-split):not(:has([style*="background-color:white"])) .poster-art {
  background:radial-gradient(ellipse 58% 66% at 83% 72%,var(--glow) 6%,var(--beam) 52%,transparent 93%),var(--stage);
}
.poster-cover:has(.poster-split):not(:has([style*="background-color:white"])) .poster-art::after {
  inset:79% -12% -16% 28%;
}
.poster-cover:not(:has([style*="background-color:white"])) .poster-split {
  width:46%;padding:calc(var(--header) + 5cqw) 0 2cqw 5cqw;
}
.poster-cover:not(:has([style*="background-color:white"])) .poster-split .poster-tags {
  flex-direction:column;gap:1.8cqw;margin-block:4cqw 2cqw;
}
.poster-cover:not(:has([style*="background-color:white"])) .poster-split .poster-tags span {
  border:0;padding:0;font-size:3.65cqw;
}

/* Secondary screens alternate studio, light and technical views. */
.shop-card--poster.poster-live:has(.poster-art) {--ink:var(--stage);--detail:var(--spot)}
.shop-card--poster.poster-live .poster-art {
  background:linear-gradient(0deg,var(--paper) 15%,#090f1e19 15.3%,transparent 24%),
    linear-gradient(133deg,white 32%,var(--paper) 68%,white 68.4%,var(--glow));
}
.shop-card--poster.poster-tech:has(.poster-art) {--ink:white;--detail:var(--glow)}
.shop-card--poster.poster-tech .poster-art {
  background:radial-gradient(ellipse at 66% 70%,var(--floor),transparent 60%),var(--stage);
}
.shop-card--poster.poster-tech .poster-art::after {
  content:"";position:absolute;inset:30% 0 0;opacity:.24;mask-image:linear-gradient(0deg,#000,transparent);
  background:linear-gradient(#fff4 .15cqw,transparent 0),linear-gradient(90deg,#fff4 .15cqw,transparent 0);background-size:7cqw 7cqw;
}
.shop-card--poster:has(.shop-background) {--ink:white;--detail:white}
.shop-card--poster:has(.shop-background)::before {
  content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(180deg,#080e19e8,#080e1990 36%,transparent 75%);
}
.shop-card--poster:has(.shop-background) .shop-background {z-index:-2}
.shop-card--poster.poster-white .poster-subject {margin:5%}
`;
