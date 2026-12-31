import { reuseNote } from './ai-reuse.js';

const platformName = id=>id==='jd'?'京东':'拼多多';
const btn = (action,text,style='outline',extras='')=>`<button type="button" data-action="${action}" class="btn btn--${style}" ${extras}>${text}</button>`;
const svg = body=>`<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const refresh = svg('<path d="M21 11a9 9 0 1 0-2 7M21 5v6h-6"/>');
const trash = svg('<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>');
const plus = svg('<path d="M12 5v14M5 12h14"/>');
const folder = svg('<path d="M3 19h18V7H10L8 5H3z"/>');
const chevron = svg('<path d="m9 6 6 6-6 6"/>');
const list = items=>items?.length?'<ul>'+items.map(i=>'<li>'+i+'</li>').join('')+'</ul>':'';
const range = n=>Array.from({length:n},(_,i)=>i);

export function initListing({root,api,showToast,escapeText:esc,switchMainView,getConfig,getSku,pickDefaultOutput}) {
  let scope='', state={products:[],drafts:[]}, draft, order, view='form', mode='studio', platform='jd', sku='', brief='';
  let visual=true,budget=null;
  const imageReady=()=>!!getConfig()?.ai?.image?.configured;
  const sceneCount=()=>mode==='local'||!visual||mode==='studio'&&!imageReady()?0:(budget??3);
  const titleFor=s=>({hero:'全景主视觉',focus:'主体特写',signal:'声音处理',flow:'系统流程',metrics:'参数解读',gallery:'外观展示',white:'纯白底'}[s.layout]);
  const sceneFor=s=>s.setting?.space||({ink:'深色',linen:'暖白',studio:'影棚',meeting:'会议桌'}[s.scene])||(s.layout==='white'?'仅原图':'已存场景');
  let ticket, receipt, instruction='', dirty=false, busy=false, generation=0;
  const $ = s=>root.querySelector(s);
  const url = (action,params)=>'/api/listing/'+action+'?'+new URLSearchParams({outputId:scope,...params});
  const post = (action,payload)=>api('/api/listing/'+action,{method:'POST',body:JSON.stringify({outputId:scope,...payload})});
  const reference = ()=>({id:draft.id,version:draft.version});
  const canLeave = action=>!dirty || confirm('商品信息或图片顺序尚未保存，确定放弃修改并'+action+'吗？');
  const locked = ()=>draft?.status==='recorded';
  const status = (text,error=false)=>{
    const banner=$('.ls-message');
    if (!banner) return;
    banner.hidden=!text;
    banner.textContent=text;
    banner.classList.toggle('ls-error',error);
    if (error) banner.scrollIntoView({block:'nearest'});
  };
  function setDraft(row) {
    draft=row;
    instruction='';
    dirty=false;
    ticket=receipt=null;
    order=row?{main:range(row.main),detail:range(row.detail)}:null;
  }
  async function reload() {
    const num=++generation;
    const result=await api(url('list'));
    if (generation!==num) return;
    state=result;
    if (!state.products.some(p=>p.id===sku)) {
      sku=state.products.find(p=>p.id===getSku())?.id || state.products[0]?.id || '';
    }
    if (!draft) render();
  }
  async function sync() {
    const next=getConfig()?.outputId || '';
    if (scope!==next) {
      scope=next;
      generation++;
      setDraft(null);
      instruction=brief=sku='';
      state={products:[],drafts:[]};
      render();
    }
    if (!scope) return render();
    if (busy || draft) return;
    try { await reload(); } catch (err) {render();status(err.message,true);}
  }
  function history() {
    return `<aside class="ls-panel ls-history">
      <div class="ls-bar"><h3>本机草稿 <small>${state.drafts.length}</small></h3>${btn('reload',refresh+'刷新','ghost')}</div>
      ${state.drafts.length ? '<div class="ls-list">'+state.drafts.map(d=>`<div class="ls-entry">
        <button type="button" data-action="resume" data-id="${esc(d.id)}">
          <span><b>${platformName(d.platform)}</b> · ${d.status==='recorded'?'已登记':d.mode==='mcp'?'外部 AI':'本机'} · ${new Date(d.updated).toLocaleString('zh-CN')}</span>
          <strong>${esc(d.title||d.sku)}</strong><small>${esc(d.sku)}${d.redesigned?' · 单屏新稿':d.visual?' · 视觉策划':''}</small>
        </button>
        ${d.status==='draft'?`<button type="button" data-action="delete" data-id="${esc(d.id)}" aria-label="删除${platformName(d.platform)}草稿 ${esc(d.title||d.sku)}">${trash}删除</button>`:''}
      </div>`).join('')+'</div>' :
      `<div class="ls-empty">${folder}<strong>还没有上架草稿</strong><p>生成后会保存在这里，可随时回来补充价格、库存或调整图片。</p></div>`}
    </aside>`;
  }
  function visualForm() {
    const can=mode==='mcp'||imageReady();
    return `<section class="ls-design">
      <div class="ls-bar"><h3>AI 商品视觉策划</h3><div class="ls-choices">
        ${btn('visual','逐屏设计','outline',`data-key="on" aria-pressed="${visual}"`)}
        ${btn('visual','常规组图','outline',`data-key="off" aria-pressed="${!visual}"`)}
      </div></div>
      ${visual?`<p>${platform==='jd'?'京东 · 先看整套产品，再讲使用、连接和参数。':'拼多多 · 突出用途、配置差异和安装条件。'}主图 5 张，详情按需分屏，支持单屏重做。商品使用原图，白底图无背景、文字和标识。</p>
        <label class="ls-budget">AI 自动生成空场景<select id="lsBudget" ${can?'':'disabled'}>${[0,1,2,3,4,5,6].map(n=>`<option value="${n}" ${sceneCount()===n?'selected':''}>${n?'最多 '+n+' 张':'不生成新场景'}</option>`).join('')}</select></label>
        <small>${!can?'未配置场景生图模型，可使用影棚底色或已保存的场景。':mode==='mcp'?'由客户端按用途生成不同场景，按客户端计费。':'按商品用途选择环境和光线。生图前另行确认描述和张数，可能计费。'}</small>`:
        '<p>沿用当前商品的常规组图方案和可用素材。</p>'}
    </section>`;
  }
  function createForm() {
    const names={studio:'内置 AI',mcp:'外部 AI（MCP）',local:'本机填入'};
    return `<div class="ls-grid"><section class="ls-panel">
      <h3>准备新商品</h3>
      <div class="ls-section"><strong>上架平台</strong>
        <div class="ls-options">${['jd','pdd'].map(p=>`<button type="button" data-action="platform" data-key="${p}" aria-pressed="${platform===p}">
          <b>${platformName(p)}</b><span>${p==='jd'?'售价 · 库存':'单买价 · 拼团价 · 库存'}</span></button>`).join('')}</div>
      </div>
      <label class="ls-section">已建档的产品或套装<select id="lsSku" ${!sku?'disabled':''}>
        ${state.products.map(p=>`<option value="${esc(p.id)}" ${sku===p.id?'selected':''}>${esc(p.id+(p.title && p.title!==p.id?' · '+p.title:''))}</option>`).join('') || '<option>请先在电商详情页添加自有产品</option>'}</select></label>
      <p>使用已保存的资料和原图。${btn('ecom','管理产品与组图','ghost')}</p>
      <div class="ls-section"><strong>制作方式</strong><div class="ls-choices">${Object.entries(names).map(([k,v])=>btn('mode',v,'outline',`data-key="${k}" aria-pressed="${k===mode}"`)).join('')}</div></div>
      ${mode==='local'?'<p>直接使用产品资料和本机排版，不调用模型。</p>':`<p>${mode==='mcp'?'用已连接的客户端生成草稿。完成后刷新草稿列表。':'用文字模型填写商品信息、选择产品图和编排顺序。先预览发送内容。'}${btn('setup',mode==='mcp'?'连接客户端':'设置模型','ghost')}</p>
        ${visualForm()}
        <label class="ls-section">上架要求（可选）<textarea id="lsBrief" rows="3" maxlength="800" placeholder="例如，面向小型会议室，首图展示整套设备，详情先介绍拾音，再介绍扩声。">${esc(brief)}</textarea></label>`}
      <div class="ls-row ls-section">${btn('prepare',mode==='local'?'生成本机草稿与组图':mode==='mcp'?'预览外部 AI 任务':'预览发送内容'+chevron,'primary',sku?'':'disabled')}</div>
      ${instruction ? `<div class="ls-note ls-section"><strong>将下方指令交给已连接的 AI，15 分钟内有效。</strong><textarea readonly rows="5">${esc(instruction)}</textarea>${btn('copy','复制任务指令')} ${btn('reload','刷新草稿','primary')}</div>`:''}
    </section>${history()}</div>`;
  }
  const input = (k,label,max,n=0)=>`<label>${label}${n?`<textarea data-field="${k}" maxlength="${max}" rows="${n}">${esc(draft.fields[k])}</textarea>`:
    `<input data-field="${k}" maxlength="${max}" value="${esc(draft.fields[k])}">`}</label>`;
  function rows(k) {
    const specs=k==='skus';
    const columns=specs?[['name','规格名称'],['code','商家编码'],['price',draft.platform==='pdd'?'单买价（元）':'售价（元）'],
      ...(draft.platform==='pdd'?[['groupPrice','拼团价（元）']]:[]),['stock','库存']]:[['name','属性名'],['value','属性值']];
    return `<div class="ls-bar ls-section"><h3>${specs?'规格、价格与库存':'商品属性'}</h3>${btn('add',plus+(specs?'规格':'属性'),'ghost',`data-key="${k}"`)}</div>
      <div class="ls-table"><table><thead><tr>${columns.map(([,v])=>'<th>'+v+'</th>').join('')}<th>操作</th></tr></thead>
      <tbody>${draft.fields[k].map((row,i)=>`<tr>${columns.map(([name,label])=>`<td><input aria-label="${label} ${i+1}" data-key="${k}" data-index="${i}" data-field="${name}" value="${esc(row[name])}" maxlength="${specs?100:300}"></td>`).join('')}
        <td>${btn('remove','移除','ghost',`data-key="${k}" data-index="${i}"`)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function form() {
    return `<fieldset class="ls-panel" ${locked()?'disabled':''}>
      <h3>商品信息</h3><p>编辑这里的店铺信息不会修改成品图。图中文字有误时，请修改产品资料后重新制作。</p>
      ${input('title','商品标题',120)}${input('subtitle','副标题',120)}
      <div class="ls-trio">${input('category','建议类目',160)}${input('brand','品牌',100)}${input('model','商品型号',100)}</div>
      ${input('description','商品描述',4000,4)}
      ${rows('skus')}<p>价格、库存和商家编码请按店铺实际情况填写。套装内的设备不拆成可选规格。</p>
      ${rows('attributes')}
      ${input('freight','运费模板',160)}${input('afterSale','售后说明',500,2)}
    </fieldset>`;
  }
  const picture = (kind,i)=>url('image',{...reference(),kind,index:i});
  const position=(k,i)=>draft.positions?.[k]?.[i]??i;
  const screen=(k,i)=>draft.plan?.visual?.[k]?.[position(k,i)];
  const movable=(k,i)=>!draft.visual||!!screen(k,i)&&(k!=='main'||![0,4].includes(position(k,i)));
  function caption(k,i) {
    if(!draft.visual) return '';
    const s=screen(k,i);
    if(!s) return '<div class="ls-screen"><b>技术参数</b><small>随原始资料生成</small></div>';
    const pin=draft.locks?.includes(k+':'+position(k,i));
    const args=`data-key="${k}" data-index="${i}"`;
    return `<div class="ls-screen"><b>${esc(s.title||'商品白底图')}</b><small>${titleFor(s)} · ${esc(sceneFor(s))}</small>
      ${s.scene==='generate'?btn('plate','查看 AI 空景','ghost',args):''}
      ${locked()?'':`<div class="ls-row">${btn('redesign','单屏重做','outline',args+(pin?' disabled':''))}${btn('lock',pin?'解锁':'锁定','ghost',args)}</div>`}
      </div>`;
  }
  function gallery(kind,label) {
    return `<section class="ls-panel"><h3>${label} <small>${order[kind].length} 张</small></h3>
      <div class="ls-gallery">${order[kind].map((idx,i)=>`<figure>
        <button type="button" class="ls-picture" data-action="zoom" data-key="${kind}" data-index="${idx}"><img src="${picture(kind,idx)}" alt="${label} ${i+1}"></button>
        <figcaption><b>${i===0 && kind==='main'?'首图':String(i+1).padStart(2,'0')}</b>
          ${locked()?'':[-1,1].map(delta=>btn('move',delta===-1?'前移':'后移','ghost',`data-key="${kind}" data-index="${i}" data-delta="${delta}" ${order[kind][i+delta]===undefined||!movable(kind,idx)||!movable(kind,order[kind][i+delta])?'disabled':''}`)).join('')}</figcaption>
        ${caption(kind,idx)}
      </figure>`).join('')}</div></section>`;
  }

  function review() {
    const {fields:f,errors,warnings}=draft;
    const pdd=draft.platform==='pdd';
    return `<section class="ls-panel">
      <h3>核对本次商品</h3>
      <div class="ls-summary"><div><h4>${esc(f.title)}</h4><p>${[f.brand,f.category,f.model].filter(Boolean).map(esc).join(' · ')}</p>
      <p>${esc(f.subtitle)}</p></div>
      ${f.skus.map(s=>`<p><b>${esc(s.name||'单规格')}</b>　${pdd?'单买':'售价'} ¥${esc(s.price||'—')}　${pdd?'拼团 ¥'+esc(s.groupPrice||'—')+'　':''}库存 ${esc(s.stock||'—')}</p>`).join('')}
      <div class="ls-strip">${['main','detail'].map(k=>order[k].map(idx=>`<button type="button" data-action="zoom" data-key="${k}" data-index="${idx}"><img alt="${k==='main'?'主图':'详情'}" src="${picture(k,idx)}"></button>`).join('')).join('')}</div>
      <details><summary>查看完整文案、属性、运费和售后</summary><p>${esc(f.description)}</p>
      ${list(f.attributes.map(a=>esc(a.name)+'　'+esc(a.value)))}<p>运费模板　${esc(f.freight||'未选')}　售后　${esc(f.afterSale||'未填')}</p></details></div>
      ${locked()?`<div class="ls-note">已由用户登记提交，商品编号 ${esc(draft.goodsId)}。审核与在售状态请以平台为准。</div>`:`
        ${errors.length?'<div class="ls-note ls-error"><b>先回到商品信息补齐</b>'+list(errors.map(esc))+'</div>':''}
        ${warnings.length?'<div class="ls-note"><b>请核对</b>'+list(warnings.map(esc))+'</div>':''}
        <h3 class="ls-section">前往${platformName(draft.platform)}商家后台</h3>
        <p>登录后选择店铺和类目，打开一个新商品编辑页。工作台只填能识别的空白项。请在官方页面检查所有内容并亲自点击发布。</p>
        <div class="ls-row ls-section">${btn('open','打开商家后台',ticket?'outline':'primary',errors.length?'disabled':'')}
        ${btn('fill','核对并授权填表',ticket?'primary':'outline',ticket?'':'disabled')}</div>
        ${receipt?`<div class="ls-note">${esc(receipt.message)}
          <p><b>已填写或选择</b>　${receipt.filled.map(esc).join('、')||'无'}</p>
          <p><b>请手动核对</b>　${receipt.skipped.map(esc).join('、')||'无'}</p></div>`:''}
        <details class="ls-section"><summary>已在平台提交？登记商品编号</summary>
        <p>仅作本机记录，登记后锁定草稿。审核与在售状态以平台为准。</p>
        <div class="ls-row"><input id="lsGoods" inputmode="numeric" maxlength="32" aria-label="平台商品编号" placeholder="平台返回的数字商品编号">${btn('record','登记已提交')}</div></details>`}
      </section>`;
  }
  function proof() {
    return `<div class="ls-bar ls-proof"><div><strong>${draft.visual?'AI 商品视觉策划':'组图预览'}</strong>
      <p>${draft.visual?'重做后另存新稿，保留其余画面和商品信息。首图、白底图、参数表位置固定。':'按上架顺序检查手机阅读效果。'}</p></div>
      <div class="ls-row">${draft.parentId?btn('compare','对比原稿'):draft.redesigned?'<small>原稿已删除</small>':''}${btn('phone','手机预览','primary')}</div></div>
      ${draft.visual&&draft.warnings.length?`<details class="ls-qc"><summary>成图检查 · ${draft.warnings.length} 项待核对</summary>${list(draft.warnings.map(esc))}</details>`:''}`;
  }
  function editor() {
    return `<div class="ls-bar ls-draft"><div><h3>${platformName(draft.platform)}　${esc(draft.sku)}</h3><p>${esc(draft.template)} · ${draft.main} 张主图 · ${draft.detail} 张详情图</p></div>
      <div class="ls-row">${btn('folder',folder+'原成品')}${btn('export','按当前顺序导出图片')}${locked()?'':btn('save',dirty?'保存修改':'已保存','outline',dirty?'':'disabled')}</div></div>
      <div class="ls-tabs">${[['form','商品信息'],['pictures','主图与详情'],['review','核对与发布']].map(([v,label],i)=>btn('tab',(i+1)+'　'+label,'ghost',`data-key="${v}" aria-pressed="${view===v}"`)).join('')}</div>
      ${view==='form'?form():view==='pictures'?proof()+gallery('main','轮播主图')+gallery('detail','详情切片'):review()}
      ${view==='review'?'':`<div class="ls-row ls-bottom"><span>${view==='pictures'?'点击图片放大，按前移或后移调整顺序':'切换到下一步时自动保存本机草稿'}</span>
        ${btn('tab',(view==='form'?'核对组图':'核对与发布')+chevron,'primary',`data-key="${view==='form'?'pictures':'review'}"`)}</div>`}`;
  }
  function render() {
    root.innerHTML=`<div class="ls-wrap"><header class="ls-bar"><div><h2>AI 智能商品上架中心</h2>
      <p>${draft?(locked()?'已登记提交 · 以平台状态为准':'本机草稿 · 尚未由工作台提交'):'用已保存的产品资料制作商品信息、轮播主图和详情页，最终由你确认发布。'}</p></div>
      ${draft?btn('back','返回草稿列表'):''}</header>
      <div class="ls-message" role="status" hidden></div>
      <div class="ls-content">${!scope?`<div class="ls-panel"><h3>先选择默认输出目录</h3><p>主图和详情页会保存到此目录。切换目录后，草稿列表也会随之切换。</p>${btn('directory','选择目录','primary')}</div>`:draft?editor():createForm()}</div></div>`;
  }
  function popup(title,html,ok,requireCheck=false,accept,canReuse=false) {
    return new Promise(resolve=>{
      const d=document.createElement('dialog');
      d.className='ls-dialog';
      d.innerHTML=`<h3>${title}</h3>${html}<form method="dialog" class="ls-row">
        <button class="btn btn--outline" value="cancel">${ok?'取消':'关闭'}</button>
        ${canReuse?'<button class="btn btn--primary" value="reuse">复用本机方案并制作组图</button>':''}
        ${ok?`<button class="btn btn--${canReuse?'outline':'primary'}" value="yes" ${requireCheck?'disabled':''}>${ok}</button>`:''}</form>`;
      root.append(d);
      if (requireCheck) d.querySelector('input').onchange=e=>d.querySelector('button[value=yes]').disabled=!e.target.checked;
      d.onclose=()=>{ const yes=d.returnValue==='yes';if(yes) accept?.(d);d.remove();resolve(canReuse&&d.returnValue==='reuse'?'reuse':yes); };
      d.showModal();
    });
  }
  const taskParams=()=>({platform,mode,sku,brief:mode==='local'?'':brief,visual:mode!=='local' && visual,sceneBudget:sceneCount()});
  async function removeDraft(id) {
    const d=state.drafts.find(item=>item.id===id),outputId=scope;
    if (draft || d?.status!=='draft') return;
    generation++;
    const hasCopies=state.drafts.some(item=>item.parentId===id);
    const ok=await popup('删除这份本机草稿？',
      `<h4 class="ls-delete-title">${esc(d.title||d.sku)}</h4>
      <p>${platformName(d.platform)} · ${esc(d.sku)} · ${new Date(d.updated).toLocaleString('zh-CN')}</p>
      <p>删除后无法恢复。产品资料、已导出的图片和平台商品都会保留。</p>
      ${hasCopies?'<p>单屏新稿会保留，但无法再和这份原稿对比。</p>':''}`,'确认删除');
    if (!ok) return;
    if (draft || scope!==outputId || getConfig()?.outputId!==outputId) throw new Error('请刷新列表后重新确认。');
    const scroll=$('.ls-list').scrollTop;
    try {
      await post('delete',{id,version:d.version,confirmed:true});
    } catch (err) {
      if (err.httpStatus===409) await reload();
      throw err;
    }
    if (scope!==outputId || draft) return;
    state.drafts=state.drafts.filter(item=>item.id!==id);
    render();
    if ($('.ls-list')) $('.ls-list').scrollTop=scroll;
    showToast('已删除本机草稿。','ok');
  }
  async function prepare(request=taskParams()) {
    let row;
    if (request.mode==='local') {
      status('正在整理资料、制作主图和详情切片…');
      row=await post('local',request);
    } else {
      const external=request.mode==='mcp';
      const p=await post('preview',request);
      const accepted=await popup(external?'核对外部 AI 可读取的资料':p.reuse?.available?'复用文字策划或重新生成':'核对本次发送内容',
        `<p>${esc(p.model)}　${esc(p.endpoint||'')}</p><pre>${esc(p.instructions)}\n\n${esc(p.prompt)}</pre>
        ${p.reuse?.enabled?`<p>${esc(reuseNote(p.reuse))} 仅复用文字策划，生图仍需单独确认。</p>`:''}`,
        external?'生成任务指令':p.reuse?.available?'重新发送一次':'确认发送一次并制作组图',false,null,!!p.reuse?.available);
      if (!accepted) return;
      if (external) {
        const task=await post('task',{...request,token:p.token,confirmed:true});
        if(draft) { setDraft(null); await reload(); }
        instruction=task.instruction;
        render();
        $('.ls-note').scrollIntoView({block:'nearest'});
        return;
      }
      const reuseText=accepted==='reuse';
      status(reuseText?'正在本机核对并复用文字方案…':'正在请求文字模型并生成主图和详情切片，请稍候…');
      row=await post('generate',{...request,token:p.token,confirmed:true,reuseText});
      if (row.status==='awaiting_scenes') {
        const n=row.jobs.length;
        const yes=await popup('核对 '+n+' 张 AI 空场景',
          `<p>${esc(row.model)}　${esc(row.endpoint)}</p><p>本次将单独请求 ${n} 次生图，可能产生费用。生图服务只收到以下环境描述。确认后请等待，避免重复付费。</p>
          ${row.jobs.map(job=>`<h4>${job.key.startsWith('main')?'主图':'详情'} ${job.slots[0].number}</h4><p>${esc(job.prompt)}</p>`).join('')}`,'确认生成 '+n+' 张');
        if (!yes) { status('已取消生图，未发出生图请求。');return; }
        status('正在生成空场景并合成原图，请勿重复提交…');
        row=await post('scenes',{token:row.token,confirmed:true});
      }
    }
    setDraft(row);
    view=row.visual?'pictures':'form';
    render();
    root.scrollTop=0;
    showToast('商品与组图已保存在本机，请核对销售资料。','ok');
  }
  async function redesign(kind,i) {
    const s=screen(kind,i);
    const index=position(kind,i);
    const options=['studio','mcp'].map(m=>`<option value="${m}" ${m===draft.mode?'selected':''}>${m==='studio'?'内置 AI':'外部 AI（MCP）'}</option>`).join('');
    let request;
    const ok=await popup('单屏重做 · '+(kind==='main'?'主图':'详情')+(order[kind].indexOf(i)+1),
      `<p>${esc(s.title||'商品白底图')} · 其余画面、锁定状态、商品信息均保留。重做会另存一份草稿。</p>
      <label>制作方式<select class="input" id="lsRemaker">${options}</select></label>
      ${s.layout==='white'?'<p>白底图仅调整取景或整机视角，不调用生图。</p>':
        `<label><input type="checkbox" id="lsNewScene" ${s.scene!=='generate'&&(draft.mode==='mcp'||imageReady())?'checked':''}> 允许生成一个新场景（可能计费）</label>
          ${s.scene==='generate'?'<p>当前场景可复用。只改文字或构图时可填写「保留原场景」，无需重新生图。</p>':''}`}
      <label>调整方向<textarea id="lsRedoBrief" class="input" rows="3" maxlength="800" placeholder="${s.layout==='white'?'例如，放大主体，减少留白':'例如，换成培训教室，突出讲台拾音，画面更明亮'}"></textarea></label>`,
      '预览本次任务',false,d=>{
        request={mode:d.querySelector('#lsRemaker').value,brief:d.querySelector('#lsRedoBrief').value,
          sceneBudget:d.querySelector('#lsNewScene')?.checked?1:0,visual:true,sku:draft.sku,platform:draft.platform};
      });
    if(!ok) return;
    await save();
    render();
    return prepare({...request,redesign:{...reference(),kind,index}});
  }
  async function save() {
    if (!dirty) return;
    const row=await post('save',{...reference(),fields:draft.fields,...order});
    setDraft(row);
  }
  function mark() {
    dirty=true;
    ticket=receipt=null;
    const b=$('[data-action="save"]');
    if (b) { b.disabled=false;b.textContent='保存修改'; }
  }
  root.addEventListener('input',e=>{
    const el=e.target;
    if(el.id==='lsBudget') { budget=Number(el.value);instruction='';$('.ls-note')?.remove(); }
    if (el.id==='lsBrief' || el.id==='lsSku') {
      if (el.id==='lsBrief') brief=el.value;
      else sku=el.value;
      instruction='';
      $('.ls-note')?.remove();
    }
    if (draft && el.dataset.field) {
      const {key,index,field}=el.dataset;
      (key?draft.fields[key][index]:draft.fields)[field]=el.value;
      mark();
    }
  });
  async function run(action,{key,id,index,delta}) {
    switch (action) {
      case 'directory':
        if (await pickDefaultOutput() && scope) await reload();
        return;
      case 'setup': switchMainView(mode==='mcp'?'mcp':'settings');return;
      case 'ecom': switchMainView('ecom');return;
      case 'mode': mode=key; instruction='';break;
      case 'platform': platform=key; instruction='';break;
      case 'prepare': return prepare();
      case 'visual': visual=key==='on';instruction='';break;
      case 'phone': return popup('手机预览 · '+platformName(draft.platform),
        `<div class="ls-phone"><div>${order.main.map(i=>`<img src="${picture('main',i)}" alt="轮播主图">`).join('')}</div>
        <h4>${esc(draft.fields.title)}</h4>${order.detail.map(i=>`<img src="${picture('detail',i)}" alt="商品详情">`).join('')}</div>`);
      case 'compare': {
        const parent=await api(url('draft',{id:draft.parentId}));
        const {kind,index:pos}=draft.redesigned;
        const old=parent.positions[kind].indexOf(pos),i=draft.positions[kind].indexOf(pos);
        return popup('单屏对比',`<div class="ls-comparison"><div>原稿<img src="${url('image',{id:parent.id,version:parent.version,kind,index:old})}"></div>
          <div>新稿<img src="${picture(kind,i)}"></div></div>`);
      }
      case 'lock': {
        const pos=position(key,Number(index));await save();
        setDraft(await post('lock',{...reference(),kind:key,index:pos}));break;
      }
      case 'redesign': return redesign(key,Number(index));
      case 'plate': return popup('AI 空场景 · '+esc(sceneFor(screen(key,Number(index)))),
        `<p>请确认没有额外商品、文字和标识，并检查台面与产品摆放是否吻合。</p><img alt="AI 空场景" src="${url('plate',{...reference(),kind:key,index:position(key,Number(index))})}">`);
      case 'copy': await navigator.clipboard.writeText(instruction); showToast('上架任务指令已复制。','ok'); return;
      case 'reload': await reload();showToast('本机草稿已刷新。','ok');return;
      case 'delete': return removeDraft(id);
      case 'resume': setDraft(await api(url('draft',{id})));view='form';root.scrollTop=0;break;
      case 'back':
        if (!canLeave('返回列表')) return;
        setDraft(null);instruction='';root.scrollTop=0;render();return reload();
      case 'export': {
        await save();
        render();
        const result=await post('export',reference());
        status('已按当前顺序导出图片至 '+result.folder);
        return;
      }
      case 'folder': return api('/api/open-folder',{method:'POST',body:JSON.stringify({path:draft.outDir})});
      case 'save': await save();showToast('已保存商品草稿。','ok');break;
      case 'tab': await save();view=key;root.scrollTop=0;break;
      case 'add':
        if (draft.fields[key].length>=(key==='skus'?24:64)) throw new Error('已达到最大行数。');
        draft.fields[key].push({});mark();break;
      case 'remove': draft.fields[key].splice(Number(index),1);mark();break;
      case 'move': {
        const i=Number(index),j=i+Number(delta),arr=order[key];
        [arr[i],arr[j]]=[arr[j],arr[i]];mark();break;
      }
      case 'zoom': await popup(key==='main'?'轮播主图':'详情切片',`<img alt="商品组图" src="${picture(key,index)}">`);return;
      case 'open': {
        ticket=null;
        const info=await post('open',reference());
        ticket=info.token;receipt=null;render();status(info.message);return;
      }
      case 'fill': {
        if (!await popup('确认本次填写与图片上传',
          `<h4>${platformName(draft.platform)} · ${esc(draft.fields.title)}</h4><p>将向商家编辑页填写已核对的信息，并选择 ${draft.main} 张主图和 ${draft.detail} 张详情图。平台可能立即上传图片或保存草稿。工作台不会点击发布。</p>
          <label><input type="checkbox"> 我已核对店铺、类目和价格，且只打开了一个商品发布编辑页。</label>`,'允许本次填写与上传',true)) return;
        const token=ticket;
        ticket=null;
        render();status('正在核对编辑页和图片…');
        receipt=await post('fill',{...reference(),token,confirmed:true});break;
      }
      case 'record': {
        const goodsId=$('#lsGoods').value.trim();
        if (!confirm('确认你已在商家后台提交此商品？登记后本机草稿将锁定。')) return;
        setDraft(await post('record',{...reference(),goodsId,confirmed:true}));break;
      }
    }
    render();
  }
  root.addEventListener('click',async e=>{
    const b=e.target.closest('[data-action]');
    if (!b || busy || b.disabled) return;
    busy=true;
    const action=b.dataset.action;
    const content=$('.ls-content');
    content.inert=true;
    status('');
    try { await run(action,b.dataset); }
    catch (err) { status(err.message,true); }
    finally {
      busy=false;content.inert=false;
      if (scope!==(getConfig()?.outputId||'')) sync();
    }
  });
  root.addEventListener('error',e=>{
    if (e.target.tagName==='IMG') status('图片已移动或发生变化，请重新生成草稿。',true);
  },true);
  function allowLeave(action) {
    if (busy && scope) {
      showToast('请先等待当前上架操作结束。','err');
      return false;
    }
    return canLeave(action);
  }
  function startVisual(preset,external) {
    if(!allowLeave('开始新的视觉策划')) return;
    setDraft(null);
    visual=true;
    mode=external?'mcp':'studio';
    platform=preset?.startsWith('pdd')?'pdd':'jd';
    sku=getSku()||'';
    brief='';budget=null;
    render();
    switchMainView('listing');
  }
  return {sync,startVisual,isDirty:()=>dirty,canLeave:allowLeave};
}
