import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { reserveOutputDir } from '../output.mjs';
import { createListingAI } from './listing-ai.mjs';
import { sceneApproval } from '../visual-scenes.mjs';
import { visualInstructions } from '../visual-plan.mjs';
import { isAiConfigured } from '../ai.mjs';
import { createListingBrowser } from './listing-browser.mjs';
import { normalizeListingFields, sensitiveListingText } from '../listing-fields.mjs';
import { loadWorkbenchConfig } from '../config.mjs';
import { deleteDraft, draftImage, hasParentDraft, inspect, issueTask, issues, listDrafts, makeDraft, platformName, readDraft, saveEdit, savedPlate, target } from '../listings.mjs';

function briefFor(rootDir,value='') {
  if (typeof value!=='string' || value.length>800 || sensitiveListingText(value,loadWorkbenchConfig(rootDir).config,true)) {
    throw new Error('请把上架要求限制在 800 字内，移除路径、敏感信息和商业数据。');
  }
  return value.trim();
}
function reorder(assets,order) {
  if (!Array.isArray(order) || assets.length!==order.length || new Set(order).size!==order.length ||
      !order.every(i=>Number.isInteger(i) && Object.hasOwn(assets,i))) throw new Error('请保留全部组图，按需调整顺序。');
  return order.map(i=>assets[i]);
}
function fromData({context:c}) {
  const names = c.variants?.length ? c.variants : [c.model || c.name || '默认规格'];
  return {fields:{title:c.name,brand:c.brand,model:c.model,category:c.category,description:c.description,
    attributes:c.attributes,skus:names.map(name=>({name}))}};
}
export function createListingApi(rootDir,{fetchImpl,browser=createListingBrowser(),products=()=>[]}={}) {
  const ai = createListingAI({rootDir,fetchImpl});
  const scenes=sceneApproval(rootDir,fetchImpl);
  const approvals = new Map();
  let handoff, working=false;
  const show = row=>({...row,...issues(rootDir,row),main:row.main.length,detail:row.detail.length,
    ...(row.parentId && !hasParentDraft(rootDir,row) ? {parentId:undefined} : {}),
    ...(row.visual?{positions:{main:row.main.map(f=>f.position),detail:row.detail.map(f=>f.position)}}:{})});
  const current = body=>{
    if (!Number.isInteger(body.version)) throw new Error('请刷新草稿。');
    return readDraft(rootDir,body);
  };
  async function check(row) {
    if (row.status!=='draft') throw new Error('已登记的商品不能重复发送。');
    const {errors} = issues(rootDir,row);
    if (errors.length) throw new Error(errors.join(' '));
    await inspect(rootDir,row,row.mode);
    for (const kind of ['main','detail']) {
      if (!row[kind].length) throw new Error('商品图片不完整。');
      row[kind].forEach((_,i)=>draftImage(rootDir,row,kind,i));
    }
    current(row);
  }
  async function merchant(action,body) {
    if (working) throw new Error('正在操作商家窗口，请稍候。');
    working = true;
    try {
      const row = current(body);
      if (action==='open') {
        handoff = null;
        await check(row);
        const result = await browser.open(row.platform);
        current(row);
        handoff={token:randomUUID(),outputId:row.outputId,id:row.id,version:row.version,until:Date.now()+15*60000};
        return {...result,token:handoff.token};
      }
      const ticket = handoff;
      if (body.confirmed!==true || !ticket || ticket.token!==body.token || ticket.id!==row.id ||
          ticket.version!==row.version || ticket.outputId!==row.outputId || Date.now()>ticket.until) {
        throw new Error('请重新打开商家后台，核对店铺及本次图片上传。');
      }
      handoff = null;
      await check(row);
      const {platform,fields,main,detail} = row;
      const result = await browser.fill({platform,fields,main,detail});
      return {filled:result.filled,skipped:result.skipped,message:result.message,status:'awaiting_user'};
    } finally { working=false; }
  }
  async function handle(method,action,body) {
    if (!body || Array.isArray(body) || typeof body!=='object') throw new Error('请求无效。');
    target(rootDir,body.outputId);
    if (method==='GET') {
      if (action==='list') return {drafts:listDrafts(rootDir,body.outputId),products:products().filter(p=>p.id!=='studio-demo' && p.productMode!=='series').map(({id,title})=>({id,title}))};
      if (action==='draft') return show(readDraft(rootDir,body));
      if (action==='plate') {
        const row=readDraft(rootDir,body);
        if (!['main','detail'].includes(body.kind)|| !/^\d$/.test(body.index) ||
            row.plan?.visual?.[body.kind]?.[body.index]?.scene!=='generate') throw new Error('该画面没有生成的背景。');
        return {image:savedPlate(target(rootDir,body.outputId),row,body.kind+':'+body.index),mime:'image/jpeg'};
      }
      if (action==='image') {
        const row = readDraft(rootDir,body);
        const image = draftImage(rootDir,row,body.kind,Number(body.index));
        return {image,mime:image[0]===0xff?'image/jpeg':'image/png'};
      }
    }
    if (method!=='POST') throw new Error('不支持此操作。');
    if (action==='delete') {
      if (working) throw new Error('请等本次填表结束后再删除草稿。');
      if (body.confirmed!==true) throw new Error('请先确认删除这份本机草稿。');
      const row=current(body);
      deleteDraft(rootDir,row);
      if (handoff?.id===row.id) handoff=null;
      return {deleted:row.id};
    }
    if (action==='export') {
      const row=current(body);
      const root=target(rootDir,row.outputId);
      const folder=reserveOutputDir(root,'上架图片/'+platformName(row.platform)+'-'+row.sku+'-v'+row.version);
      for (const kind of ['main','detail']) {
        const group=path.join(folder,kind==='main'?'主图':'详情');
        fs.mkdirSync(group);
        row[kind].forEach((file,i)=>{
          const image=draftImage(rootDir,row,kind,i);
          fs.writeFileSync(path.join(group,String(i+1).padStart(3,'0')+path.extname(file.path)),image,{flag:'wx'});
        });
      }
      return {folder};
    }
    if (action==='open' || action==='fill') return merchant(action,body);
    if (action==='save' || action==='record' || action==='lock') {
      if (working) throw new Error('请等本次填表结束后再修改。');
      const row = current(body);
      if (row.status!=='draft') throw new Error('已登记的商品只能查看。');
      if(action==='lock') {
        const {kind,index}=body;
        if (!['main','detail'].includes(kind)||!Number.isInteger(index)||!row.plan?.visual?.[kind]?.[index])
          throw new Error('请选择可锁定的画面。');
        const key=kind+':'+index,locks=new Set(row.locks||[]);
        if(locks.has(key)) locks.delete(key);else locks.add(key);
        return show(saveEdit(rootDir,row,{locks:[...locks]}));
      }
      if (action==='record') {
        if (body.confirmed!==true || typeof body.goodsId!=='string' || !/^\d{1,32}$/.test(body.goodsId)) {
          throw new Error('请在平台核对后填写数字商品编号。');
        }
        return show(saveEdit(rootDir,row,{status:'recorded',goodsId:body.goodsId}));
      }
      const fields = normalizeListingFields(body.fields,row.platform);
      const main = reorder(row.main,body.main), detail = reorder(row.detail,body.detail);
      if (row.visual && (main[0].position!==0 || main.at(-1).position!==4 ||
          detail.some((v,i)=>(i>=row.plan.visual.detail.length || v.position>=row.plan.visual.detail.length) && i!==v.position)))
        throw new Error('请保留首图、白底图和末尾参数表的位置。');
      issues(rootDir,{...row,fields});
      return show(saveEdit(rootDir,row,{fields,main,detail}));
    }
    if (action==='scenes') {
      const stage=await scenes.generate(body,s=>inspect(rootDir,s,'studio'));
      const row=await makeDraft(rootDir,stage.source,stage.choice,stage.backgrounds);
      return show(row);
    }
    if (!['preview','generate','task','local'].includes(action)) throw new Error('没有此上架操作。');
    const {outputId,sku,platform,visual=false,sceneBudget=0,redesign} = body;
    const brief = briefFor(rootDir,body.brief);
    const mode = action==='task' || (action==='preview' && body.mode==='mcp') ? 'mcp':'studio';
    if(action==='local' && (visual || redesign)) throw new Error('智能视觉策划请选择内置或外部 AI。');
    const source = await inspect(rootDir,{outputId,sku,platform,visual,sceneBudget,redesign},mode);
    if (source.sceneBudget && mode==='studio' && !isAiConfigured(loadWorkbenchConfig(rootDir).config.ai?.image))
      throw new Error('请先在内置 AI 设置中填写场景生图模型，或选择不生成新场景。');
    const {context,fingerprint} = source;
    if (action==='local') return show(await makeDraft(rootDir,source,fromData(source)));
    if (mode==='mcp') {
      const binding=JSON.stringify([outputId,sku,platform,fingerprint,brief,context,source.redesign]);
      if (action==='preview') {
        const token=randomUUID();
        if (approvals.size>=20) approvals.delete(approvals.keys().next().value);
        approvals.set(token,{binding,until:Date.now()+300000});
        return {token,model:'外部 AI（MCP）',
          instructions:'复制的指令包含任务编号和输出目录编号。客户端调用上架工具后才能读取下方文字和图片编号，不会收到原图。'+
            (visual?'\n'+visualInstructions(platform,!!redesign,source.sceneBudget):''),
          prompt:JSON.stringify({platform:platformName(platform),brief,context},null,2)};
      }
      const approval=approvals.get(body.token);
      approvals.delete(body.token);
      if (body.confirmed!==true || !approval || Date.now()>approval.until || binding!==approval.binding) throw new Error('上架资料或要求有变化，或预览已失效，请重新核对。');
      return issueTask(rootDir,{...source,brief});
    }
    const params = {outputId,context,fingerprint,brief,platform,redesign:source.redesign};
    if (action==='preview') return ai.preview(params);
    if (body.confirmed!==true) throw new Error('请先确认本次发送内容。');
    const choice = await ai.generate({...params,token:body.token,confirmed:true,reuseText:body.reuseText});
    if(visual) {
      await inspect(rootDir,source,mode);
      const preview=scenes.preview(source,choice);
      if(preview) return preview;
    }
    return show(await makeDraft(rootDir,source,choice));
  }
  return {handle,close:()=>{ai.clear();scenes.clear();return Promise.resolve(browser.close()).catch(()=>{});}};
}
