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

export function renderPoster(card,{image,style,brand,logoHtml,variants,shape,slice}) {
  const {scene,items} = card;
  if (!Object.hasOwn(scenes,scene)) throw new Error('未知套版画面。');
  const skin = ['ecom-flagship','ecom-warm-story','ecom-conversion','ecom-clean-light'].includes(style) ? style : 'stage-orange';
  const open = '<section class="shop-card shop-card--poster '+shape+' poster-'+scene+'" data-poster="'+skin+'"'+slice+'>';
  const product = image(items[0]?.image,'poster-product',card.title || '产品展示',{fit:true});
  if (scene==='white') return open + '<div class="poster-subject">'+product+'</div></section>';
  const lead = scene==='cover';
  const mark = !logoHtml && lead && brand ? '<div class="poster-mark">'+h(brand)+'</div>' : '';
  const tags = (card.tags || []).filter(Boolean);
  const title = String(card.title || '');
  const desc = String(card.subtitle || '');
  const wide = scene==='focus';
  const size = Math.min(wide?8:6.5, Math.max(3.55,(wide?149:87)/Math.max(1,units(title))));
  const noteSize = Math.min(lead?4.3:3.1,Math.max(2.3,(wide?208:112)/Math.max(1,units(desc))));
  const copy = '<div class="poster-copy" style="--headline:'+size+'cqw;--note:'+noteSize+'cqw">' +
    (title?'<h2>'+h(title)+'</h2>':'') + (desc?'<p>'+h(desc)+'</p>':'') +
    (tags.length ? '<div class="poster-tags">'+tags.map(tag=>'<span>'+h(tag)+'</span>').join('')+'</div>' : '') +
    (lead && variants ? '<strong class="poster-count">'+variants.rows.length+' 种规格可选</strong>' : '') + '</div>';
  const back = card.backgroundImage ? image(card.backgroundImage,'shop-background','场景背景') :
    '<div class="poster-art"><i></i><i></i><i></i></div>';
  const extra = items.slice(1);
  let inset = '';
  if (extra.length) {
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
.shop-card--poster {
  --glow:#ffc98a;--stage:#382823;--spot:#ed680a;--beam:#ff6225;--sand:#efe3cf;--night:#101d45;
  --paint:white;--dim:#fffdf6;--floor:#bd8d6b;
  background:#fff;color:var(--paint);font-family:"Microsoft YaHei UI","Microsoft YaHei",sans-serif;
  isolation:isolate;text-align:left;
}
[data-poster="ecom-flagship"] {--stage:#111215;--spot:#a4772f;--beam:#cea262;--night:#161823;--glow:#cba770;--floor:#8d7d67}
[data-poster="ecom-conversion"] {--stage:#291121;--spot:#e33745;--beam:#fb544c;--glow:#ffa7a1;--floor:#753231;--night:#320d2a}
[data-poster="ecom-clean-light"] {--stage:#355578;--spot:#1865b3;--beam:#56caff;--glow:#afd4f4;--floor:#a9bfd3;--night:#133455;--sand:#e7f2fa}
[data-poster="ecom-warm-story"] {--stage:#49281f;--spot:#a24523;--beam:#df834e;--glow:#ecc99b;--floor:#804933;--night:#311d19;--sand:#e8cba9}
.shop-card--poster :is(.poster-art,.poster-art i) {position:absolute;display:block;inset:0;pointer-events:none}
.shop-card--poster .poster-art {
  overflow:hidden;
  background:radial-gradient(circle at 66% 58%,#fff 0%,#fff9ee 42%,var(--glow) 42.3%,transparent 43%),
    radial-gradient(ellipse at 65% 65%,var(--glow) 0 24%,var(--stage) 70%,#151619);
}
.shop-card--poster .poster-art i:nth-child(1) {
  top:36%;background:linear-gradient(105deg,var(--stage) 3%,var(--floor) 36%,var(--glow) 55%,var(--floor) 77%,var(--stage));
  clip-path:polygon(0 1%,5% 16%,9% 11%,22% 39%,25% 28%,46% 65%,65% 59%,88% 27%,91% 30%,98% 16%,100% 20%,100% 100%,0 100%);
}
.shop-card--poster .poster-art i:nth-child(2) {
  top:50%;background:linear-gradient(80deg,#191919,var(--stage) 19%,var(--floor) 70%,#171719);
  clip-path:polygon(0 9%,12% 30%,18% 24%,28% 49%,56% 73%,81% 63%,95% 33%,100% 36%,100% 100%,0 100%);
}
.shop-card--poster .poster-art i:nth-child(3) {
  inset:85% -8% -10%;border-radius:55% 52% 0 0;
  background:linear-gradient(110deg,var(--glow),#fffaed 32%,var(--floor) 72%,var(--stage));
  box-shadow:inset 0 .3cqw .3cqw #fff8,0 -2cqw 6cqw #ffdd9f38;
}
.shop-card--poster .poster-subject {
  position:absolute;inset:5% 1.6% 3.5% 43%;display:grid;place-items:center;grid-template:100% / 100%;
  filter:drop-shadow(1.1cqw 1.7cqw 1.1cqw #0d101c45);
}
.shop-card--poster .poster-subject img {width:100%;height:100%;object-fit:contain}
.shop-card--poster .poster-subject img[style*="background-color:white"] {border-radius:2cqw}
.shop-card--poster .poster-mark {
  position:absolute;top:0;left:4%;max-width:37%;font-size:3.1cqw;font-weight:800;line-height:1.3;
  padding:1.8cqw 2cqw 2cqw;color:#fff;background:var(--spot);border-radius:0 0 1.7cqw 1.7cqw;overflow-wrap:anywhere;
}
.shop-card--poster .poster-copy {
  position:absolute;left:4%;top:7%;width:39%;color:var(--paint);text-shadow:0 .2cqw .65cqw #111b,0 0 1.8cqw #17171985;
  white-space:pre-line;overflow-wrap:anywhere;
}
.shop-card--poster:has(.poster-mark) .poster-copy,.shop-card--poster:has(.pdp-logo-row) .poster-copy {top:15%}
.shop-card--poster:has(.pdp-logo-row) .poster-subject {top:13%}
.shop-card--poster .poster-copy h2 {margin:0;font-size:var(--headline);font-weight:900;letter-spacing:-.04em;line-height:1.18;color:inherit;text-wrap:balance}
.shop-card--poster .poster-copy p {margin:1.6cqw 0 0;color:var(--dim);font-weight:550;font-size:var(--note);line-height:1.42}
.shop-card--poster .poster-tags {display:flex;align-items:flex-start;flex-direction:column;gap:1.05cqw;margin:2.7cqw 0 0}
.shop-card--poster .poster-tags span {
  max-width:100%;background:var(--spot);color:#fff;text-align:center;border-radius:10cqw;
  font-size:2.95cqw;line-height:1.24;font-weight:700;padding:.62cqw 2.1cqw;text-shadow:none;
}
.shop-card--poster .poster-count {display:inline-block;margin-top:2.6cqw;border-top:.28cqw solid currentColor;padding-top:1.5cqw;font-size:3.45cqw}
.shop-card--poster:has(.shop-background) .poster-copy {background:linear-gradient(105deg,#080e20c9,#10192b75);padding:2cqw;border-radius:1.5cqw}
.shop-card--poster .poster-inset,.shop-card--poster .poster-options {position:absolute;left:4%;width:37%;bottom:6%;height:39%;display:grid;gap:1.2cqw}
.shop-card--poster .poster-inset {grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:minmax(0,1fr)}
.shop-card--poster .poster-inset[data-photos="1"] {grid-template-columns:100%}
.shop-card--poster .poster-inset:is([data-photos="5"],[data-photos="6"]) {grid-template-columns:repeat(3,minmax(0,1fr))}
.shop-card--poster .poster-extra {width:100%;height:100%;min-height:0;object-fit:contain;border-radius:1.1cqw}
.shop-card--poster:is(.poster-extras) :is(.poster-options,.poster-inset) {
  background:linear-gradient(115deg,var(--spot),color-mix(in srgb,var(--spot) 65%,white));padding:2cqw;
  box-shadow:0 1cqw 2cqw #23100920;border-radius:1.7cqw;
}
.poster-extras .poster-options {font-size:2.8cqw;font-weight:600;line-height:1.15;height:auto;gap:.7cqw;padding:2.2cqw}
.poster-extras .poster-options strong {font-size:3.1cqw;margin-bottom:.6cqw}
.poster-extras .poster-options span {background:#fff;color:#20253a;padding:.8cqw 1.2cqw;border-radius:.65cqw}
.poster-white .poster-subject {inset:5%;filter:none}
.poster-focus .poster-copy {width:90%;top:5%}
.poster-focus .poster-subject {inset:31% 3% 3%}
.poster-focus:has(.pdp-logo-row) .poster-subject {top:42%}
.poster-focus .poster-art {
  background:linear-gradient(#070709 3%,#0a0706da 21%,transparent 53%),
    repeating-linear-gradient(-21deg,#fff0 0 2cqw,#ffa45136 2.1cqw,transparent 2.25cqw 8cqw),
    linear-gradient(-21deg,#1a1212 12%,var(--beam) 37%,#ffe3a2 39%,var(--beam) 40%,#2a0d0c 55%,#070707);
}
.shop-card--poster:is(.poster-focus,.poster-live,.poster-tech) .poster-art i {display:none}
.poster-live .poster-art {
  background:linear-gradient(0deg,var(--sand) 22%,transparent 22.2%),radial-gradient(ellipse at 42% 60%,#fff,#eee 90%);
}
.poster-live:not(:has(.shop-background)) .poster-copy {color:#161821;--dim:#474950;text-shadow:none}
.poster-live .poster-art:before {content:"";position:absolute;width:56%;height:56%;border-radius:50%;left:-10%;top:39%;
  background:repeating-radial-gradient(circle,var(--sand) 0 .25cqw,transparent .4cqw 3.6cqw);opacity:.95}
.poster-tech .poster-art {
  background:radial-gradient(ellipse at 18% 76%,#447fe4 0,transparent 25%),radial-gradient(ellipse at 28% 101%,#2f5cb4,transparent 50%),
    linear-gradient(149deg,#040615,var(--night));
}
.poster-tech .poster-art:after {
  content:"";position:absolute;left:-21%;top:42%;width:107%;height:65%;transform:rotate(-21deg) skewX(-14deg);
  background:repeating-radial-gradient(ellipse at 10% 94%,transparent 0 1.5cqw,#96dbff90 1.7cqw,transparent 1.94cqw 3cqw);
  mask-image:linear-gradient(120deg,transparent,#000 45%,transparent 77%);
}
.poster-tech .poster-art:before {content:"";position:absolute;inset:32% 45% 12% 3%;background:radial-gradient(#e9cb95 .18cqw,transparent .22cqw) 0 0 / 1.6cqw 1.6cqw;mask-image:radial-gradient(ellipse,#000,transparent 70%)}
`;
