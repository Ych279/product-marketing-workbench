// Only the preview and its explicit copy/export requests see this sparse overlay.
// Source rows stay immutable for lookup, catalog storage, permissions and AI.
const key = (rowId, columnId) => rowId + '\0' + columnId;
const selector = '[data-ts-edit-row][data-ts-edit-col]';

export function editControls() {
  return `<div class="ts-actions ts-edits">
    <span class="ts-note" data-ts-edit-hint>点击单元格修改或补填</span>
    <button type="button" class="link-btn" data-ts-clear-edits hidden>还原全部</button>
  </div>`;
}

export function initTableEditor(root, {getRow, getColumn, getTitle, commit}) {
  const changes = new Map();
  const original = (row, col) => row.cells[col] ?? '';
  const value = (row, col) => changes.get(key(row.id, col))?.value ?? original(row, col);
  const dialog = document.createElement('dialog');
  dialog.className = 'ts-dialog';
  dialog.id = 'tsCellEditor';
  dialog.setAttribute('aria-labelledby', 'tsCellLabel');
  dialog.innerHTML = `
    <div class="ts-line ts-titlebar"><h3 id="tsCellLabel"></h3>
      <button type="button" class="icon-close" aria-label="关闭" id="tsCellClose">×</button></div>
    <div class="ts-modal-body">
      <textarea id="tsCellValue" class="input" rows="4" aria-labelledby="tsCellLabel" placeholder="填写内容" spellcheck="false" autofocus></textarea>
      <div class="ts-line ts-note"><span>Enter 应用 · Shift + Enter 换行 · Tab 下一格</span><span id="tsCellLength"></span></div>
      <details id="tsCellOriginal"><summary>查看原值</summary><div></div></details>
      <p class="ts-note">手改内容按文字复制和导出。原表、图片和分类保持不变。</p>
      <p class="ts-alert" role="alert" hidden></p>
      <div class="ts-end">
        <button type="button" id="tsCellRevert" class="link-btn">恢复原值</button>
        <button type="button" id="tsCellCancel" class="btn btn--outline btn--sm">取消</button>
        <button type="button" id="tsCellSave" class="btn btn--primary btn--sm">应用</button>
      </div>
    </div>`;
  root.appendChild(dialog);
  const $ = id => dialog.querySelector('#' + id);
  const input = $('tsCellValue'), error = dialog.querySelector('[role=alert]');
  let current;

  // A history item is the inverse of a patch. Undefined removes a change,
  // while '' explicitly blanks the cell. Neither duplicates the source data.
  function apply(patch) {
    const inverse = [];
    for (const {rowId, columnId, value} of patch) {
      const id = key(rowId, columnId);
      inverse.push({rowId, columnId, value: changes.get(id)?.value});
      if (value === undefined) changes.delete(id);
      else changes.set(id, {rowId, columnId, value});
    }
    return inverse;
  }
  function selected(rowIds, columns) {
    const fields = new Set(columns);
    return [...changes.values()].filter(c => rowIds.has(c.rowId) && fields.has(c.columnId));
  }
  function sync(count, active) {
    for (const hint of root.querySelectorAll('[data-ts-edit-hint]')) {
      hint.hidden = !active && !changes.size;
      hint.textContent = changes.size ? '已改 ' + changes.size + ' 格' +
        (count < changes.size ? ' · 本表 ' + count + ' 格' : '') : '点击单元格修改或补填';
    }
    for (const button of root.querySelectorAll('[data-ts-clear-edits]')) button.hidden = !changes.size;
  }
  function validate() {
    const next = input.value;
    $('tsCellLength').textContent = next.length + ' / 32767';
    let message = '';
    if (next.length > 32767) message = '单元格最多 32767 个字符，请缩短内容。';
    else if (/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/u.test(next)) message = '含有无效字符，请检查粘贴的内容。';
    else if (next !== current.initial && next !== original(current.row, current.col)) {
      const id = key(current.row.id, current.col);
      if (changes.size >= 5000 && !changes.has(id)) message = '一次最多修改 5000 格，请分批导出。';
      let total = next.length;
      for (const [other, edit] of changes) if (other !== id) total += edit.value.length;
      if (total > 1000000) message = '累计修改内容超过 100 万字符，请分批导出。';
    }
    error.textContent = message;
    error.hidden = !message;
    $('tsCellSave').disabled = !!message;
    return !message;
  }
  function open(cell) {
    const {tsEditRow: rowId, tsEditCol: col} = cell.dataset;
    const row = getRow(rowId), column = getColumn(col);
    if (!row || !column || column.virtual || col === 'sourceSheet') return;
    input.value = value(row, col);
    current = {grid:cell.closest('.ts-grid'), row, col, initial:input.value};
    const title = getTitle(row);
    $('tsCellLabel').textContent = [column.name, title, '第 ' + row.rowNumber + ' 行'].filter(Boolean).join(' · ');
    $('tsCellRevert').hidden = !changes.has(key(rowId, col));
    const source = $('tsCellOriginal');
    source.open = false;
    source.hidden = $('tsCellRevert').hidden;
    source.querySelector('div').textContent = source.hidden ? '' : original(row, col) || '（空白）';
    validate();
    if (!dialog.open) dialog.showModal();
    input.focus();
    input.select();
  }
  function close() {
    dialog.close();
    current = null;
    input.value = '';
    $('tsCellLabel').textContent = '';
    $('tsCellOriginal').querySelector('div').textContent = '';
  }
  function save(direction = 0, revert = false) {
    if (!revert && !validate()) return;
    const {grid, row, col, initial} = current;
    // A late state refresh can replace the cells while the editor is open.
    const locate = (r, c) => grid.querySelector('[data-ts-edit-row="' +
      CSS.escape(r) + '"][data-ts-edit-col="' + CSS.escape(c) + '"]');
    const cell = locate(row.id, col);
    const pending = revert || input.value !== initial;
    const cells = direction ? [...grid.querySelectorAll(selector)] : [];
    const target = direction && cell ? cells[cells.indexOf(cell) + direction] : cell;
    const next = revert || input.value === original(row, col) ? undefined : input.value;
    if (pending) commit([{rowId:row.id, columnId:col, value:next}]);
    // Filters can remove a column as soon as its last value is cleared.
    const dest = pending && target ? locate(target.dataset.tsEditRow, target.dataset.tsEditCol) : target;
    if (direction && dest) {
      dest.scrollIntoView({block:'nearest',inline:'nearest'});
      open(dest);
    } else {
      close();
      dest?.focus({preventScroll:true});
    }
  }
  input.oninput = validate;
  input.onkeydown = event => {
    if (event.isComposing || event.keyCode === 229) return;
    if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
      event.preventDefault();
      save(event.key === 'Tab' ? (event.shiftKey ? -1 : 1) : 0);
    }
  };
  dialog.oncancel = event => { event.preventDefault(); close(); };
  $('tsCellCancel').onclick = $('tsCellClose').onclick = close;
  $('tsCellSave').onclick = () => save();
  $('tsCellRevert').onclick = () => save(0, true);
  root.addEventListener('click', event => {
    if (event.target.closest('[data-ts-clear-edits]') && changes.size &&
        window.confirm('还原本次全部 ' + changes.size + ' 格修改？包括当前未显示的内容，已导出的文件不受影响。')) {
      commit([...changes.values()].map(({rowId, columnId}) => ({rowId, columnId})));
    }
    const cell = event.target.closest(selector);
    if (cell && !event.target.closest('button') && window.getSelection()?.isCollapsed !== false) open(cell);
  });
  root.addEventListener('keydown', event => {
    if (event.target.matches(selector) && ['Enter','F2'].includes(event.key)) {
      event.preventDefault();
      open(event.target);
    }
  });
  return {
    value, apply, selected, sync,
    changed: (row, col) => changes.has(key(row.id, col)),
    get size() { return changes.size; },
    get pending() { return !!current && input.value !== current.initial; },
    reset() { if (dialog.open) close(); changes.clear(); },
  };
}
