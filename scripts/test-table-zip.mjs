import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import { requireOutputRoot } from '../core/config.mjs';
import { openFileZip, readZipMember } from '../workflows/product-table/file-zip.mjs';

// Synthetic records let us vary directory and local metadata independently.
function pack(parts) {
  const records = [], index = [];
  let pos = 0;
  for (const { name, data = 'x', method = 0, descriptor = 0 } of parts) {
    const bytes = Buffer.from(data), file = Buffer.from(name);
    const compressed = method === 8 ? deflateRawSync(bytes) : bytes;
    const local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(descriptor ? 8 : 0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(bytes), 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(file.length, 26);
    central.writeUInt32LE(0x02014b50);
    local.copy(central, 6, 4);
    central.writeUInt32LE(pos, 42);
    records.push(local, file, compressed);
    if (descriptor) {
      const trailer = Buffer.alloc(descriptor);
      if (descriptor === 16) trailer.writeUInt32LE(0x08074b50);
      local.copy(trailer, descriptor - 12, 14, 26);
      local.fill(0, 14, 26);
      records.push(trailer);
    }
    pos += 30 + file.length + compressed.length + descriptor;
    index.push(central, file);
  }
  const directory = Buffer.concat(index), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(pos, 16);
  return Buffer.concat([...records, directory, end]);
}

const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmw-index-'));
const file = path.join(requireOutputRoot({ rootDir, outRootOverride: rootDir }), 'test.xlsx');
const sheet = 'xl/worksheets/sheet1.xml';
function inspect(bytes, test) {
  fs.writeFileSync(file, bytes);
  const zip = openFileZip(file);
  try { test(zip); }
  finally { zip.close(); }
}
try {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('例表').addRow(['示例型号', 7]);
  inspect(await wb.xlsx.writeBuffer(), zip => {
    assert.match(zip.getText(sheet), /<worksheet\b/);
    assert.match(zip.getText('xl/sharedStrings.xml'), /示例型号/);
    assert.equal(zip.getText('missing'), null);
    assert.equal(zip.getBytes('missing'), null);
    assert.throws(() => zip.getBytes(sheet, 8), /过大/);
    zip.close();
    assert.throws(() => zip.getText(sheet), /关闭/);
  });

  // More than ten thousand entries. A lookup from retained metadata should
  // only read this member, without traversing the central directory again.
  const parts = Array.from({ length: 10001 }, (_, i) => ({ name: 'xl/media/' + i + '.png' }));
  parts.push({ name: sheet, data: '示例', method: 8, descriptor: 16 });
  const bytes = pack(parts);
  let meta;
  inspect(bytes, zip => {
    assert.equal(zip.entries.size, parts.length);
    assert.equal(zip.getText(sheet), '示例');
    meta = structuredClone(zip.entries.get(sheet));
  });
  const read = fs.readSync;
  let total = 0;
  try {
    fs.readSync = (...args) => { const n = read(...args); total += n; return n; };
    assert.equal(readZipMember(file, sheet, meta).toString(), '示例');
    assert.ok(total < 256);
  } finally { fs.readSync = read; }
  assert.throws(() => readZipMember(file, 'other', meta), /不一致/);
  assert.throws(() => readZipMember(file, sheet, meta, 2), /过大/);
  assert.throws(() => readZipMember(file, sheet, { ...meta, end: bytes.length + 1 }), /不一致/);
  inspect(pack([{ name: sheet, descriptor: 12 }]), zip => assert.equal(zip.getText(sheet), 'x'));

  for (const name of ['..', '/xl/sheet', 'xl/../a', 'C:/a', 'xl\\a', 'xl//a', sheet, sheet.toUpperCase()]) {
    assert.throws(() => inspect(pack([{ name: sheet }, { name }]), () => {}), /路径/);
  }
  const single = pack([{ name: sheet }]);
  const comment = Buffer.alloc(65535);
  comment.writeUInt32LE(0x06054b50, 2026);
  const annotated = Buffer.concat([single, comment]);
  annotated.writeUInt16LE(comment.length, single.length - 2);
  inspect(annotated, zip => assert.equal(zip.getText(sheet), 'x'));
  const cd = single.readUInt32LE(single.length - 6);
  function corrupted(field, pattern) {
    const copy = Buffer.from(single);
    copy[field] ^= 1;
    assert.throws(() => inspect(copy, zip => zip.getText(sheet)), pattern);
  }
  corrupted(6, /不一致/);
  corrupted(28, /不一致/);
  corrupted(30 + sheet.length, /校验/);
  corrupted(cd + 8, /加密/);
  corrupted(cd + 42, /异常/);
  corrupted(single.length - 18, /分卷/);
  assert.throws(() => inspect(single.subarray(0, cd), () => {}), /目录/);
  const bomb = pack([{ name: sheet, data: Buffer.alloc(128 * 1024), method: 8 }]);
  bomb.writeUInt32LE(1, 22);
  bomb.writeUInt32LE(1, bomb.readUInt32LE(bomb.length - 6) + 24);
  assert.throws(() => inspect(bomb, zip => zip.getText(sheet)), /解压/);
  assert.throws(() => openFileZip('relative.xlsx'), /本机/);
  assert.throws(() => openFileZip(rootDir), /普通文件/);
  console.log('✓ 大表目录与按需读取通过，覆盖万项索引、延迟读图、流式描述符、边界与完整性检查。');
} finally {
  fs.rmSync(file, { force: true });
  fs.rmdirSync(rootDir);
}
