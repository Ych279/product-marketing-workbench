const $ = id => document.getElementById('quick' + id);
const names = { xiaohongshu: '小红书', sohu: '搜狐号', zhihu: '知乎' };
const normalize = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s/g, '');
const active = (root, flag) => root.classList.toggle('is-active', flag);

// Dynamic results stay in this page. Search terms, paths and titles are never
// sent to a model, saved as preferences, or used as executable commands.
export function initQuickFind({ api, tasks, getState, gotoProduct, gotoExport, gotoDraft, notify }) {
  const modal = $('Dialog'), query = $('Input'), list = $('Results');
  let tab = 'work', options = [], index = 0, entries = [], session = 0;
  const tabs = [...modal.querySelectorAll('[data-scope]')];
  function select(i, scroll = true) {
    if (!options.length) { query.removeAttribute('aria-activedescendant'); return; }
    index = (i + options.length) % options.length;
    for (const [n, node] of [...list.children].entries()) {
      active(node, index === n);
      node.setAttribute('aria-selected', index === n ? 'true' : 'false');
    }
    query.setAttribute('aria-activedescendant', list.children[index].id);
    if (scroll) list.children[index].scrollIntoView({ block: 'nearest' });
  }
  async function pick(i) {
    if (!options[i]) return;
    const command = options[i].go;
    modal.close();
    try { await command(); } catch (e) { notify(e.message, 'err'); }
  }
  function paint(keep = false) {
    const previous = keep && options[index];
    const key = normalize(query.value);
    const matches = entries.filter(o => key ? normalize(o.title + o.info + (o.alias || '')).includes(key) :
      tab === 'work' ? o.popular : o.section === tab);
    if (key) matches.sort((a,b) => Number(normalize(b.title).startsWith(key)) - Number(normalize(a.title).startsWith(key)));
    options = matches.slice(0, 100);
    for (const btn of tabs) {
      active(btn, !key && btn.dataset.scope === tab);
      btn.setAttribute('aria-pressed', String(!key && btn.dataset.scope === tab));
    }
    const pos = list.scrollTop;
    list.replaceChildren();
    $('Count').textContent = matches.length > 100 ? '前 100 条，请细化关键词' : matches.length + ' 项';
    if (!options.length) {
      const blank = document.createElement('p');
      blank.className = 'q-empty';
      blank.textContent = key ? '没有匹配的型号、任务或导出记录。' : tab === 'history' ? '生成彩页或电商详情页后，可在这里找回成品。' : '当前没有可用项目。';
      list.append(blank);
    }
    options.forEach(({ title, info, tag }, n) => {
      const row = document.createElement('div');
      row.setAttribute('role','option');
      row.id = 'quickRow' + n;
      row.className = 'q-item';
      const label = document.createElement('span');
      label.textContent = tag;
      const text = document.createElement('b');
      text.textContent = title;
      const hint = document.createElement('small');
      hint.textContent = info;
      row.title = title + ' · ' + info;
      row.append(label, text, hint);
      row.onclick = () => pick(n);
      list.append(row);
    });
    list.scrollTop = keep ? pos : 0;
    select(Math.max(0, options.indexOf(previous)), false);
  }
  function scope(value) {
    tab = value;
    query.value = '';
    paint();
    query.focus();
  }
  async function open(section = 'work') {
    const state = getState();
    if (!state || modal.open || document.querySelector('dialog[open], .modal-backdrop:not([hidden])')) return;
    const id = ++session;
    entries = tasks.map(([tag, title, alias, go, popular]) => ({ tag, title, alias, go, info: '', popular, section: 'tasks' }));
    for (const p of state.products) entries.push({ tag: '型号', title: p.id, info: p.title, alias: p.model,
      section: 'products', go: () => gotoProduct(p.id) });
    for (const entry of state.recentExports) {
      entries.push({ tag: '已导出', title: entry.skuLabel, info: [new Date(entry.time).toLocaleDateString('zh-CN'),
        entry.workflowId === 'ecommerce-detail' ? '电商' : '彩页', entry.template.name].join(' · '),
        section: 'history', go: () => gotoExport(entry) });
    }
    modal.showModal();
    scope(section);
    if (!state.config.paths?.outputRoot) return;
    try {
      const { drafts } = await api('/api/daily/state');
      if (!modal.open || session !== id || !drafts?.length || getState() !== state) return;
      for (const d of drafts) {
        if (!Object.hasOwn(names, d.platform)) continue;
        entries.push({ tag: '草稿', title: '续写' + names[d.platform] + '稿件',
          info: new Date(d.updatedAt).toLocaleString('zh-CN'), popular: true, section: 'tasks', go: () => gotoDraft(d.platform) });
      }
      paint(true);
    } catch { /* A disabled daily workflow must not block local navigation. */ }
  }
  query.oninput = () => paint();
  query.onkeydown = e => {
    if (e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); pick(index); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      select(index + (e.key === 'ArrowDown' ? 1 : -1));
    }
  };
  for (const btn of tabs) btn.onclick = () => scope(btn.dataset.scope);
  $('Close').onclick = () => modal.close();
  modal.addEventListener('close', () => {
    // A close event is queued. A second Ctrl+K may already have opened a new search.
    if (modal.open) return;
    session++;
    query.value = '';
    list.replaceChildren();
    entries = [];
    options = [];
  });
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.isComposing && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (modal.open) query.focus();
      else open();
    }
  });
  $('Open').onclick = () => open();
  return { open };
}
