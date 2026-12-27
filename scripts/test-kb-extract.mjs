import assert from 'node:assert/strict';
import { crc32, deflateRawSync } from 'node:zlib';
import { createCanvas } from '@napi-rs/canvas';
import { imageSize } from 'image-size';
import { extractDocument, supportedExtensions } from '../workflows/kb-manager/extract.mjs';

// 文件、扫描页和模型响应均为合成测试数据，整个测试只使用内存。
function office(entries) {
  const files = [];
  const headers = [];
  let offset = 0;
  for (const [name, xml] of Object.entries(entries)) {
    const key = Buffer.from(name);
    const bytes = Buffer.from(xml);
    const compressed = deflateRawSync(bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(bytes), 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(key.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    local.copy(entry, 6, 4);
    entry.writeUInt32LE(offset, 42);
    files.push(local, key, compressed);
    headers.push(entry, key);
    offset += local.length + key.length + compressed.length;
  }
  const index = Buffer.concat(headers);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(headers.length / 2, 8);
  end.writeUInt16LE(headers.length / 2, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, index, end]);
}

// 构造带有效 xref 的 PDF，包含短文字页、扫描页、带页码的扫描页。
function pdf(contents, font = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>') {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + contents.map((_, i) => (5 + i * 2) + ' 0 R').join(' ') + '] /Count ' + contents.length + ' >>',
    font,
    '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length 3 >>\nstream\n\x12\x34\x56\nendstream',
  ];
  for (const content of contents) {
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 80] /Resources << /Font << /F1 3 0 R >> /XObject << /Im0 4 0 R >> >> /Contents ' + (objects.length + 2) + ' 0 R >>');
    objects.push('<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream');
  }
  let data = '%PDF-1.4\n';
  let index = 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
  objects.forEach((body, i) => {
    index += String(data.length).padStart(10, '0') + ' 00000 n \n';
    data += (i + 1) + ' 0 obj\n' + body + '\nendobj\n';
  });
  return Buffer.from(data + index + 'trailer\n<< /Root 1 0 R /Size ' + (objects.length + 1) + ' >>\nstartxref\n' + data.length + '\n%%EOF', 'latin1');
}

const extract = (ext, bytes, vision) => extractDocument('测试资料.' + ext, { bytes, vision });
const text = '示例标题\n保留原文\n\n第二段';
for (const ext of ['md', 'TXT', 'yaml', 'yml']) {
  const { parts } = await extract(ext, Buffer.from('\uFEFF' + text));
  assert.deepEqual(parts, [{ location: '第 1 段', text: '示例标题\n保留原文' }, { location: '第 2 段', text: '第二段' }]);
}
assert.equal((await extract('txt', Buffer.from('\uFEFF中文', 'utf16le'))).parts[0].text, '中文');
assert.equal((await extract('csv', Buffer.from([0xd6, 0xd0, 0xce, 0xc4]))).parts[0].text, '中文');
const csv = await extract('csv', Buffer.from('标题,标题\r\n1,"a,\r\nb""c"\r\n\r\n2,d'));
assert.deepEqual(csv.parts.map(p => p.location), ['第 1 行', '第 2 行', '第 5 行']);
assert.equal(csv.parts[1].text, '1,"a,\r\nb""c"');
assert.equal((await extract('csv', Buffer.from('尺寸,16"'))).parts[0].text, '尺寸,16"');
await assert.rejects(extract('csv', Buffer.from('"bad')), /引号/);
await assert.rejects(extract('txt', Buffer.alloc(3_000_001, 97)), /300 万/);
await assert.rejects(extract('txt', Buffer.alloc(64 * 1024 * 1024 + 1)), /64 MiB/);
await assert.rejects(extract('exe', Buffer.alloc(1)), /不支持/);
assert.ok(supportedExtensions.includes('.pdf') && supportedExtensions.includes('.docx'));

const docx = office({
  'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>文字&amp;</w:t></w:r><w:r><w:t>段落</w:t><w:tab/><w:t>2</w:t></w:r></w:p>' +
    '<w:p/><w:tbl><w:tr><w:tc><w:p><w:r><w:t>表格</w:t><w:br/><w:t>正文</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>',
  'word/comments.xml': '<w:p><w:t>不导入批注</w:t></w:p>',
});
assert.deepEqual((await extract('docx', docx)).parts, [
  { location: '第 1 段', text: '文字&段落\t2' }, { location: '第 3 段', text: '表格\n正文' },
]);
await assert.rejects(extract('docx', office({ 'word/document.xml': '<!DOCTYPE w:document><w:document/>' })), /实体/);
const bomb = Buffer.from(docx);
bomb.writeUInt32LE(33 * 1024 * 1024, bomb.indexOf(Buffer.from('504b0102', 'hex')) + 24);
await assert.rejects(extract('docx', bomb), /过大/);
const book = office({
  'xl/workbook.xml': '<workbook><sheets><sheet name="型号" r:id="r1"/><sheet name="说明" r:id="r2"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="r1" Target="worksheets/a.xml"/><Relationship Id="r2" Target="/xl/worksheets/b.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><t>样机</t></si></sst>',
  'xl/worksheets/a.xml': '<sheetData><row r="1"/><row r="5"><c r="A5" t="s"><v>0</v></c><c r="C5"><v>256</v></c></row></sheetData>',
  'xl/worksheets/b.xml': '<sheetData><row r="8"><c t="inlineStr"><is><t>产品说明</t></is></c></row></sheetData>',
});
for (const ext of ['xlsx', 'xlsm']) assert.deepEqual((await extract(ext, book)).parts, [
  { location: '型号 · 第 5 行', text: '样机\t\t256' }, { location: '说明 · 第 8 行', text: '产品说明' },
]);

const calls = [];
async function vision({ bytes, mimeType, location }) {
  assert.equal(mimeType, 'image/jpeg');
  assert.ok(Buffer.isBuffer(bytes) && bytes.length < 8 * 1024 * 1024);
  const { width, height } = imageSize(bytes);
  assert.ok(width <= 2048 && height <= 2048);
  calls.push(location);
  return '测试视觉结果';
}
const canvas = createCanvas(2500, 12);
for (const ext of ['jpeg', 'webp', 'png']) {
  const picture = await canvas.encode(ext);
  const metadata = await extract(ext, picture);
  assert.equal(metadata.width, 2500);
  assert.equal(metadata.height, 12);
  assert.ok(metadata.parts[0].text.includes('测试资料.' + ext));
  assert.match(metadata.warnings[0], /待识别/);
  const result = await extract(ext, picture, vision);
  assert.equal(result.parts[1]?.text, '测试视觉结果', result.warnings.join());
}
assert.deepEqual(calls.splice(0), ['原图', '原图', '原图']);
await assert.rejects(extract('jpg', Buffer.from('invalid')), /图片/);
const cjkFont = '<< /Type /Font /Subtype /Type0 /Encoding /UniGB-UCS2-H /BaseFont /STSong-Light ' +
  '/DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light ' +
  '/CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> >>] >>';
const cjk = await extract('pdf', pdf(['BT /F1 10 Tf 10 24 Td <4e2d6587> Tj ET'], cjkFont));
assert.equal(cjk.parts[0].text, '中文');
const image = 'q 120 0 0 80 0 0 cm /Im0 Do Q';
const title = 'BT /F1 10 Tf 10 24 Td (Example) Tj ET';
const mixed = pdf([title, image, image + '\n' + title]);
const local = await extract('pdf', mixed);
assert.deepEqual(local.parts, [
  { location: '第 1 页', text: 'Example' }, { location: '第 3 页', text: 'Example' },
]);
assert.equal(local.warnings.length, 2);
const recognized = await extract('pdf', mixed, vision);
assert.deepEqual(calls.splice(0), ['第 2 页', '第 3 页'], recognized.warnings.join());
assert.equal(recognized.parts[1].location, '第 2 页 · 视觉识别');
assert.equal(recognized.parts[2].text, 'Example');
const failed = await extract('pdf', mixed, async () => { throw new Error('private'); });
assert.deepEqual(failed.parts, local.parts);
assert.doesNotMatch(failed.warnings.join(), /private/);
const capped = await extract('pdf', pdf(Array(21).fill(image)), vision);
assert.equal(calls.length, 20);
assert.match(capped.warnings[0], /第 21 页待识别/);
await assert.rejects(extract('pdf', Buffer.from('bad pdf')), /PDF/);
console.log('✓ 知识库本地解析、原文定位、图片尺寸、扫描页识别、失败保留与容量限制通过');
