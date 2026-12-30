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
  function decide(type, id, shown) {
    Api.get(url(type, id) + (shown ? '?reveal=1' : '')).then(function (c) {
      if (!c.fields.length) { A.toast('Both sides are the same now'); return Api.try(Api.post(url(type, id), {}), null).then(reload); }
      var side = function (f, k) { return f.secret && !shown ? '<span class="mono">••••••••</span>' : f[k] === '' ? '<span class="muted">Empty</span>' : f.rich ? '<div class="rich">' + window.cleanHtml(f[k]) + '</div>' : f.secret ? '<span class="mono">' + esc(f[k]) + '</span>' : esc(f[k]).replace(/\n/g, '<br>'); };
      A.modal({ title: 'Which version stays?', wide: true, submit: 'Take ' + THEM + '’s', extra: { label: 'Keep Atlas’s', run: function () { settle(type, id, 'atlas'); } },
        body: c.fields.map(function (f) { return '<section class="versus"><h3>' + esc(f.label) + '</h3><div><h4>In Atlas</h4><div class="versus__text" tabindex="0">' + side(f, 'atlas') + '</div></div><div><h4>In ' + THEM + '</h4><div class="versus__text" tabindex="0">' + side(f, 'theirs') + '</div></div></section>'; }).join('') +
          (!shown && c.fields.some(function (f) { return f.secret; }) ? '<p style="margin-bottom:12px">' + btn('Show the passwords', 'docs-show', ref(type, id), 'eye') + '</p>' : '') + '<p class="note">The version that stays replaces the other one on both sides.</p>',
        onSubmit: function () { settle(type, id, 'theirs'); return false; } });
    }, function (e) { A.toast(Api.words(e), true); });
  }
  function settle(type, id, keep) { Api.try(Api.post(url(type, id), { keep: keep }), 'Decided').then(function (r) { if (r) { A.closeModal(); reload(); } }); }

  /* ---------- on a connection ---------- */
  D.state = function (i) {
    var c = i.config || {}, l = Array.isArray(i.docs) ? i.docs : [], way = { in: 'from ' + THEM, out: 'to ' + THEM, both: 'both ways' };
    var said = [c.docs && 'Documentation ' + way[c.docs], c.fields && 'Custom fields ' + way[c.fields], c.secrets && i.signedIn && 'With passwords'].filter(Boolean);
    if (i.provider !== 'ninjaone' || !said.length && !c.secrets) return '';
    return '<p class="small muted">' + said.join('<br>') + '</p>' + (c.secrets && !i.signedIn ? '<button type="button" class="btn btn--sm" data-act="docs-setup" data-id="' + esc(i.id) + '">' + icon('key', 'icon--sm') + 'Sign in for passwords</button> ' : '') + (l.length ? '<button type="button" class="btn btn--sm" data-act="docs-list" data-id="' + esc(i.id) + '">' + icon('alert', 'icon--sm') + l.length + ' to look at</button>' : '');
  };
  D.open = function (i) {
    A.modal({ title: 'Needs a look · ' + i.name, cancel: 'Close', body: '<p style="margin-bottom:12px">These were changed in Atlas and in ' + THEM + ', or ' + THEM + ' did not accept a change.</p><ul class="rows">' + i.docs.map(function (c) {
      return '<li><div>' + icon(c.type === 'asset' ? 'circle' : 'book', 'icon--sm') + '<span class="grow"><a href="' + (c.type === 'asset' ? '#/a/' : '#/kba/') + esc(c.id) + '">' + esc(c.name) + '</a><span class="s">' + esc([c.client || 'Knowledge Base', c.problem].filter(Boolean).join(' · ')) + '</span></span></div></li>'; }).join('') + '</ul>' });
  };
  /* What a NinjaOne connection syncs besides devices and software. `done(connection, docs changed, fields changed)`. */
  D.setup = function (i, done) {
    var c = i.config || {}, fieldsWay = c.fields || (c.customFields ? 'in' : ''), chosen = (c.customFields || '').split(',').map(function (x) { return x.trim().toLowerCase(); }).filter(Boolean), list = null, back = location.origin + '/api/admin/integrations/signin';
    var way = function (name, value, of) { return '<label class="field"><span>Direction</span><select name="' + name + '" aria-label="Direction of the ' + of + '">' + D.MODES.map(function (m) { return '<option value="' + m[0] + '"' + (m[0] === value ? ' selected' : '') + '>' + m[1] + '</option>'; }).join('') + '</select></label>'; };
    A.modal({ title: 'What to sync · ' + i.name, submit: 'Save', guard: true, body:
      '<section class="card setup"><h3>Documentation</h3><p class="small muted">Knowledge base articles, and documents, which become assets.</p>' + way('docs', c.docs || '', 'documentation') + '</section>' +
      '<section class="card setup"><h3>Custom fields</h3><p class="small muted">Those of devices are fields of their asset. Organizations and locations get an asset of their own.</p>' + way('fields', fieldsWay, 'custom fields') + '<div id="docs-fields"' + (fieldsWay ? '' : ' hidden') + '><p class="muted" role="status">Asking ' + THEM + ' which fields there are…</p></div></section>' +
      '<section class="card setup"><h3>Passwords</h3><label class="check"><input type="checkbox" name="secrets"' + (c.secrets ? ' checked' : '') + '> Sync passwords and one-time password keys too</label><p class="small muted">' + W('Those inside documents and custom fields. Atlas encrypts them and shows them only to people who may see the client’s passwords.') + '</p><div id="docs-signin"' + (c.secrets ? '' : ' hidden') + '>' +
        (i.signedIn ? '<p>' + icon('check', 'icon--sm') + ' Signed in to ' + THEM + '. ' + btn('End the sign-in', 'docs-signout', 'data-id="' + esc(i.id) + '"') + '</p>' :
        '<p>' + THEM + ' shows passwords only to a person, so you sign in there once.' + (i.webApp ? '' : ' In ' + THEM + ', under Administration › Apps › API, add an app for this:') + '</p>' + (i.webApp ? '' : '<ul class="setup__steps"><li>Platform <strong>Web</strong></li><li>Scopes <strong>Monitoring</strong> and <strong>Management</strong></li><li>Grant types <strong>Authorization Code</strong> and <strong>Refresh Token</strong></li><li>Redirect address <span class="copyable"><span class="mono">' + esc(back) + '</span><button type="button" class="btn btn--ghost btn--icon" data-act="copy" data-text="' + esc(back) + '" aria-label="Copy redirect address">' + icon('copy', 'icon--sm') + '</button></span></li></ul>') +
        '<div class="setup__two">' + '<label class="field"><span>Client ID of that app</span><input type="text" name="webId" autocomplete="off"' + (i.webApp ? ' placeholder="Saved"' : '') + '></label><label class="field"><span>Client secret</span><input type="password" name="webSecret" autocomplete="off"' + (i.webApp ? ' placeholder="Saved"' : '') + '></label></div>') + '</div></section>' +
      '<p class="note">To write to ' + THEM + ', the API app of this connection needs the “Management” scope as well. Nothing is ever deleted there, only archived.</p>',
      onSubmit: function (v) {
        var names = list ? list.filter(function (f, n) { return v['cf' + n]; }).map(function (f) { return f.name; }).join(', ') : c.customFields || '';
        if (v.fields && !names) { A.toast(list ? 'Choose at least one custom field, or turn them off' : 'The custom fields could not be read, so none can be chosen yet', true); return false; }
        var conf = Object.assign({}, c, { docs: v.docs, fields: v.fields, customFields: v.fields ? names : '', secrets: !!v.secrets });
        ['docs', 'fields', 'customFields', 'secrets'].forEach(function (k) { if (!conf[k]) delete conf[k]; }); if (!conf.docs || conf.docs === 'in') delete conf.docsNew;
        var sign = conf.secrets && !i.signedIn, id = (v.webId || '').trim(), key = (v.webSecret || '').trim(), U = '/api/admin/integrations/' + encodeURIComponent(i.id);
        if (sign && !i.webApp && (!id || !key)) { A.toast('Enter the client ID and secret of the Web app, or leave passwords out', true); return false; }
        Api.try(Api.put(U, { config: conf }), sign ? null : 'Saved ' + i.name).then(function (r) {
          if (!r) return;
          if (sign) return Api.try(Api.put(U + '/signin', { address: location.origin, clientId: id || undefined, clientSecret: key || undefined }), null).then(function (s) { if (s) { A.closeModal(); location.href = s.url; } });
          A.closeModal(); done(r, !!conf.docs && conf.docs !== (c.docs || ''), !!conf.fields && (conf.fields !== c.fields || conf.customFields !== c.customFields || !!conf.secrets !== !!c.secrets));
        });
        return false;
      } });
    var box = document.getElementById('docs-fields'), form = document.getElementById('modal-form'), WHERE = { node: 'Devices', organization: 'Organizations', location: 'Locations' };
    form.addEventListener('change', function () {
      box.hidden = !form.elements.fields.value; document.getElementById('docs-signin').hidden = !form.elements.secrets.checked;
      form.querySelector('[type=submit]').textContent = form.elements.secrets.checked && !i.signedIn ? 'Save and sign in' : 'Save'; locked();
    });
    /* A password field counts only when passwords come along. */
    function locked() { if (list) list.forEach(function (f, n) { if (f.secret) form.elements['cf' + n].disabled = !form.elements.secrets.checked; }); }
    form.dispatchEvent(new Event('change'));
    Api.get('/api/admin/integrations/' + encodeURIComponent(i.id) + '/custom-fields').then(function (r) {
      if (!document.body.contains(box)) return;
      list = r.items;
      box.innerHTML = !list.length ? '<p class="muted">' + THEM + ' has no custom fields that the API may read. Each field has an “API” permission there.</p>' : (list.length > 8 ? '<label class="field"><span>Find</span><input type="search" data-act="docs-narrow" autocomplete="off"></label>' : '') + '<div class="picks" id="docs-picks">' + list.map(function (f, n) {
        var on = chosen.indexOf(f.name.toLowerCase()) >= 0 || chosen.indexOf(f.label.toLowerCase()) >= 0;
        return '<label class="pick"><input type="checkbox" name="cf' + n + '"' + (on ? ' checked' : '') + '><span class="grow">' + esc(f.label) + '<span class="sub">' + esc([f.scopes.map(function (s) { return WHERE[s]; }).join(', '), f.secret ? 'Password' : '', f.writable ? '' : 'Only from ' + THEM].filter(Boolean).join(' · ')) + '</span></span></label>';
      }).join('') + '</div>';
      locked();
    }, function (e) { if (document.body.contains(box)) box.innerHTML = '<p class="muted">' + esc(Api.words(e)) + '</p>'; });
  };
  var SIGNIN = { expired: 'That sign-in took too long or was not begun here. Start again', stopped: 'NinjaOne did not let you in, or you stopped', lasting: 'NinjaOne gave no lasting sign-in. The Web app needs the grant type “Refresh Token”', refused: 'NinjaOne refused the sign-in. Check the client ID, the secret and the redirect address of the Web app' };
  var after0 = A.afterRender;
  A.afterRender = function () {
    if (after0) after0.apply(this, arguments);
    var m = /^#\/admin\/integrations\/(signed-in|signin-(\w+))$/.exec(location.hash); if (!m || !A.remote || !A.signedIn()) return;
    history.replaceState(null, '', '#/admin/integrations');
    if (m[2]) A.toast(SIGNIN[m[2]] || SIGNIN.refused, true); else A.toast('Signed in to ' + THEM + '. Passwords come along with the next sync');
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
    if (act === 'docs-decide' || act === 'docs-show') { decide(type, id, act === 'docs-show'); return; }
    if (act === 'docs-retry') { A.toast('Asking ' + THEM + '…'); Api.try(Api.post(url(type, id), {}), null).then(function (r) { if (!r) return; var s = type === 'asset' ? r.doc : r.synced; reload(); if (s && s.problem) A.toast(s.problem, true); else A.toast(THEM + ' has it now'); }); return; }
    return click0 && click0(act, el, e);
  };
  var input0 = A.extraInput;
  A.extraInput = function (act, el) {
    if (act !== 'docs-narrow') return input0 && input0(act, el);
    var q = el.value.trim().toLowerCase(); [].forEach.call(document.getElementById('docs-picks').children, function (l) { l.hidden = l.textContent.toLowerCase().indexOf(q) < 0; });
  };
})();
