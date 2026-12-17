import {readdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {crc32, deflateRawSync} from 'node:zlib';

function collect(dir, base = '', out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = base ? base + '/' + name : name;
    const info = statSync(full);
    if (info.isDirectory()) collect(full, rel, out);
    else out.push({rel, full, mtime: info.mtime});
  }
  return out;
}

function dosStamp(date) {
  const time = ((date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)) & 0xffff;
  const day = (((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xffff;
  return {time, day};
}

export function writeUtf8Zip(source, zipFile) {
  const files = collect(source);
  const chunks = [];
  const records = [];
  let offset = 0;
  for (const file of files) {
    const data = readFileSync(file.full);
    const name = Buffer.from(file.rel, 'utf8');
    const compressed = deflateRawSync(data, {level: 9});
    const sum = crc32(data) >>> 0;
    const stamp = dosStamp(file.mtime);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(stamp.time, 10);
    local.writeUInt16LE(stamp.day, 12);
    local.writeUInt32LE(sum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, name, compressed);
    records.push({name, sum, stamp, compressed: compressed.length, raw: data.length, offset});
    offset += local.length + name.length + compressed.length;
  }
  const directoryStart = offset;
  for (const item of records) {
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(0x0314, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt16LE(8, 10);
    header.writeUInt16LE(item.stamp.time, 12);
    header.writeUInt16LE(item.stamp.day, 14);
    header.writeUInt32LE(item.sum, 16);
    header.writeUInt32LE(item.compressed, 20);
    header.writeUInt32LE(item.raw, 24);
    header.writeUInt16LE(item.name.length, 28);
    header.writeUInt32LE((0o100644<<16)>>>0, 38);
    header.writeUInt32LE(item.offset, 42);
    chunks.push(header, item.name);
    offset += header.length + item.name.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(records.length, 8);
  end.writeUInt16LE(records.length, 10);
  end.writeUInt32LE(offset - directoryStart, 12);
  end.writeUInt32LE(directoryStart, 16);
  chunks.push(end);
  writeFileSync(zipFile, Buffer.concat(chunks));
}

export function readUtf8ZipNames(zipFile) {
  const buf = readFileSync(zipFile);
  const marker = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  const end = buf.lastIndexOf(marker);
  if (end < 0) throw new Error('压缩包缺少结束目录');
  const count = buf.readUInt16LE(end + 10);
  let pos = buf.readUInt32LE(end + 16);
  const names = [];
  for (let index = 0; index < count; index++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error('压缩包目录损坏');
    const flags = buf.readUInt16LE(pos + 8);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extra = buf.readUInt16LE(pos + 30);
    const comment = buf.readUInt16LE(pos + 32);
    if ((flags & 0x0800) === 0) throw new Error('文件名未使用 UTF-8 标志');
    names.push(buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8'));
    pos += 46 + nameLen + extra + comment;
  }
  return names;
}
