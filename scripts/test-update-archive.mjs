import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { readReleaseArchive, validateReleasePaths } from '../core/update-archive.mjs';

// 内存中构造含中文名的发行包，测试机无需安装 Git，也无需下载历史版本。
const version = '2.3.0';
const prefix = 'product-marketing-workbench-' + version + '/';
function archive(...entries) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const item of entries) {
    const { name, attrs, size, method = 0, flags = 0x800 } = typeof item === 'string' ? { name: item } : item;
    const path = Buffer.from(prefix + name);
    const directory = name.endsWith('/') || name === '';
    const content = Buffer.from(directory ? '' : '123456789');
    const raw = method === 8 ? deflateRawSync(content) : content;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(10, 4);
    header.writeUInt16LE(flags, 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt32LE(directory ? 0 : 0xcbf43926, 14);
    header.writeUInt32LE(raw.length, 18);
    header.writeUInt32LE(size ?? content.length, 22);
    header.writeUInt16LE(path.length, 26);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50);
    header.copy(record, 6, 4);
    record.writeUInt32LE(attrs ?? (directory ? 16 : 0), 38);
    record.writeUInt32LE(offset, 42);
    local.push(header, path, raw);
    central.push(record, path);
    offset += header.length + path.length + raw.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  const index = Buffer.concat(central);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, index, end]);
}

const zip = archive('', 'core/', 'core/test.mjs', { name: '工作台.bat', method: 8 });
const files = readReleaseArchive(zip, version);
assert.deepEqual([...files.keys()], ['core/test.mjs', '工作台.bat']);
validateReleasePaths([...files.keys(), '.release-files.json']);
assert.throws(() => validateReleasePaths(['../file']), /路径/);
assert.throws(() => validateReleasePaths(['core/main.mjs', 'CORE/main.mjs']), /冲突/);
assert.throws(() => validateReleasePaths(['a/', 'b']), /路径/);
assert.throws(() => validateReleasePaths(['a', null]), /路径/);
for (const bytes of files.values()) assert.deepEqual(bytes, Buffer.from('123456789'));
assert.throws(() => readReleaseArchive(zip, '2.1.0'), /版本/);
assert.throws(() => readReleaseArchive(zip.subarray(0, -1), version), /更新包/);

for (const name of [
  '../file', './file', 'core/../file', '..\\file', '/file', 'a//b', 'C:/file', 'a:b', 'dir./file',
  'a /file', 'aux.txt', 'con', 'prn', 'nUL.mjs', 'Lpt1.bat', 'COM9/a', 'COM¹.txt', 'foo~1',
  '.Git/config', 'a\0b', 'a'.repeat(241)
]) assert.throws(() => readReleaseArchive(archive(name), version), /路径/);
for (const entries of [
  ['a', 'a'], ['a', 'A'], ['a/', 'a/'], ['a/', 'a'], ['a', 'a/b'], ['a/b', 'a'], ['a/b', 'A/c']
]) assert.throws(() => readReleaseArchive(archive(...entries), version), /冲突/);

for (const options of [
  { attrs: 0xa1ff0000 }, { attrs: 0x400 }, { flags: 1 }, { method: 9 },
  { size: 9 * 1024 * 1024 }, { size: 2, method: 8 }, { size: 1 }
]) assert.throws(() => readReleaseArchive(archive({ name: 'file', ...options }), version), /更新包/);

const mismatch = archive('file');
mismatch[30 + prefix.length] ^= 1;
assert.throws(() => readReleaseArchive(mismatch, version), /更新包/);
const corrupted = archive('file');
corrupted[30 + prefix.length + 4] ^= 1;
assert.throws(() => readReleaseArchive(corrupted, version), /校验失败/);
console.log('✓ 发行包读取、路径与链接拦截、大小限制和文件校验通过');
