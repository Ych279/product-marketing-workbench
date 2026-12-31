// Only the connected client can make visual decisions. Save choices by asset
// number, never retain its input thumbnails or use a filename from a request.
import {kitPhotoInfo} from '../../workflows/ecommerce-detail/kit-photo.mjs';
import {assetBytes,invalid} from './design-source.mjs';
import {openRepair,readRepair} from './photo-repair.mjs';
import {revision} from '../studio/review.mjs';

const repairBinding=(source,outputId)=>revision(JSON.stringify([source.digest,outputId]));

export const reviewField={
  type:'array',minItems:1,maxItems:96,
  description:'外部 AI 看过原图和处理预览后，逐张指定要使用的素材。每款至少一张。可用 cover 指定首选图。未列入的图不参与自动编排。',
  items:{type:'object',additionalProperties:false,required:['asset','photoMode','photoTreatment'],
    properties:{asset:{type:'string',maxLength:40},photoMode:{type:'string',enum:['single','group']},
      photoTreatment:{type:'string',enum:['auto','original']},cover:{type:'boolean'}}},
};

export async function comparePhotos(source,ids,session) {
  if (!session.kit || !Array.isArray(ids) || !ids.length || ids.length>6 || new Set(ids).size!==ids.length)
    invalid('一次只可对比当前套装内 1 至 6 张不同的已授权图片。');
  return compareProductPhotos(source,ids,session);
}

export async function compareProductPhotos(source,ids,session) {
  const {createCanvas,loadImage}=await import('@napi-rs/canvas');
  const images=[],comparisons=[];
  for (const id of ids) {
    const a=source.assets.find(a=>a.id===id);
    if (!a) invalid('素材编号与当前产品不符。');
    const bytes=assetBytes(source,a);
    const info=await kitPhotoInfo(bytes);
    const bitmap=await loadImage(bytes);
    // Each side has the same maximum preview size. No original file is
    // exposed by this read-only tool. The right side uses the export mask.
    const side=288,canvas=createCanvas(side*2,side),g=canvas.getContext('2d');
    g.fillStyle='#fff';g.fillRect(0,0,side,side);
    g.fillStyle='#788492';g.fillRect(side,0,side,side);
    async function draw(x,crop) {
      const [top,right,bottom,left]=crop ? info.inset.split(' ').map(v=>parseFloat(v)/100) : [0,0,0,0];
      const w=bitmap.width*(1-left-right),h=bitmap.height*(1-top-bottom);
      const scale=Math.min(1,(side-12)/Math.max(w,h));
      const tile=createCanvas(Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale)));
      const t=tile.getContext('2d');
      t.drawImage(bitmap,bitmap.width*left,bitmap.height*top,w,h,0,0,tile.width,tile.height);
      if (crop && info.mask) {
        t.globalCompositeOperation='destination-in';
        t.drawImage(await loadImage(info.mask),0,0,tile.width,tile.height);
      }
      g.drawImage(tile,x+Math.floor((side-tile.width)/2),Math.floor((side-tile.height)/2));
    }
    await draw(0,false);await draw(side,info.isolated);
    images.push({type:'image',mimeType:'image/jpeg',data:canvas.toBuffer('image/jpeg',90).toString('base64')});
    comparisons.push({asset:id,isolated:info.isolated,subjectWidth:info.subjectWidth,subjectHeight:info.subjectHeight});
  }
  session.compared ??= new Map();
  for (const row of comparisons) session.compared.set(row.asset,row);
  return {ok:true,exportStatus:'read_only',assetIds:ids,comparisons,images,
    nextStep:'左为原图缩略图，右为保真处理候选。核对商品边缘、倒影、铭牌、接口、视角和清晰度。右图损失细节时用 original 或另选一张。仅对实际选用的素材提交 photoReviews。没有修复授权请勿提交商品给生图服务。'};
}

export async function prepareRepairs(rootDir,session,source,args) {
  const ids=args.assetIds;
  if (!session.kit || source.brief.photoProcessing!=='repair' || args.authorized!==true)
    invalid('需选择 AI 修复副本，并先取得本次指定原图交给外部 AI 修复的明确授权。','REPAIR_AUTH_REQUIRED');
  if (!Array.isArray(ids) || !ids.length || ids.length>6 || new Set(ids).size!==ids.length ||
      ids.some(id=>!session.compared?.has(id))) invalid('请先对比本次授权的 1 至 6 张不同的图片。','PHOTO_REVIEW_REQUIRED');
  const entries=ids.map(asset=>({asset,bytes:assetBytes(source,source.assets.find(a=>a.id===asset))}));
  const {id,dir,jobs}=await openRepair(rootDir,entries,repairBinding(source,args.outputId));
  return {ok:true,exportStatus:'awaiting_photo_repair',repairId:id,inbox:dir,jobs,
    nextStep:'用自己的修图工具仅修复已单独授权的原图副本，保持比例、外形、颜色、接口、按键、铭牌及真实数量。无法辨认的文字或缺失结构请勿猜测。不要附加商品资料、密钥、标识库或工作空间。仅按 filename 放入修复副本，请用户在工作台多产品搭配中核对并确认。未经确认不得采用或代替用户批准。再传 repairId 和 photoReviews 预检。'};
}

export async function reviewedSource(rootDir,source,session,proposal) {
  const {photoReviews:rows,repairId}=proposal;
  const mode=source.brief?.photoProcessing;
  if (rows===undefined && repairId===undefined && !mode) return;
  if (!session.kit || proposal.keepLayout || !Array.isArray(rows) || !rows.length || rows.length>96)
    invalid('请经授权先用 compare:true 对比产品缩略图，再为每款选图并传 photoReviews。','PHOTO_REVIEW_REQUIRED');
  if (mode==='repair' && !repairId)
    invalid('修复模式需要经过用户确认的 repairId。如不需要修复，请选择 AI 保真处理。','REPAIR_APPROVAL_REQUIRED');
  const picked=new Map(), covers=new Set();
  for (const row of rows) {
    const a=source.assets.find(a=>a.id===row?.asset);
    if (!a || picked.has(a.id) || !session.compared?.has(a.id) ||
        Object.keys(row).some(k=>!Object.hasOwn(reviewField.items.properties,k)) ||
        !['single','group'].includes(row.photoMode) || !['auto','original'].includes(row.photoTreatment) ||
        row.cover!==undefined && typeof row.cover!=='boolean' || row.cover && covers.has(a.productId))
      invalid('请逐张对比并选取当前素材，核对单件或合照、保真处理方式，每款仅指定一张首选图。','PHOTO_REVIEW_REQUIRED');
    if (row.cover) covers.add(a.productId);
    picked.set(a.id,row);
  }
  source.assets=source.assets.filter(a=>picked.has(a.id));
  if (source.members.some(m=>!source.assets.some(a=>a.productId===m.id)))
    invalid('每个入选型号至少要有一张经外部 AI 看图核对的素材。','PHOTO_REVIEW_REQUIRED');
  if (repairId!==undefined) {
    if (mode!=='repair') invalid('当前搭配没有启用 AI 修复副本。','REPAIR_AUTH_REQUIRED');
    const repair=await readRepair(rootDir,repairId,repairBinding(source,proposal.outputId));
    if (!repair.approved) invalid('请先由用户在工作台对比并确认本次修复副本。','REPAIR_APPROVAL_REQUIRED');
    for (const job of repair.jobs) {
      const a=source.assets.find(a=>a.id===job.asset);
      if (!a || a.digest!==job.sourceDigest) invalid('修复副本与当前原图不匹配。','DESIGN_STALE');
      Object.assign(a,{file:'images/pmw-repaired-'+a.id+'-'+job.digest.slice(0,24)+'.'+job.ext,
        bytes:job.bytes,width:job.width,height:job.height,digest:job.digest,repaired:true});
    }
  }
  for (const a of source.assets) {
    const choice=picked.get(a.id);
    const info=a.repaired ? await kitPhotoInfo(a.bytes) : session.compared.get(a.id);
    a.photoInfo={sourceWidth:a.width,sourceHeight:a.height,isolated:info.isolated,subjectWidth:info.subjectWidth,subjectHeight:info.subjectHeight};
    a.aspect=choice.photoTreatment==='auto' && info.isolated ? info.subjectWidth/info.subjectHeight : a.width/a.height;
    a.cover=choice.cover;
  }
  return picked;
}

export function applyReviews(plan,source,picked) {
  if (!picked) return;
  const used=new Set();
  for (const card of [...plan.main,...plan.detail]) {
    if (!card.kitLayout) invalid('原图处理需要自动套装版式。请去掉手动坐标、整张成图或手动裁切。');
    for (const item of card.items) {
      const a=source.assets.find(a=>a.file===item.image);
      const row=picked.get(a?.id);
      if (!row) invalid('请先对比本次选用的每张产品图。','PHOTO_REVIEW_REQUIRED');
      for(const key of ['photoMode','photoTreatment']) {
        if (item[key] && item[key]!==row[key]) invalid('图层与原图处理意见不一致，请统一后再预检。');
        item[key]=row[key];
      }
      used.add(a.id);
    }
  }
  if (source.assets.some(a=>a.repaired && !used.has(a.id)))
    invalid('已批准的修复图未用于画面，请核对首选图或指定图位。');
}
