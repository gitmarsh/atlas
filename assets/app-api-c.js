/* Slice C wiring to the backend: passwords, the vault, KB articles (and folders), processes and their runs.
   Loaded after app-more.js. When App.remote is true the mutations on these pages go through the API and
   App.db is updated from the responses; without a server the prototype's local behaviour stays as it was. */
(function () {
  'use strict';
  var W = window.App.words, A = window.App, V = A.views, UI = A.ui, esc = A.esc;
  var remote = function () { return !!A.remote; };
  var MINE = { password: 1, article: 1, process: 1 };
  var revealed = {};   /* password id -> value shown while the eye icon is on */

  /* ---------- helpers ---------- */
  function upsert(coll, item) { var list = A.db[coll] = A.db[coll] || []; for (var i = 0; i < list.length; i++) if (list[i].id === item.id) { list[i] = item; return; } list.push(item); }
  function drop(coll, id) { var list = A.db[coll]; if (list) A.db[coll] = list.filter(function (x) { return x.id !== id; }); }
  function go(hash) { if (location.hash === hash) A.render(); else location.hash = hash; }
  function opt(v, label, cur) { return '<option value="' + esc(v) + '"' + (cur === v ? ' selected' : '') + '>' + esc(label) + '</option>'; }
  A.passwordRow = passwordRow;
  function passwordRow(r) { return { id: r.id, company: r.company, name: r.name, username: r.username, url: r.url, notes: r.notes, folder: r.folder, pwned: r.pwned == null ? null : r.pwned, asset: r.assetId || undefined, hasPassword: !!r.hasPassword, hasOtp: !!r.hasOtp, passwordChanged: r.passwordChanged, synced: r.synced || null, atlasOnly: !!r.atlasOnly, created: r.created, updated: r.updated, createdBy: r.createdBy }; }
  function articleRow(r) { return { id: r.id, company: r.company || '', name: r.name, folder: r.folder, html: r.html, public: !!r.public, share: r.share || null, synced: r.synced || null, archived: !!r.archived, created: r.created, updated: r.updated, createdBy: r.createdBy }; }
  function vaultRow(r) { return { id: r.id, name: r.name, username: r.username, url: r.url, notes: r.notes, folder: r.folder || '', hasPassword: !!r.hasPassword, created: r.created, updated: r.updated, createdBy: r.createdBy }; }
  function runRow(r) { return { id: r.id, process: r.process, started: r.started, by: r.by, done: r.done || {}, assignee: r.assignee, due: r.due }; }
  function syncProcess(p) { var runs = A.db.runs.filter(function (r) { return r.process === p.id; }); p.runs = runs.length; return runs; }
  function parentHash(type, rec) {
    if (type === 'password') return '#/c/' + rec.company + '/passwords';
    if (type === 'process') return '#/c/' + rec.company + '/processes';
    return rec.company ? '#/c/' + rec.company + '/kb' : '#/kba';
  }

  /* ---------- workspace defaults for collections the backend does not provide yet ---------- */
  var loadRemote0 = A.loadRemote;
  A.loadRemote = function () {
    return loadRemote0().then(function (ok) {
      if (ok) defaults();
      return ok;
    });
  };
  function defaults() {
    var db = A.db, M = window.SEED_MORE || {};
    if (!db.relations) db.relations = [];
    if (!db.runs) db.runs = [];
    if (!db.photoFolders) db.photoFolders = [];
    if (!db.photos) db.photos = [];
    if (!db.settings) db.settings = { singular: 'Client', plural: 'Clients', weekStart: 'Sunday', timezone: '(GMT-06:00) Central Time (US & Canada)', ipControl: false, ips: [], csp: { frame: true, media: true, style: true, script: true }, frames: (M.frameSources || []).slice(), accentLight: '', accentDark: '' };
    if (!db.groups) db.groups = [];
    if (!db.lists) db.lists = [];
    ['labels', 'alerts', 'workflows', 'templates', 'passwordFolders', 'rackRoles'].forEach(function (k) { if (!db[k]) db[k] = []; });
    if (!db.prefs) db.prefs = {};
    if (!db.prefs.dash) db.prefs.dash = { order: [], hidden: [] };
    if (!db.prefs.cols) db.prefs.cols = {};
    if (!db.prefs.collapsed) db.prefs.collapsed = {};
    if (!db.prefs.visits) db.prefs.visits = {};
    db.processes.forEach(function (p) { if (p.desc == null) p.desc = (M.procDesc || {})[p.name] || ''; });
  }

  /* ---------- forms ---------- */
  /* Folders exist by being used, like those of the knowledge base; the client's others are suggested. */
  function folderField(p, cid) { return A.folders.field(A.db.passwords.filter(function (x) { return x.company === cid; }), p.folder); }
  /* `sent` holds values that arrived through a request link; `done` runs once they are saved. */
  function passwordForm(p, cid, sent, done) {
    var n = !p; p = p || {}; sent = sent || {};
    var assets = A.db.assets.filter(function (a) { return a.company === cid; }).map(function (a) { return [a.id, a.name]; });
    var assetField = '<label class="field"><span>Parent asset</span><select name="assetId">' + opt('', 'None', p.asset || '') + assets.map(function (a) { return opt(a[0], a[1], p.asset || ''); }).join('') + '</select></label>';
    if (p.synced && !p.synced.writable) {   /* a read-only copy: only the link to an asset is Atlas's own */
      A.modal({ title: 'Edit ' + p.name, submit: 'Save', body: '<p class="note">This password is managed in Bitwarden (' + esc(p.synced.name) + '). Change it there and it updates here on the next sync.</p>' + folderField(p, cid) + assetField,
        onSubmit: function (d) {
          var was = A.formStart(), body = A.changes({ folder: d.folder.trim(), assetId: d.assetId || null }, { folder: was.folder.trim(), assetId: was.assetId || null }); if (A.none(body)) return true;
          Api.try(Api.put('/api/passwords/' + encodeURIComponent(p.id), body), 'Password saved').then(function (r) { if (!r) return; A.closeModal(); upsert('passwords', passwordRow(r)); A.render(); });
          return false;
        } });
      return;
    }
    var goes = (A.db.passwordsGoTo || {})[cid], targets = n ? (A.db.passwordTargets || []).filter(function (t) { return t.company === cid; }) : [], key = function (t) { return JSON.stringify([t.integrationId, t.kind, t.id]); };
    A.modal({ again: n && !done, title: n ? 'New Password' : 'Edit ' + p.name, submit: n ? 'Create' : 'Save',
      body: (targets.length ? A.field('Save in', 'target', key(targets[0]), { type: 'select', options: targets.map(function (t) { return [key(t), t.label]; }).concat([['', 'Atlas only']]) }) : '') + A.field('Name', 'name', p.name, { required: true }) + A.field('Username', 'username', sent.username || p.username) +
        A.pw.generator(p.hasPassword ? 'Unchanged if left blank' : 'Not set yet', sent.password) + A.pw.otpField(p, sent.otp) +
        A.field('URL', 'url', sent.url || p.url) +
        folderField(p, cid) + assetField + A.field('Notes', 'notes', sent.notes ? [p.notes, sent.notes].filter(Boolean).join('\n\n') : p.notes, { type: 'textarea' }) + '<p class="note">' + (done ? 'These values came in through your request link. Nothing changes until you save. ' : '') + (p.synced ? 'Saving also changes it in Bitwarden (' + esc(p.synced.name) + ') and takes a few seconds.' + (p.synced.clients > 1 ? W(' <strong>It is one login for ' + p.synced.clients + ' clients, and changes for all of them.</strong>') : '') : 'The password is encrypted on the server. On the record it stays hidden until somebody shows or copies it.') + '</p>' + (!n && !p.synced && goes ? '<label class="check"><input type="checkbox" name="atlasOnly"' + (p.atlasOnly ? ' checked' : '') + '> Keep it only in Atlas, do not send it to Bitwarden</label>' : ''),
      onSubmit: function (d) {
        if (!d.name.trim()) return false;
        var read = function (x) { return { name: x.name.trim(), username: x.username.trim(), url: x.url.trim(), notes: x.notes.trim(), folder: x.folder.trim(), assetId: x.assetId || null, atlasOnly: !!x.atlasOnly }; }, body = read(d), was = read(A.formStart());
        /* What came in through a request link is new, although it stood in the form from the start. */
        ['username', 'url', 'notes'].forEach(function (k) { if (sent[k]) was[k] = (p[k] || '').trim(); });
        if (n) delete body.atlasOnly; else body = A.changes(body, was);
        if (d.password) body.password = d.password;
        if (d.otpRemove) body.otp = ''; else if (d.otp.trim()) body.otp = d.otp.trim();
        if (d.target) { var t = JSON.parse(d.target); body.target = { integrationId: t[0], kind: t[1], id: t[2] }; }
        if (n && goes) body.atlasOnly = targets.length > 0 && !d.target;
        if (A.none(body)) { if (done) done(); return true; }
        if (d.target || p.synced && Object.keys(body).some(function (k) { return k !== 'folder' && k !== 'assetId'; })) A.toast('Saving to Bitwarden…');
        Api.try(n ? Api.post('/api/companies/' + encodeURIComponent(cid) + '/passwords', body) : Api.put('/api/passwords/' + encodeURIComponent(p.id), body), n ? 'Password created' : 'Password saved')
              .then(function (r) { if (!r) return; UI.reveal[r.id] = false; A.forgetPassword(r.id); A.closeModal(); upsert('passwords', passwordRow(r)); A.bw.saved(r); if (n && A.oneMore(function () { passwordForm(null, cid); })) return; if (n && !done) { go('#/passwords/' + r.id); return; } A.render(); if (done) done(); });
        return false; /* the dialog closes once the server has answered */
      } });
  }
  function articleForm(a, cid) {
    var n = !a, folders = {}; a = a || { folder: '' };
    if (a.synced && a.synced.mode === 'in') { /* a copy: only who sees it is Atlas's own */
      A.modal({ title: 'Edit ' + a.name, submit: 'Save', body: '<p class="note">This article is written in NinjaOne. Change it there, and it changes here with the next sync.</p><label class="check"><input type="checkbox" name="public"' + (a.public ? ' checked' : '') + W('>Show it in the client portal</label>'),
        onSubmit: function (d) { Api.try(Api.put('/api/articles/' + encodeURIComponent(a.id), { public: !!d.public }), 'Article saved').then(function (r) { if (!r) return; A.closeModal(); upsert('articles', articleRow(r)); A.render(); }); return false; } });
      return;
    }
    A.db.articles.forEach(function (x) { if ((x.company || '') === (cid || '') && x.folder) folders[x.folder] = 1; });
    A.modal({ title: n ? 'New Article' : 'Edit ' + a.name, submit: n ? 'Create' : 'Save', wide: true, guard: true,
      body: A.field('Title', 'name', a.name, { required: true }) + '<label class="field"><span>Folder</span><input type="text" name="folder" list="kb-folders" value="' + esc(a.folder) + '"><datalist id="kb-folders">' + Object.keys(folders).sort().map(function (f) { return '<option value="' + esc(f) + '">'; }).join('') + '</datalist></label>' +
        A.editorField('Content', 'html', a.html, true, true) + '<label class="check"><input type="checkbox" name="public"' + (a.public ? ' checked' : '') + W('>Show it in the client portal</label>'),
      onSubmit: function (d) {
        if (!d.name.trim()) return false;
        var body = { name: d.name.trim(), folder: d.folder.trim(), public: !!d.public, html: d.html };
        Api.try(n ? Api.post(cid ? '/api/companies/' + encodeURIComponent(cid) + '/articles' : '/api/kb', body) : Api.put('/api/articles/' + encodeURIComponent(a.id), body), n ? 'Article created' : 'Article saved')
          .then(function (r) {
            if (!r) return;
            A.closeModal();
            upsert('articles', articleRow(r));
            if (n) go('#/kba/' + r.id); else A.render();
          });
        return false;
      } });
  }
  function vaultForm(v) {
    var n = !v; v = v || {};
    A.modal({ title: n ? 'New Vault Entry' : 'Edit ' + v.name, submit: n ? 'Create' : 'Save',
      body: A.field('Name', 'name', v.name, { required: true }) + A.field('Username', 'username', v.username) +
        '<label class="field"><span>Password</span><input type="password" name="password" autocomplete="new-password"' + (v.hasPassword ? ' placeholder="Unchanged if left blank"' : '') + '></label>' +
        A.field('URL', 'url', v.url) + A.folders.field(A.db.vault, v.folder) + A.field('Notes', 'notes', v.notes, { type: 'textarea' }) + '<p class="note">Vault entries are yours alone and encrypted on the server.</p>',
      onSubmit: function (d) {
        if (!d.name.trim()) return false;
        var read = function (x) { return { name: x.name.trim(), username: x.username.trim(), url: x.url.trim(), notes: x.notes.trim(), folder: x.folder.trim() }; }, body = n ? read(d) : A.changes(read(d), read(A.formStart()));
        if (d.password) body.password = d.password;
        if (A.none(body)) return true;
        Api.try(n ? Api.post('/api/vault', body) : Api.put('/api/vault/' + encodeURIComponent(v.id), body), n ? 'Vault entry created' : 'Vault entry saved').then(function (r) { if (!r) return; A.closeModal(); upsert('vault', vaultRow(r)); A.render(); });
        return false;
      } });
  }
  function renameFolder(cid, old) {
    A.modal({ title: 'Edit folder', body: A.field('Folder name', 'name', old, { required: true }), onSubmit: function (v) {
      var name = v.name.trim(); if (!name) return false;
      var list = A.db.articles.filter(function (a) { return a.company === cid && a.folder === old; });
      Api.try(Promise.all(list.map(function (a) { return Api.put('/api/articles/' + encodeURIComponent(a.id), { folder: name }); })), 'Folder renamed')
        .then(function (rows) { if (!rows) return; A.closeModal(); rows.forEach(function (r) { upsert('articles', articleRow(r)); }); go('#/c/' + cid + '/kb/' + encodeURIComponent(name)); });
      return false;
    } });
  }
  function deleteRecord(type, id) { var i = A.info(type, id); if (i) A.askDelete(type, [id], parentHash(type, i.rec)); }
  function archiveArticles(ids, archived) {
    Api.many(ids, function (id) { return Api.post('/api/articles/' + encodeURIComponent(id) + '/archive', { archived: archived }).then(function (r) { upsert('articles', articleRow(r)); }); },
      archived ? 'archived' : 'restored', { undo: archived ? function (done) { archiveArticles(done, false); } : null }).then(function (ok) { A.untick(ok); A.render(); });
  }
  function deleteVault(ids) {
    Api.many(ids, function (id) { return Api.del('/api/vault/' + encodeURIComponent(id)); }, 'deleted').then(function (ok) {
      ok.forEach(function (id) { drop('vault', id); });
      A.untick(ok); A.render();
    });
  }

  A.vaultForm = vaultForm;

  /* ---------- clicks ---------- */
  /* Acts app-main.js answers in its own switch (new-password, new-article, new-vault, rec-edit, rec-del,
     reveal) never reach A.extraClick, so they are intercepted in the capture phase when a server is in
     use; without a server the prototype's handlers run as before. */
  var MAIN_ACTS = { 'new-password': 1, 'new-article': 1, 'new-vault': 1, 'rec-edit': 1, 'rec-del': 1, reveal: 1 };
  var MORE_ACTS = { 'kbf-rename': 1, 'run-del': 1 };
  function handles(act, el) {
    if (!remote()) return false;
    var type = el.getAttribute('data-type');
    if (act === 'rec-edit' || act === 'rec-del') return !!MINE[type];
    return !!MAIN_ACTS[act] || !!MORE_ACTS[act];
  }
  function click(act, el, e) {
    var d = function (k) { return el.getAttribute('data-' + k); }, i, p;
    switch (act) {
      case 'new-password': e.preventDefault(); passwordForm(null, d('company')); break;
      case 'new-article': e.preventDefault(); articleForm(null, d('company')); break;
      case 'new-vault': vaultForm(null); break;
      case 'rec-edit':
        i = A.info(d('type'), d('id')); if (!i) break;
        if (i.type === 'password') passwordForm(i.rec, i.rec.company); else if (i.type === 'article') articleForm(i.rec, i.rec.company); else if (i.type === 'process') A.apiD.form('process', i.rec);
        break;
      case 'rec-del': deleteRecord(d('type'), d('id')); break;
      case 'kbf-rename': renameFolder(d('company'), d('key')); break;
      case 'run-del':
        var run = A.find(A.db.runs, d('id')); if (!run) break;
        p = A.find(A.db.processes, run.process); var ticked = Object.keys(run.done || {}).filter(function (k) { return run.done[k]; }).length;
        A.confirm('Delete this run', 'Delete the run started ' + A.date(run.started, true) + ' by ' + run.by + '? ' + (ticked ? 'Its ' + ticked + (ticked === 1 ? ' ticked step goes' : ' ticked steps go') + ' with it.' : 'Nothing in it is ticked yet.') + ' This cannot be undone.', 'Delete', function () {
          Api.try(Api.del('/api/processes/' + encodeURIComponent(run.process) + '/runs/' + encodeURIComponent(run.id)), 'Run deleted').then(function (r) { if (!r) return; drop('runs', run.id); if (p) syncProcess(p); A.render(); });
        });
        break;
      case 'reveal':
        var id = d('id');
        if (UI.reveal[id]) { UI.reveal[id] = false; delete revealed[id]; A.render(); break; }
        var pw = A.find(A.db.passwords, id); if (!pw) break;
        if (!pw.hasPassword) { A.toast('No password is stored for this record', true); break; }
        Api.try(Api.get('/api/passwords/' + encodeURIComponent(id) + '/reveal'), null).then(function (r) { if (!r) return; revealed[id] = r.password || ''; UI.reveal[id] = true; A.pw.revealed(id); A.render(); });
        break;
    }
  }
  var prevClick = A.extraClick;
  A.extraClick = function (act, el, e) { if (MORE_ACTS[act] && handles(act, el)) return click(act, el, e); return prevClick && prevClick(act, el, e); };

  /* changes: ticking a subtask in a run */
  var prevChange = A.extraChange;
  A.extraChange = function (act, el) {
    if (remote() && act === 'run-task') {
      var run = A.find(A.db.runs, el.getAttribute('data-id')); if (!run) return;
      Api.try(Api.post('/api/processes/' + encodeURIComponent(run.process) + '/runs/' + encodeURIComponent(run.id) + '/tasks', { taskKey: el.getAttribute('data-key'), done: el.checked }), null)
        .then(function (r) { if (r) run.done = r.done || {}; A.render(); });
      return;
    }
    return prevChange && prevChange(act, el);
  };

  /* Capture-phase clicks: the app-main.js acts listed above, plus the bulk actions it handles itself
     (archive / restore articles, delete vault entries). */
  document.addEventListener('click', function (e) {
    if (!remote()) return;
    var bulk = e.target.closest('[data-act="t-bulk"]');
    if (bulk) {
      var act = bulk.getAttribute('data-key'), ids = A.selected(bulk.getAttribute('data-table'));
      if (act === 'archive-articles') { e.stopPropagation(); e.preventDefault(); archiveArticles(ids, true); }
      else if (act === 'restore-articles') { e.stopPropagation(); e.preventDefault(); archiveArticles(ids, false); }
      else if (act === 'del-vault' && ids.length) {
        e.stopPropagation(); e.preventDefault();
        A.confirm('Delete ' + ids.length + (ids.length === 1 ? ' entry' : ' entries'), 'Delete ' + ids.slice(0, 8).map(function (id) { var v = A.find(A.db.vault, id); return '“' + (v ? v.name : '') + '”'; }).join(', ') + (ids.length > 8 ? ' and ' + (ids.length - 8) + ' more' : '') + ' for good? This cannot be undone.', 'Delete', function () { deleteVault(ids); });
      }
      return;
    }
    var el = e.target.closest('[data-act]');
    if (!el || el.tagName === 'INPUT' || el.tagName === 'SELECT') return;
    var what = el.getAttribute('data-act');
    if (!MAIN_ACTS[what] || !handles(what, el)) return;
    e.preventDefault(); e.stopPropagation();
    click(what, el, e);
  }, true);

  /* single and bulk deletes of passwords and articles go through the API (app-main.js calls A.removeRecord) */
  var removeRecord0 = A.removeRecord;
  A.removeRecord = function (type, id) {
    if (remote() && MINE[type]) {
      Api.try(Api.del((type === 'password' ? '/api/passwords/' : type === 'article' ? '/api/articles/' : '/api/processes/') + encodeURIComponent(id)), null)
        .then(function (r) { if (r) { drop(type === 'password' ? 'passwords' : type === 'article' ? 'articles' : 'processes', id); A.render(); } });
      return;
    }
    return removeRecord0(type, id);
  };

  /* the password page shows the revealed value instead of the prototype's note */
  var passwordView = V.password;
  V.password = function (id) {
    var note = A.db.passwordNote;
    if (remote() && UI.reveal[id] && revealed[id] != null) A.db.passwordNote = revealed[id];
    try { return passwordView(id); } finally { A.db.passwordNote = note; }
  };
  A.passwordForm = passwordForm;
  A.revealedPassword = function (id) { return revealed[id] || ''; };
  A.forgetPassword = function (id) { delete revealed[id]; };
})();
