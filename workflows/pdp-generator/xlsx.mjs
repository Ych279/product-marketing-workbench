import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Only workbook metadata, shared strings and the selected sheet are decompressed.
const MAX_XML_BYTES = 32 * 1024 * 1024;
const MAX_COLUMNS = 16384;

function decodeXmlEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function readZipEntries(buffer) {
  // Locate End of Central Directory (0x06054b50) from end of file
  const minOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('无效的 Excel (.xlsx) 文件：找不到 ZIP 目录结构');
  }

  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const cdEnd = cdOffset + cdSize;

  const entries = new Map();
  let pos = cdOffset;
  while (pos < cdEnd && pos + 46 <= buffer.length) {
    if (buffer.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(pos + 10);
    const compSize = buffer.readUInt32LE(pos + 20);
    const size = buffer.readUInt32LE(pos + 24);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localOffset = buffer.readUInt32LE(pos + 42);

    const name = buffer
      .subarray(pos + 46, pos + 46 + nameLen)
      .toString('utf8')
      .replace(/\\/g, '/')
      .replace(/^\/+/, '');

    entries.set(name, { method, compSize, size, localOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }

  function getText(entryName) {
    const clean = entryName.replace(/\\/g, '/').replace(/^\/+/, '');
    const meta = entries.get(clean);
    if (!meta) return null;

    const lfh = meta.localOffset;
    if (buffer.readUInt32LE(lfh) !== 0x04034b50) {
      throw new Error(`损坏的 ZIP 条目: ${clean}`);
    }
    const localNameLen = buffer.readUInt16LE(lfh + 26);
    const localExtraLen = buffer.readUInt16LE(lfh + 28);
    const dataStart = lfh + 30 + localNameLen + localExtraLen;
    if (dataStart + meta.compSize > buffer.length) throw new Error('Excel 文件不完整');
    if (meta.size > MAX_XML_BYTES || (meta.method === 0 && meta.compSize > MAX_XML_BYTES)) {
      throw new Error('Excel 工作表过大，请拆分后再导入');
    }
    const raw = buffer.subarray(dataStart, dataStart + meta.compSize);

    let inflated;
    if (meta.method === 0) {
      inflated = raw;
    } else if (meta.method === 8) {
      inflated = zlib.inflateRawSync(raw, { maxOutputLength: MAX_XML_BYTES });
    } else {
      throw new Error(`不支持的 XLSX 压缩方式 (${meta.method}): ${clean}`);
    }
    return inflated.toString('utf8');
  }

  return { entries, getText };
}

function getAttr(tagAttrs, attrName) {
  const re = new RegExp(`(?:^|\\s)${attrName}="([^"]*)"`);
  const m = re.exec(tagAttrs);
  return m ? decodeXmlEntities(m[1]) : '';
}

function parseWorkbookSheets(zip) {
  const wbXml = zip.getText('xl/workbook.xml');
  if (!wbXml) {
    // Fallback to sheet1 directly if minimal workbook
    return [{ name: 'Sheet1', target: 'xl/worksheets/sheet1.xml' }];
  }

  const relsXml = zip.getText('xl/_rels/workbook.xml.rels') || '';
  const relMap = new Map();
  const relRe = /<Relationship\b([^>]*)\/?\s*>/g;
  let rm;
  while ((rm = relRe.exec(relsXml))) {
    const id = getAttr(rm[1], 'Id');
    let target = getAttr(rm[1], 'Target').replace(/\\/g, '/');
    if (target.startsWith('/')) {
      target = target.replace(/^\/+/, '');
    } else if (!target.startsWith('xl/')) {
      target = `xl/${target.replace(/^\.\//, '')}`;
    }
    if (id && target) relMap.set(id, target);
  }

  const sheets = [];
  const sheetRe = /<sheet\b([^>]*)\/?\s*>/g;
  let sm;
  while ((sm = sheetRe.exec(wbXml))) {
    const name = getAttr(sm[1], 'name') || `Sheet${sheets.length + 1}`;
    const rId = getAttr(sm[1], 'r:id') || getAttr(sm[1], 'id');
    const target = relMap.get(rId) || `xl/worksheets/sheet${sheets.length + 1}.xml`;
    sheets.push({ name, target });
  }
  return sheets;
}

function parseSharedStrings(zip) {
  const xml = zip.getText('xl/sharedStrings.xml');
  if (!xml) return [];
  const strings = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = siRe.exec(xml))) {
    const inner = m[1];
    let combined = '';
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tm;
    while ((tm = tRe.exec(inner))) {
      combined += decodeXmlEntities(tm[1]);
    }
    strings.push(combined);
  }
  return strings;
}

function colLettersToIndex(ref) {
  const letters = (ref || '').replace(/\d+/g, '').toUpperCase();
  if (!letters) return -1;
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function extractInlineText(innerXml) {
  let out = '';
  const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  let tm;
  while ((tm = tRe.exec(innerXml))) {
    out += decodeXmlEntities(tm[1]);
  }
  return out;
}

function parseWorksheetRows(sheetXml, sharedStrings) {
  const rows = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm;

  while ((rm = rowRe.exec(sheetXml))) {
    const rowInner = rm[1];
    const cells = [];
    let cursor = 0;

    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm;
    while ((cm = cellRe.exec(rowInner))) {
      const attrs = cm[1] || '';
      const body = cm[2] || '';
      const ref = getAttr(attrs, 'r');
      const colIdx = ref ? colLettersToIndex(ref) : cursor;
      const targetIdx = colIdx >= 0 ? colIdx : cursor;
      if (targetIdx >= MAX_COLUMNS) throw new Error('Excel 列号超出范围，请检查工作表');
      cursor = targetIdx + 1;

      const type = getAttr(attrs, 't');
      let val = '';

      if (type === 'inlineStr') {
        val = extractInlineText(body);
      } else {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
        const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : '';
        if (type === 's') {
          const sIdx = Number(rawV);
          val = Number.isInteger(sIdx) && sharedStrings[sIdx] !== undefined ? sharedStrings[sIdx] : '';
        } else if (type === 'b') {
          val = rawV === '1' ? 'TRUE' : 'FALSE';
        } else {
          val = rawV;
        }
      }

      cells[targetIdx] = String(val).trim();
    }

    if (cells.some((c) => c !== '')) {
      rows.push(cells);
    }
  }

  return rows;
}

export function listXlsxSheets(filePath) {
  const buffer = fs.readFileSync(filePath);
  const zip = readZipEntries(buffer);
  return parseWorkbookSheets(zip).map((s) => s.name);
}

/**
 * Synchronous, zero-dependency Excel (.xlsx) reader.
 * Returns { headers, records, sheetName, sheets }.
 */
export function loadXlsxFile(filePath, sheetSelector) {
  const buffer = fs.readFileSync(filePath);
  const zip = readZipEntries(buffer);
  const sheets = parseWorkbookSheets(zip);
  if (sheets.length === 0) {
    return { headers: [], records: [], sheetName: '', sheets: [] };
  }

  let selected = sheets[0];
  if (sheetSelector !== undefined && sheetSelector !== null && String(sheetSelector).trim() !== '') {
    const key = String(sheetSelector).trim();
    const byName = sheets.find((s) => s.name === key);
    if (byName) {
      selected = byName;
    } else if (/^\d+$/.test(key)) {
      const idx = Number(key) - 1;
      if (sheets[idx]) selected = sheets[idx];
      else throw new Error(`Excel "${path.basename(filePath)}" 不存在第 ${key} 个工作表`);
    } else {
      throw new Error(
        `Excel "${path.basename(filePath)}" 中找不到工作表 "${key}"，可选工作表: ${sheets.map((s) => s.name).join(', ')}`
      );
    }
  }

  const sheetXml = zip.getText(selected.target);
  if (!sheetXml) {
    throw new Error(`无法读取 Excel 工作表内容: ${selected.target}`);
  }

  const sharedStrings = parseSharedStrings(zip);
  const rows = parseWorksheetRows(sheetXml, sharedStrings);
  if (rows.length === 0) {
    return { headers: [], records: [], sheetName: selected.name, sheets: sheets.map((s) => s.name) };
  }

  const headers = rows[0].map((h) => h.trim());
  const records = rows.slice(1).map((cols) => {
    const obj = {};
    headers.forEach((h, idx) => {
      if (!h) return;
      obj[h] = cols[idx] ?? '';
    });
    return obj;
  });

  return {
    headers: headers.filter(Boolean),
    records,
    sheetName: selected.name,
    sheets: sheets.map((s) => s.name),
  };
}

export { readZipEntries, parseWorkbookSheets, parseSharedStrings, parseWorksheetRows, decodeXmlEntities };
