import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadWorkflowDefinition } from '../registry.mjs';
import { requireOutputRoot, resolveProductsRoot } from '../config.mjs';
import { assertPersonalPath } from '../desktop-workspace.mjs';
import { productFile, resolveSkuDir } from '../../workflows/pdp-generator/paths.mjs';
import { readMediaSheet } from '../../workflows/pdp-generator/sheet-media.mjs';
import { sheetProducts, suggestForm } from '../../workflows/pdp-generator/sheet-products.mjs';
import { selectedProduct, productSheet } from '../../workflows/product-table/catalog-item.mjs';
import { createSheetCopy } from './sheet-copy.mjs';
import { revision, checkVersion } from './review.mjs';

export const sheetLimit = 48 * 1024 * 1024;
const types = { jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', webp:'image/webp', gif:'image/gif' };
function stop(message,status=400) { throw Object.assign(new Error(message),{status}); }
function indexes(value, allowed, limit) {
  if (!Array.isArray(value) || value.length > limit || new Set(value).size !== value.length ||
      value.some(n => !Number.isSafeInteger(n) || !allowed.has(n))) stop('所选内容有变化，请重新核对本行。');
  return value;
}

function sourceFile(rootDir, dir, file) {
  assertPersonalPath(rootDir,dir);
  if (!fs.lstatSync(productFile(dir,'spec.yaml'),{throwIfNoEntry:false})?.isFile()) stop('请先打开有效的产品目录。');
  if (typeof file !== 'string' || !/^(tables\/)?[^/\\:\x00]+\.xls[xm]$/i.test(file)) stop('请选择产品目录里的 Excel 工作簿。');
  const target = productFile(dir,file);
  const st = fs.lstatSync(target, {throwIfNoEntry:false});
  if (!st?.isFile() || st.nlink !== 1 || st.size > sheetLimit) stop('请选择原始 Excel 文件，大小不超过 48 MB。');
  return fs.readFileSync(target);
}

function csvFor(specs) {
  // The source is text. Do not turn spreadsheet values back into formulas.
  const cell = input => {
    const value = String(input).trim();
    if (/^[=+@-]/.test(value) && !/^[+-]\s*\d+(?:\.\d+)?\s*[%º°℃Ωa-zA-Z]*$/.test(value)) {
      stop('参数中有疑似公式，请取消勾选后再导入。');
    }
    return '"' + value.replaceAll('"','""') + '"';
  };
  return Buffer.from('\ufeff参数项,参数值\r\n' +
    specs.map(f=>cell(f.label)+','+cell(f.value)).join('\r\n') + '\r\n');
}

// These assets belong to the selected product. Never copy a whole catalog,
// overwrite a user's photo, or persist the model prompt with a material.
function saveAssets(dir, files) {
  const added = [];
  try {
    for (const {folder,name,bytes} of files) {
      const parent = productFile(dir,folder);
      const stat = fs.lstatSync(parent,{throwIfNoEntry:false});
      if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) stop('请检查产品的图片和表格目录，不能写入链接。');
      if (!stat) fs.mkdirSync(parent);
      const target = productFile(dir,folder,name);
      const current = fs.lstatSync(target,{throwIfNoEntry:false});
      if (current) {
        if (!current.isFile() || current.nlink !== 1 || current.size !== bytes.length ||
            !fs.readFileSync(target).equals(bytes)) stop('产品目录中已有不同内容的同名文件，已保留原文件。',409);
        continue;
      }
      fs.writeFileSync(target,bytes,{flag:'wx'});
      added.push({target,bytes});
    }
  } catch (error) {
    for (const {target,bytes} of added.reverse()) {
      try { if (fs.lstatSync(target).isFile() && fs.readFileSync(target).equals(bytes)) fs.unlinkSync(target); } catch {}
    }
    throw error;
  }
}

export function createSheetImport({rootDir,fetchImpl,assertWritable,createProduct}) {
  const ai = createSheetCopy(rootDir,fetchImpl);
  const sessions = new Map();
  const resolve = body => resolveSkuDir({skuArg:body.sku,dirArg:body.dir,rootDir,productsRoot:resolveProductsRoot(rootDir)});
  const sensitive = () => loadWorkflowDefinition(rootDir,'product-table').sensitiveKeywords || [];
  function drop(id) {
    clearTimeout(sessions.get(id)?.timer);
    sessions.delete(id);
  }
  function session(id) {
    const entry = sessions.get(id);
    if (!entry) stop('表格预览已过期，请重新选择 Excel。',409);
    return entry;
  }
  function photo(id, image) {
    const item = session(id).work.images[image];
    if (!Number.isInteger(image) || !item || !Object.hasOwn(types,item.ext)) stop('这张图片不可用。',404);
    return {bytes:item.bytes,type:types[item.ext]};
  }
  function inspect(body) {
    const existing = body.session && session(body.session);
    let bytes, original, filename, product;
    if (body.center) {
      if (existing || body.file || body.bytes) stop('一次只能选择一个产品来源。');
      product = selectedProduct(rootDir, body.center);
      filename = '产品资料中心 · ' + product.sheet + ' · 第 ' + product.row + ' 行';
    } else if (existing) {
      verify(existing);
      if (existing.center) stop('请在产品资料中心选择其他行。');
      ({bytes,original,filename}=existing);
    }
    else if (body.file) {
      original = {dir:resolve(body),file:body.file};
      bytes = sourceFile(rootDir,original.dir,original.file);
      filename = path.basename(original.file);
    } else {
      filename = String(body.filename || '');
      if (!/^[^\\/:]+\.xls[xm]$/i.test(filename) || !Buffer.isBuffer(body.bytes) || !body.bytes.length ||
          body.bytes.length > sheetLimit) stop('请选择不超过 48 MB 的 .xlsx 或 .xlsm 文件。');
      bytes = body.bytes;
    }
    const headerRow = product ? product.row - 1 : body.headerRow;
    if (headerRow != null && (!Number.isInteger(headerRow) || headerRow < 1 || headerRow > 1048576)) stop('请填写有效的表头行号。');
    const layout = product ? 'rows' : body.layout || 'rows';
    if (!['rows','columns','auto'].includes(layout)) stop('请选择表格排版。');
    const work = product ? productSheet(rootDir, product) :
      existing && existing.work.sheet === body.sheet ? existing.work : readMediaSheet(bytes,body.sheet || undefined);
    const keywords = sensitive();
    const catalog = sheetProducts(work,{headerRow,layout,sensitiveKeywords:keywords});
    if (product) {
      if (catalog.products.length !== 1) stop('没有可导入的产品字段，请核对型号和字段内容。');
      for (const field of catalog.products[0].fields) field.source = '第 ' + product.row + ' 行';
    }
    const id = randomUUID();
    const digest = revision(product ? JSON.stringify(product) : bytes);
    const catalogKey = revision(JSON.stringify([digest,work.sheet,headerRow,layout,keywords]));
    if (existing) drop(body.session);
    while (sessions.size >= 2) drop(sessions.keys().next().value);
    const timer = setTimeout(()=>drop(id),20*60*1000).unref();
    sessions.set(id,{bytes,original,filename,work,catalog,catalogKey,digest,timer,keywords,center:body.center});
    return {session:id,filename,sheets:work.sheets,sheet:work.sheet,layout:catalog.layout,headerRow:catalog.headerRow,
      warnings:[...work.warnings,...catalog.warnings],imageCount:work.images.length,
      products:catalog.products.map(({id,label,model,row,imageIds})=>({id,label,model,row,photos:imageIds.length}))};
  }
  function verify(entry) {
    if (entry.center && revision(JSON.stringify(selectedProduct(rootDir,entry.center))) !== entry.digest) {
      stop('产品资料已更改，请重新选择。',409);
    }
    if (JSON.stringify(sensitive()) !== JSON.stringify(entry.keywords)) stop('敏感字段规则已变化，请重新识别。',409);
    if (entry.original && revision(sourceFile(rootDir,entry.original.dir,entry.original.file)) !== entry.digest) {
      stop('原表已修改，请重新选择并核对型号。',409);
    }
  }
  async function handle(action,body) {
    if (!body || typeof body !== 'object') stop('请重新选择表格。');
    if (action === 'inspect') return inspect(body);
    if (action === 'close') { drop(body.session); return {ok:true}; }
    const entry = session(body.session);
    const product = entry.catalog.products.find(p=>p.id===body.productId);
    if (!product) stop('请先选择一行产品。');
    const { fields, imageIds } = product;
    const chosen = body.fields === undefined && action === 'select' ? fields :
      indexes(body.fields,new Set(fields.keys()),fields.length).map(i=>fields[i]);
    const form = suggestForm(chosen);
    if (action === 'select') {
      if (entry.center) verify(entry);
      const photos = imageIds.map(id=>{
        const {row,column,width,height} = entry.work.images[id];
        return {id,row,column,width,height};
      });
      return {form,fields,photos,warnings:product.warnings};
    }
    verify(entry);
    if (action === 'preview' || action === 'ask') {
      const {workflowId} = body;
      const binding = revision(JSON.stringify([body.session,entry.catalogKey,product.id,workflowId,chosen]));
      if (action === 'preview') return ai.preview({fields:chosen,workflowId,binding,source:[entry.catalogKey,product.id]});
      return ai.ask({ticket:body.ticket,confirmed:body.confirmed,binding,reuse:body.reuse,beforeStore:()=>verify(entry)});
    }
    if (action !== 'apply' || body.confirmed !== true) stop('请核对后确认导入。');
    const photos = indexes(body.images,new Set(imageIds),imageIds.length);
    const files = photos.map(id=>{
      const {bytes,ext} = entry.work.images[id];
      if (!Object.hasOwn(types,ext)) stop('工作表里有不支持的图片格式。');
      return { id,folder:'images',name:'excel-'+revision(bytes).slice(0,20)+'.'+ext,bytes };
    });
    if (body.main != null) {
      const hero = files.find(file=>file.id === body.main);
      if (!hero) stop('请从本行选中的图片里选择主图。');
      form.hero.image = hero.name;
    }
    if (body.specs === true && form.specs.length) {
      const bytes = csvFor(form.specs);
      const name = 'excel-specs-'+revision(bytes).slice(0,20)+'.csv';
      files.push({folder:'tables',name,bytes});
      form.specSheet = {file:'tables/'+name,sheet:''};
    }
    if (!files.length && !chosen.length) stop('至少勾选一项内容。');
    if (files.length || body.newName) requireOutputRoot({rootDir,outRootOverride:body.outRoot});
    let dir;
    if (body.newName) {
      dir = createProduct({name:body.newName,template:body.template});
    } else {
      dir = resolve(body);
      assertWritable(rootDir,dir);
      if (!body.revision || body.expectedDir !== dir) stop('目标产品已切换，未写入素材。',409);
      checkVersion(productFile(dir,'spec.yaml'),body.revision);
    }
    saveAssets(dir,files);
    entry.timer.refresh();
    return {form,dir,created:body.newName || '',images:files.filter(f=>f.folder==='images').map(f=>f.name)};
  }
  return {handle,photo,clear(){for(const id of sessions.keys())drop(id); ai.clear();}};
}
