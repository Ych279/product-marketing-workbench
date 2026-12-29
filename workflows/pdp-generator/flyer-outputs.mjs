// Keep the same order in Studio, batch reviews, the CLI and MCP receipts.
const outputs = ['jpg', 'png', 'html', 'md', 'spec', 'slices'];

export function normalizeFlyerOutputs(value, format = 'both') {
  if (value === undefined && ['both', 'jpg', 'png'].includes(format)) {
    // Existing templates choose the full-size formats and include all other files.
    return outputs.filter(item => format === 'both' || item === format || !['jpg', 'png'].includes(item)).join(',');
  }
  const selected = typeof value === 'string' && value.length <= 64
    ? value.split(',').map(item => item.trim()) : [];
  const ordered = outputs.filter(item => selected.includes(item));
  if (!ordered.length || ordered.length !== selected.length) {
    throw Object.assign(new Error('彩页导出内容请至少选择一项，可选 jpg、png、html、md、spec、slices，用英文逗号分隔且不重复。'),
      { status: 400, code: 'INVALID_FLYER_OUTPUTS' });
  }
  return ordered.join(',');
}
