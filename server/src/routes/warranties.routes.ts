/* Warranties by hand. Most dates come with a connection; the tracker itself is worked out on the page (app-warranty.js)
   from the fields every asset has, and the end counts as an expiration like any other. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { newId, nowIso, one, run, tx } from '../db.js';
import { ApiError, parse } from '../http.js';
import { parseDateValue, type LayoutField } from '../lib/asset-fields.js';
import { requireRecord } from '../lib/record-lookup.js';
import { mapSeq } from '../lib/seq.js';
import { logActivity } from '../records.js';
import { followExpiry, layoutFields } from './asset-layouts.routes.js';
import { changeAsset, getAsset, patchFields } from './assets.routes.js';

const day = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, 'Enter a date').refine((v) => v === '' || new Date(`${v}T00:00:00Z`).toJSON()?.slice(0, 10) === v, 'There is no such day');
const schema = z.object({ ids: z.array(z.string().min(1)).min(1).max(500), end: day, start: day.optional() }).refine((b) => !b.end || !b.start || b.start <= b.end, { path: ['start'], message: 'It begins after it ends' });
/** The names a layout may use for them, on a field that is a date: “Warranty End PIN” is none. The page looks for the same ones. */
const END = /^warranty (end|expir|until)/i, START = /^warranty (start|begin|from)/i;

const routes = (app: FastifyInstance, { db }: RequestContext) => {
  app.post('/api/warranties', async (req) => {
    const body = parse(schema, req.body), user = req.user!;
    await tx(db, async () => {
      const assets = await mapSeq(body.ids, async (id) => getAsset(db, (await requireRecord(db, user, 'asset', id)).id));
      for (const a of assets) {
        let layout = await layoutFields(db, a.layout_id);
        const store = async (fields: LayoutField[]) => {
          await run(db, 'UPDATE asset_layouts SET fields = ?, updated_at = ? WHERE id = ?', JSON.stringify(fields), nowIso(), a.layout_id);
          await followExpiry(db, a.layout_id, fields, layout.fields); layout = await layoutFields(db, a.layout_id);
        };
        const dateField = (name: RegExp) => layout.fields.find((f) => f.type === 'date' && name.test(f.label));
        const add = async (label: string, expiry: boolean, before?: string): Promise<LayoutField> => {
          const taken = new Set(layout.fields.map((f) => f.label.toLowerCase())), free = [label, `${label} Date`].find((l) => !taken.has(l.toLowerCase()));
          if (!free) throw new ApiError(409, 'conflict', `“${layout.name}” has a field “${label}” that is not a date`);
          const field: LayoutField = { id: newId('fld'), label: free, section: 'Warranty', type: 'date', wide: false, expiry }, fields = [...layout.fields], next = fields.findIndex((f) => f.id === before), last = fields.map((f) => f.section).lastIndexOf('Warranty');
          if (next >= 0) field.section = fields[next]!.section;
          fields.splice(next >= 0 ? next : last < 0 ? fields.length : last + 1, 0, field); await store(fields);
          return field;
        };
        // An administrator decides that a kind of asset has a warranty. What is missing then is completed for everybody.
        let end = dateField(END);
        if (!end && user.role !== 'admin') throw ApiError.forbidden(`“${layout.name}” has no field for the warranty yet. An administrator can add it by setting the first date`);
        end ??= await add('Warranty End', true);
        if (!end.expiry) await store(layout.fields.map((f) => (f.id === end!.id ? { ...f, expiry: true } : f)));
        const start = dateField(START) ?? (body.start === undefined ? undefined : await add('Warranty Start', false, end.id));
        const began = start && body.start === undefined ? parseDateValue((await one<{ value: string }>(db, 'SELECT value FROM asset_fields WHERE asset_id = ? AND field_id = ?', a.id, start.id))?.value ?? '') : null;
        if (began && body.end && began > body.end) throw ApiError.badRequest(`The warranty of “${a.name}” begins on ${began}, after this end`, { end: `“${a.name}” begins on ${began}` });
        const changes = new Map([[end.id, body.end]]); if (start && body.start !== undefined) changes.set(start.id, body.start);
        try { await changeAsset(db, a.id, () => patchFields(db, a.id, layout, changes)); } catch (e) { throw e instanceof ApiError && e.status === 409 ? new ApiError(409, e.code, `“${a.name}”: ${e.message}`) : e; }
        await run(db, 'UPDATE assets SET updated_at = ?, updated_by = ? WHERE id = ?', nowIso(), user.name, a.id);
        await logActivity(db, { actorUserId: user.id, actorName: user.name, action: body.end ? `set the warranty to ${body.end} for` : 'took away the warranty of', title: a.name, record: { type: 'asset', id: a.id }, companyId: a.company_id });
      }
    });
    return { changed: body.ids.length };
  });
};
export default routes;
