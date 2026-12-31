import path from 'node:path';
import { imageSize } from 'image-size';
import { decodeXmlEntities, getAttr, parseSharedStrings, parseWorkbookSheets, parseWorksheetRows, readZipEntries } from './xlsx.mjs';

const MiB = 1024 * 1024;
const bit = value => /^(?:1|true)$/i.test(value);
const index = value => /^\d{1,8}$/.test(value) ? Number(value) : -1;
const embed = attrs => getAttr(attrs, 'r:embed') || getAttr(attrs, '[\\w.-]+:embed');
const relId = attrs => getAttr(attrs, 'r:id') || getAttr(attrs, '[\\w.-]+:id');
const maxCol = 16384;
const maxRow = 1048576;

// Read only the selected sheet and its referenced parts. No extraction to
// disk, URL resolution, formula evaluation, execution of macros or media sniffing
// via the browser. Both declared and actual decompressed lengths are bounded.
function workbook(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 64 * MiB) throw new Error('请使用 64 MiB 以内的 XLSX 或 XLSM 文件。');
  const zip = readZipEntries(bytes, { strict: true });
  const names = new Map();
  for (const name of zip.entries.keys()) {
    const key = name.toLowerCase();
    if (names.has(key)) throw new Error('Excel 内部文件名有歧义，请重新保存。');
    names.set(key,name);
  }
  let remaining = 96 * MiB;
  const xml = new Map();
  function getText(name) {
    const file = names.get(name.toLowerCase());
    if (!file) return '';
    if (xml.has(file)) return xml.get(file);
    const data = zip.getBytes(file, Math.min(remaining, 32 * MiB));
    remaining -= data.length;
    const text = data.toString('utf8');
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('不支持带外部实体的 Excel 文件。');
    // Standard OOXML elements can have a default or a named namespace.
    const normalized = text.replace(/<!--[\s\S]*?-->/g, '').replace(/(<\/?)[\w.-]+:/g, '$1');
    xml.set(file,normalized);
    return normalized;
  }
  function picture(name) {
    const file = name && names.get(name.toLowerCase());
    if (!file || !/^xl\/media\/[^/]+$/i.test(file) || zip.entries.get(file).size > 10 * MiB) return;
    const data = zip.getBytes(file, Math.min(remaining, 10 * MiB));
    remaining -= data.length;
    let size;
    try { size = imageSize(data); } catch { return; }
    if (!['png','jpg','webp','gif'].includes(size.type) || !size.width || !size.height ||
      size.width * size.height > 32_000_000 || Math.max(size.width,size.height) > 16384) return;
    return { bytes:data, ext:size.type, width:size.width, height:size.height };
  }
  return { getText, picture };
}

// Relationships are resolved only within the Excel package. A drawing is
// never matched by file order: the same workbook may contain several products.
function relations(book, part) {
  const base = path.posix.dirname(part);
  const xml = book.getText(base + '/_rels/' + path.posix.basename(part) + '.rels');
  const map = new Map();
  for (const [, attrs] of xml.matchAll(/<Relationship\b([^>]*)>/g)) {
    const id = getAttr(attrs,'Id');
    if (!id) continue;
    const target = getAttr(attrs,'Target').replaceAll('\\','/');
    if (map.has(id) || /^external$/i.test(getAttr(attrs,'TargetMode')) || !target || /[:?#\0]|^\/\//.test(target)) {
      map.set(id, null);
      continue;
    }
    const name = target.startsWith('/') ? target.slice(1) : path.posix.join(base,target);
    map.set(id, /^xl\/(?:media|drawings)\/[^/]+$/i.test(name) ? name : null);
  }
  return map;
}

function drawings(book, sheet, xml, add, warn) {
  const sources = relations(book,sheet);
  const seen = new Set();
  for (const [, attrs] of xml.matchAll(/<drawing\b([^>]*)>/g)) {
    const part = sources.get(relId(attrs));
    if (!/^xl\/drawings\/[^/]+\.xml$/i.test(part)) { warn('已跳过外部或无法定位的绘图。'); continue; }
    if (seen.has(part)) continue;
    seen.add(part);
    const drawing = book.getText(part);
    if (!drawing) { warn('找不到工作表引用的绘图。'); continue; }
    const links = relations(book,part);
    for (const [,type,body] of drawing.matchAll(/<(oneCellAnchor|twoCellAnchor|absoluteAnchor)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
      const from = /<from\b[^>]*>([\s\S]*?)<\/from>/.exec(body)?.[1] || '';
      const col = index(/<col>\s*(\d+)\s*<\/col>/.exec(from)?.[1]) + 1;
      const row = index(/<row>\s*(\d+)\s*<\/row>/.exec(from)?.[1]) + 1;
      for (const [,pic] of body.matchAll(/<pic\b[^>]*>([\s\S]*?)<\/pic>/g)) {
        if (bit(getAttr(/<cNvPr\b([^>]*)>/.exec(pic)?.[1] || '', 'hidden'))) continue;
        if (type === 'absoluteAnchor' || !col || !row) { warn('部分浮动图片未标明行列位置，请手动补图。'); continue; }
        const id = embed(/<blip\b([^>]*)>/.exec(pic)?.[1] || '');
        add(row,col,links.get(id));
      }
    }
  }
}

function wpsImages(book) {
  const part = 'xl/cellimages.xml';
  const links = relations(book,part);
  const ids = new Map();
  for (const [,body] of book.getText(part).matchAll(/<cellImage\b[^>]*>([\s\S]*?)<\/cellImage>/gi)) {
    const name = getAttr(/<cNvPr\b([^>]*)>/.exec(body)?.[1] || '','name');
    const id = embed(/<blip\b([^>]*)>/.exec(body)?.[1] || '');
    if (name) ids.set(name, ids.has(name) ? null : links.get(id));
  }
  return ids;
}

// Excel 365 “Place in Cell” uses 1-based cell vm → value metadata → future
// metadata → rich values → local image relationship (the latter indices are 0-based).
function cellImages(book) {
  const meta = book.getText('xl/metadata.xml');
  const types = [...meta.matchAll(/<metadataType\b([^>]*)>/g)].map(m=>getAttr(m[1],'name'));
  const block = [...meta.matchAll(/<futureMetadata\b([^>]*)>([\s\S]*?)<\/futureMetadata>/g)]
    .find(m => getAttr(m[1],'name') === 'XLRICHVALUE')?.[2] || '';
  const records = text => [...text.matchAll(/<bk\b[^>]*>([\s\S]*?)<\/bk>/g)].map(m=>m[1]);
  const future = records(block).map(s=>index(getAttr(/<rvb\b([^>]*)>/.exec(s)?.[1] || '', 'i')));
  const values = records(/<valueMetadata\b[^>]*>([\s\S]*?)<\/valueMetadata>/.exec(meta)?.[1] || '');
  const part = 'xl/richData/richValueRel.xml';
  const links = relations(book,part);
  const targets = [...book.getText(part).matchAll(/<rel\b([^>]*)>/g)].map(m => links.get(relId(m[1])));
  const shapes = book.getText('xl/richData/rdrichvaluestructure.xml');
  const keys = [...shapes.matchAll(/<s\b([^>]*)>([\s\S]*?)<\/s>/g)].map(([,attrs,body]) => {
    if (getAttr(attrs,'t') !== '_localImage') return -1;
    return [...body.matchAll(/<k\b([^>]*)>/g)].findIndex(m=>getAttr(m[1],'n') === '_rvRel:LocalImageIdentifier');
  });
  const data = book.getText('xl/richData/rdrichvalue.xml');
  const images = [...data.matchAll(/<rv\b([^>]*)>([\s\S]*?)<\/rv>/g)].map(([,attrs,body]) => {
    const key = keys[index(getAttr(attrs,'s'))];
    if (!(key >= 0)) return;
    const id = [...body.matchAll(/<v\b[^>]*>([^<]*)<\/v>/g)][key]?.[1];
    return targets[index(id)];
  });
  return values.map(record => {
    const ref = [...record.matchAll(/<rc\b([^>]*)>/g)].find(m => types[index(getAttr(m[1],'t')) - 1] === 'XLRICHVALUE');
    return images[future[index(getAttr(ref?.[1] || '','v'))]];
  });
}

// Retain common Excel display formats, particularly a numeric SKU with
// leading zeros or a percentage stored as a fraction. Do not guess units.
function numbers(book,warn) {
  const styles = book.getText('xl/styles.xml');
  const formats = new Map([[0,'General'],[1,'0'],[2,'0.00'],[3,'#,##0'],[4,'#,##0.00'],[9,'0%'],[10,'0.00%']]);
  for (const [,attrs] of styles.matchAll(/<numFmt\b([^>]*)>/g)) {
    formats.set(index(getAttr(attrs,'numFmtId')),getAttr(attrs,'formatCode'));
  }
  const xf = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] || '';
  const mask = [...xf.matchAll(/<xf\b([^>]*)>/g)].map(m=>formats.get(index(getAttr(m[1],'numFmtId') || '0')));
  return (value,attrs) => {
    const style = index(getAttr(attrs,'s') || '0');
    const format = mask[style];
    if ((!format && !style) || format === 'General' || format === '@' || format === '0') return value;
    const n = Number(value);
    if (/^0{2,32}$/.test(format) && /^\d+$/.test(value)) return value.padStart(format.length,'0');
    const match = /^(?:#,##)?0(?:\.(0{1,12}))?(%)?$/.exec(format);
    if (match && Number.isFinite(n) && Math.abs(n) < 1e15) {
      return (match[2] ? n*100 : n).toFixed(match[1]?.length || 0) + (match[2] || '');
    }
    warn('部分日期或自定义数字格式按原始数值读取，请核对单位与精度。');
    return value;
  };
}

function hiddenColumns(xml) {
  const changes = new Int32Array(maxCol + 2);
  for (const [,attrs] of xml.matchAll(/<col\b([^>]*)>/g)) {
    if (!bit(getAttr(attrs,'hidden'))) continue;
    const left = index(getAttr(attrs,'min')), right = index(getAttr(attrs,'max'));
    if (left <= 0 || left > right || right > maxCol) throw new Error('Excel 隐藏列范围异常。');
    changes[left]++;
    changes[right+1]--;
  }
  for (let i=1; i<=maxCol;i++) changes[i] += changes[i-1];
  return changes;
}

// Several sheets of the same catalog share a ZIP directory, shared strings
// and the same 96 MiB decompression budget. Read rows only on demand.
export function openMediaWorkbook(bytes) {
  const book = workbook(bytes);
  const all = parseWorkbookSheets(book,{strict:true});
  if (all.length > 64) throw new Error('Excel 超过 64 张工作表，请拆分后导入。');
  const tabs = all.filter(item => !item.hidden);
  const sheets = tabs.map(item=>item.name);
  if (new Set(sheets).size !== sheets.length) throw new Error('Excel 含重名工作表，请先更名。');
  let strings;
  function readSheet(sheetName, { skipFormulas = false } = {}) {
    const selected = sheetName ? tabs.find(item=>item.name === sheetName) : tabs[0];
    if (!selected || !/^xl\/worksheets\/[^/]+\.xml$/i.test(selected.target)) throw new Error('工作表不存在、已隐藏或类型不支持。');
    const warnings = new Set();
    if (tabs.length < all.length) warnings.add('已跳过隐藏的工作表。');
    strings ??= parseSharedStrings(book);
    return readSheetRows(book,selected,sheets,strings,skipFormulas,warnings);
  }
  return { sheets, readSheet };
}

export function readMediaSheet(bytes, sheetName, options) {
  return openMediaWorkbook(bytes).readSheet(sheetName, options);
}

// The table workflow supplies its own typed cell reader and keeps image
// references only. Other callers still get the original bounded byte arrays.
export function readSheetRows(book,selected,sheets,strings,skipFormulas,warnings,indexedCell) {
  const warn = message => warnings.add(message);
  const xml = book.getText(selected.target);
  if (!xml) throw new Error('无法读取 Excel 工作表内容。');

  const hidden = hiddenColumns(xml);
  const display = indexedCell ? null : numbers(book,warn);
  const hiddenRows = new Set();
  const images = [];
  const pictures = new Map();
  let total = 0, count = 0, characters = 0, last = 0, previous = 0, slots = 0;
  const visible = (row,col) => !hidden[col] && !hiddenRows.has(row);
  function add(row,column,name) {
    if (row < 1 || column < 1 || row > maxRow || column > maxCol) { warn('图片行列位置超出工作表范围，请手动补图。'); return; }
    if (!visible(row,column)) return;
    if (!name) { warn('有图片缺少内嵌数据或使用了外链，请手动补图。'); return; }
    if (!pictures.has(name)) pictures.set(name, book.picture(name));
    const photo = pictures.get(name);
    if (!photo) {
      warn(indexedCell ? '部分图片未能索引。大表请使用 10 MiB 和 2400 万像素以内的 PNG 或 JPEG。'
        : '部分图片无法读取。请使用 10 MiB 和 3200 万像素以内的 PNG、JPG、WebP 或 GIF。');
      return;
    }
    if (indexedCell) {
      if (images.length >= 50000) throw new Error('所选工作表超过 5 万个图片位置，请分表读取。');
      images.push({row,column,photo});
      return;
    }
    total += photo.bytes.length;
    if (images.length >= 200 || total > 48 * MiB) throw new Error('图片过多，请拆分到每张表 200 张、合计 48 MiB 以内。');
    images.push({ row,column,...photo });
  }
  let wps, rich;
  const rows = parseWorksheetRows(xml,strings,{
    positioned:true,
    preserveSpace:!!indexedCell,
    skipRow(row,attrs) {
      if (!Number.isInteger(row) || row <= last || row > maxRow) throw new Error('Excel 行号重复或无效，请重新保存表格。');
      last = row;
      previous = 0;
      if (bit(getAttr(attrs,'hidden'))) {
        hiddenRows.add(row);
        warn('已跳过隐藏的行或列。');
        return true;
      }
      return false;
    },
    cell({ value,type,body,attrs,ref,row,column }) {
      if (++count > 500000 || value.length > 32767 || (characters += value.length) > (indexedCell ? 24000000 : 12000000)) {
        throw new Error('工作表内容过大，请拆分后导入。');
      }
      if (column <= previous || ref && (!/^[a-z]{1,3}\d{1,7}$/i.test(ref) || Number(ref.match(/\d+$/)[0]) !== row)) {
        throw new Error('Excel 单元格与行号不一致，请先检查文件。');
      }
      if ((slots += column - previous) > 1500000) throw new Error('表格空列过多，请删除多余列后导入。');
      previous = column;
      if (!visible(row,column)) { warn('已跳过隐藏的行或列。'); return; }
      const formula = decodeXmlEntities(/<f\b[^>]*>([^<]*)<\/f>/.exec(body)?.[1] || '').trim();
      const expr = formula || value.trim();
      if (/^=?(?:_xlfn\.)?DISPIMG\s*\(/i.test(expr)) {
        const id = /^=?(?:_xlfn\.)?DISPIMG\s*\(\s*"([^"]+)"/i.exec(expr)?.[1];
        wps ??= wpsImages(book);
        add(row,column,wps.get(id));
        return;
      }
      const vm = index(getAttr(attrs,'vm'));
      if (vm > 0) {
        rich ??= cellImages(book);
        if (rich[vm-1] || type === 'e' || !value) { add(row,column,rich[vm-1]); return; }
      }
      if (/^=?(?:_xlfn\.)?IMAGE\s*\(/i.test(expr)) { warn('图片公式中的外部链接不会下载，请在表格内嵌入图片。'); return; }
      if (/<f\b/.test(body)) {
        if (skipFormulas) { warn('已忽略公式及其缓存结果。'); return; }
        warn('公式仅使用已保存的计算结果，请核对原表。');
      }
      if (indexedCell) return indexedCell(value,type,attrs,formula,body);
      if (type === 'e') { warn('已跳过错误值，请核对原表。'); return; }
      return value && (!type || type === 'n') ? display(value,attrs) : value;
    },
  });
  drawings(book,selected.target,xml,add,warn);
  images.sort((a,b)=>a.row-b.row || a.column-b.column);
  if (indexedCell) return {rows,images};
  if (rows.length > 50000) throw new Error('工作表超过 5 万行，请拆分后导入。');
  for (const row of rows) {
    row.cells = Array.from(row.cells,cell => cell ?? '');
  }
  return { sheets, sheet:selected.name, rows, images, warnings:[...warnings] };
}
