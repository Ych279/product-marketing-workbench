import { deflateRawSync, crc32 } from 'node:zlib';

export function testArchive(version, ...entries) {
  const prefix = 'product-marketing-workbench-' + version + '/';
  const local = [];
  const central = [];
  let offset = 0;
  for (const item of entries) {
    const { name, attrs, size, method = 0, flags = 0x800 } = typeof item === 'string' ? { name: item } : item;
    const path = Buffer.from(prefix + name);
    const directory = name.endsWith('/') || name === '';
    const content = Buffer.from(directory ? '' : (item.content ?? '123456789'));
    const raw = method === 8 ? deflateRawSync(content) : content;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(10, 4);
    header.writeUInt16LE(flags, 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt32LE(crc32(content), 14);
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
