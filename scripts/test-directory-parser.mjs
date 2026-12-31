import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { createCanvas } from '@napi-rs/canvas';
import { parseTable } from '../workflows/product-table/parser.mjs';
import { openSource } from '../workflows/product-table/source.mjs';
import { pictureBytes } from '../workflows/product-table/table-pictures.mjs';

const headers = ['序号', '产品名称', '品牌', '型号', '产品参数', '招标参数', '配单说明', '产品图片', '市场报价', '电话报价', '备注'];
const primary = '1.模拟会议', secondary = '2.模拟话筒';

function picture(color) {
  const canvas = createCanvas(16, 16);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 16, 16);
  return canvas.toBuffer('image/png');
}

const blue = picture('#135b9b'), orange = picture('#ec752f');
function addPicture(book, sheet, bytes, row, col) {
  const id = book.addImage({ buffer: bytes, extension: 'png' });
  sheet.addImage(id, { tl: { row: row - 1, col: col - 1 }, ext: { width: 16, height: 16 } });
}

function directoryFixture() {
  const book = new ExcelJS.Workbook();
  const index = book.addWorksheet('总表');
  index.addRows([['模拟目录'], ['序号', '产品系列', '备注', '日期'], [1, primary], [2, secondary]]);
  book.addWorksheet('隐藏明细', { state: 'veryHidden' }).addRows([headers, [1, '不可见']]);
  const a = book.addWorksheet(primary);
  a.addRow(['样本', '制表日期']);
  a.getRow(4).values = headers;
  a.getCell('A5').value = '系统设备';
  a.mergeCells('A5:K5');
  a.getCell('B6').value = '会议设备';
  a.mergeCells('B6:H6');
  a.addRow([1, '模拟主机', '实验室', 'LAB-01', '测试参数甲', '', '', '', 10, 11, '隐藏备注']);
  a.addRow([2, '隐藏行', '', 'HIDDEN']).hidden = true;
  a.addRow(headers);
  a.addRow([3, '模拟代表单元', '实验室', 'LAB-02', '测试参数乙']);
  a.getCell('A11').value = '总计';
  a.getCell('I11').value = 10;
  a.getColumn(11).hidden = true;
  addPicture(book, a, blue, 7, 8);
  addPicture(book, a, orange, 8, 8);
  addPicture(book, a, orange, 10, 11);
  book.addWorksheet('使用须知').addRows([['项目', '内容'], ['注意', '仅测试']]);
  const b = book.addWorksheet(secondary);
  b.addRows([['型号', '产品名称', '产品图片', '接口'], ['LAB-02', '模拟话筒', '', '测试接口']]);
  addPicture(book, b, orange, 2, 3);
  return book;
}

async function checkDirectory(input) {
  const parse = options => parseTable({ ...input, seriesMode: 'auto', ...options });
  const table = await parse();
  assert.equal(table.seriesTree, true);
  assert.deepEqual(table.sheets, ['总表', primary, '使用须知', secondary]);
  assert.deepEqual(table.directorySheets, ['总表']);
  assert.deepEqual(table.sheetNames, [primary, secondary]);
  assert.deepEqual(table.headerRows, { [primary]: 4, [secondary]: 1 });
  assert.deepEqual(table.sheetColumns[primary], headers.slice(0, 10).map((_, i) => 's3c' + (i + 1)));
  assert.deepEqual(table.sheetColumns[secondary], ['s3c4', 's3c2', 's3c8', 's5c4']);
  assert.deepEqual(table.rows.map(r => r.id), ['s3r7', 's3r10', 's5r2']);
  assert.deepEqual(table.rows.map(r => r.cells.sourceSheet), [primary, primary, secondary]);
  const [first, second, last] = table.rows;
  assert.equal(first.cells.s3c2, '模拟主机');
  assert.equal(first.cells.s3c10, '11');
  assert.deepEqual(pictureBytes(first.images.s3c8), blue);
  assert.deepEqual(second.images, {});
  assert.equal(second.cells.s3c5, '测试参数乙');
  assert.equal(last.cells.s3c5, '');
  assert.equal(last.cells.s5c4, '测试接口');
  assert.deepEqual(pictureBytes(last.images.s3c8), orange);
  assert.ok(!JSON.stringify(table.rows.map(r => r.cells)).includes('隐藏'));
  if (input.localPath) assert.ok(first.images.s3c8.origin && !first.images.s3c8.bytes);

  const old = await parseTable(input);
  assert.equal(old.seriesTree, false);
  assert.deepEqual(old.sheetNames, ['总表']);
  assert.equal(old.rows[0].cells.s1c2, primary);
  const raw = await parse({ seriesMode: 'plain', sheets: [primary], headerRow: 4 });
  assert.deepEqual(raw.rows.map(r => r.rowNumber), [5, 6, 7, 9, 10, 11]);
  const explicit = await parse({ sheets: [secondary] });
  assert.deepEqual(explicit.sheetNames, [secondary]);
  assert.equal(explicit.rows[0].id, 's5r2');
  assert.deepEqual(pictureBytes(explicit.rows[0].images.s5c3), orange);
  const changed = await parse({ sheets: [primary], headerRow: { [primary]: 9 } });
  assert.deepEqual(changed.rows.map(r => r.id), ['s3r10']);
  const index = await parse({ sheets: ['总表'] });
  assert.equal(index.seriesTree, false);
  assert.deepEqual(index.sheetNames, ['总表']);
  const both = await parse({sheets:['总表', primary, secondary]});
  assert.deepEqual(both.sheetNames,[primary, secondary]);
  assert.equal(both.seriesTree,true);
  const rawBoth = await parse({sheets:['总表',primary],seriesMode:'plain'});
  assert.deepEqual(rawBoth.sheetNames,['总表',primary]);
  await assert.rejects(parse({ sheets: [primary], headerRow: 8 }), /表头行/);
  await assert.rejects(parse({ sheets: ['隐藏明细'] }), /已隐藏/);
}

async function checkBoth(book, run) {
  const name = 'synthetic-catalog.xlsx';
  const localPath = path.join(tmp, name);
  const bytes = await book.xlsx.writeBuffer();
  fs.writeFileSync(localPath, bytes);
  await run({ name, bytes });
  await run({ name, localPath });
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pmw-series-parser-'));
try {
  await checkBoth(directoryFixture(), checkDirectory);
  const bytes = await directoryFixture().xlsx.writeBuffer();
  const source = {kind:'file',files:[{name:'模拟甲.xlsx',bytes},{name:'模拟乙.xlsx',bytes}]};
  const project = path.resolve(import.meta.dirname, '..');
  const combined = await openSource(project,source,{seriesMode:'auto'});
  assert.deepEqual(combined.levels,['sourceSheet']);
  assert.equal(combined.directorySheets.length,2);
  assert.equal(combined.sheetNames.length,4);
  assert.equal(new Set(combined.rows.map(row=>row.id)).size,6);
  assert.deepEqual(combined.sheetColumns[combined.sheetNames[3]],
    combined.sheetColumns[combined.sheetNames[1]]);
  const only = await openSource(project,source,{seriesMode:'series',sheets:[combined.sheetNames[3]]});
  assert.equal(only.sheets.length,8);
  assert.equal(only.rows.length,1);
  assert.equal(only.rows[0].cells.sourceSheet,combined.sheetNames[3]);
  assert.deepEqual(pictureBytes(only.rows[0].images[only.sheetColumns[only.sheetNames[0]][2]]),orange);
  const raw = await openSource(project,source,{seriesMode:'plain',sheets:[combined.sheetNames[3]]});
  assert.notEqual(only.sourceHash,raw.sourceHash);
  const regular = new ExcelJS.Workbook();
  regular.addWorksheet(primary).addRows([['型号', '分类', '产品名称'], ['A1', '甲', '产品甲']]);
  regular.addWorksheet(secondary).addRows([['型号', '产品名称'], ['B1', '产品乙']]);
  await checkBoth(regular, async input => {
    const fallback = await parseTable({ ...input, seriesMode: 'auto' });
    assert.deepEqual(fallback.sheetNames, [primary]);
    assert.equal(fallback.seriesTree, false);
    const forced = await parseTable({ ...input, seriesMode: 'series' });
    assert.equal(forced.seriesTree, true);
    assert.deepEqual(forced.sheetNames, [primary, secondary]);
  });
  const cover = new ExcelJS.Workbook();
  cover.addWorksheet('封面').addRow(['虚构产品测试目录']);
  cover.addWorksheet(primary).addRows([['型号', '产品名称'], ['M1', '产品甲']]);
  await checkBoth(cover, input => assert.rejects(parseTable({ ...input, seriesMode: 'auto' }), e =>
    /没有可用数据/.test(e.message) && e.available.join('|') === ['封面', primary].join('|')));
  cover.addWorksheet('目录').addRows([[primary], [secondary]]);
  cover.addWorksheet(secondary).addRows([['产品名称', '型号'], ['产品乙', 'M2']]);
  await checkBoth(cover, async input => {
    const table = await parseTable({ ...input, seriesMode: 'auto' });
    assert.deepEqual(table.directorySheets, ['目录']);
    assert.deepEqual(table.sheetNames, [primary, secondary]);
    assert.deepEqual(table.rows.map(r => r.id), ['s2r2', 's4r2']);
  });
  const quoted = new ExcelJS.Workbook();
  quoted.addWorksheet(primary).addRows([headers, [1, '产品甲']]);
  await checkBoth(quoted, async input => {
    const table = await parseTable({ ...input, seriesMode: 'auto' });
    assert.equal(table.seriesTree, true);
    assert.ok(table.columns[0].virtual);
    assert.equal(table.rows[0].cells.sourceSheet, primary);
  });
  quoted.addWorksheet('说明').addRows([['备注', '日期'], ['须知', '今天']]);
  quoted.addWorksheet(secondary).addRows([headers, [1, '产品乙']]);
  await checkBoth(quoted, async input => {
    const table = await parseTable({ ...input, seriesMode: 'auto' });
    assert.deepEqual(table.sheetNames, [primary, secondary]);
    assert.deepEqual(table.rows.map(r => r.id), ['s1r2', 's3r2']);
  });
  const unknown = new ExcelJS.Workbook();
  unknown.addWorksheet('目录').addRows([[primary], [secondary]]);
  unknown.addWorksheet(primary).addRows([['货号', '说明'], ['A', '测试']]);
  await checkBoth(unknown, async input => {
    await assert.rejects(parseTable({ ...input, seriesMode: 'auto' }), e =>
      /系列目录/.test(e.message) && e.available.join('|') === ['目录', primary].join('|'));
    const manual = await parseTable({ ...input, seriesMode: 'series', sheets: [primary] });
    assert.deepEqual(manual.sheetNames, [primary]);
    assert.equal(manual.rows[0].cells.s2c1, 'A');
  });
  await assert.rejects(parseTable({ text: 'a\tb\n1\t2', seriesMode: 'bad' }), /识别方式/);
  console.log('系列目录、报价表、普通表、手动选表和同源图片测试通过（ExcelJS 与本机索引）');
} finally {
  fs.rmSync(path.join(tmp, 'synthetic-catalog.xlsx'), { force: true });
  fs.rmdirSync(tmp);
}
