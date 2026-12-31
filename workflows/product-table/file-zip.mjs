import fs from 'node:fs';
import path from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';

const MiB = 1024 ** 2;
const invalid = 'Excel 压缩目录异常或文件不完整，请重新另存为 XLSX。';
const mismatch = 'Excel 压缩条目与目录不一致，请检查原文件。';
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function check(ok, message = invalid) {
  if (!ok) throw new Error(message);
}

function decode(bytes) {
  try { return utf8.decode(bytes); }
  catch { throw new Error('Excel 内部编码不支持，请重新另存为 XLSX。'); }
}

// ZIP32 only. Read the end record and central directory once. Local records,
// including image bytes, are never read until their part is actually requested.
function directory(read, length) {
  check(length >= 22);
  let start = length - 22;
  let tail = read(start, 22);
  // Ordinary workbooks have no ZIP comment. Avoid even a 64 KiB read of
  // unrelated data in that case, especially when the archive itself is small.
  if (tail.readUInt32LE(0) !== 0x06054b50 || tail.readUInt16LE(20) !== 0) {
    start = Math.max(0, start - 65535);
    tail = read(start, length - start);
  }
  let end = tail.length - 22;
  while (end >= 0 && (tail.readUInt32LE(end) !== 0x06054b50 ||
    end + 22 + tail.readUInt16LE(end + 20) !== tail.length)) end--;
  check(end >= 0, '找不到 Excel 压缩目录，请选择完整、未加密的 XLSX 或 XLSM。');
  const count = tail.readUInt16LE(end + 10);
  const size = tail.readUInt32LE(end + 12);
  const offset = tail.readUInt32LE(end + 16);
  check(!tail.readUInt32LE(end + 4) && tail.readUInt16LE(end + 8) === count &&
    count < 65535 && size !== 0xffffffff && offset !== 0xffffffff, '不支持分卷或 ZIP64 格式的 Excel。');
  check(count > 0 && size <= 16 * MiB && size >= count * 47 && offset + size === start + end);
  const data = read(offset, size);
  const entries = new Map(), names = new Set();
  let p = 0;
  for (let i = 0; i < count; i++) {
    check(p + 46 <= size && data.readUInt32LE(p) === 0x02014b50);
    const nameLen = data.readUInt16LE(p + 28);
    const next = p + 46 + nameLen + data.readUInt16LE(p + 30) + data.readUInt16LE(p + 32);
    check(nameLen && nameLen <= 1024 && next <= size && data.readUInt16LE(p + 34) === 0);
    const name = decode(data.subarray(p + 46, p + 46 + nameLen));
    const key = name.normalize('NFC').toLowerCase();
    const attr = data.readUInt32LE(p + 38);
    check(!names.has(key) && !/[:\\\x00-\x1f\x7f]/.test(name) &&
      name.replace(/\/$/, '').split('/').every(part => part && part !== '..' && part !== '.') &&
      (attr >>> 28) !== 10 && !(attr & 0x400), 'Excel 含重复、链接或异常的内部路径。');
    names.add(key);
    const entry = {
      nameLen, flags: data.readUInt16LE(p + 8), method: data.readUInt16LE(p + 10),
      crc: data.readUInt32LE(p + 16), compSize: data.readUInt32LE(p + 20),
      size: data.readUInt32LE(p + 24), localOffset: data.readUInt32LE(p + 42),
    };
    check(!(entry.flags & ~0x080e) && [0, 8].includes(entry.method) && entry.size !== 0xffffffff,
      '不支持加密、ZIP64 或特殊压缩格式的 Excel。');
    check(entry.method !== 0 || entry.compSize === entry.size);
    entries.set(name, entry);
    p = next;
  }
  check(p === size);
  // Directory order need not match disk order. Never read past another member.
  const ordered = [...entries.values()].sort((a, b) => a.localOffset - b.localOffset);
  for (const [i, entry] of ordered.entries()) {
    entry.end = ordered[i + 1]?.localOffset ?? offset;
    const minimum = 30 + entry.nameLen + entry.compSize + (entry.flags & 8 ? 12 : 0);
    check(entry.localOffset + minimum <= entry.end);
    Object.freeze(entry);
  }
  return entries;
}

function dataOffset(read, name, entry) {
  const { localOffset, method, flags, crc, compSize, size, nameLen, end } = entry;
  const header = read(localOffset, 30 + nameLen);
  check(header.readUInt32LE(0) === 0x04034b50 && header.readUInt16LE(6) === flags &&
    header.readUInt16LE(8) === method && header.readUInt16LE(26) === nameLen &&
    decode(header.subarray(30)) === name, mismatch);
  const start = localOffset + header.length + header.readUInt16LE(28);
  const stop = start + compSize;
  const descriptor = !!(flags & 8);
  check(stop + (descriptor ? 12 : 0) <= end, mismatch);
  for (const [i, value] of [crc, compSize, size].entries()) {
    const local = header.readUInt32LE(14 + i * 4);
    check(local === value || (descriptor && local === 0), mismatch);
  }
  if (descriptor) {
    const data = read(stop, Math.min(16, end - stop));
    const matches = p => data.readUInt32LE(p) === crc && data.readUInt32LE(p + 4) === compSize &&
      data.readUInt32LE(p + 8) === size;
    check(matches(0) || (data.length === 16 && data.readUInt32LE(0) === 0x08074b50 && matches(4)), mismatch);
  }
  return start;
}

function openReader(file) {
  check(typeof file === 'string' && path.isAbsolute(file) && !/^[\\/]{2}/.test(file) &&
    !file.includes('\0'), '请选择本机 Excel 文件。');
  let fd;
  function close() {
    if (fd !== undefined) {
      fs.closeSync(fd);
      fd = undefined;
    }
  }
  function read(offset, size) {
    check(fd !== undefined, 'Excel 文件已关闭，请重新导入。');
    const data = Buffer.allocUnsafe(size);
    let pos = 0;
    while (pos < size) {
      let n;
      try { n = fs.readSync(fd, data, pos, size - pos, offset + pos); }
      catch { throw new Error('读取 Excel 文件失败，请检查文件和读取权限。'); }
      check(n, 'Excel 文件已变化或读取不完整，请重新导入。');
      pos += n;
    }
    return data;
  }
  try {
    const info = fs.lstatSync(file);
    check(info.isFile() && info.size <= 1024 * MiB, '请选择不超过 1 GiB 的本机普通文件。');
    fd = fs.openSync(file, 'r');
    const stat = fs.fstatSync(fd);
    check(stat.isFile() && stat.size === info.size && stat.dev === info.dev && stat.ino === info.ino,
      'Excel 文件已变化，请重新导入。');
    return { length: stat.size, read, close };
  } catch (err) {
    close();
    if (err.code) throw new Error('无法打开本机 Excel 文件，请检查路径和读取权限。');
    throw err;
  }
}

function member({ length, read }, name, entry, maxBytes = 32 * MiB) {
  const { method, compSize, size, crc, flags, nameLen, localOffset, end } = entry;
  check([method, compSize, size, crc, flags, nameLen, localOffset, end].every(n => Number.isSafeInteger(n) && n >= 0)
    && [0, 8].includes(method) && !(flags & ~0x080e) && nameLen <= 1024 && end <= length
    && localOffset + 30 + nameLen + compSize <= end, mismatch);
  check(Number.isSafeInteger(maxBytes) && maxBytes >= 0 && maxBytes <= 128 * MiB &&
    size <= maxBytes && compSize <= maxBytes + MiB, 'Excel 工作表或图片过大，请分批导入。');
  let data = read(dataOffset(read, name, entry), compSize);
  if (method === 8) {
    try {
      const { buffer, engine } = inflateRawSync(data, { info: true, maxOutputLength: Math.max(1, size) });
      check(engine.bytesWritten === compSize);
      data = buffer;
    } catch { throw new Error('Excel 解压失败或长度异常，请重新保存。'); }
  }
  check(data.length === size && crc32(data) === crc, 'Excel 压缩条目校验失败，请重新保存。');
  return data;
}

// Only pass metadata retained by the parser, never from client requests. A
// fresh handle avoids pinning the user's workbook while the table is open.
export function readZipMember(file, name, entry, maxBytes) {
  const reader = openReader(file);
  try { return member(reader, name, entry, maxBytes); }
  finally { reader.close(); }
}

export function openFileZip(file) {
  const reader = openReader(file);
  try {
    const entries = directory(reader.read, reader.length);
    function getBytes(name, maxBytes) {
      const entry = entries.get(name);
      return entry ? member(reader, name, entry, maxBytes) : null;
    }
    function getText(name, maxBytes) {
      const data = getBytes(name, maxBytes);
      return data === null ? null : decode(data);
    }
    return { entries, getBytes, getText, close: reader.close };
  } catch (err) {
    reader.close();
    throw err;
  }
}
