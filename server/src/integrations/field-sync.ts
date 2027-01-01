/* The custom fields of a provider (NinjaOne), those chosen in config.customFields, in the direction of config.fields.

   Those of a device or a location are fields of its asset. An organization, and a location without a record, get an asset
   of their own, made when there is something to show or something to fill in. One way in, the values of devices come with the device itself
   (asset-sync.ts), where what somebody typed stays; only passwords are handled here then. */
import { all, one, tx, type DB } from '../db.js';
import { baseOf, dropLink, fieldsMode, restLink, wantsSecrets, type DocLink } from './doc-links.js';
import { isSecret, type Values } from './doc-merge.js';
import { createDoc, DocLayouts, readDoc, type TemplateField } from './doc-records.js';
import { clientsBySource, judge, move, newLink, saveLink, settle, type Provider, type Remote, type Work } from './doc-sync.js';
import { rememberFields } from './password-fields.js';
import { configOf, type IntegrationRow } from './runner.js';

const KINDS = { organization: { name: 'Organization details', description: 'Custom fields of an organization in NinjaOne' }, location: { name: 'Location details', description: 'Custom fields of a location in NinjaOne' } };
export const chosenFields = (row: IntegrationRow) => String(configOf(row).customFields ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export async function syncFields(db: DB, row: IntegrationRow, p: Provider): Promise<{ fetched: number; upserted: number; note: string | null }> {
  const mode = fieldsMode(row), names = chosenFields(row), linked = await all<DocLink>(db, "SELECT * FROM doc_links WHERE integration_id = ? AND kind = 'fields'", row.id);
  if (mode && !names.length) for (const l of linked) await restLink(db, l);
  if (!mode || !names.length) return { fetched: 0, upserted: 0, note: names.length ? null : 'no custom fields are chosen yet' };
  const got = await p.fields(names); await rememberFields(db, row.id, got.known);
  const w: Work = { db, row, mode, p, layouts: await DocLayouts.open(db, row.id, wantsSecrets(row)) };
  const links = new Map(linked.map((l) => [l.external_id, l]));
  const clientOf = await clientsBySource(db, row);
  const n = { added: 0, updated: 0, sent: 0, clash: 0, refused: 0, apart: 0 }, seen = new Set<string>(); let why = '';

  const blank = (fields: TemplateField[]): Values => Object.fromEntries(fields.filter((f) => !isSecret(f.key)).map((f) => [f.key, '']));
  /** What the report has. Something it left out is empty, or was left out by mistake: when there was something, it is asked for by itself.
      The same for a password, unless passwords could not be read at all. */
  const valuesOf = async (id: string, source: string, fields: TemplateField[], l?: DocLink): Promise<Values | null> => {
    const v = got.values.get(id), had = l ? Object.entries(baseOf(l)).filter(([k, b]) => k !== 'archived' && b[1] !== '').map(([k]) => k) : [];
    if (v ? !p.trouble() && had.some((k) => isSecret(k) && v[k] === undefined && fields.some((f) => f.key === k)) : had.length) return (await p.one('fields', id, source))?.values ?? null;
    return v ?? blank(fields);
  };
  const meet = async (id: string, source: string, template: string, recordId: string, values: Values, l?: DocLink, isNew = false) => {
    const mine = await readDoc(db, w.layouts, { record_type: 'asset', record_id: recordId, kind: 'fields', template_id: '' }); if (!mine || mine.archived) return;
    const r: Remote = { kind: 'fields', id, source, template, name: '', revision: '', archived: false, values }, link = l ?? newLink(row, r, recordId, mine.company);
    const d = judge(w, link, r, mine);
    if (l && !l.problem && !l.clash && !d.take.length && !d.send.length && !d.clash.length && !d.agree.length && !d.unread.length) { if (l.source_id !== source || l.company_id !== mine.company || l.resting) await saveLink(db, { ...l, source_id: source, company_id: mine.company, resting: 0 }); return; }
    const res = await settle(w, link, r);
    if (res.took && !isNew) n.updated++; if (res.sent) n.sent++; if (res.clash) n.clash++;
    if (res.refused) { n.refused++; why ||= res.refused; }
  };

  /* devices: the asset is there already */
  const forDevices = mode === 'in' ? got.fields.node.filter((f) => isSecret(f.key)) : got.fields.node;
  if (forDevices.length) {
    const devices = await all<{ external_id: string; asset_id: string; layout_id: string; company_id: string | null }>(db, 'SELECT l.external_id, l.asset_id, a.layout_id, a.company_id FROM asset_links l JOIN assets a ON a.id = l.asset_id WHERE l.integration_id = ? AND a.archived_at IS NULL AND l.external_id NOT ILIKE \'%:%\'', row.id);
    await tx(db, async () => { for (const layout of new Set(devices.map((d) => d.layout_id))) await w.layouts.adopt(layout, forDevices); });
    for (const d of devices) {
      const id = `node:${d.external_id}`, l = links.get(id), source = got.devices.get(d.external_id); seen.add(id);
      if (!source) continue; // not listed any more; the device sync decides about the asset
      const client = clientOf(source);
      if (!client || (l ? l.record_id !== d.asset_id : await one(db, "SELECT 1 AS x FROM doc_links WHERE record_type = 'asset' AND kind = 'fields' AND record_id = ?", d.asset_id))) { if (l) seen.delete(id); continue; }
      // The device went to another client and its asset did not (yet): the values of one are not for the other.
      if (client !== d.company_id) { n.apart++; if (l) await saveLink(db, { ...l, problem: `This device belongs to another client in ${p.name}` }); continue; }
      const values = await valuesOf(id, source, forDevices, l); if (!values) continue;
      await meet(id, source, 'node', d.asset_id, mode === 'in' ? Object.fromEntries(Object.entries(values).filter(([k]) => isSecret(k))) : values, l);
    }
  }
  /* organizations and locations: an asset of their own */
  const places = [...got.organizations.map((o) => ({ scope: 'organization' as const, id: o.id, source: o.id, name: o.name })), ...got.locations.map((l) => ({ scope: 'location' as const, ...l }))];
  await tx(db, async () => { for (const s of ['organization', 'location'] as const) if (w.layouts.of(s)) await w.layouts.ensure({ id: s, ...KINDS[s], fields: got.fields[s] }); });
  const records = new Map((await all<{ id: string; asset: string; layout: string; client: string | null }>(db, "SELECT l.external_id AS id, a.id AS asset, a.layout_id AS layout, a.company_id AS client FROM asset_links l JOIN assets a ON a.id = l.asset_id WHERE l.integration_id = ? AND a.archived_at IS NULL AND l.external_id ILIKE 'location:%'", row.id)).map((r) => [r.id, r]));
  await tx(db, async () => { if (got.fields.location.length) for (const layout of new Set([...records.values()].filter((r) => links.has(r.id)).map((r) => r.layout))) await w.layouts.adopt(layout, got.fields.location); });
  for (const x of places) {
    const id = `${x.scope}:${x.id}`, client = clientOf(x.source), l = links.get(id); if (!client) continue;
    seen.add(id);
    const values = await valuesOf(id, x.source, got.fields[x.scope], l); if (!values) continue;
    if (l) { await move(w, l, client); await meet(id, x.source, x.scope, l.record_id, values, l); continue; }
    if (mode === 'in' && Object.values(values).every((v) => v === '')) continue;
    const home = records.get(id);
    if (home?.client === client && !await one(db, "SELECT 1 AS x FROM doc_links WHERE record_type = 'asset' AND kind = 'fields' AND record_id = ?", home.asset)) { await tx(db, () => w.layouts.adopt(home.layout, got.fields.location)); await meet(id, x.source, x.scope, home.asset, values); continue; }
    const made = await tx(db, async () => {
      await w.layouts.ensure({ id: x.scope, ...KINDS[x.scope], fields: got.fields[x.scope] });
      return await createDoc(db, w.layouts, 'document', client, x.name || KINDS[x.scope].name, x.scope, row.name);
    });
    n.added++; await meet(id, x.source, x.scope, made.id, values, undefined, true);
  }
  // Unmapped or no longer there: the values stay, as ordinary ones. Not chosen at the moment: the same, but it is remembered.
  const read = { node: forDevices, organization: got.fields.organization, location: got.fields.location };
  for (const [id, l] of links) if (!seen.has(id)) await (read[id.split(':')[0] as keyof typeof read].length ? dropLink : restLink)(db, l);

  const s = (count: number, text: string) => (count ? `${count} ${text}` : '');
  const text = [s(n.added, 'added'), s(n.updated, 'updated'), s(n.sent, `changed in ${p.name}`), s(n.clash, n.clash === 1 ? 'needs a decision' : 'need a decision'), s(n.refused, `refused by ${p.name} (${why.replace(/[()]/g, '')})`), s(n.apart, `left alone, with another client in ${p.name}`), p.trouble()].filter(Boolean).join(', ');
  return { fetched: got.values.size, upserted: n.added + n.updated, note: text || null };
}
