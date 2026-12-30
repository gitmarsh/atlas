/* Writing in an article on its own page. What is typed is saved by itself; when somebody else changed the article
   meanwhile, both changes are put together, and only a passage that both changed is a question. */
(function () {
  'use strict';
  var A = window.App, Api = window.Api, V = A.views, H = A.h, esc = A.esc, icon = A.icon, D = document;
  var PAUSE = 1200, LONGEST = 8000, LOOK = 15000; /* ms: after the last key, at most while typing, between looks for others */
  var TAB = Math.random().toString(36).slice(2) + Date.now().toString(36);
  var w = null; /* {id, el, box, title, base, name, folder…}: the article being written */

  function url(id, more) { return '/api/articles/' + encodeURIComponent(id) + (more || ''); }
  function find(id) { return A.find(A.db.articles, id); }
  function btn(label, act, id, ic, cls) { return '<button type="button" class="btn ' + (cls || '') + '" data-act="' + act + '" data-id="' + esc(id) + '">' + (ic ? icon(ic, 'icon--sm') : '') + label + '</button>'; }
  function copyOf(a) { return !!a.synced && a.synced.mode === 'in'; }

  /* ================= the text as a list of parts ================= */
  function parts(html) { return A.pageText.parts(html); }
  function mine() { return w.page.parts(); }

  /* ================= beginning and ending ================= */
  function start(id, at, fresh) {
    var a = find(id); if (!a || copyOf(a) || !A.remote) return;
    if (w && w.id === id) return;
    if (w) { end().then(function (ok) { if (ok) start(id, at, fresh); else A.toast('“' + w.title.value + '” is not saved yet. Atlas keeps trying', true); }); return; }
    var el = D.createElement('div'); el.className = 'write';
    el.innerHTML = about(a) + '<div class="write__ask" hidden></div>' + A.editorBox('', '', ' ed--page"', true);
    var title = D.createElement('textarea'); title.className = 'write__title'; title.id = 'write-title'; title.rows = 1; title.maxLength = 300; title.value = a.name; title.setAttribute('aria-label', 'Title'); title.placeholder = 'Title';
    w = { id: id, el: el, box: el.querySelector('.ed'), title: title, base: parts(a.html), name: a.name, rev: a.rev || 0, dirty: false, saving: null, timer: 0, since: 0, state: '', others: [], clash: null };
    w.page = A.pageEditor(w.box, el.querySelector('.ed__place'), a.html, { label: 'Text of the article', change: edited, upload: upload });
    title.addEventListener('input', function () { grow(); edited(); });
    title.addEventListener('keydown', function (e) { if (e.key === 'Enter' || (e.key === 'ArrowDown' && title.selectionStart === title.value.length)) { e.preventDefault(); w.page.focus(); } });
    A.render(); look();
    if (fresh) { title.focus(); title.select(); return; }
    if (at) { var to = w.page.caret(at.n); window.scrollBy(0, (to.top + to.bottom) / 2 - at.y); } else w.page.focus(); /* the text stays under the pointer */
  }
  /* ================= folder and client portal ================= */
  function portalBox(a) { return '<label class="check"><input type="checkbox" data-act="write-portal" data-id="' + esc(a.id) + '"' + (a.public ? ' checked' : '') + '>' + A.words('Show it in the client portal') + '</label>'; }
  function about(a) {
    var names = {}; A.db.articles.forEach(function (x) { if ((x.company || '') === (a.company || '') && x.folder) names[x.folder] = 1; });
    return '<div class="write__about"><label class="write__folder">' + icon('folder', 'icon--sm') + '<span>Folder</span><input class="input" type="text" maxlength="200" list="write-folders" placeholder="None" data-act="write-folder" data-id="' + esc(a.id) + '" value="' + esc(a.folder) + '"></label><datalist id="write-folders">' +
      Object.keys(names).sort().map(function (f) { return '<option value="' + esc(f) + '">'; }).join('') + '</datalist>' + portalBox(a) + '</div>';
  }
  /* Only the one that was changed is sent, so what somebody else changed stays. */
  function keep(id, body) {
    var a = find(id), k = Object.keys(body)[0]; if (!a || a[k] === body[k]) return Promise.resolve();
    return Api.try(Promise.resolve(w && w.id === id && w.saving).then(function () { return Api.put(url(id), body); }), null).then(function (r) { if (r) A.apiC.keepArticle(r); same(); A.render(); });
  }
  /* What the fields say follows the article, but not while somebody is typing in one. */
  function same() {
    var a = w && find(w.id); if (!a) return;
    var f = w.el.querySelector('[data-act=write-folder]'), p = w.el.querySelector('[data-act=write-portal]');
    if (D.activeElement !== f) f.value = a.folder; p.checked = a.public;
  }
  /* Where a click into the finished text is: behind how many letters, which are the same in the editor. */
  function spot(root, x, y) {
    var r = D.caretRangeFromPoint ? D.caretRangeFromPoint(x, y) : null, p = !r && D.caretPositionFromPoint ? D.caretPositionFromPoint(x, y) : null;
    var n = r ? r.startContainer : p && p.offsetNode; if (!n || !root.contains(n)) return null;
    var all = D.createRange(); all.setStart(root, 0); all.setEnd(n, r ? r.startOffset : p.offset);
    return { n: all.toString().replace(/\s/g, '').length, y: y };
  }
  /* Saves what is left and closes the editor. False when that did not work: then it stays, and goes on trying. */
  function end() {
    var me = w; if (!me) return Promise.resolve(true);
    var folder = me.el.querySelector('[data-act=write-folder]').value.trim();
    return save(true).then(function () { return me.gone ? null : keep(me.id, { folder: folder }); }).then(function () {
      if (w !== me) return true;
      if ((me.dirty || me.clash) && !me.gone) return false;
      Api.post(url(me.id, '/editing'), { tab: TAB, done: true }).catch(function () {});
      drop(); return true;
    });
  }
  function drop() { if (w) { clearTimeout(w.timer); w.page.destroy(); } w = null; }

  /* ================= saving ================= */
  function edited() { if (!w) return; if (!w.dirty) w.since = Date.now(); w.dirty = true; soon(); say(); outline(); }
  function soon(ms) { clearTimeout(w.timer); w.timer = setTimeout(save, ms || Math.max(0, Math.min(PAUSE, w.since + LONGEST - Date.now()))); }
  function save(now) {
    var me = w; if (!me) return Promise.resolve();
    clearTimeout(me.timer);
    if (me.saving) return me.saving.then(function () { return now && w === me && me.dirty ? save(now) : undefined; });
    if (!me.dirty || me.clash) return Promise.resolve();
    var html = me.page.html(), name = me.title.value.trim() || me.name;
    me.dirty = false; me.failed = ''; me.saving = Api.put(url(me.id), { name: name, html: html, rev: me.rev, auto: true }).then(function (r) {
      A.apiC.keepArticle(r); if (w !== me) return;
      if (r.html !== html) me.page.settlePictures(r.html);
      me.rev = r.rev; me.base = parts(r.html); me.name = r.name;
    }, function (e) {
      if (w !== me) return;
      me.dirty = true; if (!me.since) me.since = Date.now();
      if (e.status === 409) return pull();
      if (e.status === 404) { me.gone = true; me.failed = 'This article was deleted. Copy your text if you need it'; return; }
      me.failed = e.ended ? '' : e.offline ? 'Atlas cannot be reached. Trying again' : 'Not saved: ' + Api.words(e);
      if (!e.status || e.status >= 500 || e.ended) soon(5000);
    }).then(function () {
      me.saving = null; if (w !== me) return;
      if (me.dirty && !me.failed && !me.clash) { me.since = Date.now(); soon(); }
      say();
    });
    say();
    return me.saving;
  }
  function upload(blob, name) {
    var id = w.id;
    return fetch(url(id, '/pictures?name=' + encodeURIComponent(name)), { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: blob }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) { if (r.ok) return d.url; var e = new Error(d.error && d.error.message || 'The picture could not be saved'); e.status = r.status; throw e; });
    });
  }

  /* ================= somebody else ================= */
  /* Tells the server this article is being written, and hears who else does and whether the text is still the latest. */
  function look() {
    var me = w; if (!me || !A.signedIn()) return;
    Api.request('POST', url(me.id, '/editing'), { tab: TAB }, { noRedirect: true }).then(function (r) {
      if (w !== me) return;
      me.others = r.others; say();
      if (r.rev > me.rev && !me.saving && !me.clash) return pull();
    }).catch(function () {});
  }
  setInterval(function () { if (!D.hidden) look(); }, LOOK);
  function pull() {
    var me = w;
    return Api.get(url(me.id), { noRedirect: true }).then(function (r) {
      if (w !== me || r.rev <= me.rev) return;
      var theirs = parts(r.html), text = window.Merge.merge(me.base, mine(), theirs);
      if (me.title.value.trim() === me.name) { me.title.value = r.name; grow(); }
      if (!text) { me.clash = { r: r, theirs: theirs }; ask(); say(); return; }
      take(r, theirs, text);
      A.toast((r.textBy || 'Somebody') + ' changed this article too. Both changes are in it');
    }).catch(function () {});
  }
  function take(r, theirs, text) {
    w.page.put(text); outline(); w.clash = null; w.rev = r.rev; w.base = theirs; w.name = r.name; A.apiC.keepArticle(r); same();
    w.dirty = mine().join('') !== theirs.join('') || w.title.value.trim() !== r.name; w.since = Date.now();
    ask(); if (w.dirty) soon(); say();
  }
  function ask() {
    var box = w.el.querySelector('.write__ask'), c = w.clash; box.hidden = !c; if (!c) { box.innerHTML = ''; return; }
    var who = esc(c.r.textBy || 'Somebody'), text = function (l) { return '<div class="rich">' + (A.show(l.join('')) || '<p class="muted">Deleted</p>') + '</div>'; };
    var own = window.Merge.changes(w.base, mine()), other = window.Merge.changes(w.base, c.theirs), by = function (l) { return [].concat.apply([], l.map(function (x) { return x.by; })); };
    box.innerHTML = '<div class="banner banner--warn" role="alert">' + icon('alert') + '<div class="grow"><strong>' + who + ' changed the same passage</strong><p>Nothing is lost. Choose what stays; the rest is under History.</p></div></div>' +
      '<div class="write__sides"><section><h3>Yours</h3>' + text(by(own)) + '</section><section><h3>From ' + who + '</h3>' + text(by(other)) + '</section></div>' +
      '<div class="btn-group">' + btn('Keep both', 'write-both', w.id, '', 'btn--primary') + btn('Keep mine', 'write-mine', w.id) + btn('Take theirs', 'write-theirs', w.id) + '</div>';
    box.scrollIntoView({ block: 'nearest' });
  }
  function settle(how) {
    var c = w && w.clash; if (!c) return;
    if (how === 'theirs') {
      /* Mine goes into the history first: saved over theirs, then theirs again. */
      var html = w.page.html(), me = w, id = w.id;
      Api.try(Api.put(url(id), { html: html, rev: c.r.rev }).then(function (r) { return Api.put(url(id), { html: c.r.html, name: c.r.name, rev: r.rev }); }), 'Your version is under History').then(function (r) { if (!r || w !== me) return; w.title.value = r.name; grow(); take(r, parts(r.html), parts(r.html)); });
      return;
    }
    take(c.r, c.theirs, how === 'both' ? window.Merge.merge(w.base, mine(), c.theirs, true) : mine());
    save(true);
  }

  /* ================= what the page shows ================= */
  function say() {
    var s = D.getElementById('write-state'); if (!s || !w) return;
    var t = w.clash ? 'Waiting for your choice' : w.failed ? w.failed : w.saving ? 'Saving…' : w.dirty ? 'Saving…' : 'All changes saved';
    s.className = 'write__state' + (w.failed || w.clash ? ' write__state--bad' : ''); s.innerHTML = icon(w.failed || w.clash ? 'alert' : w.dirty || w.saving ? 'sync' : 'check', 'icon--sm') + '<span>' + esc(t) + '</span>';
    var o = D.getElementById('write-others'); var a = find(w.id) || {}, seen = [a.share && 'the public link', a.public && 'the client portal'].filter(Boolean).join(' and ');
    if (o) o.innerHTML = (seen ? '<span class="small muted">Changes show at once in ' + seen + '</span>' : '') + w.others.map(function (p) { return '<span class="pill">' + A.avatar(p.name, 'avatar--sm') + esc(p.you ? 'You, in another tab' : p.name + ' is writing here too') + '</span>'; }).join('');
  }
  /* The headings beside the text, on screens with room for them. */
  function heads() { return [].filter.call(D.querySelectorAll('.sheet .rich:not(.write__ask .rich) :is(h1, h2, h3, h4)'), function (h) { return h.textContent.trim(); }); }
  function outline() {
    var o = D.getElementById('outline'); if (!o) return;
    var l = heads(), top = Math.min.apply(null, l.map(function (h) { return +h.nodeName[1]; }));
    var html = l.length < 2 ? '' : l.map(function (h, i) { return '<button type="button" data-act="write-jump" data-id="' + i + '" style="--deep:' + (h.nodeName[1] - top) + '">' + esc(h.textContent.trim()) + '</button>'; }).join('');
    if (o.said !== html) { o.said = html; o.innerHTML = html; o.hidden = !html; }
  }
  function grow() { var t = w && w.title; if (!t || !t.isConnected) return; t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }
  window.addEventListener('resize', grow);

  A.write = {
    on: function (id) { return !!w && w.id === id; },
    can: function (a) { return A.remote && !copyOf(a); },
    start: start,
    /* On an article that is written elsewhere, this is the one thing to decide here. */
    portal: function (a) { return A.remote && copyOf(a) ? '<div class="write__about">' + portalBox(a) + '</div>' : ''; },
    buttons: function (a) {
      if (!A.remote) return '';
      return (w && w.id === a.id ? btn('Done', 'write-end', a.id, 'check', 'btn--primary') : '') + btn('History', 'write-past', a.id, 'clock');
    }
  };

  /* The page draws itself anew all the time; the editor is taken out before and put back after. */
  var had = null, before0 = A.beforeRender, after0 = A.afterRender;
  A.beforeRender = function () {
    if (before0) before0.apply(this, arguments);
    had = null; if (!w || !w.el.isConnected) return;
    var t = w.title; had = { title: D.activeElement === t ? [t.selectionStart, t.selectionEnd] : null, text: w.page.view.hasFocus(), field: w.el.querySelector('.write__about').contains(D.activeElement) ? D.activeElement : null };
  };
  A.afterRender = function () {
    if (after0) after0.apply(this, arguments);
    if (!w) return outline();
    if (!A.signedIn()) { drop(); return; }
    var slot = D.getElementById('write-slot'); if (!slot) { if (!w.leaving) { w.leaving = true; var me = w; end().then(function (ok) { me.leaving = false; if (!ok && w === me && !D.getElementById('write-slot')) A.toast('“' + me.title.value + '” has changes that are not saved yet', { label: 'Open', undo: function () { A.go('#/kba/' + me.id); } }); else if (ok && D.getElementById('write-slot')) A.render(); }); } return; }
    slot.replaceWith(w.el); D.getElementById('write-name').replaceWith(w.title); grow(); say(); outline();
    if (!had) return;
    if (had.title) { w.title.focus({ preventScroll: true }); w.title.setSelectionRange(had.title[0], had.title[1]); }
    if (had.field) had.field.focus({ preventScroll: true });
    if (had.text) w.page.focus();
  };
  var unsaved0 = A.unsaved; A.unsaved = function () { return !!w && (w.dirty || !!w.saving) || !!(unsaved0 && unsaved0()); };
  window.addEventListener('pagehide', function () { if (w) fetch(url(w.id, '/editing'), { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tab: TAB, done: true }) }).catch(function () {}); });
  D.addEventListener('visibilitychange', function () { if (D.hidden) save(true); else look(); });
  D.addEventListener('keydown', function (e) {
    if (!w || !w.el.isConnected || D.getElementById('modal-form')) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); save(true).then(function () { if (w && !w.dirty) A.toast('Saved. Atlas also does that by itself'); }); }
  });

  /* ================= earlier versions ================= */
  var past = null;
  function history(id) {
    var ready = w && w.id === id ? save(true) : Promise.resolve();
    ready.then(function () { return Api.try(Promise.all([Api.get(url(id, '/versions')), Api.get(url(id))]), null); }).then(function (r) {
      if (!r) return;
      past = { id: id, now: r[1], items: r[0].items, on: null };
      if (!past.items.length) { A.modal({ title: 'History of ' + r[1].name, cancel: 'Close', body: '<div class="empty empty--slim"><p>It has not been changed yet. Atlas keeps what it was before each change.</p></div>' }); return; }
      A.modal({ title: 'History of ' + r[1].name, wide: true, cancel: 'Close', submit: 'Bring this version back',
        body: '<div class="past"><ul class="rows past__list" aria-label="Versions">' + past.items.map(function (v) { return '<li><button type="button" class="menu__item" data-act="write-version" data-id="' + esc(v.id) + '"><span class="grow"><span>' + A.date(v.at, true) + '</span><span class="s">' + (v.by ? 'by ' + esc(v.by) : 'Before the first change') + '</span></span></button></li>'; }).join('') + '</ul><div class="past__text" id="past-text" tabindex="0" aria-live="polite"></div></div>',
        onSubmit: function () { if (past.on) back(past.on); return false; } });
      version(past.items[0].id);
    });
  }
  function version(vid) {
    var me = past; me.want = vid;
    [].forEach.call(D.querySelectorAll('.past__list button'), function (b) { var on = b.getAttribute('data-id') === vid; b.classList.toggle('is-active', on); if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
    Api.try(Api.get(url(me.id, '/versions/' + encodeURIComponent(vid))), null).then(function (v) {
      var out = D.getElementById('past-text'); if (!v || !out || past !== me || me.want !== vid) return;
      me.on = v;
      var then = parts(v.html), marks = {}, gone = 0; window.Merge.changes(parts(me.now.html), then).forEach(function (c) { if (!c.by.length) gone++; });
      window.Merge.changes(then, parts(me.now.html)).forEach(function (c) { for (var i = c.from; i < c.to; i++) marks[i] = 1; });
      var t = D.createElement('div'); t.className = 'rich'; t.innerHTML = then.join('');
      var kids = [].slice.call(t.childNodes), any = false; Object.keys(marks).forEach(function (i) { if (kids[i] && kids[i].nodeType === 1) { kids[i].classList.add('is-other'); any = true; } });
      out.innerHTML = '<p class="small muted">' + (any ? 'Marked: what is different today.' : gone ? 'Only something added since then is different today.' : 'The text is the same today.') + '</p><h2>' + esc(v.name) + '</h2>'; out.appendChild(t); out.scrollTop = 0;
    });
  }
  function back(v) {
    var id = past.id, open = w && w.id === id;
    Api.try(Api.put(url(id), { name: v.name, html: v.html, rev: past.now.rev }), 'It is back. What it replaced is in the history').then(function (r) {
      if (!r) return;
      A.closeModal(); A.apiC.keepArticle(r);
      if (open && w && w.id === id) { w.title.value = r.name; take(r, parts(r.html), parts(r.html)); }
      A.render();
    });
  }

  /* ================= clicks ================= */
  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    var id = el.getAttribute('data-id');
    switch (act) {
      case 'write-end': end().then(function (ok) { if (ok) A.render(); else if (w && !w.clash) A.toast(w.failed || 'Not saved yet', true); }); return true;
      case 'write-jump': var to = heads()[+id]; if (to) to.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); return true;
      case 'write-past': history(id); return true;
      case 'write-version': version(id); return true;
      case 'write-both': settle('both'); return true;
      case 'write-mine': settle('mine'); return true;
      case 'write-theirs': settle('theirs'); return true;
    }
    return click0 ? click0.apply(this, arguments) : false;
  };
  var change0 = A.extraChange;
  A.extraChange = function (act, el) {
    var id = el.getAttribute('data-id');
    if (act === 'write-folder') { keep(id, { folder: el.value.trim() }); return true; }
    if (act === 'write-portal') { keep(id, { public: el.checked }); return true; }
    return change0 ? change0.apply(this, arguments) : false;
  };
  /* A plain click into the text begins writing at that place. Marking text, links and pictures stay what they are. */
  var down = null;
  D.addEventListener('mousedown', function (e) { down = { x: e.clientX, y: e.clientY }; });
  D.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-write]'); if (!t || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (e.target.closest('a, summary, img, iframe, button') || !getSelection().isCollapsed || !down || Math.abs(down.x - e.clientX) + Math.abs(down.y - e.clientY) > 4 || matchMedia('(pointer: coarse)').matches) return;
    start(t.getAttribute('data-write'), spot(t, e.clientX, e.clientY));
  });
})();
