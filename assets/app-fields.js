/* Field types and how they are typed in and shown, the row editors for layouts and lists, and the pages for labels,
   lists, flags, IPAM and rack defaults. Server only. */
(function () {
  'use strict';
  var A = window.App, V = A.views, H = A.h, esc = A.esc, icon = A.icon, btn = H.btn, enc = encodeURIComponent;
  function reload() { return A.loadRemote().then(function () { A.render(); }); }
  function select(attrs, options, cur) { return '<select ' + attrs + '>' + options.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === cur ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>'; }
  function wrap(label, control) { return '<label class="field"><span>' + esc(label) + '</span>' + control + '</label>'; }

  /* ================= field types ================= */
  A.FIELD_TYPES = [['text', 'Text'], ['rich', 'Formatted text'], ['textarea', 'Long text'], ['list', 'Drop-down'], ['number', 'Number'], ['date', 'Date'], ['checkbox', 'Yes / No'], ['url', 'Web address'], ['email', 'Email'], ['phone', 'Phone'], ['asset', 'Another asset'], ['secret', 'Secret (encrypted)']];
  var MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  /* "2028-01-14", "Friday, 14 Jan. 2028" or "Jan 14, 2028" as 2028-01-14; '' when it is no date. The server reads the same ones. */
  A.isoDate = function (v) {
    var m = /^(\d{4}-\d\d-\d\d)/.exec(v || ''); if (m) return m[1];
    m = /(\d{1,2})\s+([a-z]{3})[a-z]*\.?,?\s+(\d{4})/i.exec(v || '');
    if (!m && (m = /([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/i.exec(v || ''))) m = [m[0], m[2], m[1], m[3]];
    if (!m || !MONTHS[m[2].toLowerCase()] || +m[1] < 1 || +m[1] > 31) return '';
    return m[3] + '-' + ('0' + MONTHS[m[2].toLowerCase()]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  };
  A.listItems = function (id) { var l = A.find(A.db.lists, id); return l && l.entries ? l.entries.map(function (e) { return e.name; }) : []; };
  /* A drop-down of a list. A value the list no longer offers stays selectable. */
  A.listField = function (label, name, cur, listId) {
    var names = A.listItems(listId); if (cur && names.indexOf(cur) < 0) names = [cur].concat(names);
    return wrap(label, select('name="' + name + '"', [['', '—']].concat(names.map(function (n) { return [n, n]; })), cur || ''));
  };
  A.assetOptions = function (cid, none) {
    return [['', none || '—']].concat(A.db.assets.filter(function (a) { return a.company === cid; }).map(function (a) { var l = A.layout(a.layout); return [a.id, a.name + (l ? ' · ' + l.name : '')]; }).sort(function (a, b) { return a[1].localeCompare(b[1]); }));
  };
  /* The control for layout field `f`; `row` is what the asset holds now. */
  A.fieldInput = function (f, name, row, cid) {
    var v = row && row.v || '', input = function (type, more) { return wrap(f.label, '<input type="' + type + '" name="' + name + '" value="' + esc(v) + '"' + (more || '') + '>'); };
    if (f.type === 'rich') return A.editorField(f.label, name, row && (row.html || row.v), !!(row && row.html));
    if (f.type === 'textarea' || f.wide) return A.field(f.label, name, v, { type: 'textarea' });
    if (f.type === 'list') return A.listField(f.label, name, v, f.listId);
    if (f.type === 'checkbox') return wrap(f.label, select('name="' + name + '"', [['', '—'], ['Yes', 'Yes'], ['No', 'No']], /^(yes|true|on|1)$/i.test(v) ? 'Yes' : v ? 'No' : ''));
    if (f.type === 'date') { var iso = A.isoDate(v); if (iso || !v) { v = iso; return input('date'); } return input('text'); }
    if (f.type === 'number') return input('number', ' step="any"');
    if (f.type === 'email') return input('email');
    if (f.type === 'phone') return input('tel');
    if (f.type === 'asset') return wrap(f.label, select('name="' + name + '"', A.assetOptions(cid), v));
    if (f.type === 'secret' && !A.canUsePasswords(cid)) return wrap(f.label, '<input type="text" disabled value="' + (row && row.has ? '••••••••' : '') + '">') + '<p class="small muted" style="margin:-8px 0 16px">Only people with access to this client’s passwords can see or change it.</p>';
    if (f.type === 'secret') return wrap(f.label, '<input type="password" name="' + name + '" autocomplete="new-password" placeholder="' + (row && row.has ? 'Unchanged if left blank' : '') + '">') + (row && row.has ? '<label class="check" style="margin-top:-8px"><input type="checkbox" name="' + name + 'x">Remove ' + esc(f.label) + '</label>' : '');
    return A.field(f.label, name, v);
  };
  /* What to send for it. A secret that was left blank is not sent, so it stays. */
  A.fieldAnswer = function (f, name, d) {
    if (f.type === 'secret') return d[name + 'x'] ? { fieldId: f.id, value: '' } : d[name] ? { fieldId: f.id, value: d[name] } : null; /* with every space */
    var v = String(d[name] == null ? '' : d[name]).trim();
    return { fieldId: f.id, value: v };
  };
  /* A value for tables: `sort` keeps dates in order. */
  A.fieldText = function (row, sort) {
    if (!row) return '';
    if (row.t === 'secret') return row.has ? '••••••' : '';
    if (row.t === 'asset') { var a = A.asset(row.v); return a ? a.name : ''; }
    if (row.t === 'date') { var iso = A.isoDate(row.v); return iso ? (sort ? iso : A.date(iso)) : row.v; }
    return row.v;
  };
  var shown = {};
  A.fieldHtml = function (row, assetId) {
    var v = row.v, a;
    if (row.t === 'secret') {
      var key = assetId + ' ' + row.f, open = shown[key] !== undefined;
      if (!row.has) return '<span class="muted">—</span>';
      return '<span class="secret"><span class="mono">' + (open ? esc(shown[key]) : '••••••••') + '</span><button type="button" class="btn btn--ghost btn--icon" data-act="field-show" data-id="' + esc(assetId) + '" data-key="' + esc(row.f) + '" aria-label="' + (open ? 'Hide ' : 'Show ') + esc(row.l) + '">' + icon(open ? 'eyeoff' : 'eye', 'icon--sm') + '</button>' +
        (open ? '<button type="button" class="btn btn--ghost btn--icon" data-act="copy" data-text="' + esc(shown[key]) + '" aria-label="Copy ' + esc(row.l) + '">' + icon('copy', 'icon--sm') + '</button>' : '') + '</span>';
    }
    if (!v || row.html) return null;
    if (row.t === 'email') return '<a href="mailto:' + esc(v) + '">' + esc(v) + '</a>';
    if (row.t === 'phone') return '<a href="tel:' + esc(v.replace(/[^\d+]/g, '')) + '">' + esc(v) + '</a>';
    if (row.t === 'asset') { a = A.asset(v); return a ? H.link('#/a/' + a.id, a.name) : '<span class="muted">No longer exists</span>'; }
    if (row.t === 'date' && A.isoDate(v)) return A.date(A.isoDate(v));
    return null;
  };
  function toggleSecret(assetId, fieldId) {
    var key = assetId + ' ' + fieldId;
    if (shown[key] !== undefined) { delete shown[key]; A.render(); return; }
    Api.try(Api.get('/api/assets/' + enc(assetId) + '/fields/' + enc(fieldId) + '/reveal'), null).then(function (r) {
      if (!r) return;
      shown[key] = r.value; A.render();
      setTimeout(function () { if (shown[key] !== undefined) { delete shown[key]; A.render(); } }, 45000);
    });
  }

  /* ================= editing rows in a dialog ================= */
  var TOOLS = '<span class="rowed__tools">' + ['up:Move up:▲', 'down:Move down:▼'].map(function (x) { var p = x.split(':'); return '<button type="button" class="btn btn--ghost btn--icon" data-act="row-' + p[0] + '" aria-label="' + p[1] + '">' + p[2] + '</button>'; }).join('') +
    '<button type="button" class="btn btn--ghost btn--icon btn--danger" data-act="row-del" aria-label="Remove">' + icon('trash', 'icon--sm') + '</button></span>';
  function itemRow(e) { return '<li class="rowed" data-id="' + esc(e.id || '') + '"><input type="text" class="input" data-part="name" maxlength="200" aria-label="Item" value="' + esc(e.name || '') + '">' + TOOLS + '</li>'; }
  function fieldRow(f) {
    var lists = [['', 'Choose a list…']].concat(A.db.lists.map(function (l) { return [l.id, l.name]; }));
    return '<li class="rowed rowed--field" data-id="' + esc(f.id || '') + '"><div class="rowed__main"><input type="text" class="input" data-part="label" aria-label="Label" placeholder="Label" value="' + esc(f.label || '') + '">' +
      select('class="input" data-part="type" data-act="row-type" aria-label="Kind of field"', A.FIELD_TYPES, f.type || 'text') + TOOLS + '</div>' +
      '<div class="rowed__more"><span data-part="listbox"' + (f.type === 'list' ? '' : ' hidden') + '>' + select('class="input" data-part="list" aria-label="List"', lists, f.listId || '') + '</span>' +
      '<input type="text" class="input" data-part="section" aria-label="Heading above it" placeholder="Under a heading (optional)" value="' + esc(f.section || '') + '">' +
      '<label class="check"><input type="checkbox" data-part="column"' + (f.column ? ' checked' : '') + '>In lists</label><label class="check" data-part="expirybox"' + (f.type === 'date' ? '' : ' hidden') + '><input type="checkbox" data-part="expiry"' + (f.expiry ? ' checked' : '') + '>Expires</label></div></li>';
  }
  var ROWS = { item: itemRow, field: fieldRow };
  function editor(kind, rows, add) { return '<ol class="rowed-list" data-kind="' + kind + '">' + rows.map(ROWS[kind]).join('') + '</ol><p style="margin-top:8px">' + btn(add, 'row-add', '', 'plus') + '</p>'; }
  function rowsOf() { return Array.prototype.slice.call(document.querySelectorAll('#modal-form .rowed')); }
  function part(li, name) { return li.querySelector('[data-part=' + name + ']'); }
  A.layoutFieldsEditor = function (l) {
    var cols = l.cols || [];
    return '<h3 style="margin:16px 0 8px">Fields</h3>' + editor('field', (l.fields || []).map(function (f) { return Object.assign({ column: cols.indexOf(f.label) >= 0 }, f); }), 'Add field');
  };
  /* Reads the layout editor back; throws what is wrong with it. */
  A.readLayoutFields = function (before) {
    var seen = {}, cols = [];
    var fields = rowsOf().map(function (li, i) {
      var label = part(li, 'label').value.trim(), type = part(li, 'type').value, id = li.getAttribute('data-id'), old = A.find(before || [], id);
      if (!label) throw new Error('Every field needs a label');
      if (seen[label.toLowerCase()]) throw new Error('Two fields share the label “' + label + '”');
      seen[label.toLowerCase()] = 1; if (part(li, 'column').checked) cols.push(label);
      var f = { id: id || 'fld_' + A.uid(i) + '_' + i, label: label, type: type, section: part(li, 'section').value.trim() || null, wide: type === 'textarea' || type === 'rich' || !!(old && old.wide && old.type === type), expiry: type === 'date' && part(li, 'expiry').checked };
      if (type === 'list') { f.listId = part(li, 'list').value; if (!f.listId) throw new Error('Choose a list for “' + label + '”'); }
      return f;
    });
    return { fields: fields, cols: cols };
  };

  /* ================= lists ================= */
  function listForm(l) {
    var n = !l; l = l || { entries: [] };
    A.modal({ title: n ? 'New list' : l.name, submit: n ? 'Create' : 'Save', body: (l.builtin ? '' : A.field('Name', 'name', l.name, { required: true })) + '<h3 style="margin:8px 0">Items</h3>' + editor('item', l.entries.length ? l.entries : [{}], 'Add item') + '<p class="note">Paste several lines to add several items. A renamed item is renamed wherever it was chosen.</p>',
      onSubmit: function (d) {
        var body = { entries: rowsOf().map(function (li) { return { id: li.getAttribute('data-id') || undefined, name: part(li, 'name').value.trim() }; }).filter(function (e) { return e.name; }) };
        if (!l.builtin) body.name = d.name.trim();
        Api.try(n ? Api.post('/api/admin/lists', body) : Api.put('/api/admin/lists/' + l.id, body), n ? 'List created' : 'List saved').then(function (r) { if (r) { A.closeModal(); reload(); } });
        return false;
      } });
  }
  function page(key, title, ic, desc, button, body) { return { nav: 'admin', title: title, html: H.shell('', H.listHead([['Admin', '#/admin'], [title]], ic, title, desc, button) + body) }; }
  function actions(kind, r, name, del) {
    return '<span class="btn-group"><button type="button" class="btn btn--ghost btn--icon" data-act="' + kind + '-edit" data-id="' + esc(r.id) + '" aria-label="Edit ' + esc(name) + '">' + icon('edit', 'icon--sm') + '</button>' + (del === false ? '' : '<button type="button" class="btn btn--ghost btn--icon btn--danger" data-act="' + kind + '-del" data-id="' + esc(r.id) + '" aria-label="Delete ' + esc(name) + '">' + icon('trash', 'icon--sm') + '</button>') + '</span>';
  }
  function listsPage() {
    return page('lists', 'Lists', 'menu', 'The choices behind drop-down fields. Use a list in a layout under Asset Layouts.', btn('New list', 'list-new', '', 'plus', 'btn--primary'), A.table({ id: 'ad-lists', phone: ['show'], rows: A.db.lists, rowId: function (l) { return l.id; },
      columns: [{ key: 'name', label: 'Name' }, { key: 'items', label: 'Items' }, { key: 'show', label: 'Choices', clip: true, get: function (l) { return l.entries.map(function (e) { return e.name; }).join(', '); } },
        { key: 'use', label: 'Used by', clip: true, get: function (l) { return l.builtin ? 'Atlas' : A.db.layouts.filter(function (x) { return x.fields.some(function (f) { return f.listId === l.id; }); }).map(function (x) { return x.name; }).join(', '); } },
        { key: 'act', label: '', sort: false, hide: false, html: function (l) { return actions('list', l, l.name, !l.builtin); } }] }));
  }
  /* IPAM and Racks have their own admin pages, which show the built-in lists behind them. */
  function defaults(key, title, ic, desc, ids) {
    return page(key, title, ic, desc, '', '<div class="settings">' + ids.map(function (id) {
      var l = A.find(A.db.lists, id); if (!l) return '';
      return '<section class="card"><div class="line"><h2 style="margin:0">' + esc(l.name.replace(/^.*: /, '')) + '</h2>' + btn('Edit', 'list-edit', 'data-id="' + id + '"', 'edit') + '</div><p style="margin-top:12px">' + (l.entries.map(function (e) { return '<span class="pill">' + esc(e.name) + '</span>'; }).join(' ') || '<span class="muted">None</span>') + '</p></section>';
    }).join('') + '</div>');
  }

  /* ================= labels ================= */
  function chip(l) { return '<span class="pill label" style="--label:' + esc(l.color) + '">' + esc(l.name) + '</span>'; }
  A.labelsOf = function (type, id) {
    var ids = (A.db.recordLabels || []).filter(function (r) { return r.type === type && r.id === id; }).map(function (r) { return r.label; });
    return (A.db.labels || []).filter(function (l) { return ids.indexOf(l.id) >= 0; });
  };
  A.labelChips = function (type, id) { return A.labelsOf(type, id).map(chip).join(' '); };
  A.labelNames = function (type, id) { return A.labelsOf(type, id).map(function (l) { return l.name; }); };
  function labelPick(type, id) {
    var have = A.labelsOf(type, id).map(function (l) { return l.id; }), all = A.db.labels || [];
    if (!all.length) { A.toast(A.isAdmin() ? 'Create a label first, under Admin › Labels' : 'An administrator has not created any labels yet'); return; }
    A.modal({ title: 'Labels of ' + A.info(type, id).name, body: all.map(function (l) { return '<label class="check"><input type="checkbox" name="' + esc(l.id) + '"' + (have.indexOf(l.id) >= 0 ? ' checked' : '') + '>' + chip(l) + '</label>'; }).join(''),
      onSubmit: function (d) {
        Api.try(Api.put('/api/records/' + type + '/' + enc(id) + '/labels', { labelIds: all.map(function (l) { return l.id; }).filter(function (x) { return d[x]; }) }), 'Labels saved').then(function (r) {
          if (!r) return;
          A.db.recordLabels = A.db.recordLabels.filter(function (x) { return x.type !== type || x.id !== id; }).concat(r.labelIds.map(function (x) { return { label: x, type: type, id: id }; }));
          A.closeModal(); A.render();
        });
        return false;
      } });
  }
  function colorField(value) { return '<label class="field"><span>Color</span><input type="color" name="color" value="' + esc(value) + '" style="width:64px;height:40px;padding:2px"></label>'; }
  function simpleForm(title, url, r, body, okText) {
    A.modal({ title: title, submit: r ? 'Save' : 'Create', body: body, onSubmit: function (d) { Api.try(r ? Api.put(url + '/' + r.id, d) : Api.post(url, d), okText).then(function (x) { if (x) { A.closeModal(); reload(); } }); return false; } });
  }
  function labelForm(l) { simpleForm(l ? 'Edit ' + l.name : 'New label', '/api/admin/labels', l, A.field('Name', 'name', l && l.name, { required: true }) + colorField(l ? l.color : '#2f80ed'), 'Label saved'); }
  function labelsPage() {
    return page('labels', 'Labels', 'tag', 'Colored words you can put on any record, to sort and filter by.', btn('New Label', 'label-new', '', 'plus', 'btn--primary'), A.table({ id: 'ad-labels', phone: ['used'], rows: A.db.labels || [], rowId: function (l) { return l.id; }, empty: 'A label is a word in a color, like “Leased” or “End of life”. Put it on any record and filter lists by it.', add: btn('New Label', 'label-new', '', 'plus'),
      columns: [{ key: 'name', label: 'Label', html: chip }, { key: 'used', label: 'Records', tell: true, get: function (l) { return A.db.recordLabels.filter(function (r) { return r.label === l.id; }).length; } }, { key: 'created', label: 'Created', html: function (l) { return A.date(l.created); } }, { key: 'act', label: '', sort: false, hide: false, html: function (l) { return actions('label', l, l.name); } }] }));
  }

  /* ================= flags ================= */
  var COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'grey'].map(function (c) { return [c, c.charAt(0).toUpperCase() + c.slice(1)]; });
  function flagTypeForm(f) { simpleForm(f ? 'Edit ' + f.name : 'New flag', '/api/admin/flag-types', f, A.field('Name', 'name', f && f.name, { required: true }) + A.field('Color', 'color', f ? f.color : 'blue', { type: 'select', options: COLORS }), 'Flag saved'); }
  function flagsPage() {
    return page('flags', 'Flags', 'flag', 'Flags mark records that need attention. Review them under Global › Flag Review.', btn('New Flag', 'flagtype-new', '', 'plus', 'btn--primary'), A.table({ id: 'ad-flags', phone: ['used'], rows: A.db.flagTypes, rowId: function (f) { return f.id; }, search: false, empty: 'No flags yet',
      columns: [{ key: 'name', label: 'Flag', html: function (f) { return A.flagPills([{ flag: f.id }]); } }, { key: 'used', label: 'In use', tell: true, get: function (f) { return A.db.flags.filter(function (x) { return x.flag === f.id; }).length; } }, { key: 'act', label: '', sort: false, hide: false, html: function (f) { return actions('flagtype', f, f.name); } }] }));
  }
  function flagEdit(id) {
    var f = A.find(A.db.flags, id); if (!f) return;
    A.modal({ title: 'Edit flag', body: A.field('Flag', 'flag', f.flag, { type: 'select', options: A.db.flagTypes.map(function (t) { return [t.id, t.name]; }) }) + A.field('Description', 'desc', f.desc, { type: 'textarea' }),
      onSubmit: function (d) { Api.try(Api.put('/api/flags/' + enc(id), { flagTypeId: d.flag, description: d.desc }), 'Flag saved').then(function (r) { if (r) { f.flag = r.flagTypeId; f.desc = r.description; A.closeModal(); A.render(); } }); return false; } });
  }

  /* ================= hooks ================= */
  var admin0 = V.admin;
  V.admin = function (key) {
    if (A.remote) switch (key) {
      case 'lists': return listsPage();
      case 'labels': return labelsPage();
      case 'flags': return flagsPage();
      case 'ipam': return defaults('ipam', 'Networks', 'network', 'The choices for networks and addresses.', ['list-ipam-status', 'list-ipam-role']);
      case 'racks': return defaults('racks', 'Racks', 'rack', 'What racks are used for.', ['list-rack-role']);
    }
    return admin0(key);
  };
  function remove(what, name, url) { A.confirm('Delete ' + what, 'Delete “' + name + '”?', 'Delete', function () { Api.try(Api.del(url), 'Deleted ' + name).then(function (r) { if (r !== null) reload(); }); }); }
  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    if (!A.remote) return click0 && click0(act, el, e);
    var id = el.getAttribute('data-id'), li = el.closest && el.closest('.rowed'), x;
    switch (act) {
      case 'field-show': toggleSecret(id, el.getAttribute('data-key')); return;
      case 'row-add': var ol = document.querySelector('#modal-form .rowed-list'); ol.insertAdjacentHTML('beforeend', ROWS[ol.getAttribute('data-kind')]({})); ol.lastChild.querySelector('input').focus(); return;
      case 'row-del': li.remove(); return;
      case 'row-up': if (li.previousElementSibling) { li.parentNode.insertBefore(li, li.previousElementSibling); el.focus(); } return;
      case 'row-down': if (li.nextElementSibling) { li.parentNode.insertBefore(li.nextElementSibling, li); el.focus(); } return;
      case 'list-new': listForm(null); return;
      case 'list-edit': x = A.find(A.db.lists, id); if (x) listForm(x); return;
      case 'list-del': x = A.find(A.db.lists, id); if (x) remove('list', x.name, '/api/admin/lists/' + id); return;
      case 'label-new': labelForm(null); return;
      case 'label-edit': x = A.find(A.db.labels, id); if (x) labelForm(x); return;
      case 'label-del': x = A.find(A.db.labels, id); if (x) remove('label', x.name, '/api/admin/labels/' + id); return;
      case 'label-pick': labelPick(el.getAttribute('data-type'), id); return;
      case 'flagtype-new': flagTypeForm(null); return;
      case 'flagtype-edit': x = A.find(A.db.flagTypes, id); if (x) flagTypeForm(x); return;
      case 'flagtype-del': x = A.find(A.db.flagTypes, id); if (x) remove('flag', x.name, '/api/admin/flag-types/' + id); return;
      case 'flag-edit': flagEdit(id); return;
    }
    return click0 && click0(act, el, e);
  };
  var change0 = A.extraChange;
  A.extraChange = function (act, el) {
    if (act !== 'row-type') return change0 && change0(act, el);
    var li = el.closest('.rowed'); part(li, 'listbox').hidden = el.value !== 'list'; part(li, 'expirybox').hidden = el.value !== 'date';
  };
  document.addEventListener('paste', function (e) {
    var li = e.target.closest && e.target.closest('.rowed-list[data-kind=item] .rowed'), lines = li && (e.clipboardData.getData('text') || '').split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
    if (!lines || lines.length < 2) return;
    e.preventDefault();
    if (!e.target.value) e.target.value = lines.shift();
    li.insertAdjacentHTML('afterend', lines.map(function (n) { return itemRow({ name: n }); }).join(''));
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || !e.target.closest || !e.target.closest('.rowed-list[data-kind=item]') || e.target.tagName !== 'INPUT') return;
    e.preventDefault(); e.target.closest('.rowed').insertAdjacentHTML('afterend', itemRow({})); e.target.closest('.rowed').nextElementSibling.querySelector('input').focus();
  });
})();
