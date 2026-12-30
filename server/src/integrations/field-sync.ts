/* The custom fields of a provider (NinjaOne), those chosen in config.customFields, in the direction of config.fields.

   Those of a device are fields of its asset. An organization and a location get an asset of their own, made when there is
   something to show or something to fill in. One way in, the values of devices come with the device itself
   (asset-sync.ts), where what somebody typed stays; only passwords are handled here then. */
import { all, one, tx, type DB } from '../db.js';
import { baseOf, dropLink, fieldsMode, wantsSecrets, type DocLink } from './doc-links.js';
import { isSecret, type Values } from './doc-merge.js';
import { createDoc, DocLayouts, readDoc, type TemplateField } from './doc-records.js';
import { clientsBySource, judge, move, newLink, saveLink, settle, type Provider, type Remote, type Work } from './doc-sync.js';
import { rememberFields } from './password-fields.js';
import { configOf, type IntegrationRow } from './runner.js';

const KINDS = { organization: { name: 'Organization details', description: 'Custom fields of an organization in NinjaOne' }, location: { name: 'Location details', description: 'Custom fields of a location in NinjaOne' } };
export const chosenFields = (row: IntegrationRow) => String(configOf(row).customFields ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export async function syncFields(db: DB, row: IntegrationRow, p: Provider): Promise<{ fetched: number; upserted: number; note: string | null }> {
  const mode = fieldsMode(row), names = chosenFields(row); if (!mode || !names.length) return { fetched: 0, upserted: 0, note: names.length ? null : 'no custom fields are chosen yet' };
  const got = await p.fields(names); rememberFields(db, row.id, got.known);
  const w: Work = { db, row, mode, p, layouts: new DocLayouts(db, row.id, wantsSecrets(row)) };
  const links = new Map(all<DocLink>(db, "SELECT * FROM doc_links WHERE integration_id = ? AND kind = 'fields'", row.id).map((l) => [l.external_id, l]));
  const clientOf = clientsBySource(db, row);
  const n = { added: 0, updated: 0, sent: 0, clash: 0, refused: 0, apart: 0 }, seen = new Set<string>(); let why = '';

  const blank = (fields: TemplateField[]): Values => Object.fromEntries(fields.filter((f) => !isSecret(f.key)).map((f) => [f.key, '']));
  /** What the report has. Something it left out is empty, or was left out by mistake: when there was something, it is asked for by itself. */
  const valuesOf = async (id: string, source: string, fields: TemplateField[], l?: DocLink): Promise<Values | null> => {
    const v = got.values.get(id); if (v) return v;
    if (l && Object.entries(baseOf(l)).some(([k, b]) => k !== 'archived' && b[1] !== '')) return (await p.one('fields', id, source))?.values ?? null;
    return blank(fields);
  };
  const meet = async (id: string, source: string, template: string, recordId: string, values: Values, l?: DocLink, isNew = false) => {
    const r: Remote = { kind: 'fields', id, source, template, name: '', revision: '', archived: false, values }, link = l ?? newLink(row, r, recordId), mine = readDoc(db, w.layouts, 'asset', recordId);
    if (!mine || mine.archived) return;
    const d = judge(w, link, r, mine);
    if (l && !l.problem && !l.clash && !d.take.length && !d.send.length && !d.clash.length && !d.agree.length) { if (l.source_id !== source) saveLink(db, { ...l, source_id: source }); return; }
    const res = await settle(w, link, r);
    if (res.took && !isNew) n.updated++; if (res.sent) n.sent++; if (res.clash) n.clash++;
    if (res.refused) { n.refused++; why ||= res.refused; }
  };

  /* devices: the asset is there already */
  const forDevices = mode === 'in' ? got.fields.node.filter((f) => isSecret(f.key)) : got.fields.node;
  if (forDevices.length) {
    const devices = all<{ external_id: string; asset_id: string; layout_id: string; company_id: string | null }>(db, 'SELECT l.external_id, l.asset_id, a.layout_id, a.company_id FROM asset_links l JOIN assets a ON a.id = l.asset_id WHERE l.integration_id = ? AND a.archived_at IS NULL', row.id);
    tx(db, () => { for (const layout of new Set(devices.map((d) => d.layout_id))) w.layouts.adopt(layout, forDevices); });
    for (const d of devices) {
      const id = `node:${d.external_id}`, l = links.get(id), source = got.devices.get(d.external_id); seen.add(id);
      if (!source) continue; // not listed any more; the device sync decides about the asset
      const client = clientOf(source);
      if (!client || (l ? l.record_id !== d.asset_id : one(db, "SELECT 1 AS x FROM doc_links WHERE record_type = 'asset' AND record_id = ?", d.asset_id))) { if (l) seen.delete(id); continue; }
      // The device went to another client and its asset did not (yet): the values of one are not for the other.
      if (client !== d.company_id) { n.apart++; if (l) saveLink(db, { ...l, problem: `This device belongs to another client in ${p.name}` }); continue; }
      const values = await valuesOf(id, source, forDevices, l); if (!values) continue;
      await meet(id, source, 'node', d.asset_id, mode === 'in' ? Object.fromEntries(Object.entries(values).filter(([k]) => isSecret(k))) : values, l);
    }
  }
  /* organizations and locations: an asset of their own */
  const places = [...got.organizations.map((o) => ({ scope: 'organization' as const, id: o.id, source: o.id, name: o.name })), ...got.locations.map((l) => ({ scope: 'location' as const, ...l }))];
  tx(db, () => { for (const s of ['organization', 'location'] as const) if (w.layouts.of(s)) w.layouts.ensure({ id: s, ...KINDS[s], fields: got.fields[s] }); });
  for (const x of places) {
    const id = `${x.scope}:${x.id}`, client = clientOf(x.source), l = links.get(id); if (!client) continue;
    seen.add(id);
    const values = await valuesOf(id, x.source, got.fields[x.scope], l); if (!values) continue;
    if (l) { move(w, l, client); await meet(id, x.source, x.scope, l.record_id, values, l); continue; }
    if (mode === 'in' && Object.values(values).every((v) => v === '')) continue;
    const made = tx(db, () => {
      w.layouts.ensure({ id: x.scope, ...KINDS[x.scope], fields: got.fields[x.scope] });
      return createDoc(db, w.layouts, 'document', client, x.name || KINDS[x.scope].name, x.scope, row.name);
    });
    n.added++; await meet(id, x.source, x.scope, made.id, values, undefined, true);
  }
  // Unmapped, no longer chosen or no longer there: the values stay, as ordinary ones.
  for (const [id, l] of links) if (!seen.has(id)) dropLink(db, l);

  const s = (count: number, text: string) => (count ? `${count} ${text}` : '');
  const text = [s(n.added, 'added'), s(n.updated, 'updated'), s(n.sent, `changed in ${p.name}`), s(n.clash, n.clash === 1 ? 'needs a decision' : 'need a decision'), s(n.refused, `refused by ${p.name} (${why.replace(/[()]/g, '')})`), s(n.apart, `left alone, with another client in ${p.name}`), p.trouble()].filter(Boolean).join(', ');
  return { fetched: got.values.size, upserted: n.added + n.updated, note: text || null };
}
