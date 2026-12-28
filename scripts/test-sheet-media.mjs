import assert from 'node:assert/strict';
import { crc32, deflateRawSync } from 'node:zlib';
import { createCanvas } from '@napi-rs/canvas';
import ExcelJS from 'exceljs';
import { readMediaSheet } from '../workflows/pdp-generator/sheet-media.mjs';

// All pictures, worksheets and test packages are synthetic in-memory fixtures.
const png = createCanvas(48,20).toBuffer('image/png');
const jpg = createCanvas(32,16).toBuffer('image/jpeg');
const wb = new ExcelJS.Workbook();
const first = wb.addWorksheet('内部记录',{state:'veryHidden'});
first.addRow(['不得读取']);
const ws = wb.addWorksheet('桌面音箱');
const two = wb.addWorksheet('第二张');
const image = wb.addImage({buffer:png,extension:'png'});
const another = wb.addImage({buffer:jpg,extension:'jpeg'});
ws.addRow(['产品图','型号','成本','效率','描述','数量']);
ws.getCell('B3').value = 7;
ws.getCell('B3').numFmt = '0000';
ws.getCell('D3').value = 0.937;
ws.getCell('D3').numFmt = '0.0%';
ws.getCell('C3').value = '保密';
ws.getCell('E3').value = {richText:[{text:'桌面'},{text:'音箱'}]};
ws.getCell('F3').value = {formula:'1+1', result:2};
ws.getCell('B4').value = '隐藏';
ws.getRow(4).hidden = true;
ws.getColumn(3).hidden = true;
ws.getCell('B6').value = 'X-006';
ws.addImage(another,'A6:A6');
ws.addImage(image,{tl:{row:2.05,col:0.03},ext:{width:580,height:240}});
// Give each drawing its own ExcelJS media id. Reusing an id can make
// the writer emit a reference to a different picture in the same drawing.
ws.addImage(wb.addImage({buffer:png,extension:'png'}),'A4:A4');
ws.addImage(wb.addImage({buffer:jpg,extension:'jpeg'}),'C3:C3');
ws.addImage(wb.addImage({buffer:jpg,extension:'jpeg'}),'G3:G3');
two.getCell('B8').value='其他型号';
two.addImage(image,'B8:C9');
const bytes = await wb.xlsx.writeBuffer();
const result = readMediaSheet(bytes);
assert.deepEqual(result.sheets,['桌面音箱','第二张']);
assert.equal(result.sheet,'桌面音箱');
assert.deepEqual(result.rows,[
  {row:1,cells:['产品图','型号','','效率','描述','数量']},
  {row:3,cells:['','0007','','93.7%','桌面音箱','2']},
  {row:6,cells:['','X-006']},
]);
assert.deepEqual(result.images.map(i=>[i.row,i.column,i.ext,i.width,i.height]),[
  [3,1,'png',48,20],[3,7,'jpg',32,16],[6,1,'jpg',32,16],
]);
assert.ok(result.images[0].bytes.equals(png));
assert.ok(result.images[1].bytes.equals(jpg));
assert.match(result.warnings.join(' '),/隐藏.*公式/);
assert.throws(()=>readMediaSheet(bytes,'内部记录'),/隐藏/);
assert.throws(()=>readMediaSheet(bytes,'没有'),/不存在/);
const other = readMediaSheet(bytes,'第二张');
assert.deepEqual(other.rows,[{row:8,cells:['','其他型号']}]);
assert.deepEqual(other.images.map(i=>[i.row,i.column]),[[8,2]]);

// ExcelJS does not write WPS cell images or Excel 365 rich metadata.
function pack(parts) {
  const local = [], central = [];
  let offset = 0;
  for (const [part,value] of Object.entries(parts)) {
    const name = Buffer.from(part), bytes = Buffer.from(value), raw = deflateRawSync(bytes);
    const header = Buffer.alloc(30), record = Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(8,8);
    header.writeUInt32LE(crc32(bytes),14);
    header.writeUInt32LE(raw.length,18);
    header.writeUInt32LE(bytes.length,22);
    header.writeUInt16LE(name.length,26);
    record.writeUInt32LE(0x02014b50);
    header.copy(record,6,4);
    record.writeUInt32LE(offset,42);
    local.push(header,name,raw);
    central.push(record,name);
    offset += header.length + name.length + raw.length;
  }
  const end = Buffer.alloc(22);
  const index = Buffer.concat(central);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(central.length/2,8);
  end.writeUInt16LE(central.length/2,10);
  end.writeUInt32LE(index.length,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,index,end]);
}

const sheet = 'xl/worksheets/sheet1.xml';
const parts = {
  [sheet]:'<worksheet><sheetData><row r="4"/><row r="6"><c r="A6" t="str"><v>甲</v></c>' +
    '<c r="B6" t="str"><f>_xlfn.DISPIMG(&quot;ID_sample&quot;,1)</f><v>#VALUE!</v></c>' +
    '<c r="C6" vm="2" t="e"><v>#VALUE!</v></c>' +
    '<c r="D6"><f>_xlfn.IMAGE("https://invalid.example/a.png")</f></c>' +
    '<c r="F6" t="str"><v>=DISPIMG("external",1)</v></c></row></sheetData></worksheet>',
  'xl/media/pictureA.png':png,
  'xl/media/pictureB.jpeg':jpg,
  'xl/cellimages.xml':'<etc:cellImages><etc:cellImage><xdr:pic><xdr:cNvPr name="ID_sample"/><a:blip r:embed="pic"/></xdr:pic></etc:cellImage>' +
    '<etc:cellImage><xdr:pic><xdr:cNvPr name="external"/><a:blip r:embed="external"/></xdr:pic></etc:cellImage></etc:cellImages>',
  'xl/_rels/cellimages.xml.rels':'<Relationships><Relationship Id="pic" Target="media/pictureA.png"/>' +
    '<Relationship Id="external" TargetMode="External" Target="media/pictureB.jpeg"/></Relationships>',
  'xl/metadata.xml':'<metadata><metadataTypes><metadataType name="XLRICHVALUE"/></metadataTypes>' +
    '<futureMetadata name="XLRICHVALUE"><bk><xlrd:rvb i="1"/></bk><bk><xlrd:rvb i="0"/></bk></futureMetadata>' +
    '<valueMetadata><bk><rc t="1" v="1"/></bk><bk><rc t="1" v="0"/></bk></valueMetadata></metadata>',
  'xl/richData/rdRichValue.xml':'<rvData><rv s="0"><v>8</v><v>1</v></rv><rv s="0"><v>8</v><v>0</v></rv></rvData>',
  'xl/richData/rdRichValueStructure.xml':'<rvStructures><s t="_localImage"><k n="CalcOrigin"/><k n="_rvRel:LocalImageIdentifier"/></s></rvStructures>',
  'xl/richData/richValueRel.xml':'<richValueRels><rel r:id="B"/><rel r:id="A"/></richValueRels>',
  'xl/richData/_rels/richValueRel.xml.rels':'<Relationships><Relationship Id="A" Target="/xl/media/pictureA.png"/>' +
    '<Relationship Id="B" Target="../media/pictureB.jpeg"/></Relationships>',
};
const embedded = readMediaSheet(pack(parts));
assert.deepEqual(embedded.images.map(i=>[i.row,i.column,i.ext]),[[6,2,'png'],[6,3,'jpg']]);
assert.deepEqual(embedded.rows,[{row:6,cells:['甲']}]);
assert.match(embedded.warnings.join(' '),/外部链接/);
assert.ok(!JSON.stringify(embedded).includes('invalid.example'));
assert.equal(readMediaSheet(pack({...parts,'xl/media/pictureA.png':'<svg/>'})).images.length,1);
assert.throws(()=>readMediaSheet(pack({[sheet]:'<!DOCTYPE worksheet>'})),/外部实体/);
assert.throws(()=>readMediaSheet(pack({[sheet]:'<row r="2"><c r="A3"/></row>'})),/行号/);
assert.throws(()=>readMediaSheet(pack({...parts,'xl/media/../other':'ignored'})),/异常/);
assert.throws(()=>readMediaSheet(Buffer.from('error')),/Excel/);
const single = {
  [sheet]:'<x:worksheet><x:sheetData><x:row><x:c r="B6" t="s"><x:v>1</x:v></x:c><x:c r="C6" t="b"/></x:row></x:sheetData></x:worksheet>',
  'xl/sharedStrings.xml':'<sst><si/><si><t>名称</t></si></sst>',
  'xl/workbook.xml':'<workbook><sheets><sheet name="单品" alt:id="abc"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="abc" Target="worksheets/sheet1.xml"/></Relationships>',
};
assert.deepEqual(readMediaSheet(pack(single)).rows,[{row:6,cells:['','名称']}]);
single['xl/_rels/workbook.xml.rels'] = '<Relationships><Relationship Id="abc" TargetMode="External" Target="worksheets/sheet1.xml"/></Relationships>';
assert.throws(()=>readMediaSheet(pack(single)),/不支持/);
const corrupt = pack(parts);
corrupt.writeUInt32LE(0,corrupt.indexOf(Buffer.from('504b0102','hex'))+16);
assert.throws(()=>readMediaSheet(corrupt),/校验失败/);
const large = pack(parts);
large.writeUInt32LE(32 * 1024 * 1024 + 1,large.indexOf(Buffer.from('504b0102','hex'))+24);
assert.throws(()=>readMediaSheet(large),/过大/);
console.log('✓ Excel 表内图片与单元格测试通过，覆盖浮图、WPS DISPIMG、Excel 365 图片、跨表隔离、隐藏内容和异常归档。');
