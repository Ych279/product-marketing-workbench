import { exportTotals } from './brand.js';

const $ = id => document.getElementById('batch' + id);
const make = (type, text, cls) => {
  const el = document.createElement(type);
  if (cls) el.className = cls;
  el.textContent = text;
  return el;
};

export function initBatch({ api, context, setWorking, onResult, chooseOutput, chooseProducts, notify }) {
  const modal = $('Dialog');
  const post = (url, data) => api('/api/' + url, { method: 'POST', body: JSON.stringify(data) });
  let mode = 'pick', busy = false, stop = false, total = 0;
  let items = [], config, visible = [], cursor = 0;
  const selected = () => items.filter(row => row.selected);
  const ready = () => selected().filter(row => row.qa?.ok && row.qa.review && !row.qa.sampleNotice && !row.result && !row.error);
  function update() {
    const picking = mode === 'pick', checked = mode === 'review';
    const count = selected().length;
    const eligible = ready();
    const flagged = eligible.filter(row => row.qa.warnings.length);
    $('Sources').hidden = !picking;
    const hidden = count - visible.reduce((sum, r) => sum + Number(r.selected), 0);
    $('Tools').hidden = !picking;
    $('Added').hidden = !picking;
    $('Select').disabled = !visible.length;
    $('Clear').disabled = count === 0;
    $('Close').disabled = busy;
    $('Back').hidden = picking || busy;
    $('Stop').hidden = !busy;
    $('Stop').disabled = stop;
    $('Choose').hidden = !!config.outRoot || busy || mode === 'done';
    $('Warning').hidden = busy || !checked || !flagged.length;
    $('Next').hidden = busy;
    $('Next').disabled = !count || (checked && (!config.outRoot || !eligible.length || (flagged.length && !$('Ack').checked)));
    $('Next').textContent = picking ? '开始质检' : checked ? '生成 ' + eligible.length + ' 款' : '完成';
    $('Progress').hidden = !busy;
    $('Progress').max = Math.max(1, total);
    $('Progress').value = cursor;
    if (busy) $('Count').textContent = (stop ? '正在收尾' : checked ? '正在生成' : '正在质检') + ' · ' + cursor + ' / ' + $('Progress').max;
    else if (picking) $('Count').textContent = '已选 ' + count + ' 款' + (hidden ? '，其中 ' + hidden + ' 款被筛选隐藏' : '');
    else if (checked) $('Count').textContent = '可生成 ' + eligible.length + ' 款 · 有提醒 ' + flagged.length + ' 款 · 跳过 ' + (count - eligible.length) + ' 款';
    else $('Count').textContent = '已生成 ' + items.filter(r => r.result).length + ' / ' + count + ' 款，未生成的可重新选择。';
  }

  function describe(row) {
    const node = row.status;
    node.replaceChildren();
    const details = message => node.append(make('div', message, 'batch-detail'));
    const tag = (text, tone = '') => node.append(make('strong', text, tone));
    if (row.result) {
      tag('已生成', 'is-good');
      const btn = make('button', '打开目录', 'link-btn');
      btn.onclick = () => post('open-folder', { path: row.result.outDir }).catch(e => details(e.message));
      node.append(btn);
      if (config.workflowId === 'pdp-generator') {
        details(exportTotals(row.result).summary);
        (row.result.outputWarnings || []).forEach(details);
      }
    } else if (row.error) { tag('未生成', 'is-error'); details(row.error); }
    else if (!row.qa) tag('尚未检查');
    else if (row.qa.sampleNotice || !row.qa.ok || !row.qa.review) {
      tag('已跳过', 'is-error');
      if (row.qa.sampleNotice) details(row.qa.sampleNotice);
      row.qa.errors.forEach(details);
    } else if (row.qa.warnings.length) {
      tag('请复核', 'is-warn');
      row.qa.warnings.forEach(details);
    } else tag(mode === 'done' ? '未开始' : '质检通过', 'is-good');
  }

  function paint() {
    const term = $('Filter').value.trim().toLowerCase();
    visible = mode === 'pick' ? items.filter(row => row.label.toLowerCase().includes(term)) : selected();
    const list = $('List');
    list.replaceChildren();
    if (!visible.length) list.append(make('p', items.length ? '没有匹配的型号，请换个关键词。' : '请从文件夹加入已有产品，或先新建型号。内置演示不参加批量出图。', 'batch-detail'));
    for (const row of visible) {
      const el = make(mode === 'pick' ? 'label' : 'div', '', 'batch-row');
      if (mode === 'pick') {
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = row.selected;
        box.onchange = () => { row.selected = box.checked; update(); };
        el.append(box);
      }
      const name = make('span', row.label);
      name.title = row.dir;
      if (row.external) name.append(make('small', row.dir, 'batch-origin'));
      el.append(name);
      if (mode !== 'pick') {
        row.status = make('div', '', 'batch-result');
        describe(row);
        el.append(row.status);
      }
      list.append(el);
    }
    list.scrollTop = 0;
    update();
  }
  function setup(ctx) {
    config = ctx.request;
    $('Settings').textContent = ctx.description;
    $('Path').textContent = config.outRoot || '未选择目录，可先质检';
    $('Ack').checked = false;
    mode = 'pick';
    paint();
    modal.showModal();
    $('Filter').focus();
  }
  function open() {
    const ctx = context();
    if (!ctx) return;
    $('Added').textContent = '';
    items = ctx.products.map(p => ({ label: p.id + (p.title && p.title !== p.id ? ' · ' + p.title : ''),
      dir: p.dir, external: p.external, selected: p.dir === ctx.current }));
    $('Filter').value = '';
    setup(ctx);
  }

  async function processRows() {
    if (busy || $('Next').disabled) return;
    if (mode === 'done') return modal.close();
    const exporting = mode === 'review';
    const todo = exporting ? ready() : selected();
    if (!todo.length) return;
    if (!exporting) {
      for (const r of todo) { r.qa = null; r.error = ''; r.result = null; }
      mode = 'checking';
    }
    busy = true;
    stop = false;
    cursor = 0;
    total = todo.length;
    setWorking(true);
    try {
      paint();
      for (const row of todo) {
        if (stop) break;
        row.status.textContent = exporting ? '正在生成…' : '正在质检…';
        try {
          const data = { ...config, dir: row.dir };
          if (exporting) {
            row.result = await post('pdp/run', { ...data, batch: true, review: row.qa.review });
            onResult(row.result);
          } else row.qa = await post('pdp/qa', data);
        } catch (e) { row.error = e.message; }
        describe(row);
        cursor++;
        update();
      }
    } finally {
      busy = false;
      mode = exporting ? 'done' : 'review';
      setWorking(false);
      paint();
    }
  }
  $('Filter').oninput = paint;
  $('Select').onclick = () => { visible.forEach(r => { r.selected = true; }); paint(); };
  $('Clear').onclick = () => { items.forEach(r => { r.selected = false; }); paint(); };
  $('Close').onclick = () => modal.close();
  $('Next').onclick = processRows;
  $('Ack').onchange = update;
  $('Stop').onclick = () => { stop = true; update(); };
  $('Back').onclick = () => {
    for (const r of items) if (r.result) r.selected = false;
    mode = 'pick';
    $('Filter').value = '';
    $('Ack').checked = false;
    paint();
  };
  $('Sources').onclick = async () => {
    modal.close();
    try {
      const dir = await chooseProducts();
      if (dir) {
        const found = await api('/api/fs/list?dir=' + encodeURIComponent(dir));
        const candidates = found.entries.filter(e => e.hasSpec).map(e => ({ dir: e.path, label: e.name }));
        if (found.currentHasSpec) candidates.unshift({ dir: found.currentDir, label: found.currentDir.split(/[\\/]/).pop() });
        const seen = new Set(items.map(row => row.dir.toLowerCase()));
        let added = 0;
        for (const row of candidates) {
          if (seen.has(row.dir.toLowerCase())) continue;
          seen.add(row.dir.toLowerCase());
          items.push({ ...row, selected: false, external: true });
          added++;
        }
        $('Filter').value = '';
        $('Added').textContent = added ? '已加入 ' + added + ' 款，勾选后再质检。' :
          '未找到新型号。请选择带 spec.yaml 的文件夹或它的上一级。';
      }
    } catch (e) { $('Added').textContent = e.message; }
    const ctx = context();
    if (ctx) setup(ctx);
  };
  $('Choose').onclick = async () => {
    modal.close();
    try { await chooseOutput(); } catch (e) { notify(e.message, 'err'); }
    const ctx = context();
    if (ctx) setup(ctx);
  };
  modal.oncancel = e => { if (busy) e.preventDefault(); };
  return { open };
}
