/* Admin > Import Data: bringing another documentation system over. The server does the work, so it goes on when this page is closed. */
(function () {
  'use strict';
  var A = window.App, H = A.h, esc = A.esc, btn = H.btn, S = null, last = null, timer = null;
  var STATUS = { ok: ['Done', 'pill--ok'], running: ['Running', ''], stopped: ['Stopped', ''], error: ['Failed', 'pill--bad'] };

  function here() { return location.hash === '#/admin/import'; }
  function load() {
    clearTimeout(timer); timer = null;
    return Api.get('/api/admin/import/documentation').then(function (r) {
      var was = S && S.running; S = r;
      if (S.running && here()) timer = setTimeout(load, 2000);
      if (was && !S.running) { A.toast(S.runs[0] && S.runs[0].status === 'ok' ? 'The import is done' : 'The import has ended'); return A.loadRemote().then(function () { A.render(); }); }
      if (here() && !document.querySelector('#modal-root .modal')) A.render();
    }, function (e) { if (S && S.running && here()) timer = setTimeout(load, 5000); else A.toast(e.message); });
  }
  function counts(c) { return Object.keys(c).map(function (k) { return '<div class="line"><span>' + esc(A.words(k)) + '</span><strong>' + c[k].toLocaleString() + '</strong></div>'; }).join(''); }
  function notes(list) { return list.length ? '<details style="margin-top:12px"><summary>Left out or changed (' + list.length + ')</summary><ul class="import__notes">' + list.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul></details>' : ''; }
  A.docsCard = function () {
    if (!A.remote) return '';
    if (!S) load(); else if (S.running && !timer) timer = setTimeout(load, 2000);
    var r = S && S.runs[0], st = r && (STATUS[r.status] || [r.status, '']);
    return '<section class="card" id="docs-import"><h2>From another documentation system</h2>' + (!S ? '<p class="muted">Loading…</p>' : S.running ?
      '<p role="status"><strong>Importing: ' + esc(A.words(S.step || 'Starting')) + '</strong></p><p class="muted">You can close this page, it goes on. It asks for one thing at a time so that the other system stays fast.</p>' + counts(S.counts) + notes(S.notes) + '<div class="btn-group" style="margin-top:16px">' + btn('Stop', 'docs-stop') + '</div>' :
      '<p>Copies clients, layouts, assets, passwords, articles, websites, processes, networks, racks, relations, flags, labels, photos and files, archived ones too. Nothing changes there, and nothing that is already in Atlas is overwritten. You can run it again later to fetch what is new.</p>' +
      '<div class="btn-group" style="margin:16px 0">' + btn(r ? 'Import again' : 'Start an import', 'docs-open', '', 'upload', 'btn--primary') + '</div>' +
      (r ? '<h3>Last import</h3><p><span class="pill ' + st[1] + '">' + st[0] + '</span> ' + esc(r.source) + ', ' + A.date(r.finished || r.at, true) + '</p>' + (r.error ? '<p class="note">' + esc(r.error) + '</p>' : '') + (Object.keys(r.counts).length ? counts(r.counts) : '<p class="muted">Nothing new.</p>') + notes(r.notes) : '')) + '</section>';
  };
  function open() {
    A.modal({ title: 'Import from another documentation system', submit: 'Start', body: '<label class="field"><span>Address</span><input type="url" name="url" required placeholder="https://docs.example.com" value="' + esc(last || '') + '"></label>' +
      '<label class="field"><span>API key</span><input type="password" name="key" required autocomplete="off"></label>' +
      '<p class="note">Create the key in the other system under Admin, API Keys, with access to passwords and not limited to one company. Delete it there afterwards. Atlas uses it for this import only and does not store it.</p>' +
      '<label class="check"><input type="checkbox" name="files" checked> Copy photos and attached files too</label>' +
      '<p class="note">Users, groups, client logos, process runs and activity logs are not copied. A large system can take some hours.</p>' +
      '<div class="btn-group" style="margin-top:12px">' + btn('Test the key', 'docs-check') + '</div>',
      onSubmit: function (d) { last = d.url; Api.try(Api.post('/api/admin/import/documentation', { url: d.url, key: d.key, files: !!d.files }), 'The import has started').then(function (r) { if (r) { A.closeModal(); load(); } }); return false; } });
  }
  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    if (A.remote) switch (act) {
      case 'docs-open': open(); return;
      case 'docs-check': var f = el.closest('form'); if (!f.reportValidity()) return; Api.try(Api.post('/api/admin/import/documentation/check', { url: f.elements.url.value, key: f.elements.key.value }), null).then(function (r) { if (r) A.toast('It works' + (r.version ? ': version ' + r.version : '')); }); return;
      case 'docs-stop': Api.try(Api.post('/api/admin/import/documentation/stop'), 'It stops after the current step').then(load); return;
    }
    return click0 && click0(act, el, e);
  };
})();
