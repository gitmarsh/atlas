/* Choosing and deleting: a searchable picker for linking records, the dialogs that delete something, the step editor of
   processes, and the small address box of the formatting editor. Server only. */
(function () {
  'use strict';
  var W = window.App.words, A = window.App, H = A.h, UI = A.ui, esc = A.esc, icon = A.icon, btn = H.btn, enc = encodeURIComponent;
  var PATH = { company: 'companies', asset: 'assets', password: 'passwords', article: 'articles', process: 'processes', website: 'websites', network: 'networks', rack: 'racks', script: 'scripts', ai: 'ai' };
  var COLL = { company: 'companies', asset: 'assets', password: 'passwords', article: 'articles', process: 'processes', website: 'websites', network: 'networks', rack: 'racks', script: 'scripts', ai: 'ai' };
  function many(n, one, more) { return n + ' ' + (n === 1 ? one : more); }

  /* ================= linking records ================= */
  var pick = null;
  function kindOf(i) { return i.kind || W(i.type === 'company' ? 'Client' : i.type.charAt(0).toUpperCase() + i.type.slice(1)); }
  function hits(q) {
    var list = [];
    if (q) { var res = A.search(q); Object.keys(res).forEach(function (k) { if (pick.types.indexOf(k) >= 0) list = list.concat(res[k]); }); }
    else pick.types.forEach(function (t) { if (t !== 'company') A.db[COLL[t]].forEach(function (r) { if (r.company === pick.company) { var i = A.info(t, r.id); if (i) list.push(i); } }); });
    list = list.filter(function (i) { return !pick.skip(i.type, i.id); });
    /* the same client first, in both cases */
    return list.map(function (i, n) { return [i.type !== 'company' && i.rec.company === pick.company ? 0 : 1, n, i]; }).sort(function (a, b) { return a[0] - b[0] || (a[2].rank || 0) - (b[2].rank || 0) || a[1] - b[1]; }).map(function (x) { return x[2]; });
  }
  function draw(q) {
    var list = hits(q), box = document.getElementById('pick-list'); if (!box) return;
    box.innerHTML = list.slice(0, 40).map(function (i) { return '<label class="pick"><input type="radio" name="target" value="' + esc(i.type + '|' + i.id) + '">' + icon(i.icon, 'icon--sm') + '<span class="grow">' + esc(i.name) + '<span class="sub">' + esc([kindOf(i), i.companyName, i.found].filter(Boolean).join(' · ')) + '</span></span></label>'; }).join('') || '<p class="muted" style="padding:12px">' + (q ? 'Nothing found' : 'Type to find a record') + '</p>';
    document.getElementById('pick-n').textContent = list.length > 40 ? 'The first 40 of ' + list.length + '. Type to narrow it down' : many(list.length, 'record', 'records');
  }
  A.pickRecord = function (o) {
    pick = o;
    A.modal({ title: o.title, submit: o.submit, body: '<label class="field"><span>Find a record</span><input type="search" id="pick-q" data-act="pick-q" autocomplete="off" placeholder="Name, serial number, address…"></label><div id="pick-list" class="picks" role="radiogroup" aria-label="Records"></div><p class="small muted" id="pick-n" role="status"></p><p class="note">' + o.note + '</p>',
      onSubmit: function (d) { if (!d.target) { A.showErrors({ message: 'Choose a record from the list' }); return false; } var k = d.target.indexOf('|'); o.done({ type: d.target.slice(0, k), id: d.target.slice(k + 1) }); return false; } });
    draw('');
  };

  /* ================= deleting ================= */
  /* Nothing leaves the page before the server has said so. What could not be deleted stays ticked. */
  A.deleteRecords = function (type, ids, back) {
    var first = A.info(type, ids[0]);
    Api.many(ids, function (id) { return Api.del('/api/' + PATH[type] + '/' + enc(id)); }, 'deleted', { all: ids.length === 1 ? 'Deleted ' + (first ? first.name : '') : '' }).then(function (ok) {
      return A.loadRemote().then(function () {
        A.untick(ok); if (ok.length) A.closeModal();
        if (back && ok.length === ids.length) A.go(back); else A.render();
      });
    });
  };
  var CAN_ARCHIVE = { asset: 1, password: 1, article: 1, process: 1, website: 1, network: 1, rack: 1, script: 1, ai: 1, company: 1 };
  function archive(type, ids, back, off) {
    var said = many(ids.length, 'record', 'records') + (off ? ' restored' : ' archived');
    var ask = type === 'company' ? Api.post('/api/companies/bulk', { ids: ids, archived: !off }) : type === 'article' ? Promise.all(ids.map(function (id) { return Api.post('/api/articles/' + enc(id) + '/archive', { archived: !off }); })) : Api.post('/api/records/archive', { items: ids.map(function (id) { return { type: type, id: id }; }), archived: !off });
    Api.try(ask.then(function () { return A.loadRemote(); }), null).then(function (ok) {
      if (!ok) return;
      A.toast(said, off ? null : { undo: function () { archive(type, ids, '', true); } });
      if (off) { A.render(); return; }
      A.closeModal(); if (back) A.go(back); else A.render();
    });
  }
  /* One dialog for all of it: what goes, what goes with it, and the way that can be undone. */
  /* An asset, and a client with all its assets, only an administrator can delete for good. Everybody can archive them. */
  A.canDelete = function (type) { return !A.remote || A.isAdmin() || type !== 'asset' && type !== 'company'; };
  A.askDelete = function (type, ids, back) {
    if (!A.canDelete(type)) { A.toast('Only an administrator can delete this for good. Archive it instead', true); return; }
    var recs = ids.map(function (id) { return A.info(type, id); }).filter(Boolean); if (!recs.length) return;
    var one = recs.length === 1 && recs[0], link = one && one.rec.synced && typeof one.rec.synced === 'object' ? one.rec.synced : null, body = '', typed = '';
    if (link && !link.writable) { A.toast('This password is managed in Bitwarden. Delete it there', true); return; }
    body += one ? '<p>Delete <strong>' + esc(one.name) + '</strong> for good? This cannot be undone.</p>' : '<p>Delete these ' + recs.length + ' for good? This cannot be undone.</p><ul class="gone">' + recs.slice(0, 10).map(function (i) { return '<li>' + esc(i.name) + (i.companyName ? ' <span class="muted">' + esc(i.companyName) + '</span>' : '') + '</li>'; }).join('') + (recs.length > 10 ? '<li class="muted">and ' + (recs.length - 10) + ' more</li>' : '') + '</ul>';
    if (type === 'company') {
      var with_ = [['assets', 'asset', 'assets'], ['passwords', 'password', 'passwords'], ['articles', 'article', 'articles'], ['processes', 'process', 'processes'], ['websites', 'website', 'websites'], ['networks', 'network', 'networks'], ['racks', 'rack', 'racks'], ['scripts', 'script', 'scripts'], ['ai', 'AI asset', 'AI assets'], ['photos', 'photo', 'photos']].map(function (k) { var n = A.db[k[0]].filter(function (r) { return ids.indexOf(r.company) >= 0; }).length; return n ? many(n, k[1], k[2]) : ''; }).filter(Boolean);
      if (with_.length) body += '<p class="form-alert" style="margin-top:12px">This goes with it: <strong>' + with_.join(', ') + '</strong>.</p>';
      if (!A.canUsePasswords(ids[0])) body += '<p class="note">There may be passwords you cannot see.</p>';
      typed = one ? one.name : 'delete ' + recs.length; body += '<label class="field" style="margin-top:12px"><span>Type “' + esc(typed) + '” to delete</span><input type="text" name="typed" autocomplete="off" required></label>';
    }
    if (link) body += '<p class="note">It also moves to the trash in Bitwarden (' + esc(link.name) + ').' + (link.clients > 1 ? W(' It is one login for ' + link.clients + ' clients, and disappears for all of them.') : '') + '</p>';
    if (type === 'process') body += '<p class="note">Its runs go with it.</p>'; if (type === 'network') body += '<p class="note">Its subnets and addresses go with it.</p>'; if (type === 'rack') body += '<p class="note">The devices in it stay as assets.</p>';
    if (CAN_ARCHIVE[type] && !link) body += '<p class="note">Archive instead, and it disappears from lists and searches but can be restored at any time.</p>';
    A.modal({ title: one ? 'Delete ' + one.name : 'Delete ' + recs.length, danger: true, submit: 'Delete for good', body: body, extra: CAN_ARCHIVE[type] && !link ? { label: 'Archive instead', run: function () { archive(type, ids, back); } } : null,
      onSubmit: function (d) { if (typed && d.typed.trim().toLowerCase() !== typed.toLowerCase()) { A.showErrors({ details: { typed: 'This is not “' + typed + '”' } }); return false; } A.deleteRecords(type, ids, back); return false; } });
  };

  /* ================= the steps of a process ================= */
  /* `was` remembers where a step stood, so that the ticks of runs under way move along with it. */
  function tools(what) { return '<span class="btn-group">' + [['up', 'up', 'Move up'], ['down', 'chev', 'Move down'], ['gone', 'trash', 'Remove']].map(function (t) { return '<button type="button" class="btn btn--ghost btn--icon" data-step="' + t[0] + '" aria-label="' + t[2] + ' this ' + what + '">' + icon(t[1], 'icon--sm') + '</button>'; }).join('') + '</span>'; }
  function sub(text, was) { return '<div class="step__sub" data-was="' + (was || '') + '"><span class="step__box" aria-hidden="true"></span><input type="text" class="input" maxlength="500" aria-label="Step" value="' + esc(text) + '">' + tools('step') + '</div>'; }
  function task(t, i) { return '<section class="step"><div class="step__head"><input type="text" class="input step__name" maxlength="200" aria-label="Task" placeholder="Task" value="' + esc(t.name) + '">' + tools('task') + '</div><textarea class="input step__desc" rows="1" maxlength="2000" aria-label="Description of the task" placeholder="Description, optional">' + esc(t.desc) + '</textarea><div class="step__subs">' + (t.subs || []).map(function (s, j) { return sub(s, i == null ? '' : i + '.' + j); }).join('') + '</div><button type="button" class="btn btn--ghost" data-step="add">' + icon('plus', 'icon--sm') + 'Add a step</button></section>'; }
  A.stepEditor = function (tasks) { return '<div class="field"><span>Tasks</span><div class="steps" id="steps">' + ((tasks || []).map(task).join('') || task({ name: '', desc: '', subs: [''] }, null)) + '</div><button type="button" class="btn" data-step="task" style="margin-top:8px">' + icon('plus', 'icon--sm') + 'Add a task</button></div>'; };
  A.setSteps = function (tasks) { document.getElementById('steps').innerHTML = tasks.map(function (t) { return task(t, null); }).join('') || task({ name: '', desc: '', subs: [''] }, null); };
  A.readSteps = function () {
    var tasks = [], was = [];
    [].forEach.call(document.querySelectorAll('#steps .step'), function (s) {
      var name = s.querySelector('.step__name').value.trim(), subs = [], old = [];
      [].forEach.call(s.querySelectorAll('.step__sub'), function (x) { var v = x.querySelector('input').value.trim(); if (v) { subs.push(v); old.push(x.getAttribute('data-was') || ''); } });
      var desc = s.querySelector('.step__desc').value.trim(); if (!name && !subs.length && !desc) return;
      if (!name) { s.querySelector('.step__name').focus(); throw new Error('Give each task a name'); }
      tasks.push({ name: name, desc: desc, subs: subs }); was.push(old);
    });
    return { tasks: tasks, was: was };
  };
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-step]'); if (!b) return;
    var act = b.getAttribute('data-step'), row = b.closest('.step__sub') || b.closest('.step'), made;
    if (act === 'task') { document.getElementById('steps').insertAdjacentHTML('beforeend', task({ name: '', desc: '', subs: [''] }, null)); made = document.querySelector('#steps .step:last-child .step__name'); }
    else if (act === 'add') { var into = b.closest('.step').querySelector('.step__subs'); into.insertAdjacentHTML('beforeend', sub('')); made = into.lastElementChild.querySelector('input'); }
    else if (act === 'gone') { var near = row.nextElementSibling || row.previousElementSibling; row.remove(); made = near && near.querySelector('input'); }
    else { var other = act === 'up' ? row.previousElementSibling : row.nextElementSibling; if (other) { if (act === 'up') other.before(row); else other.after(row); } made = b; }
    if (made) made.focus();
  });
  document.addEventListener('keydown', function (e) {
    var x = e.key === 'Enter' && e.target.closest && e.target.closest('#steps input'); if (!x) return;
    e.preventDefault(); /* Enter goes on writing the list, it does not send the form */
    var row = x.closest('.step__sub'); if (row) { row.insertAdjacentHTML('afterend', sub('')); row.nextElementSibling.querySelector('input').focus(); return; }
    var into = x.closest('.step').querySelector('.step__subs'); if (!into.firstElementChild) into.insertAdjacentHTML('beforeend', sub('')); into.querySelector('input').focus();
  });

  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    if (A.remote && act === 'pw-old') return old(el.getAttribute('data-id'), el.getAttribute('data-key'));
    return click0 && click0(act, el, e);
  };
  var input0 = A.extraInput;
  A.extraInput = function (act, el) { if (act === 'pick-q') { draw(el.value.trim()); return; } return input0 && input0(act, el); };

  /* ================= what a password was before ================= */
  var past = {};
  A.passwordPast = function (p) {
    if (!p.passwordChanged) return '';
    var h = past[p.id]; if (!h || h.at !== p.passwordChanged) { h = past[p.id] = { at: p.passwordChanged, items: null }; Api.get('/api/passwords/' + enc(p.id) + '/history').then(function (r) { h.items = r.items; if (r.items.length) A.render(); }, function () { h.items = []; }); }
    if (!h.items || !h.items.length) return '';
    return '<div class="measure" style="margin-top:16px">' + H.group('pw-past', 'Earlier passwords', h.items.length, '<ul class="rows">' + h.items.map(function (x) { return '<li><div>' + icon('clock', 'icon--sm') + '<span class="grow"><span>Until ' + A.date(x.until, true) + '</span><span class="s">Changed by ' + esc(x.by || 'somebody') + '</span></span>' + btn('Show', 'pw-old', 'data-id="' + esc(p.id) + '" data-key="' + esc(x.id) + '"', 'eye', 'btn--ghost') + '</div></li>'; }).join('') + '</ul>') + '</div>';
  };
  function old(id, key) {
    Api.try(Api.get('/api/passwords/' + enc(id) + '/history/' + enc(key) + '/reveal'), null).then(function (r) {
      if (r) A.modal({ title: 'Earlier password', cancel: 'Close', body: '<p class="secret"><span class="mono" style="font-size:20px;overflow-wrap:anywhere">' + esc(r.password) + '</span><button type="button" class="btn btn--ghost btn--icon" data-act="copy" data-text="' + esc(r.password) + '" aria-label="Copy it">' + icon('copy', 'icon--sm') + '</button></p><p class="note">To use it again, copy it, choose Edit and paste it as the password.</p>' });
    });
  }
})();
