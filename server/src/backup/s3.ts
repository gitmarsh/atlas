/* The few S3 calls a backup needs, signed with AWS Signature Version 4. Works with AWS and with whatever speaks its
   language: MinIO, Wasabi, Backblaze B2, Cloudflare R2. Buckets are addressed by path, which all of them accept. */
import { createHash, createHmac } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';

export interface S3Target { endpoint: string; region: string; bucket: string; accessKey: string; secretKey: string }
const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const mac = (key: string | Buffer, v: string) => createHmac('sha256', key).update(v).digest();
const encode = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The headers that prove a request comes from the holder of the key. */
export function sign(t: S3Target, method: string, url: URL, bodyHash: string, now = new Date()): Record<string, string> {
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, ''), day = time.slice(0, 8), scope = `${day}/${t.region}/s3/aws4_request`;
  const headers: Record<string, string> = { host: url.host, 'x-amz-content-sha256': bodyHash, 'x-amz-date': time }, names = Object.keys(headers).sort().join(';');
  const query = [...url.searchParams].map(([k, v]) => `${encode(k)}=${encode(v)}`).sort().join('&');
  const request = [method, url.pathname, query, ...Object.keys(headers).sort().map((h) => `${h}:${headers[h]}`), '', names, bodyHash].join('\n');
  const key = mac(mac(mac(mac(`AWS4${t.secretKey}`, day), t.region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', key).update(['AWS4-HMAC-SHA256', time, scope, sha(request)].join('\n')).digest('hex');
  const { host: _host, ...sent } = headers;
  return { ...sent, Authorization: `AWS4-HMAC-SHA256 Credential=${t.accessKey}/${scope}, SignedHeaders=${names}, Signature=${signature}` };
}

const urlOf = (t: S3Target, key: string) => new URL(`${t.endpoint.replace(/\/+$/, '')}/${[t.bucket, ...key.split('/')].filter(Boolean).map(encode).join('/')}`);
async function call(t: S3Target, method: string, url: URL, hash = sha(''), body?: { stream: Readable; size: number }): Promise<string> {
  const headers = sign(t, method, url, hash), init: RequestInit & { duplex?: 'half' } = { method, headers: body ? { ...headers, 'Content-Length': String(body.size) } : headers, redirect: 'error', signal: AbortSignal.timeout(30 * 60_000) };
  if (body) { init.body = Readable.toWeb(body.stream) as unknown as RequestInit['body']; init.duplex = 'half'; }
  const res = await fetch(url, init).catch((e: Error & { cause?: { code?: string; message?: string } }) => { throw new Error(`Could not reach ${url.host}: ${e.cause?.code ?? e.cause?.message ?? e.message}`); });
  const text = await res.text();
  if (!res.ok) throw new Error(`The storage answered ${res.status}${/<Message>([^<]+)/.exec(text)?.[1] ? `: ${/<Message>([^<]+)/.exec(text)![1]}` : ''}`);
  return text;
}

/** Sends a file from disk without holding it in memory. */
export async function putFile(t: S3Target, key: string, path: string): Promise<number> {
  const hash = createHash('sha256'), { size } = await stat(path);
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  await call(t, 'PUT', urlOf(t, key), hash.digest('hex'), { stream: createReadStream(path), size });
  return size;
}
export async function putText(t: S3Target, key: string, text: string): Promise<void> {
  const body = Buffer.from(text);
  await call(t, 'PUT', urlOf(t, key), sha(body), { stream: Readable.from([body]), size: body.length });
}
export const remove = (t: S3Target, key: string) => call(t, 'DELETE', urlOf(t, key));
/** Names under a prefix, in alphabetical order. The storage hands them out in pages of a thousand. */
export async function list(t: S3Target, prefix: string): Promise<string[]> {
  const names: string[] = [];
  for (let next: string | undefined = ''; next !== undefined;) {
    const url = urlOf(t, '');
    url.searchParams.set('list-type', '2'); url.searchParams.set('prefix', prefix);
    if (next) url.searchParams.set('continuation-token', next);
    const page = await call(t, 'GET', url), text = (v: string) => v.replace(/&amp;/g, '&').replace(/&#x2B;/gi, '+');
    names.push(...[...page.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => text(m[1]!)));
    const token = /<IsTruncated>true<\/IsTruncated>/.test(page) ? /<NextContinuationToken>([^<]+)</.exec(page)?.[1] : undefined;
    next = token && text(token) !== next ? text(token) : undefined;
  }
  return names;
}
