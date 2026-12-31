// Local multi-product preview and save. The browser selects registered SKUs,
// never file paths or user-supplied pairs of images and specifications.
import fs from 'node:fs';
import path from 'node:path';
import { resolveProductsRoot, requireOutputRoot } from '../config.mjs';
import { loadWorkflowTemplate } from '../registry.mjs';
import { normalizeEcommerceBrief } from '../ecommerce-brief.mjs';
import { revision } from './review.mjs';
import { scanKitCatalog } from '../mcp/kit-catalog.mjs';
import { combineKit } from '../mcp/kit.mjs';
import { combineSeries } from '../mcp/series.mjs';
import { viewAssets } from '../mcp/design-source.mjs';
import { checkDesign, destination, proposedSpec, saveDesign } from '../mcp/design-save.mjs';
import { buildDesignPlan } from '../../workflows/ecommerce-detail/design-cards.mjs';
import { kitCover } from '../../workflows/ecommerce-detail/kit-cards.mjs';
import { kitPhotoInfo } from '../../workflows/ecommerce-detail/kit-photo.mjs';

function bad(message, status=400) {
  throw Object.assign(new Error(message),{status});
}
function exact(value,allowed) {
  if (!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).some(k=>!allowed.includes(k))) {
    bad('请重新选择商品类型及型号。');
  }
}

function registered(rootDir,members,series) {
  if (!Array.isArray(members) || members.length<2 || members.length>8) bad('请选择 2–8 个不同的单品档案。');
  const root=resolveProductsRoot(rootDir);
  const folders=new Set(fs.readdirSync(root,{withFileTypes:true}).filter(d=>d.isDirectory()).map(d=>d.name));
  const selected=new Set();
  return members.map(item=>{
    exact(item,series?['sku']:['sku','quantity']);
    const {sku,quantity}=item;
    if (!folders.has(sku) || selected.has(sku) || sku==='studio-demo' ||
        !fs.lstatSync(path.join(root,sku,'spec.yaml'),{throwIfNoEntry:false})?.isFile()) {
      bad('请使用已建档且不重复的单品，演示资料与外部路径不能加入。');
    }
    if (!series && (!Number.isInteger(quantity) || quantity<1 || quantity>99)) bad('每款搭配数量须为 1–99 的整数。');
    selected.add(sku);
    return {dir:path.join(root,sku)};
  });
}

export async function makeProductGroup(rootDir,body) {
  exact(body,['mode','members','seriesName','target','count','template','outRoot','review']);
  const {mode,members,seriesName,target,count,template,outRoot,review}=body;
  const series=mode==='series';
  if ((!series && (mode!=='kit' || seriesName!==undefined)) ||
      !['both','main','detail'].includes(target) || typeof template!=='string' ||
      (target==='detail' ? count!==undefined : !Number.isInteger(count) || count<1 || count>20) ||
      (outRoot!==undefined && typeof outRoot!=='string')) bad('请核对电商模板、出图范围及主图数量。');
  const output=requireOutputRoot({rootDir,outRootOverride:outRoot});
  const style=loadWorkflowTemplate(rootDir,'ecommerce-detail',template);
  if (series && style.layout.startsWith('kit-')) bad('请为同系列产品选择单品与同系列模板。');
  const sources=registered(rootDir,members,series);
  const catalog=scanKitCatalog(rootDir,sources);
  const picks=members.map(({quantity},i)=>{
    const product=catalog.products.find(p=>p.origin.source===i+1);
    if (!product || ['kit','series'].includes(product.category)) {
      bad(catalog.issues[0] || '请为每个单品填写唯一的真实型号，不能嵌套系列或套装。');
    }
    return {productId:product.id,...(!series && {quantity})};
  });
  const scope=target==='detail'?{target}:{target,count};
  const source=series?combineSeries(catalog,seriesName,picks,sources):
    combineKit(catalog,normalizeEcommerceBrief(scope),picks,sources);
  if (!series) {
    for (const member of source.members) {
      const asset=kitCover(source.assets,member.id);
      const info=await kitPhotoInfo(asset.bytes);
      asset.aspect=info.isolated ? info.aspect : asset.width/asset.height;
    }
  }
  const plan=buildDesignPlan({...source,templateId:style.id,layout:style.layout},scope);
  const product=destination(rootDir,source,{});
  const spec=proposedSpec(source,plan);
  const qa=checkDesign(rootDir,source.dir,spec,new Set(source.assets.map(a=>a.file)));
  const key=revision(JSON.stringify([output,template,product,source.digest,plan]));
  if (review!==undefined) {
    // Detect changed images, selected models, templates or destination and a
    // replay after an earlier save. No async gap between final check and write.
    if (key!==review || (!series && (scanKitCatalog(rootDir,sources).digest!==catalog.digest ||
        requireOutputRoot({rootDir,outRootOverride:outRoot})!==output))) {
      bad('资料、方案或保存位置已变化，请重新核对后创建。',409);
    }
    const saved=saveDesign(rootDir,source,product,spec,{outRoot});
    return {sku:saved.product.sku};
  }
  const products=[];
  for (const member of source.members) {
    const cover=plan.series?.members.find(m=>m.model===member.model)?.image;
    const asset=cover?source.assets.find(a=>a.file===cover):kitCover(source.assets,member.id);
    const [photo]=await viewAssets(source,[asset.id]);
    products.push({model:member.model,title:member.title,quantity:member.quantity,photo:photo.data,
      facts:source.facts.filter(f=>f.productId===member.id)
        .map(f=>[f.name,f.value,f.unit,f.condition].filter(v=>v!==undefined && v!=='').join(' '))});
  }
  return {review:key,sku:product.sku,products,issues:[...catalog.issues,...source.issues,...qa.warnings],
    mainCount:qa.mainCount,detailCount:qa.detailCount};
}
