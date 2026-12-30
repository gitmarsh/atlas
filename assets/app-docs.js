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
    var said = [c.docs && 'Documentation ' + way[c.docs], c.fields && 'Custom fields ' + way[c.fields], c.secrets && i.signedIn && 'With passwords', c.scripts && 'Scripts from ' + THEM, c.contacts && 'Contacts from ' + THEM].filter(Boolean);
    if (i.provider !== 'ninjaone' || !said.length && !c.secrets) return '';
    return '<p class="small muted">' + said.join('<br>') + '</p>' + (c.secrets && !i.signedIn ? '<button type="button" class="btn btn--sm" data-act="docs-setup" data-id="' + esc(i.id) + '">' + icon('key', 'icon--sm') + 'Sign in for passwords</button> ' : '') + (l.length ? '<button type="button" class="btn btn--sm" data-act="docs-list" data-id="' + esc(i.id) + '">' + icon('alert', 'icon--sm') + l.length + ' to look at</button>' : '');
  };
  D.open = function (i) {
    A.modal({ title: 'Needs a look · ' + i.name, cancel: 'Close', body: '<p style="margin-bottom:12px">These were changed in Atlas and in ' + THEM + ', or ' + THEM + ' did not accept a change.</p><ul class="rows">' + i.docs.map(function (c) {
      return '<li><div>' + icon(c.type === 'asset' ? 'circle' : 'book', 'icon--sm') + '<span class="grow"><a href="' + (c.type === 'asset' ? '#/a/' : '#/kba/') + esc(c.id) + '">' + esc(c.name) + '</a><span class="s">' + esc([c.client || 'Knowledge Base', c.problem].filter(Boolean).join(' · ')) + '</span></span></div></li>'; }).join('') + '</ul>' });
  };
  /* What a NinjaOne connection syncs besides devices and software. `done(connection, docs changed, fields changed, scripts turned on, contacts turned on)`. */
  D.setup = function (i, done) {
    var c = i.config || {}, fieldsWay = c.fields || (c.customFields ? 'in' : ''), chosen = (c.customFields || '').split(',').map(function (x) { return x.trim().toLowerCase(); }).filter(Boolean), list = null, templates = null, writes = true, back = location.origin + '/api/admin/integrations/signin';
    var way = function (name, value, of) { return '<label class="field"><span>Direction</span><select name="' + name + '" aria-label="Direction of the ' + of + '">' + D.MODES.map(function (m) { return '<option value="' + m[0] + '"' + (m[0] === value ? ' selected' : '') + '>' + m[1] + '</option>'; }).join('') + '</select></label><div id="write-' + name + '" class="banner banner--warn" role="status" hidden>' + icon('alert') + '<div class="grow"><strong>' + THEM + ' does not let this connection write yet</strong><p class="small muted">There, open Administration › Apps › API, edit the app of this connection and add the scope “Management”. Until then, changes made in Atlas cannot get there.</p></div></div>'; };
    A.modal({ title: 'What to sync · ' + i.name, submit: 'Save', guard: true, body:
      '<section class="card setup"><h3>Documentation</h3><p class="small muted">Knowledge base articles, and documents, which become assets.</p>' + way('docs', c.docs || '', 'documentation') + '<div id="docs-templates"' + (c.docs ? '' : ' hidden') + '><p class="muted" role="status">Asking ' + THEM + ' which templates there are…</p></div></section>' +
      '<section class="card setup"><h3>Custom fields</h3><p class="small muted">Those of devices are fields of their asset. Organizations and locations get an asset of their own.</p>' + way('fields', fieldsWay, 'custom fields') + '<div id="docs-fields"' + (fieldsWay ? '' : ' hidden') + '><p class="muted" role="status">Asking ' + THEM + ' which fields there are…</p></div></section>' +
      '<section class="card setup"><h3>Passwords</h3><label class="check"><input type="checkbox" name="secrets"' + (c.secrets ? ' checked' : '') + '> Sync passwords and one-time password keys too</label><p class="small muted">' + W('Those inside documents and custom fields. Atlas encrypts them and shows them only to people who may see the client’s passwords.') + '</p><div id="docs-signin"' + (c.secrets ? '' : ' hidden') + '>' +
        (i.signedIn ? '<p>' + icon('check', 'icon--sm') + ' Signed in to ' + THEM + '. ' + btn('End the sign-in', 'docs-signout', 'data-id="' + esc(i.id) + '"') + '</p>' :
        '<p>' + THEM + ' shows passwords only to a person, so you sign in there once.' + (i.webApp ? '' : ' In ' + THEM + ', under Administration › Apps › API, add an app for this:') + '</p>' + (i.webApp ? '' : '<ul class="setup__steps"><li>Platform <strong>Web</strong></li><li>Scopes <strong>Monitoring</strong> and <strong>Management</strong></li><li>Grant types <strong>Authorization Code</strong> and <strong>Refresh Token</strong></li><li>Redirect address <span class="copyable"><span class="mono">' + esc(back) + '</span><button type="button" class="btn btn--ghost btn--icon" data-act="copy" data-text="' + esc(back) + '" aria-label="Copy redirect address">' + icon('copy', 'icon--sm') + '</button></span></li></ul>') +
        '<div class="setup__two">' + '<label class="field"><span>Client ID of that app</span><input type="text" name="webId" autocomplete="off"' + (i.webApp ? ' placeholder="Saved"' : '') + '></label><label class="field"><span>Client secret</span><input type="password" name="webSecret" autocomplete="off"' + (i.webApp ? ' placeholder="Saved"' : '') + '></label></div>') + '</div></section>' +
      '<section class="card setup"><h3>Scripts</h3><label class="check"><input type="checkbox" name="scripts"' + (c.scripts ? ' checked' : '') + '> Bring your own scripts into the library</label><p class="small muted">With their description and variables. ' + THEM + ' does not give the code to other programs, so you paste that in once. Atlas then says when a script has changed there. The built-in scripts of ' + THEM + ' stay out.</p></section>' +
      '<section class="card setup"><h3>Contacts</h3><label class="check"><input type="checkbox" name="contacts"' + (c.contacts ? ' checked' : '') + '> Bring contacts in as people</label><p class="small muted">' + W('With their title, email address and phone number. Somebody the client already has with the same email address is filled in, not added again. The same name alone does not count, so a person without an email address there may appear twice.') + '</p></section>' +
      '<p class="note">Nothing is ever deleted in ' + THEM + ', only archived.</p>',
      onSubmit: function (v) {
        var names = list ? list.filter(function (f, n) { return v['cf' + n]; }).map(function (f) { return f.name; }).join(', ') : c.customFields || '';
        if (v.fields && !names) { A.toast(list ? 'Choose at least one custom field, or turn them off' : 'The custom fields could not be read, so none can be chosen yet', true); return false; }
        var conf = Object.assign({}, c, { docs: v.docs, fields: v.fields, customFields: v.fields ? names : '', secrets: !!v.secrets, scripts: !!v.scripts, contacts: !!v.contacts }), skipped = (c.docsSkip || []).join();
        if (templates) conf.docsSkip = templates.filter(function (t, n) { return !v['dt' + n]; }).map(function (t) { return t.id; });
        if (!(conf.docsSkip || []).length) delete conf.docsSkip;
        ['docs', 'fields', 'customFields', 'secrets', 'scripts', 'contacts'].forEach(function (k) { if (!conf[k]) delete conf[k]; }); if (!conf.docs || conf.docs === 'in') delete conf.docsNew;
        var sign = conf.secrets && !i.signedIn, id = (v.webId || '').trim(), key = (v.webSecret || '').trim(), U = '/api/admin/integrations/' + encodeURIComponent(i.id);
        if (sign && !i.webApp && (!id || !key)) { A.toast('Enter the client ID and secret of the Web app, or leave passwords out', true); return false; }
        Api.try(Api.put(U, { config: conf }), sign ? null : 'Saved ' + i.name).then(function (r) {
          if (!r) return;
          if (sign) return Api.try(Api.put(U + '/signin', { address: location.origin, clientId: id || undefined, clientSecret: key || undefined }), null).then(function (s) { if (s) { A.closeModal(); location.href = s.url; } });
          A.closeModal(); done(r, !!conf.docs && (conf.docs !== (c.docs || '') || (conf.docsSkip || []).join() !== skipped), !!conf.fields && (conf.fields !== c.fields || conf.customFields !== c.customFields || !!conf.secrets !== !!c.secrets), !!conf.scripts && !c.scripts, !!conf.contacts && !c.contacts);
        });
        return false;
      } });
    var box = document.getElementById('docs-fields'), tbox = document.getElementById('docs-templates'), form = document.getElementById('modal-form'), WHERE = { node: 'Devices', organization: 'Organizations', location: 'Locations' };
    form.addEventListener('change', function () {
      ['docs', 'fields'].forEach(function (n) { document.getElementById('write-' + n).hidden = writes || !/^(out|both)$/.test(form.elements[n].value); });
      box.hidden = !form.elements.fields.value; tbox.hidden = !form.elements.docs.value; document.getElementById('docs-signin').hidden = !form.elements.secrets.checked;
      form.querySelector('[type=submit]').textContent = form.elements.secrets.checked && !i.signedIn ? 'Save and sign in' : 'Save'; locked();
    });
    /* A password field counts only when passwords come along. */
    function locked() { if (list) list.forEach(function (f, n) { if (f.secret) form.elements['cf' + n].disabled = !form.elements.secrets.checked; }); }
    form.dispatchEvent(new Event('change'));
    Api.get('/api/admin/integrations/' + encodeURIComponent(i.id) + '/templates').then(function (r) {
      if (!document.body.contains(tbox)) return;
      templates = r.items; writes = r.writes;
      tbox.innerHTML = '<p class="small muted" style="margin-bottom:8px">' + (templates.length ? 'Articles always come along. Choose which documents do, by their template. A template you leave out keeps what is already in Atlas, as ordinary records. Where each one goes is under “Mapping” in the menu of this connection.' : THEM + ' has no document templates, so only articles come along.') + '</p>' + (templates.length ? '<div class="picks">' + templates.map(function (t, n) {
        return '<label class="pick"><input type="checkbox" name="dt' + n + '"' + ((c.docsSkip || []).indexOf(t.id) < 0 ? ' checked' : '') + '><span class="grow">' + esc(t.name) + '<span class="sub">' + (t.documents ? t.documents.toLocaleString() + (t.documents === 1 ? ' document' : ' documents') : 'No documents') + '</span></span></label>';
      }).join('') + '</div>' : '');
      form.dispatchEvent(new Event('change'));
    }, function (e) { if (document.body.contains(tbox)) tbox.innerHTML = '<p class="muted">' + esc(Api.words(e)) + '</p>'; });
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
  /* Where the documents of each template go. Atlas decides, unless somebody ticks that they do. `done()` after it is saved. */
  D.mapping = function (i, done) {
    var U = '/api/admin/integrations/' + encodeURIComponent(i.id) + '/mapping', T = 'Mapping · ' + i.name;
    A.modal({ title: T, cancel: 'Close', wide: true, body: '<p class="muted" role="status">Asking ' + THEM + ' which templates there are…</p>' });
    Api.get(U).then(function (m) {
      if (!document.getElementById('modal-form')) return;
      if (!m.templates.length) { A.modal({ title: T, cancel: 'Close', body: '<div class="empty"><p>' + THEM + ' has no document templates that are synced.</p></div>' }); return; }
      var manual = m.manual, first = JSON.parse(JSON.stringify(m.templates));
      var layout = function (id) { return m.layouts.filter(function (l) { return l.id === id; })[0]; }, plain = function (t) { return t === 'text' || t === 'textarea' || t === 'number'; };
      var fits = function (f, to) { return f.secret === (to.type === 'secret') && (f.secret || f.type === to.type || f.type !== 'rich' && /^(text|textarea|list|rich)$/.test(to.type)); };
      var goes = function (t) { var l = layout(t.to); return (l ? l.name : t.ownName + ' (its own list)') + (t.device ? ', or the machine with the same name' : ''); };
      var fieldRow = function (t, f, n, k) {
        var l = layout(t.to), at = 'aria-label="' + esc(f.label) + ' in Atlas"', on = manual ? '' : ' disabled';
        return '<tr><td>' + esc(f.label) + '</td><td><select class="input" data-t="' + n + '" data-f="' + k + '" ' + at + on + '><option value="new"' + (f.to === 'new' ? ' selected' : '') + '>' + (l ? 'New field' : 'Bring it along') + '</option><option value="no"' + (f.to === 'no' ? ' selected' : '') + '>Leave it out</option>' + (l ? '<optgroup label="' + esc(l.name) + '">' + l.fields.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === f.to ? ' selected' : '') + (fits(f, x) ? '' : ' disabled') + '>' + esc(x.label) + '</option>'; }).join('') + '</optgroup>' : '') + '</select></td><td>' +
          (f.locked ? '<span class="muted">Always</span>' : plain(f.type) ? '<label class="check"><input type="checkbox" data-t="' + n + '" data-s="' + k + '"' + (f.secret ? ' checked' : '') + on + '><span class="sr-only">Encrypt ' + esc(f.label) + '</span></label>' : '') + '</td></tr>';
      };
      var inside = function (t, n) {
        return '<div class="setup__two"><label class="field"><span>Goes to</span><select data-t="' + n + '" data-to' + (manual ? '' : ' disabled') + '><option value="own"' + (t.to === 'own' ? ' selected' : '') + '>' + esc(t.ownName) + ' (its own list)</option>' + m.layouts.map(function (l) { return '<option value="' + esc(l.id) + '"' + (l.id === t.to ? ' selected' : '') + '>' + esc(l.name) + '</option>'; }).join('') + '</select></label></div>' +
          (t.to === 'own' ? '' : '<label class="check"><input type="checkbox" data-t="' + n + '" data-device' + (t.device ? ' checked' : '') + (manual ? '' : ' disabled') + '> Put it on the machine with the same name, when Atlas knows it</label>') +
          (t.fields.length ? '<div class="table-wrap"><table class="data"><thead><tr><th>In ' + THEM + '</th><th>In Atlas</th><th>Encrypt</th></tr></thead><tbody>' + t.fields.map(function (f, k) { return fieldRow(t, f, n, k); }).join('') + '</tbody></table></div>' : '<p class="muted">This template has no fields Atlas can read.</p>');
      };
      var head = function (t) { return '<strong>' + esc(t.name) + '</strong> <span class="muted">' + t.documents.toLocaleString() + (t.documents === 1 ? ' document' : ' documents') + '</span><span class="maps__to">→ ' + esc(goes(t)) + '</span>'; };
      A.modal({ title: T, submit: 'Save and sync', wide: true, guard: true, body: '<p style="margin-bottom:12px">Each document of ' + THEM + ' becomes a record in Atlas. This is where they go.</p><label class="check"><input type="checkbox" name="manual"' + (manual ? ' checked' : '') + '> I manage the mapping myself</label><p class="note" id="maps-note"></p><div class="maps">' + m.templates.map(function (t, n) { return '<details class="card peek" data-n="' + n + '"><summary>' + head(t) + '</summary><div></div></details>'; }).join('') + '</div>',
        onSubmit: function () {
          Api.put(U, { manual: manual, templates: !manual ? [] : m.templates.map(function (t) { var to = {}; t.fields.forEach(function (f) { to[f.key] = f.to; }); return { id: t.id, to: t.to, device: t.device, fields: to, secret: t.fields.filter(function (f) { return f.secret && !f.locked; }).map(function (f) { return f.key; }) }; }) }).then(function () { A.closeModal(); done(); }, function (e) { A.toast(Api.words(e), true); });
          return false;
        } });
      var form = document.getElementById('modal-form'), note = document.getElementById('maps-note');
      var draw = function (n) { var d = form.querySelector('details[data-n="' + n + '"]'); d.firstChild.innerHTML = head(m.templates[n]); d.lastChild.innerHTML = d.open ? inside(m.templates[n], n) : ''; };
      var say = function () { note.textContent = manual ? 'Open a template to change where it goes. Records move with the next sync and keep their history.' : 'Atlas goes by the names. Open a template to see its fields, or tick the box to change them.'; };
      say(); m.templates.forEach(function (t, n) { form.querySelector('details[data-n="' + n + '"]').addEventListener('toggle', function () { draw(n); }); });
      form.addEventListener('change', function (e) {
        var x = e.target, n = x.getAttribute('data-t'), t = n !== null && m.templates[n], f;
        if (x.name === 'manual') { manual = x.checked; if (!manual) m.templates = JSON.parse(JSON.stringify(first)); say(); m.templates.forEach(function (_, k) { draw(k); }); return; }
        if (!t) return;
        var back = x.hasAttribute('data-to') ? '[data-to]' : x.hasAttribute('data-device') ? '[data-device]' : x.hasAttribute('data-s') ? '[data-s="' + x.getAttribute('data-s') + '"]' : '[data-f="' + x.getAttribute('data-f') + '"]';
        if (back === '[data-to]') { t.to = x.value; if (t.to === 'own') t.device = false; }
        if (back === '[data-device]') t.device = x.checked;
        /* On a machine the fields are always its own: what stands there was typed by somebody. */
        if (back === '[data-to]' || back === '[data-device]') { var pairs = t.device ? {} : t.pairs[t.to] || {}; t.fields.forEach(function (y) { if (y.to !== 'no') y.to = pairs[y.key] || 'new'; }); }
        if (x.hasAttribute('data-s')) { f = t.fields[x.getAttribute('data-s')]; f.secret = x.checked; if (f.to !== 'no') f.to = 'new'; }
        if (x.hasAttribute('data-f')) { f = t.fields[x.getAttribute('data-f')]; if (x.value !== 'new' && x.value !== 'no') t.fields.forEach(function (y) { if (y !== f && y.to === x.value) y.to = 'new'; }); f.to = x.value; }
        draw(n); var again = form.querySelector('details[data-n="' + n + '"] ' + back); if (again) again.focus();
      });
    }, function (e) { if (document.getElementById('modal-form')) A.closeModal(); A.toast(Api.words(e), true); });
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
      var fresh = r.there.added, here = part('new in Atlas', r.here.added) + part('changed in Atlas', r.here.changed) + part('archived in Atlas', r.here.archived, 'No longer in ' + THEM + '.') + part('no longer synced', r.rested, 'Their template is not chosen any more. They stay in Atlas as ordinary records.');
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

  /* ---------- a password that is a secret field there too, so that scripts can read it ---------- */
  var kept = {}, KIND = { organization: 'Organization', location: 'Location', node: 'Device' };
  function furl(id, more) { return '/api/passwords/' + encodeURIComponent(id) + '/field' + (more || 's'); }
  function took(id, r) { kept[id] = r; A.closeModal(); A.render(); }
  D.password = function (p) {
    if (!(A.db.integrations || []).some(function (i) { return i.provider === 'ninjaone'; })) return '';
    var r = kept[p.id]; if (!r) { kept[p.id] = r = { items: [], possible: false }; Api.get(furl(p.id)).then(function (x) { kept[p.id] = x; if (x.items.length || x.possible) A.render(); }, function () {}); }
    if (!r.items.length && !r.possible) return '';
    var R = 'data-type="password" data-id="' + esc(p.id) + '"';
    return '<div class="measure" style="margin-top:16px">' + A.h.group('ninja-fields', 'For scripts in ' + THEM, r.items.length, r.items.length ? '<ul class="rows">' + r.items.map(function (l) {
      var trouble = l.clash ? 'Another password is in ' + THEM + ' now' : l.problem || l.unreadable, K = R + ' data-key="' + esc(l.id) + '"';
      return '<li><div>' + icon(trouble ? 'alert' : 'check', 'icon--sm' + (trouble ? ' warn' : '')) + '<span class="grow"><span>' + esc(l.label) + '</span><span class="s">' + esc(KIND[l.scope] + ' ' + l.place) + '</span>' + (trouble ? '<span class="s warn">' + esc(trouble) + '</span>' : '<span class="s mono">' + esc(l.field) + '</span>') + '</span>' + (l.clash ? btn('Decide', 'nf-decide', K, '', 'btn--primary') : l.problem ? btn('Try again', 'nf-retry', K, 'redo') : '') +
        (r.possible ? '<button type="button" class="btn btn--ghost btn--icon btn--danger" data-act="nf-drop" ' + K + ' aria-label="Disconnect from ' + esc(l.label) + '" title="Disconnect">' + icon('x', 'icon--sm') + '</button>' : '') + '</div></li>';
    }).join('') + '</ul>' : '<p class="muted">Keep it in a secret field of ' + THEM + ' too. Scripts there read it when they run, so it is never part of a script.</p>', r.possible ? btn('Connect a field', 'nf-add', R, 'plus', 'btn--ghost') : '') + '</div>';
  };
  function connect(p) {
    A.modal({ title: 'Connect with a field in ' + THEM, cancel: 'Close', body: '<p class="muted" role="status">Asking ' + THEM + ' which fields there are…</p>' });
    Api.get(furl(p.id, '-targets')).then(function (r) {
      if (!document.getElementById('modal-form')) return;
      var list = r.items.filter(function (t) { return t.signedIn; });
      if (!list.length) { A.modal({ title: 'Connect with a field in ' + THEM, cancel: 'Close', body: '<div class="empty"><p>' + THEM + ' shows and takes passwords only from a person. Sign in there once: under <a href="#/admin/integrations">Integrations</a>, in the menu of the connection, “What to sync”, “Passwords”.</p></div>' }); return; }
      list = list.filter(function (t) { return t.fields.length; });
      if (!list.length) { A.modal({ title: 'Connect with a field in ' + THEM, cancel: 'Close', body: '<div class="empty"><p>' + THEM + ' has no secret custom field yet. Create one there of the type “Secure”, with the API permission “Read/Write” and the automations permission “Read”.</p></div>' }); return; }
      var opts = function (l) { return l.map(function (o) { return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>'; }).join(''); };
      A.modal({ title: 'Connect with a field in ' + THEM, submit: 'Connect', body: '<p style="margin-bottom:12px">“' + esc(p.name) + '” is kept the same in Atlas and in this field. When a script changes it there, Atlas gets the new one and keeps the old one under Earlier passwords.</p>' +
          '<label class="field"' + (list.length > 1 ? '' : ' hidden') + '><span>Connection</span><select name="conn">' + opts(list.map(function (t) { return [t.id, t.name]; })) + '</select></label><label class="field"><span>Where</span><select name="entity"></select></label><label class="field"><span>Secret field</span><select name="field"></select></label><p class="note" id="nf-note"></p>',
        onSubmit: function (v) { if (!v.field) { A.toast('Choose a field', true); return false; } put(p, { integrationId: v.conn, entity: v.entity, field: v.field }); return false; } });
      var f = document.getElementById('modal-form').elements, say = document.getElementById('nf-note'), at = function () { return list.filter(function (t) { return t.id === f.conn.value; })[0]; };
      var fields = function () {
        var t = at(), scope = f.entity.value.split(':')[0]; f.field.innerHTML = opts(t.fields.filter(function (x) { return x.scopes.indexOf(scope) >= 0; }).map(function (x) { return [x.name, x.label]; })) || '<option value="">None exists for this place</option>'; note();
      };
      var note = function () {
        var x = at().fields.filter(function (y) { return y.name === f.field.value; })[0], wide = f.entity.value.indexOf('node:') !== 0;
        say.textContent = !x ? 'In ' + THEM + ', add this place to the definition scope of a secret field.' : !x.script ? 'Scripts cannot read this field yet. In ' + THEM + ', set its automations permission to “Read”.' : wide && x.scopes.indexOf('node') < 0 ? 'Scripts on devices cannot see this field. In ' + THEM + ', add “Device” to its definition scope.' : wide ? 'Scripts on every device there can read it, and so can whoever may write scripts in ' + THEM + '.' : 'Scripts on this device can read it.';
      };
      var places = function () { var t = at(); f.entity.innerHTML = ['organization', 'location', 'node'].map(function (s) { var l = t.places.filter(function (x) { return x.scope === s; }); return l.length ? '<optgroup label="' + KIND[s] + '">' + opts(l.map(function (x) { return [x.id, x.name]; })) + '</optgroup>' : ''; }).join(''); fields(); };
      f.conn.onchange = places; f.entity.onchange = fields; f.field.onchange = note; places();
    }, function (e) { if (document.getElementById('modal-form')) A.closeModal(); A.toast(Api.words(e), true); });
  }
  function put(p, body) {
    Api.post(furl(p.id), body).then(function (r) { took(p.id, r); A.toast('Connected'); A.loadRemote().then(function () { A.render(); }); }, function (e) {
      if (e.code !== 'differs') { if (!A.showErrors(e)) A.toast(Api.words(e), true); return; }
      choose(p, 'The field already holds another password.', function (keep) { put(p, Object.assign({}, body, { replace: keep })); });
    });
  }
  function choose(p, words, go) {
    A.modal({ title: 'Which password stays?', submit: 'Take ' + THEM + '’s', extra: { label: 'Keep Atlas’s', run: function () { go('atlas'); } }, body: '<p>' + words + '</p><p class="note">The one that stays replaces the other on both sides. If ' + THEM + '’s stays, the one in Atlas is kept under Earlier passwords.</p>', onSubmit: function () { go('theirs'); return false; } });
  }
  function settleField(p, key, keep) { Api.try(Api.post(furl(p.id) + '/' + encodeURIComponent(key), keep ? { keep: keep } : {}), null).then(function (r) { if (!r) return; took(p.id, r); var l = r.items.filter(function (x) { return x.id === key; })[0]; if (l && l.problem) A.toast(l.problem, true); else { A.toast(keep ? 'Decided' : 'Both are the same now'); if (A.forgetPassword) A.forgetPassword(p.id); A.loadRemote().then(function () { A.render(); }); } }); }
  var signed0 = A.setSignedIn; A.setSignedIn = function (yes) { if (!yes) kept = {}; return signed0.apply(this, arguments); };
  window.addEventListener('hashchange', function () { kept = {}; });

  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    var type = el.getAttribute('data-type'), id = el.getAttribute('data-id'), key = el.getAttribute('data-key'), p = !act.indexOf('nf-') && A.find(A.db.passwords, id);
    if (p) {
      if (act === 'nf-add') connect(p);
      if (act === 'nf-retry') settleField(p, key);
      if (act === 'nf-decide') choose(p, '“' + esc(p.name) + '” was changed in Atlas and in ' + THEM + ', or emptied on one side.', function (keep) { settleField(p, key, keep); });
      if (act === 'nf-drop') A.confirm('Disconnect the field', 'The password stays in Atlas and in ' + THEM + '. From then on each side keeps its own.', 'Disconnect', function () { Api.try(Api.del(furl(p.id) + '/' + encodeURIComponent(key)), 'Disconnected').then(function (r) { if (r) took(p.id, r); }); });
      return;
    }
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
