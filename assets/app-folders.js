/* Folders of passwords and vault entries, and getting a vault in and out as a CSV file. A folder is a name on the
   entries, so it is there as long as something lies in it. Server only. */
(function () {
  'use strict';
  var A = window.App, H = A.h, esc = A.esc, icon = A.icon, F = A.folders = {};
  var KIND = { password: ['passwords', '/api/passwords/'], vault: ['vault', '/api/vault/'] };

  function names(rows) { var n = {}; rows.forEach(function (r) { if (r.folder) n[r.folder] = (n[r.folder] || 0) + 1; }); return n; }
  function sorted(o) { return Object.keys(o).sort(function (a, b) { return a.localeCompare(b, undefined, { numeric: true }); }); }
  F.field = function (rows, value) {
    return '<label class="field"><span>Folder</span><input type="text" name="folder" maxlength="120" list="folder-names" value="' + esc(value || '') + '"><datalist id="folder-names">' + sorted(names(rows)).map(function (f) { return '<option value="' + esc(f) + '">'; }).join('') + '</datalist></label>';
  };
  /* The folders above a table: a click shows what lies in one. */
  F.bar = function (table, rows) {
    var n = names(rows), list = sorted(n), now = A.tstate(table).filters.folder || '';
    if (!list.length) return '';
    return '<div class="folders" role="group" aria-label="Folders">' + [['', 'All', rows.length]].concat(list.map(function (f) { return [f, f, n[f]]; })).map(function (f) {
      return '<button type="button" class="btn" data-act="folder-show" data-table="' + esc(table) + '" data-key="' + esc(f[0]) + '" aria-pressed="' + (now === f[0]) + '">' + (f[0] ? icon('folder', 'icon--sm') : '') + '<span>' + esc(f[1]) + '</span> <span class="count">' + f[2] + '</span></button>';
    }).join('') + '</div>';
  };
  function move(kind, ids, folder) {
    var k = KIND[kind], done = 0;
    /* One after the other: a synced password may take a moment. */
    return Api.try(ids.reduce(function (before, id) { return before.then(function () { return Api.put(k[1] + encodeURIComponent(id), { folder: folder }).then(function () { done++; var r = A.find(A.db[k[0]], id); if (r) r.folder = folder; }); }); }, Promise.resolve()).then(function () { return true; }), folder ? 'Moved to ' + folder : 'Taken out of the folder').then(function (ok) {
      if (ok) A.closeModal(); if (ok || done) { Object.keys(A.tableState).forEach(function (t) { A.tableState[t].sel = {}; }); if (ok) A.render(); }
    });
  }
  function newFolder(kind, cid) {
    var rows = A.db[KIND[kind][0]].filter(function (r) { return kind === 'vault' || r.company === cid; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
    if (!rows.length) { A.toast(kind === 'vault' ? 'Add an entry first, then put it into a folder' : 'Add a password first, then put it into a folder'); return; }
    A.modal({ title: 'New folder', submit: 'Create', body: A.field('Folder name', 'folder', '', { required: true }) + '<fieldset class="folders__pick"><legend>What goes into it</legend>' + rows.map(function (r) {
      return '<label class="check"><input type="checkbox" data-folder-pick value="' + esc(r.id) + '"> <span>' + esc(r.name) + (r.username ? ' <span class="muted small">' + esc(r.username) + '</span>' : '') + (r.folder ? ' <span class="muted small">(now in ' + esc(r.folder) + ')</span>' : '') + '</span></label>'; }).join('') + '</fieldset>',
      onSubmit: function (d) {
        var ids = [].map.call(document.querySelectorAll('[data-folder-pick]:checked'), function (x) { return x.value; }), name = d.folder.trim();
        if (!name || !ids.length) { A.toast(name ? 'Choose at least one entry' : 'Enter a name'); return false; }
        move(kind, ids, name); return false;
      } });
  }

  /* ---------- CSV ---------- */
  /* The headings of Atlas, Hudu, Bitwarden, 1Password, LastPass, KeePass, Chrome, Firefox and Safari. */
  var HEAD = { name: ['name', 'title', 'account', 'item name'], username: ['username', 'user name', 'login_username', 'login name', 'login', 'user', 'email'], password: ['password', 'login_password'], url: ['url', 'login_uri', 'website', 'web site', 'login url', 'uri', 'urls'], notes: ['notes', 'note', 'extra', 'comments', 'description'], folder: ['folder', 'grouping', 'group', 'vault'] };
  F.read = function (text) {
    var rows = A.csv.read(text.replace(/^\uFEFF/, '')); if (rows.length < 2) return { items: [], error: 'No entries were found. The first line has to hold the headings' };
    var head = rows[0].map(function (h) { return h.trim().toLowerCase(); }), at = {};
    Object.keys(HEAD).forEach(function (k) { HEAD[k].some(function (h) { var i = head.indexOf(h); if (i >= 0) at[k] = i; return i >= 0; }); });
    if (at.password === undefined && at.username === undefined) return { items: [], error: 'There is no column called “password” or “username”' };
    var items = rows.slice(1).map(function (r) { var o = {}; Object.keys(at).forEach(function (k) { o[k] = k === 'password' ? r[at[k]] || '' : (r[at[k]] || '').trim(); }); return o; }).filter(function (o) { return o.name || o.username || o.password; });
    var MAX = { name: 200, username: 2000, password: 2000, url: 2000, notes: 20000, folder: 120 }, long = [];
    items.forEach(function (o) { if (!o.name) o.name = ''; Object.keys(MAX).forEach(function (k) { if ((o[k] || '').length > MAX[k]) long.push('“' + (o.name || o.username).slice(0, 40) + '”: ' + k + ' is longer than ' + MAX[k].toLocaleString() + ' characters'); }); });
    return { items: items, error: !items.length ? 'No entries were found' : long.length ? 'Shorten these first, nothing was imported. ' + long.slice(0, 5).join('; ') + (long.length > 5 ? ' and ' + (long.length - 5) + ' more' : '') : '' };
  };
  function importForm() {
    A.modal({ title: 'Import into My Vault', submit: 'Import', body: '<p>Choose a CSV file. Exports of Bitwarden, 1Password, LastPass, KeePass, Chrome, Firefox and Safari work as they are.</p><label class="field"><span>File</span><input type="file" id="vault-file" accept=".csv,text/csv" required></label><p class="note">Columns: name, username, password, url, notes, folder. Entries you already have are left out. The file holds readable passwords, so delete it afterwards.</p>',
      onSubmit: function () {
        var f = document.getElementById('vault-file').files[0]; if (!f) return false;
        f.text().then(function (text) {
          var r = F.read(text); if (r.error) { A.showErrors({ message: r.error }); return; }
          return Api.try(Api.post('/api/vault/import', { items: r.items }), null).then(function (x) { if (!x) return; A.closeModal(); A.toast(x.added + ' added' + (x.same ? ', ' + x.same + ' were there already' : '')); return A.loadRemote().then(function () { A.render(); }); });
        });
        return false;
      } });
  }
  function exportVault() {
    if (!A.db.vault.length) { A.toast('Your vault is empty'); return; }
    A.modal({ title: 'Export My Vault', submit: 'Export', body: '<p>This saves all ' + A.db.vault.length + ' entries to a CSV file.</p><p class="note">The passwords in it are readable for anyone who opens the file. Delete it when you no longer need it.</p>',
      onSubmit: function () { Api.try(Api.post('/api/vault/export', {}), null).then(function (r) { if (!r) return; var cols = ['folder', 'name', 'username', 'password', 'url', 'notes']; A.closeModal(); A.download('my-vault.csv', A.csv.write([cols].concat(r.items.map(function (i) { return cols.map(function (c) { return i[c]; }); })))); }); return false; } });
  }

  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    var d = function (k) { return el.getAttribute('data-' + k); };
    if (A.remote) switch (act) {
      case 'folder-show': A.tstate(d('table')).filters.folder = d('key'); A.render(); return;
      case 'folder-new': newFolder(d('kind'), d('company')); return;
      case 'vault-export': exportVault(); return;
      case 'vault-import': importForm(); return;
    }
    return click0 && click0(act, el, e);
  };
  var bulk0 = A.extraBulk;
  A.extraBulk = function (act, ids) {
    var m = /^folder:(\w+)$/.exec(act); if (!m) return bulk0 && bulk0(act, ids);
    if (!ids.length) return;
    var all = A.db[KIND[m[1]][0]], first = A.find(all, ids[0]);
    A.modal({ title: 'Move ' + ids.length + ' to a folder', submit: 'Move', body: F.field(all.filter(function (r) { return r.company === first.company; }), '') + '<p class="note">A new name makes a new folder. Leave it empty to take them out of their folder.</p>', onSubmit: function (v) { move(m[1], ids, v.folder.trim()); return false; } });
  };
})();
