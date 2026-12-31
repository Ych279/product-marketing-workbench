// A product has one optional shop plan. Its section order is independent of the flyer.
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { resolveAssetFile } from '../pdp-generator/paths.mjs';
import { getSectionTableRef, resolveSectionTablePath, loadTableFile, specColumns } from '../pdp-generator/table-loader.mjs';
import { normalizeSpecs, getSpecGroups } from './specifications.mjs';
import { variantsFor } from './variants.mjs';
import { sceneLimit } from './poster.mjs';
import { sceneFilePattern } from './scene-plan.mjs';
import { normalizeSeries, seriesContent } from './series-cards.mjs';

const prepared = Symbol('prepared shop composition');
const comparison = Symbol('checked series comparison');
const moduleTypes = new Set(['hero', 'highlights', 'gallery_story', 'image_table', 'io_diagram', 'acoustic_metrics', 'notes_and_box']);
const invalid = message => { throw Object.assign(new Error(message), { status: 400, code: 'INVALID_SHOP_PLAN' }); };
function text(value, limit) {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length > limit || value.includes('\0')) invalid('组图文字或文件名无效，请检查长度。');
  return value.trim();
}
function number(v, fallback, min, max) {
  const n = v ?? fallback;
  if (!Number.isFinite(n) || n < min || n > max) invalid('组图数值超出范围，请检查画面位置、尺寸与角度。');
  return n;
}
function image(v) {
  const file = text(v, 300).replaceAll('\\', '/');
  if (file && (!/^(?:images\/)?[^/:]+[.](?:jpe?g|png|webp|gif|bmp|avif|svg)$/i.test(file) || file.includes('?'))) {
    invalid('请从当前型号的本地图片库选择素材。');
  }
  return file;
}
function list(value, max, label) {
  if (!Array.isArray(value) || value.length > max) invalid(label + '最多支持 ' + max + ' 项。');
  return value;
}
function cropMargins(crop) {
  const m = {};
  for (const key of ['left','top','right','bottom']) m[key] = number(crop[key],0,0,99);
  if (m.left + m.right >= 100 || m.top + m.bottom >= 100) invalid('局部取景应保留一部分原图，请减少裁去的比例。');
  return m;
}
function normalizeCard(c, detail, kit) {
  if (detail && c?.type === 'section') {
    if (!Number.isSafeInteger(c.index) || c.index < 0) invalid('引用的产品模块无效。');
    return {type:'section', index:c.index, sectionId:text(c.sectionId,160), sectionType:text(c.sectionType,50)};
  }
  if (!['raw','grid','free','poster'].includes(c?.type)) invalid('请选择整张成图、分格拼图、自由同框或模板画面。');
  const poster = c.type === 'poster';
  const layout = c.kitLayout;
  if (layout !== undefined && (!kit || !['grid','free'].includes(c.type) ||
      !['scene','focus','white'].includes(layout))) invalid('请为多产品搭配选择有效的套装版式。');
  const white = layout === 'white';
  if (white && (c.title || c.subtitle || c.backgroundImage || c.background && !/^#ffffff$/i.test(c.background))) {
    invalid('套装白底图仅展示产品，不能叠加文案或背景。');
  }
  if (poster && (typeof c.scene !== 'string' || !Object.hasOwn(sceneLimit,c.scene))) invalid('请选择套版画面的用途。');
  const tags = poster ? list(c.tags ?? [],4,'每张图的卖点').map(v=>text(v,22)).filter(Boolean) : [];
  if (poster && c.scene === 'white' && (c.backgroundImage || c.title || c.subtitle || tags.length)) invalid('纯白底图仅支持主体图。');
  const background = c.background || '#ffffff';
  if (typeof background !== 'string' || !/^#[\da-f]{6}$/i.test(background)) invalid('请选择有效的背景色。');
  const items = list(c.items, poster ? sceneLimit[c.scene] : {raw:1, grid:4, free:16}[c.type], '每张图的素材').map(item => ({
    image: image(item?.image), x:number(item?.x,50,0,100), y:number(item?.y,50,0,100),
    w:number(item?.w,60,1,100), h:number(item?.h,60,1,100), angle:number(item?.angle,0,-360,360),
    role:text(item?.role,32),
    ...(layout ? {
      quantity:number(item?.quantity,1,1,99),
      kind:['speaker','mic','amp','display','other'].includes(item?.kind) ? item.kind : 'other',
      aspect:number(item?.aspect,1,0.001,1000),
    } : {}),
    ...(!poster && c.type!=='raw' && item?.caption ? {caption:text(item.caption,96)} : {}),
    ...(c.type === 'free' && item?.multiply === true ? {multiply:true} : {}),
    ...(item?.crop && c.type === 'free' ? {crop:cropMargins(item.crop)} : {}),
  }));
  if (layout && items.some(item=>!Number.isInteger(item.quantity))) invalid('套装数量应为 1 至 99 的整数。');
  if (layout) items.forEach((item,i)=>{
    const {photoMode,photoTreatment}=c.items[i];
    if (photoMode!==undefined) {
      if (!['single','group'].includes(photoMode)) invalid('请核对套装原图是单件图还是合照。');
      item.photoMode=photoMode;
    }
    if (photoTreatment!==undefined) {
      if (!['auto','original'].includes(photoTreatment)) invalid('请选择智能处理或保留原图。');
      item.photoTreatment=photoTreatment;
    }
  });
  if (items.some(item=>sceneFilePattern.test(item.image.split('/').at(-1)))) invalid('AI 场景只可用作背景，不能当作产品图。');
  return {type:c.type, title:text(c.title,80), subtitle:text(c.subtitle,180), background,
    ...(layout ? {kitLayout:layout} : {}),
    ...(white ? {scene:'white'} : {}),
    ...(poster ? {scene:c.scene,tags} : {}),
    ...(c.type === 'free' && c.copyTop != null ? {copyTop:number(c.copyTop,5,0,85)} : {}),
    ...(c.type === 'free' && c.copyLeft != null ? {copyLeft:number(c.copyLeft,5.5,0,85)} : {}),
    backgroundImage:image(c.backgroundImage), items};
}

export function normalizeComposition(p) {
  if (p?.version !== 1 || typeof p.enabled !== 'boolean') invalid('请打开主图组合与详情页重新保存当前方案。');
  if (!['speaker','amp','mic','display','kit','series','other'].includes(p.category)) invalid('请选择商品品类。');
  if (p.category!=='series' && p.series!==undefined) invalid('请单独创建同系列方案。');
  if (!['both','main','detail'].includes(p.target)) invalid('请选择主图、详情页或整套导出。');
  const size = number(p.size,800,600,2400);
  if (!Number.isInteger(size)) invalid('主图边长应为整数。');
  const plan = {
    version:1, enabled:p.enabled, category:p.category, target:p.target, size,
    main:list(p.main,20,'轮播主图').map(c=>normalizeCard(c,false,p.category==='kit')),
    detail:list(p.detail,40,'详情内容').map(c=>normalizeCard(c,true,p.category==='kit')),
    specs:normalizeSpecs(p.specs ?? []), includeTable:p.includeTable !== false,
  };
  if (p.category==='series') {
    if (plan.includeTable || (plan.target!=='detail' && !plan.main.length))
      invalid('同系列方案请按选定的型号与原图重新生成，不要另绑参数表。');
    plan.series=normalizeSeries(p.series,image);
    const expected=seriesContent(plan,plan.main.length);
    for (const part of ['main','detail']) {
      const cards=plan[part];
      if (cards.length!==expected[part].length) invalid('请重新生成完整的同系列组图。');
      for (const [i,card] of cards.entries()) {
        const original=expected[part][i];
        const canonical=normalizeCard(original,part==='detail',false);
        if (card.backgroundImage && sceneFilePattern.test(card.backgroundImage.split('/').at(-1)) &&
            card.scene!=='white') canonical.backgroundImage=card.backgroundImage;
        if (!isDeepStrictEqual(canonical,card)) invalid('同系列图片、文案或参数与选定型号不一致，请重新生成。');
        if (original.seriesLayout) card.seriesLayout=original.seriesLayout;
      }
    }
    Object.defineProperty(plan,comparison,{value:expected.comparison});
  }
  return plan;
}

// Refer to the product's actual bound sheet. Do not snapshot a workbook into the plan.
export function readShopTable(spec, skuDir, inputs) {
  const rows = [];
  const append = (group, name, value, unit, condition, model) => {
    const str = v => String(v ?? '').trim();
    if (!str(name) || !str(value)) return;
    rows.push({group:str(group) || '产品规格', name:str(name), value:str(value),
      unit:str(unit), condition:str(condition), model:str(model)});
    if (rows.length > 300) invalid('规格表超过 300 行，请绑定当前型号的单独参数表。');
  };
  for (const section of spec?.sections || []) {
    if (section?.type !== 'spec_sheet') continue;
    if (getSectionTableRef(section)) {
      const ref = resolveSectionTablePath(skuDir,section);
      inputs?.add(ref.fullPath);
      const table = loadTableFile(ref.fullPath,{sheet:ref.sheet});
      const cols = specColumns(table);
      if (cols.error) invalid(cols.error);
      for (const r of table.records) {
        append(cols.group && r[cols.group],r[cols.label],r[cols.value],r['单位'],r['测试条件'] || r['测量条件'],r['设备型号']);
      }
    } else {
      for (const g of section.groups || []) for (const r of g.rows || []) {
        append(g.title, r.label, r.value, r.unit, r.condition, r.model);
      }
    }
  }
  return rows;
}

function originalSection(sections, card) {
  // A saved reference must not silently select a different section after a YAML edit.
  let section = sections[card.index];
  if (card.sectionId && section?.id !== card.sectionId) {
    const matches = sections.filter(sec=>sec?.id===card.sectionId);
    if (matches.length === 1) section = matches[0];
    else invalid('引用的原始模块已改变，请重新选择详情模块。');
  }
  if (!moduleTypes.has(section?.type) || (card.sectionType && card.sectionType!==section.type)) {
    invalid('详情页引用的模块已失效，请重新选择。');
  }
  return section;
}

export function anchorSections(plan, spec) {
  for (const card of plan.detail) {
    if (card.type !== 'section') continue;
    const sec=originalSection(spec.sections,card);
    card.sectionId = typeof sec.id === 'string' ? sec.id : '';
    card.sectionType = sec.type;
    card.index = spec.sections.indexOf(sec);
  }
  return plan;
}

// A comparison without common technical rows takes the place of the
// final spec sheet. Count it once in both planning and QA receipts.
export function compositionCounts(spec) {
  const plan = spec.ecommerce;
  const separateTable = spec.variants && (!plan || spec.sections.at(-1)?.groups?.length);
  const files = new Set();
  const sceneUsage = {main:0,detail:0,white:0};
  for (const group of ['main','detail']) {
    for (const card of plan?.[group] || []) {
      if (card.scene==='white') sceneUsage.white++;
      if (card.backgroundImage && sceneFilePattern.test(card.backgroundImage.split('/').at(-1))) {
        sceneUsage[group]++;
        files.add(card.backgroundImage);
      }
    }
  }
  return {
    mainCount: plan?.main.length || 0,
    detailCount: plan?.target === 'main' ? 0 : spec.sections.length + (separateTable ? 1 : 0),
    ...(spec.variants ? {variantCount:spec.variants.rows.length} : {}),
    ...(plan?.series ? {seriesCount:plan.series.members.length} : {}),
    ...(files.size ? {sceneUsage:{...sceneUsage,backgrounds:files.size}} : {}),
  };
}

export function prepareComposition(spec, skuDir, inputs, stagedImages) {
  if (!spec?.ecommerce?.enabled || spec[prepared]) return spec;
  const p = normalizeComposition(spec.ecommerce);
  const variants = variantsFor(spec.variants, 'ecommerce-detail');
  if (variants && p.category==='series') invalid('同系列已有独立选型对比，不能再绑定同款多规格。');
  if (variants && p.category === 'kit') invalid('同款多规格与多产品套装含义不同，请为单款商品设置规格。');
  const sections = [];
  if (p.target !== 'detail' && !p.main.length) invalid('请至少添加一张轮播主图。');
  if (p.target !== 'main' && !p.detail.length) invalid('请在技术参数上方至少添加一屏详情内容。');
  const build = (card,i,main) => {
    const id = (main ? 'shop-main-' : 'shop-detail-') + String(i+1).padStart(2,'0');
    if (card.type === 'section') return {...originalSection(spec.sections, card), id};
    const label = (main ? '主图' : '详情第')+(i+1)+(main?'':'屏');
    if (!card.items.length || card.items.some(it=>!it.image)) invalid(label+' 尚未选齐素材。');
    if (card.type === 'raw') card.backgroundImage = '';
    for (const file of [card.backgroundImage,...card.items.map(it=>it.image)].filter(Boolean)) {
      // During an MCP dry run only, the selected Excel images are still in memory.
      if (stagedImages?.has(file)) continue;
      const ref = resolveAssetFile(skuDir, file);
      if (!ref.exists || !fs.statSync(ref.fullPath).isFile()) invalid(label+' 缺少产品图 '+file);
      inputs?.add(ref.fullPath);
    }
    return {type:'shop_card', id, card, image:card.backgroundImage || undefined, items:card.items};
  };
  if (p.target !== 'detail') {
    const main = p.main.map((c,i)=>build(c,i,true));
    if (p.target === 'main') sections.push(...main);
  } else p.main = [];
  if (p.target !== 'main') {
    sections.push(...p.detail.map((c,i)=>build(c,i,false)));
    if (p[comparison]) sections.splice(1,0,{id:'series-comparison',type:'shop_card',
      card:{type:'series-comparison',items:[],comparison:p[comparison]},items:[]});
    const groups = getSpecGroups(p, p.includeTable ? readShopTable(spec,skuDir,inputs) : []);
    if (!groups.length && !variants) invalid('请在详情页末尾填写产品技术参数，或绑定一份有效的规格表。');
    sections.push({id:'shop-specs',type:'spec_sheet',eyebrow:'SPECIFICATIONS',title:'产品技术参数',groups});
  } else {
    p.detail=[];
    p.specs=[];
  }
  return {...spec, variants, sections, ecommerce:p, [prepared]:true};
}
