/* Getting data out: the handoff document of a client, QR labels, backups to S3, and the API reference. Server only. */
(function () {
  'use strict';
  var A = window.App, V = A.views, UI = A.ui, H = A.h, W = A.words, esc = A.esc, icon = A.icon, btn = H.btn, enc = encodeURIComponent;

  /* ================= handoff document ================= */
  var PARTS = [['notes', 'Quick notes'], ['assets', 'Assets'], ['articles', 'Articles'], ['processes', 'Processes'], ['networks', 'Networks'], ['racks', 'Racks'], ['websites', 'Websites'], ['passwords', 'Passwords, without their values'], ['secrets', 'Password values, readable']];
  var secrets = {};
  function handoff(c) {
    var on = UI.handoff || (UI.handoff = { notes: 1, assets: 1, articles: 1, processes: 1, networks: 1, racks: 1, websites: 1, passwords: 1 }), db = A.db, own = function (k) { return db[k].filter(function (x) { return x.company === c.id && !x.archived; }); };
    var part = function (title, html) { return html ? '<section class="handoff__part"><h2>' + esc(title) + '</h2>' + html + '</section>' : ''; };
    var table = function (cols, rows) { return rows.length ? '<div class="handoff__table"><table class="data"><thead><tr>' + cols.map(function (x) { return '<th>' + x + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.map(function (r) { return '<tr>' + r.map(function (x) { return '<td>' + (esc(x) || '—') + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>' : ''; };
    var rows = function (list) { return '<dl class="handoff__dl">' + list.filter(function (x) { return x[1]; }).map(function (x) { return '<dt>' + esc(x[0]) + '</dt><dd>' + x[1] + '</dd>'; }).join('') + '</dl>'; };
    var addr = A.addressLines(c).map(function (l) { return l.join(', '); }).join(', ');
    var doc = '<header class="handoff__head">' + A.logoTile(c) + '<div><h1>' + esc(c.name) + '</h1><p>Documentation by ' + esc(db.instance) + ', ' + A.date(A.now().slice(0, 10)) + '</p></div></header>' + rows([['Address', esc(addr)], ['Phone', esc(c.phone)], ['Website', esc(c.website)], [W('Client ID Number'), esc(c.idNumber)]]) +
      (on.notes && c.notes ? part('Notes', '<div class="rich">' + A.show(c.notes) + '</div>') : '') +
      (on.assets ? db.layouts.map(function (l) { return part(l.name, own('assets').filter(function (a) { return a.layout === l.id; }).map(function (a) { return '<article class="handoff__item"><h3>' + esc(a.name) + '</h3>' + rows(a.fields.filter(function (f) { return f.l && f.t !== 'secret'; }).map(function (f) { return [f.l, f.html ? '<div class="rich">' + A.show(f.html) + '</div>' : esc(A.fieldText(f)).replace(/\n/g, '<br>')]; })) + '</article>'; }).join('')); }).join('') : '') +
      (on.networks ? part('Networks', table(['Range', 'Name', 'VLAN', 'Role', 'In use'], own('networks').map(function (n) { return [n.cidr, n.name, n.vlan, n.role, n.utilization]; })) + own('networks').filter(function (n) { return n.addresses.length; }).map(function (n) { return '<h3>' + esc(n.cidr + ' ' + n.name) + '</h3>' + table(['Address', 'Name', 'Status', 'MAC address'], n.addresses.map(function (x) { return [x.address, x.name, x.status, x.mac]; })); }).join('')) : '') +
      (on.racks ? part('Racks', own('racks').map(function (r) { return '<h3>' + esc(r.name) + ' (' + r.height + 'U)</h3>' + table(['Unit', 'Device'], Object.keys(r.units).map(Number).sort(function (a, b) { return b - a; }).map(function (u) { var x = r.units[u], a = x.a && A.asset(x.a); return [u, a ? a.name : x.r ? 'Reserved for ' + x.r : 'Device']; })); }).join('')) : '') +
      (on.websites ? part('Websites', table(['Address', 'Domain until', 'Certificate until', 'Notes'], own('websites').map(function (w) { return [w.name, w.domainExpires ? A.date(w.domainExpires) : '', w.sslExpires ? A.date(w.sslExpires) : '', w.notes]; }))) : '') +
      (on.passwords || on.secrets ? part('Passwords', table(['Name', 'User name', 'Address'].concat(on.secrets ? ['Password'] : []), own('passwords').map(function (p) { return [p.name, p.username, p.url || ''].concat(on.secrets ? [secrets[p.id] === undefined ? '…' : secrets[p.id]] : []); }))) : '') +
      (on.processes ? part('Processes', own('processes').map(function (p) { return '<article class="handoff__item"><h3>' + esc(p.name) + '</h3>' + (p.desc ? '<p>' + esc(p.desc) + '</p>' : '') + '<ol>' + (p.tasks || []).map(function (t) { return '<li><strong>' + esc(t.name) + '</strong><ul>' + (t.subs || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul></li>'; }).join('') + '</ol></article>'; }).join('')) : '') +
      (on.articles ? part('Articles', own('articles').map(function (a) { return '<article class="handoff__item"><h3>' + esc(a.name) + '</h3><div class="rich">' + A.show(a.html) + '</div></article>'; }).join('')) : '');
    var main = H.crumbs([[W('Clients'), '#/c'], [c.name, '#/c/' + c.id], ['Handoff document']]) + '<section class="card no-print" style="padding:16px;margin-bottom:16px"><h2>Handoff document</h2><p class="muted" style="margin:4px 0 12px">Everything about ' + esc(c.name) + ' in one document. Choose “Save as PDF” in the print window.</p><div class="boxes">' + PARTS.filter(function (p) { return p[0] !== 'secrets' && p[0] !== 'passwords' || A.canUsePasswords(c.id); }).map(function (p) { return '<label class="check"><input type="checkbox" data-act="handoff-part" data-id="' + esc(c.id) + '" value="' + p[0] + '"' + (on[p[0]] ? ' checked' : '') + '>' + p[1] + '</label>'; }).join('') + '</div><p style="margin-top:12px">' + '<button type="button" class="btn btn--primary" data-act="print"' + (on.secrets && waiting ? ' disabled' : '') + '>' + icon('print', 'icon--sm') + (on.secrets && waiting ? 'Reading the passwords…' : 'Print or save as PDF') + '</button></p>' + (on.secrets && failed.length ? '<p class="form-alert" role="alert">These could not be read and are missing below: ' + esc(failed.join(', ')) + '</p>' : '') + '</section><div class="card handoff">' + doc + '</div>';
    return { nav: 'c', title: 'Handoff ' + c.name, html: H.shell(H.clientSidebar(c, ''), main) };
  }
  var waiting = false, failed = [];
  function loadSecrets(cid) {
    var list = A.db.passwords.filter(function (p) { return p.company === cid && p.hasPassword; }); waiting = true; failed = []; A.render();
    return list.reduce(function (before, p) { return before.then(function () { return Api.get('/api/passwords/' + enc(p.id) + '/reveal').then(function (r) { secrets[p.id] = r.password; }, function () { secrets[p.id] = 'could not be read'; failed.push(p.name); }); }); }, Promise.resolve()).then(function () { A.db.passwords.forEach(function (p) { if (secrets[p.id] === undefined) secrets[p.id] = ''; }); waiting = false; A.render(); });
  }
  window.addEventListener('hashchange', function () { if (!/\/handoff$/.test(location.hash)) { secrets = {}; if (UI.handoff) delete UI.handoff.secrets; } });

  /* ================= QR labels ================= */
  var SIZES = [['62x29', '62 × 29 mm (Brother, Dymo)'], ['54x25', '54 × 25 mm'], ['70x37', '70 × 37 mm, 24 on a sheet of A4'], ['67x25', '66.7 × 25.4 mm, 30 on a Letter sheet (Avery 5160)']];
  V.labels = function () {
    var ids = UI.labelIds || [], size = UI.labelSize || '62x29', dim = size.split('x'), list = ids.map(function (i) { return A.asset(i); }).filter(Boolean), base = A.address();
    var serial = function (a) { var f = a.fields.filter(function (x) { return x.l && x.t !== 'secret' && /^(serial number|service tag|asset tag)$/i.test(x.l) && x.v; })[0]; return f ? f.v : ''; };
    return { nav: '', title: 'QR labels', html: '<div class="page"><div class="titlebar no-print"><div class="titlebar__name"><span class="icon-tile">' + icon('c:labels') + '</span><h1>QR labels</h1></div></div><p class="page-desc no-print">Stick them on the devices. Scanning one opens the asset in Atlas, after signing in.</p><section class="card no-print" style="padding:22px 24px;margin-bottom:16px">' +
      (list.length ? '<label class="field" style="max-width:360px"><span>Size of a label</span><select data-act="label-size">' + SIZES.map(function (s) { return '<option value="' + s[0] + '"' + (s[0] === size ? ' selected' : '') + '>' + s[1] + '</option>'; }).join('') + '</select></label>' + btn('Print ' + list.length + (list.length === 1 ? ' label' : ' labels'), 'print', '', 'print', 'btn--primary') : '<p>Tick assets in a list and choose “QR labels”.</p>') + '</section>' +
      '<div class="qr-sheet" style="--w:' + dim[0] + 'mm;--h:' + dim[1] + 'mm">' + list.map(function (a) { var c = A.company(a.company), s = serial(a); return '<div class="qr-label">' + QR.svg(base + '/#/a/' + a.id, 96, 'QR code for ' + esc(a.name)) + '<div><strong>' + esc(a.name) + '</strong><span>' + esc(c ? c.name : '') + '</span>' + (s ? '<span>' + esc(s) + '</span>' : '') + '</div></div>'; }).join('') + '</div></div>' };
  };
  var bulk0 = A.extraBulk;
  A.extraBulk = function (act, ids) { if (act !== 'labels') return bulk0 && bulk0(act, ids); UI.labelIds = ids; location.hash = '#/labels'; };

  /* ================= backups ================= */
  var B = null;
  function size(n) { return n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1) + ' MB'; }
  function loadBackup() { return Api.get('/api/admin/backup').then(function (r) { B = r; A.render(); }, function (e) { A.toast(e.message, true); }); }
  A.backupCard = function () {
    if (!B) { loadBackup(); return ''; }
    var ready = B.bucket && B.hasSecret, last = B.runs[0];
    return '<section class="card"><div class="line" style="border:0;align-items:flex-start"><div><h2 style="margin-bottom:4px">Backup to S3 <span class="pill' + (B.schedule === 'off' ? '' : ' pill--ok') + '">' + { off: 'Off', daily: 'Every day', weekly: 'Every week' }[B.schedule] + '</span></h2><p class="muted">The whole database and all files, to AWS or any storage that speaks S3. ' + (last ? 'Last: ' + A.date(last.at, true) + (last.status === 'ok' ? ', ' + size(last.size) + (last.files ? ' and ' + last.files + ' new files' : '') : last.status === 'running' ? ', running' : '') : '') + '</p>' + (last && last.error ? '<p style="color:var(--danger)">' + esc(last.error) + '</p>' : '') + '</div><div class="btn-group">' + btn('Configure', 'backup-edit', '', 'gear') + (ready ? btn('Back up now', 'backup-run', '', 'play', 'btn--primary') : '') + '</div></div>' +
      '<p class="note">Passwords stay encrypted in the backup. To use it you need the server’s <span class="mono">ATLAS_SECRET</span>, so keep a copy of that somewhere else. How to restore is in docs/BACKEND.md.</p></section>';
  };
  function backupForm() {
    A.modal({ title: 'Backup to S3', body: A.field('When', 'schedule', B.schedule, { type: 'select', options: [['off', 'Only by hand'], ['daily', 'Every day'], ['weekly', 'Every week']] }) + A.field('Address of the storage', 'endpoint', B.endpoint || 'https://s3.us-east-1.amazonaws.com') + A.field('Region', 'region', B.region) + A.field('Bucket', 'bucket', B.bucket) + A.field('Folder in the bucket', 'prefix', B.prefix) + A.field('Access key', 'accessKey', B.accessKey) +
        '<label class="field"><span>Secret key</span><input type="password" name="secretKey" autocomplete="new-password" placeholder="' + (B.hasSecret ? 'Unchanged if left blank' : '') + '"></label>' + A.field('How many copies of the database to keep', 'keep', B.keep) + '<p class="note">The key needs to read, write, delete and list in this bucket. Saving also tests it.</p>',
      onSubmit: function (d) {
        d.keep = parseInt(d.keep, 10) || 0; var test = d.bucket.trim() !== '';
        A.toast('Saving…'); Api.try(Api.put('/api/admin/backup', d).then(function (r) { B = r; return test ? Api.post('/api/admin/backup/test') : r; }), test ? 'Saved. The bucket can be used' : 'Saved').then(function (r) { if (r) A.closeModal(); A.render(); A.adminAgain(); }); return false;
      } });
  }

  /* ================= API reference ================= */
  var docs = null;
  function docsPage() {
    if (!docs) { Api.get('/api/openapi.json').then(function (r) { docs = r; A.render(); }, function () {}); }
    var groups = {}, base = A.address();
    if (docs) Object.keys(docs.paths).forEach(function (p) { Object.keys(docs.paths[p]).forEach(function (m) { var x = docs.paths[p][m]; (groups[x.tags[0]] = groups[x.tags[0]] || []).push([m.toUpperCase(), p, x.summary, x.requestBody && x.requestBody.content['application/json'].example]); }); });
    var main = H.listHead([['Admin', '#/admin'], ['API Keys', '#/admin/api-keys'], ['Reference']], 'c:api-keys', 'API reference', '', '<a class="btn" href="/api/openapi.json" download="atlas-openapi.json">' + icon('file', 'icon--sm') + 'OpenAPI file</a>') + '<div class="api-docs">' +
      '<section class="card" style="padding:16px"><h2>Start</h2><p>Create a key under ' + H.link('#/admin/api-keys', 'API Keys') + ' and send it with every request. Answers are JSON.</p><pre class="mono">curl -H "X-API-Key: atlas_…" ' + esc(base) + '/api/companies\n\ncurl -X POST -H "X-API-Key: atlas_…" -H "Content-Type: application/json" \\\n  -d \'{"name": "Acme"}\' ' + esc(base) + '/api/companies</pre><p class="muted">A key can do what the person who made it can. Limited to one client, it reaches that client only. Errors look like <span class="mono">{"error": {"code", "message", "details"}}</span>.</p></section>' +
      '<section class="card" style="padding:16px"><h2>For AI assistants (MCP)</h2><p>Atlas is an MCP server at <span class="mono">' + esc(base) + '/api/mcp</span>. It takes the same key as <span class="mono">Authorization: Bearer</span>, can search and read the documentation, and never hands out passwords.</p></section>' +
      (docs ? Object.keys(groups).map(function (g) { return '<section class="card" style="padding:16px"><h2>' + esc(g) + '</h2>' + groups[g].map(function (x) { return '<details><summary><span class="api-m api-m--' + x[0].toLowerCase() + '">' + x[0] + '</span> <span class="mono">' + esc(x[1]) + '</span> <span class="muted">' + esc(x[2]) + '</span></summary>' + (x[3] ? '<pre class="mono">' + esc(JSON.stringify(x[3], null, 2)) + '</pre>' : '<p class="muted small">Needs no body.</p>') + '</details>'; }).join('') + '</section>'; }).join('') : '<p class="muted">Loading…</p>') + '</div>';
    return { nav: 'admin', title: 'API reference', html: H.shell('', main) };
  }

  /* ================= hooks ================= */
  var section0 = V.clientSection, admin0 = V.admin;
  V.clientSection = function (c, key, sub) { return A.remote && key === 'handoff' ? handoff(c) : section0(c, key, sub); };
  V.admin = function (key) { return A.remote && key === 'api-docs' ? docsPage() : admin0(key); };
  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    if (A.remote) switch (act) {
      case 'handoff': location.hash = '#/c/' + el.getAttribute('data-id') + '/handoff'; return;
      case 'qr-one': UI.labelIds = [el.getAttribute('data-id')]; location.hash = '#/labels'; return;
      case 'backup-edit': if (B) backupForm(); else loadBackup().then(function () { if (B) backupForm(); }); return;
      case 'backup-run': A.toast('Backing up…'); Api.try(Api.post('/api/admin/backup/run'), 'Backup finished').then(loadBackup).then(A.adminAgain); return;
    }
    return click0 && click0(act, el, e);
  };
  var change0 = A.extraChange;
  A.extraChange = function (act, el) {
    if (act === 'label-size') { UI.labelSize = el.value; A.render(); return; }
    if (act !== 'handoff-part') return change0 && change0(act, el);
    var cid = el.getAttribute('data-id');
    if (el.value === 'secrets' && el.checked) { el.checked = false; A.confirm('Readable passwords', 'The document will show every password of this client in plain text, and each one is written to the activity log. Keep the printout and the PDF safe.', 'Show them', function () { UI.handoff.secrets = 1; A.render(); loadSecrets(cid); }); return; }
    if (el.checked) UI.handoff[el.value] = 1; else { delete UI.handoff[el.value]; if (el.value === 'secrets') secrets = {}; } A.render();
  };
})();
