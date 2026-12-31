import path from 'node:path';
import { Worker, workerData, parentPort } from 'node:worker_threads';
import { inflateRawSync } from 'node:zlib';
import { imageSize } from 'image-size';
import { readZipEntries } from '../pdp-generator/xlsx.mjs';
import { indexWorkbook } from './indexed-workbook.mjs';
import { inspectPriceSheet, priceHeaderLimit } from './price-sheet.mjs';

const MiB = 1024 * 1024;
const maxRows = 50_000;
const maxColumns = 256;
const maxCells = 500_000;

function limit(ok, message) {
  if (!ok) throw new Error(message);
}

function decode(bytes) {
  const bom = bytes.length >= 2 ? bytes.readUInt16LE() : 0;
  const encodings = bom === 0xfeff ? ['utf-16le'] : bom === 0xfffe ? ['utf-16be'] : ['utf-8', 'gb18030'];
  for (const encoding of encodings) {
    try {
      const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
      if (!text.includes('\0')) return text;
    } catch {}
  }
  throw new Error('无法识别表格编码，请另存为 UTF-8 CSV。');
}

// Do not use object keys for CSV headers. Duplicate and blank labels, spaces,
// leading zeros and quoted line breaks must survive as individual cells.
function delimited(text, separator, name) {
  const rows = new Map();
  let row = [], value = '', quoted = false, closed = false, line = 1, start = 1, cells = 0;
  function finishCell() {
    limit(++cells <= maxCells + maxColumns && row.length < maxColumns, '表格过大，请分批导入。');
    row.push(value);
    value = '';
    closed = false;
  }
  function finishRow() {
    finishCell();
    if (row.some(v => v !== '')) rows.set(start, row);
    limit(rows.size <= maxRows + 100, '请将资料拆分至每批 5 万行以内。');
    row = [];
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    limit(!closed || c === separator || c === '\r' || c === '\n', '引号结束后还有多余字符，请核对表格的分隔符。');
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { value += '"'; i++; }
      else if (quoted) { quoted = false; closed = true; }
      else if (!value) quoted = true;
      else value += c;
    } else if (c === separator && !quoted) finishCell();
    else if (c === '\n' || c === '\r') {
      const crlf = c === '\r' && text[i + 1] === '\n';
      if (crlf) i++;
      if (quoted) value += crlf ? '\r\n' : c;
      else finishRow();
      line++;
      if (!quoted) start = line;
    } else value += c;
    limit(value.length <= 32767, '单元格超过 Excel 支持的 32767 个字符，请先拆分。');
  }
  limit(!quoted, '表格引号未闭合，请检查后重新导入。');
  if (value || closed || row.length) finishRow();
  return [{ name, rows, index: 1 }];
}

function cellAddress(ref) {
  const [, letters, number] = /^([A-Z]{1,3})([1-9]\d{0,6})$/i.exec(ref) || [];
  limit(letters, 'Excel 单元格地址无效。');
  const column = [...letters.toUpperCase()].reduce((s, c) => s * 26 + c.charCodeAt(0) - 64, 0);
  return [Number(number), column];
}

// Bound actual decompression before passing a workbook to ExcelJS. Large sheet
// indices and merge ranges can otherwise expand tiny XML inputs significantly.
function inspectWorkbook(bytes) {
  const { entries } = readZipEntries(bytes);
  limit(entries.size > 0 && entries.size <= 4096, 'Excel 压缩包条目过多或文件为空。');
  let remaining = 96 * MiB, cells = 0, merges = 0, mergedArea = 0, sheets = 0;
  for (const [name, e] of entries) {
    const { localOffset: pos, size, compSize, method } = e;
    limit(size <= Math.min(32 * MiB, remaining) && pos + 30 <= bytes.length &&
      bytes.readUInt32LE(pos) === 0x04034b50 && [0, 8].includes(method), 'Excel 文件过大、加密或压缩格式不支持。');
    const start = pos + 30 + bytes.readUInt16LE(pos + 26) + bytes.readUInt16LE(pos + 28);
    const raw = bytes.subarray(start, start + compSize);
    const output = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: Math.max(1, size) });
    limit(output.length === size && raw.length === compSize, 'Excel 文件长度异常，请重新保存后再导入。');
    remaining -= output.length;
    if (!/\.(?:xml|rels)$/i.test(name)) continue;
    const xml = output.toString('utf8');
    limit(!/<!DOCTYPE|<!ENTITY/i.test(xml), '不支持带外部实体的表格。');
    if (!/^xl\/worksheets\/[^/]+\.xml$/i.test(name)) continue;
    limit(++sheets <= 64, 'Excel 最多支持 64 张工作表。');
    for (const [, ref] of xml.matchAll(/<c\b[^>]*?\br=["']([a-z]+\d+)["']/gi)) {
      const [r, c] = cellAddress(ref);
      limit(++cells <= maxCells + maxColumns && r <= 100_000 && c <= 16384, 'Excel 单元格过多，请按工作表拆分。');
    }
    for (const [, from, to] of xml.matchAll(/<mergeCell\b[^>]*?\bref=["']([a-z]+\d+):([a-z]+\d+)["']/gi)) {
      const [top, left] = cellAddress(from), [bottom, right] = cellAddress(to);
      mergedArea += (bottom - top + 1) * (right - left + 1);
      limit(++merges <= 3000 && top <= bottom && left <= right && bottom <= 100_000 &&
        right <= 16384 && mergedArea <= maxCells, '合并单元格过多或范围异常，请拆分或取消合并。');
    }
  }
}

function numberText(value, format) {
  const primary = format?.split(';')[0] || '';
  if (/^0{2,}$/.test(primary) && Number.isInteger(value)) {
    return (value < 0 ? '-' : '') + String(Math.abs(value)).padStart(primary.length, '0');
  }
  const mask = /^(#,##)?0(?:\.(0{1,15}))?(%)?$/.exec(primary);
  if (!mask) return String(value);
  const fraction = mask[2]?.length || 0;
  const rounded = (mask[3] ? value * 100 : value).toFixed(fraction);
  const [main, tail] = rounded.split('.');
  return (mask[1] ? main.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : main) +
    (tail ? '.' + tail : '') + (mask[3] || '');
}

function typed(value, numFmt, formula) {
  const meta = {};
  if (formula) meta.formula = formula;
  if (numFmt && numFmt !== 'General') meta.numFmt = numFmt;
  let display;
  if (value instanceof Date) {
    meta.type = 'date';
    meta.raw = value.toISOString();
    display = meta.raw.slice(0, 10);
    if (/[hs]/i.test(numFmt || '') || !meta.raw.endsWith('T00:00:00.000Z')) {
      display = (!numFmt || /[yd]/i.test(numFmt) ? display + ' ' : '') + meta.raw.slice(11, 19);
    }
  } else if (value?.error) {
    meta.type = 'error';
    meta.raw = display = String(value.error);
  } else {
    if (Array.isArray(value?.richText)) value = value.richText.map(t => t.text).join('');
    else if (value?.text != null) value = value.text;
    limit(value == null || ['string', 'number', 'boolean'].includes(typeof value), '遇到无法读取的单元格。');
    meta.type = value == null ? 'empty' : typeof value;
    meta.raw = value ?? null;
    display = typeof value === 'number' ? numberText(value, numFmt)
      : typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : value ?? '';
  }
  return { ...meta, display };
}

function sheetFilter(tabs, requested) {
  limit(tabs.length, '找不到可见的工作表。');
  if (requested == null || Array.isArray(requested) && !requested.length) return tabs.slice(0, 1);
  limit(Array.isArray(requested) && requested.every(s => typeof s === 'string'), '工作表名称必须为列表。');
  const selected = tabs.filter(tab => requested.includes(tab.name));
  limit(selected.length === requested.length, '工作表不存在、已隐藏或重复选择，请重新核对。');
  return selected;
}

// Probe only visible headers. Never expand a user's selection to other tabs.
function selectSheets(tabs, { sheets, seriesMode }, probe, warn) {
  const selected = sheetFilter(tabs, sheets);
  const manual = !!sheets?.length;
  if (seriesMode === 'plain') return { chosen: selected, seriesTree: false, directorySheets: [] };
  const candidates = manual ? selected : tabs;
  const details = new Map();
  for (const tab of candidates) {
    const preview = { name: tab.name, rows: probe(tab) };
    const result = inspectPriceSheet(preview);
    details.set(tab, result);
    // Keep ordinary workbooks on their first sheet. A cover can come before
    // the index, but is never itself enough to infer a price workbook.
    const cover = result.kind === 'other' && (preview.rows.size <= 1 || /封面|前言|使用说明/.test(tab.name));
    if (!manual && seriesMode === 'auto' && tab === tabs[0] &&
        !cover && result.kind !== 'index' && !result.quotation) break;
  }
  const indexes = candidates.filter(tab => details.get(tab)?.kind === 'index');
  const directorySheets = indexes.map(tab => tab.name);
  const products = candidates.filter(tab => details.get(tab)?.kind === 'product');
  const quotes = products.filter(tab => details.get(tab).quotation);
  let chosen = selected, seriesTree = seriesMode === 'series';
  if (manual) {
    // Selecting all tabs should not reintroduce index entries as products.
    // An index alone can still be checked, and plain mode always keeps it.
    if (indexes.length && (products.length || seriesTree) && selected.length > indexes.length) {
      chosen = selected.filter(tab => !indexes.includes(tab));
    }
    if (seriesMode === 'auto') seriesTree = products.length === chosen.length &&
      (tabs.length > 1 || quotes.length > 0);
  } else if (seriesTree) {
    chosen = tabs.filter(tab => !indexes.includes(tab));
  } else if (indexes.length && tabs.length > 1) {
    chosen = products;
    seriesTree = true;
  } else if (quotes.length) {
    chosen = quotes;
    seriesTree = true;
  }
  limit(chosen.length, '只识别到系列目录，未找到可用的产品页。请手动选择工作表和表头，或切换为普通表。');
  if (seriesTree && !manual && chosen.length + indexes.length < tabs.length) {
    warn('有工作表未自动识别为产品页，请在“工作表与表头”中核对或手动选择。');
  }
  return { chosen, seriesTree, directorySheets };
}

async function xlsx(bytes, options, warn, available) {
  inspectWorkbook(bytes);
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes, { ignoreNodes: ['conditionalFormatting', 'dataValidations', 'pageSetup', 'headerFooter'] });
  const tabs = book.worksheets.map((sheet, i) => ({ sheet, name: sheet.name, index: i + 1 }))
    .filter(t => !['hidden', 'veryHidden'].includes(t.sheet.state));
  if (tabs.length !== book.worksheets.length) warn('已跳过隐藏的工作表。');
  available.push(...tabs.map(tab => tab.name));
  const selection = selectSheets(tabs, options, ({sheet}) => {
    const rows = new Map();
    sheet.eachRow((row, n) => {
      if (row.hidden || rows.size >= priceHeaderLimit) return;
      const cells = [];
      row.eachCell((cell, c) => {
        if (sheet.getColumn(c).hidden || (cell.isMerged && cell.master.address !== cell.address)) return;
        if (cell.text) cells[c - 1] = cell.text;
      });
      if (cells.length) rows.set(n, cells);
    });
    return rows;
  }, warn);
  let characters = 0, imageBytes = 0, pictures = 0;
  for (const tab of selection.chosen) {
    const rows = new Map(), images = new Map(), merged = new Map();
    const { sheet } = tab;
    sheet.eachRow((row, number) => {
      if (row.hidden) return warn('已跳过隐藏的行或列。');
      const cells = [];
      row.eachCell((cell, col) => {
        if (sheet.getColumn(col).hidden) return warn('已跳过隐藏的行或列。');
        if (cell.isMerged && cell.master.address !== cell.address) {
          if (!merged.has(number)) merged.set(number, new Map());
          merged.get(number).set(col, [cell.master.row, cell.master.col]);
          return;
        }
        if (cell.value == null) return;
        const formula = cell.value.formula || cell.value.sharedFormula;
        // ExcelJS omits falsy cached values from the public value object.
        const item = typed(formula ? cell.result : cell.value, cell.numFmt, formula);
        if (formula) warn('公式仅使用文件中已有的计算结果，不运行公式或宏。');
        if (formula && item.raw == null) warn('部分公式缺少缓存，结果为空。请用 Excel 或 WPS 重新计算并保存。');
        if (item.type === 'error') warn('表格含错误值，请核对原件。');
        if (item.type === 'number' && item.numFmt && !/^(?:#,##)?0{1,32}(?:\.0{1,15})?%?$/.test(item.numFmt)) {
          warn('部分自定义数字格式可能按原始数值显示，请核对单位和显示精度。');
        }
        if (cell.hyperlink) warn('超链接仅保留显示文字。');
        characters += item.display.length;
        limit(item.display.length <= 32767 && characters <= 24_000_000, '工作表内容过长，请拆分后重新导入。');
        cells[col - 1] = item;
      });
      if (cells.length) rows.set(number, cells);
    });
    for (const picture of sheet.getImages()) {
      const { nativeRow, nativeCol } = picture.range.tl;
      const r = nativeRow + 1, c = nativeCol + 1;
      const media = book.getImage(picture.imageId);
      if (!(r > 0 && r <= 100_000 && c > 0 && c <= 16384) || sheet.getRow(r).hidden || sheet.getColumn(c).hidden) continue;
      const bytes = media?.buffer;
      let size;
      if (bytes && bytes.length <= 4 * MiB) try { size = imageSize(bytes); } catch {}
      if (!size || !['jpg', 'png'].includes(size.type) || size.width * size.height > 24_000_000) {
        warn('有图片格式或尺寸不支持，仅保留表中文字。');
        continue;
      }
      imageBytes += bytes.length;
      limit(++pictures <= 200 && imageBytes <= 24 * MiB, '嵌入图片过多，请减少至 200 张、合计 24 MiB 以内。');
      if (!images.has(r)) images.set(r, new Map());
      if (images.get(r).has(c)) { warn('同一单元格的多张图片仅保留第一张。'); continue; }
      images.get(r).set(c, { bytes, mimeType: size.type === 'jpg' ? 'image/jpeg' : 'image/png' });
      if (!rows.has(r)) rows.set(r, []);
    }
    Object.assign(tab, { rows, images, merged });
  }
  return { tabs, ...selection };
}

async function xls(bytes, options, warn, available) {
  const { readXls, CellError } = await import('xls-reader');
  let sheets;
  try { ({ sheets } = readXls(bytes)); }
  catch { throw new Error('无法解析 XLS，请确认是未加密的 Excel 97–2003 文件，或用 Excel 另存为 XLSX。'); }
  limit(sheets.length <= 64, 'Excel 最多支持 64 张工作表。');
  const tabs = sheets.map((sheet, i) => ({ name: sheet.name, index: i + 1, sheet }))
    .filter(t => t.sheet.visibility === 'visible');
  available.push(...tabs.map(tab => tab.name));
  const selection = selectSheets(tabs, options, ({sheet}) => {
    const rows = new Map();
    for (const [i, row] of sheet.rows.entries()) {
      if (row?.some(value => value != null)) rows.set(i + 1, row);
      if (rows.size >= priceHeaderLimit) break;
    }
    return rows;
  }, warn);
  warn('旧版 XLS 仅导入可见工作表中的值，无法识别隐藏行列、合并范围、图片和自定义显示格式。请先核对或另存为 XLSX。');
  let cells = 0, characters = 0;
  for (const tab of selection.chosen) {
    tab.rows = new Map();
    tab.sheet.rows.forEach((row, i) => {
      cells += row.length;
      limit(cells <= maxCells + maxColumns, 'XLS 表格过大，请拆分。');
      if (row.every(value => value == null)) return;
      tab.rows.set(i + 1, row.map(value => {
        const item = typed(value instanceof CellError ? { error: value.code } : value);
        characters += item.display.length;
        limit(item.display.length <= 32767 && characters <= 24_000_000, 'XLS 工作表内容过长，请拆分。');
        return item;
      }));
    });
  }
  return { tabs, ...selection };
}

function asText(cell) {
  return typeof cell === 'string' ? cell : cell?.display ?? '';
}

function headerIndex(tab, override, auto = true) {
  const chosen = typeof override === 'object' && override ? Object.getOwnPropertyDescriptor(override, tab.name)?.value : override;
  if (chosen != null && chosen !== '' && chosen !== 0 && chosen !== '0' && chosen !== 'auto') {
    const number = Number(chosen);
    limit(Number.isInteger(number) && number > 0 && tab.rows.has(number), '指定的表头行不存在或已隐藏。');
    return number;
  }
  if (!auto) return null;
  // Skip blank rows and one-cell title banners. Do not skip two-column headers
  // simply because a later data row has more values.
  const sample = [...tab.rows.keys()].sort((a, b) => a - b).slice(0, priceHeaderLimit);
  const occupied = n => tab.rows.get(n).filter(cell => asText(cell).trim()).length;
  return sample.find(n => occupied(n) >= 2) ?? sample.find(n => occupied(n)) ?? null;
}

function toTable({tabs, chosen, seriesTree, directorySheets}, headerRow, fillMerged, warnings) {
  const columns = [], rows = [], headerRows = Object.create(null), sheetColumns = Object.create(null);
  const sheetNames = [];
  let expandedChars = 0;
  const byName = new Map(), labels = new Set();
  const multi = tabs.length > 1 || seriesTree;
  if (multi) {
    columns.push({ id: 'sourceSheet', name: '来源工作表', virtual: true, sources: [] });
    labels.add('来源工作表');
    if (tabs.length > 1) warnings.add('多表按相同表头及同名列的出现顺序对齐，请核对单位和列含义。');
  }
  let skipped = 0;
  for (const tab of chosen) {
    const fixed = headerIndex(tab, headerRow, false);
    const price = seriesTree ? inspectPriceSheet(tab, fixed) : null;
    const header = fixed ?? price?.headerRow ?? headerIndex(tab);
    if (!header) { warnings.add('已跳过没有可用表头的工作表。'); continue; }
    const numbers = [...tab.rows.keys()].filter(r => r > header && !price?.skipRows.has(r)).sort((a, b) => a - b);
    skipped += price?.skipRows.size || 0;
    if (!numbers.length) { warnings.add('已跳过表头下方没有可用数据的工作表。'); continue; }
    sheetNames.push(tab.name);
    headerRows[tab.name] = header;
    const physical = new Set();
    for (const n of [header, ...numbers]) {
      tab.rows.get(n).forEach((_, i) => physical.add(i + 1));
      for (const c of tab.images?.get(n)?.keys() || []) physical.add(c);
    }
    const ids = new Map(), occurrences = new Map();
    for (const c of [...physical].sort((a, b) => a - b)) {
      const rawName = asText(tab.rows.get(header)[c - 1]);
      const label = rawName.trim() || '第 ' + c + ' 列';
      const occurrence = (occurrences.get(rawName) || 0) + 1;
      occurrences.set(rawName, occurrence);
      if (occurrence > 1 && rawName) warnings.add('存在同名表头，已按物理列区分。');
      if (!rawName.trim()) warnings.add('缺失的表头以列号显示，不合并不同表的无名列。');
      const key = rawName.trim() ? JSON.stringify([rawName, occurrence]) : JSON.stringify([null, tab.index, c]);
      let column = byName.get(key);
      if (!column) {
        limit(columns.length < maxColumns + Number(multi), '最多支持 256 个数据列，请减少列数或拆分工作表。');
        let name = label;
        for (let i = 2; labels.has(name); i++) name = label + '（' + i + '）';
        labels.add(name);
        column = { id: 's' + tab.index + 'c' + c, name, rawName, columnNumber: c, sources: [] };
        byName.set(key, column);
        columns.push(column);
      }
      column.sources.push({ sheet: tab.name, columnNumber: c });
      ids.set(c, column.id);
    }
    sheetColumns[tab.name] = [...ids.values()];
    limit(numbers.length + rows.length <= maxRows &&
      (numbers.length + rows.length) * (columns.length - Number(multi)) <= maxCells,
    '所选表格超过 5 万行或 50 万个数据单元格，请分批导入。');
    for (const n of numbers) {
      const cells = {}, meta = {}, images = {};
      if (multi) cells.sourceSheet = tab.name;
      const row = tab.rows.get(n);
      for (const [c, id] of ids) {
        const value = row[c - 1];
        cells[id] = asText(value);
        if (value != null) meta[id] = typeof value === 'string' ? typed(value) : value;
        const image = tab.images?.get(n)?.get(c);
        if (image) images[id] = image;
      }
      let groupCells = cells;
      if (fillMerged && tab.merged?.has(n)) {
        groupCells = { ...cells };
        for (const [c, [r0, c0]] of tab.merged.get(n)) {
          const id = ids.get(c);
          // Do not project a confidential column into its public neighbour.
          if (id && c === c0 && r0 > header && !price?.skipRows.has(r0) && !cells[id]) {
            const text = asText(tab.rows.get(r0)?.[c0 - 1]);
            expandedChars += text.length;
            limit(expandedChars <= 8_000_000,'合并单元格展开后内容过多，请关闭合并填充或拆分工作表。');
            groupCells[id] = text;
          }
        }
      }
      rows.push({ id: 's' + tab.index + 'r' + n, sheet: tab.name, rowNumber: n, cells, groupCells, meta, images });
    }
  }
  limit(rows.length && columns.length, '表头下方没有可用数据，请确认工作表和表头行号。');
  if (skipped) warnings.add('已略过 ' + skipped + ' 行分组标题、重复表头或其他非产品行。可切换为普通表核对原始行。');
  if (multi) for (const row of rows) {
    for (const { id } of columns) {
      row.cells[id] ??= '';
      row.groupCells[id] ??= '';
    }
  }
  return { sheets: tabs.map(t => t.name), sheetNames, headerRows, sheetColumns, seriesTree, directorySheets,
    columns, rows, warnings: [...warnings] };
}

// Workbook readers materialize some structures before the cell-count checks
// above can run. Limit that work separately from the Studio server.
function parseWorkbook(options) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { tableWorkbook: options }, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    const timeout = setTimeout(() => {
      reject(new Error('工作表解析超时，请将文件拆小后重试。'));
      worker.terminate();
    }, options.localPath ? 120_000 : 45_000);
    worker.once('error', () => reject(new Error('工作表过大或内容异常，请分批导入。')));
    worker.once('exit', () => {
      clearTimeout(timeout);
      reject(new Error('工作表解析中断，请检查文件后重试。'));
    });
    worker.once('message', ({ data, error, available }) => {
      if (error) return reject(Object.assign(new Error(error),{available}));
      if (!options.localPath) for (const row of data.rows) {
        for (const image of Object.values(row.images)) image.bytes = Buffer.from(image.bytes);
      }
      resolve(data);
    });
  });
}

export async function parseTable({ name = '', bytes, text, sheet, sheets = sheet, headerRow, fillMerged = true,
  localPath, digest, stamp, seriesMode = 'plain' }) {
  if (typeof sheets === 'string') sheets = sheets ? [sheets] : [];
  limit(['plain', 'auto', 'series'].includes(seriesMode), '请选择有效的工作表识别方式。');
  const options = { name, sheets, headerRow, fillMerged, seriesMode };
  const pasted = typeof text === 'string';
  const ext = path.extname(name).toLowerCase();
  const warnings = new Set();
  const warn = message => warnings.add(message);
  if (localPath) {
    limit(!pasted && !bytes && ['.xlsx','.xlsm'].includes(ext),'大表读取只适用于 XLSX 和 XLSM。');
    Object.assign(options, { localPath, digest, stamp });
    if (!workerData?.tableWorkbook) return parseWorkbook(options);
    const available = [];
    try {
      const indexed = indexWorkbook(options,{selectSheets,typed,cellAddress},warnings,available);
      return {...toTable(indexed,headerRow,fillMerged,warnings),sourceDigest:indexed.sourceDigest};
    } catch (error) {
      error.available = available;
      throw error;
    }
  }
  limit(pasted || bytes instanceof Uint8Array || bytes instanceof ArrayBuffer, '请选择表格或粘贴内容。');
  const length = pasted ? Buffer.byteLength(text) : bytes.byteLength;
  limit(length > 0 && length <= 32 * MiB, '表格为空或超过 32 MiB，请分批导入。');
  const input = pasted ? null : Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (!pasted && ['.xlsx', '.xlsm', '.xls'].includes(ext) && !workerData?.tableWorkbook) {
    return parseWorkbook({ ...options, bytes: input });
  }
  if (pasted || ['.csv', '.tsv'].includes(ext)) {
    const data = (pasted ? text : decode(input)).replace(/^\uFEFF/, '');
    limit(!data.includes('\0'), '表格含无效控制字符。');
    const csv = ext === '.csv' && (!pasted || !data.includes('\t'));
    const tabs = delimited(data, csv ? ',' : '\t', csv ? 'CSV' : 'TSV');
    const chosen = sheetFilter(tabs, sheets);
    return toTable({tabs,chosen,seriesTree:seriesMode === 'series',directorySheets:[]},headerRow,fillMerged,warnings);
  }
  const available = [];
  try {
    const read = ext === '.xls' ? xls : ['.xlsx', '.xlsm'].includes(ext) ? xlsx : null;
    limit(read, '仅支持 XLSX、XLSM、XLS、CSV 及粘贴的 TSV。');
    const book = await read(input, options, warn, available);
    return toTable(book, headerRow, fillMerged, warnings);
  } catch (error) {
    error.available = available;
    throw error;
  }
}

if (parentPort && workerData?.tableWorkbook) {
  try {
    parentPort.postMessage({ data: await parseTable(workerData.tableWorkbook) });
  } catch (error) {
    const message = /[\u4e00-\u9fff]/.test(error.message) ? error.message : 'Excel 文件损坏或格式不支持，请另存为 XLSX。';
    parentPort.postMessage({ error: message, available:error.available });
  }
}
