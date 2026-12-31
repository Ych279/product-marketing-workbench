export function initProductModes({api,escapeText:h,state,notify,select,output,pickOutput,created,templateCards,clearTemplateCards,showSuite}) {
  const root=document.getElementById('productModeDialog');
  const panel=document.getElementById('productModes');
  const $=id=>root.querySelector('#'+id);
  const names={single:'单个产品',series:'同系列产品',kit:'组合搭配'};
  const hints={
    single:'选一款商品，用它的原图和参数制作主图与详情页。',
    series:'同系列分款展示，买家按型号选购。多款一起出售请用组合搭配。',
    kit:'多款一起出售，按实际数量搭配，参数按设备分组。'
  };
  const send=body=>api('/api/pdp/product-group',{method:'POST',body:JSON.stringify(body)});
  let busy=false;
  root.oncancel=event=>{if(busy)event.preventDefault();};
  function show(mode) {
    const ctx=state(mode);
    if (!ctx || busy || root.open) return;
    const single=mode==='single', series=mode==='series';
    const list=ctx.products.filter(p=>p.productMode==='single' && (single || p.id!=='studio-demo'));
    if (single && ctx.external) list.unshift({id:'',title:'当前外部目录',model:ctx.external.split(/[\\/]/).pop()});
    const selected=new Map();
    if (list.some(p=>p.id===ctx.current)) selected.set(ctx.current,1);
    const max=single?1:8;
    const previous=ctx.products.filter(p=>p.productMode===mode && !single);
    root.innerHTML=`<header><div><h2 id="pmTitle">${names[mode]}</h2><p>${hints[mode]}</p></div>
      <button type="button" class="link-btn" id="pmClose">关闭</button></header>
      <div class="pm-body" id="pmForm">
      ${previous.length?`<div class="pm-saved"><label>已有${series?'系列':'组合'}<select class="input" id="pmSaved">
      ${previous.map(p=>`<option value="${h(p.id)}" ${p.id===ctx.current?'selected':''}>${h(p.title)} · ${h(p.id)}</option>`).join('')}
      </select></label><button type="button" id="pmReopen" class="link-btn">打开方案</button></div>`:''}
      ${single?'':`<div class="pm-head"><strong>新建${series?'系列':'套装'} · 选择套版</strong>
        <button type="button" class="link-btn" id="pmSuite" aria-haspopup="dialog" aria-controls="suiteDialog" ${ctx.sample && ctx.template?'':'hidden'}>整套示例</button></div>
        <div class="template-grid" id="pmTemplates" role="group" aria-label="新建方案套版"></div>`}
      ${series?`<label class="pm-series-name">系列名称<input id="pmName" class="input" maxlength="32" placeholder="例如  星河系列吸顶音箱"></label>`:''}
      <div class="pm-search"><strong>${single?'选择型号':'选择单品档案'}</strong><input id="pmFilter" type="search" class="input" aria-label="筛选产品" placeholder="搜索型号或名称"></div>
      <div id="pmList" role="group" aria-label="已建档产品"></div>
      <div class="pm-below"><span id="pmCount"></span>
        <button type="button" id="pmExcel" class="link-btn">从 Excel 建档</button>
        <button type="button" id="pmNew" class="link-btn">新建型号</button>
      </div>
      ${series?'<label class="pm-series-name" id="pmFirstRow" hidden>首款型号<select class="input" id="pmFirst"></select></label>':''}
      ${single?'':`<div id="pmScope">
        <label>出图范围<select class="input" id="pmTarget"><option value="both">主图和详情页</option><option value="main">仅主图</option><option value="detail">仅详情页</option></select></label>
        <label id="pmCountRow">主图数量<select class="input" id="pmMainCount">${Array.from({length:20},(_,i)=>`<option value="${i+1}" ${i===5?'selected':''}>${i+1} 张</option>`).join('')}</select></label>
      </div>`}
      <p class="pm-note" id="pmNote"></p></div>
      <div class="pm-body" id="pmReview" hidden></div>
      <p id="pmError" role="alert" hidden></p>
      <footer><button type="button" class="link-btn" id="pmReturn" hidden>返回修改</button><span id="pmMessage" role="status"></span>
      <button type="button" class="btn btn--primary" id="pmNext"></button></footer>`;
    let pending;
    if (!single) {
      const grid=$('pmTemplates');
      templateCards(grid,ctx.templates,ctx.template,mode,template=>{
        ctx.template=template.id;
        for (const card of grid.children) {
          const active=card.dataset.template===ctx.template;
          card.classList.toggle('is-selected',active);
          card.setAttribute('aria-pressed',String(active));
        }
      });
      $('pmSuite').onclick=()=>showSuite(mode,ctx.template);
      root.onclose=()=>{ if (!busy) clearTemplateCards(grid); };
    }
    const byId=new Map(list.map(p=>[p.id,p]));
    function updateFirst() {
      if (!series) return;
      const first=$('pmFirst');
      const previous=first.value;
      first.replaceChildren(...[...selected.keys()].map(id=>new Option(byId.get(id).model || id,id)));
      if (selected.has(previous)) first.value=previous;
      $('pmFirstRow').hidden=selected.size<2;
    }
    function update(){
      if (!single) $('pmCountRow').hidden=$('pmTarget').value==='detail';
      $('pmCount').textContent=single?'已选 '+selected.size+' 款':'已选 '+selected.size+' / 8 款';
      $('pmNote').textContent=single?'已有方案会直接打开。新方案使用当前型号的主图，保存前可编辑每一屏。':
        series?'同系列共用一套主图和详情页，首款排在最前。'+
          ($('pmTarget').value!=='detail' && Number($('pmMainCount').value)>=5 ? '第 5 张主图使用首款原图，纯白底，无文字和 Logo。' : ''):
          '每款数量按实际交付填写。只创建新的套装档案，不改原始产品。';
      $('pmNext').disabled=busy || !ctx.template || selected.size<(single?1:2) || series && !$('pmName').value.trim();
      $('pmNext').textContent=busy?'处理中…':pending?'确认创建并预览':single?'编辑单品主图与详情页':'核对图片与参数';
      $('pmReturn').hidden=!pending;
      $('pmClose').disabled=$('pmReturn').disabled=busy;
      $('pmForm').inert=busy;
    }
    function error(message='') {
      $('pmError').hidden=!message;
      $('pmError').textContent=message;
    }
    function draw() {
      const q=$('pmFilter').value.trim().toLowerCase();
      const choices=list.filter(p=>[p.title,p.model,p.id].some(s=>s?.toLowerCase().includes(q)));
      $('pmList').innerHTML=choices.map(p=>{
        const name=p.model || p.id;
        return `<div class="pm-item"><label><input type="${single?'radio':'checkbox'}" name="pmPick" value="${h(p.id)}" ${selected.has(p.id)?'checked':''}>
          <span><strong>${h(name)}</strong><small>${h([p.title,p.id].filter((s,i,a)=>s && s!==name && a.indexOf(s)===i).join(' · '))}</small></span></label>
          ${mode==='kit'?`<label class="pm-qty" ${selected.has(p.id)?'':'hidden'}>数量<input type="number" min="1" max="99" class="input" value="${h(selected.get(p.id)??1)}"></label>`:''}</div>`;
      }).join('') || `<p>${q?'没有匹配的单品。':'还没有可选的单品，请先新建型号或从 Excel 建档。'}</p>`;
      update();
    }
    $('pmFilter').oninput=draw;
    $('pmList').onchange=e=>{
      const box=e.target;
      if (box.name!=='pmPick') return;
      error();
      if (single) selected.clear();
      if (box.checked && selected.size>=max) {
        box.checked=false;
        return error('一次最多选择 8 个型号。');
      }
      if (box.checked) selected.set(box.value,1);
      else selected.delete(box.value);
      const qty=box.closest('.pm-item').querySelector('.pm-qty');
      if(qty){qty.hidden=!box.checked;qty.querySelector('input').value='1';}
      updateFirst();
      update();
    };
    $('pmList').oninput=e=>{
      if (e.target.type==='number') selected.set(e.target.closest('.pm-item').querySelector('[name="pmPick"]').value,Number(e.target.value));
    };
    $('pmForm').oninput=update;
    $('pmClose').onclick=()=>root.close();
    if (previous.length) $('pmReopen').onclick=()=>{root.close();select($('pmSaved').value,false);};
    for (const [id,action] of [['pmNew','btnNewSku'],['pmExcel','openSheetFill']]) {
      $(id).onclick=()=>{root.close();document.getElementById(action).click();};
    }
    $('pmReturn').onclick=()=>{
      pending=null;
      $('pmForm').hidden=false;
      $('pmReview').hidden=true;
      $('pmMessage').textContent='';
      error();
      update();
    };
    $('pmNext').onclick=async()=>{
      if (busy || $('pmNext').disabled) return;
      error();
      if (single) { root.close(); return select([...selected.keys()][0],true); }
      busy=true;
      update();
      try {
        if (pending) {
          const result=await send(pending);
          root.close();
          clearTemplateCards($('pmTemplates'));
          await created(result.sku,pending.template);
          return;
        }
        if (!output()) {
          root.close();
          try { await pickOutput('选择电商出图目录'); } finally { root.showModal(); }
          if (!output()) return;
        }
        const target=$('pmTarget').value;
        const order=[...selected.keys()];
        if (series) order.unshift(...order.splice(order.indexOf($('pmFirst').value),1));
        const body={mode,template:ctx.template,target,outRoot:output(),...(series && {seriesName:$('pmName').value.trim()}),
          ...(target!=='detail' && {count:Number($('pmMainCount').value)}),
          members:order.map(sku=>({sku,...(!series && {quantity:selected.get(sku)})}))};
        const data=await send(body);
        $('pmReview').innerHTML=`<h3>${series?h(body.seriesName):'套装清单'}</h3>
          <p>将新建独立档案「${h(data.sku)}」，原产品保持不变。${series?'请确认它们属于同一系列，并核对原图和参数。':''}</p>
          ${data.products.map(p=>`<div class="pm-check"><img alt="" src="data:image/jpeg;base64,${p.photo}"><div>
          <strong>${h(p.model)}${series?'':' × '+p.quantity}</strong> ${h(p.title===p.model?'':p.title)}
          <details${p.facts.length<=3?' open':''}><summary>${p.facts.length} 项资料</summary>${p.facts.map(f=>`<div>${h(f)}</div>`).join('')}</details></div></div>`).join('')}
          ${data.issues.map(i=>`<p>${h(i)}</p>`).join('')}`;
        $('pmMessage').textContent=[ctx.templates.find(t=>t.id===body.template)?.name,data.mainCount && '主图 '+data.mainCount+' 张',data.detailCount && '详情 '+data.detailCount+' 屏'].filter(Boolean).join(' · ');
        $('pmForm').hidden=true;
        $('pmReview').hidden=false;
        $('pmReview').scrollTop=0;
        pending={...body,review:data.review};
      } catch(e) {
        if (root.open) error(e.message);
        else notify(e.message,'err');
      } finally {busy=false;update();}
    };
    updateFirst();
    draw();
    root.showModal();
    (series?$('pmName'):$('pmFilter')).focus();
  }
  for (const b of panel.querySelectorAll('button')) b.onclick=()=>show(b.dataset.productMode);
  return {show};
}
