import { randomUUID } from 'node:crypto';
import { isAiConfigured } from '../ai.mjs';
import { withLibrary, no, field, hash, stale, verifiedBytes, getDoc, sourcesFor } from '../../workflows/kb-manager/store.mjs';
import { fold, modelKey, hasIndex, indexProduct, rulesFor, remap, appendSuggestions } from '../../workflows/kb-manager/product-index.mjs';
import { suggestProducts } from '../../workflows/kb-manager/product-extract.mjs';

const pageSize = 20;
const empty = () => ({total:0,items:[]});
const filterNames = { conflict:'conflicts', pending:'pending', confirmed:'confirmed' };
function offset(o) {
  const n = Number(o ?? 0);
  if (!Number.isSafeInteger(n) || n < 0) no('起始位置无效。');
  return n;
}

function modelLabel(config) {
  let host;
  try { host = new URL(config.baseUrl).host; }
  catch { host = config?.provider === 'gemini' ? 'Gemini 原生' : ''; }
  return [config?.model,host].filter(Boolean).join(' · ');
}
function overview(db, {kbDir,outputRoot,config}) {
  const info = { ready: !!(kbDir && outputRoot), aiText: isAiConfigured(config.ai?.text),
    modelName: modelLabel(config.ai?.text), total: db?.prepare('SELECT count(*) n FROM docs').get().n ?? 0,
    processed:0, products:0, conflicts:0, pending:0, confirmed:0, unassigned:0, ignored:0, rules:0 };
  if (!hasIndex(db)) return info;
  const stats = db.prepare(`
    SELECT count(*) processed, coalesce(sum(ignored),0) ignored,
      count(*) FILTER (WHERE ignored=0 AND NOT EXISTS(
        SELECT 1 FROM org_entries e WHERE e.docId=s.docId AND model!='')) unassigned,
      (SELECT count(DISTINCT model) FROM org_entries WHERE model!='') products,
      (SELECT count(*) FROM org_rules) rules FROM org_sources s`).get();
  for (const {status,n} of db.prepare('SELECT status,count(*) n FROM org_fields GROUP BY status').all()) {
    info[filterNames[status]] = n;
  }
  return {...info,...stats};
}

const listSql = `
  WITH models AS (SELECT model,count(DISTINCT docId) documents FROM org_entries
    WHERE model!='' AND (instr(model,?)>0 OR model=?) GROUP BY model),
  counts AS (SELECT model,count(*) fields, sum(status='conflict') conflicts,
    sum(status='pending') pending, sum(status='confirmed') confirmed FROM org_fields GROUP BY model)
  SELECT m.*,coalesce(fields,0) fields, coalesce(conflicts,0) conflicts,
    coalesce(pending,0) pending, coalesce(confirmed,0) confirmed FROM models m LEFT JOIN counts c USING(model)`;
function products(db, query) {
  if (!hasIndex(db)) return empty();
  const key = modelKey(field(query.q,128,'检索词'));
  const exact = key && rulesFor(db).model(key);
  const filter = Object.hasOwn(filterNames,query.filter) ? ' WHERE ' + filterNames[query.filter] + '>0' : '';
  const rows = db.prepare('SELECT *,count(*) OVER() AS n FROM (' + listSql + ')' + filter +
    ' ORDER BY model=? DESC,conflicts DESC,pending DESC,model LIMIT ? OFFSET ?')
    .all(key,exact,exact,pageSize,offset(query.offset));
  return {total:rows[0]?.n || 0,items:rows.map(({n,...rest})=>rest)};
}

function documents(db, query) {
  if (!hasIndex(db)) return empty();
  const q = field(query.q,128,'检索词');
  const clause = query.filter === 'ignored' ? ' AND s.ignored=1' : query.filter === 'unassigned'
    ? " AND s.ignored=0 AND NOT EXISTS (SELECT 1 FROM org_entries WHERE docId=d.id AND model!='')" : '';
  const rows = db.prepare(`
    SELECT d.*,s.assigned,s.ignored,count(*) OVER() AS n
    FROM org_sources s JOIN docs d ON d.id=s.docId
    WHERE (instr(lower(d.name),lower(?))>0 OR EXISTS (SELECT 1 FROM org_entries e
      WHERE e.docId=d.id AND instr(e.model,?)>0))` + clause +
      ' ORDER BY d.indexedAt DESC,d.name,d.id LIMIT ? OFFSET ?').all(q,modelKey(q),pageSize,offset(query.offset));
  const models = db.prepare('SELECT DISTINCT model,method FROM org_entries WHERE docId=? ORDER BY model');
  return { total:rows[0]?.n || 0, items:rows.map(d => {
    const entries = models.all(d.id);
    return { id:d.id,name:d.name,models:[...new Set(entries.map(e=>e.model).filter(Boolean))],
      method:d.assigned ? 'manual' : entries.some(e=>e.method==='ai') ? 'ai' : 'local',
      ignored:!!d.ignored,isPublic:!!d.isPublic,stale:stale(d),partsCount:d.partsCount };
  }) };
}

function optionsFor(db, model, name) {
  const options = db.prepare(`
    SELECT e.id,e.value,e.docId,e.partId,e.method,e.warning,p.location,p.text,
      d.name,d.isPublic,d.sourcePath,d.size,d.modified,s.assigned
    FROM org_entries e JOIN parts p ON p.id=e.partId JOIN docs d ON d.id=e.docId
      JOIN org_sources s ON s.docId=e.docId WHERE e.model=? AND e.field=?
    ORDER BY e.valueKey,e.id`).all(model,name);
  const decision = db.prepare('SELECT decision FROM org_choices WHERE model=? AND field=?').get(model,name);
  const revision = hash(JSON.stringify([decision?.decision, options.map(o=>o.id)]));
  return { revision, options, decision: decision?.decision };
}

function product(db, query) {
  const model = modelKey(field(query.model, 160, '型号'));
  if (!hasIndex(db) || !model) no('请先选取一个产品。');
  const docs = db.prepare(`
    SELECT d.id,d.name,d.isPublic,CASE WHEN s.assigned!='' THEN 'manual' WHEN max(e.method='ai') THEN 'ai'
      ELSE 'local' END AS method FROM org_entries e JOIN docs d ON d.id=e.docId JOIN org_sources s ON s.docId=d.id
      WHERE e.model=? GROUP BY d.id ORDER BY d.name LIMIT 50`).all(model);
  if (!docs.length) no('产品档案已变化，请刷新列表。',409);
  const filter = Object.hasOwn(filterNames,query.filter) ? query.filter : '';
  const term = fold(field(query.term,80,'参数名称'));
  const rows = db.prepare(`
    SELECT *,count(*) OVER() n FROM org_fields WHERE model=? AND (?='' OR status=?)
    AND instr(lower(field),lower(?))>0
    ORDER BY CASE status WHEN 'conflict' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,field LIMIT ? OFFSET ?`)
    .all(model,filter,filter,term,pageSize,offset(query.offset));
  const checked = new Map();
  const items = rows.map(({n,...row}) => {
    const {revision,options,decision} = optionsFor(db,model,row.field);
    const candidates = options.map(o => {
      if (!checked.has(o.docId)) checked.set(o.docId,stale(o));
      const {sourcePath,size,modified,assigned,...rest} = o;
      return {...rest,isPublic:!!o.isPublic,stale:checked.get(o.docId),method:assigned?'manual':o.method};
    });
    const selected = candidates.find(o=>o.id===row.selectedId);
    // Pin the decision visible to the reviewer. Re-confirming even the same
    // option invalidates the previous reference instead of silently rebinding it.
    const citationId = decision && selected?.isPublic && !selected.stale && !selected.warning
      ? 'fact:' + selected.id + ':' + decision : '';
    return { ...row, revision, options: candidates, citationId };
  });
  return { model, documents:docs.map(d=>({...d,isPublic:!!d.isPublic})),total:rows[0]?.n || 0,items };
}

function resolve(db, body) {
  const model = field(body.model,160,'型号'), name = field(body.field,180,'参数名');
  const {options,revision} = optionsFor(db,model,name);
  if (!options.length || body.revision !== revision) no('参数或采信记录已变更，请刷新后重新核对。',409);
  if (body.optionId === '') {
    db.prepare('DELETE FROM org_choices WHERE model=? AND field=?').run(model,name);
    return {ok:true};
  }
  const option = options.find(o=>o.id===body.optionId);
  if (!option) no('该来源不属于当前型号与参数。');
  if (option.warning) no(option.warning);
  verifiedBytes(getDoc(db,option.docId));
  db.prepare('INSERT OR REPLACE INTO org_choices VALUES(?,?,?,?,?)').run(model,name,option.id,randomUUID(),field(body.note,300,'核对说明'));
  return {ok:true};
}

function assign(db,body) {
  const doc = getDoc(db,body.id);
  const model = modelKey(field(body.model,80,'型号'));
  const models = db.prepare("SELECT DISTINCT rawModel FROM org_entries WHERE docId=? AND rawModel!=''").all(doc.id);
  if (model && new Set(models.map(row=>modelKey(row.rawModel))).size > 1) no('这份资料包含多个型号，不能整体改为一个型号。');
  if (model) verifiedBytes(doc);
  if (!db.prepare('UPDATE org_sources SET assigned=? WHERE docId=?').run(model,doc.id).changes) no('请先补充整理已有资料。');
  return {affected:remap(db,doc.id)};
}

function saveRule(db,body) {
  const type = body.type;
  if (!['alias','filename','field','ignore'].includes(type)) no('请选有效的纠错类型。');
  const size = type==='field'?60:80;
  const match = fold(field(body.match,size,'匹配词'));
  const replacement = type==='ignore' ? '' : fold(field(body.replacement,size,'归入名称'));
  if (!match || (type!=='ignore' && !replacement)) no('请填写完整的纠错内容。');
  const key = type==='alias' ? modelKey : s=>s.toUpperCase();
  const rows = db.prepare('SELECT match FROM org_rules WHERE type=?').all(type);
  if (rows.some(r=>key(r.match)===key(match))) no('已有相同匹配条件，请先撤回旧规则。');
  db.prepare('INSERT INTO org_rules VALUES(?,?,?,?)').run(randomUUID(),type,match,replacement);
  return {affected:remap(db)};
}

function build(db) {
  const docs = db.prepare(`SELECT id,name,kind FROM docs d WHERE NOT EXISTS (
    SELECT 1 FROM org_sources s WHERE s.docId=d.id) ORDER BY d.id LIMIT 100`).all();
  const parts = db.prepare('SELECT id,location,text FROM parts WHERE docId=? ORDER BY position');
  const rules = rulesFor(db);
  for (const doc of docs) indexProduct(db,doc,parts.all(doc.id),rules);
  return {processed:docs.length};
}

export function createOrganizer(rootDir, fetchImpl) {
  let preview, timer;
  const clear = () => { clearTimeout(timer); preview = undefined; };
  function check(env, body) {
    if (body.libraryDir !== undefined && body.libraryDir !== env.kbDir) no('已切换知识库，请刷新后重试。',409);
  }
  async function suggest(body) {
    if (body.useAI !== true) no('请明确授权本次提取。');
    const input = withLibrary(rootDir,false,(db,env) => {
      check(env,body);
      const ai = env.config.ai;
      if (!env.outputRoot || !env.kbDir) no('请先选择知识库目录与输出目录。');
      if (!isAiConfigured(ai?.text)) no('请先配置文字模型。');
      if (body.modelName !== undefined && body.modelName !== modelLabel(ai.text)) no('模型配置有变化，请重新确认。');
      const doc = getDoc(db,body.id);
      if (!hasIndex(db) || db.prepare('SELECT ignored FROM org_sources WHERE docId=?').get(doc.id)?.ignored !== 0) {
        no('该来源尚未整理或已暂停采信。');
      }
      verifiedBytes(doc);
      const parts = db.prepare('SELECT id,location,text FROM parts WHERE docId=? ORDER BY position LIMIT 12 OFFSET ?')
        .all(doc.id,offset(body.offset));
      if (!parts.length) no('没有可供提取的原文片段。');
      return {doc,parts,ai,kbDir:env.kbDir,outputRoot:env.outputRoot};
    });
    const {doc,parts,ai,kbDir,outputRoot} = input;
    const result = await suggestProducts({ ai, fetchImpl, name:doc.name,kind:doc.kind,parts });
    withLibrary(rootDir,false,(db,env)=>{
      if (kbDir !== env.kbDir || outputRoot !== env.outputRoot) no('目录已变化，请重新核对。',409);
      verifiedBytes(getDoc(db,doc.id));
    });
    const products = result.products.map(p=>({ model:p.model, facts:p.facts.map(f=>{
      const part = parts.find(item=>item.id===f.partId);
      if (!part) no('引用超出授权范围。');
      return {...f,location:part.location,text:part.text};
    }) }));
    clear();
    const token = randomUUID();
    preview = {token,kbDir,outputRoot,id:doc.id,products};
    timer = setTimeout(clear,30*60_000);
    timer.unref();
    return { token, products };
  }

  async function handle(method,action,body) {
    if (method==='GET') return withLibrary(rootDir,false,(db,env)=>{
      check(env,body);
      if (action==='overview') return overview(db,env);
      if (action==='products') return products(db,body);
      if (action==='product') return product(db,body);
      if (action==='documents') return documents(db,body);
      if (action==='rules') return {items:hasIndex(db)?db.prepare('SELECT * FROM org_rules ORDER BY rowid DESC').all():[]};
      if (action==='citation' && hasIndex(db)) {
        const row = db.prepare('SELECT decision FROM org_choices WHERE optionId=?').get(field(body.id,80,'参数编号'));
        if (!row) no('采信记录已变更，请重新选择。',409);
        return sourcesFor(db,['fact:'+body.id+':'+row.decision])[0];
      }
      no('未找到整理中心操作。',404);
    });
    if (method!=='POST' || !body || Array.isArray(body) || typeof body!=='object') no('请求无效。');
    if (action==='suggest') return suggest(body);
    if (action==='citations') return withLibrary(rootDir,false,(db,env)=>{
      check(env,body);
      const model = modelKey(field(body.model,160,'型号'));
      const ids = body.sourceIds;
      if (!model || !hasIndex(db) || !Array.isArray(ids) || !ids.length || ids.length>12) {
        no('请勾选同一型号的 1 至 12 项已确认且可公开的参数。');
      }
      const selected = db.prepare('SELECT 1 FROM org_choices WHERE model=? AND optionId=? AND decision=?');
      for (const id of ids) {
        const [kind,option,decision] = field(id,96,'引用参数').split(':');
        if (kind!=='fact' || !option || !decision || !selected.get(model,option,decision)) {
          no('型号或采信记录已变更，请刷新后重新勾选。',409);
        }
      }
      return {items:sourcesFor(db,ids)};
    });
    const allowed = ['resolve','assign','build','rule','forget','apply'];
    if (!allowed.includes(action)) no('未找到整理中心操作。',404);
    return withLibrary(rootDir,true,(db,env)=>{
      check(env,body);
      if (action==='resolve') return resolve(db,body);
      if (action==='assign') return assign(db,body);
      if (action==='build') return build(db);
      if (action==='rule') return saveRule(db,body);
      if (action==='forget') {
        if (!db.prepare('DELETE FROM org_rules WHERE id=?').run(field(body.id,80,'规则编号')).changes) no('规则已不存在。');
        return {affected:remap(db)};
      }
      if (!preview || preview.token!==body.token || preview.kbDir!==env.kbDir || preview.outputRoot!==env.outputRoot) {
        no('预览已过期或知识库已切换。',409);
      }
      const doc = getDoc(db,preview.id);
      if (db.prepare('SELECT ignored FROM org_sources WHERE docId=?').get(doc.id)?.ignored) no('该来源已暂停采信。');
      verifiedBytes(doc);
      const added = appendSuggestions(db,doc,preview.products);
      clear();
      return {added};
    });
  }
  return {handle,clear};
}
