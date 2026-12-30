/* Documentation in step with NinjaOne: where an article or an asset stands, which version stays when both sides changed
   it, and what the next sync would do. The connection itself is set up in app-api-admin.js. */
(function () {
  'use strict';
  var A = window.App, W = A.words, esc = A.esc, icon = A.icon, btn = A.h.btn, D = A.docs = {}, THEM = 'NinjaOne';
  D.MODES = [['', 'Off'], ['in', 'From NinjaOne to Atlas'], ['out', 'From Atlas to NinjaOne'], ['both', 'Both ways']];
  function url(type, id) { return '/api/' + (type === 'asset' ? 'assets/' : 'articles/') + encodeURIComponent(id) + '/sync'; }
  function ref(type, id) { return 'data-type="' + type + '" data-id="' + esc(id) + '"'; }

  /* ---------- on a record ---------- */
  /* s: what the server says about it, {name, mode, clash, problem}. */
  D.banner = function (type, id, s) {
    if (!s) return '';
    var box = function (title, text, button) { return '<div class="banner banner--warn">' + icon('alert') + '<div class="grow"><strong>' + title + '</strong><p class="small muted">' + text + '</p></div>' + button + '</div>'; };
    if (s.clash) return box('Changed in Atlas and in ' + THEM, 'Until you decide, each side keeps its own version.', btn('Decide', 'docs-decide', ref(type, id), '', 'btn--primary'));
    if (s.problem) return box('Not the same in ' + THEM, esc(s.problem) + '.', s.mode === 'in' ? '' : btn('Try again', 'docs-retry', ref(type, id), 'redo'));
    return '';
  };
  D.line = function (s) {
    if (!s || s.clash || s.problem) return '';
    var from = THEM + (s.name === THEM ? '' : ' (' + esc(s.name) + ')');
    return '<p class="note" style="margin:0 0 12px">' + icon('sync', 'icon--sm') + ' ' + (s.mode === 'in' ? 'From ' + from + '. Change it there, and it changes here with the next sync.' : s.mode === 'both' ? 'The same in Atlas and in ' + from + '. Your changes get there within a minute.' : 'Also in ' + from + ', which gets your changes within a minute.') + '</p>';
  };
  function reload() { return A.loadRemote().then(function () { A.render(); }); }
  function decide(type, id) {
    Api.get(url(type, id)).then(function (c) {
      if (!c.fields.length) { A.toast('Both sides are the same now'); return Api.try(Api.post(url(type, id), {}), null).then(reload); }
      var side = function (f, k) { return f[k] === '' ? '<span class="muted">Empty</span>' : f.rich ? '<div class="rich">' + window.cleanHtml(f[k]) + '</div>' : esc(f[k]).replace(/\n/g, '<br>'); };
      A.modal({ title: 'Which version stays?', wide: true, submit: 'Take ' + THEM + '’s', extra: { label: 'Keep Atlas’s', run: function () { settle(type, id, 'atlas'); } },
        body: c.fields.map(function (f) { return '<section class="versus"><h3>' + esc(f.label) + '</h3><div><h4>In Atlas</h4><div class="versus__text" tabindex="0">' + side(f, 'atlas') + '</div></div><div><h4>In ' + THEM + '</h4><div class="versus__text" tabindex="0">' + side(f, 'theirs') + '</div></div></section>'; }).join('') +
          '<p class="note">The version that stays replaces the other one on both sides.</p>',
        onSubmit: function () { settle(type, id, 'theirs'); return false; } });
    }, function (e) { A.toast(Api.words(e), true); });
  }
  function settle(type, id, keep) { Api.try(Api.post(url(type, id), { keep: keep }), 'Decided').then(function (r) { if (r) { A.closeModal(); reload(); } }); }

  /* ---------- on a connection ---------- */
  D.state = function (i) {
    var m = D.MODES.filter(function (x) { return x[0] && x[0] === (i.config || {}).docs; })[0], l = Array.isArray(i.docs) ? i.docs : [];
    if (i.provider !== 'ninjaone' || !m) return '';
    return '<p class="small muted">Documentation: ' + m[1].toLowerCase().replace('ninjaone', THEM).replace('atlas', 'Atlas') + '</p>' + (l.length ? '<button type="button" class="btn btn--sm" data-act="docs-list" data-id="' + esc(i.id) + '">' + icon('alert', 'icon--sm') + l.length + ' to look at</button>' : '');
  };
  D.open = function (i) {
    A.modal({ title: 'Needs a look · ' + i.name, cancel: 'Close', body: '<p style="margin-bottom:12px">These were changed in Atlas and in ' + THEM + ', or ' + THEM + ' did not accept a change.</p><ul class="rows">' + i.docs.map(function (c) {
      return '<li><div>' + icon(c.type === 'asset' ? 'circle' : 'book', 'icon--sm') + '<span class="grow"><a href="' + (c.type === 'asset' ? '#/a/' : '#/kba/') + esc(c.id) + '">' + esc(c.name) + '</a><span class="s">' + esc([c.client || 'Knowledge Base', c.problem].filter(Boolean).join(' · ')) + '</span></span></div></li>'; }).join('') + '</ul>' });
  };
  /* `go(send)` runs the sync; undefined leaves the setting about new documents alone. */
  D.preview = function (i, go) {
    var conf = i.config || {}, sends = conf.docs !== 'in', agreed = !!conf.docsNew;
    A.modal({ title: 'Next documentation sync · ' + i.name, cancel: 'Close', body: '<p class="muted" role="status">Asking ' + THEM + '. Nothing is changed…</p>' });
    Api.post('/api/admin/integrations/' + encodeURIComponent(i.id) + '/preview', {}).then(function (r) {
      if (!document.getElementById('modal-form')) return;
      var part = function (title, rows, text) {
        return !rows.length ? '' : '<details class="card peek"><summary><strong>' + rows.length + '</strong> ' + title + '</summary>' + (text ? '<p class="small muted">' + text + '</p>' : '') + '<ul class="small">' + rows.slice(0, 200).map(function (x) { return '<li>' + esc(x.name) + ' <span class="muted">' + esc(x.client) + '</span></li>'; }).join('') + (rows.length > 200 ? '<li class="muted">and ' + (rows.length - 200) + ' more</li>' : '') + '</ul></details>';
      };
      var fresh = r.there.added, here = part('new in Atlas', r.here.added) + part('changed in Atlas', r.here.changed) + part('archived in Atlas', r.here.archived, 'No longer in ' + THEM + '.');
      var there = (agreed ? part('created in ' + THEM, fresh) : '') + part('changed in ' + THEM, r.there.changed) + part('archived in ' + THEM, r.there.archived, 'They were deleted or archived in Atlas.');
      var only = !agreed && fresh.length ? '<h3>Only in Atlas</h3>' + part(W('from clients that have an organization, and from the Knowledge Base'), fresh, 'They stay in Atlas only, unless you send them. Then new ones follow by themselves too.') : '';
      var other = part(r.clashes.length === 1 ? 'needs a decision' : 'need a decision', r.clashes, 'Different on both sides. Nothing is overwritten; you decide on each.') + part('only in Atlas, without a place', r.noPlace, W('Their client has several organizations in ' + THEM + '.'));
      A.modal({ title: 'Next documentation sync · ' + i.name, submit: 'Sync now', cancel: 'Close',
        extra: sends && fresh.length && !agreed ? { label: 'Sync and send the ' + fresh.length, run: function () { A.closeModal(); go(true); } } : sends && agreed ? { label: 'Stop sending new ones', run: function () { A.closeModal(); go(false); } } : null,
        body: (here ? '<h3>From ' + THEM + ' to Atlas</h3>' + here : '') + (there ? '<h3>From Atlas to ' + THEM + '</h3>' + there : '') + only + (other ? '<h3>To look at</h3>' + other : '') +
          (here || there || only || other ? '' : '<div class="empty"><p>Both sides are the same.</p></div>') + (r.files ? '<p class="note">' + r.files + (r.files === 1 ? ' uploaded file stays' : ' uploaded files stay') + ' in ' + THEM + '. Only written articles are synced.</p>' : ''),
        onSubmit: function () { A.closeModal(); go(); return false; } });
    }, function (e) { if (document.getElementById('modal-form')) A.closeModal(); A.toast(Api.words(e), true); });
  };

  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    var type = el.getAttribute('data-type'), id = el.getAttribute('data-id');
    if (act === 'docs-decide') { decide(type, id); return; }
    if (act === 'docs-retry') { A.toast('Asking ' + THEM + '…'); Api.try(Api.post(url(type, id), {}), null).then(function (r) { if (!r) return; var s = type === 'asset' ? r.doc : r.synced; reload(); if (s && s.problem) A.toast(s.problem, true); else A.toast(THEM + ' has it now'); }); return; }
    return click0 && click0(act, el, e);
  };
})();
