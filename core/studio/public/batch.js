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
  let checkpoint, tasks = [], listVersion = 0, preferred, changed = false, note = '';
  const resume = make('section', '', 'batch-resume');
  resume.hidden = true;
  resume.innerHTML = '<div><strong>未完成批次</strong>' +
    '<select id="batchHistory" class="input" aria-label="未完成批次"></select>' +
    '<button class="btn btn--outline btn--sm" id="batchResume">继续质检</button>' +
    '<button class="link-btn" id="batchForget">清除记录</button></div>' +
    '<p class="batch-detail" id="batchResumeHint"></p>';
  $('Tools').before(resume);
  const message = make('p', '', 'batch-detail batch-note');
  message.setAttribute('role', 'status');
  $('Progress').before(message);
  const retryHint = make('span', '', 'batch-retry');
  $('Warning').prepend(retryHint);
  const task = () => tasks.find(t => t.id === $('History').value);
  function showTask() {
    const t = task();
    $('Forget').textContent = '清除记录';
    if (!t) return;
    $('Forget').disabled = t.active;
    $('Resume').textContent = t.active ? '刷新进度' : '继续质检';
    $('ResumeHint').textContent = t.active ? '正在生成，请等当前项完成再刷新。' : [
      '会跳过已生成的 ' + t.done + ' 款。', t.failed && '失败 ' + t.failed + ' 款。',
      t.unknown && '有 ' + t.unknown + ' 款结果待核对。',
      t.changed ? '设置有变化，续做将使用上方参数。' : '复核后再点生成。',
    ].filter(Boolean).join('');
  }
  async function refresh(preselect) {
    const version = ++listVersion;
    resume.hidden = true;
    tasks = [];
    if (!config.outRoot) {
      if (preselect) { note = '请选择上次的输出目录，再打开这个批次。'; update(); }
      return;
    }
    try {
      const result = await post('batch/list', { config });
      if (version !== listVersion || mode !== 'pick' || !modal.open) return;
      tasks = result.tasks;
      $('History').replaceChildren(...tasks.map(t => new Option(
        new Date(t.updated).toLocaleString('zh-CN') + ' · 已完成 ' + t.done + '/' + t.total, t.id)));
      if (preselect) {
        if (tasks.some(t => t.id === preselect)) $('History').value = preselect;
        else note = '该批次已结束或输出目录不一致，请核对上方目录。';
      }
      showTask();
      update();
    } catch (e) {
      if (version === listVersion && mode === 'pick') { note = '无法读取批次进度。' + e.message; update(); }
    }
  }
  $('History').onchange = showTask;
  $('Resume').onclick = () => {
    const t = task();
    if (t?.active) refresh(t.id);
    else if (t) processRows(t);
  };
  $('Forget').onclick = async () => {
    const t = task();
    if (!t || busy || t.active) return;
    if ($('Forget').textContent !== '确认清除') {
      $('Forget').textContent = '确认清除';
      $('ResumeHint').textContent = '仅清除这次进度，已导出的成品和原产品资料都会保留。';
      return;
    }
    const version = ++listVersion;
    $('Forget').disabled = true;
    try {
      await post('batch/clear', { config, id: t.id, version: t.version, confirmed: true });
      if (version === listVersion) note = '已清除本次进度，成品和原资料已保留。';
    } catch (e) { if (version === listVersion) note = e.message; }
    if (version === listVersion) { update(); refresh(); }
  };
  const selected = () => items.filter(row => row.selected);
  const ready = () => selected().filter(row => row.qa?.ok && row.qa.review && !row.qa.sampleNotice && !row.result && !row.error);
  function update() {
    const picking = mode === 'pick', checked = mode === 'review';
    const count = selected().length;
    const eligible = ready();
    const flagged = eligible.filter(row => row.qa.warnings.length || row.unknown || changed);
    retryHint.textContent = [eligible.some(r => r.unknown) && '请先核对输出目录中待确认的型号，确认仍需重新生成。',
      changed && '上次设置与当前不同，未完成项将使用上方参数。'].filter(Boolean).join('');
    resume.hidden = !picking || !tasks.length || busy;
    message.textContent = note || (picking && config.outRoot ? '开始质检后自动保存进度。外部型号重启后需从文件夹重新加入。' : '');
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
    } else if (row.qa.warnings.length || row.unknown) {
      tag(row.unknown ? '上次结果待核对' : '请复核', 'is-warn');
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
    note = '';
    tasks = [];
    mode = 'pick';
    paint();
    modal.showModal();
    $('Filter').focus();
    refresh(preferred);
  }
  function open(taskId) {
    const ctx = context();
    if (!ctx) return;
    $('Added').textContent = '';
    preferred = typeof taskId === 'string' ? taskId : undefined;
    items = ctx.products.map(p => ({ label: p.id + (p.title && p.title !== p.id ? ' · ' + p.title : ''),
      dir: p.dir, external: p.external, selected: p.dir === ctx.current }));
    $('Filter').value = '';
    setup(ctx);
  }

  async function processRows(resuming) {
    if (busy || (!resuming && $('Next').disabled)) return;
    if (mode === 'done') return modal.close();
    const exporting = mode === 'review';
    let todo = exporting ? ready() : selected();
    if (!todo.length && !resuming) return;
    if (!exporting) {
      ++listVersion;
      checkpoint = undefined;
      note = '';
      changed = Boolean(resuming?.changed);
      for (const r of items) { r.qa = null; r.error = ''; r.result = null; r.unknown = false; }
      mode = 'checking';
    }
    busy = true;
    stop = false;
    cursor = 0;
    total = todo.length;
    setWorking(true);
    try {
      paint();
      if (!exporting && config.outRoot) {
        if (resuming) {
          const result = await post('batch/resume', { config, id: resuming.id, version: resuming.version, dirs: items.map(r => r.dir) });
          checkpoint = result.checkpoint;
          for (const row of items) row.selected = false;
          for (const { index, unknown } of result.matches) {
            items[index].selected = true;
            items[index].unknown = unknown;
          }
          todo = selected();
          total = todo.length;
          note = '已跳过 ' + resuming.done + ' 款成品，继续核对 ' + total + ' 款。' +
            (result.missing ? '另有 ' + result.missing + ' 款未找到，可从文件夹加入后再续做。' : '');
        } else {
          ({ checkpoint } = await post('batch/create', { config, dirs: todo.map(r => r.dir) }));
        }
        if (!checkpoint?.ticket) throw new Error('未能保存批次进度，请稍后重试。');
        preferred = checkpoint.id;
        paint();
      }
      for (const row of todo) {
        if (stop) break;
        row.status.textContent = exporting ? '正在生成…' : '正在质检…';
        try {
          const data = { ...config, dir: row.dir };
          if (exporting) {
            const result = await post('pdp/run', { ...data, batch: true, review: row.qa.review, checkpoint,
              confirmRetry: (row.unknown || changed) && $('Ack').checked });
            if (!result.ok || !result.outDir || !(result.sliceReport?.length || result.documents?.length)) {
              throw new Error('未收到完整的出图回执。');
            }
            row.result = result;
            onResult(row.result);
          } else {
            const qa = await post('pdp/qa', data);
            if (!Array.isArray(qa.errors) || !Array.isArray(qa.warnings)) throw new Error('未收到完整的质检结果。');
            row.qa = qa;
          }
        } catch (e) {
          row.error = e.message;
          if (!e.httpStatus) {
            stop = true;
            if (exporting) row.error = '未收到出图结果，请先核对进度和成品。';
            note = '与工作台的连接已中断。恢复连接后重新打开批量出图' + (checkpoint ? '，查看进度后继续。' : '。');
          }
        }
        describe(row);
        cursor++;
        update();
      }
      if (stop && checkpoint && !note.includes('中断')) note = '已暂停。重新打开批量出图即可从本次进度继续。';
      mode = exporting ? 'done' : 'review';
    } catch (e) {
      note = e.message;
      mode = 'pick';
    } finally {
      busy = false;
      setWorking(false);
      paint();
      if (mode === 'pick') refresh();
    }
  }
  $('Filter').oninput = paint;
  $('Select').onclick = () => { visible.forEach(r => { r.selected = true; }); paint(); };
  $('Clear').onclick = () => { items.forEach(r => { r.selected = false; }); paint(); };
  $('Close').onclick = () => modal.close();
  $('Next').onclick = () => processRows();
  $('Ack').onchange = update;
  $('Stop').onclick = () => { stop = true; update(); };
  $('Back').onclick = () => {
    for (const r of items) if (r.result) r.selected = false;
    mode = 'pick';
    note = '';
    $('Filter').value = '';
    $('Ack').checked = false;
    paint();
    refresh();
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
