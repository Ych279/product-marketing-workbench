import { reuseNote } from './ai-reuse.js';

// Excel stays in a short-lived local session. Only the reviewed text can reach a model.
export function initSheetFill({api, context, apply, readFileAsBase64, escapeText:esc, showToast}) {
  const dlg = document.createElement('dialog');
  dlg.id = 'sheetFill';
  dlg.setAttribute('aria-labelledby','sfTitle');
  dlg.innerHTML = `
    <header><div><h2 id="sfTitle">从 Excel 智能填入</h2><p id="sfFileName"></p></div>
      <div class="sf-actions"><button type="button" class="link-btn" id="sfReset" hidden>换一张表</button>
      <button type="button" id="sfClose" aria-label="关闭">×</button></div></header>
    <div class="sf-body">
      <input type="file" id="sfFile" accept=".xlsx,.xlsm" hidden>
      <div id="sfLast" class="sf-row" hidden>
        <button id="sfResume" class="btn btn--outline btn--sm"></button>
        <button class="link-btn" id="sfForget">清除</button>
      </div>
      <button type="button" id="sfChoose">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="2" y="3" width="20" height="18" rx="3"/><path d="M2 9h20M2 15h20M9 9v12"/></svg>
        <strong>选择或拖入产品表</strong>
        <span>一行一个型号，产品图和参数放在同一行</span>
        <small>.xlsx 或 .xlsm · 最大 48 MB · 仅在本机读取</small>
      </button>
      <section id="sfCatalog" hidden>
        <div class="sf-selectors">
          <label>工作表<select id="sfSheet"></select></label>
          <label>查找型号<input type="search" id="sfSearch" placeholder="输入型号或产品名"></label>
          <label><span id="sfCount">产品</span><select id="sfProduct"></select></label>
        </div>
        <details id="sfAdvanced"><summary id="sfLayoutInfo">调整表头与排版</summary>
          <div class="sf-actions">
            <select id="sfLayout" aria-label="表格排版"><option value="rows">一行一个型号</option><option value="columns">一列一个型号</option></select>
            <label>表头行 <input type="number" min="1" max="1048576" id="sfHeader" placeholder="自动"></label>
            <button class="btn btn--sm btn--outline" id="sfDetect">重新识别</button>
          </div>
        </details>
        <p id="sfWarnings" class="sf-note" hidden></p>
      </section>
      <section id="sfReview" hidden>
        <div class="sf-source">
          <div class="sf-row"><h3>产品图片</h3><span id="sfImageInfo"></span></div>
          <div id="sfPhotos"></div>
          <div class="sf-row"><h3>原表字段</h3><label><input type="checkbox" id="sfAll"> 全选</label></div>
          <div id="sfFields"></div>
        </div>
        <div class="sf-result">
          <div class="sf-row"><h3>填入预览</h3><button class="btn btn--sm btn--outline" id="sfAi">内置 AI 起草首屏</button></div>
          <div class="sf-preview">
            <div id="sfMeta"></div><strong id="sfHeadline"></strong><p id="sfDescription"></p>
            <div id="sfBadges"></div><p id="sfNotices"></p>
          </div>
          <p id="sfAiInfo"></p><button class="link-btn" id="sfUndo" hidden>还原表格原文</button>
          <div id="sfConsent" hidden>
            <strong>核对内置 AI 起草范围</strong><p id="sfEndpoint"></p><pre id="sfPrompt"></pre>
            <p id="sfReuseNote" hidden></p>
            <div class="sf-actions"><button class="btn btn--sm btn--outline" id="sfBack">取消</button>
            <button class="btn btn--sm btn--primary" id="sfReuse" hidden>复用本机建议</button>
            <button class="btn btn--sm btn--primary" id="sfSend">确认发送一次</button></div>
          </div>
          <label id="sfSpecOption"><input type="checkbox" id="sfSpecs"> <span id="sfSpecCount"></span></label>
          <details id="sfSpecDetails"><summary>查看规格表</summary><div id="sfSpecRows"></div></details>
          <h3>填到哪里</h3>
          <div class="sf-target">
            <select id="sfDest" aria-label="导入目标"><option value="new">新建产品</option><option value="current">当前产品</option></select>
            <input id="sfName" aria-label="新型号目录名" maxlength="120" placeholder="填写新型号目录名">
          </div>
          <div id="sfExisting" hidden>
            <label><input type="checkbox" id="sfReplace"> 替换已有的对应字段及绑定</label>
            <p id="sfKeep"></p>
          </div>
          <label><input type="checkbox" id="sfRemember"> 在本机暂存这张表 20 分钟，继续做其他型号</label>
        </div>
      </section>
    </div>
    <footer><div><p id="sfStatus" role="status"></p><p id="sfMessage" role="alert" hidden></p></div>
      <button type="button" class="btn btn--primary" id="sfApply" hidden>导入素材并填入表单</button></footer>`;
  document.body.append(dlg);
  const $ = key => dlg.querySelector('#sf'+key);
  const post = (action,body) => api('/api/pdp/sheet/'+action,{method:'POST',body:JSON.stringify(body)});
  let ctx, catalog, row, detail, copy, ticket, recent, recentTimer, busy = false;
  const checked = key => [...$(key).querySelectorAll('input[type=checkbox]:checked')].map(el=>Number(el.value));
  const selection = () => ({session:catalog.session,productId:row.id,fields:checked('Fields'),workflowId:ctx.workflowId});
  const same = (a,b) => a && b && a.trim().toLowerCase() === b.trim().toLowerCase();
  const matches = () => same(row.model,ctx.model || ctx.name);
  function hideConsent() {
    ticket = null;
    $('Consent').hidden = true;
    $('Prompt').textContent = '';
  }
  function reset() {
    clearTimeout(searchTimer);
    if (catalog) post('close',{session:catalog.session}).catch(()=>{});
    catalog = detail = copy = row = null;
    hideConsent();
    $('Fields').replaceChildren();
    $('Photos').replaceChildren();
    $('Product').replaceChildren();
    $('Catalog').hidden = $('Review').hidden = $('Reset').hidden = $('Message').hidden = true;
    $('Choose').hidden = false;
    $('Last').hidden = !recent;
    $('Remember').checked = false;
    $('Advanced').open = false;
    $('Advanced').hidden = $('Search').parentElement.hidden = $('Remember').parentElement.hidden = false;
    $('Title').textContent = '从 Excel 智能填入';
    $('Layout').value = 'rows';
    $('FileName').textContent = '提取原图和参数，核对后再填入';
    sync();
  }
  function forget() {
    clearTimeout(recentTimer);
    if (recent) post('close',{session:recent.session}).catch(()=>{});
    recent=null;
    $('Last').hidden=true;
    $('Resume').textContent='';
  }
  function remember() {
    forget();
    const {session,sheet,layout,headerRow,filename}=catalog;
    recent={session,sheet,layout,headerRow};
    catalog=null;
    $('Resume').textContent='继续选型号 · '+filename;
    recentTimer=setTimeout(forget,20*60*1000);
  }
  function sync() {
    const ready = Boolean(row && detail);
    $('Apply').hidden = !ready;
    if (ready) {
      const fields = checked('Fields').length, images = checked('Photos').length;
      $('All').checked = fields === detail.fields.length;
      $('All').indeterminate = fields > 0 && !$('All').checked;
      $('Apply').disabled = busy || !!ticket || !fields && !images;
      $('Ai').disabled = !ctx.aiReady || !fields || !!ticket;
      $('Status').textContent = `已选 ${images} 张图、${fields} 个字段。素材存入产品目录，文案核对保存后生效。`;
    } else {
      $('Status').textContent = catalog ? '请检查工作表、搜索词或表头行。' : '本机提取无需 API Key。内置 AI 起草文案前会先预览发送内容。';
    }
  }
  async function run(label,fn) {
    if (busy) return;
    busy = true;
    dlg.setAttribute('aria-busy','true');
    dlg.querySelector('.sf-body').inert = true;
    $('Message').hidden = true;
    $('Apply').disabled = $('Reset').disabled = $('Close').disabled = true;
    $('Status').textContent = label;
    try { await fn(); }
    catch (error) {
      $('Message').textContent = error.message;
      $('Message').hidden = false;
    } finally {
      busy = false;
      dlg.setAttribute('aria-busy','false');
      dlg.querySelector('.sf-body').inert = false;
      $('Reset').disabled = $('Close').disabled = false;
      sync();
    }
  }
  function warnings(items) {
    $('Warnings').hidden = !items.length;
    $('Warnings').textContent = [...new Set(items)].join(' ');
  }
  function updateTarget() {
    const current = $('Dest').value === 'current';
    $('Name').hidden = current;
    $('Existing').hidden = !current;
    $('Keep').textContent = (!matches() ? '型号与当前产品不一致，请仔细核对。' : '') +
      ($('Replace').checked ? '仅替换有新值的项目。保存前仍可放弃修改。' : '只填空白，保留已有文案、主图和规格表绑定。');
  }
  function preview() {
    const {meta,hero,specs,notices} = detail.form;
    const text = {...hero,...copy?.hero};
    $('Meta').textContent = [meta.brand,meta.model,text.tag].filter(Boolean).join('  ·  ');
    $('Headline').textContent = text.title || '未提供首屏标题';
    $('Description').textContent = text.description;
    $('Notices').textContent = notices.join('\n');
    $('Badges').innerHTML = hero.badges.map(b=>`<span>${esc(b.label)} · ${esc(b.value)}</span>`).join('');
    $('SpecOption').hidden = $('SpecDetails').hidden = !specs.length;
    $('SpecCount').textContent = `用这 ${specs.length} 项参数生成独立规格表并绑定`;
    $('SpecRows').innerHTML = specs.map(s=>`<div><b>${esc(s.label)}</b>${esc(s.value)}</div>`).join('');
    $('Undo').hidden = !copy;
    $('AiInfo').textContent = copy ? (copy.reused?'已复用本机建议。':'')+copy.warnings.join(' ') :
      ctx.aiReady ? '内置文字模型只接收指令和已确认的字段文字，不发送图片和整张表。' : '可直接使用原表内容。需要起草文案时，请在「内置 AI（API Key）」配置文字模型。';
    updateTarget();
  }
  function renderPhotos() {
    const photos = detail.photos;
    $('ImageInfo').textContent = photos.length ? '勾选要导入的图片，点图设为主图' : '';
    $('Photos').innerHTML = photos.length ? photos.map(({id,width,height,column,row},i)=>`
      <div><label><input type="radio" name="sfMain" value="${id}" ${i ? '' : 'checked'} aria-label="主图 ${i+1}">
        <img alt="第 ${row} 行第 ${column} 列" src="/api/pdp/sheet/photo?session=${catalog.session}&amp;image=${id}">
        <span>主图</span></label>
        <label><input type="checkbox" value="${id}" checked aria-label="导入图片 ${i+1}"> ${width} × ${height}</label>
      </div>`).join('') : '未找到对齐的内嵌图片，可先填文字，稍后单独上传图片。';
  }
  async function selectProduct() {
    hideConsent();
    copy = detail = null;
    $('Review').hidden = true;
    row = catalog.products.find(p=>p.id===$('Product').value);
    warnings(catalog.warnings);
    if (!row) return;
    detail = await post('select',{session:catalog.session,productId:row.id});
    warnings([...catalog.warnings,...detail.warnings]);
    $('Fields').innerHTML = detail.fields.map(({name,value,source},i)=>`
      <label><input type="checkbox" value="${i}" checked><small>${esc(source)}</small><b>${esc(name)}</b><span>${esc(value)}</span></label>`).join('');
    renderPhotos();
    $('Specs').checked = true;
    $('SpecDetails').open = false;
    $('Dest').value = ctx.editable && matches() ? 'current' : 'new';
    $('Name').value = row.model.replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').replace(/^-+|[. ]+$/g,'').slice(0,120);
    $('Replace').checked = false;
    preview();
    $('Review').hidden = false;
  }
  function filter() {
    const q = $('Search').value.trim().toLowerCase();
    const products = catalog.products.filter(p=>p.label.toLowerCase().includes(q));
    $('Count').textContent = '产品 · '+products.length+' 个结果';
    const preferred = products.find(p=>same(p.model,ctx.model || ctx.name));
    $('Product').replaceChildren(...products.map(p=>new Option(p.label+' · '+p.photos+' 张图',p.id)));
    if (preferred) $('Product').value = preferred.id;
    return selectProduct();
  }
  async function inspect(input) {
    const next = await post('inspect',{layout:$('Layout').value,...input});
    forget();
    catalog = next;
    $('Catalog').hidden = $('Reset').hidden = false;
    $('Choose').hidden = true;
    $('FileName').textContent = next.filename;
    $('Sheet').replaceChildren(...next.sheets.map(name=>new Option(name,name)));
    $('Sheet').value = next.sheet;
    $('Layout').value = next.layout;
    $('Header').value = next.headerRow || '';
    $('LayoutInfo').textContent = [next.layout==='rows'?'一行一个型号':'一列一个型号',
      next.headerRow?'表头在第 '+next.headerRow+' 行':'未识别表头','调整识别方式'].join(' · ');
    $('Advanced').open = !next.products.length;
    if (input.center) {
      $('Title').textContent = '从产品资料中心填入';
      $('Advanced').hidden = $('Search').parentElement.hidden = $('Remember').parentElement.hidden = $('Reset').hidden = true;
    }
    $('Search').value = '';
    await filter();
  }
  function pick(file) {
    if (!file) return;
    run('正在本机读取图片和参数…',async()=>{
      if (!/\.xls[xm]$/i.test(file.name) || file.size > 48*1024*1024) throw Error('请选择 48 MB 以内的 .xlsx 或 .xlsm 文件。');
      await inspect({filename:file.name,dataBase64:await readFileAsBase64(file)});
    });
  }
  $('Choose').onclick = ()=>$('File').click();
  $('File').onchange = e=>{pick(e.target.files[0]);e.target.value='';};
  dlg.ondragover = e=>e.preventDefault();
  dlg.ondrop = e=>{e.preventDefault();if (!catalog) pick(e.dataTransfer.files[0]);};
  $('Reset').onclick = reset;
  $('Forget').onclick = forget;
  $('Resume').onclick = ()=>run('正在读取上次的表格…',async()=>{
    const previous=recent;
    try {
      await inspect(previous);
      $('Remember').checked=true;
      $('Search').focus();
    } catch(error) {
      forget();
      throw error;
    }
  });
  dlg.oncancel = e=>{ e.preventDefault(); if (!busy) $('Close').click(); };
  $('Close').onclick = ()=>{reset();dlg.close();};
  $('Dest').onchange = $('Replace').onchange = updateTarget;
  $('Sheet').onchange = $('Detect').onclick = ()=>run('正在重新识别…',async()=>{
    const sheet = $('Sheet').value;
    const headerRow = sheet===catalog.sheet && $('Header').value ? Number($('Header').value) : undefined;
    try { await inspect({session:catalog.session,sheet,headerRow}); }
    finally { $('Sheet').value = catalog.sheet; $('Layout').value = catalog.layout; }
  });
  $('Product').onchange = ()=>run('正在读取所选产品…',selectProduct);
  let searchTimer;
  $('Search').oninput = ()=>{
    const q = $('Search').value;
    clearTimeout(searchTimer);
    row = detail = copy = null;
    $('Review').hidden = true;
    $('Product').replaceChildren();
    sync();
    searchTimer = setTimeout(()=>{
      if (catalog && q===$('Search').value) run('正在查找产品…',filter);
    },220);
  };
  $('Photos').onchange = e=>{
    const photo = e.target.closest('div');
    if (e.target.type === 'radio') photo.querySelector('[type=checkbox]').checked=true;
    else if (!e.target.checked) photo.querySelector('[type=radio]').checked=false;
    sync();
  };
  $('Fields').onchange = $('All').onchange = e=>run('重新整理勾选的字段…',async()=>{
    if (e.target===$('All')) for (const el of $('Fields').querySelectorAll('input')) el.checked=$('All').checked;
    hideConsent();
    copy = detail = null;
    detail = await post('select',selection());
    preview();
  });
  $('Undo').onclick = ()=>{copy=null;preview();};
  $('Ai').onclick = ()=>run('正在本机准备发送预览…',async()=>{
    const req = await post('preview',selection());
    ticket = req.ticket;
    $('Endpoint').textContent = req.model+' · '+req.endpoint;
    $('Prompt').textContent = req.instructions+'\n\n'+req.prompt;
    $('ReuseNote').textContent = reuseNote(req.reuse);
    $('ReuseNote').hidden = !req.reuse?.enabled;
    $('Reuse').hidden = !req.reuse?.available;
    $('Send').textContent = req.reuse?.available ? '重新发送一次' : '确认发送一次';
    $('Send').className = 'btn btn--sm '+(req.reuse?.available ? 'btn--outline' : 'btn--primary');
    $('Consent').hidden=false;
    $('Consent').scrollIntoView({block:'nearest'});
  });
  $('Back').onclick = ()=>{hideConsent();sync();};
  const ask = reuse=>run(reuse?'正在本机核对建议…':'正在起草，请稍候…',async()=>{
    const request = {...selection(),ticket,confirmed:true,reuse};
    hideConsent();
    copy = await post('ask',request);
    preview();
    $('Headline').scrollIntoView({block:'center'});
  });
  $('Send').onclick = ()=>ask(false);
  $('Reuse').onclick = ()=>ask(true);
  $('Apply').onclick = ()=>run('正在导入已选素材…',async()=>{
    const fresh = $('Dest').value==='new';
    const name = $('Name').value.trim();
    if (fresh && !name) throw Error('请填写新型号的目录名。');
    if (!fresh && !matches() && !window.confirm('所选行「'+row.label+'」与当前型号「'+ctx.name+'」不一致。仍要填入当前产品吗？')) return;
    const main = $('Photos').querySelector('[type=radio]:checked');
    const body = {...selection(),images:checked('Photos'),main:main?Number(main.value):null,
      specs:$('Specs').checked && detail.form.specs.length>0,confirmed:true,newName:fresh?name:''};
    const message = await apply(body,ctx,copy?.hero,fresh || $('Replace').checked,dlg);
    if (!message) return;
    if ($('Remember').checked) remember();
    reset();
    dlg.close();
    showToast(message,'ok');
    document.querySelector('.sf-banner').scrollIntoView({block:'start'});
  });
  return {async open(existing) {
    if (busy || dlg.open) return;
    try { ctx = await context(); }
    catch (error) { return showToast(error.message,'err'); }
    reset();
    $('Dest').options[1].disabled = !ctx.editable;
    $('Dest').options[1].textContent = ctx.editable ? '当前 · '+ctx.name : '当前产品只读';
    dlg.showModal();
    if (existing) await run('正在读取产品资料…',()=>inspect({...ctx.target,...existing}));
  }};
}
