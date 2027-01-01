/* Uploaded files: bytes in a folder next to the database (or $ATLAS_FILES_DIR), everything else in the table `files`. */
import { createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, type ReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { all, newId, nowIso, one, run, type DB } from '../db.js';
import { ApiError } from '../http.js';

export type FileKind = 'file' | 'photo' | 'inline';
export interface FileRow { id: string; kind: FileKind; record_type: string; record_id: string; folder_id: string | null; name: string; type: string; size: number; created_at: string; created_by: string | null }
export const MAX_BYTES = (Number(process.env.ATLAS_MAX_FILE_MB) || 100) * 1024 * 1024;

const dirs = new WeakMap<DB, string>();
export async function filesDir(db: DB): Promise<string> {
  let dir = dirs.get(db);
  if (!dir) {
    const file = (await db.prepare('PRAGMA database_list').all() as { name: string; file: string }[]).find((d) => d.name === 'main')?.file;
    dir = process.env.ATLAS_FILES_DIR || (file ? join(dirname(resolve(file)), 'files') : '');
    if (!dir) { // a database in memory: its files go with the process
      const temp = (dir = mkdtempSync(join(tmpdir(), 'atlas-files-')));
      process.on('exit', () => rmSync(temp, { recursive: true, force: true }));
    }
    mkdirSync(dir, { recursive: true });
    dirs.set(db, dir);
  }
  return dir;
}
const pathOf = async (db: DB, id: string) => join(await filesDir(db), id.replace(/[^\w-]/g, ''));

/** What the first bytes are. Only these types are ever shown in the page; everything else is a download. */
export function sniff(b: Buffer): string {
  const text = (from: number, to: number) => b.subarray(from, to).toString('latin1');
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp';
  if (/^GIF8[79]a/.test(text(0, 6))) return 'image/gif';
  if (text(0, 5) === '%PDF-') return 'application/pdf';
  return 'application/octet-stream';
}
export const isImage = (type: string) => type.startsWith('image/');
export const cleanName = (name: string) => name.replace(/[\x00-\x1f\x7f/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) || 'file';

type Meta = Pick<FileRow, 'kind' | 'record_type' | 'record_id' | 'name' | 'created_by'> & { folder_id?: string | null };
async function insert(db: DB, id: string, m: Meta, type: string, size: number): Promise<FileRow> {
  await run(db, 'INSERT INTO files (id, kind, record_type, record_id, folder_id, name, type, size, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', id, m.kind, m.record_type, m.record_id, m.folder_id ?? null, cleanName(m.name), type, size, nowIso(), m.created_by);
  return (await one<FileRow>(db, 'SELECT * FROM files WHERE id = ?', id))!;
}

/** Writes an upload to disk as it arrives; nothing is kept when it is too large, empty or cut off. */
export async function storeUpload(db: DB, body: Readable, m: Meta, imagesOnly = false): Promise<FileRow> {
  const id = newId('file'), path = await pathOf(db, id);
  let size = 0, head = Buffer.alloc(0);
  const count = new Transform({
    transform(chunk: Buffer, _enc, done) {
      size += chunk.length;
      if (head.length < 16) head = Buffer.concat([head, chunk]).subarray(0, 16);
      done(size > MAX_BYTES ? new ApiError(413, 'too_large', `Files can be up to ${MAX_BYTES / 1024 / 1024} MB`) : null, chunk);
    },
  });
  try {
    await pipeline(body, count, createWriteStream(path, { mode: 0o600 }));
    if (!size) throw ApiError.badRequest('The file is empty');
    const type = sniff(head);
    if (imagesOnly && !isImage(type)) throw ApiError.badRequest('Use a PNG, JPEG, WebP or GIF picture');
    return await insert(db, id, m, type, size);
  } catch (e) {
    rmSync(path, { force: true });
    throw e;
  }
}
export async function storeBytes(db: DB, bytes: Buffer, m: Meta): Promise<FileRow> {
  const id = newId('file');
  writeFileSync(await pathOf(db, id), bytes, { mode: 0o600 });
  return await insert(db, id, m, sniff(bytes), bytes.length);
}

export async function openFile(db: DB, f: FileRow): Promise<ReadStream> {
  const path = await pathOf(db, f.id);
  if (!existsSync(path)) throw new ApiError(410, 'gone', 'The file is missing on the server');
  return createReadStream(path);
}
export const readFile = async (db: DB, id: string) => readFileSync(await pathOf(db, id));
export async function deleteFile(db: DB, id: string): Promise<void> {
  await run(db, 'DELETE FROM files WHERE id = ?', id);
  rmSync(await pathOf(db, id), { force: true });
}
export async function deleteFilesOf(db: DB, type: string, id: string): Promise<void> {
  for (const f of await all<{ id: string }>(db, 'SELECT id FROM files WHERE record_type = ? AND record_id = ?', type, id)) await deleteFile(db, f.id);
}
/** Headers that keep an uploaded file from acting as a page of Atlas. */
export function fileHeaders(f: FileRow, download = false): Record<string, string> {
  const inline = !download && (isImage(f.type) || f.type === 'application/pdf');
  return {
    'Content-Type': f.type, 'Content-Length': String(f.size), 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
    ...(f.type === 'application/pdf' ? {} : { 'Content-Security-Policy': "default-src 'none'; sandbox" }),
  };
}

const FILE_URL = /\/api\/files\/(file_[\w-]+)/g;
/** Pictures pasted into a text arrive as data: addresses. They become files of the record, and files the text no
    longer shows are deleted. Returns the text to store. */
export async function keepInlineImages(db: DB, html: string, type: string, id: string, by: string | null): Promise<string> {
  let out = '', from = 0;
  for (const m of html.matchAll(/(<img\b[^>]*?\bsrc=")data:image\/[\w.+-]+;base64,([A-Za-z0-9+/=\s]+)"/gi)) {
    const bytes = Buffer.from(m[2]!, 'base64'), kept = isImage(sniff(bytes)) ? await storeBytes(db, bytes, { kind: 'inline', record_type: type, record_id: id, name: 'picture', created_by: by }) : null;
    out += `${html.slice(from, m.index)}${m[1]}${kept ? `/api/files/${kept.id}` : ''}"`;
    from = m.index + m[0].length;
  }
  out += html.slice(from);
  const used = new Set([...out.matchAll(FILE_URL)].map((m) => m[1]));
  const others = type === 'company' ? await one<{ notes: string; portal_notes: string; logo: string | null }>(db, 'SELECT notes, portal_notes, logo FROM companies WHERE id = ?', id) : undefined;
  // A client has two texts; a picture in the one not being saved stays.
  if (others?.logo) used.add(others.logo);
  if (others) for (const m of `${others.notes}${others.portal_notes}`.matchAll(FILE_URL)) used.add(m[1]);
  // An article has earlier versions, which need their pictures. A new one may be on its way into the text, or come back with undo.
  let since = '9';
  if (type === 'article') {
    since = new Date(Date.now() - 86_400_000).toISOString();
    for (const v of await all<{ html: string }>(db, 'SELECT html FROM article_versions WHERE article_id = ?', id)) for (const m of v.html.matchAll(FILE_URL)) used.add(m[1]);
  }
  for (const f of await all<{ id: string }>(db, "SELECT id FROM files WHERE record_type = ? AND record_id = ? AND kind = 'inline' AND created_at < ?", type, id, since)) if (!used.has(f.id)) await deleteFile(db, f.id);
  return out;
}
export const fileJson = (f: FileRow) => ({ id: f.id, kind: f.kind, type: f.record_type, record: f.record_id, folder: f.folder_id, name: f.name, mime: f.type, size: f.size, created: f.created_at, by: f.created_by ?? '', url: `/api/files/${f.id}` });
