// Keep one canonical order for saved designs, MCP selections and batch review.
const fields = ['usage', 'notes', 'footer'];

export function normalizeFlyerExtras(value = 'none') {
  if (value === 'none') return value;
  const selected = typeof value === 'string' && value.length <= 64
    ? value.split(',').map(item => item.trim()) : [];
  const ordered = fields.filter(item => selected.includes(item));
  if (!ordered.length || ordered.length !== selected.length) {
    throw Object.assign(new Error('彩页附加内容请用 none 关闭，或从 usage、notes、footer 中选择，用英文逗号分隔且不重复。'),
      { status: 400, code: 'INVALID_FLYER_EXTRAS' });
  }
  return ordered.join(',');
}
