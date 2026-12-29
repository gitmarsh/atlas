/* Slice B workspace collections: companies, layouts (asset layouts), assets, expirations (derived from
   the expiry fields), relations. Rows keep the prototype's field names so the existing views render unchanged. */
import type { DB } from '../db.js';
import { all } from '../db.js';
import type { SessionUser } from '../auth.js';
import { recordFilter } from '../identity/access.js';
import { COMPANY_COLS, companyJson, type CompanyRow } from '../routes/companies.routes.js';
import { layoutJson, type LayoutRow } from '../routes/asset-layouts.routes.js';
import { assetJson, type AssetRow } from '../routes/assets.routes.js';

/* Column lists of the two other record tables (the route files keep theirs private). */
const LAYOUT_COLS = 'id, name, icon, desc, position, list_columns, fields, created_at, updated_at, created_by';
const ASSET_COLS = 'id, company_id, layout_id, name, created_at, updated_at, created_by, updated_by';

const collector = (db: DB, user: SessionUser, visible = recordFilter(db, user)) => ({
  companies: all<CompanyRow>(db, `SELECT ${COMPANY_COLS} FROM companies ORDER BY name COLLATE NOCASE`).map((r) => companyJson(db, r)),

  /* `cols` is the prototype's name for the layout's list columns; `fields` is kept so the asset form can use the types. */
  layouts: all<LayoutRow>(db, `SELECT ${LAYOUT_COLS} FROM asset_layouts ORDER BY position, name COLLATE NOCASE`).map((r) => {
    const l = layoutJson(r);
    return { ...l, cols: l.listColumns };
  }),

  assets: all<AssetRow>(db, `SELECT ${ASSET_COLS} FROM assets ORDER BY name COLLATE NOCASE`).map((r) => assetJson(db, r)),

  expirations: all<{ asset_id: string; label: string; expiry_date: string }>(db, 'SELECT asset_id, label, expiry_date FROM asset_fields WHERE expiry_date IS NOT NULL ORDER BY expiry_date')
    .map((e) => ({ asset: e.asset_id, type: e.label, date: e.expiry_date })),

  relations: all<{ id: string; a_type: string; a_id: string; b_type: string; b_id: string }>(db, 'SELECT id, a_type, a_id, b_type, b_id FROM relations ORDER BY created_at DESC')
    .filter((r) => visible(r.a_type, r.a_id) && visible(r.b_type, r.b_id))
    .map((r) => ({ id: r.id, a: { type: r.a_type, id: r.a_id }, b: { type: r.b_type, id: r.b_id } })),
});

export default collector;
