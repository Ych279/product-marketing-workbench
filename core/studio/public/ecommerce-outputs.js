const $ = id => document.getElementById(id);
const labels = { main: '轮播主图', full: '详情长图', slices: '详情切片', spec: '参数小图', html: '离线网页', md: '质检报告' };
const all = Object.keys(labels);
const documentKey = key => key === 'html' || key === 'md';

export function ecommerceOutputKeys(cfg) {
  return typeof cfg.ecommerceOutputs === 'string' ? cfg.ecommerceOutputs.split(',') : all;
}

export function describeEcommerceOutputs(cfg) {
  const keys = ecommerceOutputKeys(cfg);
  return keys.map(key => labels[key]).join('、') +
    (keys.some(key => !documentKey(key)) ? ' · ' + (cfg.format === 'both' ? 'JPG + PNG' : cfg.format.toUpperCase()) : '');
}

// Settings also apply to mixed batches. Keep the user's full selection while
// showing which files the current product can actually produce.
export function syncEcommerceOutputs(cfg, target, busy) {
  const keys = ecommerceOutputKeys(cfg);
  const active = keys.filter(key => !target || documentKey(key) ||
    (key === 'main' ? target !== 'detail' : target !== 'main'));
  const section = $('ecommerceOutputs');
  for (const box of section.querySelectorAll('input')) box.checked = keys.includes(box.value);
  for (const input of section.querySelectorAll('input, button, select')) input.disabled = busy;
  const format = cfg.format === 'both' ? 'JPG + PNG' : cfg.format.toUpperCase();
  const hasSlices = active.some(key => key === 'slices' || key === 'spec');
  const hasLarge = active.some(key => key === 'main' || key === 'full');
  $('imageFormatField').hidden = !keys.some(key => !documentKey(key));
  $('ecommerceOutputBrief').textContent = !active.length ? '请调整勾选范围' :
    active.length === 6 ? '全部文件 · ' + format :
    active.map(key => ({main:'主图',full:'长图',slices:'切片',spec:'参数',html:'HTML',md:'MD'})[key]).join('、');
  $('showEcommerceOutputs').title = describeEcommerceOutputs(cfg);
  const hint = $('ecommerceOutputsHint');
  hint.dataset.empty = String(active.length === 0);
  hint.textContent = !active.length ? (target === 'main' ? '当前方案只有主图，请勾选主图或文档。' :
    '当前商品没有启用主图。请调整勾选，或先在组图方案中启用主图。') : [
    !target && '每款按已保存的主图和详情范围导出。',
    keys.length !== active.length && (target === 'main' ? '此款仅启用主图，跳过详情图片。' : '此款未启用主图，将跳过主图。'),
    active.includes('slices') && !active.includes('spec') && '切片不含参数表，需另勾参数小图。',
    hasSlices && cfg.format === 'both' && '切片和参数小图使用 JPG。',
    active.includes('html') && '离线网页内嵌所用图片。',
  ].filter(Boolean).join('') || (hasLarge || hasSlices ? '只生成已勾选的文件。' : '仅导出文档，仍会执行质检。');
  return { active, hasSlices, hasLarge };
}

export function bindEcommerceOutputs({ getConfig, changed, notify }) {
  const section = $('ecommerceOutputs');
  const boxes = [...section.querySelectorAll('input')];
  function select(shortcut) {
    const cfg = getConfig();
    if (!cfg) return;
    const keys = shortcut ? (shortcut === 'all' ? all : shortcut.split(',')) :
      boxes.filter(box => box.checked).map(box => box.value);
    if (!keys.length) {
      for (const box of boxes) box.checked = ecommerceOutputKeys(cfg).includes(box.value);
      return notify('请至少选择一项导出内容。', 'err');
    }
    cfg.ecommerceOutputs = keys.join(',');
    changed();
  }
  for (const box of boxes) box.onchange = () => select();
  for (const button of section.querySelectorAll('[data-ecom-files]')) {
    button.onclick = () => select(button.dataset.ecomFiles);
  }
  $('formatSelect').onchange = () => {
    const cfg = getConfig();
    if (!cfg) return;
    cfg.format = $('formatSelect').value;
    changed();
  };
  $('showEcommerceOutputs').onclick = () => {
    boxes[0].focus({ preventScroll: true });
    section.scrollIntoView({ block: 'center' });
  };
}
