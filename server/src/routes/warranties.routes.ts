/* Warranties by hand. Most dates come with a connection; the tracker itself is worked out on the page (app-warranty.js)
   from the fields every asset has, and the end counts as an expiration like any other. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { newId, nowIso, run, tx } from '../db.js';
import { ApiError, parse } from '../http.js';
import type { LayoutField } from '../lib/asset-fields.js';
import { requireRecord } from '../lib/record-lookup.js';
import { logActivity } from '../records.js';
import { layoutFields } from './asset-layouts.routes.js';
import { getAsset, patchFields } from './assets.routes.js';

const day = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, 'Enter a date').refine((v) => v === '' || new Date(`${v}T00:00:00Z`).toJSON()?.slice(0, 10) === v, 'There is no such day');
const schema = z.object({ ids: z.array(z.string().min(1)).min(1).max(500), end: day, start: day.optional() }).refine((b) => !b.end || !b.start || b.start <= b.end, { path: ['start'], message: 'It begins after it ends' });
/** The names a layout may use for them. The page looks for the same ones. */
const END = /^warranty (end|expir|until)/i, START = /^warranty (start|begin|from)/i;

const routes = (app: FastifyInstance, { db }: RequestContext) => {
  app.post('/api/warranties', async (req) => {
    const body = parse(schema, req.body), user = req.user!, assets = body.ids.map((id) => getAsset(db, requireRecord(db, user, 'asset', id).id));
    tx(db, () => {
      for (const a of assets) {
        let layout = layoutFields(db, a.layout_id);
        const need = (name: RegExp, label: string, expiry: boolean): string => {
          const known = layout.fields.find((f) => name.test(f.label)); if (known) return known.id;
          if (user.role !== 'admin') throw ApiError.forbidden(`“${layout.name}” has no field for the warranty yet. An administrator can add it by setting the first date`);
          const field: LayoutField = { id: newId('fld'), label, section: 'Warranty', type: 'date', wide: false, expiry }, fields = [...layout.fields], at = fields.map((f) => f.section).lastIndexOf('Warranty');
          fields.splice(at < 0 ? fields.length : at + 1, 0, field);
          run(db, 'UPDATE asset_layouts SET fields = ?, updated_at = ? WHERE id = ?', JSON.stringify(fields), nowIso(), a.layout_id);
          layout = layoutFields(db, a.layout_id);
          return field.id;
        };
        const changes = new Map<string, string>();
        if (body.start !== undefined) changes.set(need(START, 'Warranty Start', false), body.start);
        changes.set(need(END, 'Warranty End', true), body.end);
        patchFields(db, a.id, layout, changes);
        run(db, 'UPDATE assets SET updated_at = ?, updated_by = ? WHERE id = ?', nowIso(), user.name, a.id);
        logActivity(db, { actorUserId: user.id, actorName: user.name, action: body.end ? `set the warranty to ${body.end} for` : 'took away the warranty of', title: a.name, record: { type: 'asset', id: a.id }, companyId: a.company_id });
      }
    });
    return { changed: assets.length };
  });
};
export default routes;
