/* Slice B workspace collections: companies, layouts (asset layouts), assets, expirations (derived from
   the expiry fields), relations. Rows keep the prototype's field names so the existing views render unchanged. */
import type { DB } from '../db.js';
import { all } from '../db.js';
import type { SessionUser } from '../auth.js';
import { expirations } from '../automation/rules.js';
import { recordFilter } from '../identity/access.js';
import { mapSeq } from '../lib/seq.js';
import { COMPANY_COLS, companyJson, type CompanyRow } from '../routes/companies.routes.js';
import { COLS as LAYOUT_COLS, layoutJson, type LayoutRow } from '../routes/asset-layouts.routes.js';
import { assetJson, type AssetRow } from '../routes/assets.routes.js';

/* Column lists of the two other record tables (the route files keep theirs private). */
const ASSET_COLS = 'id, company_id, layout_id, name, created_at, updated_at, created_by, updated_by';

const collector = async (db: DB, user: SessionUser) => { const visible = await recordFilter(db, user); return {
  companies: await mapSeq((await all<CompanyRow>(db, `SELECT ${COMPANY_COLS} FROM companies ORDER BY name COLLATE NOCASE`)), (r) => companyJson(db, r)),

  /* `cols` is the prototype's name for the layout's list columns; `fields` is kept so the asset form can use the types. */
  layouts: (await all<LayoutRow>(db, `SELECT ${LAYOUT_COLS} FROM asset_layouts ORDER BY name COLLATE NOCASE`)).map((r) => {
    const l = layoutJson(r);
    return { ...l, cols: l.listColumns };
  }),

  assets: await mapSeq((await all<AssetRow>(db, `SELECT ${ASSET_COLS} FROM assets WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE`)), (r) => assetJson(db, r)),

  expirations: (await expirations(db)).sort((a, b) => (a.date < b.date ? -1 : 1)).map((e) => ({ [e.type]: e.id, type: e.label, date: e.date })),

  relations: (await all<{ id: string; a_type: string; a_id: string; b_type: string; b_id: string }>(db, 'SELECT id, a_type, a_id, b_type, b_id FROM relations ORDER BY created_at DESC'))
    .filter((r) => visible(r.a_type, r.a_id) && visible(r.b_type, r.b_id))
    .map((r) => ({ id: r.id, a: { type: r.a_type, id: r.a_id }, b: { type: r.b_type, id: r.b_id } })),
}; };

export default collector;
