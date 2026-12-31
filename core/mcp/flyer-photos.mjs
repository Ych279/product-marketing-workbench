// Short-lived, connection-local photo reviews for flyers. Review never changes
// a saved product, a kit selection, a default or an original photograph.
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as yaml from 'js-yaml';
import { checkProduct,revision } from '../studio/review.mjs';
import { assetBytes,checkDirectory,fileBytes,invalid,photoInfo,productImages } from './design-source.mjs';
import { compareProductPhotos } from './photo-review.mjs';
import { openRepair,readRepair } from './photo-repair.mjs';
import { flyerPhotoFiles } from '../../workflows/pdp-generator/renderer.mjs';
import { portableImageFile } from '../../workflows/pdp-generator/portable-html.mjs';
import { flyerPhotoReview } from '../../workflows/pdp-generator/steps.mjs';

const id={type:'string',minLength:1,maxLength:100};
const asset={type:'string',pattern:'^I[1-9][0-9]{0,2}$'};
const batch={sourceId:id,outputId:id,authorized:{type:'boolean',const:true},
  assetIds:{type:'array',minItems:1,maxItems:6,uniqueItems:true,items:asset}};
const inspect='workbench_inspect_flyer_photos';
const view='workbench_view_flyer_photos';
const prepare='workbench_prepare_flyer_repairs';
const schema=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
export const flyerReviewFields={
  sourceId:id,repairId:id,
  photoReviews:{type:'array',minItems:1,maxItems:96,description:'彩页仅提交已对比的图片编号。auto 保真取景，original 保留整张。未列的图片不处理。',
    items:schema({asset,photoTreatment:{type:'string',enum:['auto','original']}})},
};
export const flyerPhotoTools=[
  {name:inspect,description:'彩页 AI 处理第一步，只读当前模板中实际使用的产品照片编号和尺寸。sku、dir 二选一。不会返回图片、原表或路径。',
    inputSchema:schema({sku:{type:'string'},dir:{type:'string'},outputId:id},['outputId'])},
  {name:view,description:'仅在用户明确授权本次查看指定图片后传 authorized:true。对比 1 至 6 张彩页缩略图，左为原图，右为保真取景。',inputSchema:schema(batch)},
  {name:prepare,description:'仅彩页修复模式。对比后另获用户明确授权将本次指定图片交给外部 AI 修复，再传 authorized:true。只提供授权副本，使用前须在本机审核。',inputSchema:schema(batch)},
];
export const flyerPhotoInstructions='彩页先查 renderSelections["pdp-generator"].flyerPhotoProcessing。off 和 local 不取图。faithful 或 repair 且需要渲染商品图时，先调用 '+inspect+'，按本次授权调用 '+view+'。repair 还须另获本次指定原图修复授权，调用 '+prepare+'，仅处理副本，等用户在详情彩页本机对比并确认。出图仅追加 sourceId、photoReviews 和适用的 repairId。偏好不是授权，不得替用户批准。';

const needReview=()=>invalid('请先用 '+inspect+' 获取素材编号，经本次看图授权后对比缩略图，再提交彩页处理意见。','PHOTO_REVIEW_REQUIRED');
const stale=()=>invalid('彩页任务已失效，或产品、版式、输出位置发生变化。请重新检查彩页图片。','DESIGN_STALE');
const active=selection=>['repair','faithful'].includes(selection.flyerPhotoProcessing) &&
  selection.flyerOutputs.split(',').some(item=>!['md','spec'].includes(item));

function snapshot(rootDir,dir,selection,outputId) {
  checkDirectory(rootDir,dir);
  const spec=yaml.load(fileBytes(dir,'spec.yaml',2*1024*1024).toString('utf8'));
  const result=checkProduct(rootDir,{dir,workflowId:'pdp-generator',...selection});
  if (!result.ok) invalid('请先解决彩页质检中的阻断问题。','PHOTO_QA_FAILED');
  const files=flyerPhotoFiles({rootDir,skuDir:dir,spec,templateId:selection.template,imageFit:{mode:'auto'}});
  const eligible=new Set(productImages(dir));
  const unique=new Map();
  let total=0,skipped=0;
  for (const name of files) {
    const {fullPath,size}=portableImageFile(dir,name);
    const file=path.relative(dir,fullPath).replaceAll('\\','/');
    if (!eligible.has(file) || size>16*1024*1024) { skipped++; continue; }
    if (unique.has(file)) { unique.get(file).names.push(name); continue; }
    total+=size;
    if (unique.size>=96 || total>96*1024*1024) invalid('请分批制作彩页，单次最多核对 96 张、合计 96 MiB 产品图。');
    const bytes=fileBytes(dir,file,16*1024*1024);
    const info=photoInfo(bytes);
    unique.set(file,{id:'I'+(unique.size+1),file,names:[name],digest:revision(bytes),...info});
  }
  const assets=[...unique.values()];
  return {dir,assets,skipped,digest:revision(JSON.stringify([dir,selection,outputId,result.review,assets]))};
}

export function createFlyerPhotos({rootDir,productDirectory,renderTarget,readTarget}) {
  const sessions=new Map();
  function target(args) {
    renderTarget(args);
    const current=readTarget();
    if (!args.outputId || current.outputId!==args.outputId || !current.selection.available) stale();
    return current.selection;
  }
  function checked(args,dir) {
    const selection=target(args), session=sessions.get(args.sourceId);
    if (!session || session.expires<=Date.now() || session.busy ||
        (dir && dir!==session.dir) || !active(selection)) stale();
    const source=snapshot(rootDir,session.dir,selection,args.outputId);
    if (source.digest!==session.digest) stale();
    return {source,session,selection};
  }

  async function call(name,args) {
    const fields=flyerPhotoTools.find(t=>t.name===name).inputSchema.properties;
    if (Object.keys(args).some(key=>!Object.hasOwn(fields,key))) invalid('彩页图片请求包含无效字段。');
    if (name===inspect) {
      const selection=target(args);
      if (!active(selection)) invalid('请先在工作台彩页外部 AI 中启用 AI 保真处理或 AI 修复副本，并勾选含产品照片的输出。','PHOTO_MODE_REQUIRED');
      const dir=productDirectory(args), source=snapshot(rootDir,dir,selection,args.outputId);
      const sourceId=randomUUID();
      for (const [key,item] of sessions) if (item.expires<=Date.now()) sessions.delete(key);
      if (sessions.size>=32) sessions.delete(sessions.keys().next().value);
      sessions.set(sourceId,{dir,digest:source.digest,expires:Date.now()+15*60000});
      return {ok:true,exportStatus:'read_only',sourceId,expiresInMinutes:15,photoProcessing:selection.flyerPhotoProcessing,
        assets:source.assets.map(({id,width,height})=>({asset:id,width,height})),skipped:source.skipped,
        nextStep:source.assets.length ? '经本次看图授权后调用 '+view+'，传 sourceId、outputId、assetIds 和 authorized:true。只处理已授权素材。' :
          '没有可用于智能处理的照片，保留原图。出图只需另附 sourceId。'};
    }
    const {assetIds:ids}=args;
    if (args.authorized!==true) invalid('本次看图和指定原图修复需要分别获得明确授权。','PHOTO_AUTH_REQUIRED');
    if (!Array.isArray(ids) || !ids.length || ids.length>6 || new Set(ids).size!==ids.length) invalid('每批请指定 1 至 6 个不同的图片编号。');
    const {source,session,selection}=checked(args);
    if (ids.some(id=>!source.assets.some(a=>a.id===id))) invalid('图片编号与本次彩页不符。');
    session.busy=true;
    try {
      if (name===view) return await compareProductPhotos(source,ids,session);
      if (selection.flyerPhotoProcessing!=='repair') invalid('请先在彩页中选择 AI 修复副本。','REPAIR_AUTH_REQUIRED');
      if (ids.some(id=>!session.compared?.has(id))) needReview();
      const entries=ids.map(asset=>({asset,bytes:assetBytes(source,source.assets.find(a=>a.id===asset))}));
      const {id,dir,jobs}=await openRepair(rootDir,entries,source.digest,'flyer:'+args.outputId);
      session.repairId=id;
      return {ok:true,exportStatus:'awaiting_photo_repair',repairId:id,inbox:dir,jobs,
        nextStep:'仅修复已授权的原图副本，保留外形、比例、颜色、铭牌、接口、按键及数量，不猜测缺失细节。按 filename 交接。等用户在详情彩页逐张审核确认后，调用 workbench_run_pdp 传原来源、outputId、sourceId、photoReviews 及 repairId。'};
    } finally { session.busy=false; }
  }

  async function forRun(args,dir,selection,options) {
    if (!active(selection)) {
      if (Object.keys(flyerReviewFields).some(k=>args[k]!==undefined)) invalid('当前输出未启用彩页 AI 图片处理。','PHOTO_MODE_REQUIRED');
      if (['faithful','repair'].includes(selection.flyerPhotoProcessing)) options.flyerPhotoProcessing='off';
      return;
    }
    if (!args.sourceId) needReview();
    const {session,source,selection:saved}=checked(args,dir);
    if (selection.template!==saved.template || selection.imageFit!==saved.imageFit) stale();
    session.busy=true;
    try {
      const rows=args.photoReviews, choices=new Map(), repaired=new Map();
      if (source.assets.length && (!Array.isArray(rows) || !rows.length || rows.length>96)) needReview();
      if (rows!==undefined && !Array.isArray(rows)) needReview();
      for (const row of rows||[]) {
        if (!session.compared?.has(row?.asset) || choices.has(row.asset) ||
            Object.keys(row).some(k=>!['asset','photoTreatment'].includes(k)) ||
            !['auto','original'].includes(row.photoTreatment)) needReview();
        choices.set(row.asset,row.photoTreatment);
      }
      if (args.repairId!==undefined || (selection.flyerPhotoProcessing==='repair' && source.assets.length)) {
        if (selection.flyerPhotoProcessing!=='repair' || !session.repairId || args.repairId!==session.repairId)
          invalid('请在本次彩页修复模式下发起修复并逐张确认副本。','REPAIR_APPROVAL_REQUIRED');
        const repair=await readRepair(rootDir,args.repairId,source.digest,'flyer:'+args.outputId);
        if (!repair.approved) invalid('请先在工作台详情彩页逐张对比确认修复副本。','REPAIR_APPROVAL_REQUIRED');
        for (const job of repair.jobs) {
          if (!choices.has(job.asset) || source.assets.find(a=>a.id===job.asset)?.digest!==job.sourceDigest) needReview();
          repaired.set(job.asset,job);
        }
        if (sessions.get(args.sourceId)!==session || session.expires<=Date.now() ||
            snapshot(rootDir,dir,target(args),args.outputId).digest!==session.digest) stale();
      }
      const review=new Map();
      for (const a of source.assets) {
        if (!choices.has(a.id)) continue;
        const candidate=repaired.get(a.id);
        const entry={treatment:choices.get(a.id),digest:a.digest,repaired:!!candidate,
          bytes:candidate?.bytes || assetBytes(source,a)};
        for (const name of a.names) review.set(name,entry);
      }
      options[flyerPhotoReview]=review;
      sessions.delete(args.sourceId);
      return {selected:[...choices.keys()],approvedRepairs:[...repaired.keys()],skipped:source.skipped};
    } finally { session.busy=false; }
  }
  return {call,forRun};
}
