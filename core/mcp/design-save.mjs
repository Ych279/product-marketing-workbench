import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as yaml from 'js-yaml';
import { resolveProductsRoot, requireOutputRoot } from '../config.mjs';
import { assertPersonalPath } from '../desktop-workspace.mjs';
import { outputParts } from '../output.mjs';
import { checkVersion, revision, writeEditedFile } from '../studio/review.mjs';
import { loadWorkflowDefinition } from '../registry.mjs';
import { prepareComposition, normalizeComposition } from '../../workflows/ecommerce-detail/composition.mjs';
import { loadRulesPack, runAssetCheck, runComplianceCheck } from '../../workflows/pdp-generator/steps.mjs';
import { assetBytes, invalid, safeFolder } from './design-source.mjs';

function usedFiles(plan) {
  const refs=new Set();
  const cards=[...(plan.target==='detail'?[]:plan.main),...(plan.target==='main'?[]:plan.detail)];
  for (const card of cards) {
    if(card.type==='section') continue;
    if(card.backgroundImage) refs.add(card.backgroundImage);
    for(const item of card.items) refs.add(item.image);
  }
  return refs;
}

export function destination(rootDir,source,request,newSku) {
  if(source.existing){
    if(newSku!==undefined) invalid('已建档产品请沿用原型号。');
    return request.sku ? {sku:request.sku.trim()} : {dir:source.dir};
  }
  let sku=newSku ?? (source.model || '电商组图-'+source.digest.slice(0,8));
  if(typeof sku!=='string'||sku.length>100||sku!==sku.trim()||/^[-.]|^studio-demo$/i.test(sku)||
    outputParts(sku).length!==1) invalid('请用 newSku 指定单个有效的新型号名称。');
  const parent=resolveProductsRoot(rootDir);
  if (source.members && newSku===undefined) {
    const base=sku;
    for (let n=2; n<=10000 && fs.lstatSync(path.join(parent,sku),{throwIfNoEntry:false}); n++) sku=base+'-'+n;
  }
  const folder=path.join(parent,sku);
  assertPersonalPath(rootDir,folder);
  if(fs.lstatSync(folder,{throwIfNoEntry:false})) invalid('该型号目录已存在，请换用 newSku 或直接按已有 sku 读取。','DESIGN_SKU_EXISTS');
  for (const dir of source.sourceDirs || [source.dir]) {
    const relative=path.relative(dir,folder);
    if (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..')
      invalid('产品库必须在原始素材目录以外。');
  }
  return {sku};
}

export function proposedSpec(source,plan) {
  if(source.existing){
    const existing=source.spec.ecommerce;
    if(existing && plan.target!=='both'){
      const prior=normalizeComposition(existing);
      if(plan.target==='main') Object.assign(plan,{detail:prior.detail,specs:prior.specs,includeTable:prior.includeTable});
      else Object.assign(plan,{main:prior.main,size:prior.size});
    }
    return {...source.spec,ecommerce:plan};
  }
  const title=source.title || source.model || '产品展示';
  const first=plan.main[0]?.items?.[0]?.image || plan.detail[0]?.items?.[0]?.image;
  return {meta:{title,...(source.model?{model:source.model}:{})},sections:[{type:'hero',id:'cover',title,image:first}],ecommerce:plan};
}

// Re-run against the actual on-disk assets before replacing a spec. A preview
// may refer to in-memory workbook photos, but an export never can.
export function checkDesign(rootDir,dir,spec,staged) {
  const prepared=prepareComposition(spec,dir,undefined,staged);
  const workflow=loadWorkflowDefinition(rootDir,'ecommerce-detail');
  const rules=loadRulesPack(rootDir,workflow.steps.find(step=>step.id==='load-spec')?.rulesFile);
  const qa=runComplianceCheck(prepared,dir,rules,rootDir);
  if(qa.errors.length||qa.sampleNotice||qa.warnings.some(w=>w.includes('广告法敏感词')))
    invalid('请核对卖点文案和参数，移除敏感词、演示内容或无依据的描述。','DESIGN_QA');
  if(!staged?.size && runAssetCheck(prepared,dir).errors.length)
    invalid('引用模块中有图片或表格缺失，请先修正。','DESIGN_QA');
  return {mainCount:prepared.ecommerce.main.length,detailCount:prepared.ecommerce.target==='main'?0:prepared.sections.length,
    warnings:qa.warnings.length ? ['请在出图前核对工作台质检结果。'] : []};
}

function directory(dir) {
  if(!fs.existsSync(dir)) fs.mkdirSync(dir);
  safeFolder(dir);
}

export function saveDesign(rootDir,source,product,spec) {
  requireOutputRoot({rootDir});
  const parent=resolveProductsRoot(rootDir);
  const dir=source.existing ? source.dir : path.join(parent,product.sku);
  assertPersonalPath(rootDir,dir);
  const content=yaml.dump(spec,{lineWidth:120,noRefs:true});
  if(Buffer.byteLength(content)>2*1024*1024) invalid('组合方案过大，请精简后重试。');
  const created=[];
  let backupId;
  try {
    if(source.existing) {
      safeFolder(dir);
      checkVersion(source.specFile,source.revision);
    } else {
      fs.mkdirSync(parent,{recursive:true});
      safeFolder(parent);
      fs.mkdirSync(dir);
      created.push({dir});
    }
    const used=usedFiles(spec.ecommerce);
    for(const asset of source.assets){
      if(!used.has(asset.file) || (source.existing && !asset.bytes)) continue;
      const name=path.join(dir,asset.file);
      const folder=path.dirname(name);
      if(folder!==dir) {
        const made=!fs.existsSync(folder);
        directory(folder);
        if(made) created.push({dir:folder});
      }
      const bytes=assetBytes(source,asset);
      if(fs.existsSync(name)){
        const s=fs.lstatSync(name);
        if(!s.isFile()||s.nlink!==1||s.size!==bytes.length||revision(fs.readFileSync(name))!==asset.digest)
          invalid('同名图片已存在且内容不同，已停止保存。');
        continue;
      }
      fs.writeFileSync(name,bytes,{flag:'wx'});
      created.push({file:name});
    }
    checkDesign(rootDir,dir,spec);
    const file=path.join(dir,'spec.yaml');
    if(source.existing) {
      // Keep the exact pre-edit YAML locally, including comments and unrelated fields.
      const data=path.join(rootDir,'data');
      const backups=path.join(data,'ecommerce-backups');
      directory(data);
      directory(backups);
      backupId=randomUUID();
      checkVersion(file,source.revision);
      fs.copyFileSync(file,path.join(backups,backupId+'.yaml'),fs.constants.COPYFILE_EXCL);
      writeEditedFile(file,content,source.revision);
    } else fs.writeFileSync(file,content,{flag:'wx'});
    return {product,backupId,revision:revision(content)};
  } catch (error) {
    for(const entry of created.reverse()){
      try { if(entry.file) fs.unlinkSync(entry.file); else fs.rmdirSync(entry.dir); } catch {}
    }
    throw error;
  }
}
