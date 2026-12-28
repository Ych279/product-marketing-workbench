const perPage = 20;
const statuses = { all: '全部参数', conflict: '有冲突', pending: '待核对', confirmed: '已确认' };
const methods = { local: '本地整理', ai: 'AI 提取', manual: '手动指定' };
const ruleTypes = {
  alias: ['合并型号别名', '原型号全名', '统一型号', '只匹配完整型号，合并后请重新核对有冲突的参数。'],
  field: ['统一参数名称', '原参数全名', '统一参数名', '只统一完整名称，不会换算单位。请先核对定义和测试条件。'],
  filename: ['按文件名指定型号', '文件名包含', '应归入的型号', '适用于未归类或单型号资料。建议使用足够具体的文件名片段。'],
  ignore: ['暂停采信文件', '文件名包含', '', '匹配的文件将不再参与产品档案整理。原文件和资料索引都会保留。'],
};

export function initOrganizer({ root, api, showToast, escapeText: h, run, openDocument, openWriting }) {
  const base = '/api/kb/organize/';
  const get = (action, params) => api(base + action + '?' + new URLSearchParams({ ...params, libraryDir: kbDir }));
  const post = (action, body) => api(base + action, { method: 'POST', body: JSON.stringify({ ...body, libraryDir: kbDir }) });
  const $ = selector => root.querySelector(selector);
  const all = selector => root.querySelectorAll(selector);
  const collect = (items, fn) => items.map(fn).join('');
  const hint = text => `<p class="org-empty">${h(text)}</p>`;
  const tag = (text, tone = '') => `<span class="org-tag ${tone}">${h(text)}</span>`;
  const source = (id, label = '查看资料', part = '') => `<button type="button" class="link-btn" data-org-document="${h(id)}" data-org-part="${h(part)}">${h(label)}</button>`;
  const defaults = () => ({ view: 'products', model: '', params: 0, offset: 0, q: '', term: '', filter: 'all' });
  let state = defaults(), kbDir, counts, product, documents = [], rules = [], proposal;
  const locked = () => counts?.ready ? '' : 'disabled';
  // Keep unfinished field reviews in memory, scoped to this library and
  // the exact alternatives inspected. Only the field's save button commits.
  const edits = new Map();
  const editKey = row => JSON.stringify([product.model, row.field]);
  const picks = new Map();
  const selected = () => [...picks].filter(([,p]) => p.model === product.model);

  root.innerHTML = `
    <div id="orgOverview"></div>
    <div id="orgWorkspace" hidden>
      <div class="org-tools">
        <nav aria-label="整理中心">
          <button id="orgProducts" data-org-view="products">产品档案</button>
          <button id="orgDocuments" data-org-view="documents">来源资料</button>
          <button id="orgRules" data-org-view="rules">纠错记忆</button>
        </nav>
        <form id="orgSearch" role="search">
          <input class="input" id="orgQuery" type="search" autocomplete="off" maxlength="80" />
          <button class="btn btn--outline btn--sm">查找</button>
        </form>
      </div>
      <div class="org-line" id="orgFilters"></div>
      <div class="org-options" id="orgPending" hidden>
        <small id="orgPendingCount"></small>
        <button class="link-btn" id="orgDropPending">放弃未保存的核对</button>
      </div>
      <div id="orgContent"></div>
    </div>`;

  function pageButtons(key, total) {
    if (total <= perPage) return '';
    const from = state[key];
    return `<div class="org-page">
      <button class="btn btn--xs btn--outline" data-org-page="${key}" value="${from - perPage}" ${!from ? 'disabled' : ''}>上一页</button>
      <small>${from + 1}–${Math.min(from + perPage, total)} / ${total}</small>
      <button class="btn btn--xs btn--outline" data-org-page="${key}" value="${from + perPage}" ${from + perPage >= total ? 'disabled' : ''}>下一页</button>
    </div>`;
  }

  async function loadPage(action, params, key = 'offset') {
    const data = await get(action, { ...params, offset: state[key] });
    // An action can remove the final result on this page.
    if (state[key] > 0 && state[key] >= data.total) {
      state[key] = Math.max(0, Math.floor((data.total - 1) / perPage)) * perPage;
      return get(action, { ...params, offset: state[key] });
    }
    return data;
  }

  function renderOverview() {
    const n = Math.max(0, counts.total - counts.processed);
    $('#orgOverview').innerHTML = `
      <div class="org-line">
        <div>
          <h3>产品档案与参数核对</h3>
          <p class="kb-note">${counts.total ? `已整理 ${h(counts.processed)} / ${h(counts.total)} 份资料。${n ? '旧资料可分批整理，每批最多 100 份。' : '新资料入库后会自动整理。'}` :
            '先在「建库规划」中导入资料。整理只更新本机档案，保留原文件。'}</p>
        </div>
        <div class="org-options">
          <details class="org-help">
            <summary>？整理说明</summary>
            <p>同型号的相同参数会汇总在一起。数值有分歧时先核对版本和原文，再选择可靠来源。已确认且可公开的参数才能带入试写。</p>
            <p>文件缺少型号时，可在来源资料中手动指定。重复出现的别名或错误归类可以加入纠错记忆。</p>
          </details>
          ${counts.conflicts ? `<button class="btn btn--outline btn--sm org-conflicts" id="orgConflicts">核对冲突 · ${h(counts.conflicts)}</button>` : ''}
          ${n ? `<button class="btn btn--primary btn--sm" id="orgBuild" ${locked()}>${counts.processed ? '补充整理' : '整理已有资料'}（${Math.min(n, 100)}）</button>` : ''}
        </div>
      </div>`;
    $('#orgProducts').textContent = `产品档案 ${counts.products}`;
    $('#orgDocuments').textContent = `来源资料 ${counts.total}`;
    $('#orgRules').textContent = `纠错记忆 ${counts.rules}`;
  }

  function renderTools() {
    const docs = state.view === 'documents';
    const labels = docs ? { all: '全部资料', unassigned: '未归类', ignored: '暂停采信' } : statuses;
    const number = { ...counts, conflict: counts.conflicts };
    for (const el of all('[data-org-view]')) el.setAttribute('aria-pressed', el.dataset.orgView === state.view);
    $('#orgSearch').hidden = $('#orgFilters').hidden = state.view === 'rules';
    $('#orgQuery').value = state.q;
    $('#orgQuery').placeholder = docs ? '查找文件名或型号' : '查找产品型号或完整别名';
    $('#orgQuery').setAttribute('aria-label', $('#orgQuery').placeholder);
    $('#orgFilters').innerHTML = `<div class="org-options">${collect(Object.entries(labels), ([key, label]) => `
      <button data-org-filter="${key}" aria-pressed="${state.filter === key}">${label}${key === 'all' ? '' : ' ' + h(number[key])}</button>`)}</div>
      <span class="kb-note">${docs ? '公开范围可在「查看资料」中修改。' : '确认前请对照原文，核对版本、单位和测试条件。'}</span>`;
    renderPending();
  }

  function renderPending() {
    $('#orgPending').hidden = !edits.size || state.view !== 'products';
    if (!edits.size) return;
    const models = [...new Set([...edits.values()].map(edit => edit.model))];
    $('#orgPendingCount').textContent = `${models.slice(0,3).join('、')}${models.length > 3 ? ' 等' : ''} 有 ${edits.size} 项核对尚未保存，关页后丢失。`;
  }

  async function renderProducts() {
    const { total, items } = await loadPage('products', { q: state.q, filter: state.filter });
    const active = items.find(item => item.model === state.model) || items[0];
    if (state.model !== active?.model) state.params = 0;
    state.model = active?.model || '';
    if (!active) {
      $('#orgContent').innerHTML = `<div class="card">${hint(state.q || state.filter !== 'all'
        ? '没有符合条件的产品。可以试试其他型号或切换到全部参数。'
        : '暂无产品档案。若资料里没有明确型号，可在来源资料中手动指定。')}
        <div class="org-center">${state.filter !== 'confirmed' && counts.confirmed
          ? '<button class="link-btn" id="orgConfirmed">查看已确认的参数 →</button>'
          : '<button class="link-btn" data-org-view="documents">查看来源资料 →</button>'}</div></div>`;
      return;
    }
    $('#orgContent').innerHTML = `<div class="org-split">
      <aside class="card org-side">
        <div class="org-line"><h4>型号</h4><small>共 ${h(total)} 个</small></div>
        <div class="org-models">
          ${collect(items, p => `<button data-org-model="${h(p.model)}" aria-pressed="${p.model === state.model}">
            <span class="org-line"><strong>${h(p.model)}</strong>${p.conflicts ? tag(p.conflicts + ' 项冲突', 'org-alert') : ''}</span>
            <small>${h(p.documents)} 份资料 · ${h(p.fields)} 项参数 · ${h(p.confirmed)} 已确认</small>
          </button>`)}
        </div>${pageButtons('offset', total)}
      </aside>
      <div class="card" id="orgFile"></div>
    </div>`;
    await renderProduct();
  }

  function candidate(option, index, accepted, conflict, active) {
    const problem = option.stale ? '原文件有变化，请先重新扫描。' : option.warning;
    const approved = accepted && !problem;
    return `<div class="org-candidate" data-org-entry="${h(option.id)}">
      <div class="org-line">
        <label>
          <input type="radio" name="choice-${index}" data-org-choice="${h(option.id)}"
            ${problem || !counts.ready ? 'disabled' : ''} ${active && !problem ? 'checked' : ''} />
          <strong>${h(option.value)}</strong>
        </label>
        <span class="org-options">
          ${approved ? tag('已采纳', 'org-ok') : ''}
          ${tag(option.isPublic ? '可公开' : '内部')}
          ${source(option.docId, '定位原文', option.partId)}
        </span>
      </div>
      <small>${h(option.name)} · ${h(option.location)} · ${h(methods[option.method] || '本地整理')}</small>
      <details ${conflict ? 'open' : ''}><summary>核对原文</summary><p class="org-quote">${h(option.text)}</p></details>
      ${problem ? `<p class="org-warning">${h(problem)}</p>` : ''}
      ${approved && option.isPublic && option.partId ?
        `<button class="link-btn" data-org-write="${index}" ${locked()}>带入此项试写 →</button>` : ''}
    </div>`;
  }

  function fieldRow(field, index) {
    const confirmed = field.status === 'confirmed';
    const current = confirmed && field.options.find(o => o.id === field.selectedId && !o.stale && !o.warning);
    const expired = confirmed && !current;
    const key = editKey(field);
    const pending = edits.get(key);
    const edit = pending && pending.revision === field.revision && (!pending.id ||
      field.options.some(o => o.id === pending.id && !o.stale && !o.warning)) ? pending : null;
    if (!edit) edits.delete(key);
    const active = edit?.id || current?.id;
    const label = field.citationId ? `<label class="org-pick">
      <input type="checkbox" data-org-pick="${index}" aria-label="选取${h(field.field)}用于试写" ${edit || !counts.ready ? 'disabled' : ''} />试写</label>` : '';
    return `<div class="org-item">
      ${label}
      <details class="org-field" ${!index || edit ? 'open' : ''}>
      <summary>
        <span class="org-line">
          <strong>${h(field.field)}</strong>
          ${current ? `<span class="org-value">${h(current.value)}</span>` : `<small>${field.options.length} 条来源</small>`}
          <span data-org-dirty class="org-tag org-alert" ${edit ? '' : 'hidden'}>未保存</span>
          ${current && !current.isPublic ? tag('内部') : ''}
          ${expired ? tag('来源失效', 'org-alert') : tag(statuses[field.status], confirmed ? 'org-ok' : field.status === 'conflict' ? 'org-alert' : '')}
        </span>
      </summary>
      ${field.status === 'conflict' ? '<p class="org-warning">同一参数存在不同说法。请先核对原文，无法判断时可暂不确认。</p>' : ''}
      <div class="org-candidates">${collect(field.options, o => candidate(o, index, o.id === current?.id, field.status === 'conflict', o.id === active))}</div>
      <div class="org-decision">
        <input type="text" maxlength="300" class="input" placeholder="填写核对理由（可选）" aria-label="核对理由" data-org-note value="${h(edit?.note ?? field.note ?? '')}" />
        <div class="org-options">
          <button class="link-btn" data-org-reset-edit="${index}" ${edit ? '' : 'hidden'}>放弃修改</button>
          ${confirmed ? `<button class="btn btn--ghost btn--sm" data-org-undo="${index}" ${locked()}>撤销确认</button>` : ''}
          <button class="btn btn--primary btn--sm" data-org-resolve="${index}" ${edit?.id && counts.ready ? '' : 'disabled'}>${confirmed ? '保存核对' : '确认所选'}</button>
        </div>
      </div>
    </details></div>`;
  }

  async function renderProduct() {
    product = await loadPage('product', { model: state.model, filter: state.filter, term: state.term }, 'params');
    const { items, documents: docs, total } = product;
    for (const el of all('[data-org-model]')) el.setAttribute('aria-pressed', el.dataset.orgModel === state.model);
    $('#orgFile').innerHTML = `<div class="org-line">
        <h3>${h(product.model)}</h3><small>${statuses[state.filter]} · ${h(total)} 项</small>
      </div>
      <details class="org-related">
        <summary>关联资料 · ${docs.length === 50 ? '显示前 50 份' : docs.length + ' 份'}</summary>
        ${collect(docs, d => `<div class="org-line">
          ${source(d.id, d.name)}<small>${h(methods[d.method] || '本地整理')} · ${d.isPublic ? '可公开' : '内部'}</small>
        </div>`)}
      </details>
      <form class="org-options" id="orgFindField" role="search">
        <input class="input" type="search" aria-label="按参数名称筛选" maxlength="80" id="orgTerm" value="${h(state.term)}" placeholder="查找此型号的参数，如尺寸、功率" />
        <button class="btn btn--outline btn--sm">查参数</button>
        ${state.term ? '<button type="button" class="link-btn" id="orgClearTerm">清除</button>' : ''}
      </form>
      <div id="orgSelected"></div>
      ${items.length ? collect(items, fieldRow) : hint(state.term ? '当前范围内未找到这个参数。可清除关键词或切换到全部参数。' : '暂未提取到符合条件的参数，可检查原始资料或尝试 AI 提取。')}
      ${pageButtons('params', total)}`;
    renderSelected();
    renderPending();
  }

  function renderSelected() {
    const fields = product.items;
    for (const [id, picked] of selected()) {
      if (fields.some(f => f.field === picked.field && f.citationId !== id)) picks.delete(id);
    }
    const chosen = selected();
    const hidden = chosen.filter(([id]) => !fields.some(f => f.citationId === id)).length;
    for (const box of all('[data-org-pick]')) box.checked = picks.has(fields[box.dataset.orgPick].citationId);
    const area = $('#orgSelected');
    if (!chosen.length && !fields.some(f => f.citationId)) return area.replaceChildren();
    area.innerHTML = `<div class="org-line">
      <small>${chosen.length ? '本型号已选 ' + chosen.length + ' / 12 项' + (hidden ? ' · ' + hidden + ' 项不在本页' : '') : '勾选已确认且可公开的参数，可跨页选择。'}</small>
      <div class="org-options">
        ${chosen.length ? '<button class="link-btn" id="orgClearPicks">清空</button>' : ''}
        <button class="btn btn--primary btn--sm" id="orgWritePicked" ${chosen.length && counts.ready ? '' : 'disabled'}>带入试写</button>
      </div></div>
      ${chosen.length ? `<div class="org-options">${collect(chosen, ([id,p]) =>
        `<button class="org-tag" data-org-drop="${h(id)}" aria-label="移除${h(p.field)}">${h(p.field)} ×</button>`)}</div>` : ''}`;
  }

  async function writeSelected(ids) {
    const data = await post('citations', { model: product.model, sourceIds: ids });
    await openWriting(data.items);
    for (const id of ids) picks.delete(id);
    renderSelected();
  }

  async function resolve(button, undo) {
    const field = product.items[Number(undo ? button.dataset.orgUndo : button.dataset.orgResolve)];
    const row = button.closest('.org-field');
    const optionId = undo ? '' : row.querySelector('[data-org-choice]:checked')?.dataset.orgChoice;
    if (!undo && !optionId) return showToast('请先核对原文，并选中一条可信来源。', 'err');
    if (undo && !window.confirm(`撤销「${product.model} · ${field.field}」的确认？原始资料会保留。`)) return;
    const body = { model: product.model, field: field.field, revision: field.revision,
      optionId, note: undo ? '' : row.querySelector('[data-org-note]').value.trim() };
    await post('resolve', body);
    edits.delete(editKey(field));
    picks.delete(field.citationId);
    await refresh();
    if (['conflict','pending'].includes(state.filter)) {
      ($('#orgFile') || $('#orgContent')).scrollIntoView({block:'start'});
    }
    showToast(undo ? '已撤销，等待重新核对。' : '已保存参数和原文出处。', 'ok');
  }

  function documentRow(doc, index) {
    const assignable = doc.models.length <= 1 && !doc.stale && !doc.ignored;
    const canSuggest = !doc.stale && !doc.ignored && doc.partsCount > 0 && counts.aiText && counts.ready;
    return `<article class="org-document">
      <div class="org-line">
        <strong>${h(doc.name)}</strong>
        <div class="org-options">
          ${doc.stale ? tag('需重扫', 'org-alert') : ''}
          ${doc.ignored ? tag('暂停采信', 'org-alert') : ''}
          ${tag(doc.isPublic ? '可公开' : '内部')}
          ${source(doc.id)}
        </div>
      </div>
      <p class="kb-note">${h(doc.models.join('、') || '尚未归入型号')} · ${h(methods[doc.method] || '本地整理')} · ${h(doc.partsCount)} 段</p>
      ${doc.stale ? '<p class="org-warning">原文件已变化，请重新扫描。</p>' : doc.ignored ?
        '<p class="org-warning">可在纠错记忆中取消对这份资料的忽略。</p>' :
        `<div class="org-adjust">
          ${assignable ? `<form class="org-assignment" data-org-assign-form="${index}">
            <input class="input" data-org-new-model aria-label="指定的产品型号" maxlength="80" placeholder="输入完整型号" />
            <button class="btn btn--outline btn--sm" data-org-assign ${locked()}>指定型号</button>
            ${doc.method === 'manual' ? `<button type="button" class="link-btn" data-org-reset="${index}" ${locked()}>恢复自动</button>` : ''}
          </form>` : '<small>同份资料含多个型号，请逐项核对。</small>'}
          <div class="org-options">
            <label>从第 <input class="input" type="number" data-org-offset min="1" max="${h(doc.partsCount)}" value="1"
              aria-label="提取起始段" ${canSuggest ? '' : 'disabled'} /> 段</label>
            <button class="btn btn--outline btn--sm" data-org-suggest="${index}" ${canSuggest ? '' : 'disabled'}>AI 提取</button>
          </div>
        </div>`}
      <div class="org-preview"></div>
    </article>`;
  }

  async function renderDocuments() {
    const data = await loadPage('documents', { q: state.q, filter: state.filter });
    documents = data.items;
    $('#orgContent').innerHTML = `<div class="card">
      <div class="org-line">
        <h4>来源资料 · ${h(data.total)} 份</h4>
        <button class="link-btn" data-org-filename data-org-view="rules">记住文件名与型号的对应关系 →</button>
      </div>
      <p class="kb-note">${counts.aiText ?
        `需要时可选一份资料，用内置文字模型 ${h(counts.modelName || '已配置的文字模型')} 提取候选参数。每次发送前单独确认。` :
        'AI 提取使用「内置 AI（API Key）」中的文字模型，请先配置该模型。'} 手动指定仅影响当前资料。</p>
      ${documents.length ? collect(documents, documentRow) : hint('暂无匹配资料。')}
      ${pageButtons('offset', data.total)}
    </div>`;
  }

  async function assign(doc, model) {
    if (!window.confirm(model ? `将「${doc.name}」归入「${model}」？请重新核对受影响的参数。` :
      `取消「${doc.name}」的手动指定并恢复自动整理？`)) return;
    await post('assign', { id: doc.id, model });
    await refresh();
    showToast(model ? '已修改这份资料的型号。' : '已恢复自动整理。', 'ok');
  }

  function discardProposal() {
    proposal = null;
    for (const box of all('.org-preview')) box.replaceChildren();
  }

  async function suggest(button) {
    const doc = documents[button.dataset.orgSuggest];
    const row = button.closest('.org-document');
    const input = row.querySelector('[data-org-offset]');
    const start = input.valueAsNumber;
    if (!Number.isInteger(start) || start < 1 || start > doc.partsCount) {
      return showToast('请填写 1 到 ' + doc.partsCount + ' 之间的起始段号。', 'err');
    }
    const end = Math.min(start + 11, doc.partsCount);
    const permission = `这次将文件名「${doc.name}」及第 ${start} 至 ${end} 段摘录（每段最多 1800 字）发送给文字模型「${counts.modelName || '本机配置的模型'}」。${doc.isPublic ? '' : '当前为内部资料。'}\n\n请先确认有权发送这些内容。继续提取并预览建议吗？`;
    if (!window.confirm(permission)) return;
    discardProposal();
    const data = await post('suggest', { id: doc.id, offset: start - 1, useAI: true, modelName: counts.modelName });
    proposal = data.token;
    const preview = row.querySelector('.org-preview');
    const facts = data.products.flatMap(p => p.facts.map(f => ({ ...f, model: p.model })));
    preview.innerHTML = `<div class="org-line"><h4>提取预览 · ${facts.length} 条</h4>
        <button class="link-btn" id="orgCancel">放弃建议</button></div>
      ${facts.length ? `<p class="kb-note">逐条对照原文。加入档案后仍需手动核对，建议不会自动成为写作依据。</p>
        <div class="org-suggestions">${collect(facts, item => `
          <div><strong>${h(item.model || '未归类')} · ${h(item.field)}　${h(item.value)}</strong>
          <small>${h(doc.name)} · ${h(item.location)}</small>
          <p class="org-quote">${h(item.text)}</p></div>`)}</div>
        <button class="btn btn--primary btn--sm" id="orgApply">全部加入待核对</button>` :
      hint('这段资料中没有可核对的参数，可选择其他段落。')}`;
    preview.scrollIntoView({ block: 'nearest' });
  }

  async function apply() {
    if (!proposal) throw new Error('预览已失效，请重新提取。');
    const result = await post('apply', { token: proposal });
    discardProposal();
    if (result.added === 0) return showToast('这些来源已在档案中，未重复添加。');
    state = defaults();
    await refresh();
    showToast('建议已加入档案，请在确认前核对原文。', 'ok');
  }

  function changeRuleType() {
    const type = $('#orgRuleType').value;
    const [, match, target, tip] = ruleTypes[type];
    $('#orgMatch').maxLength = $('#orgReplacement').maxLength = type === 'field' ? 60 : 80;
    $('#orgMatchText').textContent = match;
    $('#orgReplacementText').textContent = target;
    $('#orgTarget').hidden = type === 'ignore';
    $('#orgRuleTip').textContent = tip;
    $('#orgMatch').value = $('#orgReplacement').value = '';
  }

  function renderRuleList() {
    $('#orgRuleList').innerHTML = collect(rules.slice(state.offset, state.offset + perPage), (rule, i) => `
      <div class="org-rule">
        <div><small>${h(ruleTypes[rule.type]?.[0] || rule.type)}</small>
          <p>${h(rule.match)}${rule.type === 'ignore' ? '' : ' → ' + h(rule.replacement)}</p></div>
        <button class="btn btn--sm btn--ghost" data-org-forget="${state.offset + i}" ${locked()}>忘记</button>
      </div>`) || hint('还没有记忆。遇到重复归错的型号或字段，可以在这里添加规则。');
    $('#orgRulePages').innerHTML = pageButtons('offset', rules.length);
  }

  async function renderRules() {
    rules = (await get('rules')).items;
    state.offset = Math.max(0, Math.min(state.offset, Math.floor((rules.length - 1) / perPage) * perPage));
    $('#orgContent').innerHTML = `<div class="org-split">
      <form class="card kb-stack" id="orgRuleForm">
        <h4>新增纠错记忆</h4>
        <label class="field">处理方式
          <select class="input" id="orgRuleType">${collect(Object.entries(ruleTypes), ([key, [name]]) => `<option value="${key}">${name}</option>`)}</select>
        </label>
        <p class="kb-note" id="orgRuleTip"></p>
        <label class="field"><span id="orgMatchText"></span><input class="input" id="orgMatch" maxlength="60" required /></label>
        <label class="field" id="orgTarget"><span id="orgReplacementText"></span><input class="input" id="orgReplacement" maxlength="80" /></label>
        <button class="btn btn--primary" id="orgRuleSave" ${locked()}>记住这条规则</button>
      </form>
      <div class="card">
        <h4>本库规则 · ${rules.length} 条</h4>
        <p class="kb-note">规则立即应用于已有和新入库的资料，只调整档案，不改原件。修改后请重新核对相关参数。</p>
        <div id="orgRuleList"></div><div id="orgRulePages"></div>
      </div>
    </div>`;
    changeRuleType();
    renderRuleList();
  }

  async function saveRule() {
    const type = $('#orgRuleType').value;
    const match = $('#orgMatch').value.trim();
    const replacement = type === 'ignore' ? '' : $('#orgReplacement').value.trim();
    if (!match || (type !== 'ignore' && !replacement)) return showToast('请完整填写要记住的规则。', 'err');
    if (!window.confirm(`${ruleTypes[type][0]}「${match}」${replacement ? ' → 「' + replacement + '」' : ''}。此规则会立即影响已有档案和今后入库的资料，确认记住吗？`)) return;
    await post('rule', { type, match, replacement });
    await refresh();
    showToast('已应用纠错记忆，请核对变更后的档案。', 'ok');
  }

  async function forget(rule) {
    if (!window.confirm(`忘记「${ruleTypes[rule.type][0]} · ${rule.match}」？已有档案和今后入库的资料都将不再应用这条规则。`)) return;
    await post('forget', { id: rule.id });
    await refresh();
    showToast('已忘记这条规则。', 'ok');
  }

  async function renderView() {
    discardProposal();
    renderTools();
    $('#orgContent').replaceChildren();
    if (state.view === 'products') await renderProducts();
    else if (state.view === 'documents') await renderDocuments();
    else await renderRules();
  }

  function reset() {
    edits.clear();
    picks.clear();
    kbDir = undefined;
    state = defaults();
    product = proposal = counts = null;
    rules = documents = [];
    $('#orgQuery').value = '';
    $('#orgContent').replaceChildren();
    $('#orgOverview').replaceChildren();
    $('#orgWorkspace').hidden = true;
  }

  async function refresh(library, section) {
    if (library && library.kbDir !== kbDir) {
      reset();
      kbDir = library.kbDir;
    }
    if (section) state = { ...defaults(), view: section === 'documents' ? 'documents' : 'products',
      filter: section === 'conflicts' ? 'conflict' : 'all' };
    $('#orgWorkspace').hidden = true;
    $('#orgOverview').replaceChildren();
    $('#orgContent').replaceChildren();
    if (!kbDir) {
      $('#orgOverview').innerHTML = hint('选择知识库目录后，可在这里核对产品参数、定位冲突并记住纠错规则。');
      return;
    }
    counts = await get('overview');
    renderOverview();
    $('#orgWorkspace').hidden = false;
    await renderView();
  }

  root.addEventListener('input', ({ target }) => {
    const row = target.closest('.org-field');
    if (!row) return;
    const save = row.querySelector('[data-org-resolve]');
    const field = product.items[save.dataset.orgResolve];
    const id = row.querySelector('[data-org-choice]:checked')?.dataset.orgChoice;
    const note = row.querySelector('[data-org-note]').value;
    const unchanged = (id || '') === field.selectedId && note.trim() === field.note;
    save.disabled = !counts.ready || !id || unchanged;
    if (unchanged) edits.delete(editKey(field));
    else edits.set(editKey(field), { id, note, revision: field.revision, model: product.model });
    renderPending();
    row.querySelector('[data-org-dirty]').hidden = row.querySelector('[data-org-reset-edit]').hidden = unchanged;
    const pick = row.closest('.org-item').querySelector('[data-org-pick]');
    if (pick) {
      pick.disabled = !counts.ready || !unchanged;
      if (!unchanged && picks.delete(field.citationId)) renderSelected();
    }
  });
  root.addEventListener('change', ({ target }) => {
    if (target.id === 'orgRuleType') changeRuleType();
    if (target.hasAttribute('data-org-pick')) {
      const row = product.items[target.dataset.orgPick];
      if (target.checked) {
        if (selected().length >= 12) {
          target.checked = false;
          return showToast('单次最多带入 12 项，请先减少勾选。', 'err');
        }
        picks.set(row.citationId, { model: product.model, field: row.field });
      } else picks.delete(row.citationId);
      renderSelected();
    }
  });
  root.addEventListener('submit', event => {
    event.preventDefault();
    const form = event.target;
    if (form.id === 'orgSearch') {
      state = { ...defaults(), view: state.view, filter: state.filter, q: $('#orgQuery').value.trim() };
      run(renderView);
    } else if (form.id === 'orgFindField') {
      state.term = $('#orgTerm').value.trim();
      state.params = 0;
      run(renderProduct);
    } else if (form.id === 'orgRuleForm') {
      run(saveRule, '正在重新整理受影响的资料…');
    } else if (form.hasAttribute('data-org-assign-form')) {
      const model = form.querySelector('[data-org-new-model]').value.trim();
      if (!model) return showToast('请先输入完整的产品型号。', 'err');
      run(() => assign(documents[form.dataset.orgAssignForm], model));
    }
  });

  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const data = button.dataset;
    if (data.orgDocument) return run(() => openDocument(data.orgDocument, data.orgPart, button.closest('[data-org-entry]')?.dataset.orgEntry));
    if (data.orgWrite) return run(() => writeSelected([product.items[data.orgWrite].citationId]));
    if (button.id === 'orgWritePicked') return run(() => writeSelected(selected().map(([id]) => id)));
    if (button.id === 'orgClearPicks' || data.orgDrop) {
      for (const [id] of selected()) if (!data.orgDrop || id === data.orgDrop) picks.delete(id);
      return renderSelected();
    }
    if (button.id === 'orgClearTerm') {
      state.params = 0;
      state.term = '';
      return run(renderProduct);
    }
    if (data.orgResetEdit) {
      const index = Number(data.orgResetEdit);
      const row = product.items[index];
      edits.delete(editKey(row));
      button.closest('.org-item').outerHTML = fieldRow(row, index);
      renderSelected();
      renderPending();
      return;
    }
    if (button.id === 'orgDropPending') {
      if (!window.confirm(`放弃全部 ${edits.size} 项未保存的核对和理由？已保存的记录会保留。`)) return;
      edits.clear();
      return run(renderView);
    }
    if (data.orgResolve) return run(() => resolve(button, false));
    if (data.orgUndo) return run(() => resolve(button, true));
    if (data.orgSuggest) return run(() => suggest(button), '正在准备模型提取预览…');
    if (data.orgReset) return run(() => assign(documents[data.orgReset], ''));
    if (data.orgForget) return run(() => forget(rules[data.orgForget]));
    if (button.id === 'orgApply') return run(apply, '正在添加待核对的参数…');
    if (button.id === 'orgCancel') return discardProposal();
    if (button.id === 'orgBuild') return run(async () => {
      await post('build', {});
      await refresh();
      showToast('本批资料已整理。', 'ok');
    }, '正在本机整理已有资料…');
    if (data.orgModel) {
      state.model = data.orgModel;
      state.params = 0;
      state.term = '';
      return run(async () => {
        await renderProduct();
        $('#orgFile').scrollIntoView({ block: 'start' });
      });
    }
    if (data.orgView) state = { ...defaults(), view: data.orgView };
    else if (button.id === 'orgConflicts') state = { ...defaults(), filter: 'conflict' };
    else if (button.id === 'orgConfirmed') state = { ...defaults(), filter: 'confirmed' };
    else if (data.orgFilter) state = { ...defaults(), q: state.q, view: state.view, filter: data.orgFilter };
    else if (data.orgPage) {
      state[data.orgPage] = Number(button.value);
      if (state.view === 'rules') return renderRuleList();
      if (data.orgPage === 'params') return run(async () => {
        await renderProduct();
        $('#orgFile').scrollIntoView({block:'start'});
      });
      state.model = '';
      state.term = '';
      state.params = 0;
    } else return;
    run(async () => {
      await renderView();
      if (button.id === 'orgConflicts' || button.id === 'orgConfirmed') {
        ($('#orgFile') || $('#orgContent')).scrollIntoView({ block: 'start' });
      }
      if (button.hasAttribute('data-org-filename')) {
        $('#orgRuleType').value = 'filename';
        changeRuleType();
      }
    });
  });

  function returnToSource(entry) {
    const match = entry && [...all('[data-org-entry]')].find(el => el.dataset.orgEntry === entry);
    if (match) match.closest('.org-field').open = true;
    (match || $('#orgFile') || root).scrollIntoView({block:'center'});
  }
  // Unlike saved choices and pending edits keyed by field, these inputs live
  // only inside the current pane and would be lost on a background refresh.
  function pendingDraft() {
    if ($('#orgApply')) return '整理中心还有提取建议，请先核对或放弃。';
    if ($('#orgMatch')?.value.trim() || $('#orgReplacement')?.value.trim()) return '纠错规则尚未保存，请先保存或清空输入。';
    return '';
  }

  return { refresh, reset, returnToSource, pendingDraft,
    hasEdits: () => edits.size > 0 || picks.size > 0 || !!pendingDraft() };
}
