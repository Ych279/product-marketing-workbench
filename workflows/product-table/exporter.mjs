import fs from 'node:fs';
import path from 'node:path';
import { imageSize } from 'image-size';
import { pictureBytes } from './table-pictures.mjs';
import { getTodayString, requireOutputRoot } from '../../core/config.mjs';
import { outputParts, reserveOutputDir } from '../../core/output.mjs';
import { requireLocalBrowser } from '../../core/browser.mjs';

function check(ok, message) {
  if (!ok) throw new Error(message);
}

// Only the caller's selected columns and literal cell values enter the grid.
// Never dereference a link, filename, formula, or a cell outside the selection.
function makeGrid({ columns, rows, compare, titleColumn, includeImages = true }) {
  check(Array.isArray(rows) && rows.length && Array.isArray(columns) && columns.length, '请至少选中一行和一列。');
  check(rows.length <= 50_000 && columns.length <= 263 && rows.length * columns.length <= 850_000,
    '所选内容过多，请分批导出。');
  check(!compare || rows.length <= 12, '横向对比最多选择 12 款产品。');
  let pictures = 0, imageBytes = 0, characters = 0, pixels = 0;
  function field(row, column) {
    const id = column.id;
    const text = String(row.cells[id] ?? '');
    characters += text.length;
    check(text.length <= 32767 && characters <= 48_000_000, '单元格过长或表格内容过多，请分批导出。');
    const cell = { text, meta: row.meta?.[id] };
    const source = includeImages && row.images?.[id];
    if (source) {
      const bytes = pictureBytes(source);
      check(bytes instanceof Uint8Array && bytes.byteLength <= 10 * 1024 * 1024, '仅支持嵌入单张不超过 10 MiB 的本地 PNG 或 JPEG 图片。');
      let size;
      try { size = imageSize(bytes); } catch {}
      check(size && ['png', 'jpg'].includes(size.type) && size.width > 0 && size.height > 0 &&
        size.width * size.height <= 24_000_000, '仅支持有效的 PNG 或 JPEG 图片，请压缩过大的图片。');
      pixels += size.width * size.height;
      imageBytes += bytes.byteLength;
      check(++pictures <= 200 && imageBytes <= 64 * 1024 * 1024, '每次导出原图最多 200 张、合计 64 MiB。请分批选择，或取消勾选图片列。');
      cell.image = { bytes, extension: size.type === 'jpg' ? 'jpeg' : 'png', width: size.width, height: size.height };
    }
    return cell;
  }
  const header = c => ({ text: String(c.name) });
  let grid;
  if (compare) {
    const heading = columns.find(c => c.id === titleColumn) || columns[0];
    grid = [heading, ...columns.filter(c => c !== heading)].map(column =>
      [header(column), ...rows.map(row => field(row, column))]);
  } else {
    grid = [columns.map(header), ...rows.map(row => columns.map(column => field(row, column)))];
  }
  return { grid, pictures, pixels };
}

function delimited(grid, separator) {
  return grid.map(row => row.map(({ text }) => {
    // Quoting alone does not prevent formula evaluation by spreadsheets.
    let value = text;
    if (/^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]/u.test(value) && !/^-?\d+(\.\d+)?$/.test(value)) value = "'" + value;
    if (/["\r\n]/.test(value) || value.includes(separator)) return '"' + value.replaceAll('"', '""') + '"';
    return value;
  }).join(separator)).join('\r\n');
}

export function toTsv(options) {
  return delimited(makeGrid({ ...options, includeImages: false }).grid, '\t');
}

function visualWidth(text) {
  let current = 0, widest = 0;
  for (const c of text) {
    if (c === '\n') { widest = Math.max(current, widest); current = 0; }
    else current += c.charCodeAt(0) > 255 ? 2 : 1;
  }
  return Math.max(current, widest);
}

function excelValue({ text, meta }) {
  if (meta?.display === text) {
    if (meta.type === 'number' || meta.type === 'boolean') return meta.raw;
    if (meta.type === 'date') return new Date(meta.raw);
  }
  return text;
}

function summaryGrid(rows) {
  const counts = new Map();
  for (const row of rows) {
    const parts = Array.isArray(row.path) && row.path.length ? row.path : ['未分类'];
    const key = JSON.stringify(parts);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [[{ text: '分类路径' }, { text: '产品数量' }], ...[...counts].map(([key, count]) =>
    [{ text: JSON.parse(key).join(' / ') }, { text: String(count), meta: { type: 'number', raw: count, display: String(count) } }])];
}

const rule = { style: 'thin', color: { argb: 'FFDCE4EA' } };
function sheetStyle(header, first, alternate, image) {
  const bg = header ? 'FF16364B' : alternate ? 'FFF1F6F9' : 'FFFFFFFF';
  const fg = header ? 'FFFFFFFF' : first ? 'FF086A69' : 'FF1D3446';
  return {
    font: { name: 'Microsoft YaHei', size: 10, bold: header || first, color: { argb: fg } },
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } },
    border: { top: rule, bottom: rule, left: rule, right: rule },
    alignment: { vertical: image ? 'bottom' : 'middle', horizontal: image ? 'center' : 'left', wrapText: true, indent: image ? 0 : 1 },
  };
}

function addSheet(book, name, grid, stream) {
  const sheet = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  const widths = grid[0].map(() => 14);
  for (const fields of grid) fields.forEach(({ text, image }, i) => {
    widths[i] = Math.max(widths[i], image ? 21 : 0, Math.min(46, visualWidth(text) + 5));
  });
  widths.forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: grid.length, column: widths.length } };
  const styles = new Map();
  grid.forEach((fields, r) => {
    const row = sheet.addRow(fields.map(excelValue));
    let height = r ? 24 : 31;
    fields.forEach(({ text, image, meta }, c) => {
      const cell = row.getCell(c + 1);
      const styleKey = [!r, !c, r % 2 === 0, !!image].join('.');
      if (!styles.has(styleKey)) styles.set(styleKey, sheetStyle(!r, !c, r % 2 === 0, !!image));
      cell.style = styles.get(styleKey);
      // Keep basic numeric/date formatting only. Do not carry arbitrary
      // original workbook styles, external links or executable formulas.
      if (meta?.display === text && typeof cell.value === 'number' &&
        /^(?:#,##)?0{1,32}(?:\.0{1,15})?%?$/.test(meta.numFmt || '')) {
        cell.style = { ...cell.style, numFmt: meta.numFmt };
      }
      if (cell.value instanceof Date) {
        cell.style = { ...cell.style, numFmt: text.includes(':') ?
          (text.includes('-') ? 'yyyy-mm-dd hh:mm:ss' : 'hh:mm:ss') : 'yyyy-mm-dd' };
      }
      const lines = text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(visualWidth(line) / (widths[c] - 4))), 0);
      height = Math.max(height, Math.min(409, lines * 17 + 8 + (image ? 62 : 0)));
      if (image) {
        const id = book.addImage({ buffer: Buffer.from(image.bytes), extension: image.extension });
        const ratio = Math.min(116 / image.width, 72 / image.height);
        sheet.addImage(id, { tl: { col: c + .06, row: r + .04 },
          ext: { width: image.width * ratio, height: image.height * ratio }, editAs: 'oneCell' });
      }
    });
    row.height = height;
    if (stream) row.commit();
  });
  if (stream) sheet.commit();
}

async function workbook({ grid, pictures }, { rows, compare, summary }) {
  const { default: ExcelJS } = await import('exceljs');
  // ExcelJS's streaming writer does not support anchored pictures.
  const stream = !pictures && grid.length * grid[0].length >= 50_000;
  const book = stream ? new ExcelJS.stream.xlsx.WorkbookWriter({ useStyles: true }) : new ExcelJS.Workbook();
  addSheet(book, compare ? '产品对比' : '产品选表', grid, stream);
  if (summary) addSheet(book, '分类汇总', summaryGrid(rows), stream);
  if (!stream) return book.xlsx.writeBuffer();
  await book.commit();
  return book.stream.toBuffer();
}

function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function html(grid, { title, compare, rows, columns }) {
  function renderRow(fields, heading = false) {
    const content = fields.map(({ text, image }, i) => {
      const tag = heading || compare && !i ? 'th' : 'td';
      const img = image ? '<img alt="" src="data:image/' + image.extension + ';base64,' + Buffer.from(image.bytes).toString('base64') + '">' : '';
      return '<' + tag + '>' + img + escapeHtml(text) + '</' + tag + '>';
    });
    return '<tr>' + content.join('') + '</tr>';
  }
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
    <title>${escapeHtml(title)}</title>
    <style>
      *{box-sizing:border-box}body{margin:0;background:#fff;color:#18374b;padding:40px;font:16px/1.5 "Microsoft YaHei","Noto Sans CJK SC",sans-serif;-webkit-print-color-adjust:exact}
      header{display:flex;align-items:end;justify-content:space-between;gap:16px;margin:0 0 24px;break-after:avoid}
      h1{font-size:30px;line-height:1.3;margin:0;overflow-wrap:anywhere}small{display:block;font-size:14px;color:#087669;font-weight:700;letter-spacing:.12em;margin-bottom:7px}
      span{font-size:15px;white-space:nowrap;color:#536a76}table{width:100%;table-layout:fixed;border-collapse:collapse;border-bottom:2px solid #aec1ce}
      td,th{text-align:left;white-space:pre-wrap;overflow-wrap:anywhere;padding:14px 16px;border-bottom:1px solid #dae4eb}
      thead{display:table-header-group}thead th{background:#17394f;color:#fff}tbody tr:nth-child(even){background:#f1f6f9}
      tbody :is(th,td):first-child{color:#086a69;font-weight:700}tr{break-inside:avoid}img{display:block;margin:0 auto;max-width:100%;max-height:86px}
      @media print{body{padding:0;font-size:${grid[0].length > 9 ? '8pt' : '9.5pt'}}header{margin-bottom:12pt}h1{font-size:19pt}span,small{font-size:9pt}td,th{padding:6pt 4pt}img{max-height:48pt}}
    </style></head><body>
    <header><div><small>${compare ? '产品对比' : '产品选表'}</small><h1>${escapeHtml(title)}</h1></div>
    <span>${rows.length} 款产品 · ${columns.length} 个字段</span></header>
    <table><thead>${renderRow(grid[0], true)}</thead><tbody>${grid.slice(1).map(row => renderRow(row)).join('')}</tbody></table></body></html>`;
}

async function render({ grid, pixels }, options, outputs) {
  const { compare, formats } = options;
  const png = formats.includes('png');
  check(grid[0].length <= (compare ? 13 : 12), '图片和 PDF 最多展示 12 列数据，请减少列数或导出 Excel。');
  check(grid.length - 1 <= (png ? 100 : 1000), png ? '长图最多支持 100 行，请分批导出。' : 'PDF 最多支持 1000 行，请分批导出。');
  check(pixels <= 100_000_000, '图片总尺寸过大，请压缩图片或分批导出。');
  check(grid.every(row => row.every(c => c.text.length <= 2500)) &&
    grid.reduce((sum, row) => sum + row.reduce((n, c) => n + c.text.length, 0), 0) <= 500_000,
  '单元格过长或表格内容过多，无法排版，请改用 Excel。');
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: requireLocalBrowser(), headless: true });
  try {
    const width = Math.max(960, grid[0].length * 160);
    const page = await browser.newPage({ viewport: { width, height: 100 }, deviceScaleFactor: 2, javaScriptEnabled: false });
    await page.route('**/*', route => route.abort());
    await page.setContent(html(grid, options), { waitUntil: 'load' });
    if (png) {
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      check(height <= 8000 && width * height * 4 <= 48_000_000, '长图内容过多，请缩短文字、分批导出或改用 PDF。');
      outputs.set('png', await page.screenshot({ fullPage: true, type: 'png' }));
    }
    if (formats.includes('pdf')) {
      outputs.set('pdf', await page.pdf({ format: 'A4', landscape: grid[0].length >= 6, printBackground: true,
        margin: { top: '12mm', right: '12mm', bottom: '12mm', left: '12mm' } }));
    }
  } finally {
    await browser.close();
  }
}

function manifestData({ manifest, columns, rows, compare, titleColumn, summary, formats }) {
  // Keep a reproducible index. No untrusted file name, cell text, profile,
  // local directory or arbitrary additional metadata belongs in this file.
  const token = value => typeof value === 'string' && /^[\w.-]{1,128}$/.test(value) ? value : null;
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    sourceHash: /^[0-9a-f]{64}$/i.test(manifest.sourceHash || '') ? manifest.sourceHash : undefined,
    columnIds: columns.map(c => token(c.id)),
    rowIds: rows.map(r => token(r.id)),
    compare,
    titleColumn: compare ? token((columns.find(c => c.id === titleColumn) || columns[0]).id) : undefined,
    summary: !!summary && formats.includes('xlsx'),
    formats,
  };
}

export async function exportTable({ rootDir = process.cwd(), outRoot, title = '产品选表', columns, rows, compare = false,
  titleColumn, summary = false, formats = ['xlsx'], manifest = false,
  subDirPattern = '产品选表/{date}_{title}', includeImages = true, beforeWrite }) {
  const root = requireOutputRoot({ rootDir, outRootOverride: outRoot });
  check(outputParts(title).length === 1 && title.length <= 100, '请使用 100 字以内的表名，不能包含目录。');
  check(Array.isArray(formats) && formats.length && formats.every(f => ['xlsx', 'csv', 'png', 'pdf'].includes(f)), '请勾选有效的导出格式。');
  formats = [...new Set(formats)];
  const relative = subDirPattern.replace(/\{(date|title)\}/g, (_, key) => key === 'date' ? getTodayString() : title);
  outputParts(relative);
  const options = { title, columns, rows, compare, titleColumn, summary, formats, manifest, includeImages };
  const csvOnly = formats.length === 1 && formats[0] === 'csv';
  const data = makeGrid(csvOnly ? {...options,includeImages:false} : options);
  const outputs = new Map(), warnings = [];
  if (formats.includes('png') || formats.includes('pdf')) await render(data, options, outputs);
  if (formats.includes('xlsx')) outputs.set('xlsx', await workbook(data, options));
  else if (summary) warnings.push('分类汇总仅适用于 Excel 工作簿。');
  if (formats.includes('csv')) {
    outputs.set('csv', '\uFEFF' + delimited(data.grid, ',') + '\r\n');
    if (data.pictures || (csvOnly && includeImages && rows.some(r=>columns.some(c=>r.images?.[c.id])))) {
      warnings.push('CSV 仅包含文字，图片请查看 Excel、PDF 或长图。');
    }
  }
  // Rendering may take time. The caller can recheck source permissions and
  // revisions here, before even the first delivery directory is created.
  if (beforeWrite) await beforeWrite();
  const outDir = reserveOutputDir(root, relative);
  const files = [];
  function write(name, bytes) {
    const file = path.join(outDir, name);
    fs.writeFileSync(file, bytes, { flag: 'wx' });
    files.push(file);
  }
  for (const format of formats) write(title + '.' + format, outputs.get(format));
  if (manifest) write('selection-manifest.json', JSON.stringify(manifestData(options), null, 2) + '\n');
  return { outDir, files, warnings };
}
