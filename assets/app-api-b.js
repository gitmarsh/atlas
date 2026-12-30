/* Slice B against the backend: companies, assets (forms, comments, import), record meta (flags, favorites,
   recents, relations, deletes). Loaded after app-more.js. Every hook checks App.remote first, so the
   standalone prototype keeps its local behaviour. Shared helpers: A.apiB.clientForm / assetForm / flagForm /
   commentForm / flagDel / bulk are called from the guards in app-main.js. */
(function () {
  'use strict';
  var W = window.App.words, A = window.App, B = A.apiB = {}, V = A.views, H = A.h, esc = A.esc, icon = A.icon;
  var remote = function () { return !!A.remote; };
  function reload() { return A.loadRemote().then(function () { A.render(); }); }
  function find(list, id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }
  function upsert(list, row) { for (var i = 0; i < list.length; i++) if (list[i].id === row.id) { list[i] = row; return; } list.push(row); }
  function without(list, ids) { return list.filter(function (r) { return ids.indexOf(r.id) < 0; }); }
  function note(text) { return '<p class="note">' + esc(text) + '</p>'; }

  /* ---------- companies ---------- */
  var COMPANY_KEYS = ['name', 'type', 'idNumber', 'address', 'city', 'state', 'zip', 'phone', 'fax', 'website', 'nickname', 'address2', 'country'];
  B.clientForm = function (c) {
    var n = !c; c = c || { type: 'Client' };
    A.modal({ again: n, title: n ? W('New Client') : 'Edit ' + c.name, submit: n ? 'Create' : 'Save',
      body: A.field('Name', 'name', c.name, { required: true }) + A.field('Nickname', 'nickname', c.nickname) + A.logoPick(c) + A.field('Type', 'type', c.type) +
        A.field('Belongs to', 'parentId', c.parent || '', { type: 'select', options: [['', W('No other client')]].concat(A.db.companies.filter(function (x) { return x.id !== c.id; }).map(function (x) { return [x.id, x.name]; })) }) + A.field(W('Client ID Number'), 'idNumber', c.idNumber) +
        A.field('Address', 'address', c.address, { type: 'textarea' }) + A.field('Address, second line', 'address2', c.address2) + A.field('City', 'city', c.city) + A.field('State/Province', 'state', c.state) + A.field('Postal code', 'zip', c.zip) + A.field('Country', 'country', c.country) +
        A.field('Phone', 'phone', c.phone) + A.field('Fax', 'fax', c.fax) + A.field('Website', 'website', c.website),
      onSubmit: function (d) {
        if (!d.name.trim()) return false;
        var body = { parentId: d.parentId || null }, picked = document.getElementById('logo-file').files[0]; COMPANY_KEYS.forEach(function (k) { body[k] = d[k].trim(); });
        if (!n) { var was = A.formStart(), old = { parentId: was.parentId || null }; COMPANY_KEYS.forEach(function (k) { old[k] = was[k].trim(); }); body = A.changes(body, old); if (A.none(body) && !picked && !d.logoGone) return true; }
        var p = (n ? Api.post('/api/companies', body) : A.none(body) ? Promise.resolve(c) : Api.put('/api/companies/' + c.id, body)).then(function (row) { return A.logoSend(row.id, picked, d.logoGone).then(function () { return row; }); });
        Api.try(p, n ? W('Client created') : W('Client saved')).then(function (row) {
          if (!row) return;
          A.closeModal(); if (n && A.oneMore(function () { B.clientForm(null); })) return;
          if (n) location.hash = '#/c/' + row.id;
          reload();
        });
        return false;
      } });
  };
  function archiveClients(ids, archived) {
    Api.try(Api.post('/api/companies/bulk', { ids: ids, archived: archived }), null).then(function (r) {
      if (!r) return;
      ids.forEach(function (id) { var c = A.company(id); if (c) c.archived = archived; });
      A.toast(ids.length + (ids.length === 1 ? W(' client') : W(' clients')) + (archived ? ' archived' : ' restored'), archived ? { undo: function () { archiveClients(ids, false); } } : null);
      A.untick(ids); A.render();
    });
  }
  /* Archive / restore / bulk delete from the Clients table (archive is a toggle in the prototype; the tab says which way). */
  B.bulk = function (act, ids, tableId) {
    if (act === 'archive-clients') {
      archiveClients(ids, !/archived/.test(tableId)); return true;
    }
    if (act === 'del-flags') {
      A.confirm('Remove flags', 'Remove the ' + ids.length + ' selected flags?', 'Remove', function () {
        Api.many(ids, function (id) { return Api.del('/api/flags/' + id); }, 'removed', { all: ids.length + (ids.length === 1 ? ' flag' : ' flags') + ' removed' }).then(function (ok) { A.db.flags = without(A.db.flags, ok); A.untick(ok); A.render(); });
      });
      return true;
    }
    return false;
  };
  B.flagDel = function (id) {
    var f = find(A.db.flags, id); if (!f) return;
    Api.try(Api.del('/api/flags/' + id).then(function () { return true; }), null).then(function (ok) {
      if (!ok) return; A.db.flags = A.db.flags.filter(function (x) { return x.id !== id; }); A.render(); undoFlag(f);
    });
  };
  function undoFlag(f) {
    A.toast('Flag removed', { undo: function () { Api.try(Api.post('/api/flags/' + f.id + '/restore'), 'The flag is back').then(function (x) { if (x) reload(); }); } });
  }

  /* ---------- assets ---------- */
  B.assetForm = function (a, layoutId, cid) {
    var n = !a, l = A.layout(n ? layoutId : a.layout);
    if (!l || !l.fields) { A.toast('This layout has no field definitions on the server'); return; }
    var rows = [], lastSec = null, cur = {}, over = {};
    l.fields.forEach(function (f) { if (f.section && f.section !== lastSec) rows.push({ h: f.section }); lastSec = f.section; rows.push({ f: f }); });
    /* What the asset holds for each field. Values from before fields had ids are found by their label. */
    if (!n) l.fields.forEach(function (f) { cur[f.id] = a.fields.filter(function (r) { return r.f === f.id; })[0] || a.fields.filter(function (r) { return !r.f && r.l === f.label; })[0]; });
    var body = A.field('Name', 'name', n ? '' : a.name, { required: true });
    rows.forEach(function (r, i) {
      if (r.h) { body += '<h3 style="margin:16px 0 8px">' + esc(r.h) + '</h3>'; return; }
      body += A.fieldInput(r.f, 'f' + i, cur[r.f.id], n ? cid : a.company);
    });
    var read = function (d) { return rows.map(function (r, i) { return r.f ? A.fieldAnswer(r.f, 'f' + i, d) : null; }).filter(Boolean); };
    A.modal({ again: n, title: n ? 'New ' + A.singular(l) : 'Edit ' + a.name, submit: n ? 'Create' : 'Save', body: body,
      onSubmit: function (d) {
        if (!d.name.trim()) return false;
        var fields = read(d), payload = { layoutId: l.id, name: d.name.trim(), fields: fields };
        if (!n) {   /* only what was changed here, and with it what stood there when the form opened */
          var was = {}; read(A.formStart()).forEach(function (x) { was[x.fieldId] = x.value; });
          payload = A.changes({ name: d.name.trim() }, { name: A.formStart().name.trim() });
          fields = fields.filter(function (x) { return x.value !== was[x.fieldId]; }).map(function (x) { var r = cur[x.fieldId]; return over[x.fieldId] || r && r.t === 'secret' ? x : { fieldId: x.fieldId, value: x.value, was: r && (r.html || r.v) || '' }; });
          if (fields.length) payload.fields = fields;
          if (A.none(payload)) return true;
        }
        var p = n ? Api.post('/api/companies/' + cid + '/assets', payload) : Api.put('/api/assets/' + a.id, payload);
        /* What is wrong with a field stands next to it. After a clash the next save may write over the other change. */
        p = p.catch(function (e) {
          var out = {}; Object.keys(e.details || {}).forEach(function (k) {
            var id = k.replace(/^fields\./, ''), at = rows.map(function (r) { return r.f && r.f.id; }).indexOf(id);
            if (e.status === 409 && at >= 0) over[id] = 1;
            out[at < 0 ? k : 'f' + at] = e.details[k];
          });
          if (e.details) e.details = out;
          throw e;
        });
        Api.try(p, n ? A.singular(l) + ' created' : 'Asset saved').then(function (row) {
          if (!row) return;
          if (n) { A.closeModal(); if (A.oneMore(function () { B.assetForm(null, layoutId, cid); })) return; A.db.assets.push(row); location.hash = '#/a/' + row.id; }
          else { upsert(A.db.assets, row); A.closeModal(); A.render(); }
        });
        return false;
      } });
  };
  B.commentForm = function (id) {
    var a = A.asset(id); if (!a) return;
    A.modal({ title: 'New comment', submit: 'Add', body: A.field('Comment', 'text', '', { type: 'textarea', required: true }),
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
      body: A.field('Flag', 'flag', A.db.flagTypes[0].id, { type: 'select', options: A.db.flagTypes.map(function (f) { return [f.id, f.name]; }) }) + A.field('Description', 'desc', '', { type: 'textarea' }),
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
  /* ---------- relations (related items) ---------- */
  function same(x, type, id) { return x.type === type && x.id === id; }
  function relAdd(type, id) {
    var db = A.db, me = A.info(type, id), have = db.relations.map(function (r) { return same(r.a, type, id) ? r.b : same(r.b, type, id) ? r.a : null; }).filter(Boolean);
    A.pickRecord({ title: 'Link to ' + (me ? me.name : 'this record'), submit: 'Link', note: 'The link shows on both records.', types: ['company', 'asset', 'password', 'article', 'process', 'website', 'network', 'rack', 'script', 'ai'], company: type === 'company' ? id : me && me.rec.company,
      skip: function (t, x) { return same({ type: t, id: x }, type, id) || have.some(function (h) { return same(h, t, x); }); },
      done: function (b) {
        Api.try(Api.post('/api/relations', { a: { type: type, id: id }, b: b }), 'Linked').then(function (r) {
          if (!r || !r.item) return;
          db.relations.push({ id: r.item.id, a: { type: type, id: id }, b: b }); A.closeModal(); A.render();
        });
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
  /* The server checks every row before it takes any. What it says about them, one line per cell, with the name of the row. */
  function rowErrors(d, text) {
    var rows = parseCsv(text), at = (rows[0] || []).map(function (h) { return h.trim().toLowerCase(); }).indexOf('name'), keys = Object.keys(d).filter(function (k) { return /^row\d+\./.test(k); });
    if (!keys.length) return null;
    var lines = keys.map(function (k) { var m = /^row(\d+)\.([\s\S]*)$/.exec(k), name = ((rows[m[1] - 1] || [])[at] || '').trim(); return 'Row ' + m[1] + (name ? ', “' + name + '”' : '') + ', ' + m[2] + ': ' + d[k]; });
    var out = { top: 'Nothing was imported. Correct ' + (keys.length === 1 ? 'this' : 'these') + ' and import again. The header is row 1:' };
    lines.slice(0, 20).forEach(function (l, i) { out['line' + i] = l; });
    if (lines.length > 20) out.more = 'and ' + (lines.length - 20) + ' more';
    return out;
  }
  function importRows(kind, cid, text) {
    var layout = A.layout(kind), url = kind === 'companies' ? '/api/companies/import' : '/api/companies/' + encodeURIComponent(cid) + (layout ? '/assets' : '/' + kind) + '/import';
    return Api.post(url, layout ? { layoutId: kind, csv: text } : { csv: text }).catch(function (e) { e.details = rowErrors(e.details || {}, text) || e.details; throw e; });
  }
  B.importModal = function () {
    var db = A.db, kinds = [['companies', W('Clients')]].concat(db.layouts.map(function (l) { return [l.id, l.name]; })).concat([['articles', 'Articles'], ['passwords', 'Passwords (no secret values)']]);
    A.modal({ title: 'Import', submit: 'Import', body: '<label class="field"><span>What to import</span><select name="kind" data-act="imp-kind">' + kinds.map(function (k) { return '<option value="' + esc(k[0]) + '">' + esc(k[1]) + '</option>'; }).join('') + '</select></label>' +
      '<div id="imp-client" hidden>' + A.field(W('Client'), 'company', '', { type: 'select', options: [['', W('Choose a client…')]].concat(db.companies.filter(function (c) { return !c.archived; }).map(function (c) { return [c.id, c.name]; })) }) + '</div>' +
      A.field('CSV text, including the header row', 'csv', '', { type: 'textarea', required: true }) + note('Download a template from the page behind this dialog to get the expected header row. Atlas checks every row first. If one of them is wrong it says which, and imports none.'),
      onSubmit: function (v) {
        if (v.kind !== 'companies' && !v.company) { A.showErrors({ details: { company: W('Choose the client these belong to') } }); return false; }
        Api.try(importRows(v.kind, v.company, v.csv).then(function (r) { return A.loadRemote().then(function () { return r; }); }), null).then(function (r) {
          if (!r) return;
          A.closeModal(); A.render();
          A.toast('Imported ' + r.imported + (r.imported === 1 ? ' row' : ' rows') + (v.kind === 'companies' ? '' : ' into ' + A.company(v.company).name));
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
  function layoutForm(l) {
    var n = !l; l = l || { icon: 'circle', fields: [] };
    A.modal({ title: n ? 'New Asset Layout' : 'Edit ' + l.name, submit: n ? 'Create' : 'Save', body:
      A.field('Name', 'name', l.name, { required: true }) +
      A.field('Description', 'desc', l.desc) + '<label class="field"><span>Name of a single one</span><input type="text" name="singular" maxlength="60" value="' + esc(l.singular || '') + '" placeholder="' + esc(l.name ? A.singular(l) : 'Firewall') + '"></label><label class="field"><span>Group in the sidebar</span><input type="text" name="category" maxlength="40" list="layout-groups" value="' + esc(l.category || '') + '"><datalist id="layout-groups">' + A.layoutGroups().map(function (x) { return '<option value="' + esc(x[0]) + '">'; }).join('') + '</datalist></label>' + iconPicker(l.icon) +
      A.layoutFieldsEditor(l), wide: true,
      onSubmit: function (d) {
        var r; try { r = A.readLayoutFields(l.fields); } catch (e) { A.showErrors(e); return false; }
        var body = { name: d.name.trim(), icon: d.icon, desc: d.desc.trim(), singular: d.singular.trim(), category: d.category.trim(), listColumns: r.cols, fields: r.fields };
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
      A.table({ id: 'ad-layouts', phone: ['desc', 'count'], rows: db.layouts, rowId: function (l) { return l.id; },
        columns: [
          { key: 'name', label: 'Name', html: function (l) { return '<a href="#/global/l/' + l.id + '" style="display:inline-flex;align-items:center;gap:8px">' + icon(l.icon, 'icon--sm') + esc(l.name) + '</a>'; } },
          { key: 'desc', label: 'Description', clip: true },
          { key: 'fields', label: 'List columns', get: function (l) { return (l.cols || []).join(', '); }, clip: true },
          { key: 'count', label: 'Assets', tell: true, get: function (l) { return db.assets.filter(function (a) { return a.layout === l.id; }).length; } },
          { key: 'act', label: '', sort: false, hide: false, html: function (l) { return '<button type="button" class="btn btn--ghost btn--icon" data-act="layout-edit" data-id="' + esc(l.id) + '" aria-label="Edit ' + esc(l.name) + '">' + icon('edit', 'icon--sm') + '</button>' +
            '<button type="button" class="btn btn--ghost btn--icon btn--danger" data-act="layout-del" data-id="' + esc(l.id) + '" aria-label="Delete ' + esc(l.name) + '">' + icon('trash', 'icon--sm') + '</button>'; } }
        ] });
    return { nav: 'admin', title: title, html: H.shell('', main) };
  };

  /* ---------- hooks ---------- */
  var prevChange = A.extraChange;
  A.extraChange = function (act, el) {
    if (act === 'imp-kind') { document.getElementById('imp-client').hidden = el.value === 'companies'; return; }
    return prevChange && prevChange(act, el);
  };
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
