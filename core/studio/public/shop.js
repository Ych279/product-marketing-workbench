import { renderShopCard, shopCss } from '/shop-card.js';
import { measureKitPhoto } from './kit-silhouette.mjs';
import { overviewPhoto } from './kit-display.mjs';
import { kitNames } from './kit-labels.mjs';
import { posterForProduct, sceneLimit, scenes } from './poster.mjs';
import { assignViews, finished, singleViews } from './single-views.mjs';
import { variantCss, variantMarkup, variantsFor } from './variants.mjs';

const text = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const pad = i => String(i + 1).padStart(2, '0');
const sections = {
  hero: '首屏海报', highlights: '图文卖点', gallery_story: '图文故事', image_table: '图文对比',
  io_diagram: '接口图解', acoustic_metrics: '声学数据', notes_and_box: '清单与注意事项',
};
const modes = { raw: '整张成图', grid: '分格拼图', free: '自由同框', poster:'套版画面' };
const kitLayouts = { scene: 'A · 场景组合', focus: 'B · 主体特写', white: '纯白底' };
const kitKinds = { other: '其他', mic: '话筒', speaker: '音箱', amp: '功放', display: '显示屏' };
const kitCaption = caption => /^(.+?)\s*×\s*([1-9]\d?)$/.exec(caption?.trim() || '');
const kitModel = item => kitCaption(item.caption)?.[1] ?? item.caption ?? '';
// 白底只在预览和保存时去掉文案和背景，来回试排仍能恢复编辑中的内容。
const outputCard = card => card.kitLayout === 'white'
  ? { ...card, title: '', subtitle: '', background: '#ffffff', backgroundImage: '', scene: 'white' }
  : card;
const roles = ['待确认', '主商品', '套装成员', '内置部件', '随箱配件', '选配', '场景道具'];
const limits = { main: 20, detail: 40, grid: 4, free: 16 };
const option = (value, label, selected) =>
  `<option value="${text(value)}"${selected ? ' selected' : ''}>${text(label)}</option>`;
const action = (name, label, disabled = false, cls = '') =>
  `<button type="button" data-shop-action="${name}" class="sc-btn ${cls}"${disabled ? ' disabled' : ''}>${label}</button>`;
const layer = (image, count = 0) => {
  const x = count === 0 ? 50 : 25 + ((count - 1) % 3) * 25;
  const y = count === 0 ? 50 : 70 - (Math.floor((count - 1) / 3) % 3) * 20;
  const size = count === 0 ? 82 : 36;
  return { image, role: '待确认', x, y, w: size, h: size, angle: 0 };
};
const raw = image => ({
  type: 'raw', title: '', subtitle: '', background: '#ffffff', backgroundImage: '', items: [layer(image)],
});
const specCard = { type: 'spec', title: '产品技术参数' };
const clone = x => structuredClone(x);
const mounted = new WeakMap();

function open({ root, data, plan: saved, save, close, upload, template, singleProduct=false, imageFit='auto' }) {
  mounted.get(root)?.abort();
  const controller = new AbortController();
  const { signal } = controller;
  mounted.set(root, controller);
  const on = (type, fn) => root.addEventListener(type, fn, { signal });
  const $ = s => root.querySelector(s);
  const base = data.spec || {};
  const variants = variantsFor(base.variants,'ecommerce-detail');
  const style = template?.layout || template?.id;
  const moduleList = (base.sections || []).map((sec, index) => ({ ...sec, index }))
    .filter(s => Object.hasOwn(sections, s.type));
  const title = base.meta?.model || base.meta?.title || data.skuDir?.split(/[\\/]/).pop();
  const mainHero = moduleList.find(s => s.type === 'hero');
  let images, backgrounds, byFile;
  function refreshMedia(product) {
    data = product;
    images = [...(data.images || [])].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
    backgrounds = [...(data.sceneImages || []), ...images];
    byFile = new Map(backgrounds.map(img => [img.relPath, img]));
    for (const img of backgrounds) {
      if (img.location === 'images' && !byFile.has(img.name)) byFile.set(img.name, img);
    }
  }
  refreshMedia(data);
  const imageFor = file => byFile.get(String(file || '').replaceAll('\\', '/').replace(/^\.\//, ''));
  const filename = f => imageFor(f)?.relPath || f;
  const src = file => imageFor(file)?.url || '';
  const moduleAt = card => moduleList.find(s => (card.sectionId ? card.sectionId === s.id : s.index === card.index) &&
    (!card.sectionType || card.sectionType === s.type));
  const sectionName = s => s?.title || sections[s?.type] || '原模块不存在';
  const newSuite = !saved && (singleProduct || style==='stage-orange');
  const views = newSuite ? singleViews({spec:base,model:base.meta?.model},
    images.map(({name,relPath})=>({name,file:relPath}))) : null;
  const firstImage = imageFor(mainHero?.image) ||
    (newSuite ? imageFor(views?.selected[0].asset.file) || images.find(finished) : images[0]);
  const startDetails = moduleList.filter(s => s.type !== 'hero' || s.image || s.title || s.description)
    .slice(0, limits.detail).map(s => ({ type: 'section', index: s.index }));
  if (saved && (saved.version !== 1 || !Array.isArray(saved.main) || !Array.isArray(saved.detail))) {
    throw Error('现有组图方案格式不兼容，请先核对产品资料。');
  }
  const plan = saved ? clone(saved) : {
    version: 1, enabled: true, category: 'other', target: 'both', size: 800,
    main: firstImage ? [raw(firstImage.relPath)] : [],
    detail: startDetails.length ? startDetails : firstImage ? [raw(firstImage.relPath)] : [],
    includeTable: true, specs: [],
  };
  plan.includeTable ??= true;
  plan.specs ??= [];
  plan.tableRows = data.shopTable || [];
  plan.tableError = data.shopTableError || '';
  // Editor-only data. Changing a gallery never writes back the variant table.
  plan.variants = variants;
  if (newSuite && firstImage && !finished(firstImage)) {
    const suite = posterForProduct(base,firstImage.relPath);
    if (views && views.selected[0].asset.file===firstImage.relPath) assignViews(suite,views);
    Object.assign(plan,suite);
  }
  const positions = { main: 0, detail: 0 };
  let view = plan.target === 'detail' ? 'detail' : 'main';
  let slot = 0, busy = false, dirty = false, drag, moving;
  const rows = () => plan[view];
  const current = () => rows()?.[positions[view]] || (view === 'detail' ? specCard : null);
  const main = () => view === 'main';
  const cardName = card => card.kitLayout === 'white' ? '套装白底图' :
    card.type === 'poster' ? scenes[card.scene] : card.type === 'section' ? sectionName(moduleAt(card)) :
    card.title || imageFor(card.items?.[0]?.image)?.name || modes[card.type] || '待选素材';
  const count = () => main() ? rows().length : rows().length + 1;
  const canUpload = !data.isDemo && typeof upload === 'function';

  root.setAttribute('aria-labelledby', 'shopTitleBar');
  root.innerHTML = `<style>${shopCss}\n${variantCss}</style>
    <header class="sc-bar">
      <div class="sc-brand"><span class="sc-logo">W</span><h2 id="shopTitleBar">${plan.category==='kit'?'组合搭配':'单个产品'}</h2><span class="sc-name" title="${text(title)}">${text(title)} · ${text(template?.name)}</span></div>
      <label class="sc-toggle"><input id="shopEnabled" type="checkbox" ${plan.enabled ? 'checked' : ''}>启用组图方案</label>
      ${action('close', '关闭', false, 'sc-close')}
    </header>
    <div class="sc-nav">
      <div class="sc-tabs" role="group" aria-label="编辑区域">
        <button type="button" data-shop-view="main">轮播主图</button>
        <button type="button" data-shop-view="detail">详情页</button>
        <button type="button" data-shop-view="all">整套预览</button>
      </div>
      <div class="sc-settings">
        <label>主图边长 <input id="shopSize" type="number" min="600" max="2400" step="1" required value="${text(plan.size)}"> px</label>
        <label>导出 <select id="shopTarget">
          ${option('both', '主图和详情页', plan.target === 'both')}
          ${option('main', '仅主图', plan.target === 'main')}
          ${option('detail', '仅详情页', plan.target === 'detail')}
        </select></label>
      </div>
    </div>
    <div class="sc-work">
      <aside class="sc-rail" aria-label="内容排序"></aside>
      <div class="sc-stage"><div class="sc-preview"></div></div>
      <aside class="sc-inspector"><div class="sc-edit"></div></aside>
    </div>
    <div class="sc-overview" hidden></div>
    <footer class="sc-foot">
      <div class="sc-message"><strong id="shopResult"></strong>
        <div class="sc-status" role="status"></div>
      </div>
      ${action('save', data.isDemo ? '演示产品只读' : '保存方案', data.isDemo, 'sc-save')}
    </footer>
    <input type="file" accept="image/jpeg,image/png,image/webp" multiple id="shopFiles" hidden>`;
  const rail = $('.sc-rail'), stage = $('.sc-stage'), preview = $('.sc-preview');
  const inspector = $('.sc-inspector'), editor = $('.sc-edit'), summary = $('.sc-overview');
  const status = $('.sc-status');
  const msg = (value = '', error = false) => {
    status.classList.toggle('is-error', error);
    status.textContent = value || (data.isDemo ? '只读试排，关闭后不保留本次编辑。' :
      !plan.enabled ? '关闭组图后，电商详情页沿用原模板排版。' :
      '保存后在工作台预览、质检并出图。技术参数固定在详情页末尾。');
  };
  function counts() {
    const parts = [];
    if (plan.target !== 'detail') parts.push(`${plan.main.length} 张主图`);
    if (plan.target !== 'main') parts.push(`详情长图与切片（${plan.detail.length} 屏图文 + 参数${variants ? ' · '+variants.rows.length+' 种规格' : ''}）`);
    $('#shopResult').textContent = [dirty ? '未保存' : '', plan.enabled ? parts.join(' · ') : '沿用普通详情页'].filter(Boolean).join(' · ');
    $('#shopSize').disabled = plan.target === 'detail';
  }
  const changed = () => { dirty = true; msg(); counts(); };
  function requestClose() {
    if (busy) return;
    if (dirty && !data.isDemo && !window.confirm('当前组图尚未保存，确定放弃本次修改？已上传到产品目录的图片会保留。')) return;
    controller.abort();
    close();
  }
  // Measure only already displayed product images. Keep masks in this dialog
  // and refresh the artwork without touching form focus or the saved plan.
  const photos = new Map();
  const kitPhotos = { get:file=>photos.get(src(file)) || {isolated:false,enabled:imageFit==='auto'} };
  const samePhoto = image => [...plan.main,...plan.detail].filter(c=>c.kitLayout)
    .flatMap(c=>c.items).filter(it=>filename(it.image)===filename(image));
  let painting = false;
  root.addEventListener('error', ({target:img})=>{
    if (!img.matches?.('.sc-compare img')) return;
    const note=img.closest('.sc-compare').querySelector('p');
    note.textContent='图片无法载入，请在图库中重新选择。';
    note.classList.add('is-warning');
  }, {capture:true,signal});
  root.addEventListener('load', ({target:img})=>{
    if (!img.matches?.('.sc-picture .kit-original,.sc-overview .kit-original,.sc-compare img') &&
        !(imageFit==='auto' && img.matches?.(':is(.sc-picture,.sc-overview) .shop-card--poster:not(.poster-white) :is(.poster-product,.poster-extra)'))) return;
    const url=img.getAttribute('src');
    if (!url || photos.has(url)) return;
    const file=images.find(i=>i.url===url);
    if (!file) return;
    const sourceWidth=img.naturalWidth, sourceHeight=img.naturalHeight;
    const supported=/\.(png|jpe?g|webp)$/i.test(file.name) && !(file.size>10*1024*1024);
    const photo=supported ? measureKitPhoto(img,sourceWidth,sourceHeight,(width,height)=>
      Object.assign(document.createElement('canvas'),{width,height})) : {isolated:false};
    photos.set(url,{sourceWidth,sourceHeight,rawAspect:sourceWidth/sourceHeight,...photo,enabled:imageFit==='auto'});
    if (painting) return;
    painting = true;
    requestAnimationFrame(()=>{
      painting = false;
      if (signal.aborted) return;
      if (view==='all') return overview();
      if (!current()?.kitLayout && current()?.type!=='poster') return;
      const picture=$('.sc-picture');
      if (picture) picture.innerHTML=cardHTML(current(),main());
      if (current().kitLayout) refreshComparison();
      updateThumbnail();
    });
  }, {capture:true,signal});
  function cardHTML(card, square) {
    card = outputCard(card);
    if (card.type === 'section') {
      const sec = moduleAt(card);
      return `<div class="sc-section"><small>${text(sections[sec?.type])}</small><strong>${text(sectionName(sec))}</strong>
        ${sec?.description ? `<p>${text(sec.description)}</p>` : ''}
        ${src(sec?.image) ? `<img src="${text(src(sec.image))}" alt="">` : ''}
        ${Array.isArray(sec?.items) ? sec.items.map(it => `<p>${text(it?.title || it?.description)}</p>`).join('') : ''}
      </div>`;
    }
    if (card.type === 'spec') return window.ShopSpecs.preview(plan);
    if (card.items.some(it => !src(it.image)) || (card.backgroundImage && !src(card.backgroundImage))) {
      return '<div class="sc-empty">图片缺失，请重新选图</div>';
    }
    const names=plan.category==='kit' ? kitNames(plan,plan.tableRows) : undefined;
    return renderShopCard(card, { src, square, style, variants, kitPhotos, names, brand:base.meta?.brand });
  }
  function line(card, i, selected) {
    const pinned = card.type === 'spec';
    const name = cardName(card);
    const tag = pinned ? '固定在末尾' : card.type === 'section' ? '模板模块' :
      (kitLayouts[card.kitLayout] || modes[card.type]) + (card.items.length > 1 ? ` · ${card.items.length} 张` : '');
    const thumb = pinned ? '<span class="sc-spec-icon" aria-hidden="true"></span>' :
      card.type === 'section' ? '<span class="sc-block-icon" aria-hidden="true"></span>' : cardHTML(card, main());
    return `<button type="button" class="sc-line" data-shop-item="${i}" aria-pressed="${selected}" draggable="${!pinned}">
      <span class="sc-num">${pad(i)}</span>
      <span class="sc-thumb">${thumb}</span>
      <span class="sc-info"><strong title="${text(name)}">${text(name)}</strong><small>${text(tag)}</small></span>
    </button>`;
  }
  function order(scroll = false) {
    const i = positions[view], cards = main() ? rows() : [...rows(), specCard];
    const full = rows().length >= limits[view], pinned = !cards[i] || cards[i].type === 'spec';
    const destination = main() ? 'detail' : 'main';
    const top = $('.sc-list')?.scrollTop || 0;
    rail.innerHTML = `${plan.category === 'kit'
      ? '<div class="sc-hint">选中「分格拼图」或「自由同框」，即可在右侧切换套装版式。</div>'
      : action('apply-set','套用 6 张主图 + 配套详情',!images.length,'sc-apply-set')}
      <div class="sc-heading"><b>${main() ? '轮播顺序' : '详情顺序'}</b><span>${cards.length} ${main() ? '张' : '屏'}</span></div>
      <div class="sc-list">${cards.map((card, n) => line(card, n, n === i)).join('')}</div>
      ${pinned ? '' : `<div class="sc-ops">${action('up', '上移', i < 1)}${action('down', '下移', i + 1 >= rows().length)}
        ${action('copy', '复制', full)}${action('remove', '移除')}</div>`}
      <div class="sc-insert">
        ${pinned || cards[i].type === 'section' ? '' : action('reuse', main() ? '复制到详情页' : '复制为主图',
          plan[destination].length >= limits[destination])}
        <button type="button" class="sc-btn sc-add" data-shop-add="raw" ${full || !images.length ? 'disabled' : ''}>＋ ${main() ? '添加主图' : '插入现成图'}</button>
        ${!images.length && canUpload && !main() ? action('upload', '上传产品图片') : action('import', '批量加入图库图片', full || !images.length)}
        ${main() ? '' : `<label class="sc-label" for="shopSection">产品已有模块</label>
          <select id="shopSection" ${moduleList.length ? '' : 'disabled'}>
            ${moduleList.length ? moduleList.map(s => option(s.index, sectionName(s))).join('') : '<option>暂无可插入模块</option>'}
          </select>
          <button type="button" class="sc-btn" data-shop-add="section" ${full || !moduleList.length ? 'disabled' : ''}>＋ 插入模板模块</button>`}
      </div>`;
    const stack = $('.sc-list');
    stack.scrollTop = top;
    if (scroll) stack.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  }
  function updateThumbnail() {
    const active = rail.querySelector('[aria-pressed=true]');
    if (active) active.outerHTML = line(current(), positions[view], true);
  }
  function canvas() {
    const card = current();
    const hint = card?.kitLayout
      ? '试排显示产品原图，边缘贴合和实际尺寸以保存后的预览为准。'
      : (card?.type === 'free' ? '拖动物件调整位置。' : '') + '模板、标识和实际尺寸以保存后预览为准。';
    preview.innerHTML = card ? `<div class="sc-heading"><b>${main() ? '轮播预览' : '单屏预览'}</b>
      <span>${main() ? '1 ∶ 1　' : ''}${pad(positions[view])} / ${pad(count() - 1)}</span></div>
      <div class="sc-picture">${cardHTML(card, main())}</div>
      <div class="sc-cycle">${action('prev', '上一张', !positions[view])}<span>${text(cardName(card))}</span>${action('next', '下一张', positions[view] + 1 === count())}</div>
      <div class="sc-hint">${hint}</div>` :
      '<div class="sc-empty"><b>还没有轮播主图</b>从产品图库选一张图作为第一张主图。</div>';
    $('.sc-picture [data-layer="' + slot + '"]')?.classList.add('is-selected');
    refreshComparison();
  }
  function gallery(card) {
    const selected = filename(card?.items[slot]?.image);
    return `<div class="sc-heading"><b>产品图库</b>
      ${canUpload ? action('upload', '上传图片') : `<span>${images.length} 张</span>`}</div>
      <div class="sc-gallery">${images.map(img =>
        `<button type="button" data-shop-image="${text(img.relPath)}" aria-pressed="${selected === img.relPath}" title="${text(img.relPath)}">
          <img loading="lazy" src="${text(img.url)}" alt=""><span>${text(img.name)}</span></button>`).join('')}
      </div>${images.length ? '' : '<p class="sc-hint">请先上传本产品的 JPG、PNG 或 WebP 图片。</p>'}`;
  }
  const sides = { left: '左', top: '上', right: '右', bottom: '下' };
  const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
  function cropControls(item) {
    return `<details class="sc-crop">
      <summary>局部取景<span>${item.crop ? '已设置' : '原图'}</span></summary>
      <p>当前图层四边各去掉的比例，不修改原图。</p>
      <div>${Object.entries(sides).map(([key, side]) => `<label>${side}
        <input type="number" data-shop-crop="${key}" min="0" max="99" step="0.1" value="${Number(item.crop?.[key] || 0)}"> %
      </label>`).join('')}</div>
      ${action('full-frame', '恢复完整画面')}
    </details>`;
  }
  function cropInput(el) {
    const key = el.dataset.shopCrop, item = current().items[slot];
    const crop = {left:0,top:0,right:0,bottom:0,...item.crop};
    const n = el.value === '' ? 0 : el.valueAsNumber;
    if (!Number.isFinite(n) || n < 0 || n > 99 || n + crop[opposite[key]] >= 100) {
      el.value = crop[key];
      return msg('每边取景范围为 0 至 99%，相对两边合计必须小于 100%。已保留上次取景。', true);
    }
    crop[key] = n;
    if (Object.values(crop).some(Boolean)) item.crop = crop;
    else delete item.crop;
    el.value = n;
    $('.sc-crop span').textContent = item.crop ? '已设置' : '原图';
    changed();
    canvas();
    updateThumbnail();
  }
  function pairedPoster(card) {
    if (card?.type !== 'poster' || card.scene === 'white') return null;
    const other = main() ? 'detail' : 'main';
    const match = candidate => candidate.type === 'poster' && candidate.scene === card.scene;
    if (plan[other].filter(match).length !== 1 || rows().filter(match).length !== 1) return null;
    const index = plan[other].findIndex(match);
    return {other, index, name:(main() ? '详情屏 ' : '主图 ') + pad(index)};
  }
  function backgroundOptions(card) {
    return backgrounds.map(img=>option(img.relPath, data.sceneImages?.includes(img) ?
      'AI 场景 · '+img.name.slice(10,18) : img.name, filename(card.backgroundImage)===img.relPath)).join('');
  }
  function posterControls(card) {
    const max = sceneLimit[card.scene];
    const white = card.scene === 'white';
    const pair = pairedPoster(card);
    const sceneList = Object.entries(scenes).map(([key,label])=>option(key,label,key===card.scene)).join('');
    const slots = card.items.map((it,i)=>option(i,(i===0?'主体图':'辅助图 '+i)+' · '+(imageFor(it.image)?.name || '需要换图'),i===slot)).join('');
    return `<label class="sc-field">画面用途<select id="shopScene">${sceneList}</select></label>
      ${pair ? action('sync-poster', '同步到' + pair.name + ' · ' + scenes[card.scene]) : ''}
      <label class="sc-field">选中图位后，从下方图库换图<select id="shopSlot">${slots}</select></label>
      ${max>1?`<div class="sc-ops">${action('add-layer','＋ 辅助图',!images.length||card.items.length>=max)}${action('drop','移除辅助图',slot===0)}</div>`:''}
      ${white ? '<p class="sc-hint">只展示商品，白底图不叠加文字或公司标识。请选用白底或透明图。</p>' : `
      <label class="sc-field">标题<textarea id="shopTitle" rows="2" maxlength="80">${text(card.title)}</textarea></label>
      <label class="sc-field">副标题<textarea id="shopSubtitle" rows="2" maxlength="180">${text(card.subtitle)}</textarea></label>
      <label class="sc-field">卖点标签 · 每行一条，最多 4 条<textarea id="shopTags" rows="3" maxlength="92">${text(card.tags.join('\n'))}</textarea></label>
      <label class="sc-field">场景背景<select id="shopBackdrop">${option('','使用模板背景',!card.backgroundImage)}
        ${backgroundOptions(card)}</select></label>
      <p class="sc-hint">建议用透明主体图。场景、技术可加 1 张辅助图，细节组合可加 6 张。展示图片不代表随箱提供。</p>`}`;
  }
  function kitControls(card) {
    const hints = {
      scene: '整套设备同框展示，图下不加名称、型号或数量。',
      focus: '突出主体，其他设备作为搭配展示。',
      white: '仅展示产品原图。保存时清空本张文案和背景，成图不叠加标识或图注。',
    };
    return `<div class="sc-kit">
      <label class="sc-field">套装版式<select id="shopKitLayout">
        ${option('', '原编排', !card.kitLayout)}
        ${Object.entries(kitLayouts).map(([key, name]) => option(key, name, card.kitLayout === key)).join('')}
      </select></label>
      <p>${hints[card.kitLayout] || '可试排场景组合、主体特写或纯白底，仅调整当前画面。'}</p>
    </div>`;
  }
  // Compare two views of the same local file. Only the second view has a mask.
  function refreshComparison() {
    const comparison=$('.sc-compare');
    if (!comparison || !current()?.kitLayout) return;
    const item=current().items[slot], url=src(item?.image);
    const photo=photos.get(url), info=overviewPhoto(current(),item,photo);
    if (!info) return;
    const smart=(item.photoTreatment || imageFit)==='auto' && info.isolated;
    const {sourceWidth:w,sourceHeight:h,subjectWidth:sw,subjectHeight:sh}=info;
    const view=comparison.querySelector('.sc-result');
    if (info.isolated) {
      view.style.setProperty('--sc-view','inset('+info.inset+')');
      if (info.mask) view.style.setProperty('--sc-mask','url('+info.mask+') center/contain no-repeat');
    }
    comparison.querySelectorAll('figure').forEach((figure,i)=>figure.classList.toggle('is-current',i===Number(smart)));
    comparison.querySelector('figcaption small').textContent=w+' × '+h+' px';
    comparison.querySelector('figure:last-of-type small').textContent=sw && sh ? sw+' × '+sh+' px' : '保留全图';
    const status=comparison.querySelector('p');
    const note=info!==photo ? '组合画面取双视图中的一个视角，选「保留原图」可显示完整照片' :
      info.mask ? '已分离白底' : '已收紧透明留白';
    status.textContent=!info.isolated ? '边缘不确定，保留全图。建议换用清晰的白底图或透明图。' :
      smart ? note+'。请核对轮廓和细节。' : '当前保留原图，可对照右侧智能效果。';
    // A single photograph may have several placements. Use the largest one.
    const width=smart && sw ? sw : w, height=smart && sh ? sh : h;
    const zoom=main() ? Math.max(0,...[...preview.querySelectorAll('.kit-original')]
      .filter(img=>img.getAttribute('src')===url)
      .map(img=>Math.min(parseFloat(img.parentElement.style.width)/width,
        parseFloat(img.parentElement.style.height)/height)*plan.size/100)) : 0;
    const low=zoom>1.5 || Math.max(width,height)<320;
    if (low) status.textContent+=(zoom>1.5 ? '主图预计放大约 '+zoom.toFixed(1)+' 倍' : '图片分辨率偏低')+'，建议换高清原图。';
    status.classList.toggle('is-warning',low || !info.isolated);
  }
  function kitItemControls(item, white) {
    const url=text(src(item.image));
    return `<section class="sc-treatment">
      <label class="sc-field">原产品图智能处理
        <select id="shopKitTreatment">
          ${option('', '跟随图片适配', !item.photoTreatment)}
          ${option('auto', '智能处理', item.photoTreatment==='auto')}
          ${option('original', '保留原图', item.photoTreatment==='original')}
        </select>
      </label>
      ${url ? `<div class="sc-compare">
        <figure><div><img src="${url}" alt="原图"></div><figcaption>原图<small></small></figcaption></figure>
        <figure><div><img class="sc-result" src="${url}" alt="智能处理预览"></div><figcaption>智能效果<small></small></figcaption></figure>
        <p role="status">正在本机识别主体…</p>
      </div>` : '<span>请先选择有效的产品图。</span>'}
      <small>本机处理，套装自动版式使用同一设置，原图不变。</small>
    </section>
    <div class="sc-kit-item">
      <label class="sc-field">设备类型<select id="shopKitKind">
        ${Object.entries(kitKinds).map(([k, name]) => option(k, name, k === item.kind)).join('')}
      </select></label>
      <label class="sc-field">搭配数量<input type="number" id="shopKitQuantity" min="1" max="99" required value="${text(item.quantity || 1)}"></label>
    </div>
    <label class="sc-field">这张原图里有什么
      <select id="shopKitPhotoMode">
        ${option('', '自动判断', !item.photoMode)}
        ${option('single', '单件产品 · 可按数量排列', item.photoMode==='single')}
        ${option('group', '多件或多视角合照 · 只摆一次', item.photoMode==='group')}
      </select>
    </label>
    ${white ? '' : `<label class="sc-field">设备名称（用于参数分组）
      <input type="text" maxlength="32" id="shopKitRole" placeholder="例如会议主机" value="${text(roles.includes(item.role)?'':item.role)}">
    </label>
    <label class="sc-field">内部型号（只供核对，不在成图显示）
      <input type="text" maxlength="91" id="shopKitModel" value="${text(kitModel(item))}">
    </label>`}`;
  }
  function controls(card) {
    if (card.type==='poster') return posterControls(card);
    const item = card.items[slot], free = card.type === 'free' && !card.kitLayout;
    const axis = (key, name, min, max, unit) =>
      `<label><span>${name}</span><input type="range" min="${min}" max="${max}" data-shop-axis="${key}" value="${Number(item[key])}">
        <output>${Number(item[key])}${unit}</output></label>`;
    if (!item) return '';
    const white = card.kitLayout === 'white';
    const fields = `${plan.category === 'kit' ? kitControls(card) : ''}
      <label class="sc-field">${free ? '当前图层' : '当前图位'}
        <select id="shopSlot">${card.items.map((it, i) => option(i, pad(i) + ' · ' + (imageFor(it.image)?.name || '需要换图'), i === slot)).join('')}</select>
      </label>
      <div class="sc-ops">
        ${action('add-layer', free ? '＋ 物件' : '＋ 图位', !images.length || card.items.length >= limits[card.type])}
        ${action('front', free ? '置顶' : '前移', free ? slot === card.items.length - 1 : !slot)}
        ${action('drop', '移除', card.items.length === 1)}
      </div>
      ${card.kitLayout ? kitItemControls(item, white) : item.caption !== undefined ? `<label class="sc-field">图注（套装型号仅供核对）
        <input type="text" maxlength="96" id="shopCaption" value="${text(item.caption)}">
      </label>` : ''}`;
    if (white) return fields;
    return `${fields}
      ${free ? `<label class="sc-field">物件用途
        <select id="shopRole">${[...new Set([item.role, ...roles])].filter(Boolean).map(r => option(r, r, item.role === r)).join('')}</select>
      </label>
      <div class="sc-ranges">
        ${axis('w', '宽度', 1, 100, '%')}${axis('h', '高度', 1, 100, '%')}
        ${axis('x', '水平', 0, 100, '%')}${axis('y', '垂直', 0, 100, '%')}
        ${axis('angle', '旋转', -360, 360, '°')}
      </div>
      <label class="sc-toggle"><input type="checkbox" id="shopMultiply" ${item.multiply ? 'checked' : ''}>白底融入背景（正片叠底）</label>
      ${cropControls(item)}` : ''}
      <div class="sc-form">
        <label class="sc-field">画面标题<textarea id="shopTitle" rows="2" maxlength="80" placeholder="可选，可换行">${text(card.title)}</textarea></label>
        <label class="sc-color">底色<input type="color" id="shopBg" value="${text(card.background)}"></label>
      </div>
      <label class="sc-field">副标题<textarea id="shopSubtitle" rows="2" maxlength="180" placeholder="可选">${text(card.subtitle)}</textarea></label>
      ${free ? `<div class="sc-ranges">
        <strong>文字位置</strong>
        <label><span>距左</span><input type="range" aria-label="文字左边距" data-shop-inset="copyLeft" min="0" max="85" step=".5" value="${card.copyLeft ?? 5.5}"><output>${card.copyLeft ?? 5.5}%</output></label>
        <label><span>距顶</span><input type="range" aria-label="文字上边距" data-shop-inset="copyTop" min="0" max="85" step=".5" value="${card.copyTop ?? 5}"><output>${card.copyTop ?? 5}%</output></label>
      </div>` : ''}
      <label class="sc-field">背景图<select id="shopBackdrop">${option('', card.kitLayout ? '使用版式底色' : '使用纯色', !card.backgroundImage)}${backgroundOptions(card)}</select></label>`;
  }
  function edit() {
    const card = current();
    if (!card) {
      editor.innerHTML = gallery();
      return;
    }
    if (card.type === 'section') {
      const sec = moduleAt(card);
      editor.innerHTML = `<div class="sc-heading"><b>模板模块</b></div>
        <label class="sc-field">引用内容<select id="shopOrigin">
          ${sec ? '' : '<option value="">需重新选择</option>'}
          ${moduleList.map(s => option(s.index, sectionName(s), sec === s)).join('')}
        </select></label>
        <p class="sc-hint">引用当前产品的图文素材，调整这里的顺序不会改动原产品。保存后可在工作台预览实际模板排版。</p>`;
      return;
    }
    editor.innerHTML = `<div class="sc-heading"><b>${main() ? '主图 ' + pad(positions.main) : '详情第 ' + pad(positions.detail) + ' 屏'}</b><span>画面布局</span></div>
      <div class="sc-modes">${Object.entries(modes).map(([key, label]) =>
        `<button type="button" class="sc-btn" data-shop-mode="${key}" aria-pressed="${card.type === key}">${label}</button>`).join('')}</div>
      ${card.type === 'raw' ? '<p class="sc-hint">直接使用整张成图，主图按比例放入正方形画布。点击下方图片即可替换。</p>' : controls(card)}
      ${gallery(card)}`;
    refreshComparison();
  }
  function overview() {
    const tile = (card, i, tab) =>
      `<button type="button" class="sc-tile" data-shop-open="${tab}" data-index="${i}" aria-label="编辑${tab === 'main' ? '主图' : '详情'} ${i + 1}">
        ${cardHTML(card, tab === 'main')}${tab === 'main' ? `<span>${pad(i)}　${text(cardName(card))}</span>` : ''}
      </button>`;
    const parts = [...plan.detail, specCard];
    summary.innerHTML = `<div class="sc-sheets">
      <h3>轮播主图 <small>${plan.target === 'detail' ? '本次不导出' : '单张导出'}</small></h3>
      <div class="sc-tiles">${plan.main.map((r, i) => tile(r, i, 'main')).join('') || '暂未添加主图'}</div>
      <h3>详情页顺序 <small>点选返回编辑</small></h3>
      <div class="sc-index">${parts.map((r, i) => `<button type="button" data-shop-open="detail" data-index="${i}"><b>${pad(i)}</b>${text(cardName(r))}</button>`).join('')}</div>
      <p class="sc-hint">此处预览组图顺序。引用模块、标识和图片贴合以保存后的模板预览为准。</p>
    </div>
    <div class="sc-whole">
      <h3>详情长图 <small>${plan.target === 'main' ? '本次不导出' : '连续预览'}</small></h3>
      ${parts.map((r, i) => tile(r, i, 'detail')+(i===0 && variants && window.ShopSpecs.hasRows(plan)?variantMarkup(variants):'')).join('')}
    </div>`;
  }
  function render(reset = false) {
    const all = view === 'all';
    root.querySelectorAll('[data-shop-view]').forEach(b => b.setAttribute('aria-pressed', b.dataset.shopView === view));
    $('.sc-work').hidden = all;
    summary.hidden = !all;
    counts();
    if (all) {
      overview();
      return;
    }
    summary.replaceChildren();
    order(reset);
    if (reset) {
      stage.scrollTop = 0;
      inspector.scrollTop = 0;
    }
    if (current()?.type === 'spec') {
      editor.replaceChildren();
      preview.replaceChildren();
      let category = plan.category;
      window.ShopSpecs.mount({ editor, preview, plan, onChange() {
        if (category !== plan.category) {
          category = plan.category;
          order();
        }
        changed();
      } });
    } else {
      canvas();
      edit();
    }
  }
  function select(tab, index = positions[tab]) {
    view = tab;
    if (view !== 'all') positions[view] = Math.max(0, Math.min(index, count() - 1));
    slot = 0;
    msg();
    render(true);
  }
  function insert(cards) {
    const target = rows();
    const next = Math.min(target.length, positions[view] + 1);
    const added = cards.slice(0, limits[view] - target.length);
    if (!added.length) return;
    target.splice(next, 0, ...added);
    changed();
    select(view, next);
    if (added.length < cards.length) msg(`最多 ${limits[view]} 项，本次已加入 ${added.length} 张。`);
  }
  function move(from, dest) {
    const target = rows();
    if (!target[from] || !target[dest] || from === dest) return;
    target.splice(dest, 0, target.splice(from, 1)[0]);
    changed();
    select(view, dest);
  }
  function unused(except) {
    const taken = new Set(except.map(i => filename(i.image)));
    return images.filter(i => !taken.has(i.relPath));
  }
  function nextImage(items) {
    return unused(items)[0]?.relPath || images[0]?.relPath;
  }
  // 老方案只有“型号 × 数量”。优先复用同一素材的主体比例，缺失时取本机原图比例。
  function prepareKitItem(item) {
    item.quantity ??= Number(kitCaption(item.caption)?.[2] || 1);
    const treatment=samePhoto(item.image).find(it=>it.photoTreatment)?.photoTreatment;
    if (treatment && !item.photoTreatment) item.photoTreatment=treatment;
    if (item.kind && item.aspect) return;
    const same = [...plan.main, ...plan.detail].flatMap(card => card.items || [])
      .find(it => it !== item && it.aspect && filename(it.image) === filename(item.image));
    item.kind ??= same?.kind || Object.keys(kitKinds).find(key => kitKinds[key] === item.role) || 'other';
    item.aspect ??= same?.aspect;
    if (item.aspect) return;
    const img = [...root.querySelectorAll('img')].find(img => img.getAttribute('src') === src(item.image) && img.naturalHeight);
    if (img) item.aspect = Math.min(1000, Math.max(.001, img.naturalWidth / img.naturalHeight));
  }
  function setKitQuantity(item, model, quantity) {
    item.quantity = quantity;
    item.caption = model.trim() ? model.trim() + ' × ' + quantity : '';
  }
  function mode(card, type) {
    if (type === card.type || !images.length) return;
    const discards = type==='poster' || card.type==='poster' || card.items.length > (limits[type] || 1) ||
      type === 'raw' && (card.title || card.subtitle || card.backgroundImage) ||
      card.type === 'free' && (card.backgroundImage || card.copyTop != null || card.copyLeft != null || card.items.some(it => it.crop || it.multiply));
    if (discards && !window.confirm('将清除当前画面中不适用的图位、取景、背景、叠底或文字设置。图库原图保留。继续吗？')) return;
    const first = card.items[slot]?.image || nextImage([]);
    if (type==='poster') {
      rows()[positions[view]]=posterForProduct(base,first).main[0];
    } else if (type === 'raw') {
      delete card.copyLeft;
      delete card.copyTop;
      rows()[positions[view]]=raw(first);
    } else {
      if (type === 'grid') {
        card.items.forEach(item => { delete item.crop; delete item.multiply; });
        delete card.copyLeft;
        delete card.copyTop;
        card.items = card.items.slice(0, limits.grid);
        if (card.items.length === 1 && images.length > 1) card.items.push(layer(nextImage(card.items), 1));
      }
      delete card.scene; delete card.tags;
      card.type = type;
      if (card.kitLayout) card.items.forEach(prepareKitItem);
    }
    slot = 0;
    changed();
    render();
  }
  function changeLayer(fn) {
    const card = current();
    fn(card);
    if (card.kitLayout) card.items.forEach(prepareKitItem);
    changed();
    canvas();
    edit();
    updateThumbnail();
  }
  function spatialChange() {
    const item = current().items[slot];
    const node = $('.sc-picture [data-layer="' + slot + '"]');
    if (node) {
      Object.assign(node.style, {
        left: item.x+'%', top: item.y+'%', width: item.w+'%', height: item.h+'%',
        transform: `translate(-50%, -50%) rotate(${item.angle}deg)`,
      });
    }
    editor.querySelectorAll('[data-shop-axis]').forEach(el => {
      const axis = el.dataset.shopAxis;
      el.value = item[axis];
      el.nextElementSibling.textContent = el.value + (axis === 'angle' ? '°' : '%');
    });
    changed();
  }
  async function running(label, fn) {
    if (busy) return;
    busy = true;
    root.inert = true;
    msg(label);
    try {
      await fn();
    } catch (err) {
      msg(err.message || String(err), true);
    } finally {
      busy = false;
      root.inert = false;
    }
  }
  async function addFiles(files) {
    if (!canUpload || !files.length) return;
    await running('正在上传到当前产品…', async () => {
      const names = new Set(images.map(img => img.relPath));
      const updated = await upload(files);
      refreshMedia(updated);
      const extras = images.filter(img => !names.has(img.relPath));
      if ((!current() || current().type === 'spec') && extras.length) insert(extras.map(img => raw(img.relPath)));
      else render();
      msg('图片已上传到产品图库。选中图片可更换当前图位。');
    });
  }
  function persist() {
    if (data.isDemo || busy) return;
    for (const key of ['main','detail']) {
      const pos = plan[key].findIndex(c => c.type === 'poster' && c.items.some(item => !item.image));
      if (pos < 0) continue;
      select(key,pos);
      slot = current().items.findIndex(item => !item.image);
      edit();
      return msg('请选择辅助图，或移除空白图位后再保存。', true);
    }
    if (plan.enabled && plan.target !== 'detail' && (!plan.main.length || !$('#shopSize').checkValidity())) {
      select('main');
      return msg(!plan.main.length ? '请至少添加一张主图。' : '主图边长请输入 600 到 2400 之间的整数。', true);
    }
    if (plan.enabled && plan.target !== 'main') {
      if (!plan.detail.length) {
        select('detail');
        return msg('请在参数表前至少添加一屏详情内容。', true);
      }
      try { window.ShopSpecs.validate(plan); } catch (err) {
        select('detail', plan.detail.length);
        return msg(err.message, true);
      }
    }
    const { tableRows, tableError, variants:editorVariants, ...payload } = plan;
    for (const key of ['main', 'detail']) payload[key] = payload[key].map(outputCard);
    running('正在保存方案…', async () => {
      await save(clone(payload));
      dirty = false;
      controller.abort();
    });
  }
  on('click', event => {
    const b = event.target.closest('button');
    if (!b || b.disabled || busy) return;
    const d = b.dataset;
    const action = d.shopAction;
    if (action === 'close') return requestClose();
    if (action === 'save') return persist();
    if (d.shopView) return select(d.shopView);
    if (d.shopOpen) return select(d.shopOpen, Number(d.index));
    if (view === 'all') return;
    const card = current(), i = positions[view];
    if (d.shopItem != null) return select(view, Number(d.shopItem));
    if (d.shopMode) return mode(card, d.shopMode);
    if (d.shopAdd === 'raw') return insert([raw(nextImage(rows().flatMap(c => c.items || [])))]);
    if (d.shopAdd === 'section') return insert([{ type: 'section', index: Number($('#shopSection').value) }]);
    if (d.shopImage) {
      if (!card) return insert([raw(d.shopImage)]);
      changeLayer(c => {
        if (!c.items[slot]) c.items.push(layer(d.shopImage));
        else if (filename(c.items[slot].image) !== d.shopImage) {
          c.items[slot].image = d.shopImage;
          delete c.items[slot].crop;
          delete c.items[slot].aspect;
          delete c.items[slot].quantity;
          delete c.items[slot].photoMode;
          delete c.items[slot].photoTreatment;
          delete c.items[slot].kind;
          if (plan.category === 'kit' && !roles.includes(c.items[slot].role)) c.items[slot].role = '套装成员';
          if (c.items[slot].caption !== undefined) c.items[slot].caption = '';
        }
      });
      return;
    }
    switch (action) {
      case 'apply-set': {
        const image = card?.items?.[0]?.image || firstImage?.relPath || images[0]?.relPath;
        if (!src(image)) return msg('请先选择当前产品的主体图片。',true);
        if (!window.confirm('以「'+imageFor(image).name+'」为主体，重新生成 6 张主图和 5 屏配套详情？当前编排会被替换，技术参数保留，保存后生效。')) return;
        Object.assign(plan,posterForProduct(base,image),{target:'both',enabled:true});
        $('#shopTarget').value='both'; $('#shopEnabled').checked=true;
        positions.main=0; positions.detail=0;
        changed();select('all');
        return msg('已生成可编辑草稿。点任一画面换图、修改文字。主图和详情可分别调整。');
      }
      case 'prev': return select(view, i - 1);
      case 'next': return select(view, i + 1);
      case 'up': return move(i, i - 1);
      case 'down': return move(i, i + 1);
      case 'copy': return insert([clone(card)]);
      case 'sync-poster': {
        const pair = pairedPoster(card);
        if (!pair) return;
        if (card.items.some(it => !src(it.image))) return msg('请先补齐当前画面的图片。', true);
        if (!window.confirm('用当前画面的图片、背景和文字覆盖' + pair.name + '「' + scenes[card.scene] + '」？仅同步这一次，保存方案后生效。')) return;
        plan[pair.other][pair.index] = clone(card);
        changed();
        return msg('已同步到' + pair.name + '，两处仍可单独修改。');
      }
      case 'reuse': {
        const dest = main() ? 'detail' : 'main';
        plan[dest].push(clone(card));
        changed();
        select(dest, plan[dest].length - 1);
        msg('已添加独立副本，修改这里的内容不会影响原画面。');
        return;
      }
      case 'remove':
        rows().splice(i, 1);
        changed();
        return select(view, i);
      case 'upload': return $('#shopFiles').click();
      case 'full-frame': return changeLayer(c => { delete c.items[slot].crop; });
      case 'import': {
        const extras = unused(rows().filter(c => c.type === 'raw').flatMap(c => c.items));
        if (!extras.length) return msg('当前列表已包含图库中的全部成图。');
        const total = Math.min(extras.length, limits[view] - rows().length);
        if (window.confirm(`按文件名顺序加入 ${total} 张图片？已作为整张成图加入的素材会跳过。`)) insert(extras.map(img => raw(img.relPath)));
        return;
      }
      case 'add-layer': {
        changeLayer(c => {
          slot = c.items.length;
          c.items.push(layer(c.type === 'poster' ? '' : nextImage(c.items), slot));
        });
        if (card.type === 'poster') msg('请在右侧图库中选择对应的辅助图。');
        return;
      }
      case 'drop': return changeLayer(c => {
        c.items.splice(slot, 1);
        slot = Math.min(slot, c.items.length - 1);
      });
      case 'front': return changeLayer(c => {
        const [it] = c.items.splice(slot, 1);
        slot = c.type === 'free' && !c.kitLayout ? c.items.length : slot - 1;
        c.items.splice(slot, 0, it);
      });
    }
  });
  on('change', ({ target: el }) => {
    if (busy) return;
    if (el.dataset.shopCrop) return cropInput(el);
    switch (el.id) {
      case 'shopFiles': {
        const files = Array.from(el.files);
        el.value = '';
        return addFiles(files);
      }
      case 'shopEnabled': plan.enabled = el.checked; return changed();
      case 'shopTarget': plan.target = el.value; return changed();
      case 'shopKitLayout': return changeLayer(c => {
        delete c.scene;
        if (el.value) c.kitLayout = el.value;
        else delete c.kitLayout;
      });
      case 'shopKitKind': return changeLayer(c => {
        const item = c.items[slot];
        item.kind = el.value;
        if (!roles.includes(item.role) || item.role === '套装成员') item.role = kitKinds[item.kind];
      });
      case 'shopKitPhotoMode': return changeLayer(c => {
        if (el.value) c.items[slot].photoMode = el.value;
        else delete c.items[slot].photoMode;
      });
      case 'shopKitTreatment': {
        for (const item of samePhoto(current().items[slot].image)) {
          if (el.value) item.photoTreatment=el.value;
          else delete item.photoTreatment;
        }
        changed(); canvas(); order();
        return;
      }
      case 'shopKitQuantity': {
        const item = current().items[slot];
        if (!el.checkValidity()) {
          el.value = item.quantity || 1;
          return msg('每款设备的搭配数量应为 1 至 99 的整数。', true);
        }
        setKitQuantity(item, kitModel(item), el.valueAsNumber);
        changed();
        canvas();
        return updateThumbnail();
      }
      case 'shopScene': {
        const scene=el.value, card=current();
        const discard=card.items.length>sceneLimit[scene] || scene==='white' && (card.title || card.subtitle || card.tags.length || card.backgroundImage);
        if (discard && !window.confirm('新画面会移除不适用的图位或文字，原图保留。继续吗？')) {el.value=card.scene;return;}
        slot=0;
        return changeLayer(c=>{
          c.scene=scene;
          c.items=c.items.slice(0,sceneLimit[scene]);
          if(scene==='white') Object.assign(c,{title:'',subtitle:'',tags:[],backgroundImage:''});
        });
      }
      case 'shopSlot':
        slot = Number(el.value); canvas(); edit(); return;
      case 'shopOrigin':
        if (!el.value) return;
        rows()[positions.detail] = { type: 'section', index: Number(el.value) };
        changed();
        return render();
      case 'shopRole': return changeLayer(c => { c.items[slot].role = el.value; });
      case 'shopMultiply': return changeLayer(c => { c.items[slot].multiply = el.checked; });
      case 'shopBackdrop': return changeLayer(c => { c.backgroundImage = el.value; });
    }
    if (el.dataset.shopAxis) updateThumbnail();
  });
  on('input', ({ target: el }) => {
    if (busy) return;
    if (el.id === 'shopSize') {
      if (el.checkValidity()) plan.size = el.valueAsNumber;
      refreshComparison();
      changed();
      return;
    }
    if (el.dataset.shopAxis) {
      current().items[slot][el.dataset.shopAxis] = el.valueAsNumber;
      spatialChange();
      return;
    }
    if (el.dataset.shopInset) {
      current()[el.dataset.shopInset] = el.valueAsNumber;
      el.nextElementSibling.textContent = el.value + '%';
      changed();
      canvas();
      return updateThumbnail();
    }
    if (el.id === 'shopTags') {
      current().tags = el.value.split('\n').map(t=>t.trim()).filter(Boolean);
      changed(); canvas(); return updateThumbnail();
    }
    if (el.id === 'shopKitRole') {
      const item=current().items[slot], model=kitModel(item);
      for (const card of [...plan.main,...plan.detail]) for (const it of card.items || []) {
        if (it===item || model && kitModel(it)===model && kitCaption(it.caption)) it.role=el.value.trim();
      }
      changed(); canvas(); return updateThumbnail();
    }
    if (el.id === 'shopCaption' || el.id === 'shopKitModel') {
      const item = current().items[slot];
      if (el.id === 'shopKitModel') setKitQuantity(item, el.value, item.quantity || 1);
      else {
        item.caption = el.value;
        delete item.quantity;
      }
      changed();
      canvas();
      return updateThumbnail();
    }
    const property = { shopTitle: 'title', shopSubtitle: 'subtitle', shopBg: 'background' }[el.id];
    if (property) {
      current()[property] = el.value;
      changed();
      canvas();
      updateThumbnail();
    }
  });

  // Keep the selected layer under the pointer even when it passes another layer.
  on('pointerdown', e => {
    const target = e.target.closest('.sc-picture .shop-layer');
    if (!target || e.button !== 0 || drag || busy || current()?.kitLayout) return;
    slot = Number(target.dataset.layer);
    const item = current().items[slot];
    const rect = target.closest('.shop-card').getBoundingClientRect();
    preview.querySelectorAll('.shop-layer').forEach(n => n.classList.toggle('is-selected', n === target));
    drag = { id: e.pointerId, px: e.clientX, py: e.clientY, x: item.x, y: item.y, rect };
    target.setPointerCapture(e.pointerId);
    edit();
  });
  on('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    const item = current().items[slot];
    const clamp = v => Math.min(100, Math.max(0, Math.round(v * 10) / 10));
    item.x = clamp(drag.x + (e.clientX - drag.px) / drag.rect.width * 100);
    item.y = clamp(drag.y + (e.clientY - drag.py) / drag.rect.height * 100);
    spatialChange();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) on(type, e => {
    if (drag?.id === e.pointerId) { drag = null; updateThumbnail(); }
  });
  on('dragstart', e => {
    const line = e.target.closest('[data-shop-item][draggable="true"]');
    if (!line) return;
    moving = Number(line.dataset.shopItem);
    e.dataTransfer.setData('text/plain', String(moving));
    e.dataTransfer.effectAllowed = 'move';
  });
  on('dragover', e => {
    const target = e.target.closest('[data-shop-item][draggable="true"]');
    if (moving == null || !target) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    rail.querySelector('.sc-move')?.classList.remove('sc-move');
    target.classList.add('sc-move');
  });
  function finishMove() {
    moving = null;
    rail.querySelector('.sc-move')?.classList.remove('sc-move');
  }
  on('drop', e => {
    const target = e.target.closest('[data-shop-item][draggable="true"]');
    if (moving == null || !target) return;
    e.preventDefault();
    move(moving, Number(target.dataset.shopItem));
    finishMove();
  });
  on('dragend', finishMove);
  msg();
  render();
  return { requestClose, isDirty: () => busy || dirty };
}

window.ShopComposer = { open };
