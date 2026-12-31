import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { getAttr, parseSharedStrings, parseWorkbookSheets } from '../pdp-generator/xlsx.mjs';
import { readSheetRows } from '../pdp-generator/sheet-media.mjs';
import { openFileZip } from './file-zip.mjs';
import { fileStamp } from './table-pictures.mjs';
import { priceHeaderLimit } from './price-sheet.mjs';

const MiB = 1024 ** 2;

// CLI and MCP have no upload pass. Fingerprint the original with bounded
// reads in the parser worker so a changed input invalidates existing plans.
function fingerprint(file) {
  const fd = fs.openSync(file,'r');
  const chunk = Buffer.allocUnsafe(4 * MiB), hash = createHash('sha256');
  try {
    for (;;) {
      const count = fs.readSync(fd,chunk);
      if (!count) return hash.digest('hex');
      hash.update(chunk.subarray(0,count));
    }
  } finally { fs.closeSync(fd); }
}

function indexedParts(zip,origin) {
  const names = new Map(), cache = new Map();
  let remaining = 128 * MiB;
  for (const name of zip.entries.keys()) {
    const key = name.toLowerCase();
    if (names.has(key)) throw new Error('Excel 内部文件名有歧义，请重新保存。');
    names.set(key,name);
  }
  function getText(part) {
    const name = names.get(part.toLowerCase());
    if (!name) return '';
    if (cache.has(name)) return cache.get(name);
    const size = zip.entries.get(name).size;
    if (size > Math.min(remaining,64 * MiB)) throw new Error('所选工作表的文字或结构数据过大，请减少工作表或拆分表格。');
    remaining -= size;
    const xml = zip.getText(name,size || 1);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('不支持带外部实体的 Excel 文件。');
    const text = xml.replace(/<!--[\s\S]*?-->/g,'').replace(/(<\/?)[\w.-]+:/g,'$1');
    cache.set(name,text);
    return text;
  }
  function picture(part) {
    const member = names.get(part.toLowerCase());
    if (!member || !/^xl\/media\/[^/]+\.(?:png|jpe?g)$/i.test(member)) return;
    const entry = zip.entries.get(member);
    if (!entry.size || entry.size > 10 * MiB) return;
    return {origin,member,entry};
  }
  return {getText,picture};
}

function readCells(book,typed,warn) {
  const styles = book.getText('xl/styles.xml');
  const date1904 = /^(?:true|1)$/i.test(getAttr(/<workbookPr\b([^>]*)>/.exec(book.getText('xl/workbook.xml'))?.[1] || '','date1904'));
  const formats = new Map([[1,'0'],[2,'0.00'],[3,'#,##0'],[4,'#,##0.00'],[9,'0%'],[10,'0.00%'],
    [14,'yyyy-mm-dd'],[15,'dd-mmm-yy'],[16,'dd-mmm'],[17,'mmm-yy'],[18,'hh:mm'],[19,'hh:mm:ss'],
    [20,'hh:mm'],[21,'hh:mm:ss'],[22,'yyyy-mm-dd hh:mm'],[49,'@']]);
  for (const [,attrs] of styles.matchAll(/<numFmt\b([^>]*)>/g)) {
    const fmt = getAttr(attrs,'formatCode');
    if (fmt.length <= 256) formats.set(Number(getAttr(attrs,'numFmtId')),fmt);
  }
  const xf = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] || '';
  const stylesById = [...xf.matchAll(/<xf\b([^>]*)>/g)].map(m=>Number(getAttr(m[1],'numFmtId')));
  let cells = 0, chars = 0;
  return (value,type,attrs,formula,body) => {
    if (++cells > 500_256 || (chars += value.length) > 24_000_000) throw new Error('所选工作表合计超过 50 万个单元格或 2400 万字，请分批选择。');
    if (!value) {
      if (/<f\b/.test(body)) warn('部分公式缺少缓存，结果为空。请用 Excel 或 WPS 重新计算并保存。');
      return;
    }
    const formatId = stylesById[Number(getAttr(attrs,'s'))];
    const format = formats.get(formatId);
    if (!type || type === 'n') {
      const number = Number(value);
      if (Number.isFinite(number) && value.trim()) {
        value = number;
        if (/[ymdhs]/i.test((format || '').replace(/"[^"]*"|\\.|\[[^\]]*\]/g,'')) && number >= 0 && number < 2958466) {
          const epoch = date1904 ? 24107 : number < 60 ? 25568 : 25569;
          value = new Date(Math.round((number - epoch) * 86400000));
        } else if (formatId && format !== '@' && !/^(?:#,##)?0{1,32}(?:\.0{1,15})?%?$/.test(format || '')) {
          warn('部分日期或自定义数字格式按原始数值显示，请核对单位和精度。');
        }
      }
    } else if (type === 'b') value = value === 'TRUE';
    else if (type === 'e') { warn('表格含错误值，请核对原件。'); value = {error:value}; }
    return typed(value,format,formula);
  };
}

// Grouping may fill down a vertical merge, never sideways across columns.
function mergedCells(xml,cellAddress) {
  const merged = new Map();
  let count = 0, area = 0;
  for (const [,attrs] of xml.matchAll(/<mergeCell\b([^>]*)>/g)) {
    const [from,to] = getAttr(attrs,'ref').split(':');
    if (!to) continue;
    const [r,c] = cellAddress(from), [bottom,right] = cellAddress(to);
    area += (bottom-r+1)*(right-c+1);
    if (++count>3000 || r>bottom || c>right || right>16384 || bottom>1048576 || area>500000) {
      throw new Error('合并单元格过多或范围异常，请拆分或取消合并。');
    }
    // Record just the end of a horizontal banner for price-sheet recognition.
    // The grouping pass only follows same-column vertical references.
    if (right > c) {
      if (!merged.has(r)) merged.set(r,new Map());
      merged.get(r).set(right,[r,c]);
    }
    for (let i=r+1; i<=bottom; i++) {
      if (!merged.has(i)) merged.set(i,new Map());
      merged.get(i).set(c,[r,c]);
    }
  }
  return merged;
}

// Use the same hidden-cell and shared-string rules as the full parser. The
// preview never follows drawings or references to other workbook parts.
function probeHeader(book, tab, strings) {
  const xml = book.getText(tab.target);
  let end = 0, count = 0;
  for (const row of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    if (!/<(?:v|is)\b/.test(row[2] || '') || /^(?:true|1)$/i.test(getAttr(row[1],'hidden'))) continue;
    end = row.index + row[0].length;
    if (++count >= priceHeaderLimit) break;
  }
  if (!end) return new Map();
  const headerOnly = { getText: part => part === tab.target ? xml.slice(0,end) : '', picture: () => undefined };
  const {rows} = readSheetRows(headerOnly,tab,null,strings,false,new Set(),value => value);
  return new Map(rows.map(({row,cells}) => [row,cells]));
}

export function indexWorkbook(options, {selectSheets,cellAddress,typed}, warnings,available) {
  const {localPath,digest,stamp} = options;
  const origin = {file:localPath,stamp:stamp || fileStamp(localPath)};
  const zip = openFileZip(localPath);
  const warn = msg => warnings.add(msg);
  try {
    const book = indexedParts(zip,origin);
    const all = parseWorkbookSheets(book,{strict:true});
    if (all.length > 64) throw new Error('Excel 最多支持 64 张工作表。');
    const visible = all.map((sheet,i)=>({...sheet,index:i+1})).filter(tab=>!tab.hidden);
    const tabs = visible.filter(tab=>/^xl\/worksheets\/[^/]+\.xml$/i.test(tab.target));
    if (visible.length !== all.length) warn('已跳过隐藏的工作表。');
    if (tabs.length !== visible.length) warn('已跳过图表页或不支持的工作表。');
    if (new Set(tabs.map(t=>t.name)).size !== tabs.length) throw new Error('Excel 含重名工作表，请先更名。');
    for (const tab of tabs) available.push(tab.name);
    const strings = parseSharedStrings(book);
    const selection = selectSheets(tabs,options,tab => probeHeader(book,tab,strings),warn);
    const readCell = readCells(book,typed,warn);
    for (const tab of selection.chosen) {
      const data = readSheetRows(book,tab,null,strings,false,warnings,readCell);
      tab.rows = new Map(data.rows.map(({row,cells})=>[row,cells]));
      tab.images = new Map();
      tab.merged = mergedCells(book.getText(tab.target),cellAddress);
      for (const {row,column,photo} of data.images) {
        if (!tab.images.has(row)) tab.images.set(row,new Map());
        if (tab.images.get(row).has(column)) { warn('同一单元格的多张图片仅保留第一张。'); continue; }
        tab.images.get(row).set(column,photo);
        if (!tab.rows.has(row)) tab.rows.set(row,[]);
      }
    }
    const sourceDigest = digest || fingerprint(localPath);
    if (fileStamp(localPath) !== origin.stamp) throw new Error('表格在读取期间发生变化，请重新导入。');
    return {tabs,...selection,sourceDigest};
  } finally { zip.close(); }
}
