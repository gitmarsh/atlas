/* The scripts of NinjaOne in the library. Its API tells everything about a script but the code, so the code is put in once by
   hand, and Atlas says when the one in NinjaOne has changed since.

   - What somebody typed here stays; the rest keeps up with NinjaOne. Parameters are compared one by one.
   - One that is gone there is marked, never deleted; one deleted here does not come back.
   - No password is kept: a default value or a preset that looks like one is left out. */
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { logActivity } from '../records.js';
import { paramSchema, paramsOf, type Param } from '../lib/sources.js';
import { get } from './adapters/ninjaone-api.js';
import { rows } from './http.js';
import { changes, type Fields } from './network-sync.js';
import { contextFor, type IntegrationRow } from './runner.js';
import { ConnectError, linkOrigin } from './types.js';

interface Variable { name: string; description?: string | null; type?: string; defaultValue?: string | null; required?: boolean; valueList?: string[] | null }
interface NinjaScript { id: number; name: string; description?: string | null; language: string; operatingSystems?: string[]; scriptParameters?: string[]; scriptVariables?: Variable[]; lastUpdatedBy?: string | null; updatedOn?: number; createdOn?: number }
interface Details { from: string; url: string; by: string; systems: string[]; presets: string[] }
interface Link { external_id: string; script_id: string | null; synced: string; details: string; remote_at: string; code_at: string | null; gone: number }
interface Row { id: string; name: string; language: string; description: string; body: string; params: string }

const LANGUAGE: Record<string, string> = { powershell: 'powershell', batchfile: 'batch', sh: 'bash' }, BUILT_IN = 'native', MOST = 60;
const TYPE: Record<string, Param['type']> = { INTEGER: 'number', DECIMAL: 'number', FLOAT: 'number', CHECKBOX: 'switch', DROPDOWN: 'choice' };
const HUSH = /pass(word|wd|phrase)?|pwd|secret|token|api[ _-]?key|access[ _-]?key|credential/i, LEFT_OUT = 'Left out: it looks like it holds a password';

/** The name a script reads a variable by, `$env:userName` for "User Name". */
export const variableName = (label: string) => label.replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').map((w, i) => (i ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join('');

/** `hushed` counts the default values that were left out. */
function toParams(list: Variable[], hushed: () => void): Param[] {
  const out: Param[] = [];
  for (const v of list) {
    const name = variableName(String(v.name ?? '')), options = (v.valueList ?? []).map((o) => String(o).trim()).filter(Boolean).slice(0, 50), about = (v.description ?? '').trim();
    let type = TYPE[v.type ?? ''] ?? 'text', value = String(v.defaultValue ?? '').trim();
    if (type === 'choice' && !options.length) type = 'text';
    if (type === 'text' && HUSH.test(v.name)) { if (value) hushed(); value = ''; if (/(password|passwd|passphrase|pwd|secret|token|key|credential)$/i.test(name)) type = 'secret'; }
    if (type === 'choice' && !options.includes(value)) value = '';
    const p = paramSchema.safeParse({ name, label: [v.name, about].filter(Boolean).join(': ').slice(0, 200), type, required: !!v.required, options: type === 'choice' ? options : [], source: value ? { from: 'text', text: value } : null });
    if (p.success && out.length < MOST && !out.some((x) => x.name.toLowerCase() === name.toLowerCase())) out.push(p.data);
  }
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b), key = (p: Param) => p.name.toLowerCase();
/** A parameter changed or taken away here stays so; the others are those of NinjaOne. */
function merge(now: Param[], was: Param[], next: Param[]): Param[] {
  const old = new Map(was.map((p) => [key(p), p])), fresh = new Map(next.map((p) => [key(p), p])), have = new Set(now.map(key));
  return [...now.flatMap((p) => { const o = old.get(key(p)); return o && same(o, p) ? fresh.get(key(p)) ?? [] : p; }), ...next.filter((p) => !have.has(key(p)) && !old.has(key(p)))].slice(0, MOST);
}

const codeState = (l: Pick<Link, 'code_at' | 'remote_at'>, body: string) => (l.code_at === null ? (body.trim() ? 'older' : 'missing') : l.code_at < l.remote_at ? 'older' : 'same');
/** What a script says about where it comes from. */
export async function syncedOf(db: DB, r: { id: string; body: string }) {
  const l = await one<Link>(db, 'SELECT * FROM script_links WHERE script_id = ?', r.id); if (!l) return null;
  return { ...JSON.parse(l.details) as Details, code: codeState(l, r.body), gone: l.gone === 1, changed: l.remote_at };
}
/** The code that is here now is the one NinjaOne has. */
export const codeIsCurrent = (db: DB, scriptId: string) => run(db, 'UPDATE script_links SET code_at = remote_at WHERE script_id = ?', scriptId);

export async function syncScripts(db: DB, integration: IntegrationRow) {
  const ctx = contextFor(integration), found = (rows(await get(ctx, '/v2/automation/scripts')) as unknown as NinjaScript[]).filter((s) => s.language !== BUILT_IN);
  return await tx(db, async () => {
    const id = integration.id, links = new Map((await all<Link>(db, 'SELECT * FROM script_links WHERE integration_id = ?', id)).map((l) => [l.external_id, l])), rest = new Map(links);
    const live = [...links.values()].filter((l) => l.script_id && !l.gone).length;
    if (!found.length && live) throw new ConnectError(`NinjaOne returned no scripts, so the ${live} synced scripts were left alone. Check what this API app can see`);
    const n = { added: 0, matched: 0, updated: 0, gone: 0, deleted: 0, hushed: 0 }, names = new Map<string, number>();
    for (const s of found) names.set(s.name.toLowerCase(), (names.get(s.name.toLowerCase()) ?? 0) + 1);

    for (const s of found) {
      const external = String(s.id), l = links.get(external); rest.delete(external);
      if (l && !l.script_id) { n.deleted++; continue; }
      const own = l || names.get(s.name.toLowerCase())! > 1 ? [] : await all<Row>(db, 'SELECT * FROM scripts WHERE company_id IS NULL AND archived_at IS NULL AND name = ? COLLATE NOCASE AND id NOT IN (SELECT script_id FROM script_links WHERE script_id IS NOT NULL)', s.name);
      let row = l ? await one<Row>(db, 'SELECT * FROM scripts WHERE id = ?', l.script_id) : own.length === 1 ? own[0]! : null;
      const next: Fields = { name: s.name.trim().slice(0, 200) || `Script ${s.id}`, language: LANGUAGE[s.language] ?? 'text', description: (s.description ?? '').trim().slice(0, 2000) };
      const params = toParams(s.scriptVariables ?? [], () => { if (!l) n.hushed++; }), { params: before = [], ...synced } = (l ? JSON.parse(l.synced) : {}) as Fields & { params?: Param[] };
      const remoteAt = new Date((s.updatedOn ?? s.createdOn ?? 0) * 1000).toISOString();
      const details: Details = { from: 'NinjaOne', url: `${linkOrigin(ctx)}/#/editor/script/${s.id}`, by: s.lastUpdatedBy ?? '', systems: s.operatingSystems ?? [], presets: (s.scriptParameters ?? []).map((p) => (HUSH.test(p) ? LEFT_OUT : p)) };
      if (!row) {
        const now = nowIso(); row = { id: newId('scr'), name: '', language: '', description: '', body: '', params: '[]' }; n.added++;
        await run(db, "INSERT INTO scripts (id, company_id, name, language, category, created_at, updated_at, updated_by) VALUES (?, NULL, '', '', 'NinjaOne', ?, ?, ?)", row.id, now, now, integration.name);
      } else if (!l) { n.matched++; synced.name = next.name!; synced.language = row.language === next.language ? next.language! : ''; }
      const set = changes({ name: row.name, language: row.language, description: row.description }, next, synced as Fields), now = paramsOf(row.params), merged = merge(now, before, params);
      if (!same(now, merged)) set.params = JSON.stringify(merged);
      if (Object.keys(set).length) {
        await run(db, `UPDATE scripts SET ${Object.keys(set).map((k) => `${k} = ?`).join(', ')}, updated_at = ?, updated_by = ? WHERE id = ?`, ...Object.values(set), nowIso(), integration.name, row.id);
        if (l) n.updated++;
      }
      const json = JSON.stringify({ ...synced, params }), shown = JSON.stringify(details);
      if (!l || l.synced !== json || l.details !== shown || l.remote_at !== remoteAt || l.gone)
        await run(db, `INSERT INTO script_links (integration_id, external_id, script_id, synced, details, remote_at) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (integration_id, external_id) DO UPDATE SET synced = excluded.synced, details = excluded.details, remote_at = excluded.remote_at, gone = 0`, id, external, row.id, json, shown, remoteAt);
    }
    for (const l of rest.values()) if (l.script_id && !l.gone) { await run(db, 'UPDATE script_links SET gone = 1 WHERE integration_id = ? AND external_id = ?', id, l.external_id); n.gone++; }
    if (n.added) await logActivity(db, { actorName: integration.name, action: `imported ${n.added} ${n.added === 1 ? 'script' : 'scripts'} from`, title: 'NinjaOne' });

    const states = (await all<Link & { body: string }>(db, 'SELECT l.*, s.body FROM script_links l JOIN scripts s ON s.id = l.script_id WHERE l.integration_id = ? AND l.gone = 0 AND s.archived_at IS NULL', id)).map((l) => codeState(l, l.body));
    const missing = states.filter((s) => s === 'missing').length, older = states.filter((s) => s === 'older').length;
    const notes = [n.added && `${n.added} added`, n.matched && `${n.matched} matched to ${n.matched === 1 ? 'an existing script' : 'existing scripts'}`, n.updated && `${n.updated} updated`, n.gone && `${n.gone} no longer in NinjaOne`, n.deleted && `${n.deleted} skipped, deleted in Atlas`,
      missing && `${missing} without their code yet`, older && `${older} with newer code in NinjaOne`, n.hushed && `${n.hushed} default ${n.hushed === 1 ? 'value that looks like a password' : 'values that look like passwords'} left out`].filter(Boolean);
    return { fetched: found.length, upserted: n.added + n.matched + n.updated + n.gone, note: notes.join(', ') || null };
  });
}
