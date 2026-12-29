// One row per selectable variant. There is deliberately no per-row image,
// cross-product lookup, quantity, or connection to the kit member list.
import { getSpecGroups } from './specifications.mjs';

function invalid(message) {
  throw Object.assign(new Error(message), {status:400,code:'INVALID_VARIANTS'});
}
function cell(value, limit) {
  if (typeof value !== 'string' && !Number.isFinite(value)) invalid('规格表只能填写文字或数字。');
  const s = String(value).trim();
  if (s.length > limit || /[\p{Cc}\p{Default_Ignorable_Code_Point}]/u.test(s) || /^[=+@]/.test(s.normalize('NFKC'))) {
    invalid('规格表内容过长、含控制字符或公式，请粘贴核实过的纯文本值。');
  }
  return s;
}
const key = value => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
const blank = s => !s || /^(?:[-—–/]+|n\/a|null|undefined|待定|待确认|待填写|未知|不详)$/i.test(s);

export function normalizeVariants(table) {
  if (table?.version !== 1 || !['both','flyer','shop','off'].includes(table.scope) ||
      Object.keys(table).some(k => !['version','scope','columns','rows'].includes(k))) invalid('多规格表格式或展示范围不正确。');
  if (!Array.isArray(table.columns) || !table.columns.length || table.columns.length > 6 ||
      !Array.isArray(table.rows) || table.rows.length < 2 || table.rows.length > 24) {
    invalid('请填写 2 至 24 种规格，以及 1 至 6 个对比项。');
  }
  const columns = table.columns.map(v => cell(v, 24));
  if (columns.some(blank) || new Set(columns.map(key)).size !== columns.length) invalid('请填写不同的对比项名称。');
  const used = new Set();
  const rows = table.rows.map((row, i) => {
    const where = '第 ' + (i+1) + ' 种规格，';
    if (!Array.isArray(row) || row.length !== columns.length + 1) invalid(where + '列数与表头不一致。');
    const model = cell(row[0], 40);
    if (blank(model) || used.has(key(model))) invalid(where + '型号或规格名不能为空或重复。');
    used.add(key(model));
    const values = row.slice(1).map(v => cell(v, 96)).map(v => blank(v) ? '' : v);
    if (!values.some(Boolean)) invalid(where + '至少填写一项已核实的差异。');
    // Run the existing privacy, formula, and per-cell power checks. A load
    // in an adjacent column or another model cannot qualify a rating.
    for (const [j,value] of values.entries()) {
      if (!value) continue;
      try {
        getSpecGroups({specs:[{name:columns[j],value,model}]});
      } catch (e) { invalid(where + '第 ' + (j+1) + ' 个对比项，' + e.message.replace(/^手填技术参数第 1 行，/,'')); }
    }
    return [model, ...values];
  });
  if (columns.some((_, j) => !rows.some(row => row[j+1]))) invalid('有整列对比项未填，请补充或移除。');
  return {version:1, scope:table.scope, columns, rows};
}

export function variantsFor(table, workflowId) {
  if (table == null || table.scope === 'off' ||
      table.scope === (workflowId === 'ecommerce-detail' ? 'flyer' : 'shop')) return null;
  return normalizeVariants(table);
}

export function parseVariantPaste(value, scope) {
  const [header, ...rows] = value.replace(/\r\n?/g,'\n').replace(/\n+$/,'').split('\n').map(line => line.split('\t'));
  if (!/^(?:(?:产品|设备|商品)?型号|规格(?:名|名称)?|型号\s*[/／]\s*规格|款式|sku|model)$/i.test(header[0]?.trim())) {
    invalid('请连同表头一起粘贴，第一列为「型号」或「规格」，后面每列一个对比项。');
  }
  return normalizeVariants({version:1,scope,columns:header.slice(1),rows});
}

export function variantGroups(table) {
  return table.rows.map(([title,...values]) => ({title, rows:values.flatMap((value,j) =>
    value ? [{label:table.columns[j],value}] : [])}));
}

export function variantMarkup(table) {
  const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const {columns,rows} = table;
  const bands = [];
  // Repeat the model column rather than shrinking six parameters onto a phone.
  const width = columns.length === 4 ? 2 : 3;
  for (let j=0; j<columns.length; j+=width) {
    const labels = columns.slice(j, j+width);
    bands.push('<div class="variant-band"><table class="variant-grid"><thead><tr><th scope="col">型号 / 规格</th>' +
      labels.map(label => '<th scope="col">'+esc(label)+'</th>').join('') + '</tr></thead><tbody>' +
      rows.map(row => '<tr><th scope="row">'+esc(row[0])+'</th>' +
        labels.map((_,k) => '<td>'+esc(row[j+1+k] || '—')+'</td>').join('')+'</tr>').join('') +
      '</tbody></table></div>');
  }
  const missing = rows.some(r=>r.includes('')) ? '　— 表示资料未提供。' : '';
  return '<div class="variant-paper"><div class="variant-heading"><h2>同款多规格</h2><b>' + rows.length +
    ' 种可选</b></div><p>各规格共用外观示意图，具体参数请按所选型号核对。' + missing + '</p>' + bands.join('') + '</div>';
}

export const variantCss = [
  '.variant-paper{container-type:inline-size;background:var(--variant-bg,#f4f6f9);color:var(--variant-text,#142338);padding:5% var(--inset,5%);text-align:left;font-family:"Microsoft YaHei UI","Microsoft YaHei",sans-serif}',
  '.variant-paper *{box-sizing:border-box}.variant-heading{display:flex;gap:3cqw;align-items:center}',
  '.variant-heading h2{font-size:5.4cqw;line-height:1.2;font-weight:800;margin:0;color:inherit;letter-spacing:-.03em}',
  '.variant-heading b{font-size:2.8cqw;line-height:1;padding:1.3cqw 2cqw;background:var(--variant-accent,#164583);color:var(--variant-card,#fff);border-radius:8cqw}',
  '.variant-paper p{font-size:2.75cqw;line-height:1.6;color:var(--variant-note,#485b73);margin:1.9cqw 0 0}',
  '.variant-band{margin-top:3.4cqw;border-radius:1.7cqw;overflow:hidden;box-shadow:0 0 0 1px var(--variant-border,#13224012)}',
  '.variant-grid{border-collapse:collapse;table-layout:fixed;width:100%;background:var(--variant-card,#fff);color:var(--variant-text,#162334);font-size:3.05cqw;line-height:1.46;font-variant-numeric:tabular-nums}',
  '.variant-grid :is(th,td){width:auto;text-align:left;padding:2.5cqw 1.8cqw;overflow-wrap:anywhere;vertical-align:middle;border:none;font-size:inherit;color:inherit}',
  '.variant-grid thead{background:var(--variant-head,#172c46);color:var(--variant-head-text,#fff)}.variant-grid tbody tr:nth-child(even){background:var(--variant-stripe,#e9eff545)}',
  '.variant-grid tbody tr+tr{border-top:1px solid var(--variant-border,#e1e6ed)}.variant-grid tbody th{font-weight:750;color:var(--variant-accent,#164583)}',
].join('\n');

// Inherit the selected pack's table colours on exported pages. Studio's
// neutral dialog does not depend on the currently selected pack.
export const variantPageCss = `
  .pdp-canvas {
    --variant-bg:transparent; --variant-text:var(--text-primary); --variant-note:var(--text-secondary);
    --variant-card:var(--bg-card); --variant-border:var(--border-card); --variant-accent:var(--accent);
    --variant-head:var(--table-head-bg); --variant-head-text:var(--table-head-text);
    --variant-stripe:var(--row-highlight-bg);
  }
`;
