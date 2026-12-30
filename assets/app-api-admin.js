/* Admin › Integrations against the backend: real connections for the providers (connect with
   credentials, edit, pause / resume, test, sync, pulled objects and runs, delete), plus the full activity
   log for Admin › Activity Logs and the activity CSV export. Loaded after app-api-c.js. Everything here acts only
   when a server answers (App.remote); the standalone prototype keeps its demo integrations. */
(function () {
  'use strict';
  var W = window.App.words, A = window.App, V = A.views, H = A.h, esc = A.esc, icon = A.icon, btn = H.btn;
  var remote = function () { return !!A.remote; };
  var S = { items: null, providers: [], error: null, busy: {}, expanded: null };
  var CATEGORY = { backup: 'Backup and continuity', networking: 'Networking', identity: 'Identity', rmm: 'RMM', distribution: 'Distribution', secrets: 'Secrets', monitoring: 'Monitoring' };
  var SCHEDULE = [['quarter', 'Every 15 minutes'], ['hourly', 'Every hour'], ['daily', 'Daily'], ['manual', 'Manual runs only']];
  var STATUS = { active: 'Active', paused: 'Paused', error: 'Error' };
  /* Providers whose collections or organizations are mapped to clients. */
  var MAPPED = { bitwarden: { from: 'In Bitwarden', none: 'No collections found yet.', item: 'login', note: W('Taking a client away removes the copies of those passwords from Atlas. Bitwarden is not changed.') },
    ninjaone: { from: 'In NinjaOne', none: 'No organizations found yet.', item: 'device', note: W('Devices already documented here are matched by serial number or name. Taking a client away stops the updates; the assets stay.') } };
  /* A sensor is not a customer: no client is made from one. */
  MAPPED.tempstick = { from: 'Sensor in Temp Stick', none: 'No sensors found yet.', item: 'sensor', single: true, note: W('Every sensor belongs to one client. What you typed into a field stays; Temp Stick fills the empty ones.') };
  /* The others offer what they call an organization, a customer or a subscription. */
  [['meraki', 'Meraki', 'network or organization', 'device'], ['datto-bcdr', 'Datto', 'organization', 'appliance'], ['slide-bcdr', 'Slide', 'client', 'Slide Box'], ['pax8', 'Pax8', 'company', 'subscription'], ['microsoft-365', 'Microsoft 365', 'tenant', 'person or license'], ['cipp', 'CIPP', 'tenant', 'record'], ['azure', 'Azure', 'subscription', 'resource']].forEach(function (x) {
    MAPPED[x[0]] = { from: 'In ' + x[1], none: 'No ' + x[2] + ' found yet.', item: x[3], items: { 'person or license': 'people and licenses' }[x[3]] || (x[3] === 'Slide Box' ? 'Slide Boxes' : x[3] + 's'), note: 'What you typed into a field stays; ' + x[1] + ' fills the empty ones. What is gone from ' + x[1] + ' is marked, not deleted.' };
  });
  var I = '/api/admin/integrations';

  function find(id) { for (var i = 0; i < (S.items || []).length; i++) if (S.items[i].id === id) return S.items[i]; return null; }
  function provider(code) { for (var i = 0; i < S.providers.length; i++) if (S.providers[i].code === code) return S.providers[i]; return null; }
  function companyName(id) { var c = id && A.company(id); return c ? c.name : ''; }
  function when(iso) { return iso ? A.date(iso, true) : '—'; }
  function pill(text, style) { return '<span class="pill"' + (style ? ' style="' + style + '"' : '') + '>' + esc(text) + '</span>'; }
  function busyText(i, kind, text) { return S.busy[i.id] === kind ? text + '…' : text; }
  function note(text) { return '<p class="note">' + text + '</p>'; }
  function act(l, a, attrs, ic, cls, label, disabled) { return '<button type="button" class="btn btn--ghost ' + (l ? '' : 'btn--icon ') + (cls || '') + '" data-act="' + a + '" ' + attrs + (disabled ? ' disabled aria-disabled="true"' : '') + ' aria-label="' + esc(label || l) + '" title="' + esc(label || l) + '">' + (ic ? icon(ic, 'icon--sm') : '') + esc(l) + '</button>'; }
  function ref(id) { return 'data-id="' + esc(id) + '"'; }
  function reloadWorkspace() { return A.loadRemote().then(function () { A.render(); }); }
  /* Reloads the connection list, then the workspace (the header menu and dashboard block read db.integrations). */
  function refreshed(okText) {
    if (okText) A.toast(okText);
    return refresh().then(reloadWorkspace);
  }
  function refresh() {
    return Api.get(I).then(function (r) {
      S.items = r.items || []; S.providers = r.providers || []; S.error = null;
    }, function (e) { S.items = S.items || []; S.error = e; }).then(function () { A.render(); });
  }

  /* ---------- views ---------- */
  function statusPill(i) {
    var style = i.status === 'active' ? '' : i.status === 'error' ? 'background:var(--flag-red);color:#fff' : 'background:var(--surface-2);opacity:.8';
    var text = STATUS[i.status] || i.status;
    if (i.status === 'active' && i.missingCredentials && i.missingCredentials.length) text = 'Needs credentials';
    return pill(text, style);
  }
  function syncLabel(i, key) {
    var p = provider(i.provider), l = p && p.syncs.filter(function (s) { return s.key === key; })[0];
    return l ? l.label : key;
  }
  function objectsText(o) { var k = Object.keys(o || {}); return k.length ? k.map(function (x) { return x + ' ' + o[x]; }).join(', ') : 'None'; }
  function integrationsPage() {
    if (S.error && !S.items) return errorCard();
    var items = S.items || [];
    var table = A.table({ id: 'ad-integrations', phone: ['status', 'lastRunAt'], below: true, rows: items, rowId: function (i) { return i.id; }, empty: 'No connections yet. Pick a provider below and connect it.',
      columns: [
        { key: 'name', label: 'Name', html: function (i) { return '<span class="with-logo">' + A.providerLogo(i.provider, true) + '<span><strong>' + esc(i.name) + '</strong><p class="small muted">' + esc(i.providerName) + '</p></span></span>'; } },
        { key: 'company', label: 'Scope', low: 2, html: function (i) { return i.companyId ? esc(companyName(i.companyId) || W('Removed client')) : '<span class="muted">Whole workspace</span>'; } },
        { key: 'status', label: 'Status', html: function (i) { return statusPill(i) + A.bw.state(i) + A.docs.state(i); } },
        { key: 'schedule', label: 'Schedule', low: 1, get: function (i) { return label(SCHEDULE, i.schedule); } },
        { key: 'lastRunAt', label: 'Last run', tell: true, html: function (i) { return when(i.lastRunAt) + (i.lastError ? '<p class="small muted" style="max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(i.lastError) + '">' + esc(i.lastError) + '</p>' : ''); } },
        { key: 'next', label: 'Next run', low: 1, get: function (i) { return when(i.next); } },
        { key: 'objects', label: 'Objects pulled', low: 2, get: function (i) { return objectsText(i.objects); }, clip: true },
        { key: 'actions', label: '', sort: false, hide: false, html: function (i) {
          var busy = S.busy[i.id];
          var one = function (ic, text, what, off) { return '<button type="button" class="menu__item' + (what === 'int-del' ? ' menu__item--danger' : '') + '" data-act="' + what + '" ' + ref(i.id) + (off ? ' disabled' : '') + '>' + icon(ic, 'icon--sm') + esc(text) + '</button>'; };
          return '<span class="btn-group">' + act(busyText(i, 'sync', 'Sync now'), 'int-sync', ref(i.id), 'redo', '', '', !!busy || i.status === 'paused') + A.menu('int-' + i.id, icon('more', 'icon--sm'), 'class="btn btn--ghost btn--icon" aria-label="More for ' + esc(i.name) + '"',
            one('edit', 'Edit', 'int-edit') + (i.provider === 'ninjaone' ? one('sync', 'What to sync', 'docs-setup') + ((i.config || {}).docs ? one('back', 'Mapping', 'docs-map') : '') : '') + one('check', busyText(i, 'test', 'Test the connection'), 'int-test', !!busy) + (MAPPED[i.provider] ? one('store', W('Clients'), 'int-map') : '') + (i.provider === 'bitwarden' ? one('eye', 'Preview the next sync', 'int-preview') : (i.config || {}).docs ? one('eye', 'Preview the documentation sync', 'int-preview') : '') + one('clock', 'Runs', 'int-runs') + one('database', 'Objects pulled', 'int-objects') + one(i.status === 'paused' ? 'play' : 'pause', i.status === 'paused' ? 'Resume' : 'Pause', i.status === 'paused' ? 'int-resume' : 'int-pause') + '<div class="menu__sep"></div>' + one('trash', 'Delete', 'int-del')) + '</span>';
        } }
      ] });
    var main = H.listHead([['Admin', '#/admin'], ['Integrations']], 'plug', 'Integrations', 'Connect backup, networking, identity, RMM and password tools. Devices, tenants and subscriptions become assets, and Bitwarden logins become passwords.',
      btn('Connect a provider', 'int-new', '', 'plus', 'btn--primary')) +
      '<h2 class="section-title">Connections (' + items.length + ')</h2>' + table +
      '<h2 class="section-title">Available (' + S.providers.length + ')</h2><div class="providers">' + S.providers.map(providerCard).join('') + '</div>' +
      (S.error ? note(esc(S.error.message || 'Could not load connections')) : '');
    return { nav: 'admin', title: 'Integrations', html: H.shell('', main) };
  }
  function errorCard() { return { nav: 'admin', title: 'Integrations', html: H.shell('', H.listHead([['Admin', '#/admin'], ['Integrations']], 'plug', 'Integrations', '') + '<div class="card"><div class="empty"><h2>' + esc(S.error.status === 403 ? 'Administrator access required' : 'Could not load connections') + '</h2><p>' + esc(S.error.message || '') + '</p></div></div>') }; }
  /* Logos of the providers: file, and whether it fills its tile or needs a dark one. */
  var LOGO = { 'datto-bcdr': ['datto-bcdr.png', 'full'], 'slide-bcdr': ['slide-bcdr.svg'], meraki: ['meraki.svg'], 'microsoft-365': ['microsoft-365.svg'], azure: ['azure.svg'], cipp: ['cipp.png'], tempstick: ['tempstick.png', 'full'], ninjaone: ['ninjaone.png', 'full'], pax8: ['pax8.svg', 'dark'], bitwarden: ['bitwarden.svg', 'full'] };
  A.providerLogo = function (code, small) {
    var l = LOGO[code]; if (!l) return icon('plug', 'icon--sm');
    return '<span class="logo' + (small ? ' logo--sm' : '') + (l[1] ? ' logo--' + l[1] : '') + '"><img src="assets/brand/logos/' + l[0] + '" alt=""></span>';
  };
  function providerCard(p) {
    var mine = (S.items || []).filter(function (i) { return i.provider === p.code; }), have = mine.length;
    return '<article class="provider">' + A.providerLogo(p.code) + '<div class="provider__text"><div class="provider__head"><h3>' + esc(p.name) + '</h3><span class="small muted">' + esc(CATEGORY[p.category] || '') + '</span></div>' +
      '<p>' + esc(p.blurb) + '</p><p>Brings in: ' + p.syncs.map(function (s) { return esc(s.label); }).join(', ') + '</p>' +
      '<div class="provider__foot">' + btn(have ? 'Add another' : 'Connect', 'int-new', 'data-provider="' + esc(p.code) + '" aria-label="' + (have ? 'Add another connection to ' : 'Connect ') + esc(p.name) + '"', 'plus', have ? '' : 'btn--primary') +
      '<a href="' + esc(p.docs) + '" target="_blank" rel="noopener noreferrer">API docs</a>' + (have === 1 ? statusPill(mine[0]) : have ? pill(have + ' connections') : '') + '</div></div></article>';
  }
  function label(opts, v) { for (var i = 0; i < opts.length; i++) if (opts[i][0] === v) return opts[i][1]; return v || ''; }

  var admin0 = V.admin;
  V.admin = function (key) {
    if (remote() && key === 'integrations') { if (!S.items && !S.error) refresh(); return integrationsPage(); }
    if (remote() && key === 'activity-logs') loadActivity();
    return admin0(key);
  };
  /* The activity table reads db.activity; the workspace carries the latest 60 rows, the API all of them. */
  function loadActivity() {
    if (S.activityLoading) return;
    S.activityLoading = true;
    Api.get('/api/activity').then(function (r) {
      if (JSON.stringify(A.db.activity) !== JSON.stringify(r.items)) { A.db.activity = r.items; A.render(); }
    }, function () {}).then(function () { S.activityLoading = false; });
  }

  /* ---------- forms ---------- */
  function field(label, name, value, o) {
    o = o || {};
    var attrs = ' name="' + name + '"' + (o.required ? ' required' : '') + (o.placeholder ? ' placeholder="' + esc(o.placeholder) + '"' : '');
    var ctl = o.type === 'select' ? '<select' + attrs + '>' + o.options.map(function (op) { return '<option value="' + esc(op[0]) + '"' + (op[0] === value ? ' selected' : '') + '>' + esc(op[1]) + '</option>'; }).join('') + '</select>'
      : o.type === 'password' ? '<input type="password"' + attrs + ' value="' + esc(value == null ? '' : value) + '"' + (o.autocomplete ? ' autocomplete="' + o.autocomplete + '"' : '') + '>'
      : '<input type="text"' + attrs + (o.list ? ' list="' + o.list + '"' : '') + (o.readonly ? ' readonly' : '') + ' value="' + esc(value == null ? '' : value) + '">';
    return '<label class="field"><span>' + esc(label) + (o.hint ? ' <span class="small muted" style="font-weight:400">' + esc(o.hint) + '</span>' : '') + '</span>' + ctl + '</label>';
  }
  function connectForm(existing, code) {
    var p = existing ? provider(existing.provider) : provider(code), n = !existing;
    if (!p) { A.toast('Unknown provider'); return; }
    var d = existing ? { name: existing.name, companyId: existing.companyId || '', baseUrl: (existing.config || {}).baseUrl || '', webUrl: (existing.config || {}).webUrl || '', schedule: existing.schedule } : { name: p.name, companyId: '', baseUrl: '', schedule: p.code === 'bitwarden' ? 'quarter' : p.code === 'tempstick' ? 'hourly' : 'daily' };
    var scope = [['', 'Whole workspace']].concat((A.db.companies || []).map(function (c) { return [c.id, c.name]; }));
    var auth = p.auth.fields.map(function (f) {
      var saved = !n && !existing.missingCredentials.includes(f.key);
      return field(f.label, 'cred_' + f.key, '', { type: f.secret ? 'password' : 'text', placeholder: saved ? (f.secret ? 'Saved · leave blank to keep' : 'Saved · enter a new value to replace it') : (f.placeholder || ''), autocomplete: 'off', hint: saved ? '' : 'Required' });
    }).join('');
    A.modal({ title: n ? 'Connect ' + p.name : 'Edit ' + existing.name, submit: n ? 'Connect' : 'Save',
      body: field('Connection name', 'name', d.name, { required: true }) +
        (n ? '' : field('Provider', 'providerName', p.name, { readonly: true })) +
        field('Scope', 'companyId', d.companyId, { type: 'select', options: scope, hint: p.code === 'bitwarden' ? 'Choose a client only if the whole account belongs to it' : W('Choose a client only if everything in this connection belongs to it') }) +
        field(p.code === 'cipp' ? 'API address of CIPP' : p.code === 'bitwarden' || p.regions ? 'Server address' : 'API base URL', 'baseUrl', d.baseUrl, { placeholder: p.baseUrl || p.address, required: !p.baseUrl, hint: p.baseUrl ? 'Leave empty for ' + p.baseUrl : 'Required', list: p.regions ? 'regions' : '' }) +
        (p.regions ? '<datalist id="regions">' + p.regions.map(function (r) { return '<option value="' + esc(r.url) + '">' + esc(r.name) + '</option>'; }).join('') + '</datalist>' : '') +
        (p.code === 'bitwarden' ? note('Bitwarden’s own cloud: ' + p.regions.map(function (r) { return esc(r.name) + ' ' + esc(r.url.replace('https://', '')); }).join(' · ') + '. For your own server or Vaultwarden, enter its address.') : p.code === 'ninjaone' ? '<p class="note">Your address must be your NinjaOne region: ' + p.regions.map(function (r) { return esc(r.name) + ' ' + esc(r.url.replace('https://', '')); }).join(' · ') + '. In NinjaOne, add the API app under Administration › Apps › API with the “Client Credentials” grant and the “Monitoring” scope.</p>' + field('Address for links', 'webUrl', d.webUrl, { placeholder: 'https://ninja.example.com', hint: 'Where you sign in to NinjaOne, if that is another address' }) : p.regions ? note('Only a tenant in a government or China cloud needs another address: ' + p.regions.slice(1).map(function (r) { return esc(r.name) + ' ' + esc(r.url); }).join(' · ')) : '') +
        (p.code === 'tempstick' ? note('In Temp Stick, open Account › Developers and create a key. Make it “Read only” and give it Sensors, Alerts, Contacts and Account. Atlas only reads.') : p.code === 'cipp' ? note('In CIPP, open Settings › Integrations › CIPP-API and create an API client. Give it a role that can only read, enable it, copy the secret, then choose “Save to Azure”. The page also shows the API address and your tenant ID. Atlas only reads.') : p.category === 'identity' ? note('These credentials come from an app registration in Microsoft Entra. ' + (p.code === 'azure' ? 'Give it the role “Reader” on the subscriptions you want in Atlas.' : 'It needs the application permissions User.Read.All and Organization.Read.All, with admin consent.') + ' Atlas only reads.') : '') + auth +
        (p.code === 'ninjaone' ? note('Documentation, custom fields and passwords have settings of their own: “What to sync” in the menu of the connection.') : '') +
        (p.code === 'bitwarden' ? field('Direction', 'push', !n && (existing.config || {}).push ? 'both' : '', { type: 'select', options: [['', 'From Bitwarden to Atlas'], ['both', 'Both ways']], hint: 'Both ways: edits, new passwords and deletes in Atlas also happen in Bitwarden' }) : '') +
        field('Schedule', 'schedule', d.schedule, { type: 'select', options: SCHEDULE.filter(function (s) { return s[0] !== 'quarter' || p.code === 'bitwarden' || p.code === 'tempstick'; }) }) +
        (p.code === 'bitwarden' ? note(W('Use a separate Bitwarden account that can see only the collections you want in Atlas. Who can see the copies is set per client in Admin › Groups; administrators see all of them.')) : '') +
        (n ? '' : '<label class="check"><input type="checkbox" name="clearCredentials"> Remove the saved credentials</label>') +
        note(n ? 'Credentials are encrypted on the server and never shown again. Use “Test” to check them.' : 'Leave a field empty to keep its stored value.'),
      onSubmit: function (v) {
        if (!v.name.trim()) return false;
        var config = Object.assign({}, n ? {} : existing.config); delete config.baseUrl;
        if (v.baseUrl.trim()) config.baseUrl = v.baseUrl.trim();
        if (p.code === 'ninjaone') { delete config.webUrl; if (v.webUrl.trim()) config.webUrl = v.webUrl.trim(); }
        if (p.code === 'bitwarden') { config.push = !!v.push; if (!v.push) delete config.sendNew; }
        var turned = p.code === 'bitwarden' && v.push && !n && !(existing.config || {}).push;
        var body = { name: v.name.trim(), companyId: v.companyId || null, config: config, schedule: v.schedule };
        var creds = {}, any = false;
        p.auth.fields.forEach(function (f) { var val = String(v['cred_' + f.key] || '').trim(); if (val) { creds[f.key] = val; any = true; } });
        if (any) body.credentials = creds;
        if (v.clearCredentials) body.clearCredentials = true;
        var req = n ? Api.post(I, Object.assign({ provider: p.code }, body)) : Api.put(I + '/' + encodeURIComponent(existing.id), body);
        Api.try(req, n ? 'Connected ' + p.name : 'Saved ' + v.name.trim()).then(function (r) { if (r) { A.closeModal(); return refreshed().then(function () { if (turned && find(r.id)) preview(find(r.id)); }); } });
        return false;
      } });
  }
  function runsModal(i) {
    Api.get(I + '/' + encodeURIComponent(i.id) + '/runs').then(function (r) {
      var rows = r.items || [];
      var row = function (x) {
        return '<tr><td>' + esc(syncLabel(i, x.sync)) + '</td><td>' + pill(x.status, x.status === 'ok' ? '' : 'background:var(--flag-red);color:#fff') + '</td><td>' + when(x.startedAt) + '</td><td>' + (x.status === 'running' ? '…' : (x.fetched || 0) + ' fetched · ' + (x.upserted || 0) + ' stored') + '</td><td class="muted">' + esc(x.error || x.note || '') + '</td></tr>';
      };
      A.modal({ title: 'Runs · ' + i.name, cancel: 'Close', body: rows.length ? '<div class="table-wrap"><table class="data"><thead><tr><th>Sync</th><th>Status</th><th>Started</th><th>Objects</th><th>Details</th></tr></thead><tbody>' + rows.map(row).join('') + '</tbody></table></div>' : '<div class="empty"><p>No runs yet</p></div>' +
        note('Runs happen on the schedule and when you press “Sync now”. The last 50 are kept.') });
    }, function (e) { A.toast(e.message); });
  }
  function objectsModal(i) {
    Api.get(I + '/' + encodeURIComponent(i.id) + '/objects').then(function (r) {
      var items = r.items || [], byKind = {};
      items.forEach(function (o) { (byKind[o.kind] = byKind[o.kind] || []).push(o); });
      var body = Object.keys(byKind).sort().map(function (k) {
        return '<h3 style="margin:12px 0 6px">' + esc(k) + ' (' + byKind[k].length + ')</h3><div class="table-wrap"><table class="data"><thead><tr><th>Name</th><th>External ID</th><th>Last seen</th><th>Data</th></tr></thead><tbody>' +
          byKind[k].map(function (o) { return '<tr><td>' + esc(o.name) + '</td><td class="mono">' + esc(o.externalId) + '</td><td>' + when(o.lastSeenAt) + '</td><td><details><summary class="small">JSON</summary><pre class="mono small" style="white-space:pre-wrap;max-width:360px">' + esc(JSON.stringify(o.data, null, 1)) + '</pre></details></td></tr>'; }).join('') + '</tbody></table></div>';
      }).join('') || '<div class="empty"><p>Nothing pulled yet</p></div>';
      A.modal({ title: 'Objects · ' + i.name, cancel: 'Close', body: body + note(W('Pulled objects wait here until they are mapped onto clients and records (next phase).')) });
    }, function (e) { A.toast(e.message); });
  }
  function preview(i) {
    if (i.provider === 'ninjaone') {
      A.docs.preview(i, function (send) {
        var what = (i.config || {}).fields ? undefined : 'docs'; /* custom fields need the devices first */
        if (send === undefined) return sync(i, what);
        Api.try(Api.put(I + '/' + encodeURIComponent(i.id), { config: Object.assign({}, i.config, { docsNew: send }) }), send ? null : 'New documents stay in Atlas').then(function (r) { if (!r) return; if (send) sync(r, what); else refreshed(); });
      });
      return;
    }
    A.bw.preview(i, function (sendNew) {
      if (sendNew === undefined) return sync(i);
      Api.try(Api.put(I + '/' + encodeURIComponent(i.id), { config: Object.assign({}, i.config, { sendNew: sendNew }) }), sendNew ? null : 'New passwords stay in Atlas').then(function (r) { if (!r) return; if (sendNew) sync(r); else refreshed(); });
    });
  }
  /* Which client each Bitwarden collection or folder, or NinjaOne organization, belongs to. */
  function mapModal(i) {
    var m = MAPPED[i.provider], orgs = i.provider !== 'bitwarden', homes = !orgs && (i.config || {}).push;
    Api.get(I + '/' + encodeURIComponent(i.id) + '/sources').then(function (r) {
      var items = r.items || [], clients = (A.db.companies || []).slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
      if (!items.length) { A.modal({ title: W('Clients · ') + i.name, cancel: 'Close', body: '<div class="empty"><p>' + m.none + ' Press “Sync now” first.</p></div>' }); return; }
      var none = i.companyId ? companyName(i.companyId) + ' (the whole connection)' : 'Do not import';
      var clientOf = function (s) { return s.companyId || s.suggestedCompanyId || ''; };
      var alone = function (s) { return !!clientOf(s) && items.filter(function (x) { return clientOf(x) === clientOf(s); }).length === 1; }; /* a client's only collection is where its new passwords go */
      var row = function (s, n) {
        var cur = clientOf(s);
        return '<tr><td>' + icon(m.single ? 'signal' : orgs ? 'store' : s.kind === 'folder' ? 'folder' : 'lock', 'icon--sm') + ' ' + esc(s.name) + (m.single ? '' : '<p class="small muted">' + s.items + ' ' + (s.items === 1 || !m.items ? m.item + (s.items === 1 ? '' : 's') : m.items) + (s.kind === 'folder' ? ' · folder' : '') + '</p>') + '</td><td><select class="input" name="src' + n + '" aria-label="Client for ' + esc(s.name) + '"><option value="">' + esc(none) + '</option>' + (orgs && !m.single && !cur ? '<option value="+">+ Create “' + esc(s.name) + '”</option>' : '') +
          clients.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === cur ? ' selected' : '') + '>' + esc(c.name) + (c.id === s.suggestedCompanyId ? ' (suggested)' : '') + '</option>'; }).join('') + '</select></td>' + (homes ? '<td><label class="check"><input type="checkbox" name="home' + n + '"' + (s.home || alone(s) ? ' checked' : '') + '><span class="sr-only">New passwords go to ' + esc(s.name) + '</span></label></td>' : '') + '</tr>';
      };
      A.modal({ title: W('Clients · ') + i.name, submit: 'Save and sync', wide: !!m.single, body: (orgs && !m.single && items.some(function (s) { return !s.companyId && !s.suggestedCompanyId; }) ? '<p style="margin-bottom:12px"><button type="button" class="btn" data-act="int-map-create">' + icon('plus', 'icon--sm') + 'Create clients for the rest</button></p>' : '') + '<div class="table-wrap"><table class="data"><thead><tr><th>' + m.from + W('</th><th>Client in Atlas</th>') + (homes ? '<th>New ones go here</th>' : '') + '</tr></thead><tbody>' + items.map(row).join('') + '</tbody></table></div>' +
          note(m.note + (homes ? W(' New passwords made in Atlas go to the client’s collection. Tick one where a client has several.') : '')),
        onSubmit: function (v) {
          var taken = {}, twice = homes && items.some(function (s, n) { var c = v['src' + n]; if (!c || !v['home' + n]) return false; if (taken[c]) return true; taken[c] = 1; return false; });
          if (twice) { A.toast(W('Tick only one collection per client'), true); return false; }
          var body = { items: items.map(function (s, n) { var c = v['src' + n]; return c === '+' ? { kind: s.kind, id: s.id, companyId: null, create: true } : Object.assign({ kind: s.kind, id: s.id, companyId: c || null }, homes ? { home: !!v['home' + n] } : {}); }) };
          Api.try(Api.put(I + '/' + encodeURIComponent(i.id) + '/sources', body), null).then(function (r2) { if (r2) { A.closeModal(); sync(i, null, true); } });
          return false;
        } });
    }, function (e) { A.toast(e.message); });
  }
  /* What a finished sync says: what changed, what waits for a client, and what the provider did not give. */
  function outcome(i, runs) {
    var facts = [], sums = {}, waits = '', rest = [], ask = false, m = MAPPED[i.provider], failed = runs.filter(function (x) { return x.status !== 'ok'; });
    if (failed.length === runs.length) runs = failed = runs.slice(0, 1); /* the later parts build on the first, so its reason is the one that counts */
    runs.forEach(function (x) {
      (x.note || '').split(/, (?![^(]*\))/).forEach(function (part) {
        var w = /^(\d+)(?: (\w+))? not mapped to a client$/.exec(part), n = w && +w[1];
        if (w) waits = n.toLocaleString() + ' ' + (w[2] || (n === 1 ? m.item : m.items || m.item + 's')) + W(n === 1 ? ' waits for a client' : ' wait for a client');
        else if (/^\d+ (refused|uploaded files?|needs? a decision)/.test(part)) { ask = ask || !/uploaded/.test(part); rest.push(part); }
        else if (/^\d+ /.test(part)) { var said = part.replace(/^\d+ /, ''); if (!(said in sums)) facts.push(said); sums[said] = (sums[said] || 0) + parseInt(part, 10); }
        else if (part) rest.push(part);
      });
    });
    facts = facts.map(function (x) { return sums[x].toLocaleString() + ' ' + x; }); /* the parts of a sync, added up */
    if (waits) rest = rest.filter(function (x) { return x !== 'no device belongs to a client yet'; });
    var other = rest.join(', ');
    return { waits: !!waits, state: failed.length ? 'bad' : other && (ask || !/^\d+ uploaded files? [^,]*$/.test(other)) ? 'warn' : 'ok', fresh: facts.some(function (x) { return / only in Atlas$/.test(x); }),
      title: !failed.length ? i.name + ' synced' : failed.length < runs.length ? i.name + ' synced only in part' : i.name + ' could not sync',
      lines: failed.map(function (x) { return (runs.length > 1 ? syncLabel(i, x.sync) + ': ' : '') + (x.error || 'The run failed'); })
        .concat(facts.length ? facts.join(' · ') : failed.length || waits || other ? [] : 'Everything is up to date', waits || [], other ? other.charAt(0).toUpperCase() + other.slice(1) : []) };
  }
  function sync(i, syncKey, mapped) {
    var url = I + '/' + encodeURIComponent(i.id), p = provider(i.provider), steps = (p ? p.syncs : []).filter(function (s) { return (!syncKey || s.key === syncKey) && (!s.needs || (i.config || {})[s.needs]); }), at = -1, first = !i.lastRunAt, session = A.session;
    var say = function (o) { if (A.signedIn() && A.session === session) A.card('sync-' + i.id, Object.assign({ logo: A.providerLogo(i.provider, true) }, o)); };
    var step = function (n) { if (n === at || !steps[n]) return; at = n; say({ state: 'busy', begin: !n, title: 'Syncing ' + i.name, lines: [steps[n].label + (steps.length > 1 ? ' · ' + (n + 1) + ' of ' + steps.length : '')], steps: { done: n, of: steps.length } }); };
    /* The sync goes on in the server; the page asks how it goes. A request held open that long would be cut off by a
       proxy or a tunnel (504), and so may one of these questions: a few without an answer mean nothing. */
    var silent = 0;
    var follow = function () {
      return new Promise(function (r) { setTimeout(r, 1500); }).then(function () {
        if (!A.signedIn() || A.session !== session) return { runs: [] };
        return Api.get(url + '/sync').then(function (r) {
          silent = 0; if (!r.running) { if (r.error) throw new Error(r.error); return r; }
          steps.forEach(function (s, n) { if (s.key === r.at && n > at) step(n); }); return follow();
        }, function (e) { if (e.ended || e.status && e.status < 500 || ++silent > 20) throw e; return follow(); });
      });
    };
    var again = ['Try again', function () { sync(find(i.id) || i, syncKey, mapped); }], history = ['See runs', function () { runsModal(i); }];
    S.busy[i.id] = 'sync'; A.render(); if (steps.length) step(0); else say({ state: 'busy', begin: true, title: 'Syncing ' + i.name, steps: { done: 0, of: 1 } });
    Api.post(url + '/sync', syncKey ? { sync: syncKey, wait: false } : { wait: false }).then(function (r) { return r.running ? follow() : r; }).then(function (r) {
      delete S.busy[i.id]; if (A.session !== session) return;
      var o = outcome(i, r.runs || []), ask = o.waits && first && !mapped && !A.modalDirty();
      o.actions = o.state === 'bad' ? [again, history] : [].concat(o.waits && !ask ? [[W('Map clients'), function () { mapModal(i); }]] : [], o.fresh ? [['Look at them', function () { preview(find(i.id) || i); }]] : [], o.state === 'warn' ? [history] : []);
      say(o); return refreshed().then(function () { if (ask && !A.modalDirty()) mapModal(i); });
    }, function (e) {
      delete S.busy[i.id];
      if (!e.ended && A.session === session) { say({ state: 'bad', title: i.name + ' could not sync', lines: [Api.words(e)], actions: [again] }); refresh(); }
    });
  }

  A.syncing = function (id) { return !!S.busy[id]; };
  /* For the assistant, on any page. */
  A.syncDocs = function (id) { return Api.get(I + '/' + encodeURIComponent(id)).then(function (i) { sync(i, 'docs'); }); };

  /* ---------- actions ---------- */
  var ACTS = { 'int-new': 1, 'int-edit': 1, 'int-test': 1, 'int-sync': 1, 'int-map': 1, 'int-map-create': 1, 'int-preview': 1, 'bw-list': 1, 'docs-list': 1, 'docs-setup': 1, 'docs-map': 1, 'docs-signout': 1, 'int-runs': 1, 'int-objects': 1, 'int-pause': 1, 'int-resume': 1, 'int-del': 1, 'exp-activity': 1, demo: 1 };
  function handles(act, el) {
    if (!remote()) return false;
    if (act === 'demo') return el.getAttribute('data-what') === 'Refreshing an integration';
    return !!ACTS[act];
  }
  function click(act, el, e) {
    var d = function (k) { return el.getAttribute('data-' + k); }, i;
    switch (act) {
      case 'int-new':
        e.preventDefault();
        if (d('provider')) connectForm(null, d('provider'));
        else if (!S.providers.length) A.toast('Loading providers…');
        else A.modal({ title: 'Connect a provider', submit: 'Next', body: field('Provider', 'provider', S.providers[0].code, { type: 'select', options: S.providers.map(function (p) { return [p.code, p.name]; }) }),
          onSubmit: function (v) { connectForm(null, v.provider); return false; } });
        break;
      case 'int-edit': i = find(d('id')); if (i) connectForm(i); break;
      case 'int-test':
        i = find(d('id')); if (!i) break;
        S.busy[i.id] = 'test'; A.render();
        Api.post(I + '/' + encodeURIComponent(i.id) + '/test', {}).then(function (r) { A.toast(i.name + ': ' + (r.message || 'connected')); }, function (e2) { A.toast(e2.message); }).then(function () { delete S.busy[i.id]; return refreshed(); });
        break;
      case 'int-sync': i = find(d('id')); if (i) { if (!S.busy[i.id]) sync(i); } else { var id = d('id'); if (S.busy[id]) break; S.busy[id] = 'sync'; A.render(); refresh().then(function () { delete S.busy[id]; var x = find(id); if (x) sync(x); else { A.toast('The connection could not be read. Try again.', true); A.render(); } }); } break; /* outside its own page the list is not there yet */
      case 'int-map': i = find(d('id')); if (i) mapModal(i); break;
      case 'int-preview': i = find(d('id')); if (i) preview(i); break;
      case 'bw-list': i = find(d('id')); if (i) A.bw.open(i); break;
      case 'docs-setup': i = find(d('id')); if (i) A.docs.setup(i, function (r, docs, fields, scripts, contacts) { refreshed().then(function () { var x = find(r.id); if (!x) return; if (docs) preview(x); else if (fields || scripts && contacts) sync(x); else if (scripts || contacts) sync(x, scripts ? 'scripts' : 'contacts'); }); }); break;
      case 'docs-signout': Api.try(Api.del(I + '/' + encodeURIComponent(d('id')) + '/signin'), 'Atlas no longer reads passwords from NinjaOne').then(function (r) { if (r) { A.closeModal(); refreshed(); } }); break;
      case 'docs-map': i = find(d('id')); if (i) A.docs.mapping(i, function () { sync(i, 'docs'); }); break;
      case 'docs-list': i = find(d('id')); if (i) A.docs.open(i); break;
      case 'int-map-create':
        Array.prototype.forEach.call(document.querySelectorAll('#modal-form select'), function (s) { if (!s.value && s.querySelector('option[value="+"]')) s.value = '+'; });
        break;
      case 'int-runs': i = find(d('id')); if (i) runsModal(i); break;
      case 'int-objects': i = find(d('id')); if (i) objectsModal(i); break;
      case 'int-pause': case 'int-resume':
        i = find(d('id')); if (!i) break;
        Api.try(Api.put(I + '/' + encodeURIComponent(i.id), { status: act === 'int-pause' ? 'paused' : 'active' }), null).then(function (r) { if (r) refreshed(act === 'int-pause' ? 'Paused ' + i.name : 'Resumed ' + i.name); });
        break;
      case 'int-del':
        i = find(d('id')); if (!i) break;
        A.confirm('Delete connection', 'Delete “' + i.name + '"? ' + (i.provider === 'bitwarden' ? 'Passwords already copied stay in Atlas as ordinary records and stop following Bitwarden.' : i.provider === 'ninjaone' ? 'The assets and articles stay in Atlas and stop following NinjaOne.' : 'Its pulled objects and runs are removed.') + ' Nothing is deleted at the provider.', 'Delete', function () {
          Api.try(Api.del(I + '/' + encodeURIComponent(i.id)), 'Deleted ' + i.name).then(function (r) { if (r) refreshed(); });
        });
        break;
      case 'demo':   /* the header's integration refresh button */
        var name = (d('id') || el.getAttribute('aria-label') || '').replace(/^Refresh /, ''), hit = (S.items || []).filter(function (x) { return x.name === name; })[0];
        if (hit) { if (!S.busy[hit.id]) sync(hit); }
        else if (S.items == null) Api.get(I).then(function (r) { S.items = r.items || []; S.providers = r.providers || []; var x = S.items.filter(function (y) { return y.name === name; })[0]; if (x) sync(x); else A.toast('No connection called ' + name); }, function () {});
        else A.toast('No connection called ' + name);
        break;
    }
  }
  /* Activity CSV: every row the server has, not only the 60 in the workspace. */
  function exportActivity() {
    Api.get('/api/activity').then(function (r) {
      var cell = function (v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
      var rows = [['record', 'action', 'user', 'when']].concat((r.items || []).map(function (a) { return [a.title, a.action, a.who, a.at]; }));
      var url = URL.createObjectURL(new Blob([rows.map(function (x) { return x.map(cell).join(','); }).join('\n') + '\n'], { type: 'text/csv' })), a = document.createElement('a');
      a.href = url; a.download = 'activity-export.csv'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000); A.toast('Downloaded activity-export.csv');
    }, function (e) { A.toast(e.message || 'Export failed'); });
  }

  var adminClick = A.extraClick;
  A.extraClick = function (act, el, e) {
    if (!handles(act, el)) return adminClick && adminClick(act, el, e);
    if (act === 'exp-activity') return exportActivity();
    return click(act, el, e);
  };
  /* `demo` is answered inside app-main.js's own switch, so the header's refresh button is caught on the way down. */
  document.addEventListener('click', function (e) {
    if (!remote()) return;
    var el = e.target.closest('[data-act="demo"]');
    if (!el || !handles('demo', el)) return;
    e.preventDefault(); e.stopPropagation(); click('demo', el, e);
  }, true);
})();
