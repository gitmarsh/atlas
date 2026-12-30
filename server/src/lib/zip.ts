/* Reads and writes ZIP files, as far as skills, plugins and agents need it. */
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

export interface Entry { path: string; bytes: Buffer }

export function zip(entries: Entry[]): Buffer {
  const parts: Buffer[] = [], central: Buffer[] = [], now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  let at = 0;
  for (const e of entries) {
    const name = Buffer.from(e.path, 'utf8'), packed = deflateRawSync(e.bytes), small = packed.length < e.bytes.length, data = small ? packed : e.bytes, same = Buffer.alloc(26);
    // Version, flags (names are UTF-8), method, time, date, checksum, both sizes, length of the name, no extra field.
    [20, 0x800, small ? 8 : 0, time, date].forEach((n, i) => same.writeUInt16LE(n, i * 2));
    same.writeUInt32LE(crc32(e.bytes), 10); same.writeUInt32LE(data.length, 14); same.writeUInt32LE(e.bytes.length, 18); same.writeUInt16LE(name.length, 22);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(((/\.(sh|py)$/.test(e.path) ? 0o100755 : 0o100644) << 16) >>> 0, 6); tail.writeUInt32LE(at, 10);
    central.push(Buffer.from('PK\x01\x02', 'latin1'), Buffer.from([20, 3]), same, tail, name);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), same, name, data);
    at += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}

export const isZip = (b: Buffer) => b.length > 21 && b.readUInt32LE(0) === 0x04034b50;
/** A path inside the archive that stays inside: no way up, no drive, no leading slash. */
export const safePath = (p: string): string | null => { const s = p.replace(/\\/g, '/').replace(/^(\.\/)+/, ''); return s && s.length <= 300 && !/^\/|^[a-z]:|(^|\/)\.\.?(\/|$)|\/\/|[\u0000-\u001f<>:"|?*]/i.test(s) ? s : null; };

/** Throws with words for people. Sizes are checked while unpacking, not believed. */
export function unzip(b: Buffer, most = 12_000_000, files = 1000): Entry[] {
  const bad = (): never => { throw new Error('This ZIP file cannot be read'); };
  let end = b.length - 22;
  while (end >= 0 && end > b.length - 70_000 && b.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0 || b.readUInt32LE(end) !== 0x06054b50) return bad();
  const count = b.readUInt16LE(end + 10), out: Entry[] = [];
  let at = b.readUInt32LE(end + 16), left = most;
  if (count > files) throw new Error(`The ZIP file has ${count} files. Up to ${files} are possible`);
  try {
    for (let n = 0; n < count; n++) {
      if (b.readUInt32LE(at) !== 0x02014b50) return bad();
      const flags = b.readUInt16LE(at + 8), method = b.readUInt16LE(at + 10), sum = b.readUInt32LE(at + 16), size = b.readUInt32LE(at + 20), len = b.readUInt16LE(at + 28), start = b.readUInt32LE(at + 42), path = b.toString('utf8', at + 46, at + 46 + len);
      at += 46 + len + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
      if (path.endsWith('/') || path.startsWith('__MACOSX/') || path.endsWith('.DS_Store')) continue;
      if (flags & 1) throw new Error('The ZIP file has a password');
      const safe = safePath(path);
      if (!safe) throw new Error(`The ZIP file has a file with a name that is not allowed: ${path.slice(0, 80)}`);
      const from = start + 30 + b.readUInt16LE(start + 26) + b.readUInt16LE(start + 28), data = b.subarray(from, from + size);
      if (method !== 0 && method !== 8) return bad();
      let bytes: Buffer;
      try { bytes = method === 8 ? inflateRawSync(data, { maxOutputLength: Math.max(1, left) }) : Buffer.from(data); } catch (e) { if ((e as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw new Error('The ZIP file is too large unpacked'); return bad(); }
      left -= bytes.length;
      if (left < 0) throw new Error('The ZIP file is too large unpacked');
      if (crc32(bytes) !== sum) return bad();
      out.push({ path: safe, bytes });
    }
  } catch (e) { if (e instanceof RangeError) return bad(); throw e; }
  return out;
}
