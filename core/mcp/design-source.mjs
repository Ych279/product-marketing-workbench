import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { imageSize } from 'image-size';
import { loadWorkbenchConfig, resolveProductsRoot } from '../config.mjs';
import { assertPersonalPath } from '../desktop-workspace.mjs';
import { revision } from '../studio/review.mjs';
import { productFile, isDemoSkuDir } from '../../workflows/pdp-generator/paths.mjs';
import { getSectionTableRef, resolveSectionTablePath } from '../../workflows/pdp-generator/table-loader.mjs';
import { collectDesignFacts } from '../../workflows/ecommerce-detail/design-facts.mjs';
import { sceneFilePattern } from '../../workflows/ecommerce-detail/scene-plan.mjs';

const MB = 1024 * 1024;
const privateText = /成本|采购|底价|供货价|进价|利润|内部|密钥|密码|报价|客户|联系|电话|地址|保密|https?:|file:|@|[a-z]:[\\\/]|1[3-9]\d{9}|sk-[\w-]{10}|api[ _-]?key|secret|token|password|private|confidential|customer|supplier|cost|price/i;
const excluded = /logo|商标|标识|印章|证件|二维码|合同|营业执照|身份证/i;
const imageExt = /\.(?:jpg|jpeg|png|webp)$/i;
const tableExt = /\.(?:csv|xlsx|xlsm)$/i;
const types = new Set(['hero','highlights','gallery_story','image_table','io_diagram','acoustic_metrics','notes_and_box']);

export function invalid(message,code='DESIGN_INPUT_INVALID') {
  throw Object.assign(new Error(message),{code});
}

export function caption(s) {
  return typeof s==='string' && !privateText.test(s) &&
    !/[\u0000-\u001f<>]|忽略.*指令|系统提示|提示词|ignore.*instructions?|[\\/](?:users|home|tmp|mnt)[\\/]/i.test(s)
    ? s.trim().slice(0,90) : '';
}

export function safeFolder(folder) {
  if (!fs.lstatSync(folder,{throwIfNoEntry:false})?.isDirectory() ||
      path.relative(fs.realpathSync(folder),folder) !== '') invalid('请使用真实存在的本机文件夹，不支持链接。');
}

export function checkDirectory(rootDir,dir) {
  safeFolder(dir);
  assertPersonalPath(rootDir,dir);
  const {config}=loadWorkbenchConfig(rootDir);
  const protectedDirs = ['data','kb','drafts','.git','core','packs','scripts','workflows','node_modules',
    config.paths?.kbDir].filter(Boolean).map(d=>path.resolve(rootDir,d));
  if (path.parse(dir).root===dir || [rootDir,resolveProductsRoot(rootDir)].some(d=>!path.relative(d,dir)) ||
      /(?:^|[\\/])(?:\.git|\.ssh|\.codex|brand-logos|node_modules)(?:[\\/]|$)/i.test(dir) ||
      protectedDirs.some(d=>{const r=path.relative(d,dir);return !r||(!path.isAbsolute(r)&&!r.startsWith('..'+path.sep)&&r!=='..');})) {
    invalid('请选择用户授权的单个产品资料目录，不读取工作空间根目录、知识库、公司标识库或程序目录。');
  }
  if(isDemoSkuDir(rootDir,dir)) invalid('内置示例只读，请选择自有型号。','DEMO_READ_ONLY');
}

// Inspect only direct product assets. Paths used by the compiler never come
// from the model. Keep raw bytes out of tokens, text responses and backups.
function list(dir,sub,ext) {
  const folder=path.join(dir,sub);
  if(!fs.existsSync(folder)) return [];
  safeFolder(folder);
  return fs.readdirSync(folder,{withFileTypes:true}).filter(e=>e.isFile() && ext.test(e.name) && !sceneFilePattern.test(e.name) &&
    !/^[.~]|[:?\\]|[\u0000-\u001f]/.test(e.name) && caption(e.name) && !excluded.test(e.name))
    .map(e=>sub ? sub+'/'+e.name : e.name)
    .sort((a,b)=>a.localeCompare(b,'zh-CN',{numeric:true}));
}

export function productTables(dir) {
  return [...list(dir,'',tableExt), ...list(dir,'tables',tableExt)];
}

export function productImages(dir) {
  return [...list(dir,'images',imageExt),...list(dir,'',imageExt)];
}

export function fileBytes(dir,file,max) {
  const name=productFile(dir,file);
  const s=fs.lstatSync(name);
  if(!s.isFile()||s.nlink!==1||s.size>max||path.relative(fs.realpathSync(name),name))
    invalid('产品文件过大或包含链接，请检查素材和表格。');
  return fs.readFileSync(name);
}

export function photoInfo(bytes) {
  let size;
  try { size=imageSize(bytes); } catch {}
  if(!size?.width||!size.height||size.width*size.height>40_000_000||!['png','jpg','webp'].includes(size.type))
    invalid('素材需为可读的 JPG、PNG 或 WebP 图片，且不超过 4000 万像素。');
  return {width:size.width,height:size.height,ext:size.type};
}

export function assetBytes(source,asset) {
  const bytes=asset.bytes || fileBytes(source.dir,asset.file,16*MB);
  if(revision(bytes)!==asset.digest) invalid('素材已变化，请重新读取。','DESIGN_STALE');
  return bytes;
}

export function scanSource(rootDir,dir,args,{boundOnly=false}={}) {
  checkDirectory(rootDir,dir);
  const specFile=productFile(dir,'spec.yaml');
  const existing=fs.existsSync(specFile);
  const specBytes=existing ? fileBytes(dir,'spec.yaml',2*MB) : null;
  let spec={meta:{},sections:[]};
  if(existing){
    try { spec=yaml.load(specBytes.toString('utf8')); }
    catch { invalid('产品配置无法读取，请先检查 spec.yaml。'); }
    if(!Array.isArray(spec?.sections)|| (spec.ecommerce!==undefined && spec.ecommerce?.version!==1))
      invalid('产品模块或已有电商方案的版本不兼容，请先在工作台检查资料。');
  }
  const series=spec.ecommerce?.category==='series';
  if (series && boundOnly) invalid('系列为多款对比页，单款上架请分别选择对应的原始产品档案。','SERIES_SINGLE_REQUIRED');
  if (series && [args.model,args.category,args.table,args.sheet].some(v=>v!==undefined)) {
    invalid('这是已保存的系列对比页。请用各款原始产品资料单独设计或重新选款。','SERIES_SINGLE_REQUIRED');
  }
  const tables=series ? [] : productTables(dir);
  const bound=series ? [] : spec.sections.filter(s=>s?.type==='spec_sheet' && getSectionTableRef(s));
  if (bound.length>8) invalid('同时绑定的规格表过多，请按产品拆分。');
  for(const s of bound){
    const ref=path.relative(dir,resolveSectionTablePath(dir,s).fullPath).replaceAll('\\','/');
    if(!tables.includes(ref)) invalid('请检查当前型号绑定的规格表，不能读取隐藏文件、敏感文件或链接。');
  }
  // A listing may only use the saved product. A stray workbook in the same
  // directory is not an instruction to import a separate SKU.
  const table=boundOnly ? undefined : args.table ?? (!bound.length && tables.length===1 ? tables[0] : undefined);
  if (table!==undefined && !tables.includes(table)) invalid('请从当前产品的 tables 列表选择表格。');
  if (args.sheet && !table) invalid('请明确选择 Excel 文件和工作表。');
  const inputs=new Set(bound.map(s=>resolveSectionTablePath(dir,s).fullPath));
  if(table) inputs.add(productFile(dir,table));
  const hashes=[];
  let total=0;
  for(const file of inputs) {
    const bytes=fileBytes(dir,path.relative(dir,file),32*MB);
    hashes.push([path.relative(dir,file),revision(bytes)]);
    total+=bytes.length;
    if(total>96*MB) invalid('规格表总大小超过上限，请只保留本款资料。');
  }
  // A saved series permits re-export or a background-only edit. Never flatten
  // the specifications of different alternatives into a single product.
  const result=series ? {category:'series',model:spec.meta?.model,facts:[],issues:[]} :
    collectDesignFacts({skuDir:dir,spec,model:args.model,category:args.category,table,sheet:args.sheet,inputs});
  const issues=[...result.issues];
  if(!table&&!bound.length&&tables.length>1) issues.push('目录有多张表，请指定 table 后重新读取，尚未自动选表。');
  const assets=[];
  const gallery=list(dir,'images',imageExt);
  const imageNames=new Set(gallery.map(s=>path.basename(s).toLowerCase()));
  const files=[...gallery,...list(dir,'',imageExt).filter(n=>!imageNames.has(n.toLowerCase()))];
  if(files.length>80) invalid('图片超过 80 张，请只选择本款素材。');
  function add(bytes,file,label){
    if((total+=bytes.length)>256*MB||assets.length>=80) invalid('请精简当前型号素材，最多 80 张、合计 256 MB。');
    const digest=revision(bytes);
    const {width,height,ext}=photoInfo(bytes);
    if(!file && assets.some(a=>a.digest===digest)) return;
    const id='I'+(assets.length+1);
    const ref=file||'images/excel-'+digest.slice(0,24)+'.'+ext;
    assets.push({id,file:ref,name:label||path.basename(file),width,height,digest,...(!file&&{bytes})});
  }
  if(!result.needsModel) for(const file of files) add(fileBytes(dir,file,16*MB),file);
  for(const img of result.images||[]) add(img.bytes,null,'表格第 '+img.row+' 行产品图');
  const sections=[];
  spec.sections.forEach((sec,index)=>{
    if(!types.has(sec?.type))return;
    const id='S'+(sections.length+1);
    sections.push({id,index,sectionId:typeof sec.id==='string'?sec.id:'',sectionType:sec.type,title:caption(sec.title)});
  });
  const model=caption(result.model);
  const category=result.category;
  const title=caption(spec.meta?.title)||caption(result.title)||model;
  const source={dir,existing,spec,specFile,revision:existing?revision(specBytes):null,
    assets,facts:result.facts,model,category,title,sections,issues,tables,table,
    needsModel:result.needsModel===true,models:(result.models||[]).map(caption).filter(Boolean)};
  source.digest=revision(JSON.stringify([dir,source.revision,hashes,assets.map(a=>[a.file,a.digest]),
    model,category,source.facts,source.needsModel,tables,issues]));
  return source;
}

export function describeSource(source) {
  const {existing,category,model,title,facts,issues,needsModel,models,tables,table}=source;
  return {existing,category,model,title,facts,issues,needsModel,models,tables,table,
    hasPlan:!!source.spec.ecommerce,
    assets:source.assets.map(({id,name,width,height})=>({id,name,width,height})),
    sections:source.sections.map(({id,sectionType,title})=>({id,type:sectionType,title}))};
}

export async function viewAssets(source,ids) {
  if(!Array.isArray(ids)||!ids.length||ids.length>6||new Set(ids).size!==ids.length)
    invalid('每次选择 1 到 6 张不同的产品素材。');
  const {createCanvas,loadImage}=await import('@napi-rs/canvas');
  const images=[];
  for(const id of ids) {
    const asset=source.assets.find(a=>a.id===id);
    if(!asset) invalid('素材编号不属于本次读取。');
    const bitmap=await loadImage(assetBytes(source,asset));
    const factor=Math.min(1,384/Math.max(bitmap.width,bitmap.height));
    const canvas=createCanvas(Math.max(1,Math.round(bitmap.width*factor)),Math.max(1,Math.round(bitmap.height*factor)));
    const g=canvas.getContext('2d');
    g.fillStyle='#fff';
    g.fillRect(0,0,canvas.width,canvas.height);
    g.drawImage(bitmap,0,0,canvas.width,canvas.height);
    images.push({type:'image',mimeType:'image/jpeg',data:canvas.toBuffer('image/jpeg',82).toString('base64')});
  }
  return images;
}
