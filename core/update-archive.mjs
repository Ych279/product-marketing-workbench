import { inflateRawSync } from 'node:zlib';

const MiB = 1024 * 1024;
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  return n;
});

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = crcTable[(value ^ byte) & 255] ^ (value >>> 8);
  return (~value) >>> 0;
}

function check(ok, reason = '文件损坏或格式不受支持') {
  if (!ok) throw new Error('无法读取更新包，' + reason);
}

// Windows 文件名不区分大小写。只允许发行文件使用的字符，排除盘符、数据流和短文件名别名。
function registerPath(names, relative, directory) {
  check(typeof relative === 'string', '文件路径无效');
  const parts = relative.split('/');
  check(relative.length <= 240, '文件路径过长');
  let key = '';
  for (const [i, part] of parts.entries()) {
    check(/^[a-zA-Z0-9._\-\p{Script=Han}]+$/u.test(part) && !part.endsWith('.') &&
      !/^(?:\.git$|(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$))/i.test(part), '文件路径不安全');
    key += '/' + part.toLowerCase();
    const last = i === parts.length - 1;
    const previous = names.get(key);
    if (previous) {
      check(previous.part === part && previous.directory && (!last || (directory && !previous.explicit)),
        '文件路径重复或冲突');
    }
    names.set(key, { part, directory: !last || directory, explicit: last || previous?.explicit });
  }
}

export function validateReleasePaths(paths) {
  const names = new Map();
  for (const relative of paths) registerPath(names, relative, false);
}

// 只读取 git archive 生成的单卷 ZIP，先由下载模块验证整个安装包的 SHA-256。
// 这里不调用外部解压工具，也不把归档中的路径直接写到文件系统。
export function readReleaseArchive(buffer, version) {
  check(Buffer.isBuffer(buffer) && buffer.length >= 22 && buffer.length <= 32 * MiB);
  check(/^\d+\.\d+\.\d+$/.test(version), '版本号无效');
  const prefix = 'product-marketing-workbench-' + version + '/';
  const end = buffer.lastIndexOf(Buffer.from('504b0506', 'hex'));
  check(end >= 0 && end + 22 <= buffer.length && end + 22 + buffer.readUInt16LE(end + 20) === buffer.length);
  const count = buffer.readUInt16LE(end + 10);
  const start = buffer.readUInt32LE(end + 16);
  check(buffer.readUInt32LE(end + 4) === 0 && count === buffer.readUInt16LE(end + 8) &&
    count <= 4096 && start + buffer.readUInt32LE(end + 12) === end);

  const names = new Map();
  const files = new Map();
  let pos = start;
  let local = 0;
  let total = 0;
  for (let index = 0; index < count; index++) {
    check(pos + 46 <= end && buffer.readUInt32LE(pos) === 0x02014b50);
    const flags = buffer.readUInt16LE(pos + 8);
    const method = buffer.readUInt16LE(pos + 10);
    const crc = buffer.readUInt32LE(pos + 16);
    const compressed = buffer.readUInt32LE(pos + 20);
    const size = buffer.readUInt32LE(pos + 24);
    const length = buffer.readUInt16LE(pos + 28);
    const next = pos + 46 + length + buffer.readUInt16LE(pos + 30) + buffer.readUInt16LE(pos + 32);
    const attrs = buffer.readUInt32LE(pos + 38);
    check(next <= end && length <= 1024 && buffer.readUInt16LE(pos + 34) === 0);
    check((flags === 0 || flags === 0x800) && (method === 0 || method === 8));
    total += size;
    check(size <= 8 * MiB && total <= 64 * MiB, '解压后文件过大');

    // Git 按索引顺序连续存放条目。核对本地头中的名称、标志、压缩方式、CRC 与长度。
    check(local === buffer.readUInt32LE(pos + 42) && local + 30 <= start && buffer.readUInt32LE(local) === 0x04034b50);
    const data = local + 30 + length + buffer.readUInt16LE(local + 28);
    check(data + compressed <= start && buffer.subarray(local + 4, local + 28).equals(buffer.subarray(pos + 6, pos + 30)));
    const rawName = buffer.subarray(pos + 46, pos + 46 + length);
    check(rawName.equals(buffer.subarray(local + 30, local + 30 + length)));
    const name = rawName.toString('utf8');
    check(name.startsWith(prefix), '目录与发布版本不符');
    const directory = name.endsWith('/');
    const type = attrs >>> 28;
    check((type === 0 || type === (directory ? 4 : 8)) && !(attrs & 0x400) &&
      Boolean(attrs & 0x10) === directory, '不支持链接或特殊文件');
    const relative = name.slice(prefix.length, directory ? -1 : undefined);
    if (name === prefix) check(index === 0);
    else registerPath(names, relative, directory);

    if (directory) {
      check(!size && !compressed && !method && !crc);
    } else {
      const raw = buffer.subarray(data, data + compressed);
      let bytes = raw;
      if (method === 8) {
        try {
          bytes = inflateRawSync(raw, { maxOutputLength: Math.max(1, size) });
        } catch {
          throw new Error('无法解压更新包，请重新下载。');
        }
      }
      check(bytes.length === size && crc32(bytes) === crc, '文件校验失败');
      files.set(relative, bytes);
    }
    local = data + compressed;
    pos = next;
  }
  check(local === start && pos === end && files.size > 0);
  return files;
}
