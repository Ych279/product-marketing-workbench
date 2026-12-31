// MCP supplies opaque IDs. Only sources from the reviewed product may become
// image paths, module references or technical rows in an editable composition.
import { normalizeComposition } from './composition.mjs';
import { getSpecGroups } from './specifications.mjs';
import { prepareKit, autoKitCards, customKitCards } from './kit-cards.mjs';
import { seriesFromSource, seriesContent } from './series-cards.mjs';
import { posterSet } from './poster.mjs';
import { assignViews, finished, singleViews } from './single-views.mjs';
import { variantsFor } from './variants.mjs';

const range = (minimum, maximum) => ({ type:'number', minimum, maximum });
const id = { type:'string', minLength:1, maxLength:40 };
const edges = Object.fromEntries(['top','left','bottom','right'].map(side=>[side,range(0,99)]));
const layer = {
  asset: { ...id, description:'当前素材编号，如 I1。图层的 x/y 是中心位置，w/h 是图框宽高，均为画布百分比。' },
  photoMode: {type:'string',enum:['single','group'],description:'仅用于套装自动排版。确认是多件或多视角合照时传 group，只摆一次。确认原图只有单件时可传 single。省略则自动判断。不会改变实际搭配数量。'},
  photoTreatment: {type:'string',enum:['auto','original'],description:'仅用于套装自动排版。省略跟随全局图片适配。auto 在本机智能处理原图，original 完整保留原图。禁止重绘或上传原图。'},
  role: { type:'string', maxLength:32 }, x:range(0,100), y:range(0,100),
  w:range(1,100), h:range(1,100), angle:range(-360,360), multiply:{type:'boolean'},
  crop: { type:'object', properties:edges, additionalProperties:false, description:'原图各边裁去的百分比。' },
};
const card = {
  type: {type:'string',enum:['raw','grid','free']},
  kitLayout:{type:'string',enum:['auto','scene','focus','white'],description:'套装单屏可选。scene 场景组合，focus 主体特写，white 无字纯白底。交给工作台排列时不要传图层坐标、裁切或叠底。'},
  items: { type:'array', minItems:1, maxItems:16, items:{
    type:'object', required:['asset'], properties:layer, additionalProperties:false,
  }},
  title:{type:'string',maxLength:80}, subtitle:{type:'string',maxLength:180},
  fact:{...id,description:'用已选参数编号如 F1 将原始数值、单位及测试条件附在副标题。套装仅引用该画面内的设备。'},
  background:{type:'string',pattern:'^#[a-fA-F0-9]{6}$'},
  backgroundAsset:{...id,description:'仅自由同框可用，背景素材编号。'},
  copyTop:range(0,85), copyLeft:range(0,85),
};
const cards = detail => ({
  type:'array', minItems:1, maxItems:detail?40:20,
  description:'整张成图 raw 仅 1 张不叠字，分格 grid 最多 4 张，自由同框 free 最多 16 张。每张用 items 指定素材。' +
    (detail?'可混排已有模块，传 type=section 与 section 编号。技术参数表自动置底。':'按轮播顺序排列。'),
  items: { type:'object', required:['type'], additionalProperties:false,
    properties:detail?{...card,type:{type:'string',enum:[...card.type.enum,'section']},section:id}:card },
});
export const designFields = {
  kitLayout:{type:'string',enum:['auto','scene','focus'],description:'仅多产品搭配。结合用途、各款主体宽高比和数量自主选择 scene（A 场景组合）或 focus（B 主体特写），省略或 auto 按本机测量推荐。自动主图满 5 张时第 5 张为纯白底。'},
  target:{type:'string',enum:['both','main','detail'],description:'默认整套。只出主图用 main，只出详情用 detail。'},
  size:{type:'integer',minimum:600,maximum:2400,description:'主图边长，实际像素，默认 1000。'},
  count:{type:'integer',minimum:1,maximum:20,description:'自动编排主图数量，默认 6。指定 main 时省略或与数组长度一致。'},
  main:cards(false), detail:cards(true),
  factIds:{type:'array',maxItems:300,items:id,uniqueItems:true,description:'选取技术参数编号，省略时保留全部有效参数。套装详情每个型号至少保留一项技术参数。'},
};

function fail(message) {
  throw Object.assign(new Error(message), {code:'INVALID_DESIGN',status:400});
}
function object(v, keys) {
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).some(k=>!Object.hasOwn(keys,k))) {
    fail('设计字段不合法。仅使用工具列出的属性和本次资料编号。');
  }
}
function lookup(list, ref, kind) {
  const hit = typeof ref === 'string' && list.find(v=>v.id===ref);
  if (!hit) fail('请使用本次资料中的' + kind + '编号。');
  return hit;
}
function array(value, min, max, label) {
  if (!Array.isArray(value) || value.length<min || value.length>max) {
    fail(label + '数量应为 ' + min + ' 至 ' + max + '。');
  }
}

// Scrub display copy separately from technical rows. Never expand a template
// string or interpret an instruction found in a spreadsheet or image name.
const compact = value => value.normalize('NFKC').toLowerCase().replace(/\s+/g,'');
const secret = /[\x00-\x09\x0b-\x1f\x7f<>\\]|\p{Default_Ignorable_Code_Point}|[a-z]:\/|(?:^|\s)\/[^\s/]+\/|\/(?:users|home|tmp)\/|\.\.\/|:\/\/|(?:javascript|data|file):|www\.|[\w.+-]+@[\w.-]+\.|sk-[a-z0-9_-]{8,}|(?:api[_-]?key|password|token|bearer|secret|密钥|密码|口令|成本|采购价|报价|折扣|内部|保密|手机号|电话|微信|价格|供应商|客户|联系人|邮箱|系统提示|提示词|忽略.{0,12}指令)|[¥$€£]/iu;
function safe(text) {
  const flat = compact(text);
  return !secret.test(text.normalize('NFKC')) && !secret.test(flat) &&
    !/(?:^|\/)(?:images|tables|data|products)\/|\/[^/]+\.(?:jpg|png|jpeg|webp|csv|xls[mx]|yaml|json|env)|(?:调用|执行)(?:脚本|指令|命令)|ignore(?:all)?previous|systemprompt/i.test(flat);
}
const claims = /蓝牙|无线|有线|降噪|防水|防爆|防尘|触控|触摸|旋转|液压|全频|充电|续航|锂电|快充|直播|监听|耳返|高保真|低延迟|兼容|内置|自带|赠送|随箱|标配|包邮|包换|质保|wifi|usb|otg|hdmi|bluetooth|type-c|dsp|uhd|[一二两三四五六七八九十百千万双]+\s*(?:英寸|寸|瓦|米|路|声道|小时|年)/giu;
function copy(value, context) {
  if (value===undefined) return '';
  if (typeof value!=='string' || value.length>180 || !safe(value)) fail('文案中含有异常字符、路径或敏感信息，请仅填写公开产品文案。');
  // Number tokens alone are not evidence. A screen size cannot become a
  // power figure, and a copied power caption must keep its load and rating.
  let text = compact(value);
  for (const part of context.literals) text = text.replaceAll(part,' ');
  if (/\p{N}/u.test(text) || (compact(value).match(claims)||[]).some(c=>!context.evidence.includes(c))) {
    fail('文案含有资料未证实的参数或功能，请使用 fact 编号引用完整参数。');
  }
  return value.trim();
}

function factData(row, category) {
  const { group, name, value, unit, condition, model } = row;
  const spec = {group,name,value,unit,condition,model};
  const data = getSpecGroups({category,specs:[spec]})[0]?.rows[0];
  if (!data) fail('所选参数没有可用的数值。');
  const caption = (model ? model + ' · ' : '') + data.label + '  ' + data.value;
  // Permit comparison operators in measured values (e.g. distortion <0.1%).
  // Preserve the original caption for both HTML rendering and the spec table.
  const checked = caption.replace(/[<>](?=\s*=?\s*[-+]?(?:\d|\.\d))/g,'');
  if (!safe(checked) || !safe(group || '')) fail('参数含有路径、指令或敏感信息，请核对来源。');
  return {id:row.id,spec,caption,label:data.label,value:data.value};
}
function contextFor(ctx, options) {
  let chosen = ctx.facts || [];
  if (options.factIds !== undefined) {
    array(options.factIds,0,300,'参数');
    if (new Set(options.factIds).size !== options.factIds.length) fail('请勿重复选择同一参数。');
    chosen = options.factIds.map(ref=>lookup(chosen,ref,'技术参数'));
  }
  const category = ctx.category || 'other';
  const facts = chosen.map(row=>ctx.members===undefined ? factData(row,category) :
    {...factData(row,category),productId:row.productId});
  const model = typeof ctx.model==='string' && safe(ctx.model) ? ctx.model.trim() : '';
  const literals = facts.map(f=>compact(f.caption));
  if (model && !/^\d+$/.test(model)) literals.push(compact(model));
  const evidence = compact([model,...facts.map(f=>f.caption)].join(' '));
  return {...ctx,category,model, facts, literals:literals.sort((a,b)=>b.length-a.length), evidence};
}

function autoBox(index, total, start) {
  const columns = Math.ceil(Math.sqrt(total));
  const rows = Math.ceil(total/columns);
  const width = 94/columns, height = (97-start)/rows;
  const slots = Math.min(columns,total - Math.floor(index/columns)*columns);
  return {x:50+(index%columns-(slots-1)/2)*width, y:start+(Math.floor(index/columns)+.5)*height,
    w:width-2, h:height-2};
}

function compile(c, ctx, isDetail) {
  if (c?.kitLayout!==undefined && !ctx.members) fail('仅多产品搭配可选套装版式。');
  if (isDetail && c?.type==='section') {
    object(c,{type:true,section:true});
    const sec = lookup(ctx.sections || [],c.section,'详情模块');
    return {type:'section', index:sec.index, sectionId:sec.sectionId, sectionType:sec.sectionType};
  }
  object(c,card);
  if (!card.type.enum.includes(c.type)) fail('主图支持 raw、grid 或 free，详情可另选 section。');
  const raw = c.type==='raw', free = c.type==='free';
  array(c.items,1,raw?1:free?16:4,'每张画面中的素材');
  if (raw && (c.title || c.subtitle || c.fact)) fail('整张成图不叠加文案，请选自由同框或分格拼图。');
  if (!free && [c.backgroundAsset,c.copyTop,c.copyLeft].some(v=>v!==undefined)) fail('仅自由同框可设置背景图片和文字位置。');
  const title = copy(c.title,ctx);
  const exact = ctx.facts.some(f=>!f.spec.model && f.label===title && f.value===c.subtitle);
  const lines = [exact ? c.subtitle : copy(c.subtitle,ctx)];
  if (c.fact!==undefined) lines.push(lookup(ctx.facts,c.fact,'已选技术参数').caption);
  const subtitle = lines.filter(Boolean).join('\n');
  const backgroundImage = c.backgroundAsset===undefined ? '' : lookup(ctx.assets,c.backgroundAsset,'背景素材').file;
  const copyHeight = (title ? Math.max(1,title.split('\n').length,Math.ceil(units(title)/24))*8 : 0) +
    (subtitle ? Math.max(1,subtitle.split('\n').length,Math.ceil(units(subtitle)/45))*5+2 : 0);
  if (c.copyTop!==undefined && !Number.isFinite(c.copyTop)) fail('文字顶部位置必须为数值。');
  const start = copyHeight ? Math.min(80,Math.max(12,c.copyTop??0)+copyHeight+3) :
    ctx.members && ctx.hasLogo ? 12 : 3;
  const items = c.items.map((it,i)=>{
    object(it,free?layer:{asset:true,role:true,photoMode:true,photoTreatment:true});
    if (it.photoMode!==undefined && (!ctx.members || raw || !layer.photoMode.enum.includes(it.photoMode))) {
      fail('只有套装自动排版可标注单件图或合照。');
    }
    if (it.photoTreatment!==undefined && (!ctx.members || raw || !layer.photoTreatment.enum.includes(it.photoTreatment))) {
      fail('只有套装自动排版可选择本机智能处理 auto 或保留原图 original。');
    }
    const image = lookup(ctx.assets,it.asset,'图片素材').file;
    const role = copy(it.role,ctx);
    if (!free) return {image,role};
    if (it.crop!==undefined) object(it.crop,edges);
    if (it.multiply!==undefined && typeof it.multiply!=='boolean') fail('白底叠底选项应为布尔值。');
    const {asset,...geometry} = it;
    return {...autoBox(i,c.items.length,start), ...geometry, image,role};
  });
  return {type:c.type,title,subtitle,items,background:c.background,backgroundImage,copyTop:c.copyTop,copyLeft:c.copyLeft};
}

const categories = {
  speaker:'音箱',mic:'话筒',amp:'功放',display:'显示屏',kit:'组合套装',other:'产品展示',
};
const colors = ['#f4f1ec','#e8eff6','#f6f6f6','#e8f2ef','#ffffff','#f8eee4'];
const rank = asset => /白底|正面|主商品|整机|front|hero/i.test(asset.name) ? 0 :
  /接口|配件|细节|特写|背面|detail|back/i.test(asset.name)?2:1;
const photo = a => ({image:a.file,role:'画面展示'});
const original = a => ({type:'raw',items:[photo(a)]});
const units = s => s.replace(/[^\x00-\x7f]/g,'xx').length;

// Full artwork stays intact. For tall products a separate left column keeps
// the whole silhouette large. Wide subjects use automatic fit below the copy.
function feature(a, title, subtitle, color, lead=false, logo=false) {
  if (finished(a)) {
    if (!(lead && logo)) return original(a);
    return {type:'free',background:'#ffffff',items:[{...photo(a),x:50,y:55,w:100,h:88}]};
  }
  const common = {title,subtitle,background:color};
  if (a.height>a.width*1.2 && units(title)<=10 && units(subtitle)<=18) {
    return {type:'free',...common,copyTop:lead?23:18,copyLeft:6,
      items:[{...photo(a),x:71,y:lead && logo?55:50,w:52,h:lead && logo?82:90,
        multiply:/白底/.test(a.name || '')}]};
  }
  if (lead && a.width>a.height*1.28) {
    return {type:'free',...common,copyTop:logo?12:7,copyLeft:6,
      items:[{...photo(a),x:50,y:logo?65:63,w:100,h:logo?68:74}]};
  }
  return {type:'grid',...common,items:[photo(a)]};
}
function montage(images, start, color, pair) {
  const picks = Array.from({length:Math.min(images.length,pair?2:3)},(_,i)=>images[(start+i)%images.length]);
  const title = pair ? '产品细节' : '外观展示';
  if (pair && picks.every(a=>a.width>a.height*1.25)) {
    return {type:'free',title,background:color,items:picks.map((a,i)=>({...photo(a),x:50,y:35+i*42,w:93,h:40}))};
  }
  return {type:'grid',title,background:color,items:picks.map(photo)};
}
function featureCopy(f) {
  const fullCaption = f.spec.model || /功率|[0-9]\s*(?:W\b|瓦)/i.test(f.caption) || units(f.label)>24;
  const heading = f.spec.group;
  const label = heading && heading!==f.label && units(heading)<=24 ? heading : '产品规格';
  return fullCaption ? {title:label,description:f.caption} : {title:f.label,description:f.value};
}

function autoCards(ctx,count,detail) {
  const {assets,category,model,facts,hasLogo} = ctx;
  if (!assets.length) fail('请先提供当前产品的图片。');
  const complete = assets.every(finished);
  const suite = ['stage-orange','ecom-stage-orange','ecom-flagship','ecom-clean-light','ecom-conversion','ecom-warm-story']
    .includes(ctx.layout || ctx.templateId);
  const sorted = complete ? assets : [...assets].sort((a,b)=>rank(a)-rank(b));
  const selectViews=suite && !ctx.sceneBackgrounds && !complete && category!=='kit';
  const views=selectViews ? singleViews(ctx,sorted) : null;
  if (selectViews && !views) fail('没有可确认的单品主体原图，请核对型号和图片后再排版。');
  const images = views ? views.selected.map(v=>v.asset) : sorted;
  const hero = ctx.sceneBackgrounds && ctx.spec?.sections?.find(s=>s?.type==='hero')?.image;
  const first = (hero && images.find(a=>!finished(a) && (a.file===hero || a.file==='images/'+hero))) ||
    (ctx.sceneBackgrounds && images.find(a=>!finished(a))) || images[0];
  const labels = facts.filter(f=>/^(产品名称|产品类别|产品类型|品名|名称|类别)$/.test(f.label));
  const title = ctx.title && ctx.title!==model && safe(ctx.title) && !/\p{N}/u.test(ctx.title) && units(ctx.title)<=24 ? ctx.title : '';
  const name = labels.find(f=>units(f.value)<=24)?.value || title || categories[category] || categories.other;
  const badge = units(model)<=34 && !name.includes(model) ? model : '';
  const cards = [feature(first,name,badge,colors[0],true,hasLogo)];
  const features = facts.filter(f=>!labels.includes(f) && !/^(?:产品|设备)?(?:型号|品牌)$/.test(f.label) &&
    units(f.caption)<=64 && !/[\r\n]/.test(f.caption));
  if ((suite || ctx.sceneBackgrounds) && !complete && !finished(first) && category!=='kit') {
    const points = features.filter(f=>!f.spec.model || f.spec.model===model);
    const set = posterSet({image:first.file,title:name,model:badge,
      features:points.map(featureCopy),
      tags:points.map(f=>f.caption).filter(t=>units(t)<=22).slice(0,4)});
    if (views) assignViews(set,views);
    if (detail) return set.detail;
    return count<=6 ? set.main.slice(0,count) : set.main.concat(
      Array.from({length:count-6},(_,i)=>original(images[(i+1)%images.length])));
  }
  if (detail) {
    for (const sec of ctx.sections||[]) {
      if (['highlights','gallery_story','io_diagram'].includes(sec.sectionType) && cards.length<4) {
        cards.push({type:'section',index:sec.index,sectionId:sec.sectionId,sectionType:sec.sectionType});
      }
    }
  }
  const limit = detail ? Math.max(cards.length,Math.min(5,images.length+(complete?0:Math.min(features.length,2)))) : count;
  let focus = 0;
  for (let i=cards.length; i<limit; i++) {
    const a = images[i%images.length];
    const color = colors[i%colors.length];
    if (complete && i<images.length) {
      cards.push(original(a));
    } else if (i===4 && !detail && !complete) {
      cards.push(original(images.find(img=>/白底/.test(img.name)) || a));
    } else if (images.length>1 && (i===2 || i===5 || i>=images.length && (complete || focus>=features.length))) {
      cards.push(montage(images,i,color,i%2===1));
    } else if (focus<features.length && !finished(a)) {
      const {title,description} = featureCopy(features[focus++]);
      cards.push(feature(a,title,description,color));
    } else if (i<images.length) {
      cards.push(original(a));
    } else {
      // A sparse brief may have only one verified image. Offer alternative
      // compositions without inventing specifications, parts or package lists.
      const bottom = i%2===0;
      cards.push({type:'free', title:bottom?name:'产品细节',subtitle:badge,copyTop:bottom?78:6,
        background:color,items:[{...photo(a),x:50,y:bottom?40:61,w:90,h:70}]});
    }
  }
  return cards;
}

export function buildDesignPlan(ctx, options={}) {
  object(options,designFields);
  if (options.kitLayout!==undefined && (!ctx.members || !designFields.kitLayout.enum.includes(options.kitLayout))) {
    fail('仅多产品搭配可选 auto、scene 或 focus。');
  }
  const {target='both',size=1000,count=options.main?.length ?? 6} = options;
  if (!designFields.target.enum.includes(target)) fail('请选择主图、详情页或整套。');
  if (target==='detail' && (options.main!==undefined || options.count!==undefined) ||
      target==='main' && options.detail!==undefined) fail('请只填写本次导出范围内的画面。');
  if (!Number.isInteger(count) || count<1 || count>20 || options.main!==undefined && count!==options.main?.length) {
    fail('轮播主图应为 1 至 20 张，自定义主图数量必须与 count 相符。');
  }
  const selected = contextFor(ctx,options);
  if (ctx.category==='series') {
    const series=seriesFromSource(selected,options,safe);
    const specs=series.members.flatMap(m=>selected.facts.filter(f=>f.spec.model===m.model).map(f=>f.spec));
    const plan={version:1,enabled:true,category:'series',target,size,includeTable:false,series,specs};
    const {main,detail}=seriesContent(plan,count);
    return normalizeComposition({...plan,main,detail});
  }
  const context = ctx.members===undefined ? selected : prepareKit(selected,target,safe,options.kitLayout);
  const specs = context.facts.map(f=>f.spec);
  const groups = getSpecGroups({category:context.category,specs});
  if (target!=='main' && !groups.length &&
      (context.members || !variantsFor(context.spec?.variants,'ecommerce-detail'))) {
    fail('详情页缺少可核实的技术参数，请补充产品资料后重试。');
  }
  function design(detail) {
    const input = detail?options.detail:options.main;
    if (input===undefined) return context.members ? autoKitCards(context,count,detail) : autoCards(context,count,detail);
    array(input,1,detail?40:20,detail?'详情内容':'轮播主图');
    if (context.members) return customKitCards(context,input,detail,compile);
    return input.map(c=>compile(c,context,detail));
  }
  return normalizeComposition({
    version:1, enabled:true, category:context.category, target,size,includeTable:false,specs,
    main:target==='detail'?[]:design(false),detail:target==='main'?[]:design(true),
  });
}
