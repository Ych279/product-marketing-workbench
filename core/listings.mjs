import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import { outputId, requireOutputRoot } from './config.mjs';
import { inspectListingSource, inspectVisualSource, renderListingMedia } from './listing-media.mjs';
import { listingIssues, normalizeListingFields } from './listing-fields.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const stale = () => Object.assign(new Error('草稿已变更或不在当前目录，请刷新后核对。'), {status:409});
export const platformName = platform => {
  if (!['jd','pdd'].includes(platform)) throw new Error('请选择京东或拼多多。');
  return platform === 'jd' ? '京东' : '拼多多';
};
export function target(rootDir, id) {
  const root = requireOutputRoot({rootDir});
  if (!id || id !== outputId(rootDir,root)) throw new Error('默认输出目录已变更，请刷新工作台后重试。');
  return root;
}

// Studio edits drafts. MCP can create new ones, never edit prices or publish.
function ledger(rootDir, scope, write, action) {
  target(rootDir,scope);
  const dir = path.join(rootDir,'data');
  const file = path.join(dir,'listings.db');
  if (write && !fs.existsSync(dir)) fs.mkdirSync(dir);
  if (!fs.existsSync(dir) && !write) return;
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('上架草稿目录无效。');
  for (const suffix of ['', '-wal','-shm','-journal']) {
    const stat = fs.lstatSync(file+suffix,{throwIfNoEntry:false});
    if (stat && (!stat.isFile() || stat.nlink!==1)) throw new Error('上架记录不能使用链接。');
  }
  if (!write && !fs.existsSync(file)) return;
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const db = new DatabaseSync(file,{readOnly:!write});
  try {
    db.exec('PRAGMA busy_timeout=2500; PRAGMA trusted_schema=OFF');
    if (write) db.exec('CREATE TABLE IF NOT EXISTS entries (id TEXT PRIMARY KEY, scope TEXT, kind TEXT, ver INTEGER, updated INTEGER, body TEXT)');
    return action(db);
  } finally { db.close(); }
}
function insert(rootDir, scope, kind, item) {
  const row = {...item, id:randomUUID(), outputId:scope, version:1, updated:Date.now()};
  ledger(rootDir,scope,true,db=>{
    db.prepare("DELETE FROM entries WHERE kind='task' AND updated<?").run(Date.now()-900000);
    db.prepare('INSERT INTO entries VALUES (?,?,?,?,?,?)').run(row.id,scope,kind,1,row.updated,JSON.stringify(row));
  });
  return row;
}
function load(rootDir, scope, id, kind) {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw stale();
  const result = ledger(rootDir,scope,false,db=>db.prepare('SELECT body FROM entries WHERE scope=? AND id=? AND kind=?').get(scope,id,kind));
  if (!result) throw stale();
  const item = JSON.parse(result.body);
  if(item.outputId!==scope || item.id!==id) throw stale();
  return item;
}
export function listDrafts(rootDir,scope) {
  return ledger(rootDir,scope,false,db=>db.prepare("SELECT body FROM entries WHERE scope=? AND kind='draft' ORDER BY updated DESC").all(scope)
    .map(({body})=>{
      const {id,version,sku,platform,mode,updated,fields,status,visual,redesigned,parentId} = JSON.parse(body);
      return {id,version,sku,platform,mode,updated,title:fields.title,status,visual,redesigned,parentId};
    })) || [];
}
export function readDraft(rootDir,{id,outputId:scope,version}) {
  const row = load(rootDir,scope,id,'draft');
  if (version !== undefined && row.version!==Number(version)) throw stale();
  return row;
}
export function hasParentDraft(rootDir,row) {
  return !!row.parentId && !!ledger(rootDir,row.outputId,false,db=>db.prepare(
    "SELECT 1 FROM entries WHERE scope=? AND kind='draft' AND id=?"
  ).get(row.outputId,row.parentId));
}
// Remove only the exact revision seen by the author. Assets and later
// redesigns stand on their own and must not be removed or rewritten.
export function deleteDraft(rootDir,row) {
  if (row.status!=='draft') throw new Error('已登记的商品只能查看。');
  const removed = ledger(rootDir,row.outputId,true,db=>db.prepare(
    "DELETE FROM entries WHERE scope=? AND kind='draft' AND id=? AND ver=? AND body=?"
  ).run(row.outputId,row.id,row.version,JSON.stringify(row)));
  if (removed.changes!==1) throw stale();
}
export function saveEdit(rootDir,row,changes) {
  const next = {...row,...changes,version:row.version+1,updated:Date.now()};
  const saved = ledger(rootDir,row.outputId,true,db=>db.prepare(
    "UPDATE entries SET body=?,ver=?,updated=? WHERE scope=? AND kind='draft' AND id=? AND ver=?"
  ).run(JSON.stringify(next),next.version,next.updated,row.outputId,row.id,row.version));
  if (!saved.changes) throw stale();
  return next;
}
export function issueTask(rootDir,{sku,platform,outputId:scope,fingerprint,brief,visual,sceneBudget,redesign}) {
  const {id} = insert(rootDir,scope,'task',{sku,platform,fingerprint,brief,visual,sceneBudget,redesign});
  if(visual) return {taskId:id,instruction:'请用工作台 MCP 的 AI 商品视觉策划'+(redesign?'只重新设计指定的一屏':'设计'+platformName(platform)+'主图和详情页并准备商品信息')+'。先查 workbench_status，再调用 workbench_inspect_listing，传 taskId "'+id+'" 和 outputId "'+scope+'"。按返回的要求调用 workbench_prepare_listing。若返回 awaiting_scenes，请使用自己的生图工具按任务生成空背景、逐张核对，再按指引交回。禁止发送产品图或重绘商品。不要登录店铺或发布。'};
  return {taskId:id, instruction:'请用工作台 MCP 创建'+platformName(platform)+'上架草稿。先查 workbench_status，核对输出目录后调用 workbench_inspect_listing，传 taskId "'+id+'" 和 outputId "'+scope+'"。按资料填写商品字段、编排主图和详情，再调用 workbench_prepare_listing。不要替我登录、操作店铺或发布。'};
}
export function getTask(rootDir,{taskId,outputId:scope}) {
  const task = load(rootDir,scope,taskId,'task');
  if (Date.now()-task.updated>900000) throw new Error('外部 AI 任务已过期，请重新生成。');
  return task;
}

function parentDraft(rootDir,{sku,platform,outputId,redesign:r}) {
  if (!r || !Number.isInteger(r.version) || !Number.isInteger(r.index) || !['main','detail'].includes(r.kind)) throw stale();
  const row=readDraft(rootDir,{outputId,id:r.id,version:r.version});
  if(row.status!=='draft'||!row.plan?.visual?.[r.kind]?.[r.index] || row.sku!==sku || row.platform!==platform)
    throw new Error('请在对应商品的未提交草稿内选择可重做的画面，技术参数由原资料生成。');
  if(row.locks?.includes(r.kind+':'+r.index)) throw new Error('本屏已锁定，请先解锁。');
  return row;
}

export async function inspect(rootDir,{sku,platform,outputId:scope,fingerprint,visual=false,sceneBudget=0,redesign,renderMode},mode) {
  target(rootDir,scope);
  platformName(platform);
  if (typeof sku!=='string' || !sku.trim() || sku.length>120 || /^\.{1,2}$|[\\/:*?"<>|\x00-\x1f]|^studio-demo$/i.test(sku)) {
    throw new Error('请选择已建档的正式产品或套装。');
  }
  if(typeof visual!=='boolean' || !Number.isInteger(sceneBudget) || sceneBudget<0 || sceneBudget>6 || (!visual && (sceneBudget || redesign)))
    throw new Error('请核对视觉策划选项和生图数量。');
  let parent;
  if(redesign) {
    parent=parentDraft(rootDir,{sku,platform,outputId:scope,redesign});
    const {id,version,kind,index}=redesign;
    redesign={id,version,kind,index};
    renderMode=parent.renderMode || parent.mode;
    fingerprint=parent.fingerprint;
    sceneBudget=kind==='main'&&index===4?0:Math.min(1,sceneBudget);
  }
  const source = await (visual?inspectVisualSource:inspectListingSource)({rootDir,sku,platform,mode:renderMode||mode});
  if(visual) source.context.visual.sceneBudget=sceneBudget;
  if(parent) {
    const {kind,index}=redesign;
    const elsewhere=parent.plan.visual.detail.filter((_,i)=>i!==index).flatMap(s=>s.images);
    const requiredDevices=kind==='detail'?source.context.visual.devices.filter(d=>
      !source.context.images.some(p=>p.device===d.id && elsewhere.includes(p.id))).map(d=>d.id):[];
    source.context.visual.target={kind,index,current:parent.plan.visual[kind][index],
      requiredDevices,
      otherTitles:['main','detail'].flatMap(k=>parent.plan.visual[k].map((s,i)=>k===kind&&index===i?'':s.title)).filter(Boolean)};
  }
  if (fingerprint!==undefined && fingerprint!==source.fingerprint) throw new Error('商品资料或出图设置已变化，请重新准备商品。');
  return {sku,platform,outputId:scope,mode,visual,sceneBudget,redesign,renderMode:renderMode||mode,
    fingerprint:source.fingerprint,context:source.context,excluded:source.excluded};
}

function inside(base,file) {
  const rel = path.relative(base,file);
  return rel && !path.isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+path.sep);
}
function checkedFile(root,outDir,kind,file,sha256) {
  const folder = kind==='main'?'main':kind==='scene'?'scenes':'slices';
  if (!inside(fs.realpathSync(root),outDir) || !inside(fs.realpathSync(root),fs.realpathSync(outDir)) ||
      path.dirname(file)!==path.join(outDir,folder) || !/^[a-z0-9_-]+\.(?:jpe?g|png)$/i.test(path.basename(file)) ||
      !fs.lstatSync(path.dirname(file)).isDirectory()) throw new Error('组图不在当前成品目录中。');
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink!==1 || !stat.size || stat.size>32*1024*1024) throw new Error('图片文件无效或过大。');
  const bytes = fs.readFileSync(file);
  const digest = hash(bytes);
  if (sha256!==undefined && digest!==sha256) throw new Error('成品图片已被替换，请重新生成并复核。');
  return {bytes,sha256:digest};
}
export function draftImage(rootDir,row,kind,index) {
  if (!['main','detail'].includes(kind) || !Number.isInteger(index) || !Object.hasOwn(row[kind],index)) throw stale();
  const {path:file,sha256} = row[kind][index];
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw stale();
  return checkedFile(target(rootDir,row.outputId),row.outDir,kind,file,sha256).bytes;
}
export function issues(rootDir,row) {
  const {errors,warnings} = listingIssues(row.fields,row.platform,rootDir);
  return {errors,warnings:[...new Set([...row.warnings,...warnings])]};
}
// Keep only validated, re-encoded plates for subsequent edits. Their paths
// are local and cannot be chosen by a model or an API caller.
export function savedPlate(root,row,key) {
  const digest=row.plates?.[key];
  if (!/^[a-f0-9]{64}$/.test(digest)) throw stale();
  const file=path.join(row.outDir,'scenes',digest+'.jpg');
  return checkedFile(root,row.outDir,'scene',file,digest).bytes;
}
export async function makeDraft(rootDir,source,{fields,plan={},warnings=[],reuse=false},backgrounds={}) {
  const {sku,platform,mode,fingerprint,outputId:scope} = source;
  const r=source.redesign;
  const parent=r?parentDraft(rootDir,source):null;
  const clean = parent?parent.fields:normalizeListingFields(fields,platform);
  const base=target(rootDir,scope);
  const plates={...backgrounds};
  if(parent) {
    const changed=plan.screen;
    plan=structuredClone(parent.plan);
    plan.visual[r.kind][r.index]=changed;
    for(const key of Object.keys(parent.plates||{})) {
      if(reuse || key!==r.kind+':'+r.index) plates[key]=savedPlate(base,parent,key);
    }
  }
  if(source.visual && !plan.visual) throw new Error('未返回逐屏视觉策划方案。');
  const media = await renderListingMedia({rootDir,sku,platform,mode:source.renderMode||mode,plan,outputId:scope,fingerprint,plates});
  const root = target(rootDir,scope);
  if(parent) parentDraft(rootDir,source);
  const manifest = kind=>{
    if (!media[kind]?.length) throw new Error('缺少主图或详情切片，请检查电商出图工作流。');
    const files=media[kind].map((file,position)=>({path:file,position,sha256:checkedFile(root,media.outDir,kind,file).sha256}));
    if(!parent) return files;
    if(files.length!==parent[kind].length) throw new Error('切片数量变化，无法保证仅改一屏。原稿已保留。');
    return parent[kind].map(({position,sha256},i)=>{
      const next=files[position];
      if(kind===r.kind && position===r.index) {
        if (next.sha256===sha256) throw new Error('新图与原图相同，请更换卖点、场景或取景。');
        return next;
      }
      const original=draftImage(rootDir,parent,kind,i);
      if (next.sha256!==sha256) {
        // Subpixel rounding can change a slice by one row after a height
        // change above it. Preserve the exact previously approved bytes.
        const file=path.join(path.dirname(next.path),'kept-'+path.basename(next.path));
        fs.writeFileSync(file,original,{flag:'wx'});
        return {position,path:file,sha256:checkedFile(root,media.outDir,kind,file,sha256).sha256};
      }
      return next;
    });
  };
  const row = {sku,platform,mode,fingerprint,fields:clean,status:'draft',plan,
    outDir:media.outDir,preset:media.preset,template:media.template,main:manifest('main'),detail:manifest('detail'),
    warnings:[...warnings,...(media.warnings||[])]};
  if(source.visual) {
    row.visual=true;
    row.renderMode=source.renderMode||mode;
    row.locks=parent?.locks||[];
    if(parent) { row.parentId=parent.id;row.redesigned={kind:r.kind,index:r.index}; }
    row.plates={};
    if(Object.keys(plates).length) {
      const folder=path.join(media.outDir,'scenes');
      fs.mkdirSync(folder);
      for(const [key,bytes] of Object.entries(plates)) {
        const digest=hash(bytes);
        if(!Object.values(row.plates).includes(digest)) fs.writeFileSync(path.join(folder,digest+'.jpg'),bytes,{flag:'wx'});
        row.plates[key]=digest;
      }
      row.warnings.push('逐张检查 AI 空场景，确认无人、无额外商品或文字，支撑面与设备位置吻合。');
    }
  }
  issues(rootDir,row);
  return insert(rootDir,scope,'draft',row);
}
