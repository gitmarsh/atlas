/* Slice B against the backend: companies, assets (forms, comments, import), record meta (flags, favorites,
   recents, relations, deletes). Loaded after app-more.js. Every hook checks App.remote first, so the
   standalone prototype keeps its local behaviour. Shared helpers: A.apiB.clientForm / assetForm / flagForm /
   commentForm / flagDel / bulk are called from the guards in app-main.js. */
(function () {
  'use strict';
  var A = window.App, B = A.apiB = {}, V = A.views, H = A.h, esc = A.esc, icon = A.icon;
  var remote = function () { return !!A.remote; };
  function reload() { return A.loadRemote().then(function () { A.render(); }); }
  function find(list, id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }
  function upsert(list, row) { for (var i = 0; i < list.length; i++) if (list[i].id === row.id) { list[i] = row; return; } list.push(row); }
  function without(list, ids) { return list.filter(function (r) { return ids.indexOf(r.id) < 0; }); }
  function note(text) { return '<p class="note">' + esc(text) + '</p>'; }
  var SAVED = 'Saved on the server.';

  /* ---------- companies ---------- */
  var COMPANY_KEYS = ['name', 'type', 'idNumber', 'address', 'city', 'state', 'zip', 'phone', 'fax', 'website'];
  B.clientForm = function (c) {
    var n = !c; c = c || { type: 'Client' };
    A.modal({ title: n ? 'New Client' : 'Edit ' + c.name, submit: n ? 'Create' : 'Save',
      body: A.field('Name', 'name', c.name, { required: true }) + A.field('Type', 'type', c.type) + A.field('Client ID Number', 'idNumber', c.idNumber) + A.field('Address', 'address', c.address, { type: 'textarea' }) +
        A.field('City', 'city', c.city) + A.field('State/Province', 'state', c.state) + A.field('Postal code', 'zip', c.zip) + A.field('Phone', 'phone', c.phone) + A.field('Fax', 'fax', c.fax) + A.field('Website', 'website', c.website) + note(SAVED),
      onSubmit: function (d) {
        if (!d.name.trim()) return false;
        var body = {}; COMPANY_KEYS.forEach(function (k) { body[k] = d[k].trim(); });
        var p = n ? Api.post('/api/companies', body) : Api.put('/api/companies/' + c.id, body);
        Api.try(p, n ? 'Client created' : 'Client saved').then(function (row) {
          if (!row) return;
          if (n) { A.db.companies.push(row); A.closeModal(); location.hash = '#/c/' + row.id; }
          else { upsert(A.db.companies, row); A.closeModal(); A.render(); }
        });
        return false;
      } });
  };
  /* Archive / restore / bulk delete from the Clients table (archive is a toggle in the prototype; the tab says which way). */
  B.bulk = function (act, ids, tableId) {
    if (act === 'archive-clients') {
      var archived = !/archived/.test(tableId);
      Api.try(Api.post('/api/companies/bulk', { ids: ids, archived: archived }), ids.length + (ids.length === 1 ? ' client' : ' clients') + (archived ? ' archived' : ' restored')).then(function (r) {
        if (!r) return;
        ids.forEach(function (id) { var c = A.company(id); if (c) c.archived = archived; });
        A.tstate(tableId).sel = {}; A.render();
      });
      return true;
    }
    if (act === 'del-flags') {
      A.confirm('Remove flags', 'Remove the ' + ids.length + ' selected flags?', 'Remove', function () {
        var all = ids.map(function (id) { return Api.del('/api/flags/' + id).then(function () { return true; }).catch(function (e) { A.toast(e.message || 'Request failed'); return null; }); });
        Api.try(Promise.all(all).then(function (rows) { return rows.filter(Boolean).length; }), null).then(function (n) {
          if (!n) return reload();
          A.db.flags = without(A.db.flags, ids); A.tstate(tableId).sel = {}; A.toast(n + (n === 1 ? ' flag' : ' flags') + ' removed'); A.render();
        });
      });
      return true;
    }
    return false;
  };
  B.flagDel = function (id) {
    Api.try(Api.del('/api/flags/' + id).then(function () { A.db.flags = A.db.flags.filter(function (f) { return f.id !== id; }); }), 'Flag removed').then(function () { A.render(); });
  };

  /* ---------- assets ---------- */
  B.assetForm = function (a, layoutId, cid) {
    var n = !a, l = A.layout(n ? layoutId : a.layout);
    if (!l || !l.fields) { A.toast('This layout has no field definitions on the server'); return; }
    var rows = [], lastSec = null, cur = {};
    l.fields.forEach(function (f) { if (f.section && f.section !== lastSec) rows.push({ h: f.section }); lastSec = f.section; rows.push({ f: f }); });
    if (!n) a.fields.forEach(function (r) { if (r.l) cur[r.l] = r; });
    var body = A.field('Name', 'name', n ? '' : a.name, { required: true });
    rows.forEach(function (r, i) {
      if (r.h) { body += '<h3 style="margin:16px 0 8px">' + esc(r.h) + '</h3>'; return; }
      var old = cur[r.f.label], v = old ? (old.v || '') : '';
      body += A.field(r.f.label, 'f' + i, v, r.f.wide ? { type: 'textarea' } : {});
    });
    A.modal({ title: n ? 'New ' + l.name : 'Edit ' + a.name, submit: n ? 'Create' : 'Save', body: body + note(SAVED),
      onSubmit: function (d) {
        if (!d.name.trim()) return false;
        var fields = rows.map(function (r, i) { return r.f ? { fieldId: r.f.id, value: String(d['f' + i] == null ? '' : d['f' + i]).trim() } : null; }).filter(Boolean);
        var payload = n ? { layoutId: l.id, name: d.name.trim(), fields: fields } : { name: d.name.trim(), fields: fields };
        var p = n ? Api.post('/api/companies/' + cid + '/assets', payload) : Api.put('/api/assets/' + a.id, payload);
        Api.try(p, n ? l.name + ' created' : 'Asset saved').then(function (row) {
          if (!row) return;
          if (n) { A.db.assets.push(row); A.closeModal(); location.hash = '#/a/' + row.id; }
          else { upsert(A.db.assets, row); A.closeModal(); A.render(); }
        });
        return false;
      } });
  };
  B.commentForm = function (id) {
    var a = A.asset(id); if (!a) return;
    A.modal({ title: 'New comment', submit: 'Add', body: A.field('Comment', 'text', '', { type: 'textarea', required: true }) + note(SAVED),
      onSubmit: function (f) {
        if (!f.text.trim()) return false;
        Api.try(Api.post('/api/assets/' + id + '/comments', { text: f.text.trim() }), 'Comment added').then(function (r) {
          if (!r || !r.item) return;
          a.comments = a.comments || []; a.comments.unshift(r.item); A.closeModal(); A.render();
        });
        return false;
      } });
  };

  /* ---------- flags ---------- */
  B.flagForm = function (type, id) {
    var i = A.info(type, id); if (!i) return;
    A.modal({ title: 'Flag ' + i.name, submit: 'Add flag',
      body: A.field('Flag', 'flag', A.db.flagTypes[0].id, { type: 'select', options: A.db.flagTypes.map(function (f) { return [f.id, f.name]; }) }) + A.field('Description', 'desc', '', { type: 'textarea' }) + note(SAVED),
      onSubmit: function (d) {
        Api.try(Api.post('/api/flags', { type: type, recordId: id, flagTypeId: d.flag, description: d.desc.trim() }), 'Flag added').then(function (f) {
          if (!f) return;
          A.db.flags.unshift({ id: f.id, type: f.type, record: f.recordId, flag: f.flagTypeId, desc: f.description, by: f.createdBy, date: f.createdAt });
          A.closeModal(); A.render();
        });
        return false;
      } });
  };

  /* ---------- record meta: favorites, recents, deletes ---------- */
  var toggleFav0 = A.toggleFav;
  A.toggleFav = function (type, id) {
    if (!remote()) return toggleFav0(type, id);
    var on = !A.isFav(type, id), was = toggleFav0(type, id);
    Api.try(Api.post('/api/favorites/' + type + '/' + id)).then(function (r) { if (!r || r.on !== was) reload(); });
    return was;
  };
  var visit0 = A.visit;
  A.visit = function (type, id) {
    var out = visit0(type, id);
    if (remote()) Api.post('/api/recents', { type: type, id: id }).catch(function () {});
    return out;
  };
  var DEL = { company: '/api/companies/', asset: '/api/assets/' };
  var removeRecord0 = A.removeRecord;
  A.removeRecord = function (type, id) {
    if (!remote() || !DEL[type]) return removeRecord0(type, id);
    removeRecord0(type, id); /* the page behind the dialog is right at once; the reload below confirms it */
    Api.try(Api.del(DEL[type] + id).then(function () { return A.loadRemote(); }), type === 'company' ? 'Client deleted' : 'Deleted').then(function () { A.render(); });
  };

  /* ---------- relations (related items) ---------- */
  function same(x, type, id) { return x.type === type && x.id === id; }
  function relAdd(type, id) {
    var db = A.db, have = db.relations.map(function (r) { return same(r.a, type, id) ? r.b : same(r.b, type, id) ? r.a : null; }).filter(Boolean), opts = [];
    [['company', db.companies], ['asset', db.assets], ['password', db.passwords || []], ['article', db.articles || []]].forEach(function (g) {
      g[1].forEach(function (r) {
        if (same({ type: g[0], id: r.id }, type, id) || have.some(function (h) { return same(h, g[0], r.id); })) return;
        var i = A.info(g[0], r.id); if (i) opts.push([g[0] + '|' + r.id, i.name + ' — ' + (i.kind || g[0].charAt(0).toUpperCase() + g[0].slice(1))]);
      });
    });
    if (!opts.length) { A.toast('Everything is already linked to this record'); return; }
    A.modal({ title: 'Add related item', submit: 'Link', body: A.field('Record', 'target', opts[0][0], { type: 'select', options: opts }) + note('The link shows on both records.'),
      onSubmit: function (d) {
        var p = d.target.split('|'), b = { type: p[0], id: p.slice(1).join('|') };
        Api.try(Api.post('/api/relations', { a: { type: type, id: id }, b: b }), 'Linked').then(function (r) {
          if (!r || !r.item) return;
          db.relations = db.relations || []; db.relations.push({ id: r.item.id, a: { type: type, id: id }, b: b });
          A.closeModal(); A.render();
        });
        return false;
      } });
  }
  function relDel(type, id, otype, oid) {
    var r = A.db.relations.filter(function (r) { return (same(r.a, type, id) && same(r.b, otype, oid)) || (same(r.b, type, id) && same(r.a, otype, oid)); })[0];
    var done = function () { A.db.relations = A.db.relations.filter(function (x) { return x !== r; }); A.render(); };
    if (!r || !r.id) { done(); return; }
    Api.try(Api.del('/api/relations/' + r.id).then(done), 'Link removed');
  }

  /* ---------- CSV import ---------- */
  function parseCsv(text) {
    var rows = [], row = [], cur = '', q = false, i, ch;
    text = String(text || '').replace(/\r\n?/g, '\n');
    for (i = 0; i < text.length; i++) {
      ch = text.charAt(i);
      if (q) { if (ch === '"') { if (text.charAt(i + 1) === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n') { row.push(cur); cur = ''; rows.push(row); row = []; }
      else cur += ch;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return c.trim() !== ''; }); });
  }
  function importRows(kind, cid, text) {
    var rows = parseCsv(text);
    if (rows.length < 2) return Promise.reject(new Error('Paste a header row and at least one data row'));
    var head = rows[0].map(function (h) { return h.trim().toLowerCase(); });
    if (head.indexOf('name') < 0) return Promise.reject(new Error('The header row needs a "name" column'));
    if (kind !== 'companies' && !A.company(cid)) return Promise.reject(new Error('Choose a client to import into'));
    var recs = rows.slice(1).map(function (r) { var o = {}; head.forEach(function (h, i) { o[h] = (r[i] || '').trim(); }); return o; }).filter(function (o) { return o.name; });
    if (!recs.length) return Promise.reject(new Error('No rows with a name were found'));
    var one = function (o) {
      if (kind === 'companies') return Api.post('/api/companies', { name: o.name, type: o.type || 'Client', idNumber: o.id_number || '', address: o.address || '', city: o.city || '', state: o.state || '', zip: o.zip || '', phone: o.phone || '', website: o.website || '' });
      if (A.layout(kind)) return Api.post('/api/companies/' + cid + '/assets', { layoutId: kind, name: o.name, fields: A.layout(kind).fields.filter(function (f) { return o[f.label.toLowerCase()] !== undefined; }).map(function (f) { return { fieldId: f.id, value: o[f.label.toLowerCase()] }; }) });
      if (kind === 'articles') return Api.post('/api/companies/' + cid + '/articles', { name: o.name, folder: o.folder || '', html: (o.content || '').split(/\n\s*\n/).map(function (p) { return '<p>' + esc(p.trim()) + '</p>'; }).join('') });
      return Api.post('/api/companies/' + cid + '/passwords', { name: o.name, username: o.username || '', url: o.url || '', notes: o.notes || '' });
    };
    var failed = null;
    var all = recs.map(function (o) { return one(o).catch(function (e) { failed = e; return null; }); });
    return Promise.all(all).then(function (out) {
      var n = out.filter(Boolean).length;
      if (failed && !n) throw failed;
      return { n: n, failed: failed };
    });
  }
  B.importModal = function () {
    var db = A.db, kinds = [['companies', 'Companies']].concat(db.layouts.map(function (l) { return [l.id, l.name]; })).concat([['articles', 'Articles'], ['passwords', 'Passwords (no secret values)']]);
    A.modal({ title: 'Import', submit: 'Import', body: A.field('What to import', 'kind', 'companies', { type: 'select', options: kinds }) +
      A.field('Client (not used for Companies)', 'company', db.companies[0] ? db.companies[0].id : '', { type: 'select', options: db.companies.map(function (c) { return [c.id, c.name]; }) }) +
      A.field('CSV text, including the header row', 'csv', '', { type: 'textarea', required: true }) + note('Download a template from the page behind this dialog to get the expected header row. Rows go straight to the server.'),
      onSubmit: function (v) {
        Api.try(importRows(v.kind, v.company, v.csv).then(function (r) { return A.loadRemote().then(function () { return r; }); }), null).then(function (r) {
          if (!r) return;
          A.closeModal(); A.render();
          A.toast(r.failed ? 'Imported ' + r.n + ' rows; the rest failed: ' + (r.failed.message || 'Request failed') : 'Imported ' + r.n + (r.n === 1 ? ' row' : ' rows'));
        });
        return false;
      } });
  };

  /* ---------- admin: asset layouts (create / edit / delete; the prototype's table was read-only) ---------- */
  var ICONS = ['circle', 'tool', 'laptop', 'hdd', 'mobile', 'cloud', 'database', 'key', 'lock', 'globe', 'network', 'rack', 'file', 'alert', 'battery', 'umbrella', 'video', 'phone', 'camera', 'store', 'book'];
  function iconPicker(cur) {
    var all = A.colorIcons.concat(ICONS); if (all.indexOf(cur) < 0) all.push(cur);
    return '<fieldset class="field iconpick"><legend>Icon</legend>' + all.map(function (i) {
      var name = i.replace(/-/g, ' ');
      return '<label title="' + esc(name) + '"><input type="radio" name="icon" value="' + esc(i) + '" aria-label="' + esc(name) + '"' + (i === cur ? ' checked' : '') + '>' + icon(i) + '</label>';
    }).join('') + '</fieldset>';
  }
  var TYPES = ['text', 'textarea', 'number', 'date', 'url', 'checkbox'];
  var EXPIRY = ['End Date', 'Renewal Date', 'Next Battery Replacement', 'Warranty End', 'License Expiration', 'Expiration Date'];
  function fieldLines(fields) { return (fields || []).map(function (f) { return [f.label, f.type, f.section || '', f.wide ? 'wide' : ''].join(' | '); }).join('\n'); }
  /* A field that keeps its label keeps its id, so the values assets already hold stay attached to it. */
  function parseFields(text, before) {
    return String(text || '').split(/\n+/).map(function (line) { return line.trim(); }).filter(Boolean).map(function (line, i) {
      var p = line.split('|').map(function (s) { return s.trim(); });
      var old = (before || []).filter(function (f) { return f.label.toLowerCase() === p[0].toLowerCase(); })[0];
      return { id: old ? old.id : 'fld_' + App.uid(i) + '_' + i, label: p[0], type: TYPES.indexOf(p[1]) >= 0 ? p[1] : 'text', section: p[2] || null, wide: p[1] === 'textarea' || /^(wide|1|yes)$/i.test(p[3] || ''), expiry: old ? !!old.expiry : EXPIRY.indexOf(p[0]) >= 0 };
    });
  }
  function layoutForm(l) {
    var n = !l; l = l || { icon: 'circle', fields: [] };
    A.modal({ title: n ? 'New Asset Layout' : 'Edit ' + l.name, submit: n ? 'Create' : 'Save', body:
      A.field('Name', 'name', l.name, { required: true }) +
      A.field('Description', 'desc', l.desc) + iconPicker(l.icon) +
      A.field('List columns (field labels, comma separated)', 'cols', (l.cols || []).join(', ')) +
      A.field('Fields, one per line: Label | type (' + TYPES.join('/') + ') | section | wide', 'fields', fieldLines(l.fields), { type: 'textarea' }) + note(SAVED),
      onSubmit: function (d) {
        var fields = parseFields(d.fields, l.fields), labels = {};
        for (var i = 0; i < fields.length; i++) { var k = fields[i].label.toLowerCase(); if (!k) { A.toast('Every field needs a label'); return false; } if (labels[k]) { A.toast('Two fields share the label “' + fields[i].label + '”'); return false; } labels[k] = 1; }
        var body = { name: d.name.trim(), icon: d.icon, desc: d.desc.trim(), listColumns: d.cols.split(',').map(function (s) { return s.trim(); }).filter(Boolean), fields: fields };
        if (!body.name) return false;
        var p = n ? Api.post('/api/admin/asset-layouts', body) : Api.put('/api/admin/asset-layouts/' + l.id, body);
        Api.try(p, n ? 'Layout created' : 'Layout saved').then(function (row) {
          if (!row) return;
          row.cols = row.listColumns; if (n) A.db.layouts.push(row); else upsert(A.db.layouts, row);
          A.closeModal(); A.render();
        });
        return false;
      } });
  }
  function layoutDel(l) {
    A.confirm('Delete layout', 'Delete “' + l.name + '”? A layout can only be deleted once no asset uses it.', 'Delete', function () {
      Api.try(Api.del('/api/admin/asset-layouts/' + l.id).then(function () { A.db.layouts = A.db.layouts.filter(function (x) { return x.id !== l.id; }); }), 'Layout deleted').then(function () { A.render(); });
    });
  }
  var admin0 = V.admin;
  V.admin = function (key) {
    if (key !== 'asset-layouts' || !remote()) return admin0(key);
    var db = A.db, title = 'Asset Layouts';
    var main = H.listHead([['Admin', '#/admin'], [title]], 'grid', title, 'Categorize your documentation', H.btn('New Layout', 'layout-new', '', 'plus', 'btn--primary')) +
      A.table({ id: 'ad-layouts', rows: db.layouts, rowId: function (l) { return l.id; },
        columns: [
          { key: 'name', label: 'Name', html: function (l) { return '<a href="#/global/l/' + l.id + '" style="display:inline-flex;align-items:center;gap:8px">' + icon(l.icon, 'icon--sm') + esc(l.name) + '</a>'; } },
          { key: 'desc', label: 'Description', clip: true },
          { key: 'fields', label: 'List columns', get: function (l) { return (l.cols || []).join(', '); }, clip: true },
          { key: 'count', label: 'Assets', get: function (l) { return db.assets.filter(function (a) { return a.layout === l.id; }).length; } },
          { key: 'act', label: '', sort: false, hide: false, html: function (l) { return '<button type="button" class="btn btn--ghost btn--icon" data-act="layout-edit" data-id="' + esc(l.id) + '" aria-label="Edit ' + esc(l.name) + '">' + icon('edit', 'icon--sm') + '</button>' +
            '<button type="button" class="btn btn--ghost btn--icon btn--danger" data-act="layout-del" data-id="' + esc(l.id) + '" aria-label="Delete ' + esc(l.name) + '">' + icon('trash', 'icon--sm') + '</button>'; } }
        ] });
    return { nav: 'admin', title: title, html: H.shell(H.adminSidebar(key), main) };
  };

  /* ---------- hooks ---------- */
  var prevClick = A.extraClick;
  A.extraClick = function (act, el, e) {
    var d = function (k) { return el.getAttribute('data-' + k); };
    if (!remote()) return prevClick && prevClick(act, el, e);
    if (act === 'rel-add') { relAdd(d('type'), d('id')); return; }
    if (act === 'rel-del') { relDel(d('type'), d('id'), d('otype'), d('oid')); return; }
    if (act === 'imp-open') { B.importModal(); return; }
    if (act === 'layout-new') { layoutForm(null); return; }
    if (act === 'layout-edit') { var lay = A.layout(d('id')); if (lay) layoutForm(lay); return; }
    if (act === 'layout-del') { var old = A.layout(d('id')); if (old) layoutDel(old); return; }
    return prevClick && prevClick(act, el, e);
  };
})();
