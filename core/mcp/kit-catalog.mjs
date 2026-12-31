import fs from 'node:fs';
import path from 'node:path';
import { modelKey as key } from '../ecommerce-brief.mjs';
import { revision } from '../studio/review.mjs';
import { assetBytes, caption, checkDirectory, fileBytes, invalid, photoInfo, productImages,
  productTables, scanSource } from './design-source.mjs';
import { openMediaWorkbook } from '../../workflows/pdp-generator/sheet-media.mjs';
import { designRecords, readDesignCsv, safeDesignLabel, safeModel, useField } from '../../workflows/ecommerce-detail/design-facts.mjs';

const MB = 1024 * 1024;
const localKey = file=>process.platform==='win32' ? path.resolve(file).toLowerCase() : path.resolve(file);
const publicName = name=>caption(name) && safeDesignLabel(name.replace(/\.(?:csv|xlsx|xlsm|jpe?g|png|webp)$/i,''));
const missing = '没有归属明确的图片。请在产品图列嵌图、填写文件名，或用完整型号命名图片。';

// Only confirm a filename already enumerated inside the selected directory.
// Neither a model nor a spreadsheet cell is ever passed to a file API.
function gallery(dir) {
  const files = productImages(dir).filter(publicName);
  if (files.length>800) invalid('图片目录超过 800 张，请按品类拆分。');
  const names = new Map(), stems = new Map();
  for (const file of files) {
    const base = key(path.basename(file));
    names.set(base,names.has(base)?null:file);
    if (file.startsWith('images/')) names.set(key(file),file);
  }
  for (const file of files) {
    const base = key(path.basename(file));
    if (!names.get(base)) continue;
    const stem = path.parse(base).name;
    if (!stems.has(stem)) stems.set(stem,[]);
    stems.get(stem).push(file);
  }
  return function match(model,refs) {
    const matches = new Map();
    for (const file of stems.get(key(model))||[]) matches.set(file,null);
    for (const ref of refs) {
      const file = names.get(key(ref.replaceAll('\\','/').replace(/^\.\//,'')));
      if (file) matches.set(file,null);
    }
    return matches;
  };
}

function boundImages(spec) {
  const refs = new Set();
  const list = value=>Array.isArray(value)?value:[];
  for (const section of [...spec.sections,...list(spec.ecommerce?.main),...list(spec.ecommerce?.detail)]) {
    const images = [section?.image,section?.backgroundImage,...list(section?.items).map(i=>i?.image)];
    for (const ref of images) if (typeof ref==='string') refs.add(key(ref.replaceAll('\\','/').replace(/^\.?\/?images\//i,'')));
  }
  return refs;
}

// Never expose exception text from the XML/ZIP or filesystem readers to MCP.
function decode(read) {
  try { return read(); }
  catch { invalid('无法读取指定表格，请检查文件大小、内容和可见工作表。','INVALID_DESIGN_SOURCE'); }
}

export function scanKitCatalog(rootDir,sources) {
  if (!Array.isArray(sources) || !sources.length || sources.length>12) invalid('请选择 1 到 12 个产品资料来源。');
  const hashes = [], candidates = new Map(), galleries = new Map(), issues = new Set();
  let sheets = 0, tables = 0, tableBytes = 0, total = 0, facts = 0, assets = 0;
  // A saved SKU and a raw table can point at the same physical image. Reserve
  // files across every source before attaching them to any model.
  const owners = new Map();
  function reserve(dir,model,files) {
    const id = key(model);
    for (const name of files.keys()) {
      const file = localKey(path.join(dir,name));
      if (!owners.has(file)) owners.set(file,id);
      else if (owners.get(file)!==id) owners.set(file,null);
    }
  }
  function addProduct(data,origin,external) {
    const {model,category} = data;
    if (!safeModel(model) || !publicName(model) || data.needsModel) {
      issues.add('已跳过缺少可靠型号或型号不明确的资料。');
      return;
    }
    const id = key(model);
    if (candidates.has(id)) {
      candidates.set(id,null);
      issues.add('同型号存在多条记录，已整组跳过。请限定来源、表格或工作表，或核对原表。');
      return;
    }
    if (candidates.size>=300) invalid('候选型号超过 300 款，请先指定表格、工作表或型号。');
    const ownFacts = data.facts.filter(f=>!f.model || key(f.model)===id);
    const rows = ownFacts.filter(f=>!useField(f.name))
      .map((f,i)=>({...f,id:'F'+(i+1)}));
    if ((facts+=rows.length)>6000) invalid('候选参数过多，请缩小资料范围。');
    const title = publicName(data.title) ? caption(data.title) : model;
    const product = {model,category,title,origin,uses:data.uses||[],facts:rows,assets:[],issues:[...data.issues]};
    if (ownFacts.length!==data.facts.length) product.issues.push('已排除其他设备的参数。');
    const identityFields=data.identityFields || [
      {name:'品牌',value:data.spec?.meta?.brand},{name:'系列',value:data.spec?.meta?.series},
    ].filter(f=>typeof f.value==='string' && safeDesignLabel(f.value));
    candidates.set(id,{product,external,identityFields});
    return product;
  }
  function addPhoto(product,bytes,file,label) {
    if (++assets>800 || product.assets.length>=80 || (total+=bytes.length)>256*MB) {
      invalid('每款最多 80 张图，全部资料最多 800 张图、合计 256 MiB。');
    }
    const digest = revision(bytes);
    if (product.assets.some(a=>a.digest===digest)) return;
    const {width,height,ext} = photoInfo(bytes);
    const asset = {id:'I'+(product.assets.length+1),file:file||'images/excel-'+digest.slice(0,24)+'.'+ext,
      name:label||path.basename(file),width,height,digest};
    Object.defineProperty(asset,'bytes',{value:bytes});
    product.assets.push(asset);
  }

  for (const [i,input] of sources.entries()) {
    const {dir,table,sheet,category,model} = input || {};
    if (typeof dir!=='string' || !path.isAbsolute(dir) || /^[\\/]{2}/.test(dir)) invalid('请选择用户授权的本机绝对目录。');
    checkDirectory(rootDir,dir);
    if (model!==undefined && (typeof model!=='string' || !safeModel(model))) invalid('请填写实际产品型号。');
    if (sheet!==undefined && !table) invalid('请同时指定 Excel 文件和可见工作表。');
    const source = i+1;
    hashes.push([dir,table,sheet,category,model]);
    if (table===undefined && fs.existsSync(path.join(dir,'spec.yaml'))) {
      // A filter is never evidence for an otherwise unidentified product.
      const item = scanSource(rootDir,dir,{...input,model:undefined});
      hashes.push(item.digest);
      if (item.category==='series') {
        issues.add('已跳过同系列对比页。请指定各款原始产品资料，不要把整页作为一个型号。');
        continue;
      }
      if (model && key(item.model)!==key(model)) {
        issues.add('已跳过未标明型号或与筛选型号不符的已建档产品。');
        continue;
      }
      const refs = boundImages(item.spec);
      const files = new Map();
      const product = addProduct(item,{source},{dir,files});
      if (product) for (const asset of item.assets) {
        if (!publicName(asset.name)) continue;
        if (!asset.bytes && !refs.has(key(asset.name)) && key(path.parse(asset.name).name)!==key(item.model)) continue;
        if (asset.bytes) addPhoto(product,assetBytes(item,asset),asset.file,asset.name);
        else files.set(asset.file,asset);
      }
      reserve(dir,item.model,files);
      continue;
    }
    const folder = localKey(dir);
    if (!galleries.has(folder)) galleries.set(folder,gallery(dir));
    const match = galleries.get(folder);
    const available = productTables(dir).filter(publicName);
    if (table!==undefined && !available.includes(table)) invalid('请从资料目录或 tables 子目录中指定可读取的表格。');
    const selected = table ? [table] : available;
    if (!selected.length) issues.add('部分来源没有可读取的表格或已建档型号。');
    let matched = false;
    for (const file of selected) {
      if (++tables>24) invalid('表格超过 24 份，请指定需要的表格。');
      const csv = /\.csv$/i.test(file);
      if (csv && sheet) invalid('CSV 无工作表，请省略 sheet。');
      const bytes = fileBytes(dir,file,(csv?4:32)*MB);
      if ((tableBytes+=bytes.length)>96*MB) invalid('表格合计超过 96 MiB，请缩小资料范围。');
      if ((total+=bytes.length)>256*MB) invalid('全部表格和素材合计不能超过 256 MiB。');
      hashes.push([file,revision(bytes)]);
      const book = csv?null:decode(()=>openMediaWorkbook(bytes));
      const tabs = csv ? [''] : book.sheets.filter(publicName);
      if (sheet!==undefined && !tabs.includes(sheet)) invalid('请选择文件中可读取的可见工作表。');
      for (const tab of sheet ? [sheet] : tabs) {
        if (++sheets>64) invalid('本次读取超过 64 张工作表，请拆分或限定范围。');
        const work = decode(()=>csv ? readDesignCsv(bytes.toString('utf8')) : book.readSheet(tab,{skipFormulas:true}));
        for (const record of designRecords(work)) {
          if (!safeModel(record.model) || !publicName(record.model)) continue;
          // Reserve competing references even when filtering by a single model.
          const files = match(record.model,record.files);
          reserve(dir,record.model,files);
          if (model && key(record.model)!==key(model)) continue;
          matched = true;
          const item = record.resolve(category,file);
          const origin = {source,table:file,...(tab && {sheet:tab}),row:record.row};
          if (record.column) origin.column = record.column;
          const product = addProduct(item,origin,{dir,files});
          if (product) for (const img of item.images) addPhoto(product,img.bytes,null,'表格第 '+img.row+' 行产品图');
        }
      }
    }
    if (!matched) issues.add('部分资料没有匹配的明确型号，请核对所选表格、工作表和型号。');
  }
  const products = [];
  for (const entry of candidates.values()) {
    if (!entry) continue;
    const {product,external} = entry;
    let conflict = false;
    for (const [name,asset] of external.files) {
      if (owners.get(localKey(path.join(external.dir,name)))!==key(product.model)) conflict = true;
      else addPhoto(product,asset ? assetBytes(external,asset) : fileBytes(external.dir,name,16*MB),name);
    }
    if (conflict) product.issues.push('多款产品引用了同一文件，已跳过该图片。');
    if (!product.assets.length) product.issues.push(missing);
    const candidate={id:'P'+(products.length+1),...product};
    Object.defineProperty(candidate,'identityFields',{value:entry.identityFields});
    products.push(candidate);
  }
  return {digest:revision(JSON.stringify([hashes,products,[...issues]])),products,issues:[...issues]};
}

// A catalog stays read-only. Re-index each original and fact with its owner
// before it can participate in a new kit or a comparison of alternatives.
export function catalogMaterials(selected,sources) {
  const assets=[],facts=[],members=[],issues=[];
  for (const {product,quantity} of selected) {
    const {id:productId,model,category,title}=product;
    members.push({id:productId,model,category,title,...(quantity===undefined?{}:{quantity})});
    issues.push(...product.issues.map(issue=>model+' · '+issue));
    for (const asset of product.assets) {
      const id='I'+(assets.length+1);
      const file='images/'+productId+'-'+id+'-'+asset.digest.slice(0,16)+path.extname(asset.file);
      assets.push({...asset,bytes:asset.bytes,id,file,productId});
    }
    for (const f of product.facts) {
      if (f.model && key(f.model)!==key(model)) invalid('技术参数与型号不一致，请核对原表。');
      facts.push({...f,id:'F'+(facts.length+1),productId,model});
    }
  }
  if (facts.length>300) invalid('所选产品合计超过 300 项参数，请先精简表格。');
  const sourceDirs=[...new Set(sources.map(s=>s.dir))];
  const uses=selected.flatMap(({product})=>product.uses || []);
  return {existing:false,dir:sourceDirs[0],sourceDirs,uses,members,assets,facts,issues,
    sections:[],tables:[],spec:{meta:{},sections:[]}};
}
