// A local action is picked by the user from a fixed list. Cloud output is text
// only. No module form data, hidden settings, or previous turns are sent by default.
const areas = {
  pdp: '详情彩页', ecom: '电商详情页', table: '智能选表', kb: '知识库',
  daily: '全部发文平台', xiaohongshu: '小红书', zhihu: '知乎', sohu: '搜狐号',
};
const kinds = {
  template: ['版式模板', '', 128],
  columns: ['常用字段', '型号，颜色，输入方式', 600],
  search: ['常用检索', '例：桌面音箱', 128],
  style: ['语言习惯', '先写具体场景和取舍，不虚构使用经历。', 600],
  keywords: ['限制词与别名', '多个名称用逗号分隔，合计最多出现两次', 600],
  direction: ['文章方向', '例：小桌面上的选购取舍', 300],
};
const kindsFor = scope => ({ pdp: ['template'], ecom: ['template'], kb: ['search'], table: ['columns'] })[scope]
  || ['style','direction','keywords'];
const buttons = {
  pdp: [['pdp.qa','质检当前产品'],['pdp.editor','核对图文'],['pdp.batch','批量质检与出图'],['pdp.products','查找产品']],
  table: [['table.review','核对已选'],['table.list','按清单选产品'],['table.knowledge','从知识库选表']],
  kb: [['kb.products','看产品档案'],['kb.conflicts','核对冲突'],['kb.search','检索原文']],
  daily: [['daily.review','检查当前稿件'],['daily.queue','查看发布队列'],['kb.search','查找引文']],
  listing: [['ecom','编辑产品资料'],['mcp','外部 AI 接入'],['settings.model','设置文字模型']],
  workflows: [['pdp','预览彩页'],['ecom','预览电商页']],
  mcp: [['pdp.mcp','彩页模板与 Logo'],['ecom.mcp','电商模板与 Logo']],
  settings: [['settings.model','定位文字模型'],['kb','打开知识库']],
};
buttons.ecom = buttons.pdp.map(([key,title]) => [key.replace('pdp.', 'ecom.'),title]);
const renderPages = ['pdp','ecom'];
function intent(text, c) {
  const q = text.trim();
  if (!q) return;
  const active = renderPages.includes(c.view) ? c.view : 'pdp';
  const match = q.match(/^(?:请|帮我|请帮我)?(?:在)?(?:知识库)?(?:查找?|检索|搜索?|找)(?:一下)?\s*(?:原文|资料|型号)?[：: ]*(.+)$/i);
  if (/^(请)?(帮我)?(记住|记下|以后|今后)/.test(q)) {
    const platform = Object.keys(areas).find(id => ['xiaohongshu','zhihu','sohu'].includes(id) && q.includes(areas[id]));
    const scope = platform || (c.view === 'daily' ? c.scope : 'daily');
    const value = q.replace(/^(请)?(帮我)?(记住|记下)?(以后|今后)?[，,：:\s]*/, '').replace(/^(小红书|知乎|搜狐号)[：:\s]*/, '');
    if (c.view === 'table' && /列|字段/.test(q)) return ['save','核对字段偏好', { scope:'table',kind:'columns',value:value.replace(/^.*?(?:列|字段)[：:为\s]+/,'') }];
    if (renderPages.includes(c.view) && /模板|版式/.test(q) && c.suggestions.length) return ['save','记住当前模板',c.suggestions[0]];
    if (c.view === 'kb' && /查|搜|检索/.test(q)) return ['save','核对检索偏好',{ scope:'kb',kind:'search',value:value.replace(/^.*?(?:查找|搜索|检索)[：:\s]*/,'') }];
    if (/(限制词|关键词|别名)/.test(value)) return ['save','核对限制词',{scope,kind:'keywords',value:value.replace(/^.*?(?:限制词|关键词|别名)[为：:\s]*/, '')}];
    return ['save','核对写作偏好',{scope,kind:/方向/.test(q)?'direction':'style',value}];
  }
  if (/投稿|发布文章|直接发布|给客户发|发送邮件|自动外发|删除|自动授权/.test(q)) return ['boundary','查看操作范围'];
  if (/商品上架|上架中心|上架草稿|京东上架|拼多多上架/.test(q)) return ['listing','打开 AI 智能商品上架中心'];
  if (/冲突|矛盾|不一致/.test(q)) return ['kb.conflicts','去核对冲突'];
  if (/清单/.test(q)) return ['table.list','打开客户清单'];
  if (/核对已选|选中.*列|隐藏行/.test(q)) return ['table.review','核对表格选择'];
  if (/审稿|审核文章|检查.*(稿|文章|次数|关键词)|限制词|关键词.*几次/.test(q)) return ['daily.review','在本机检查稿件'];
  if (/排期|发布队列/.test(q)) return ['daily.queue','查看发布队列'];
  if (c.externalMode && /质检|出图|生成.*(彩页|详情页)/.test(q)) return ['mcp','查看外部 AI 调用说明'];
  if (/批量.*(质检|出图)/.test(q)) return [active+'.batch','打开批量质检'];
  if (/质检|检查.*(产品|彩页|素材)/.test(q)) return [active+'.qa','在本机质检产品'];
  if (/档案/.test(q)) return ['kb.products','查看产品档案'];
  if (/业务记忆|偏好/.test(q)) return ['memory','查看业务记忆'];
  const filter = q.match(/^(?:请)?(?:帮我)?(?:表内|表格中|在表格里|在表里|筛选|过滤)[找查筛选出\s：:]*(.+)$/);
  if (filter) return ['table.filter','在表内查找「'+filter[1].slice(0,32)+'」',filter[1]];
  if (match) return ['kb.search','检索原文「'+match[1].slice(0,32)+'」',match[1]];
  if (/写稿|写.*文章|发文/.test(q)) return ['daily','打开创作与发布中心'];
  if (/选表|对比表/.test(q)) return ['table','打开智能选表'];
  if (/电商/.test(q)) return ['ecom','打开电商详情页'];
  if (/知识库/.test(q)) return ['kb','打开知识库'];
}

export function initAssistant({ api, context, run, apply, escapeText: h, showToast, resize }) {
  const $ = id => document.getElementById(id);
  const post = (name,body) => api('/api/assistant/'+name,{ method:'POST',body:JSON.stringify(body) });
  const getState = () => api('/api/assistant/state');
  let memory = {items:[], aiReady:false}, tab = 'tasks', activeKey = '', contextJson = '', edit, ticket, response, lastFocus;
  let busy = false, serial = 0, intentNow, srcSerial = 0, loaded = false;
  let timer;
  const panel = document.createElement('aside');
  panel.id = 'assistPanel';
  panel.hidden = true;
  panel.setAttribute('aria-label','AI 工作助手');
  panel.innerHTML = `
    <header class="as-head"><span class="as-icon" aria-hidden="true">✦</span><strong>AI 工作助手</strong>
      <button type="button" id="asClose" aria-label="收起助手">×</button></header>
    <div class="as-tabs">
      <button id="asTasks">当前工作</button><button id="asMemory">业务记忆 <span id="asCount"></span></button>
    </div>
    <div class="as-scroll" id="asScroll">
      <div id="asContext"><b id="asTitle"></b><span id="asSummary"></span></div>
      <div id="asNotice" role="status" hidden></div>
      <section id="asTaskBody">
        <div class="as-row" id="asQuick"></div>
        <div id="asCurrent"></div>
        <div id="asResult" hidden></div>
        <section class="as-question">
          <label for="asQuestion">想处理什么？</label>
          <textarea id="asQuestion" rows="3" maxlength="1500" placeholder="例如，检查当前产品，或查找桌面音箱"></textarea>
          <button type="button" id="asIntent" hidden></button>
        </section>
        <details class="as-include" id="asInclude"><summary>选取公开引文和偏好 <span id="asPicked"></span></summary>
          <div class="as-row"><input id="asSearch" type="search" maxlength="100" placeholder="查找可公开的知识库原文" aria-label="检索公开引文"><button id="asFind">查找</button></div>
          <div class="as-small" id="asSourceNote">只读取已获公开授权的文字片段，最多选 6 条。</div>
          <div id="asSources"></div><div id="asChoices"></div>
        </details>
        <div class="as-row as-bottom"><button class="as-main" id="asPreview">预览发送内容</button>
          <button id="asModel">内置 AI 设置</button></div>
        <p id="asAiState" class="as-small"></p>
        <p class="as-small">助手问答会把本次确认的内容发给配置的模型服务。当前页面、原文件和历史问答不会自动附上。</p>
      </section>
      <section id="asMemoryBody" hidden>
        <p class="as-small">偏好保存在本机工作空间。应用时仍须核对来源、外发权限和稿件。</p>
        <div class="as-row as-bottom"><button id="asNew" class="as-main">新建记忆</button><button id="asReload">刷新列表</button></div>
        <div id="asSuggest"></div>
        <div id="asList"></div>
      </section>
      <form id="asForm" hidden>
        <strong id="asFormTitle">新建记忆</strong>
        <label>适用范围<select id="asScope"></select></label>
        <label>记忆类型<select id="asKind"></select></label>
        <label>名称<input id="asLabel" maxlength="40" required></label>
        <label>偏好内容<textarea id="asValue" rows="4" required></textarea><select id="asTemplate" hidden></select></label>
        <p class="as-small" id="asFormHint"></p>
        <p class="as-small">只保存习惯，不填写客户资料、内部价格、产品事实或密钥。保存不会替你授权。</p>
        <div class="as-row"><button id="asSave" class="as-main" type="submit">确认记住</button><button id="asOnce" type="button">仅本次应用</button><button id="asCancel" type="button">取消</button></div>
      </form>
      <section id="asReview" hidden>
        <h3>本次内置 AI 请求</h3><p class="as-small" id="asEndpoint"></p>
        <div id="asPayload"></div>
        <details><summary>查看请求原文</summary><div class="as-verbatim" id="asRaw"></div></details>
        <details><summary>查看助手指令</summary><div class="as-verbatim" id="asInstructions"></div></details>
        <p class="as-small">确认后将把以上文字发给所示模型，仅授权本次。回答不会自动改动资料。</p>
        <div class="as-row"><button class="as-main" id="asSend">确认发送一次</button><button id="asBack">返回修改</button></div>
      </section>
    </div>
  `;
  document.querySelector('.app-shell').append(panel);
  $('asScope').innerHTML = Object.entries(areas).map(([id,n])=>'<option value="'+id+'">'+n+'</option>').join('');
  const visible = () => !panel.hidden;
  const relevant = c => memory.items.filter(m=>m.enabled && (m.scope === c.scope || (m.scope === 'daily' && c.view === 'daily')));
  const top = () => { $('asScroll').scrollTop = 0; };
  function notice(text='', error=false) {
    $('asNotice').textContent = text;
    $('asNotice').hidden = !text;
    $('asNotice').classList.toggle('as-error',error);
    if (text) top();
  }
  function views() {
    $('asTaskBody').hidden = !!(edit || ticket || tab !== 'tasks');
    $('asMemoryBody').hidden = !!(edit || ticket || tab !== 'memory');
    $('asForm').hidden = !edit;
    $('asReview').hidden = !ticket;
    $('asTasks').setAttribute('aria-pressed',String(tab === 'tasks'));
    $('asMemory').setAttribute('aria-pressed',String(tab === 'memory'));
  }
  function resetTicket() {
    ticket = null;
    $('asPayload').textContent = $('asRaw').textContent = $('asInstructions').textContent = $('asEndpoint').textContent = '';
    views();
  }
  function clearIncluded() {
    srcSerial++;
    $('asSources').replaceChildren();
    $('asSearch').value = '';
    $('asInclude').open = false;
    $('asSourceNote').textContent = '只读取已获公开授权的文字片段，最多选 6 条。';
    $('asChoices').replaceChildren();
    $('asPicked').textContent = '';
    resetTicket();
  }
  const checked = id => Array.from($(id).querySelectorAll('input:checked'), n=>n.value);
  function updateCount() {
    const n = checked('asSources').length + checked('asChoices').length;
    $('asPicked').textContent = n ? '已选 '+n+' 条' : '未附加';
  }
  function updateIntent(c=context()) {
    intentNow = c && intent($('asQuestion').value,c);
    $('asIntent').hidden = !intentNow;
    $('asIntent').textContent = intentNow ? intentNow[1] + ' →' : '';
  }
  const entry = id => memory.items.find(m=>m.id === id);
  const compact = (s,n=76) => s.length > n ? s.slice(0,n)+'…' : s;
  function itemHtml(m, c, manage) {
    const applicable = relevant(c).includes(m);
    const value = m.kind === 'template' ? c.templates(m.scope).find(t=>t.id===m.value)?.name || m.value : m.value;
    return `<div class="as-item" data-id="${h(m.id)}">
      <span class="as-small">${areas[m.scope]} · ${kinds[m.kind][0]}${m.enabled?'':' · 已停用'}</span>
      <b>${h(m.label)}</b><div>${h(manage?value:compact(value))}</div>
      <div class="as-row">${applicable?'<button data-op="apply">应用到本次</button>':''}
      ${manage?'<button data-op="edit">编辑</button><button data-op="enable">'+(m.enabled?'停用':'启用')+'</button><button data-op="delete">删除</button>':''}</div>
    </div>`;
  }
  function renderMemory(c) {
    const items = relevant(c);
    $('asCount').textContent = memory.items.length || '';
    $('asCurrent').innerHTML = items.length ? '<h4>可用于当前页面</h4>'+items.slice(0,2).map(m=>itemHtml(m,c,false)).join('')+
      (items.length>2?'<button data-tab="memory">查看全部 '+items.length+' 条</button>':'') : '';
    const suggestions = c.suggestions.map((m,i)=>({m,i})).filter(({m}) => !items.some(item=>item.kind===m.kind && item.value===m.value));
    const suggest = suggestions.map(({m,i})=>`<button data-suggest="${i}">记住${h(compact(m.label,18))}</button>`).join('');
    $('asSuggest').innerHTML = suggest?'<h4>从当前页面提取</h4><div class="as-row">'+suggest+'</div>':'';
    if (suggest) $('asCurrent').insertAdjacentHTML('beforeend','<div class="as-row as-add">'+suggest+'</div>');
    $('asList').innerHTML = memory.items.length ? '<h4>已保存的记忆</h4>'+memory.items.map(m=>itemHtml(m,c,true)).join('') :
      '<div class="as-empty">还没有记忆。可保存常用选表字段、检索词、模板，或指定平台的文风和限制词。</div>';
    const picked = checked('asChoices');
    const shareable = items.filter(m=>m.kind!=='template');
    $('asChoices').innerHTML = shareable.length?'<h4>附上当前适用的偏好</h4>'+shareable.map(m=>
      `<label class="as-check"><input type="checkbox" value="${h(m.id)}" ${picked.includes(m.id)?'checked':''}><span><b>${h(m.label)}</b>${h(m.value)}</span></label>`).join(''):'';
    updateCount();
    $('asAiState').textContent = memory.aiReady ? '内置文字模型 · '+ memory.model : '未配置文字模型，仍可用本机操作和业务记忆。';
    $('asPreview').disabled = !memory.aiReady;
  }
  function render(c = context(),force=false) {
    if (!c || !visible()) return;
    const id = JSON.stringify([c.view,c.scope,c.library,c.key,c.queueMode]);
    const signature = JSON.stringify(c);
    if (!force && contextJson === signature) return;
    if (activeKey && activeKey !== id) {
      clearIncluded();
      $('asQuestion').value = '';
      response = null;
      $('asResult').hidden = true;
      $('asResult').replaceChildren();
      notice();
    }
    activeKey = id;
    contextJson = signature;
    $('asTitle').textContent = c.title;
    $('asSummary').textContent = c.summary || '';
    if (edit) $('asOnce').hidden = Boolean(edit.id) || !canApply($('asScope').value);
    const actions = c.externalMode ? [['mcp','连接说明'],[c.view+'.exports','查看 MCP 导出']] :
      c.queueMode ? [['kb.products','产品档案'],['table','智能选表']] : buttons[c.view];
    $('asQuick').innerHTML = (actions||[]).map(([id,title])=>`<button data-local="${id}">${title}</button>`).join('');
    $('asQuestion').placeholder = c.externalMode ? '例如，如何让外部 AI 出图' : ({
      kb:'例如，查找桌面音箱，或核对参数冲突',
      table:'例如，筛选蓝牙，或帮我核对已选',
      daily:'例如，检查限制词，或记住以后少用形容词',
      workflows:'例如，打开电商详情页',
      listing:'例如，问如何准备上架草稿',
      mcp:'例如，如何使用外部 AI 调用彩页工作流',
      settings:'例如，选表，或问如何设置文字模型',
    })[c.view] || '例如，质检当前产品，或查找桌面音箱';
    updateIntent(c);
    renderMemory(c);
    views();
  }
  async function refresh() {
    if (!visible()) return;
    const call = ++serial;
    render();
    try {
      const state = await getState();
      if (call !== serial || !visible()) return;
      if (edit && state.revision !== edit.revision) {
        notice('其他窗口已修改记忆。请先复制草稿，再取消并刷新列表。',true);
        return;
      }
      if (state.revision !== memory.revision || memory.model !== state.model || memory.endpoint !== state.endpoint) clearIncluded();
      memory = state;
      loaded = true;
      render(context(),true);
    } catch (err) { if (call === serial) notice(err.message,true); }
  }
  function abandon() {
    if (edit && !window.confirm('放弃尚未保存的记忆草稿？')) return false;
    edit = null;
    $('asForm').reset();
    resetTicket();
    return true;
  }
  function changeTab(name) {
    if (busy || !abandon()) return;
    tab = name;
    notice();
    render(context(),true);
    top();
  }
  function open(name='tasks') {
    if (!context()) return showToast('工作台正在加载，请稍候。');
    if (!visible()) {
      lastFocus = document.activeElement;
      panel.hidden = false;
      document.querySelector('.app-shell').classList.add('as-open');
      $('assistOpen').setAttribute('aria-expanded','true');
      timer = setInterval(()=>render(),600);
      resize();
    }
    if (!edit) changeTab(name);
    refresh();
    $('asClose').focus({preventScroll:true});
  }
  function close() {
    if (busy) { notice('操作进行中，请稍候。'); return; }
    if (!abandon()) return;
    clearInterval(timer);
    serial++;
    clearIncluded();
    panel.hidden = true;
    document.querySelector('.app-shell').classList.remove('as-open');
    $('assistOpen').setAttribute('aria-expanded','false');
    resize();
    if (panel.contains(document.activeElement)) lastFocus?.focus({preventScroll:true});
  }
  async function invoke(fn) {
    if (busy) return;
    busy = true;
    panel.setAttribute('aria-busy','true');
    $('asScroll').inert = true;
    notice('正在处理…');
    try { await fn(); }
    catch (err) {
      if (ticket) resetTicket();
      notice(err.message || '操作失败，请重试。',true);
    } finally {
      busy = false;
      panel.removeAttribute('aria-busy');
      $('asScroll').inert = false;
      render();
    }
  }
  function fields(value='',kind) {
    const scope = $('asScope').value;
    const choices = kindsFor(scope);
    $('asKind').innerHTML = choices.map(k=>'<option value="'+k+'">'+kinds[k][0]+'</option>').join('');
    const key = choices.includes(kind) ? kind : choices[0];
    $('asKind').value = key;
    const template = key === 'template';
    $('asValue').hidden = $('asValue').disabled = template;
    $('asTemplate').hidden = $('asTemplate').disabled = !template;
    $('asValue').placeholder = kinds[key][1];
    $('asValue').maxLength = kinds[key][2];
    $('asValue').value = template ? '' : value;
    if (template) {
      const list = context().templates(scope);
      $('asTemplate').innerHTML = list.map(t=>`<option value="${h(t.id)}">${h(t.name)}</option>`).join('');
      if (value) {
        if (!list.some(t=>t.id===value)) $('asTemplate').add(new Option('当前类型不可用 · ' + value, value));
        $('asTemplate').value = value;
      }
    }
    if (!$('asLabel').value.trim() || Object.values(kinds).some(k=>k[0]===$('asLabel').value)) $('asLabel').value = kinds[key][0];
    $('asFormHint').textContent = ({
      style:'应用后用于下一次文章试写，已有正文保持不变。', keywords:'与已有词合并，名称和别名合计最多出现两次。',
      direction:'应用时填入写作方向。', columns:'按列名匹配，多个字段用逗号分隔。敏感列和公开确认不能复用。',
      search:'只保存检索词。应用时会重新检索当前知识库。', template:scope==='ecom'?'只列出适合当前产品类型的套版。应用时保留平台与导出参数。':'应用模板会切换本次版式和导出参数，不更改本机默认值。',
    })[key];
    $('asOnce').hidden = Boolean(edit?.id) || !canApply(scope);
  }
  const canApply = scope => scope === context().scope || (scope === 'daily' && context().view === 'daily');
  function begin(item = {}) {
    if (!loaded) { notice('请先刷新列表，确认记忆可以读取。',true); return; }
    const c = context();
    const scope = item.scope || (Object.hasOwn(areas,c.scope) ? c.scope : 'daily');
    edit = { id:item.id, enabled:item.enabled!==false, revision:memory.revision };
    $('asFormTitle').textContent = item.id ? '编辑记忆' : '新建记忆';
    $('asSave').textContent = item.id ? '保存修改' : '确认记住';
    $('asScope').value = scope;
    $('asLabel').value = (item.label || '').slice(0,40);
    fields(item.value, item.kind);
    tab='memory'; resetTicket(); notice(); top();
    $('asLabel').focus();
  }
  function readForm() {
    const kind = $('asKind').value;
    return { id:edit.id, scope:$('asScope').value, kind, label:$('asLabel').value.trim(), enabled:edit.enabled,
      value:$(kind==='template'?'asTemplate':'asValue').value.trim() };
  }
  async function save(op, data) {
    const revision = edit ? edit.revision : memory.revision;
    const state = await post(op, {revision,...data});
    serial++;
    memory = state;
    edit = null;
    $('asForm').reset();
    clearIncluded();
    render(context(),true);
    notice(op==='delete'?'记忆已删除。已应用的表单内容不受影响。':'已更新本机记忆。需要时点击「应用到本次」。');
  }
  async function use(item) {
    if (item.id) {
      const latest = await getState();
      if (latest.revision !== memory.revision) {
        memory = latest;
        clearIncluded();
        render(context(),true);
        throw new Error('记忆有变化，已刷新，请重新核对。');
      }
    } else item = (await post('validate',{item})).item;
    if (!canApply(item.scope) || !item.enabled) throw new Error('请先打开适用的工作页面。');
    const result = await apply(item);
    if (edit && !item.id && !String(result).includes('已保留') && !String(result).includes('取消')) {
      edit = null;
      tab='tasks'; views();
    }
    render(context(),true);
    notice(result || '本次已应用，未保存默认值。');
  }
  async function act(id,arg) {
    if (id === 'memory') { changeTab('memory'); return; }
    if (id === 'save') { begin(arg); return; }
    if (id === 'boundary') { notice('助手不能替你删除、外发或投稿。请到对应页面逐项核对和确认。',true); return; }
    if (id === 'kb.search' && !arg) {
      const term = $('asQuestion').value.trim();
      if (!term) {
        $('asQuestion').focus();
        notice('在下方输入要查找的型号或检索词，再点「检索原文」。'); return;
      }
      arg = intentNow?.[0]==='kb.search' ? intentNow[2] : term;
    }
    await invoke(async()=>{
      const text = await run(id,arg);
      render(context(),true);
      notice(text || '已打开对应功能。');
    });
    if (id === 'settings.model' || document.querySelector('dialog[open]')) close();
  }
  async function sources() {
    const query = $('asSearch').value.trim();
    const call = ++srcSerial;
    $('asSourceNote').textContent = '正在核对当前知识库…';
    try {
      const data = await api('/api/assistant/sources?q='+encodeURIComponent(query));
      if (call!==srcSerial) return;
      const selected = checked('asSources');
      const keep = Array.from($('asSources').children).filter(n=>selected.includes(n.querySelector('input').value));
      $('asSources').replaceChildren(...keep);
      for (const src of data.sources) {
        if (selected.includes(String(src.id))) continue;
        $('asSources').insertAdjacentHTML('beforeend',`<label class="as-check"><input type="checkbox" value="${h(src.id)}"><span><b>${h(src.title)} · ${h(src.location)}</b>${h(src.text)}</span></label>`);
      }
      $('asSourceNote').textContent = data.sources.length?'已选引文会保留，最多附加 6 条。':'没有匹配的可公开引文，请核对知识库和公开范围。';
      updateCount();
    } catch (err) { if (call===srcSerial) $('asSourceNote').textContent=err.message; }
  }
  async function preview() {
    const question = $('asQuestion').value.trim();
    if (!question) { notice('请先输入本次要问的问题。',true); $('asQuestion').focus(); return; }
    render();
    const key = activeKey;
    const sourceIds = checked('asSources');
    const memoryIds = checked('asChoices');
    const data = await post('preview',{scope:context().scope, question, sourceIds, memoryIds});
    render();
    if (key!==activeKey) throw new Error('工作内容已切换，请重新预览。');
    const payload = JSON.parse(data.prompt);
    ticket = { key, id:data.ticket, question, sources:payload.公开引文 };
    $('asEndpoint').textContent = data.model+' · '+data.endpoint;
    $('asPayload').innerHTML = `<h4>问题 · ${h(payload.页面)}</h4><div class="as-verbatim">${h(payload.问题)}</div>
      <h4>业务偏好（${payload.业务偏好.length}）</h4>
      ${payload.业务偏好.map(m=>'<div class="as-verbatim"><b>'+h(m.type)+'</b> · '+h(m.value)+'</div>').join('')}
      <h4>公开引文（${payload.公开引文.length}）</h4>
      ${payload.公开引文.map(r=>'<div class="as-verbatim"><b>['+r.number+'] '+h(r.title)+' · '+h(r.location)+'</b>\n'+h(r.text)+'</div>').join('')}`;
    $('asRaw').textContent = data.prompt;
    $('asInstructions').textContent = data.instructions;
    for (const section of $('asReview').querySelectorAll('details')) section.open = false;
    notice(); views(); top();
  }
  async function send() {
    render();
    if (!ticket || ticket.key !== activeKey) throw new Error('工作内容已切换，请重新预览。');
    const {id,key,question,sources:refs} = ticket;
    resetTicket();
    notice('已确认，正在等待文字模型回答…');
    const data = await post('ask',{ticket:id,confirmed:true});
    render();
    if (key!==activeKey) throw new Error('页面已切换，本次回答未带入新页面。');
    response = data.answer;
    $('asQuestion').value = '';
    updateIntent();
    clearIncluded();
    render(context(),true);
    $('asResult').hidden = false;
    $('asResult').innerHTML = `<div class="as-asked">${h(question)}</div><h4>模型回答 · 请核对来源</h4><div class="as-verbatim">${h(response)}</div>
      ${refs.length ? '<details><summary>本次使用的引文（'+refs.length+'）</summary>'+refs.map(r=>'<h4>['+r.number+'] '+h(r.title)+' · '+h(r.location)+'</h4><div class="as-verbatim">'+h(r.text)+'</div>').join('')+'</details>':'<p class="as-small">未附引文，请勿将回答作为产品参数依据。</p>'}
      <div class="as-row"><button id="asCopy">复制回答</button><button id="asClear">清除问答</button></div>`;
    notice();
    $('asResult').scrollIntoView({block:'nearest'});
  }
  $('assistOpen').onclick = () => visible()? close(): open();
  $('asClose').onclick = close;
  $('asTasks').onclick = () => changeTab('tasks');
  $('asMemory').onclick = () => { changeTab('memory'); refresh(); };
  $('asNew').onclick = () => begin();
  $('asReload').onclick = () => { notice(); refresh(); };
  $('asCancel').onclick = () => { edit=null; $('asForm').reset(); views(); notice(); refresh(); };
  $('asScope').onchange = () => {
    const kind = $('asKind').value;
    const keep = kindsFor($('asScope').value).includes(kind) && kind!=='template';
    fields(keep ? $('asValue').value : '',kind);
  };
  $('asKind').onchange = () => fields('', $('asKind').value);
  $('asForm').onsubmit = e => { e.preventDefault(); if (edit) invoke(()=>save('save',{item:readForm()})); };
  $('asOnce').onclick = () => { if ($('asForm').reportValidity()) invoke(()=>use(readForm())); };
  $('asQuestion').oninput = () => updateIntent();
  $('asIntent').onclick = () => {
    updateIntent();
    if (intentNow) act(intentNow[0],intentNow[2]);
  };
  $('asModel').onclick = () => act('settings.model');
  $('asPreview').onclick = () => invoke(preview);
  $('asSend').onclick = () => invoke(send);
  $('asBack').onclick = () => { resetTicket(); notice(); $('asQuestion').focus(); };
  $('asFind').onclick = sources;
  $('asSearch').onkeydown = e => { if (e.key==='Enter' && !e.isComposing) { e.preventDefault(); sources(); } };
  $('asInclude').onchange = e => {
    const id = e.target.closest('#asSources, #asChoices')?.id;
    if (id && checked(id).length > 6) { e.target.checked = false; showToast('每类最多选 6 条。','err'); }
    updateCount();
  };
  panel.addEventListener('click', e=>{
    const btn = e.target.closest('button');
    if (!btn || busy) return;
    const { op, local, suggest, tab:next } = btn.dataset;
    if (next) return changeTab(next);
    if (local) return act(local);
    if (suggest!==undefined) {
      const c = context();
      if (JSON.stringify(c)!==contextJson) { render(c); return notice('页面已变化，请重新选择。',true); }
      const value = c.suggestions[Number(suggest)];
      if (value) begin(value);
      return;
    }
    if (btn.id==='asCopy') {
      navigator.clipboard.writeText(response).then(()=>showToast('已复制回答。','ok')).catch(()=>showToast('请选中文字后按 Ctrl+C。','err'));
      return;
    }
    if (btn.id==='asClear') {
      response = null;
      $('asResult').hidden = true;
      $('asResult').replaceChildren();
      return;
    }
    if (!op) return;
    const item = entry(btn.closest('[data-id]').dataset.id);
    if (!item) return;
    if (op==='apply') invoke(()=>use(item));
    if (op==='edit') begin(item);
    if (op==='enable') invoke(()=>save('save',{item:{...item,enabled:!item.enabled}}));
    if (op==='delete' && window.confirm('删除「'+item.label+'」？当前表单已应用的内容不受影响。')) invoke(()=>save('delete',{id:item.id}));
  });
  document.addEventListener('keydown',e=>{
    if (e.isComposing || document.querySelector('dialog[open]')) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase()==='j') {
      e.preventDefault();
      if (!e.repeat) $('assistOpen').click();
    } else if (e.key==='Escape' && visible() && panel.contains(document.activeElement)) {
      e.preventDefault();
      if (ticket) $('asBack').click(); else close();
    }
  });
  document.addEventListener('click',e=>{
    if (!panel.contains(e.target) && visible()) requestAnimationFrame(()=>render());
  });
  window.addEventListener('focus',()=>{ if (visible() && !busy && !edit && !ticket) refresh(); });
  return { open, refresh, isDirty:()=>!!edit };
}
