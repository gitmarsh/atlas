/* Paging helpers. A provider that never reports its last page, or keeps answering with the same one,
   fails the sync instead of looping. */
import { fetchJson, joinUrl, rows } from '../http.js';
import { ConnectError } from '../types.js';

export type Row = Record<string, unknown>;
type Query = Record<string, string | number | boolean | undefined>;

export const MAX_PAGES = 500;

/** Calls `page(n)` for n = 0, 1, ... until it reports no more rows. */
export async function collect(page: (n: number) => Promise<{ rows: Row[]; more: boolean }>): Promise<Row[]> {
  const out: Row[] = [];
  let previous = '';
  for (let n = 0; n < MAX_PAGES; n++) {
    const res = await page(n);
    const seen = res.rows.length ? JSON.stringify(res.rows) : '';
    if (seen && seen === previous) throw new ConnectError('The provider returned the same page twice');
    previous = seen;
    out.push(...res.rows);
    if (!res.more) return out;
  }
  throw new ConnectError(`Stopped after ${MAX_PAGES} pages; the provider kept returning more`);
}

/** Microsoft Graph and Azure Resource Manager lists: `value` plus a full next-page URL. */
export async function microsoftList(baseUrl: string, path: string, headers: Record<string, string>, query: Query): Promise<Row[]> {
  let next: string | null = null;
  return await collect(async () => {
    const res = (next ? await fetchJson(next, { headers }) : await fetchJson(joinUrl(baseUrl, path), { headers, query })) as Row;
    const link = res['@odata.nextLink'] ?? res.nextLink;
    next = typeof link === 'string' && link ? link : null;
    // The token goes with every request, so a next link may not leave the API's own host.
    if (next && new URL(next).host !== new URL(baseUrl).host) throw new ConnectError(`Next page points at another host: ${new URL(next).host}`);
    return { rows: rows(res, 'value'), more: !!next };
  });
}
