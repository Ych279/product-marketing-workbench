// A series is a choice of models. Rebuild copy and the comparison from each
// model's checked rows, never from a neighbouring row or another product.
import { safeDesignLabel, safeModel } from './design-facts.mjs';
import { getSpecGroups } from './specifications.mjs';
import { kitCover } from './kit-cards.mjs';

const key = value => value.normalize('NFKC').toLowerCase().replace(/\s+/g,'');
const units = s => s.replace(/[^\x00-\x7f]/g,'xx').length;
const identity = /^(?:(?:设备|产品|商品)?(?:名称|型号|类别|品类|类型|品牌)|品名|sku|model|brand|category|productname)$/i;
function invalid(message) {
  throw Object.assign(new Error(message), {status:400,code:'INVALID_SERIES'});
}

export function seriesFromSource(ctx,options,safe) {
  if (options.kitLayout!==undefined || options.main!==undefined || options.detail!==undefined)
    invalid('同系列按型号自动编排，请省略 main、detail 和 kitLayout。');
  if (!Array.isArray(ctx.members) || ctx.members.length<2 || ctx.members.length>8 ||
      typeof ctx.title!=='string' || !safe(ctx.title)) invalid('请确认系列名称并选择 2 至 8 种型号。');
  const ids=new Map(), members=[];
  let wide=0;
  for (const member of ctx.members) {
    const {id,model,quantity,category}=member || {};
    if (category==='series' || category==='kit' || category!==ctx.members[0]?.category)
      invalid('请选择同一品类的单品制作系列页。');
    if (!id || ids.has(id) || quantity!==undefined || typeof model!=='string' || !safe(model))
      invalid('同系列请选择不同的型号，不填写搭配数量。');
    ids.set(id,model);
    const cover=kitCover(ctx.assets,id);
    if (!cover) invalid(model+' 缺少对应的产品原图，请补图后重试。');
    if (cover.width>cover.height*1.8) wide++;
    members.push({model,image:cover.file});
  }
  for (const items of [ctx.assets,ctx.facts]) {
    if (items.some(item=>!item.id || !ids.has(item.productId)) || new Set(items.map(item=>item.id)).size!==items.length)
      invalid('请核对同系列原图和技术参数的来源编号。');
  }
  if (ctx.facts.some(f=>ids.get(f.productId)!==f.spec.model)) invalid('系列技术参数与所属型号不一致。');
  return {title:ctx.title.trim(),members,...(wide*2>members.length?{wide:true}:{})};
}

// Check both initial composition and every subsequent export. No local path,
// catalog token, source workbook or model credentials travel with the plan.
export function normalizeSeries(series,image) {
  const {title,members}=series || {};
  if (typeof title!=='string' || !title.trim() || title.length>32 || !safeDesignLabel(title) ||
      !/^[\p{L}\p{N}][\p{L}\p{N} .·_()（）+－-]*$/u.test(title) ||
      /套装|组合套|组合装|系统套件|\b(?:kit|bundle)\b|随箱|赠送|标配|包邮|质保|附送/i.test(title) ||
      !Array.isArray(members) || members.length<2 || members.length>8)
    invalid('请填写 1 至 32 字的系列名称，选择 2 至 8 种可单独选购的型号。');
  const models=new Set(), photos=new Set();
  return {title:title.trim(),...(series.wide===true?{wide:true}:{}),members:members.map(row=>{
    const model=safeModel(row?.model), file=image(row?.image);
    if (!model || model!==row?.model || models.has(key(model)) || row.quantity!==undefined)
      invalid('同系列的型号须明确且不重复，请勿填写数量。');
    const ref=file.replace(/^images\//,'').toLowerCase();
    if (!ref || photos.has(ref)) invalid('请为每个型号提供各自对应的产品原图。');
    models.add(key(model));
    photos.add(ref);
    return {model,image:file};
  })};
}

function technicalRows(series,specs,target) {
  getSpecGroups({category:'series',specs});
  const rows=new Map(series.members.map(m=>[m.model,[]]));
  for (const row of specs) {
    if (!rows.has(row.model)) invalid('同系列每行技术参数须绑定所选的具体型号。');
    const value=getSpecGroups({specs:[row]})[0]?.rows[0]?.value;
    if (!value || identity.test(key(row.name))) continue;
    rows.get(row.model).push({group:row.group,label:row.name,value});
  }
  if (target!=='main') for (const [model,list] of rows) {
    if (!list.length) invalid('请为 '+model+' 至少保留一项已核实的技术参数。');
  }
  return rows;
}

// A label with more than one meaning or test condition for one model is
// omitted from the compact comparison. All full rows remain in the final specs.
function comparison(rows) {
  const fields=new Map();
  for (const [model,list] of rows) {
    for (const {group,label,value} of list) {
      const id=key(label);
      if (!fields.has(id)) fields.set(id,{label,group,values:new Map()});
      const field=fields.get(id);
      if (field.group!==group || field.values.has(model) || units(label)>30 || units(value)>72) field.ambiguous=true;
      field.values.set(model,value);
    }
  }
  const score=field=>field.values.size*2+Number(new Set(field.values.values()).size>1);
  const best=[...fields.values()].filter(f=>!f.ambiguous && f.values.size>=2)
    .sort((a,b)=>score(b)-score(a)).slice(0,3);
  if (!best.length) {
    // When there are no comparable fields, keep each value beside its own name.
    return {columns:['主要参数'],rows:[...rows].map(([model,[f]])=>[model,f.label+'　'+f.value])};
  }
  return {columns:best.map(f=>f.label),rows:[...rows.keys()].map(model=>[model,...best.map(f=>f.values.get(model) || '')])};
}

export function seriesContent({series,specs,target},count) {
  const rows=technicalRows(series,specs,target);
  const {title,members}=series;
  const overview={type:members.length<=4?'grid':'free',seriesLayout:series.wide?'wide':'overview',
    title,subtitle:members.length+' 款型号可选',items:members.map(m=>({image:m.image,caption:m.model}))};
  const profile=i=>{
    const {model,image}=members[i%members.length];
    const facts=rows.get(model).map(f=>f.label+'　'+f.value).filter(s=>units(s)<=58 && !/[\r\n]/.test(s));
    const page=Math.floor(i/members.length);
    const subtitle=facts.length?facts[page%facts.length]:title;
    return {type:'grid',seriesLayout:page%2?'focus':'profile',title:model,subtitle,items:[{image}]};
  };
  const main=[], detail=[];
  if (target!=='detail') {
    let i=0;
    for (let n=0;n<count;n++) {
      if (!n) main.push(overview);
      else if (n===4) main.push({type:'poster',scene:'white',items:[{image:members[0].image}]});
      else main.push(profile(i++));
    }
  }
  if (target!=='main') detail.push(overview,...members.map((m,i)=>profile(i)));
  return {main,detail,comparison:detail.length?comparison(rows):null};
}
