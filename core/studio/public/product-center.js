// The center owns no copies of product files. Search summaries come one page
// at a time. Handoffs name one source row and its explicitly selected columns.
export function initProductCenter({root,api,escapeText:h,showToast,output,pickDefaultOutput,openTable,useProduct,resume,tableRemoval}) {
  const $ = key => root.querySelector('#pc'+key);
  const map = (items,fn) => items.map(fn).join('');
  const post = (url,body) => api(url,{method:'POST',body:JSON.stringify(body)});
  const tableUrl = (name,params) => '/api/table/catalog-'+name+(params?'?'+new URLSearchParams(params):'');
  const button = (id,name,primary=false) => `<button type="button" class="btn btn--sm btn--${primary?'primary':'outline'}" id="pc${id}">${name}</button>`;
  const limit=24;
  let scope, tables=[], records=[], total=0, offset=0, detail, serial=0, page=0, selection=0, timer;
  const tableName = id => tables.find(t=>t.id===id)?.name || '';
  const fmt = n => Number(n).toLocaleString('zh-CN');
  const position = row => row.sheet+' · 第 '+row.rowNumber+' 行';
  const source = row => ({outputId:scope,catalogId:row.catalogId,rowId:row.id});
  const photoURL = (row,columnId) => h(tableUrl('image',{...source(row),columnId}));
  const report = err => showToast(err.message,'err');
  root.innerHTML=`<div class="pc-page">
    <header class="pc-flex"><div><h2>产品资料中心</h2><p id="pcSummary"></p></div>
    <div class="pc-tools">${button('Refresh','刷新')}${button('Import','导入产品表',true)}</div></header>
    <div id="pcNotice" role="status" hidden></div>
    <section id="pcTools" class="pc-strip" hidden>
      <details id="pcReuse"><summary>AI 结果智能复用 <b id="pcStats"></b></summary>
        <div id="pcControl"></div></details>
      <details id="pcWork"><summary>任务断点续做 <b id="pcTaskCount"></b></summary>
        <div id="pcTasks"></div></details>
    </section>
    <section class="pc-empty pc-panel" id="pcEmpty" hidden></section>
    <section id="pcDesk" hidden>
      <div class="pc-flex pc-filters">
        <select class="input" id="pcCatalog" aria-label="选择资料表"></select>
        <input class="input" type="search" maxlength="256" id="pcQuery" placeholder="搜索型号、名称、分类或参数" aria-label="搜索产品">
        ${button('Table','在选表中心打开')}<button id="pcRemove" class="link-btn">移除资料表</button>
      </div>
      <div class="pc-grid">
        <section class="pc-panel"><div class="pc-flex pc-count"><h3 id="pcCount" aria-live="polite"></h3>
          <div class="pc-tools">${button('Prev','上一页')}<span id="pcPage"></span>${button('Next','下一页')}</div></div>
          <div id="pcRows"></div>
        </section>
        <section id="pcDetails" class="pc-panel" aria-label="产品字段与配图"></section>
      </div>
    </section>
    <dialog class="pc-dialog" id="pcAsk" aria-labelledby="pcTitle"><form method="dialog"><h3 id="pcTitle"></h3><p id="pcExplain"></p>
      <div class="pc-tools"><button class="btn btn--outline" value="cancel" autofocus>取消</button>
      <button class="btn btn--primary" id="pcYes" value="yes"></button></div></form></dialog>
  </div>`;

  function ask(title,description,yes) {
    $('Title').textContent=title;
    $('Explain').textContent=description;
    $('Yes').textContent=yes;
    const dialog=$('Ask');
    dialog.returnValue='';
    return new Promise(resolve=>{
      dialog.onclose=()=>resolve(dialog.returnValue==='yes');
      dialog.showModal();
    });
  }
  function scopeValid() {
    if (scope && scope===output()) return true;
    sync();
    return false;
  }
  function showCache(info) {
    if (info.outputId!==scope) return;
    const {enabled,count,hits,ttlDays,maxEntries,bytes}=info;
    $('Stats').textContent=enabled?fmt(count)+' 条 · 已复用 '+fmt(hits)+' 次':'已关闭';
    $('Control').innerHTML=`<p>智能选表、智能填入、创作和上架文字策划可复用相同资料、要求和模型的结果。点击复用不请求模型，也可重新生成。仅在当前目录下生效。</p>
    <p>最多保留 ${fmt(maxEntries)} 条，${fmt(ttlDays)} 天后过期。当前结果占用 ${fmt(Math.ceil(bytes/1024))} KiB。关闭会同时清除本目录的结果。</p>
    <div class="pc-tools">${button('Toggle',enabled?'关闭并清除':'开启复用')}${count?button('Clear','清除结果'):''}</div>`;
    const change = async action=>{
      const outputId=scope;
      const label=action==='clear'?'清除结果':action==='disable'?'关闭并清除':'开启复用';
      const desc=action==='enable'?'今后将经校验的文字模型结果暂存在本机。':'只清除当前目录的 AI 复用记录，保留已保存的文案、草稿和成品。';
      if (!await ask(label+'？',desc,label) || !scopeValid() || outputId!==scope) return;
      const info=await post('/api/ai-reuse',{action,outputId,confirmed:true});
      if (outputId===scope) showCache(info);
    };
    $('Toggle').onclick=()=>change(enabled?'disable':'enable').catch(report);
    if ($('Clear')) $('Clear').onclick=()=>change('clear').catch(report);
  }
  function showTasks({tasks}) {
    $('TaskCount').textContent=tasks.length?tasks.length+' 批未完成':'暂无未完成批次';
    $('Tasks').innerHTML=`<p>彩页和电商的批量任务可从上次进度继续。恢复后重新质检，已完成的型号会跳过。</p>`+
      map(tasks,(item,i)=>`<div class="pc-flex pc-task">
        <div><strong>${item.workflowId==='ecommerce-detail'?'电商详情页':'详情彩页'} · 已完成 ${item.done} / ${item.total}</strong>
        <p>${new Date(item.updated).toLocaleString('zh-CN')}${item.unknown?' · '+item.unknown+' 项需核对':''}</p></div>
        ${item.active?'处理中':button('Task'+i,'继续任务')}</div>`);
    tasks.forEach((item,i)=>{
      const btn=$('Task'+i);
      if (btn) btn.onclick=()=>{ if (scopeValid()) resume(item); };
    });
  }
  async function sync(preferredId) {
    const request=++serial;
    ++page; ++selection; clearTimeout(timer);
    const next=output();
    const previous=scope===next ? $('Catalog').value : '';
    const changed=scope!==next || (preferredId && preferredId!==previous);
    if (changed) $('Query').value='';
    const restore=!changed && detail && { ...source(detail.row), fields:selected('fields'), pictures:selected('pictures'), offset };
    scope=next;
    tables=[]; records=[]; detail=null;
    for (const id of ['Empty','Desk','Notice','Tools']) $(id).hidden=true;
    for (const id of ['Rows','Details','Tasks','Control','Stats','TaskCount','Catalog']) $(id).replaceChildren();
    $('Summary').textContent='一次存表，按需取用产品字段和原图';
    $('Import').textContent=scope?'导入产品表':'选择默认输出目录';
    if (!scope) {
      $('Empty').hidden=false;
      $('Empty').innerHTML='<h3>请先选择默认输出目录</h3><p>每个目录的资料表、AI 结果和批量任务分开保存。</p>';
      return;
    }
    $('Tools').hidden=false;
    const current=()=>request===serial && scope===output();
    for (const [path,render,status] of [['/api/ai-reuse',showCache,'Stats'],['/api/batch/summary?'+new URLSearchParams({outputId:scope}),showTasks,'TaskCount']]) {
      api(path).then(data=>{ if (current()) render(data); }).catch(err=>{ if (current()) $(status).textContent=err.message; });
    }
    try {
      const data=await api(tableUrl('list',{outputId:scope}));
      if (!current()) return;
      tables=data.catalogs;
      if (!tables.length) {
        $('Empty').hidden=false;
        $('Empty').innerHTML=`<h3>还没有保存产品表</h3>
          <p>在智能选表中心导入 Excel 或粘贴表格，核对工作表和表头后点「存入资料中心」。</p>
          <p>以后可直接搜索产品，带入彩页、电商详情页或创作与发布中心。</p>
          ${button('Start','去智能选表中心',true)}`;
        $('Start').onclick=()=>openTable();
        return;
      }
      $('Summary').textContent=tables.length+' 份资料表 · '+fmt(tables.reduce((n,c)=>n+c.rows,0))+' 行产品资料 · 仅在本机保存';
      $('Catalog').replaceChildren(new Option('全部资料表',''),...tables.map(t=>new Option(t.name+' · '+fmt(t.rows)+' 行 · '+new Date(t.created).toLocaleString('zh-CN'),t.id)));
      const wanted=preferredId || previous;
      $('Catalog').value=tables.some(t=>t.id===wanted)?wanted:tables.length===1?tables[0].id:'';
      $('Desk').hidden=false;
      await search(restore?.offset || 0,restore);
    } catch (err) {
      if (current()) { $('Notice').hidden=false; $('Notice').textContent=err.message; }
    }
  }
  async function search(start,restore) {
    if (!scopeValid()) return;
    const request=++page;
    ++selection; detail=null;
    const catalogId=$('Catalog').value;
    $('Table').disabled=$('Remove').disabled=!catalogId;
    $('Prev').disabled=$('Next').disabled=true;
    $('Rows').replaceChildren(); $('Details').replaceChildren();
    $('Count').textContent='检索中…';
    try {
      const data=await post(tableUrl('search'),{catalogId,outputId:scope,q:$('Query').value.trim(),offset:start,limit});
      if (page!==request) return;
      if (!data.rows.length && start) return search(0);
      records=data.rows; total=data.total; offset=start;
      $('Count').textContent=fmt(total)+' 条结果';
      $('Page').textContent=total?(1+offset/limit)+' / '+Math.ceil(total/limit):'';
      $('Prev').disabled=!offset;
      $('Next').disabled=offset+limit>=total;
      $('Rows').innerHTML=map(records,(r,i)=>`<button type="button" class="pc-record" data-index="${i}" aria-pressed="false">
        ${r.images.length?`<img loading="lazy" alt="" src="${photoURL(r,r.images[0])}">`:'<span class="pc-num">无图</span>'}
        <span><strong>${h(r.title)}</strong><span>${h(r.subtitle || r.path.join(' / ') || tableName(r.catalogId))}</span>
        <small>${h(position(r))} · ${r.images.length} 张图</small></span></button>`) || '<p class="pc-empty">没有匹配的产品，试试更短的关键词。</p>';
      $('Rows').scrollTop=0;
      if (records.length) {
        const previous=restore ? records.findIndex(r=>r.id===restore.rowId && r.catalogId===restore.catalogId) : -1;
        await select(Math.max(0,previous), previous<0?null:restore);
      }
    } catch (err) { if (page===request) $('Count').textContent=err.message; }
  }
  async function select(index,restore) {
    const request=++selection;
    const r=records[index];
    detail=null;
    for (const btn of $('Rows').children) btn.setAttribute('aria-pressed',String(Number(btn.dataset.index)===index));
    $('Details').textContent='正在核对原始行…';
    try {
      const data=await api(tableUrl('row',source(r)));
      if (request!==selection) return;
      detail=data;
      const {fields,pictures}=data;
      $('Details').innerHTML=`<div class="pc-caption"><h3>${h(r.title)}</h3>
        <p>${h(tableName(r.catalogId))} · ${h(position(r))}</p>
        ${r.path.length?`<p>${h(r.path.join(' / '))}</p>`:''}
        ${r.issues.length?`<p class="pc-warn">${h(r.issues.join('，'))}</p>`:''}</div>
        <div class="pc-scroll">
          ${pictures.length?`<div class="pc-photos">${map(pictures,(p,i)=>`<label>
          <img alt="产品配图 ${i+1}" loading="lazy" src="${photoURL(r,p.id)}">
          <input type="checkbox" value="${h(p.id)}" name="pictures" ${i<9?'checked':''}>${h(p.name)}</label>`)}</div>`:''}
          <label class="pc-all"><input type="checkbox" id="pcAll" checked>全部字段 · ${fields.length}</label>
          ${map(fields,f=>`<label class="pc-field"><input type="checkbox" name="fields" checked value="${h(f.id)}"><span>${h(f.name)}</span><strong>${h(f.value)}</strong></label>`)}
        </div>
        <footer><p id="pcChosen"></p><div class="pc-tools">${button('Flyer','制作彩页',true)}${button('Shop','制作电商详情页')}${button('Daily','带入发文')}</div></footer>`;
      $('All').onchange=()=>{
        for (const box of root.querySelectorAll('input[name=fields]')) box.checked=$('All').checked;
      };
      $('Flyer').onclick=()=>use('pdp');
      $('Shop').onclick=()=>use('ecom');
      $('Daily').onclick=()=>use('daily');
      if (restore) {
        for (const box of $('Details').querySelectorAll('input[name]')) box.checked=restore[box.name].includes(box.value);
        $('Rows').children[index].scrollIntoView({block:'nearest'});
      }
      update();
    } catch (err) { if (request===selection) $('Details').textContent=err.message; }
  }
  const selected=name=>[...$('Details').querySelectorAll('input[name='+name+']:checked')].map(b=>b.value);
  function update() {
    const fields=selected('fields').length, pictures=selected('pictures').length;
    $('All').checked=!!fields && fields===detail.fields.length;
    $('All').indeterminate=fields>0 && !$('All').checked;
    $('Chosen').textContent='已选 '+fields+' 个字段、'+pictures+' 张图。内部及敏感列仅供选表。';
    $('Flyer').disabled=$('Shop').disabled=!fields;
    $('Daily').disabled=!fields && !pictures;
  }
  function use(target) {
    if (!detail || !scopeValid()) return;
    const fields=selected('fields'), pictures=selected('pictures');
    if (pictures.length>(target==='daily'?9:18)) return showToast('配图过多，发文最多 9 张，制图最多 18 张。','err');
    Promise.resolve(useProduct(target,{...source(detail.row),fields,pictures})).catch(report);
  }
  $('Details').onchange=update;
  $('Rows').onclick=e=>{
    const item=e.target.closest('button[data-index]');
    if (item) select(Number(item.dataset.index));
  };
  $('Import').onclick=()=>scope?openTable():pickDefaultOutput();
  $('Refresh').onclick=()=>sync();
  $('Catalog').onchange=()=>search(0);
  $('Query').oninput=()=>{
    clearTimeout(timer); ++page; ++selection; detail=null;
    $('Details').replaceChildren(); $('Rows').replaceChildren();
    timer=setTimeout(()=>search(0),230);
  };
  $('Prev').onclick=()=>search(offset-limit);
  $('Next').onclick=()=>search(offset+limit);
  $('Table').onclick=()=>{ if (scopeValid()) openTable({catalogId:$('Catalog').value,outputId:scope}); };
  $('Remove').onclick=async()=>{
    const item=tables.find(t=>t.id===$('Catalog').value);
    if (!item || !scopeValid()) return;
    const outputId=scope;
    const open=tableRemoval(item.id);
    if (!await ask('移除「'+item.name+'」？',fmt(item.rows)+' 行 · '+new Date(item.created).toLocaleString('zh-CN')+'。将删除这份本机资料和配图副本，无法恢复。原表、产品档案和已导出的文件保留。'+(open?'选表中心正使用这份副本，移除后未导出的勾选也会清除。':''),'确认移除')) return;
    if (outputId!==scope || !scopeValid()) return;
    try {
      await post(tableUrl('delete'),{catalogId:item.id,outputId,confirmed:true});
      tableRemoval(item.id,true);
      showToast('已移除本机资料表。','ok');
      await sync();
    } catch (err) { report(err); }
  };
  return {sync};
}
