import { createCanvas, loadImage } from '@napi-rs/canvas';
import { imageSize } from 'image-size';
import { loadWorkbenchConfig, requireOutputRoot } from '../../core/config.mjs';
import { privateText } from '../../core/studio/assistant.mjs';
import { extractDocument } from '../kb-manager/extract.mjs';
import { field, hash, no } from '../kb-manager/store.mjs';
import { readMediaSheet } from '../pdp-generator/sheet-media.mjs';
import { parseTable } from '../product-table/parser.mjs';
import { selectedProduct, productPhoto } from '../product-table/catalog-item.mjs';
import { withLedger } from './ledger.mjs';

const MiB = 1024 ** 2;
const pictureKey = /^[a-f0-9]{64}$/;
const pending = new Map();
let pendingBytes = 0;
const keyOf = (rootDir, space, id) => JSON.stringify([rootDir,space,id]);
export const draftSpace = (root, config) => hash(JSON.stringify([root, config.paths?.kbDir?.trim() || '']));

export function checkSpace(rootDir, space) {
  const root = requireOutputRoot({ rootDir });
  const { config } = loadWorkbenchConfig(rootDir);
  if (draftSpace(root,config) !== space) no('输出目录或知识库已变化，请切回原目录或重新导入。',409);
  return config;
}

// No filesystem paths come from the browser. Unchosen images stay in a bounded
// in-memory cache. Only a saved draft or confirmed queue entry persists photos.
function remember(rootDir,space,bytes,protectedIds) {
  const id = hash(bytes), key = keyOf(rootDir,space,id);
  protectedIds.add(key);
  if (pending.has(key)) return id;
  // Never replace an image in an open editor with one from a new import,
  // even when the new selection is rejected or the import dialog is cancelled.
  while (pendingBytes+bytes.length > 96 * MiB || pending.size >= 180) {
    const first = [...pending.keys()].find(name=>!protectedIds.has(name));
    if (!first) no('临时图片空间不足，请先保存现有草稿，再分批导入。');
    pendingBytes-=pending.get(first).length;
    pending.delete(first);
  }
  pending.set(key,bytes);
  pendingBytes+=bytes.length;
  return id;
}
export function retainPictures(rootDir,local,photos) {
  if(!local?.photos.length) return;
  const reserved=new Set(local.photos.map(p=>keyOf(rootDir,local.space,p.id)));
  for(const photo of photos) remember(rootDir,local.space,photo.bytes,reserved);
}
export function localPictures(rootDir, local) {
  if (!local) return [];
  const { space, photos } = local;
  checkSpace(rootDir,space);
  if (!photos.length) return [];
  return withLedger(rootDir,false, db => {
    const query = db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='daily_photos'").get()
      && db.prepare('SELECT bytes FROM daily_photos WHERE space=? AND id=? AND length(bytes)<=8388608');
    return photos.map(({id}) => {
      if (!pictureKey.test(id)) no('本地配图编号无效。');
      const saved = query?.get(space,id);
      const bytes = saved ? Buffer.from(saved.bytes) : pending.get(keyOf(rootDir,space,id));
      if (!bytes || hash(bytes)!==id) no('本地配图已失效，请检查已保存的草稿或重新选择原图。',409);
      return { bytes, mimeType:'image/jpeg' };
    });
  });
}
export function persistPictures(db,article,photos) {
  if (!article.local?.photos.length) return;
  db.exec('CREATE TABLE IF NOT EXISTS daily_photos(space TEXT NOT NULL, id TEXT NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY(space,id))');
  const insert = db.prepare('INSERT OR IGNORE INTO daily_photos(space,id,bytes) VALUES(?,?,?)');
  article.local.photos.forEach(({id},i) => {
    if (!photos?.[i] || hash(photos[i].bytes)!==id) no('配图有变化，请重新核对。',409);
    insert.run(article.local.space,id,photos[i].bytes);
  });
}

export function normalizeLocal(input,sourceCount) {
  if (!input || !pictureKey.test(input.space) || !Array.isArray(input.excerpts) || !Array.isArray(input.photos) ||
      input.excerpts.length + sourceCount > 12 || input.photos.length > 9) no('每篇最多 12 条引文和 9 张本地配图。');
  const excerpts = input.excerpts.map(row => {
    const text = field(row?.text,4000,'摘录');
    if (!text) no('请填写摘录或移除空白资料。');
    return { location:field(row.location,100,'资料位置'),text };
  });
  const photos = input.photos.map(row => {
    if (typeof row?.id!=='string' || !pictureKey.test(row.id)) no('本地配图编号无效。');
    return { id:row.id,caption:field(row.caption,100,'图片标题') };
  });
  if (new Set(photos.map(p=>p.id)).size!==photos.length) no('本地配图重复，请只保留一张。');
  if (!photos.length && !excerpts.length) no('请选择资料或配图。');
  return {space:input.space,excerpts,photos};
}

async function picture(rootDir,space,bytes,location,protectedIds) {
  let meta;
  try { meta=imageSize(bytes); } catch {}
  if (!['jpg','png','webp'].includes(meta?.type) || !meta.width || !meta.height || meta.width*meta.height>32_000_000) {
    no('请选择 3200 万像素以内的 PNG、JPG 或 WebP 图片。');
  }
  const image = await loadImage(bytes).catch(()=>no('无法解码图片，请重新保存后再导入。'));
  const scale=Math.min(1,3200/Math.max(image.width,image.height));
  const canvas=createCanvas(Math.max(1,Math.round(image.width*scale)),Math.max(1,Math.round(image.height*scale)));
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='white';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const data=await canvas.encode('jpeg',94);
  if (data.length>8*MiB) no('处理后图片超过 8 MiB，请调整尺寸。');
  return {id:remember(rootDir,space,data,protectedIds),location};
}

export async function readLocal(rootDir,{space,extension,base64,sheet,keep=[],center}) {
  const config=checkSpace(rootDir,space);
  if(!Array.isArray(keep) || keep.length>63 || keep.some(id=>typeof id!=='string'||!pictureKey.test(id))) no('请重新打开本地资料窗口。');
  const protectedIds=new Set(keep.map(id=>keyOf(rootDir,space,id)));
  if (!center && (!/^(?:txt|md|csv|tsv|xlsx|xlsm|docx|pdf|png|jpe?g|webp)$/.test(extension) || typeof extension!=='string' ||
      typeof base64!=='string' || !base64.length || base64.length>14*MiB || !/^[a-zA-Z0-9+/]+={0,2}$/.test(base64))) {
    no('文件格式无效，请选择 10 MiB 以内的本地资料或图片。');
  }
  const bytes=center ? null : Buffer.from(base64,'base64');
  if (!center && (bytes.length>10*MiB || bytes.toString('base64')!==base64)) no('请检查文件完整性和大小，单个文件不超过 10 MiB。');
  const excerpts=[], photos=[], warnings=new Set();
  const file='article.'+extension;
  let sheets=[], active='', chars=0;
  function add(location,value) {
    const text=value.trim();
    if (!text) return;
    if (excerpts.length>=300 || chars+text.length>250000) {warnings.add('资料过长，仅展示前 300 段、合计 25 万字以内的内容。');return;}
    if (text.length>4000) {warnings.add('有段落超过 4000 字，已拆分，请核对。');}
    for(let start=0;start<text.length && excerpts.length<300;start+=4000) {
      const part=text.slice(start,start+4000).trim();
      if (part) excerpts.push({location:location.slice(0,100),text:part,sensitive:privateText(part,config)});
    }
    chars+=text.length;
  }
  if (center) {
    if (extension || base64 || sheet) no('一次只能选择一项资料来源。');
    const product = selectedProduct(rootDir, center);
    const source = '产品表第 ' + product.row + ' 行';
    add(source, product.fields.map(f => f.name + '：' + f.value).join('，'));
    for (const item of product.pictures) {
      const img = productPhoto(rootDir, product, item);
      const photo = await picture(rootDir, space, img.bytes, source + ' · ' + item.name, protectedIds);
      protectedIds.add(keyOf(rootDir, space, photo.id));
      photos.push(photo);
    }
  } else if (/^(?:png|jpe?g|webp)$/.test(extension)) {
    photos.push(await picture(rootDir,space,bytes,'本地图片',protectedIds));
  } else if (['xlsx','xlsm'].includes(extension)) {
    const data=readMediaSheet(bytes,field(sheet,100,'工作表'),{skipFormulas:true});
    sheets=data.sheets;
    active=data.sheet;
    for (const msg of data.warnings) warnings.add(msg);
    const fields=data.rows.filter(r=>r.cells.some(c=>String(c).trim()));
    const header=fields[0]?.cells || [];
    for (const {row,cells} of fields) {
      const values=cells.map((v,i)=>v && String(v).trim() ? (cells!==header && header[i] ? header[i]+'：' : '')+v : '');
      add(active+' · 第 '+row+' 行', values.filter(Boolean).join('，'));
    }
    if(data.images.length>18) warnings.add('内嵌图片较多，仅预览前 18 张，可单独导入其他图片。');
    for(const image of data.images.slice(0,18)) {
      try { photos.push(await picture(rootDir,space,image.bytes,'第 '+image.row+' 行 · 第 '+image.column+' 列',protectedIds)); }
      catch { warnings.add('有内嵌图片无法使用，请另选 PNG、JPG 或 WebP。'); }
    }
    warnings.add('表格首行按字段名显示。请按行号选择同款资料和配图，删去不适合公开的字段。');
  } else if (['csv','tsv'].includes(extension)) {
    const table=await parseTable({name:file,bytes,fillMerged:false});
    for(const row of table.rows) add('第 '+row.rowNumber+' 行',table.columns.filter(c=>row.cells[c.id]).map(c=>c.name+'：'+row.cells[c.id]).join('，'));
    for(const msg of table.warnings) warnings.add(msg);
  } else {
    const result=await extractDocument(file,{bytes});
    for(const part of result.parts) add(part.location,part.text);
    if (result.warnings.length) warnings.add('有页面没有可读文字。扫描内容可另存为图片后选择视觉模型。');
  }
  if (!photos.length && !excerpts.length) no('没有可提取的内容。扫描件请另存为图片，或粘贴已核对的文字。');
  checkSpace(rootDir,space);
  return {excerpts,photos,sheets,active,warnings:[...warnings].slice(0,8)};
}
