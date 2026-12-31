// One local hand-off per batch. Only the copy directory is ever given to the
// image client. The manifest and Studio approval live outside that directory.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { imageSize } from 'image-size';
import { fileBytes, invalid, safeFolder } from './design-source.mjs';
import { revision, writeEditedFile } from '../studio/review.mjs';

const maxBytes=16*1024*1024;
const taskId=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha=/^[a-f0-9]{64}$/;
const inbox='ecommerce-repair-inbox', review='ecommerce-repair-review';

function folder(rootDir,parts,create=false) {
  if (typeof rootDir!=='string' || !path.isAbsolute(rootDir) || /^[\\/]{2}/.test(rootDir))
    invalid('请使用本机工作空间。','REPAIR_DIRECTORY');
  let dir=rootDir;
  safeFolder(dir);
  for (const part of ['data',...parts]) {
    dir=path.join(dir,part);
    const exists=fs.lstatSync(dir,{throwIfNoEntry:false});
    if (create && (!exists || taskId.test(part))) fs.mkdirSync(dir,{mode:0o700});
    else if (!exists) return;
    safeFolder(dir);
  }
  return dir;
}

function checkEntries(entries) {
  if (!Array.isArray(entries) || entries.length<1 || entries.length>6 ||
      entries.some(e=>typeof e?.asset!=='string' || !/^I[1-9]\d{0,3}$/.test(e.asset)) ||
      new Set(entries.map(e=>e.asset)).size!==entries.length)
    invalid('请指定 1–6 张不同的产品原图编号。','REPAIR_INPUT_INVALID');
}

function jobNames({asset,ext}) {
  return {asset,original:'original-'+asset+'.'+ext,filename:'repaired-'+asset+'.png'};
}

// Reject even a dangling link before resolving its target (which might be a
// network share). fileBytes then checks containment, hard links and size.
function localBytes(dir,name,limit) {
  if (!fs.lstatSync(path.join(dir,name)).isFile()) invalid('请提供真实的本机文件。','REPAIR_INVALID');
  return fileBytes(dir,name,limit);
}

function request(rootDir,id) {
  if (typeof id!=='string' || !taskId.test(id)) invalid('修复任务编号无效。','REPAIR_ID');
  const records=folder(rootDir,[review]), dir=folder(rootDir,[inbox,id]);
  let state,bytes;
  try {
    if (records && dir) {
      bytes=localBytes(records,id+'.json',8192);
      state=JSON.parse(bytes.toString('utf8'));
    }
  } catch { /* Do not disclose local paths or the contents of a bad manifest. */ }
  if (state?.version!==1 || state.id!==id || !Number.isSafeInteger(state.createdAt))
    invalid('未找到有效的本机修复任务，请重新发起。','REPAIR_MISSING');
  checkEntries(state.jobs);
  if (state.jobs.some(j=>!['jpg','png','webp'].includes(j.ext) ||
      typeof j.sourceDigest!=='string' || !sha.test(j.sourceDigest))) invalid('修复任务原图记录无效。','REPAIR_INVALID');
  return {dir,records,state,version:revision(bytes)};
}

// A decoder can recover a partial image from a truncated PNG. Never offer
// that recovery as the original in a before/after review.
function completePng(bytes) {
  for (let p=8;p+12<=bytes.length;) {
    const length=bytes.readUInt32BE(p), end=p+8+length;
    if (end+4>bytes.length || crc32(bytes.subarray(p+4,end))!==bytes.readUInt32BE(end)) return false;
    const type=bytes.toString('ascii',p+4,p+8);
    if (type==='acTL') return false;
    if (type==='IEND') return length===0;
    p=end+4;
  }
  return false;
}

async function decode(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length>maxBytes)
    invalid('每张修复图片须在 16 MiB 以内。','REPAIR_SIZE');
  let info;
  try { info=imageSize(bytes); } catch { /* checked below */ }
  const {type,width,height,orientation}=info||{};
  if (!width || !height || Math.max(width,height)>8192 || width*height>16777216 ||
      (orientation && orientation!==1) || !['jpg','png','webp'].includes(type) ||
      (type==='png' && !completePng(bytes)) ||
      (type==='webp' && (bytes.includes('ANIM') || bytes.includes('ANMF') || bytes.readUInt32LE(4)+8>bytes.length)) ||
      (type==='jpg' && !bytes.includes(Buffer.from([0xff,0xd9]))))
    invalid('请使用方向已校正、完整的静态 PNG、JPG 或 WebP，每边最多 8192 像素，合计不超过 1677 万像素。','REPAIR_INVALID');
  const {loadImage}=await import('@napi-rs/canvas');
  let bitmap;
  try { bitmap=await loadImage(bytes); } catch { /* report a local format error */ }
  if (bitmap?.width!==width || bitmap.height!==height) invalid('图片损坏或解码尺寸不符。','REPAIR_INVALID');
  return {bitmap,width,height,ext:type};
}

export async function openRepair(rootDir,entries,binding,scope) {
  checkEntries(entries);
  // Snapshot and decode the entire authorised batch before creating any files.
  const copies=entries.map(({asset,bytes})=>{
    if (!(bytes instanceof Uint8Array) || bytes.length>maxBytes) invalid('请选择有效的本机原图，每张最多 16 MiB。','REPAIR_SIZE');
    return {asset,bytes:Buffer.from(bytes)};
  });
  const jobs=[];
  for (const {asset,bytes} of copies) {
    const {ext}=await decode(bytes);
    jobs.push({asset,ext,sourceDigest:revision(bytes)});
  }
  const id=randomUUID(), records=folder(rootDir,[review],true), dir=folder(rootDir,[inbox,id],true);
  const options={flag:'wx',mode:0o600};
  for (const [i,job] of jobs.entries()) fs.writeFileSync(path.join(dir,jobNames(job).original),copies[i].bytes,options);
  const state={version:1,id,createdAt:Date.now(),jobs,binding,scope};
  fs.writeFileSync(path.join(records,id+'.json'),JSON.stringify(state),options);
  return {id,dir,jobs:jobs.map(jobNames)};
}

export function listRepairs(rootDir,scope) {
  const records=folder(rootDir,[review]);
  if (!records) return [];
  const tasks=[];
  for (const entry of fs.readdirSync(records,{withFileTypes:true})) {
    if (!entry.isFile() || !entry.name.endsWith('.json') || !taskId.test(entry.name.slice(0,-5))) continue;
    try {
      const {state}=request(rootDir,entry.name.slice(0,-5));
      if (state.scope!==scope) continue;
      tasks.push({id:state.id,createdAt:new Date(state.createdAt).toISOString(),jobs:state.jobs.map(jobNames)});
    } catch { /* Ignore missing or damaged hand-offs. Never enumerate arbitrary files. */ }
  }
  return tasks.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,20);
}

function readCopy(dir,name) {
  try { return localBytes(dir,name,maxBytes); }
  catch { invalid('请在本次修复目录提供 '+name+'，每张最多 16 MiB，不可使用链接。','REPAIR_FILE_REQUIRED'); }
}

function stale() {
  invalid('修复任务或图片已变化，请重新预览后确认。','REPAIR_STALE');
}

async function inspect(rootDir,id,scope) {
  const initial=request(rootDir,id);
  if (initial.state.scope!==scope) invalid('修复任务不属于当前工作流或输出目录。','REPAIR_SOURCE_CHANGED');
  const {createCanvas}=await import('@napi-rs/canvas');
  const jobs=[],bindings=[];
  for (const item of initial.state.jobs) {
    const names=jobNames(item);
    safeFolder(initial.dir);
    const originalBytes=readCopy(initial.dir,names.original);
    if (revision(originalBytes)!==item.sourceDigest)
      invalid('原图副本已变化，请使用原始产品资料重新发起修复。','REPAIR_SOURCE_CHANGED');
    const raw=readCopy(initial.dir,names.filename);
    const source=await decode(originalBytes);
    const {bitmap,width,height,ext:format}=await decode(raw);
    const base=source.width*height;
    if (Math.abs(width*source.height-base)*20>base) invalid('修复前后的宽高比偏差不能超过 5%。','REPAIR_ASPECT');
    const ext=format==='jpg' ? 'jpg' : 'png';
    const canvas=createCanvas(width,height);
    canvas.getContext('2d').drawImage(bitmap,0,0);
    const bytes=ext==='jpg' ? canvas.toBuffer('image/jpeg',96) : canvas.toBuffer('image/png');
    if (bytes.length>maxBytes) invalid('转码后的修复副本超过 16 MiB，请降低分辨率。','REPAIR_SIZE');
    const digest=revision(bytes),sourceDigest=item.sourceDigest;
    jobs.push({...names,originalBytes,bytes,digest,sourceDigest,ext,width,height});
    bindings.push({asset:item.asset,sourceDigest,digest,input:revision(raw)});
  }
  // Decoding may yield to a generator still writing files. Recheck the whole
  // batch before exposing the approval or making a Studio decision durable.
  const current=request(rootDir,id);
  if (initial.version!==current.version) stale();
  for (const [i,job] of jobs.entries()) {
    if (revision(readCopy(current.dir,job.original))!==job.sourceDigest ||
        revision(readCopy(current.dir,job.filename))!==bindings[i].input) stale();
  }
  const approval=revision(JSON.stringify([id,current.state.binding,bindings]));
  return {current,approval,result:{id,jobs,approved:current.state.approval===approval}};
}

// Preview bytes may be shown in Studio. A design may consume them only when
// approved and after checking sourceDigest against the live product asset.
export async function readRepair(rootDir,id,binding,scope) {
  const {current,result}=await inspect(rootDir,id,scope);
  if (binding!==undefined && current.state.binding!==binding)
    invalid('套装来源、搭配要求或输出位置已变化，请重新发起修复。','REPAIR_SOURCE_CHANGED');
  return result;
}

// Only the Studio confirmation endpoint calls this function, never MCP.
export async function approveRepair(rootDir,id,digests,scope) {
  const {current,approval,result}=await inspect(rootDir,id,scope);
  if (!Array.isArray(digests) || digests.length!==result.jobs.length ||
      result.jobs.some(({asset,sourceDigest,digest},i)=>digests[i]?.asset!==asset ||
        digests[i].sourceDigest!==sourceDigest || digests[i].digest!==digest)) stale();
  const file=path.join(current.records,id+'.json');
  writeEditedFile(file,JSON.stringify({...current.state,approval}),current.version);
  return {id,approved:true};
}
