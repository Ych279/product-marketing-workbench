import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { createCanvas } from '@napi-rs/canvas';
import { imageSize } from 'image-size';
import { parseTable } from '../workflows/product-table/parser.mjs';
import { exportTable, toTsv } from '../workflows/product-table/exporter.mjs';
import { tableTransfers } from '../workflows/product-table/transfers.mjs';
import { pictureBytes } from '../workflows/product-table/table-pictures.mjs';
import { Readable } from 'node:stream';

function sampleImage() {
  const canvas = createCanvas(164, 96);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#12695e';
  ctx.fillRect(0, 0, 164, 96);
  ctx.fillStyle = '#f4d594';
  ctx.beginPath();
  ctx.arc(82, 48, 32, 0, 2 * Math.PI);
  ctx.fill();
  return canvas.toBuffer('image/png');
}

async function excelFixture() {
  const book = new ExcelJS.Workbook();
  const first = book.addWorksheet('甲表');
  first.addRow(['通用示例']);
  first.mergeCells('A1:F1');
  first.addRow(['系列', '型号', '规格', '规格', '图', '隐藏列', '日期', '备注', '百分比', '计算结果']);
  first.addRow(['系列甲', 3, 1234.56, { formula: '1-1', result: 0 }, '', '不应出现',
    new Date('2026-10-01T00:00:00Z'), { text: '显示文字', hyperlink: 'https://example.invalid/ignored' }, 0.125,
    { formula: '1=2', result: false }]);
  first.addRow(['', '002', false, { formula: 'B3' }, '', '', '',
    { richText: [{ text: '两' }, { text: '段' }] }]);
  first.mergeCells('A3:A4');
  first.getCell('B3').numFmt = '0000';
  first.getCell('C3').numFmt = '#,##0.00';
  first.getCell('I3').numFmt = '0.0%';
  first.getColumn(6).hidden = true;
  first.addRow(['隐藏内容', '未选中']).hidden = true;
  const picture = book.addImage({ buffer: sampleImage(), extension: 'png' });
  first.addImage(picture, { tl: { col: 4, row: 2 }, ext: { width: 60, height: 40 } });
  book.addWorksheet('隐藏工作表', { state: 'veryHidden' }).addRow(['不能显示']);
  const second = book.addWorksheet('乙表');
  second.addRow(['型号', '系列', '规格', '额外', '规格']);
  second.addRow(['003', '系列乙', '乙规格1', '扩展', '乙规格2']);
  return book.xlsx.writeBuffer();
}

// A synthetic BIFF8 workbook in a minimal OLE container, with no external fixture.
function legacyFixture() {
  const file = Buffer.alloc(512 * 11);
  file.set(Buffer.from('d0cf11e0a1b11ae1', 'hex'));
  for (const [offset, value] of [[24, 62], [26, 3], [28, 0xfffe], [30, 9], [32, 6]]) file.writeUInt16LE(value, offset);
  file.fill(0xff, 76, 1024);
  for (const [offset, value] of [[44, 1], [48, 1], [56, 4096], [60, -2], [68, -2], [76, 0], [512, -3], [516, -2], [548, -2]]) {
    file.writeInt32LE(value, offset);
  }
  for (let i = 2; i < 9; i++) file.writeInt32LE(i + 1, 512 + 4 * i);
  for (const [start, name, type, index, size] of [[1024, 'Root Entry', 5, -2, 0], [1152, 'Workbook', 2, 2, 4096]]) {
    file.write(name, start, 'utf16le');
    file.writeUInt16LE((name.length + 1) * 2, start + 64);
    file[start + 66] = type;
    file.writeInt32LE(index, start + 116);
    file.writeInt32LE(size, start + 120);
  }
  function record(id, body = Buffer.alloc(0)) {
    const header = Buffer.alloc(4);
    header.writeUInt16LE(id);
    header.writeUInt16LE(body.length, 2);
    return Buffer.concat([header, body]);
  }
  function label(row, col, text) {
    return record(0x204, Buffer.concat([Buffer.from([row, 0, col, 0, 0, 0, text.length, 0, 1]), Buffer.from(text, 'utf16le')]));
  }
  const bof = record(0x809, Buffer.from([0, 6, 5, 0]));
  const sheet = record(0x85, Buffer.from([0, 0, 0, 0, 0, 0, 1, 0, 65]));
  const end = record(10);
  sheet.writeUInt32LE(bof.length + sheet.length + end.length, 4);
  file.set(Buffer.concat([bof, sheet, end, bof, label(0, 0, '产品'), label(0, 1, '规格'),
    label(1, 0, '001'), label(1, 1, '示例'), end]), 1536);
  return file;
}

async function checkText() {
  const csv = '\uFEFF目录\r\n名称,参数,参数,,备注\r\n001,0, 2 ,"多行\r\n有""引号""",\r\n002,A,Ｂ,,,';
  const table = await parseTable({ name: 'demo.CSV', bytes: Buffer.from(csv) });
  assert.equal(table.columns.length, 6);
  assert.equal(table.headerRows.CSV, 2);
  assert.deepEqual(table.rows.map(r => r.id), ['s1r3', 's1r5']);
  assert.equal(table.columns[2].name, '参数（2）');
  assert.equal(table.columns[3].name, '第 4 列');
  assert.equal(table.rows[0].cells.s1c1, '001');
  assert.equal(table.rows[0].cells.s1c3, ' 2 ');
  assert.equal(table.rows[0].cells.s1c4, '多行\r\n有"引号"');
  const gb = await parseTable({ name: 'gb.csv', bytes: Buffer.from('d0cdbac52c420a30312c32', 'hex') });
  assert.equal(gb.columns[0].name, '型号');
  const pasted = await parseTable({ text: '标题行\t占位\n名称\t型号\nA\t0001\n', headerRow: 2 });
  assert.equal(pasted.rows[0].cells.s1c2, '0001');
  assert.equal(toTsv(pasted), '名称\t型号\r\nA\t0001');
  await assert.rejects(parseTable({ text: 'A\tB\n"填错\tB' }), /未闭合/);
  await assert.rejects(parseTable({ text: 'A\tB\n"填错"尾部\tB' }), /多余字符/);
  await assert.rejects(parseTable({ text: 'A\tB\n1\t2', headerRow: 99 }), /表头行/);
  await assert.rejects(parseTable({ text: 'A\t'.repeat(256) + 'B\n1' }), /过大/);
  await assert.rejects(parseTable({ text: 'A\n' + 'a'.repeat(32768) }), /32767/);
  await assert.rejects(parseTable({ name: 'bad.xls', bytes: Buffer.from('bad') }), /XLS/);
  await assert.rejects(parseTable({ name: 'bad.xlsx', bytes: Buffer.from('bad') }));
  await assert.rejects(parseTable({ name: 'doc.docx', bytes: Buffer.from('bad') }), /仅支持/);
  assert.equal((await parseTable({ name: 'old.xls', bytes: legacyFixture() })).rows[0].cells.s1c1, '001');
}

async function checkWorkbook() {
  const args = { name: '测试.xlsx', bytes: await excelFixture() };
  const data = await parseTable(args);
  assert.deepEqual(data.sheets, ['甲表', '乙表']);
  assert.deepEqual(data.sheetNames, ['甲表']);
  assert.equal(data.columns[0].id, 'sourceSheet');
  assert.equal(data.headerRows['甲表'], 2);
  assert.equal(data.rows.length, 2);
  assert.equal(data.rows[0].cells.s1c2, '0003');
  assert.equal(data.rows[0].cells.s1c3, '1,234.56');
  assert.equal(data.rows[0].meta.s1c3.raw, 1234.56);
  assert.equal(data.rows[0].cells.s1c4, '0');
  assert.equal(data.rows[0].cells.s1c10, 'FALSE');
  assert.equal(data.rows[0].cells.s1c6, undefined);
  assert.equal(data.rows[0].cells.s1c7, '2026-10-01');
  assert.equal(data.rows[0].cells.s1c8, '显示文字');
  assert.equal(data.rows[0].cells.s1c9, '12.5%');
  assert.equal(data.rows[1].cells.s1c4, '');
  assert.equal(data.rows[1].cells.s1c8, '两段');
  assert.equal(data.rows[1].cells.s1c1, '');
  assert.equal(data.rows[1].groupCells.s1c1, '系列甲');
  assert.equal(data.rows[0].images.s1c5.mimeType, 'image/png');
  assert.equal(data.warnings.some(w => w.includes('缺少缓存')), true);
  assert.equal((await parseTable({ ...args, fillMerged: false })).rows[1].groupCells.s1c1, '');
  assert.equal((await parseTable({ ...args, sheet: '乙表' })).rows[0].cells.s3c1, '003');
  const both = await parseTable({ ...args, name: 'demo.xlsm', sheets: data.sheets });
  assert.equal(both.rows[2].cells.s1c2, '003');
  assert.equal(both.rows[2].cells.s1c4, '乙规格2');
  assert.equal(both.rows[0].cells.s3c4, '');
  assert.deepEqual(both.columns[2].sources.map(s => s.columnNumber), [2, 1]);
  await assert.rejects(parseTable({ ...args, sheet: '隐藏工作表' }), /隐藏/);
  return data;
}

async function checkTransfer(reference) {
  const uploads = tableTransfers(), bytes = Buffer.from(await excelFixture());
  const name = '合成产品表.xlsm', files = [{name,size:bytes.length}];
  const stream = data => Object.assign(Readable.from([data]),{headers:{'content-length':String(data.length)}});
  try {
    assert.throws(()=>uploads.begin([{name:'../invalid.xlsx',size:2}]),/文件名/);
    assert.throws(()=>uploads.begin([{name,size:1024**3+1}]),/1 GiB/);
    assert.throws(()=>uploads.begin([{name:'legacy.xls',size:25*1024**2}]),/24 MiB/);
    const cancelled = uploads.begin([{name,size:1024**3}]);
    const first = {ticket:cancelled.ticket,index:'0',offset:'0'};
    await uploads.chunk(first,stream(Buffer.alloc(cancelled.chunkBytes)));
    await assert.rejects(uploads.chunk(first,stream(Buffer.alloc(cancelled.chunkBytes))),/顺序/);
    uploads.cancel(cancelled.ticket);
    assert.throws(()=>uploads.take(cancelled.ticket),/结束/);
    const {ticket} = uploads.begin(files);
    const request = {ticket,index:'0',offset:'0'};
    await assert.rejects(uploads.chunk(request,stream(bytes.subarray(2))),/长度/);
    assert.throws(()=>uploads.take(ticket),/完整/);
    await uploads.chunk(request,stream(bytes));
    const input = uploads.take(ticket);
    assert.throws(()=>uploads.take(ticket),/结束/);
    const file = input.files[0];
    const parsed = await parseTable(file);
    assert.equal(parsed.sourceDigest,file.digest);
    assert.deepEqual(parsed.rows.map(r=>r.cells),reference.rows.map(r=>r.cells));
    assert.deepEqual(parsed.rows.map(r=>r.groupCells),reference.rows.map(r=>r.groupCells));
    const photo = parsed.rows[0].images.s1c5;
    assert.ok(!photo.bytes);
    assert.deepEqual(pictureBytes(photo),reference.rows[0].images.s1c5.bytes);
    fs.appendFileSync(file.localPath,Buffer.from('changed'));
    assert.throws(()=>pictureBytes(photo),/变化/);
    input.release();
    assert.ok(!fs.existsSync(path.dirname(file.localPath)));
  } finally { uploads.clear(); }
}

async function checkExports(rootDir, data) {
  const columns = data.columns.filter(c => c.id !== 'sourceSheet');
  const rows = data.rows.map(r => ({ ...r, path: [r.groupCells.s1c1] }));
  const inputs = { rootDir, columns, rows, title: '产品清单' };
  await assert.rejects(exportTable(inputs), { code: 'OUTPUT_PATH_REQUIRED' });
  const outRoot = path.join(rootDir, 'output');
  const options = { ...inputs, outRoot, summary: true, formats: ['xlsx', 'csv'],
    manifest: { sourceHash: 'a'.repeat(64), directory: rootDir, source: '不可导出' } };
  await assert.rejects(exportTable({ ...options, title: '../路径' }));
  await assert.rejects(exportTable({ ...options, subDirPattern: '../失效' }));
  await assert.rejects(exportTable({ ...options, formats: ['html'] }));
  await assert.rejects(exportTable({ ...options, rows: [] }));
  await assert.rejects(exportTable({ ...options, rows: Array(13).fill(rows[0]), compare: true }), /12/);
  await assert.rejects(exportTable({ ...options, rows: Array(101).fill(rows[1]), formats: ['png'] }), /100/);
  await assert.rejects(exportTable({ ...options, rows: [{ ...rows[0], images: { s1c1: { url: 'https://example.invalid' } } }] }), /PNG/);
  await assert.rejects(exportTable({ ...options, beforeWrite: () => { throw new Error('已撤回公开权限'); } }), /撤回/);
  assert.equal(fs.existsSync(outRoot), false);

  const first = await exportTable(options);
  assert.equal(first.files.length, 3);
  const manifest = fs.readFileSync(first.files[2], 'utf8');
  assert.deepEqual(JSON.parse(manifest).rowIds, rows.map(r => r.id));
  assert.equal(JSON.parse(manifest).sourceHash, 'a'.repeat(64));
  assert.doesNotMatch(manifest, /不可导出|甲表|系列甲|directory/);
  const csv = fs.readFileSync(first.files[1], 'utf8');
  assert.ok(csv.startsWith('\uFEFF系列,型号,规格,规格（2）'));
  assert.ok(csv.includes('0003,"1,234.56",0,'));
  assert.doesNotMatch(csv, /公式|甲表|不应出现|https/);
  const book = await new ExcelJS.Workbook().xlsx.readFile(first.files[0]);
  const main = book.worksheets[0];
  assert.equal(main.views[0].state, 'frozen');
  assert.equal(main.views[0].ySplit, 1);
  assert.equal(main.autoFilter, 'A1:I3');
  assert.equal(main.getCell('A1').font.bold, true);
  assert.equal(main.getCell('A1').alignment.wrapText, true);
  assert.equal(main.getCell('A2').border.bottom.style, 'thin');
  assert.ok(main.getColumn(1).width >= 14);
  assert.equal(main.getCell('B2').value, 3);
  assert.equal(main.getCell('B2').numFmt, '0000');
  assert.equal(main.getCell('D2').value, 0);
  assert.equal(main.getCell('D2').formula, undefined);
  assert.equal(main.getCell('F2').value.toISOString(), '2026-10-01T00:00:00.000Z');
  assert.equal(main.getCell('G2').hyperlink, undefined);
  assert.equal(main.getCell('H2').value, 0.125);
  assert.equal(main.getCell('I2').value, false);
  assert.equal(main.getImages().length, 1);
  assert.equal(main.getImages()[0].range.tl.nativeCol, 4);
  assert.equal(book.worksheets[1].getCell('B2').value, 2);
  const compare = { ...options, compare: true, titleColumn: 's1c2', summary: false, manifest: false,
    columns: [columns[0], columns[1], columns[4]], includeImages: false };
  assert.equal(toTsv(compare), '型号\t0003\t002\r\n系列\t系列甲\t\r\n图\t\t');
  assert.ok(toTsv({ ...compare, titleColumn: 's1c6' }).startsWith('系列\t系列甲\t'));
  const second = await exportTable(compare);
  assert.equal(second.outDir, first.outDir + '-2');
  assert.equal(second.files.length, 2);
  const readback = await new ExcelJS.Workbook().xlsx.readFile(second.files[0]);
  assert.equal(readback.worksheets[0].getCell('A1').value, '型号');
  assert.equal(readback.worksheets[0].getCell('B1').value, 3);
  assert.equal(readback.worksheets[0].getImages().length, 0);
  assert.equal(readback.worksheets.length, 1);
  assert.ok(!fs.readFileSync(second.files[1], 'utf8').includes('1,234'));

  const hostile = await parseTable({ text: '=标题\t备注\n@命令\t  +2\n＝恶意\t-20\nA\t"首行\n第二行"' });
  assert.equal(toTsv(hostile), "'=标题\t备注\r\n'@命令\t'  +2\r\n'＝恶意\t-20\r\nA\t\"首行\n第二行\"");
  const safe = await exportTable({ rootDir, outRoot, ...hostile, formats: ['xlsx', 'csv'] });
  assert.ok(fs.readFileSync(safe.files[1], 'utf8').includes("'@命令,'  +2"));
  const safeBook = await new ExcelJS.Workbook().xlsx.readFile(safe.files[0]);
  assert.equal(safeBook.worksheets[0].getCell('A1').value, '=标题');
  assert.equal(safeBook.worksheets[0].getCell('A1').formula, undefined);

  const large = await parseTable({ text: '型号\t参数\n' + '001\t2\n'.repeat(25_000) });
  const streamed = await exportTable({ rootDir, outRoot, ...large });
  const streamedBook = await new ExcelJS.Workbook().xlsx.readFile(streamed.files[0]);
  assert.equal(streamedBook.worksheets[0].getCell('A25001').value, '001');
  assert.equal(streamedBook.worksheets[0].autoFilter, 'A1:B25001');
}

async function checkRender(rootDir, outRoot) {
  const data = await parseTable({ text: '型号\t示意图\t系列\t外观\t尺寸\t适用环境\nDemo-01\t\t示例系列一\t深绿\t160 × 90 mm\t室内\nDemo-02\t\t示例系列二\t银色\t120 × 60 mm\t室内及户外' });
  data.rows[0].images.s1c2 = { bytes: sampleImage(), mimeType: 'image/png' };
  const result = await exportTable({ rootDir, outRoot, title: '示例系列参数一览', compare: true, ...data, formats: ['png', 'pdf'] });
  assert.equal(imageSize(fs.readFileSync(result.files[0])).width, 1920);
  assert.equal(fs.readFileSync(result.files[1]).toString('ascii', 0, 5), '%PDF-');
  console.log('已生成本地验收文件', result.outDir);
}

await checkText();
const data = await checkWorkbook();
await checkTransfer(data);
const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-table-'));
try {
  await checkExports(rootDir, data);
  const output = process.argv.indexOf('--out-root');
  if (output !== -1) await checkRender(rootDir, process.argv[output + 1]);
} finally {
  fs.rmSync(rootDir, { recursive: true, force: true });
}
console.log('智能选表解析与导出测试通过');
