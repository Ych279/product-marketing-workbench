// The external client writes new, empty background plates to a one-time inbox.
// No caller-supplied paths, URLs, API credentials or product photos are accepted.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { revision } from '../studio/review.mjs';
import { safeFolder, invalid, fileBytes, photoInfo } from './design-source.mjs';

function inboxPath(rootDir,id,create=false) {
  let dir=rootDir;
  for (const name of ['data','ecommerce-scene-inbox',id]) {
    dir=path.join(dir,name);
    if (create && (name===id || !fs.existsSync(dir))) fs.mkdirSync(dir,{mode:0o700});
    safeFolder(dir);
  }
  return dir;
}
export function openInbox(rootDir) {
  const id=randomUUID();
  return {id,dir:inboxPath(rootDir,id,true)};
}

function readPlate(dir,job) {
  try {
    return fileBytes(dir,job.filename,16*1024*1024);
  } catch {
    invalid('请在本次临时目录提供 '+job.filename+'，每张最多 16 MiB，不可使用链接。','SCENE_FILE_REQUIRED');
  }
}

// Decode and re-encode only the background. Strip metadata, unrelated payloads
// and unsafe formats before adding it to the same local save transaction.
export async function loadPlates(rootDir,stage) {
  const dir=inboxPath(rootDir,stage.id);
  const plates=[];
  for (const job of stage.plan.jobs) plates.push(await decodePlate(readPlate(dir,job),job));
  return plates;
}

export async function decodePlate(bytes,job) {
    if(!Buffer.isBuffer(bytes) || !bytes.length || bytes.length>16*1024*1024) invalid('空场景文件无效或超过 16 MiB。','SCENE_SIZE');
    const {createCanvas,loadImage}=await import('@napi-rs/canvas');
    const inputDigest=revision(bytes);
    const {width,height}=photoInfo(bytes);
    if (width<512 || height<512 || width>4096 || height>4096 || Math.max(width/height,height/width)>1.15) {
      invalid('场景背景须为接近正方形的 PNG、JPG 或 WebP，每边 512–4096 像素。','SCENE_SIZE');
    }
    let bitmap;
    try { bitmap=await loadImage(bytes); }
    catch { invalid('背景图无法解码，请重新生成对应的空场景。','SCENE_INVALID'); }
    if (bitmap.width!==width || bitmap.height!==height) invalid('请先校正场景图的方向和尺寸。','SCENE_INVALID');
    const canvas=createCanvas(width,height);
    const g=canvas.getContext('2d');
    g.fillStyle='#fff';
    g.fillRect(0,0,width,height);
    g.drawImage(bitmap,0,0);
    const clean=canvas.toBuffer('image/jpeg',96);
    if(clean.length>16*1024*1024) invalid('请降低背景分辨率后重试。','SCENE_SIZE');
    const digest=revision(clean);
    return {id:'BG-'+job.key,inputDigest,digest,bytes:clean,width,height,file:'images/pmw-scene-'+digest+'.jpg'};
}

export function bindPlates(rootDir,stage,plates,source,plan) {
  const dir=inboxPath(rootDir,stage.id);
  const original=new Set(source.assets.map(a=>a.digest));
  const summary=[];
  for (const [i,job] of stage.plan.jobs.entries()) {
    const plate=plates[i];
    if (revision(readPlate(dir,job))!==plate.inputDigest) invalid('背景素材已变化，请重新预检。','DESIGN_STALE');
    if (original.has(plate.inputDigest)||original.has(plate.digest))
      invalid('不能将产品原图当作生成的空场景。','SCENE_PRODUCT_IMAGE');
    for (const {part,number} of job.slots) {
      const card=plan[part][number-1];
      if (!['free','grid','poster'].includes(card.type) || card.scene==='white' || card.kitLayout==='white') invalid('这张图不能添加背景。');
      // Do not alter the subject, position, copy, or white-background cards.
      card.backgroundImage=plate.file;
    }
    source.assets.push(plate);
    summary.push({key:job.key,asset:plate.id,width:plate.width,height:plate.height,slots:job.slots});
  }
  return summary;
}

// Only remove the exact temporary files just committed. Preserve changed files,
// unexpected entries, and the generator's own source files.
export function closeInbox(rootDir,stage,plates) {
  try {
    const dir=inboxPath(rootDir,stage.id);
    for (const [i,job] of stage.plan.jobs.entries()) {
      if (revision(readPlate(dir,job))===plates[i].inputDigest) fs.unlinkSync(path.join(dir,job.filename));
    }
    fs.rmdirSync(dir);
    return true;
  } catch { return false; }
}
