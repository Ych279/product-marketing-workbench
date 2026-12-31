// Output choices narrow an existing design. They never create a gallery or
// change a saved product's main/detail scope, image order or platform format.
const keys = ['main', 'full', 'slices', 'spec', 'html', 'md'];

export function invalidEcommerceOutputs(message) {
  return Object.assign(new Error(message), { status: 400, code: 'INVALID_ECOMMERCE_OUTPUTS' });
}

export function normalizeEcommerceOutputs(value) {
  if (value === undefined) return keys.join(',');
  const requested = typeof value === 'string' && value.length <= 64
    ? value.split(',').map(key => key.trim()) : [];
  const selected = keys.filter(key => requested.includes(key));
  if (!selected.length || selected.length !== requested.length) {
    throw invalidEcommerceOutputs('电商导出内容至少选一项。可选 main、full、slices、spec、html、md，用英文逗号分隔且不重复。');
  }
  return selected.join(',');
}

export function ecommerceOutputsForProduct(value, spec) {
  const target = spec.ecommerce?.target || 'detail';
  const selected = normalizeEcommerceOutputs(value).split(',').filter(key => {
    if (key === 'html' || key === 'md') return true;
    return key === 'main' ? target !== 'detail' : target !== 'main';
  });
  if (!selected.length) {
    throw invalidEcommerceOutputs(target === 'main'
      ? '当前商品只启用了轮播主图。请勾选主图、网页或报告，或先在组图方案中启用详情页。'
      : '当前商品没有启用轮播主图。请先在组图方案中启用主图，或勾选详情页内容。');
  }
  return selected.join(',');
}
