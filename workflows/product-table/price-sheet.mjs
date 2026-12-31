// All row and column numbers here are physical Excel coordinates. Normalised
// text is for recognition only; never modify cells or move a picture to a row.
export const priceHeaderLimit = 25;

const fields = new Map();
for (const [role, words] of Object.entries({
  order: '序号 序 次序 no no.',
  series: '产品系列 商品系列 系列名称 系列 工作表名称 工作表 目录 索引',
  note: '备注 说明 日期 更新日期 更新时间 页码 页数 链接 超链接',
  name: '产品名称 商品名称 设备名称 产品名 商品名 名称 品名',
  model: '型号 产品型号 设备型号 商品型号 规格型号 规格及型号 型号规格 sku model',
  detail: '品牌 产品品牌 参数 产品参数 招标参数 技术参数 技术指标 规格 产品规格 配单说明 图片 产品图片 产品图 商品图片 设备图片 产品介绍 功能说明',
  price: '单价 价格 报价 零售价 批发价 建议零售价',
  quote: '市场报价 市场价 电话报价 电话价 指导价 市场指导价 经销价 代理价 工程价',
})) {
  for (const word of words.split(' ')) fields.set(word, role);
}

function compact(value) {
  return value.length > 80 ? '' : value.normalize('NFKC').toLowerCase()
    .replace(/[\s\u200b-\u200f\ufeff]+/g, '').replace(/\(元(?:\/[^()]+)?\)$/, '').replace(/[:*]$/, '');
}

function entries(row) {
  const result = [];
  row.forEach((cell, index) => {
    const value = String(cell?.display ?? cell ?? '').trim();
    if (value) result.push([index + 1, value]);
  });
  return result;
}

function classify(cells) {
  const labels = new Map(cells.map(([c, value]) => [c, compact(value)]));
  const roles = [...labels.values()].map(label => fields.get(label));
  const model = roles.includes('model'), name = roles.includes('name');
  const prices = roles.filter(r => r === 'price' || r === 'quote').length;
  const detail = roles.includes('detail');
  const order = roles.includes('order'), series = roles.includes('series'), note = roles.includes('note');
  if (series && !model && !name && !detail && !prices && (order || note) && (roles.every(Boolean) || (order && note))) {
    return { kind: 'index', quotation: false };
  }
  const productName = name && [...labels.values()].some(label => fields.get(label) === 'name' && label !== '名称');
  if ((model && name) || ((model || productName) && (detail || prices || order || series)) ||
      (name && roles.includes('quote'))) {
    return { kind: 'product', labels, quotation: prices > 1 || roles.includes('quote') };
  }
  return null;
}

function skipRow(tab, n, cells, labels) {
  if (tab.images?.get(n)?.size) return false;
  if (!cells.length) return true;
  // Repeated print headers must agree in position, including duplicate labels.
  if (cells.length >= 2 && cells.every(([c, v]) => labels.get(c) && labels.get(c) === compact(v))) return true;
  const [first, value] = cells[0];
  const role = c => fields.get(labels.get(c));
  const identity = c => role(c) === 'model' || role(c) === 'name';
  if (cells.length === 1) {
    // The indexed reader may store only the rightmost column of each span.
    // Do not mistake a widened model/name cell for a whole section banner.
    let end = first;
    for (const [right, [top, left]] of tab.merged?.get(n) || []) {
      if (top === n && left === first) end = Math.max(end, right);
    }
    if (end - first >= 2 && (!identity(first) ||
        [...labels.keys()].every(c => !identity(c) || (c >= first && c <= end)))) return true;
    if (role(first) === 'order' && !/^\d+[.)、]?$/.test(value)) return true;
    if (/^第\s*\d+\s*页(?:[，, /]*共\s*\d+\s*页)?$/.test(value)) return true;
  }
  if (/^(?:本页|本组|本类|本表)?(?:小计|合计|总计|总金额)[：:]?$/.test(value) &&
      cells.slice(1).every(([c]) => ['price', 'quote', 'note'].includes(role(c)))) return true;
  // An item can consist solely of a model or a name. Do not use punctuation,
  // line breaks, missing prices or the contents of a neighbouring row to infer it.
  if (cells.some(([c]) => identity(c))) return false;
  return /^(?:(?:注|备注|说明|温馨提示|注意事项|制表人?|审核人?|报价有效期)\s*[：:]|以上报价)/.test(value) ||
    (cells.length === 1 && /^(?:[一二三四五六七八九十百]+、|[（(][一二三四五六七八九十百]+[）)])/.test(value));
}

export function inspectPriceSheet(tab, override) {
  const explicit = Number(override) > 0 ? Number(override) : null;
  const skipRows = new Set();
  const numbers = explicit ? [explicit] : [...tab.rows.keys()].sort((a, b) => a - b);
  const indexName = !explicit && /^(?:\d+[.、_-]?)?(?:(?:产品|报价表|总|工作表)?(?:目录|索引|导航)|index)$/.test(compact(tab.name || ''));
  let sampled = 0, links = 0;
  for (const headerRow of numbers) {
    const cells = entries(tab.rows.get(headerRow) || []);
    if (!cells.length) continue;
    if (++sampled > priceHeaderLimit) break;
    const header = classify(cells);
    if (!header) {
      // A tab explicitly called 目录 may just list sheet names, without headings.
      // Do not treat a single cover title as a directory.
      if (indexName && (cells.length === 1 || (cells.length === 2 && /^\d+[.)、]?$/.test(cells[0][1]))) &&
          /[a-z\p{Script=Han}]/iu.test(cells.at(-1)[1]) && !fields.has(compact(cells.at(-1)[1]))) links++;
      continue;
    }
    if (header.kind === 'product') {
      for (const [n, row] of tab.rows) {
        if (n > headerRow && skipRow(tab, n, entries(row), header.labels)) skipRows.add(n);
      }
    }
    return { kind: header.kind, headerRow, quotation: header.quotation, skipRows };
  }
  return { kind: links >= 2 ? 'index' : 'other', headerRow: explicit, quotation: false, skipRows };
}
