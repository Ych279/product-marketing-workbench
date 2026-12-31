// Resolve only registered products. Both AI entry points use the same public
// facts and opaque image IDs. Neither a model nor a draft supplies a path.
import fs from 'node:fs';
import path from 'node:path';
import { loadWorkbenchConfig, outputId, requireOutputRoot, resolveProductsRoot } from './config.mjs';
import { loadWorkflowDefinition, listWorkflowTemplates } from './registry.mjs';
import { compileVisual, visualInputs, measureVisuals } from './visual-plan.mjs';
import { sensitiveListingText, validateVisualPlan } from './listing-fields.mjs';
import { runWorkflow } from './runner.mjs';
import { revision } from './studio/review.mjs';
import { caption, fileBytes, scanSource } from './mcp/design-source.mjs';
import { listingComposition, listingScreens, loadRulesPack, resolveRenderOptions, runAssetCheck, runComplianceCheck } from '../workflows/pdp-generator/steps.mjs';
import { resolveThemeDir, specForWorkflow } from '../workflows/pdp-generator/renderer.mjs';
import { normalizeComposition } from '../workflows/ecommerce-detail/composition.mjs';
import { buildDesignPlan } from '../workflows/ecommerce-detail/design-cards.mjs';
import { safeDesignLabel } from '../workflows/ecommerce-detail/design-facts.mjs';
import { getSpecGroups } from '../workflows/ecommerce-detail/specifications.mjs';
import { variantsFor } from '../workflows/ecommerce-detail/variants.mjs';
import { sceneFilePattern } from '../workflows/ecommerce-detail/scene-plan.mjs';

const workflowId = 'ecommerce-detail';
const categories = {speaker:'音箱',mic:'话筒',amp:'功放',display:'显示屏',kit:'组合套装',other:''};
function fail(message,code='INVALID_LISTING_MEDIA') {
  throw Object.assign(new Error(message), {code,status:code==='LISTING_STALE'?409:400});
}

function publicText(value,config={},limit=90) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length>limit) return '';
  const s=value.trim().normalize('NFKC');
  if (!safeDesignLabel(s) || !caption(s) || sensitiveListingText(value,config) ||
      /(?:[\\/](?:[^/\s]+[\\/])|\.(?:ya?ml|json|env)\b|\p{Default_Ignorable_Code_Point})/iu.test(s)) return '';
  return value.trim();
}

function describe(source,saved,config) {
  const {spec,assets,category,model,facts}=source;
  const hero=spec.sections.find(s=>s?.type==='hero');
  const isKit=category==='kit';
  const read=(text,limit)=>publicText(text,config,limit);
  const attributes=[];
  for (const {id,...fact} of facts) {
    const row=getSpecGroups({category,specs:[fact]})[0]?.rows[0];
    if (!row) continue;
    const label=fact.model && (isKit || fact.model!==model) ? fact.model+' · '+row.label : row.label;
    const name=read(label,80), value=read(row.value,300);
    if (name && value) attributes.push({name,value});
    if (attributes.length===48) break;
  }
  const variants=variantsFor(spec.variants,workflowId)?.rows.map(row=>read(row[0])) || [];
  if (variants.includes('')) fail('请核对可公开的规格名称。');
  const textFact=pattern=>attributes.find(({name})=>pattern.test(name))?.value || '';
  const images=assets.map(({id,name,file,width,height})=>{
    const role = hero?.image && [file,name].includes(hero.image) ? '首屏产品图' :
      /白底/.test(name) ? '白底' : /正面|整机|主视图|front|hero/i.test(name) ? '正面' :
      /背面|后视图|back|rear/i.test(name) ? '背面' : /接口|特写|细节|detail/i.test(name) ? '细节' :
      /侧面|侧视图/.test(name) ? '侧面' : '产品图';
    return {id,role,width,height};
  });
  return {
    name:(isKit && read(saved?.main[0]?.title)) || read(spec.meta?.title) || read(hero?.title) ||
      textFact(/^(产品名称|品名|名称)$/) || read(source.title),
    brand:read(spec.meta?.brand) || textFact(/^(产品品牌|品牌|brand)$/i),
    // The kit importer assigns an internal directory key, not a manufacturer model.
    model:isKit && /组合-[a-f0-9]{8}$/i.test(model) ? '' : read(model),category:categories[category],
    description:read(hero?.description,500) || read(spec.meta?.description,500),
    attributes,variants,images,isKit,hasSavedLayout:!!saved,
  };
}

function loadSource({rootDir,sku,mode,platform}) {
  const outRoot=requireOutputRoot({rootDir});
  if (!['mcp','studio'].includes(mode) || !['jd','pdd'].includes(platform)) fail('请选择京东或拼多多及 AI 方式。');
  if (typeof sku!=='string' || !sku || sku!==sku.trim() || /[\\/:*?"<>|\p{Cc}]|[. ]$/u.test(sku) || /^studio-demo$/i.test(sku)) {
    fail('请先选择已建档的自有型号或已保存的套装。');
  }
  const dir=path.join(resolveProductsRoot(rootDir),sku);
  const source=scanSource(rootDir,dir,{},{boundOnly:true});
  if (!source.existing || source.needsModel || !source.assets.length) {
    fail('请核对型号，并为该产品提供可用的 JPG、PNG 或 WebP 产品图。');
  }
  const saved=source.spec.ecommerce?.enabled ? normalizeComposition(source.spec.ecommerce) : null;
  const {config}=loadWorkbenchConfig(rootDir);
  const context=describe(source,saved,config);
  if (context.isKit && !saved) fail('请在电商详情页保存套装及其设备选图，避免混用不同设备图片。');
  const choice=(mode==='mcp' && config.mcpDesigns?.[workflowId]) || config.renderDefaults?.[workflowId];
  const preset=platform+'-mobile';
  const templates=listWorkflowTemplates(rootDir,workflowId);
  const selected=templates.find(t=>t.id===choice?.template);
  // A previously selected kit is not a single-product style. Resolve the
  // platform's single template for this draft only, preserving Logo settings.
  const kitMismatch=!context.isKit && selected?.layout.startsWith('kit-');
  const kitDefault = context.isKit && !choice?.template && !choice?.preset && !source.spec.template &&
    templates.find(t=>t.layout===(platform==='jd'?'kit-studio':'kit-light'));
  const options={
    dir,quiet:true,preset,format:'jpg',outRoot,template:kitMismatch ? undefined : choice?.template || kitDefault?.id,
    logo:choice?.logo,logoPosition:choice?.logoPosition,logoSize:choice?.logoSize,imageFit:choice?.imageFit,
    theme:!kitMismatch && choice?.preset===preset ? choice.options?.theme : undefined,
  };
  const workflow=loadWorkflowDefinition(rootDir,workflowId);
  const steps=workflow.steps?.filter(s=>s.enabled!==false).map(s=>s.id) || [];
  const qa=[steps.indexOf('qa-assets'),steps.indexOf('qa-compliance')];
  const html=steps.indexOf('render-html');
  if (workflow.id!==workflowId || !workflow.enabled || workflow.status!=='active' ||
      steps[0]!=='load-spec' || Math.min(...qa)<1 || html<=Math.max(...qa) ||
      steps.indexOf('export-images')<=html || new Set(steps).size!==steps.length) {
    fail('请启用电商详情页的产品读取、素材和合规检查、网页渲染及图片导出步骤，并核对顺序。');
  }
  const render=resolveRenderOptions(rootDir,workflow,source.spec,options);
  const rules=loadRulesPack(rootDir,workflow.steps.find(s=>s.id==='load-spec')?.rulesFile);
  const pack=config.activePack || 'audio-hifi';
  if (!/^[\w-]+$/.test(pack)) fail('行业规则包名称无效。');
  const theme=resolveThemeDir(rootDir,pack);
  const style=[path.join(theme,'base.css'),path.join(theme,render.theme+'.css'),render.template.cssPath]
    .filter(Boolean).map(file=>revision(fs.readFileSync(file)));
  // scanSource already fingerprints candidate products. Check references
  // not in its gallery separately, including approved background plates.
  const base={source,context,saved,render,options,rules,config,kitMismatch};
  const original=compose(base,{});
  const extra=checkPlan(rootDir,base,original);
  const fingerprint=revision(JSON.stringify([mode,platform,sku,context,source.digest,extra,workflow,render,rules,style,outRoot]));
  return {...base,fingerprint};
}

export function inspectListingSource(args) {
  const {context,fingerprint}=loadSource(args);
  return {context,fingerprint};
}

async function inspectedVisual(data) {
  const inputs=visualInputs(data,(s,max)=>publicText(s,data.config,max));
  await measureVisuals(data.source,inputs.context);
  return inputs;
}

export async function inspectVisualSource(args) {
  const data=loadSource(args);
  const {context}=await inspectedVisual(data);
  return {context,fingerprint:data.fingerprint,excluded:data.source.assets.map(a=>a.digest)};
}

function checkPlan(rootDir,{source,rules},composition) {
  const inputs=new Set();
  const spec=specForWorkflow({...source.spec,ecommerce:composition},workflowId,source.dir,inputs);
  const assets=runAssetCheck(spec,source.dir,inputs);
  if (assets.errors.length) fail('选用画面的图片或参数表有缺失，请先完成电商详情页质检。');
  const qa=runComplianceCheck(spec,source.dir,rules,rootDir);
  if (qa.sampleNotice || qa.errors.length) fail('请移除演示内容并通过合规检查后再上架。');
  const known=new Set(source.assets.map(a=>a.file));
  const extra=[];
  for (const file of inputs) {
    const rel=path.relative(source.dir,file).replaceAll('\\','/');
    if (known.has(rel)) continue;
    if (!source.tables.includes(rel) && !sceneFilePattern.test(path.basename(rel))) {
      fail('画面引用了不在本款产品图库或绑定表格中的文件，请核对素材。');
    }
    extra.push([rel,revision(fileBytes(source.dir,rel,32*1024**2))]);
  }
  return extra;
}

function choosePhotos(cards,ids,source,main) {
  if (ids===undefined) return cards;
  if (!Array.isArray(ids) || !ids.length || ids.length>8 || new Set(ids).size!==ids.length) {
    fail('每组请选择 1 至 8 张不同的当前产品图片。');
  }
  const priority=ids.map(id=>{
    const selected=source.assets.find(a=>a.id===id);
    if (!selected) fail('请选择当前产品提供的图片编号。');
    return selected;
  });
  const editable=cards.filter((c,i)=>c.scene!=='white' && c.type!=='section' &&
    c.items.length===1 && !c.items[0].crop && !(c.type==='raw' && (main && i===4 || /白底/.test(c.items[0].image))));
  const ranked=new Set(priority.map(a=>a.file));
  const remaining=[...new Set(editable.map(c=>c.items[0].image).filter(image=>!ranked.has(image)))];
  const extras=[];
  priority.forEach((asset,index)=>{
    // Keep finished artwork intact and leave saved white cards, cropped
    // pictures, multi-photo arrangements and references to modules untouched.
    if (index<editable.length && (editable[index].type==='raw' || !/成图|海报|banner/i.test(asset.name))) {
      editable[index].items[0].image=asset.file;
    } else if (!cards.some(c=>c.items?.length===1 && c.items[0].image===asset.file)) {
      extras.push({type:'raw',items:[{image:asset.file}]});
    }
  });
  // A new cover should not leave a duplicate in the next position when a
  // different product view is available.
  for (const card of editable.slice(priority.length)) {
    if (!remaining.length) break;
    const next=remaining.shift();
    if (card.type==='raw' || !/成图|海报|banner/i.test(next)) card.items[0].image=next;
  }
  if (cards.length+extras.length>(main?20:40)) fail('可排列的画面不足，请减少优先选图。');
  return [...cards,...extras];
}

function compose({source,context,saved,render},plan) {
  if (!plan || typeof plan!=='object' || Array.isArray(plan) ||
      Object.keys(plan).some(k=>!['title','subtitle','main','detail','kitLayout'].includes(k))) fail('请检查上架组图字段。');
  if (plan.kitLayout!==undefined && (!['auto','focus','scene'].includes(plan.kitLayout) ||
      !context.isKit && plan.kitLayout!=='auto')) fail('只有套装可以切换组合版式。');
  for (const [key,limit] of [['title',16],['subtitle',32]]) {
    const copy=plan[key];
    if (copy==null || copy==='') continue;
    if (typeof copy!=='string' || copy.length>limit || !publicText(copy) ||
        context.isKit && /型号|[\p{N}×]|[一二三四五六七八九十两]+[台个件支套]/u.test(copy)) fail('请使用简短公开的画面文案，套装不写型号和数量。');
  }
  let layout=saved ? structuredClone(saved) : null;
  if (context.isKit) {
    if (plan.main!==undefined || plan.detail!==undefined) fail('套装按已保存的设备归属使用原图，请勿单独换图。');
    if (!layout.main.length) layout.main=structuredClone(layout.detail.filter(c=>c.type!=='section').slice(0,5));
    if (!layout.detail.length) layout.detail=structuredClone(layout.main.filter(c=>c.scene!=='white'));
    if (plan.kitLayout && plan.kitLayout!=='auto') {
      for (const card of [...layout.main,...layout.detail]) {
        if (['focus','scene'].includes(card.kitLayout)) card.kitLayout=plan.kitLayout;
      }
    }
  } else {
    if (!layout?.main.length || !layout?.detail.length) {
      const auto=buildDesignPlan({...source,hasLogo:!!render.logo,templateId:render.template.id,layout:render.template.layout},{target:'both',count:5});
      // A clean paper field avoids a visible rectangle around white studio photos.
      if (['ecom-clean-light','ecom-conversion'].includes(render.template.id)) {
        for (const card of [...auto.main,...auto.detail]) {
          if (['grid','free'].includes(card.type)) card.background='#ffffff';
        }
      }
      if (layout?.main.length) auto.main=layout.main;
      if (layout?.detail.length) auto.detail=layout.detail;
      if (layout?.size) auto.size=layout.size;
      layout=auto;
    }
    layout.main=choosePhotos(layout.main,plan.main,source,true);
    layout.detail=choosePhotos(layout.detail,plan.detail,source,false);
  }
  for (const lead of [layout.main[0],layout.detail[0]]) {
    if (!lead || lead.scene==='white' || lead.type==='raw' || lead.type==='section') continue;
    if (plan.title) lead.title=plan.title.trim();
    if (plan.subtitle) lead.subtitle=plan.subtitle.trim();
  }
  return normalizeComposition({...layout,target:'both'});
}

function exportedFiles(state) {
  const base=fs.realpathSync(state.outputRoot);
  const outDir=fs.realpathSync(state.outDir);
  const rel=path.relative(base,outDir);
  if (!rel || path.isAbsolute(rel) || rel==='..' || rel.startsWith('..'+path.sep)) fail('成品目录超出默认输出位置。');
  const main=[],detail=[];
  for (const {file} of state.sliceReport) {
    if (!/^(main|slices)\/[a-z0-9_-]+\.jpg$/i.test(file)) continue;
    const item=path.join(outDir,file);
    const info=fs.lstatSync(item);
    if (!info.isFile() || !info.size || info.nlink!==1 || path.relative(item,fs.realpathSync(item))) fail('上架图片已变化或含链接。');
    (file.startsWith('main/')?main:detail).push(item);
  }
  if (!main.length || main.length!==state.spec.ecommerce.main.length || !detail.length) fail('缺少主图或详情切片，请检查导出步骤。');
  return {main,detail,outDir};
}

export async function renderListingMedia(args) {
  const data=loadSource(args);
  const {rootDir,outputId:expected,fingerprint,plan={}}=args;
  const {options}=data;
  if (!expected || expected!==outputId(rootDir,options.outRoot)) fail('默认输出位置已变化，请重新生成。','OUTPUT_TARGET_MISMATCH');
  if (!fingerprint || fingerprint!==data.fingerprint) fail('产品资料或版式已变化，请重新预览。','LISTING_STALE');
  let composition,hints,notes=[];
  if (plan.visual) {
    const inputs=await inspectedVisual(data);
    const {visual}=validateVisualPlan(plan,inputs.context,rootDir);
    ({composition,hints,notes}=compileVisual(data,inputs,visual,args.platform));
    for (const kind of ['main','detail']) for (const [index,hint] of hints[kind].entries()) {
      if (hint.scene!=='generate') continue;
      const plate=args.plates?.[kind+':'+index];
      if (!Buffer.isBuffer(plate)) fail('本屏缺少生成的空场景，请重新核对生图任务。');
      hint.plate='data:image/jpeg;base64,'+plate.toString('base64');
    }
  } else composition=compose(data,plan);
  checkPlan(rootDir,data,composition);
  const {state}=await runWorkflow({rootDir,workflowId,options:{...options,[listingComposition]:composition,[listingScreens]:hints}});
  if (state.qa.errors.length || !state.outDir || state.spec.ecommerce?.target!=='both') fail('主图与详情页未通过质检或导出不完整。');
  if (outputId(rootDir,requireOutputRoot({rootDir}))!==expected || loadSource(args).fingerprint!==fingerprint) {
    fail('生成期间来源资料或设置有变化，请重新生成。','LISTING_STALE');
  }
  const files=exportedFiles(state);
  if (hints) {
    if (files.detail.length<hints.detail.length || hints.detail.some((_,i)=>
        !path.basename(files.detail[i]).endsWith('_shop-detail-'+String(i+1).padStart(2,'0')+'.jpg'))) {
      fail('视觉画面被分段，请检查平台切片高度，避免单屏被截断。');
    }
    notes.push('请在手机预览核对比例、落桌位置、清晰度、类目规则和商品实物。');
  }
  if (data.kitMismatch && !hints) notes.push('上次选择的是套装模板，本次单品草稿按平台使用「'+state.template.name+'」。');
  return {...files,warnings:[...notes,...state.qa.warnings],preset:state.presetName,template:state.template.id};
}
