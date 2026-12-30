/* Passwords in step with Bitwarden: what the next sync would do, which version of a login stays when both sides
   changed it, and how a password says where it stands. The connection itself is set up in app-api-admin.js. */
(function () {
  'use strict';
  var A = window.App, W = A.words, H = A.h, esc = A.esc, icon = A.icon, btn = H.btn, B = A.bw = {};
  var NAMES = { name: 'Name', username: 'Username', password: 'Password', url: 'URL', notes: 'Notes', otp: 'One-time password key' };
  function count(n, one, more) { return n + ' ' + (n === 1 ? one : more); }
  function list(a) { var n = a.map(function (k) { return NAMES[k].toLowerCase(); }); return n.length > 1 ? n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1] : n[0]; }

  /* ---------- on a password ---------- */
  B.troubled = function (p) { var s = p.synced; return !!s && (s.gone || s.clash && s.clash.length > 0 || !!s.problem); };
  B.banner = function (p) {
    var s = p.synced; if (!s || !s.writable) return '';
    var box = function (title, text, button) { return '<div class="banner banner--warn">' + icon('alert') + '<div class="grow"><strong>' + title + '</strong><p class="small muted">' + text + '</p></div>' + (button || '') + '</div>'; };
    var ask = btn('Decide', 'bw-decide', 'data-id="' + esc(p.id) + '"', '', 'btn--primary');
    if (s.gone) return box('Deleted in Bitwarden, changed in Atlas', 'Decide whether it stays.', ask);
    if (s.clash.length) return box('Changed in Atlas and in Bitwarden', 'The ' + esc(list(s.clash)) + (s.clash.length > 1 ? ' differ' : ' differs') + '. Until you decide, each side keeps its own.', ask);
    if (s.problem) return box(s.waiting ? 'Not in Bitwarden yet' : 'Bitwarden', esc(s.problem) + '. Your change is saved in Atlas.', btn('Try again', 'bw-retry', 'data-id="' + esc(p.id) + '"', 'redo'));
    return s.waiting ? box('On its way to Bitwarden', 'Your change is saved in Atlas and is sent in a moment.') : '';
  };
  B.line = function (p) {
    var s = p.synced, to = (A.db.passwordsGoTo || {})[p.company];
    if (s) return '<p class="small muted">' + icon('sync', 'icon--sm') + ' ' + (s.writable ? 'Synced with Bitwarden, both ways' : 'From Bitwarden, read-only here') + ' (' + esc(s.name) + ')' + (s.clients > 1 ? W(' · one login for ' + s.clients + ' clients') : '') + '</p>';
    if (!to) return '';
    return '<p class="small muted">' + (p.atlasOnly ? 'Only in Atlas, never sent to Bitwarden' : 'Goes to Bitwarden with the next sync (' + esc(to) + ')') + '</p>';
  };
  /* What the toast says after a save. */
  B.saved = function (r) {
    var s = r.synced; if (!s) return;
    if (s.clash.length || s.gone) A.toast('Saved. Bitwarden has another version: decide which one stays');
    else if (s.waiting) A.toast('Saved in Atlas. Bitwarden gets it as soon as it can be reached');
  };
  function put(r) { var l = A.db.passwords; for (var i = 0; i < l.length; i++) if (l[i].id === r.id) { l[i] = A.passwordRow(r); return; } }

  function decide(p) {
    Api.get('/api/passwords/' + encodeURIComponent(p.id) + '/clash').then(function (c) { ask(p, c, false); }, function (e) { A.toast(Api.words(e), true); });
  }
  function ask(p, c, shown) {
    var cell = function (f, side) { return f.secret && !shown ? '<span class="mono">••••••••</span>' : f[side] ? '<span class="' + (f.secret ? 'mono' : '') + '">' + esc(f[side]).replace(/\n/g, '<br>') + '</span>' : '<span class="muted">Empty</span>'; };
    var hidden = !shown && c.fields.some(function (f) { return f.secret; });
    var many = p.synced && p.synced.clients > 1 ? W('<p class="note">It is one login for ' + p.synced.clients + ' clients. The decision counts for all of them.</p>') : '';
    A.modal({ title: 'Which version stays?', wide: !c.gone, submit: c.gone ? 'Delete it in Atlas too' : 'Take Bitwarden’s', danger: c.gone,
      extra: { label: c.gone ? 'Keep it in Atlas' : 'Keep Atlas’s', run: function () { settle(p, 'atlas'); } },
      body: c.gone ? '<p>“' + esc(p.name) + '” was deleted in Bitwarden after it had been changed here.</p>' + ((A.db.passwordsGoTo || {})[p.company] ? '<p class="note">If it stays, it is created in Bitwarden again with the next sync.</p>' : '<p class="note">If it stays, it is an ordinary password that only Atlas has.</p>') + many :
        '<div class="table-wrap"><table class="data"><thead><tr><th>' + esc(p.name) + '</th><th>In Atlas</th><th>In Bitwarden</th></tr></thead><tbody>' + c.fields.map(function (f) { return '<tr><th scope="row">' + NAMES[f.field] + '</th><td>' + cell(f, 'atlas') + '</td><td>' + cell(f, 'bitwarden') + '</td></tr>'; }).join('') + '</tbody></table></div>' +
        (hidden ? '<p style="margin-top:12px">' + btn('Show the secrets', 'bw-show', 'data-id="' + esc(p.id) + '"', 'eye') + '</p>' : '') + '<p class="note">The other password is not lost: it is kept under Earlier passwords.</p>' + many,
      onSubmit: function () { settle(p, 'bitwarden'); return false; } });
  }
  function settle(p, side) {
    A.toast('Saving…');
    Api.try(Api.post('/api/passwords/' + encodeURIComponent(p.id) + '/clash', { keep: side }), 'Decided').then(function (r) {
      if (!r) return;
      A.closeModal(); A.forgetPassword(p.id);
      if (r.deleted) { A.db.passwords = A.db.passwords.filter(function (x) { return x.id !== p.id; }); location.hash = '#/c/' + p.company + '/passwords'; return; }
      put(r); B.saved(r); A.loadRemote().then(function () { A.render(); });
    });
  }

  /* ---------- on a connection ---------- */
  B.state = function (i) {
    if (i.provider !== 'bitwarden') return '';
    var s = i.passwordSync || { waiting: 0, clashes: [] }, on = (i.config || {}).push;
    return '<p class="small muted">' + (on ? 'Both ways' : 'From Bitwarden') + (s.waiting ? ' · ' + s.waiting + ' waiting' : '') + '</p>' +
      (s.clashes.length ? '<button type="button" class="btn btn--sm" data-act="bw-list" data-id="' + esc(i.id) + '">' + icon('alert', 'icon--sm') + count(s.clashes.length, 'to look at', 'to look at') + '</button>' : '');
  };
  B.open = function (i) {
    A.modal({ title: 'Needs a look · ' + i.name, cancel: 'Close', body: '<p style="margin-bottom:12px">These were changed in Atlas and in Bitwarden, or Bitwarden did not accept a change.</p><ul class="rows">' + i.passwordSync.clashes.map(function (c) {
      return '<li><div>' + icon('key', 'icon--sm') + '<span class="grow"><a href="#/passwords/' + esc(c.id) + '">' + esc(c.name) + '</a><span class="s">' + esc(c.client) + '</span></span></div></li>'; }).join('') + '</ul>' });
  };
  /* `go(sendNew)` runs the sync; undefined leaves the setting alone. */
  B.preview = function (i, go) {
    var conf = i.config || {}, both = !!conf.push;
    A.modal({ title: 'Next sync · ' + i.name, cancel: 'Close', body: '<p class="muted" role="status">Asking Bitwarden. Nothing is changed…</p>' });
    Api.post('/api/admin/integrations/' + encodeURIComponent(i.id) + '/preview', both ? { sendNew: true } : {}).then(function (r) {
      if (!document.getElementById('modal-form')) return;
      var part = function (title, rows, text) {
        if (!rows.length) return '';
        return '<details class="card peek"><summary><strong>' + rows.length + '</strong> ' + title + '</summary>' + (text ? '<p class="small muted">' + text + '</p>' : '') + '<ul class="small">' + rows.slice(0, 200).map(function (x) { return '<li>' + esc(x.name) + (x.client ? ' <span class="muted">' + esc(x.client) + '</span>' : '') + '</li>'; }).join('') + (rows.length > 200 ? '<li class="muted">and ' + (rows.length - 200) + ' more</li>' : '') + '</ul></details>';
      };
      var fresh = r.there.added, here = part('new in Atlas', r.here.added) + part('changed in Atlas', r.here.changed) + part('removed from Atlas', r.here.removed, 'No longer in Bitwarden, or in no collection with a client.');
      var there = (conf.sendNew ? part('created in Bitwarden', fresh) : '') + part('changed in Bitwarden', r.there.changed) + part('deleted in Bitwarden', r.there.removed, 'They go to the trash there.');
      var only = !conf.sendNew && fresh.length ? '<h3>Only in Atlas</h3>' + part(W('passwords of clients that have a collection'), fresh, 'They stay in Atlas only, unless you send them. Then new ones follow by themselves too.') : '';
      var other = part(r.clashes.length === 1 ? 'needs a decision' : 'need a decision', r.clashes, 'Changed on both sides. Nothing is overwritten; you decide on each.') + part('kept, although Bitwarden no longer shows them', r.kept, 'Many vanished at once, or Bitwarden did not say whether they still exist.') + part('without a password this account can read', r.unread, 'Bitwarden has none, or hides it from this account. What Atlas has stays.') + part('only in Atlas, without a place', r.noPlace, W('Their client has several collections. Tick one under Clients.'));
      var left = [r.unmapped ? count(r.unmapped, 'login', 'logins') + W(' in no collection with a client') : '', r.reprompt ? count(r.reprompt, 'login', 'logins') + ' with master password re-prompt' : ''].filter(Boolean);
      A.modal({ title: 'Next sync · ' + i.name, submit: 'Sync now', cancel: 'Close',
        extra: both && fresh.length && !conf.sendNew ? { label: 'Sync and send the ' + fresh.length, run: function () { A.closeModal(); go(true); } } : conf.sendNew ? { label: 'Stop sending new ones', run: function () { A.closeModal(); go(false); } } : null,
        body: (here ? '<h3>From Bitwarden to Atlas</h3>' + here : '') + (there ? '<h3>From Atlas to Bitwarden</h3>' + there : '') + only + (other ? '<h3>To look at</h3>' + other : '') +
          (here || there || only || other ? '' : '<div class="empty"><p>Both sides are the same.</p></div>') + (left.length ? '<p class="note">Left out: ' + left.join(', ') + '.</p>' : ''),
        onSubmit: function () { A.closeModal(); go(); return false; } });
    }, function (e) { if (document.getElementById('modal-form')) A.closeModal(); A.toast(Api.words(e), true); });
  };

  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    var p = /^bw-(decide|show|retry)$/.test(act) && A.find(A.db.passwords, el.getAttribute('data-id'));
    if (act === 'bw-decide' && p) { decide(p); return; }
    if (act === 'bw-show' && p) { Api.get('/api/passwords/' + encodeURIComponent(p.id) + '/clash?reveal=1').then(function (c) { ask(p, c, true); }, function (x) { A.toast(Api.words(x), true); }); return; }
    if (act === 'bw-retry' && p) { A.toast('Asking Bitwarden…'); Api.try(Api.post('/api/passwords/' + encodeURIComponent(p.id) + '/send'), null).then(function (r) { if (!r) return; put(r); A.render(); if (r.synced && r.synced.waiting) A.toast('Not yet: ' + r.synced.problem, true); else { A.toast('Bitwarden has it now'); B.saved(r); } }); return; }
    return click0 && click0(act, el, e);
  };
})();
