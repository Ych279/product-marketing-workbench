// The preview owns these settings. Never copy them into the source, selection or export.
const min = 28, max = 240;
const clamp = px => Math.min(max, Math.max(min, Math.round(px)));
const storageKey = 'pmw.table.previewHeight.v1';

export function heightControls() {
  return `<div class="ts-height" role="group" aria-label="预览行高" title="仅调整预览行高，导出保留完整内容">
    <span class="ts-note">行高</span>
    <div class="ts-switch">
      <button type="button" data-ts-height="auto" aria-pressed="true">智能适配</button>
      <button type="button" data-ts-height="manual" aria-pressed="false">手动</button>
    </div>
    <div data-ts-manual hidden>
      <input type="range" min="${min}" max="${max}" aria-label="调节预览行高">
      <input type="number" min="${min}" max="${max}" aria-label="预览行高像素" title="${min}–${max} 像素">
      <span>px</span>
    </div>
    <button type="button" data-ts-reset-rows class="link-btn" hidden>还原单行</button>
  </div>`;
}

export function rowTools() {
  return '<button type="button" data-ts-unfold aria-label="展开整行" aria-expanded="false" title="展开整行，查看完整内容">' +
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m6 3 5 5-5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>';
}

export function resizeHandle() {
  return '<button type="button" data-ts-resize aria-label="调整此行高度，方向键微调，双击或按回车还原" title="拖动调整此行高度，双击还原"></button>';
}

export function initRowHeights(root) {
  let manual = false, px = 48, drag;
  const sizes = new Map(), opened = new Set();
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey));
    if (Number.isFinite(saved?.px)) {
      px = clamp(saved.px);
      manual = saved.manual === true;
    }
  } catch { /* The preview also works without browser storage. */ }

  function syncControls(editing) {
    for (const toolbar of root.querySelectorAll('.ts-height')) {
      toolbar.querySelector('[data-ts-height="auto"]').setAttribute('aria-pressed', !manual);
      toolbar.querySelector('[data-ts-height="manual"]').setAttribute('aria-pressed', manual);
      toolbar.querySelector('[data-ts-manual]').hidden = !manual;
      for (const input of toolbar.querySelectorAll('input')) {
        if (input !== editing) input.value = px;
      }
      toolbar.querySelector('[data-ts-reset-rows]').hidden = !sizes.size && !opened.size;
    }
  }
  // Body cells reserve 4 px on each side and a 1 px rule. Only show whole lines.
  function applySize(node, value) {
    if (value == null) {
      for (const key of ['--ts-rh', '--ts-room', '--ts-lines']) node.style.removeProperty(key);
      return;
    }
    node.style.setProperty('--ts-rh', value + 'px');
    node.style.setProperty('--ts-room', value - 9 + 'px');
    node.style.setProperty('--ts-lines', Math.floor((value - 9) / 18));
  }
  function applyRow(tr) {
    const id = tr.dataset.tsPreviewRow;
    applySize(tr, sizes.get(id));
    const open = opened.has(id);
    const toggle = tr.querySelector('[data-ts-unfold]');
    toggle.setAttribute('aria-expanded', open);
    toggle.setAttribute('aria-label', open ? '收起整行' : '展开整行');
    toggle.title = open ? '收起整行' : '展开整行，查看完整内容';
    tr.classList.toggle('ts-row-open', open);
    tr.classList.toggle('ts-row-sized', sizes.has(id));
  }
  function paint(grid) {
    syncControls();
    applySize(grid, manual ? px : null);
    for (const tr of grid.querySelectorAll('[data-ts-preview-row]')) applyRow(tr);
  }
  function reset() {
    drag = null;
    sizes.clear();
    opened.clear();
  }
  function setAll(fixed, value = px, editing) {
    const changed = !!(sizes.size || opened.size);
    reset();
    manual = fixed;
    px = clamp(value);
    syncControls(editing);
    for (const grid of root.querySelectorAll('.ts-grid')) {
      applySize(grid, manual ? px : null);
      if (changed) for (const tr of grid.querySelectorAll('.ts-row-open, .ts-row-sized')) applyRow(tr);
    }
    try { sessionStorage.setItem(storageKey, JSON.stringify({manual, px})); } catch { /* optional */ }
  }
  function setRow(tr, value) {
    const id = tr.dataset.tsPreviewRow;
    opened.delete(id);
    if (value == null) sizes.delete(id);
    else sizes.set(id, clamp(value));
    applyRow(tr);
    syncControls();
  }

  root.addEventListener('click', ({target}) => {
    if (target.hasAttribute('data-ts-height')) setAll(target.dataset.tsHeight === 'manual');
    if (target.hasAttribute('data-ts-reset-rows')) setAll(manual);
    const toggle = target.closest('[data-ts-unfold]');
    if (!toggle) return;
    const tr = toggle.closest('tr');
    const id = tr.dataset.tsPreviewRow;
    if (opened.has(id)) opened.delete(id);
    else opened.add(id);
    applyRow(tr);
    syncControls();
  });
  root.addEventListener('input', ({target}) => {
    if (target.matches('[data-ts-manual] input') && target.value && target.validity.valid) {
      setAll(true, target.valueAsNumber, target);
    }
  });
  root.addEventListener('change', ({target}) => {
    if (!target.matches('[data-ts-manual] input[type=number]')) return;
    if (!Number.isFinite(target.valueAsNumber)) target.value = px;
    else setAll(true, target.valueAsNumber);
  });
  root.addEventListener('keydown', event => {
    const {target, key} = event;
    if (target.matches('[data-ts-manual] input[type=number]') && key === 'Enter') {
      event.preventDefault();
      target.blur();
    }
    if (!target.hasAttribute('data-ts-resize')) return;
    const tr = target.closest('tr');
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      event.preventDefault();
      setRow(tr, tr.offsetHeight + (key === 'ArrowUp' ? -1 : 1) * (event.shiftKey ? 10 : 2));
    } else if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      setRow(tr, null);
    }
  });
  root.addEventListener('dblclick', ({target}) => {
    if (target.hasAttribute('data-ts-resize')) setRow(target.closest('tr'), null);
  });
  root.addEventListener('pointerdown', event => {
    const handle = event.target;
    if (!handle.hasAttribute('data-ts-resize') || event.button !== 0 || !event.isPrimary) return;
    const tr = handle.closest('tr');
    drag = {handle, tr, start: event.clientY, height: tr.offsetHeight, pointer: event.pointerId};
    handle.setPointerCapture(event.pointerId);
  });
  root.addEventListener('pointermove', event => {
    if (!drag || drag.pointer !== event.pointerId) return;
    const delta = event.clientY - drag.start;
    if (!drag.active && Math.abs(delta) < 2) return;
    drag.active = true;
    const height = clamp(drag.height + delta);
    drag.handle.dataset.pixels = height + ' px';
    setRow(drag.tr, height);
  });
  function release(event) {
    if (drag?.pointer !== event.pointerId) return;
    delete drag.handle.dataset.pixels;
    drag = null;
  }
  for (const type of ['pointerup','pointercancel','lostpointercapture']) root.addEventListener(type, release);
  return {paint, reset};
}
