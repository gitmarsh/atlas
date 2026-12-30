/* Router, rendering and every interaction (clicks, forms, keyboard). */
(function () {
  'use strict';
  var W = window.App.words, A = window.App, V = A.views, UI = A.ui, esc = A.esc;
  var root, CUR = null, navigated = true;

  /* ---------- routing ---------- */
  function route() {
    var h = location.hash.replace(/^#/, '') || '/dashboard', i = h.indexOf('?');
    if (i >= 0) h = h.slice(0, i);
    return h.split('/').filter(Boolean).map(decodeURIComponent);
  }
  function go(hash) { if (location.hash === hash) A.render(); else location.hash = hash; }
  A.go = go;
  /* Where to go after signing in. Single sign-on leaves the page, so a variable would not last. */
  function remember(hash) { try { hash ? sessionStorage.setItem('atlas-wanted', hash) : sessionStorage.removeItem('atlas-wanted'); } catch (e) {} }
  function remembered() { try { return sessionStorage.getItem('atlas-wanted'); } catch (e) { return ''; } }
  function recordOf(p) {
    if (p[0] === 'a' && p[1]) return { type: 'asset', id: p[1] };
    if (p[0] === 'passwords' && p[1]) return { type: 'password', id: p[1] };
    if (p[0] === 'scripts' && p[1]) return { type: 'script', id: p[1] };
    if (p[0] === 'ai' && p[1] && A.find(A.db.ai || [], p[1])) return { type: 'ai', id: p[1] };
    if (p[0] === 'kba' && p[1]) return { type: 'article', id: p[1] };
    if (p[0] === 'c' && p[1] && !p[2]) return { type: 'company', id: p[1] };
    return null;
  }
  function dispatch(p) {
    switch (p[0]) {
      case 'login': return V.login(p[1]);
      case 'dashboard': return V.dashboard();
      case 'c':
        if (!p[1]) return V.clients();
        var c = A.company(p[1]);
        if (!c) return { nav: 'c', title: 'Not found', html: W('<div class="page"><div class="card"><div class="empty"><h2>Client not found</h2><p><a href="#/c">Back to clients</a></p></div></div></div>') };
        return p[2] ? V.clientSection(c, p[2], p[3]) : V.clientHome(c);
      case 'a': return V.asset(p[1]);
      case 'passwords': return V.password(p[1]);
      case 'processes': return V.process(p[1]);
      case 'racks': return V.rack(p[1]);
      case 'websites': return V.website(p[1]);
      case 'networks': return V.network(p[1]);
      case 'scripts': return A.remote ? V.script(p[1]) : V.dashboard();
      case 'ai': return A.remote ? V.ai(p[1]) : V.dashboard();
      case 'kba': return p[1] ? V.article(p[1]) : V.kb();
      case 'global': return V.global(p[1], p[2]);
      case 'vault': return V.vault();
      case 'help': return V.help();
      case 'admin':
        if (!A.isAdmin()) return { nav: '', title: 'Admin', html: '<div class="page"><div class="card"><div class="empty"><h2>Administrators only</h2><p><a href="#/dashboard">Back to the dashboard</a></p></div></div></div>' };
        return V.admin(p[1]);
      case 'assistant': return A.remote && A.db.assistant ? V.assistant() : V.dashboard();
      case 'labels': return A.remote ? V.labels() : V.dashboard();
      case 'tasks': return A.remote ? V.tasks() : V.dashboard();
      case 'profile': return A.remote ? V.profile() : V.dashboard();
      case 'search': return V.search();
      default: return V.dashboard();
    }
  }
  A.render = function () {
    var p = route();
    /* Remembers the address a new tab was opened with until it is known whether there is a session. */
    if (!A.signedIn() && p[0] !== 'login') { remember(location.hash); location.hash = '#/login'; return; }
    if (A.signedIn() && p[0] === 'login') { var to = remembered(); remember(''); location.hash = to || '#/dashboard'; return; }
    if (navigated) {
      var r = recordOf(p);
      if (r && A.info(r.type, r.id)) A.visit(r.type, r.id);
      UI.mobileNav = false; UI.search.q = ''; UI.search.idx = -1;
    }
    var view = A.framed(dispatch(p), p);
    if (A.beforeRender) A.beforeRender();
    var ae = document.activeElement; if (ae && ae.closest && ae.closest('#aide')) ae = null; /* the assistant is not drawn anew */
    var fid = ae && ae.id, pos = null, key = A.focusKey(ae);
    try { pos = ae && ae.selectionStart; } catch (e) {}
    document.documentElement.setAttribute('data-theme', A.dark() ? 'dark' : 'light');
    root.innerHTML = (view.bare ? '' : V.header(view.nav)) + (/<main/.test(view.html) ? view.html.replace('<main', '<main id="main" tabindex="-1"') : '<main id="main" tabindex="-1">' + view.html + '</main>');
    document.title = view.title + ' - ' + A.db.instance;
    CUR = view.cur || null;
    if (navigated) { window.scrollTo(0, 0); var af = root.querySelector('[autofocus]'); if (af) af.focus(); else if (!document.getElementById('modal-form') && !view.bare) { var h = root.querySelector('main h1') || document.getElementById('main'); h.tabIndex = -1; h.focus({ preventScroll: true }); } }
    else if (key && !fid) A.refocus(key);
    else if (fid) { var el = document.getElementById(fid); if (el) { el.focus(); try { if (pos != null) el.setSelectionRange(pos, pos); } catch (e2) {} } }
    if (A.afterRender) A.afterRender();
    A.arrive(); A.moveArch();
    navigated = false; widths(); A.placeToast();
  };
  /* What a table does when it does not fit. */
  function widths() {
    [].forEach.call(document.querySelectorAll('.table-wrap'), function (w) {
      var t = w.firstElementChild, pad = getComputedStyle(w), room = w.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight), over = function () { return t && t.offsetWidth > room + 1; }; w.classList.remove('is-wide', 'tight-1', 'tight-2');
      /* First the columns that matter least step aside, then the ones after them. Only then it scrolls. */
      if (over() && t.querySelector('.low-1')) w.classList.add('tight-1');
      if (over() && t.querySelector('.low-2')) w.classList.add('tight-1', 'tight-2');
      if (over()) w.classList.add('is-wide');
    });
  }
  window.addEventListener('resize', widths);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () { if (!A.db.prefs.theme) A.render(); });
  window.addEventListener('scroll', function () { if (document.querySelector('.bulkbar')) A.placeToast(); if (document.querySelector('.table-wrap .menu:not([hidden])')) closeMenus(); }, { passive: true });

  /* Once the page has moved, what is under the bar is no longer its own background. */
  function scrolled() { document.documentElement.classList.toggle('is-scrolled', scrollY > 4); }
  window.addEventListener('scroll', scrolled, { passive: true }); scrolled();

  /* ---------- menus and header search ---------- */
  function closeMenus() {
    var open = document.querySelectorAll('.menu:not([hidden])');
    for (var i = 0; i < open.length; i++) open[i].hidden = true;
    var b = document.querySelectorAll('[data-menu][aria-expanded="true"]');
    for (var j = 0; j < b.length; j++) b[j].setAttribute('aria-expanded', 'false');
  }
  function toggleMenu(btn) {
    var m = document.getElementById('menu-' + btn.getAttribute('data-menu')); if (!m) return;
    var open = m.hidden; closeMenus();
    if (!open) return;
    m.hidden = false; btn.setAttribute('aria-expanded', 'true');
    /* In a table that scrolls the menu would be cut off, so it floats above the page. */
    if (btn.closest('.table-wrap')) { var at = btn.getBoundingClientRect(), z = parseFloat(getComputedStyle(document.body).zoom) || 1, h = m.offsetHeight * z, up = at.bottom + h > innerHeight; m.style.cssText = 'position:fixed;left:auto;right:' + (document.documentElement.clientWidth - at.right) / z + 'px;top:' + (up ? Math.max(8, at.top - h - 6) : at.bottom + 6) / z + 'px'; }
    var f = m.querySelector('[data-act="menu-filter"]'); if (f) { f.value = ''; narrow(f); f.focus(); }
  }
  /* Draws the page anew after a tick in a menu. The menu stays open and the box keeps the focus, for the next tick. */
  function redrawUnder(el) {
    var m = el.closest('.menu'), id = m && m.id, act = el.getAttribute('data-act'), key = el.getAttribute('data-key'); A.render();
    m = id && document.getElementById(id); var b = m && document.querySelector('[data-menu="' + id.slice(5) + '"]'); if (!b) return;
    if (m.hidden) toggleMenu(b);
    var x = [].filter.call(m.querySelectorAll('[data-act="' + act + '"]'), function (i) { return i.getAttribute('data-key') === key; })[0]; if (x) x.focus({ preventScroll: true });
  }
  /* Only what matches stays in a long menu; Enter takes the first, the arrows go through them. */
  function narrow(f) {
    var q = f.value.trim().toLowerCase(), m = f.closest('.menu');
    [].forEach.call(m.querySelectorAll('.menu__item'), function (x) { x.hidden = q && x.textContent.toLowerCase().indexOf(q) < 0; });
    [].forEach.call(m.querySelectorAll('.menu__part'), function (p) { p.hidden = !p.querySelector('.menu__item:not([hidden])'); });
  }
  /* The categories of Global that match; the largest ones step aside meanwhile. */
  function sift(text) {
    var q = text.trim().toLowerCase(), any = false;
    [].forEach.call(document.querySelectorAll('.cat'), function (c) { var all = c.querySelector('h2').textContent.toLowerCase().indexOf(q) >= 0, some = false; [].forEach.call(c.querySelectorAll('.item'), function (x) { x.hidden = !all && x.querySelector('.item__name').textContent.toLowerCase().indexOf(q) < 0; some = some || !x.hidden; }); c.hidden = !some; any = any || some; });
    document.querySelector('.bigs').hidden = !!q; document.getElementById('cat-none').hidden = any;
  }
  function menuKey(e) {
    var on = e.target.closest && e.target.closest('[data-menu][aria-expanded="true"]');
    if (on && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { var l = [].filter.call(document.getElementById('menu-' + on.getAttribute('data-menu')).querySelectorAll('a, button, input'), function (x) { return x.offsetParent; }); if (l.length) { e.preventDefault(); l[e.key === 'ArrowDown' ? 0 : l.length - 1].focus(); } return true; }
    var m = e.target.closest && e.target.closest('.menu'); if (!m || ['ArrowDown', 'ArrowUp', 'Enter'].indexOf(e.key) < 0) return false;
    var items = [].filter.call(m.querySelectorAll('.menu__item'), function (x) { return x.offsetParent && x.tagName !== 'DIV'; }).map(function (x) { return x.tagName === 'LABEL' ? x.querySelector('input') : x; }), at = items.indexOf(document.activeElement);
    if (e.key === 'Enter') { if (e.target.getAttribute('data-act') !== 'menu-filter' || !items[0]) return false; e.preventDefault(); items[0].click(); return true; }
    if (!items.length) return false;
    e.preventDefault(); items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus(); return true;
  }
  function panel() { return document.getElementById('hpanel'); }
  function box(open, active) { var q = document.getElementById('hq'); if (!q) return; q.setAttribute('aria-expanded', String(open)); if (active) q.setAttribute('aria-activedescendant', active); else q.removeAttribute('aria-activedescendant'); }
  /* The same search once more, when there is more to look through. */
  A.searchAgain = function () { var p = panel(); if (p && !p.hidden && UI.search.q.trim()) p.innerHTML = V.searchPanel(); };
  function openSearch() { var p = panel(); if (!p) return; p.innerHTML = V.searchPanel(); p.hidden = false; UI.search.idx = -1; box(true); }
  function closeSearch() { var p = panel(); if (p) p.hidden = true; box(false); }
  /* The search page starts with the kind that was asked for, or the first one that has something. */
  function advanced(kind) { UI.adv.q = UI.search.q; UI.adv.picked = !!kind; if (kind) UI.adv.tab = kind; }
  function moveSearch(d) {
    var p = panel(); if (!p || p.hidden) return;
    var items = p.querySelectorAll('.search-panel__body [role=row]'); if (!items.length) return;
    UI.search.idx = (UI.search.idx + d + items.length) % items.length;
    for (var i = 0; i < items.length; i++) { items[i].querySelector('.menu__item').classList.toggle('is-active', i === UI.search.idx); items[i].firstChild.setAttribute('aria-selected', String(i === UI.search.idx)); }
    box(true, items[UI.search.idx].firstChild.id);
    items[UI.search.idx].scrollIntoView({ block: 'nearest' });
  }

  /* ---------- text helpers for forms ---------- */
  function toText(html) {
    var t = document.createElement('textarea');
    t.innerHTML = String(html || '').replace(/<\/(p|li|h[1-6]|tr|div)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<\/t[dh]>/gi, '  ').replace(/<[^>]+>/g, '');
    return t.value.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  function toHtml(text) { return String(text || '').split(/\n\s*\n/).map(function (p) { return '<p>' + esc(p.trim()).replace(/\n/g, '<br>') + '</p>'; }).join(''); }
  var HINT = '<p class="note">Saved in this browser only. Use “Reset demo data” in the account menu to start over.</p>';

  /* ---------- create / edit forms ---------- */
  function clientForm(c) {
    if (A.remote && A.apiB) return A.apiB.clientForm(c);
    var n = !c; c = c || { type: 'Client' };
    A.modal({ title: n ? 'New Client' : 'Edit ' + c.name, submit: n ? 'Create' : 'Save',
      body: A.field('Name', 'name', c.name, { required: true }) + A.field('Type', 'type', c.type) + A.field(W('Client ID Number'), 'idNumber', c.idNumber) + A.field('Address', 'address', c.address, { type: 'textarea' }) +
        A.field('City', 'city', c.city) + A.field('State/Province', 'state', c.state) + A.field('Postal code', 'zip', c.zip) + A.field('Phone', 'phone', c.phone) + A.field('Fax', 'fax', c.fax) + A.field('Website', 'website', c.website) + HINT,
      onSubmit: function (d) {
        if (!d.name.trim()) return false;
        if (n) { c = { id: A.uid('c'), archived: false, created: A.now(), notes: '' }; A.db.companies.push(c); }
        ['name', 'type', 'idNumber', 'address', 'city', 'state', 'zip', 'phone', 'fax', 'website'].forEach(function (k) { c[k] = d[k].trim(); });
        A.log(n ? 'created' : 'updated', c.name, { type: 'company', id: c.id, company: c.id }); A.save();
        if (n) { navigated = true; location.hash = '#/c/' + c.id; }
      } });
  }
  function assetForm(a, layoutId, cid) {
    if (A.remote && A.apiB) return A.apiB.assetForm(a, layoutId, cid);
    var n = !a, l = A.layout(n ? layoutId : a.layout) || { name: 'Asset' }, tpl;
    if (n) {
      var ex = A.db.assets.filter(function (x) { return x.layout === layoutId; })[0];
      tpl = ex ? ex.fields.map(function (f) { return f.h ? { h: f.h } : { l: f.l, v: '', full: f.full, long: !!(f.full || f.html) }; }) : [{ l: 'Notes', v: '', full: 1, long: true }];
    } else tpl = a.fields.map(function (f) { return f.h ? { h: f.h } : { l: f.l, v: f.html ? toText(f.html) : f.v, full: f.full, long: !!(f.full || f.html) }; });
    A.modal({ title: n ? 'New ' + l.name : 'Edit ' + a.name, submit: n ? 'Create' : 'Save',
      body: A.field('Name', 'name', n ? '' : a.name, { required: true }) + tpl.map(function (f, i) {
        return f.h ? '<h3 style="margin:16px 0 8px">' + esc(f.h) + '</h3>' : A.field(f.l, 'f' + i, f.v, f.long ? { type: 'textarea' } : {});
      }).join('') + HINT,
      onSubmit: function (d) {
        if (!d.name.trim()) return false;
        var fields = tpl.map(function (f, i) {
          if (f.h) return { h: f.h };
          var v = String(d['f' + i] || '').trim(), o = { l: f.l, v: v };
          if (f.full) o.full = 1;
          var old = !n && a.fields[i];
          if (old && v === f.v) { if (old.html) o.html = old.html; if (old.href) o.href = old.href; }
          else if (/^https?:\/\/\S+$/.test(v)) o.href = v;
          return o;
        });
        if (n) { a = { id: A.uid('a'), company: cid, layout: layoutId, created: A.now(), createdBy: A.db.user.name, comments: [] }; A.db.assets.push(a); }
        a.name = d.name.trim(); a.fields = fields; a.updated = A.now();
        A.log(n ? 'created' : 'updated', a.name, { type: 'asset', id: a.id, company: a.company }); A.save();
        if (n) { navigated = true; location.hash = '#/a/' + a.id; }
      } });
  }
  function passwordForm(p, cid) {
    var n = !p; p = p || {};
    A.modal({ title: n ? 'New Password' : 'Edit ' + p.name, submit: n ? 'Create' : 'Save',
      body: A.field('Name', 'name', p.name, { required: true }) + A.field('Username', 'username', p.username) + A.field('URL', 'url', p.url) + A.field('Notes', 'notes', p.notes, { type: 'textarea' }) +
        '<p class="note">There is deliberately no password field: the prototype never stores secret values.</p>',
      onSubmit: function (d) {
        if (!d.name.trim()) return false;
        if (n) { p = { id: A.uid('p'), company: cid }; A.db.passwords.push(p); }
        p.name = d.name.trim(); p.username = d.username.trim(); p.url = d.url.trim(); p.notes = d.notes.trim();
        A.log(n ? 'created' : 'updated', p.name, { type: 'password', id: p.id, company: p.company }); A.save();
      } });
  }
  function articleForm(a, cid) {
    var n = !a, before = n ? '' : toText(a.html); a = a || { folder: '' };
    A.modal({ title: n ? 'New Article' : 'Edit ' + a.name, submit: n ? 'Create' : 'Save',
      body: A.field('Title', 'name', a.name, { required: true }) + A.field('Folder', 'folder', a.folder) + A.field('Content', 'body', before, { type: 'textarea' }) +
        '<p class="note">Plain text only here; blank lines start a new paragraph. Editing the content replaces the original formatting.</p>',
      onSubmit: function (d) {
        if (!d.name.trim()) return false;
        if (n) { a = { id: A.uid('kb'), company: cid || '', created: A.now(), public: false, archived: false, html: '' }; A.db.articles.push(a); }
        a.name = d.name.trim(); a.folder = d.folder.trim(); a.updated = A.now();
        if (n || d.body.trim() !== before) a.html = toHtml(d.body);
        A.log(n ? 'created' : 'updated', a.name, { type: 'article', id: a.id, company: a.company }); A.save();
        if (n) { navigated = true; location.hash = '#/kba/' + a.id; }
      } });
  }
  function websiteForm(cid) {
    if (A.remote && A.apiD) return A.apiD.form('website', null, cid);
    A.modal({ title: 'New Website', submit: 'Create', body: A.field('URL', 'name', 'https://', { required: true }) + A.field('Notes', 'notes', '', { type: 'textarea' }) + HINT,
      onSubmit: function (d) {
        if (!/^https?:\/\/\S+/.test(d.name.trim())) { A.toast('Enter a full address starting with http:// or https://'); return false; }
        var w = { id: A.uid('w'), company: cid, name: d.name.trim(), notes: d.notes.trim(), status: '', monitored: '' };
        A.db.websites.push(w); A.log('created', w.name, { type: 'website', id: w.id, company: cid }); A.save();
      } });
  }
  function vaultForm() {
    A.modal({ title: 'New Vault Entry', submit: 'Create', body: A.field('Name', 'name', '', { required: true }) + A.field('Username', 'username', '') + A.field('Notes', 'notes', '', { type: 'textarea' }) +
      '<p class="note">There is deliberately no password field: the prototype never stores secret values.</p>',
      onSubmit: function (d) { if (!d.name.trim()) return false; A.db.vault.push({ id: A.uid('v'), name: d.name.trim(), username: d.username.trim(), notes: d.notes.trim() }); A.save(); } });
  }
  function flagForm(type, id) {
    if (A.remote && A.apiB) return A.apiB.flagForm(type, id);
    var i = A.info(type, id); if (!i) return;
    A.modal({ title: 'Flag ' + i.name, submit: 'Add flag',
      body: A.field('Flag', 'flag', A.db.flagTypes[0].id, { type: 'select', options: A.db.flagTypes.map(function (f) { return [f.id, f.name]; }) }) + A.field('Description', 'desc', '', { type: 'textarea' }),
      onSubmit: function (d) {
        A.db.flags.unshift({ id: A.uid('f'), type: type, record: id, flag: d.flag, desc: d.desc.trim(), by: A.db.user.name, date: A.now() });
        A.log('flagged', i.name, { type: type, id: id, company: i.company && i.company.id }); A.save();
      } });
  }
  function parentHash(i) {
    if (i.type === 'company') return '#/c';
    if (i.type === 'asset') return '#/c/' + i.rec.company + '/l/' + i.rec.layout;
    if (i.type === 'password') return '#/c/' + i.rec.company + '/passwords';
    if (i.type === 'article') return i.rec.company ? '#/c/' + i.rec.company + '/kb' : '#/kba';
    if (i.type === 'script') return i.rec.company ? '#/c/' + i.rec.company + '/scripts' : '#/global/scripts';
    if (i.type === 'ai') return i.rec.company ? '#/c/' + i.rec.company + '/ai' : '#/ai/' + A.aiKind(i.rec).toLowerCase() + 's';
    return '#/dashboard';
  }
  function deleteRecord(type, id) {
    var i = A.info(type, id); if (!i) return;
    if (A.remote) return A.askDelete(type, [id], parentHash(i));
    A.confirm('Permanent delete', 'Delete “' + i.name + '”? ' + (A.remote ? 'This cannot be undone.' : 'This removes it from the prototype data in this browser.'), 'Delete', function () {
      var back = parentHash(i);
      if (type === 'company') ['assets', 'passwords', 'articles', 'processes', 'websites', 'networks', 'racks', 'photos'].forEach(function (k) { A.db[k] = A.db[k].filter(function (r) { return r.company !== id; }); });
      A.removeRecord(type, id); A.log('deleted', i.name);
      navigated = true; location.hash = back;
    });
  }
  function favorite(type, id) { var on = A.toggleFav(type, id); A.toast(on ? 'Added to favorites' : 'Removed from favorites'); A.render(); }
  function shortcuts() {
    var row = function (k, t) { return '<div class="fields__row fields__row--full" style="grid-template-columns:140px 1fr;padding:8px 0"><dt>' + k + '</dt><dd>' + t + '</dd></div>'; };
    A.modal({ title: 'Keyboard shortcuts', cancel: 'Close', body: '<dl>' + row('<span class="kbd">/</span>', 'Focus search, or the field above the menu where there is one') + row('<span class="kbd">↑</span> <span class="kbd">↓</span> <span class="kbd">↵</span>', 'Move through and open search results') +
      row('<span class="kbd">Esc</span>', 'Close search, menus and dialogs') + row('<span class="kbd">SHIFT</span> <span class="kbd">F</span>', 'Favorite the open record') + (A.remote ? row('<span class="kbd">SHIFT</span> <span class="kbd">C</span>', 'Copy the password of the open record') : '') + (A.db.assistant ? row('<span class="kbd">SHIFT</span> <span class="kbd">A</span>', 'Open or close the assistant') : '') + row('<span class="kbd">CTRL</span> <span class="kbd">/</span>', 'Show this list') + '</dl>' });
  }
  function bulk(tableId, act) {
    var ids = A.selected(tableId), db = A.db, st = A.tstate(tableId);
    if (!ids.length) return;
    if (A.remote && A.apiB && A.apiB.bulk(act, ids, tableId)) return;
    var done = function () { st.sel = {}; A.save(); A.render(); };
    if (act === 'archive-clients') { db.companies.forEach(function (c) { if (ids.indexOf(c.id) >= 0) c.archived = !c.archived; }); return done(); }
    if (act === 'restore-articles') { db.articles.forEach(function (a) { if (ids.indexOf(a.id) >= 0) a.archived = false; }); A.toast(ids.length + ' restored'); return done(); }
    if (act === 'archive-articles') { db.articles.forEach(function (a) { if (ids.indexOf(a.id) >= 0) a.archived = true; }); A.toast(ids.length + ' archived'); return done(); }
    if (!/^(simple-)?del/.test(act)) { st.sel = {}; if (A.extraBulk) A.extraBulk(act, ids); return; } /* only deleting asks first */
    if (A.remote && act.indexOf('del:') === 0) return A.askDelete(act.slice(4), ids);
    A.confirm('Delete ' + ids.length + ' selected', A.remote ? 'This cannot be undone.' : 'This removes the selected items from the prototype data in this browser.', 'Delete', function () {
      if (act === 'del-flags') db.flags = db.flags.filter(function (f) { return ids.indexOf(f.id) < 0; });
      else if (act === 'del-vault') db.vault = db.vault.filter(function (v) { return ids.indexOf(v.id) < 0; });
      else if (act.indexOf('del:') === 0) ids.forEach(function (id) { A.removeRecord(act.slice(4), id); });
      else if (A.extraBulk) A.extraBulk(act, ids);
      st.sel = {}; A.save();
    });
  }

  /* A text that is cut off shows itself in full when pointed at. */
  document.addEventListener('mouseover', function (e) {
    var b = e.target.closest && e.target.closest('button[aria-label], a[aria-label]'); if (b && !b.title && !b.textContent.trim()) b.title = b.getAttribute('aria-label');
    var t = e.target.closest && e.target.closest('.name, .rows .t, .rows .s, .clip, .recents__row span, .grow, .folders span');
    if (t && t.scrollWidth > t.clientWidth + 1) t.title = t.textContent.trim(); else if (t && t.title === t.textContent.trim()) t.removeAttribute('title');
  });

  /* ---------- clicks ---------- */
  function onClick(e) {
    var mb = e.target.closest('[data-menu]');
    if (mb) { e.preventDefault(); toggleMenu(mb); return; }
    if (!e.target.closest('.menu')) closeMenus();
    if (!e.target.closest('#hsearch')) closeSearch();
    var el = e.target.closest('[data-act]'); if (!el) return;
    if (el.tagName === 'INPUT' || el.tagName === 'SELECT') return;
    var act = el.getAttribute('data-act'), d = function (k) { return el.getAttribute('data-' + k); }, db = A.db, st;
    switch (act) {
      case 'demo': e.preventDefault(); closeMenus(); A.demo(d('what')); break;
      case 'modal-back': if (e.target === el) A.leaveModal(); break;
      case 'modal-close': A.leaveModal(); break;
      case 'mobile-nav': UI.mobileNav = !UI.mobileNav; A.render(); break;
      case 'theme': db.prefs.theme = A.dark() ? 'light' : 'dark'; A.save(); A.render(); break;
      case 'compact': db.prefs.compact = !db.prefs.compact; A.save(); A.render(); break;
      case 'signout': remember(''); A.hideToast(); A.setSignedIn(false); if (A.forget) A.forget(); navigated = true; location.hash = '#/login'; break;
      case 'reset': closeMenus(); A.confirm('Reset demo data', 'Discard every change made in this browser and restore the sample records?', 'Reset', function () { A.reset(); }); break;
      case 'shortcuts': closeMenus(); shortcuts(); break;
      case 'scope': UI.search.scope = d('key'); A.render(); var q = document.getElementById('hq'); if (q) q.focus(); openSearch(); break;
      case 's-chip': UI.search[d('key')] = !UI.search[d('key')]; if (!A.remote && d('key') === 'museum' && UI.search.museum) A.toast('The museum holds no archived records in this prototype.'); openSearch(); break;
      case 's-adv': advanced(d('key') || UI.search.scope); closeSearch(); if (/^#\/search/.test(location.hash)) A.render(); break;
      case 'tab': UI.tabs[d('group')] = d('key'); A.render(); break;
      case 'side-group': db.prefs.collapsed[d('key')] = !db.prefs.collapsed[d('key')]; A.save(); A.render(); break;
      case 'side-toggle': db.prefs.sidebarHidden = !db.prefs.sidebarHidden; A.save(); A.render(); break;
      case 'skip': (document.querySelector('.shell__body') || document.getElementById('main')).focus(); break;
      case 'modal-extra': if (A.modalExtra) A.modalExtra(); break;
      case 'modal-keep': A.keepModal(); break;
      case 'modal-drop': A.closeModal(); break;
      case 'toast-close': A.hideToast(); break;
      case 'toast-undo': A.undoToast(); break;
      case 'side-open': UI.sideOpen = !UI.sideOpen; A.render(); break; /* phones: the sidebar folds away */
      case 'aside-toggle': db.prefs.asideHidden = !db.prefs.asideHidden; A.save(); A.render(); break;
      case 'show-empty': db.prefs.showEmpty = !db.prefs.showEmpty; A.save(); A.render(); break;
      case 'fav': closeMenus(); favorite(d('type'), d('id')); break;
      case 'flag-add': flagForm(d('type'), d('id')); break;
      case 'flag-del':
        if (A.remote && A.apiB) { A.apiB.flagDel(d('id')); break; }
        db.flags = db.flags.filter(function (f) { return f.id !== d('id'); }); A.save(); A.render(); break;
      case 'rec-del': closeMenus(); deleteRecord(d('type'), d('id')); break;
      case 'rec-edit':
        var i = A.info(d('type'), d('id')); if (!i) break;
        if (i.type === 'company') clientForm(i.rec); else if (i.type === 'asset') assetForm(i.rec); else if (i.type === 'password') passwordForm(i.rec); else if (i.type === 'article') articleForm(i.rec);
        break;
      case 'new-client': clientForm(null); break;
      case 'new-asset': e.preventDefault(); assetForm(null, d('layout'), d('company')); break;
      case 'new-password': e.preventDefault(); passwordForm(null, d('company')); break;
      case 'new-article': e.preventDefault(); articleForm(null, d('company')); break;
      case 'new-website': e.preventDefault(); websiteForm(d('company')); break;
      case 'new-vault': vaultForm(); break;
      case 'comment-add':
        var a = A.asset(d('id')); if (!a) break;
        if (A.remote && A.apiB) { A.apiB.commentForm(d('id')); break; }
        A.modal({ title: 'New comment', submit: 'Add', body: A.field('Comment', 'text', '', { type: 'textarea', required: true }),
          onSubmit: function (f) { if (!f.text.trim()) return false; a.comments.unshift({ who: db.user.name, text: f.text.trim(), at: A.now() }); A.save(); } });
        break;
      case 'copy':
        var text = d('text');
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { A.toast('Copied'); }, function () { A.toast('Copy was blocked by the browser', true); });
        else A.toast('Copying needs an https address', true);
        break;
      case 'reveal': UI.reveal[d('id')] = !UI.reveal[d('id')]; A.render(); break;
      case 't-sort': st = A.tstate(d('table')); if (st.sort === d('key')) st.dir = -st.dir; else { st.sort = d('key'); st.dir = 1; } A.render(); break;
      case 't-filters': st = A.tstate(d('table')); st.open = !st.open; A.render(); break;
      case 't-clear': st = A.tstate(d('table')); st.filters = {}; st.q = ''; st.alpha = ''; A.render(); break;
      case 't-alpha': A.tstate(d('table')).alpha = d('key'); A.render(); break;
      case 'clients-view': db.prefs.clientsTable = !db.prefs.clientsTable; A.save(); A.render(); break;
      case 't-goto': A.tstate(d('table')).page = +d('key'); A.render(); break;
      case 't-unsel': A.tstate(d('table')).sel = {}; A.render(); break;
      case 't-bulk': bulk(d('table'), d('key')); break;
      case 'adv-tab': UI.adv.tab = d('key'); UI.adv.picked = true; A.render(); break;
      case 'adv-clear': UI.adv.layout = ''; UI.adv.ctype = ''; A.render(); break;
      default: if (A.extraClick) A.extraClick(act, el, e);
    }
  }

  /* ---------- change / input / submit / keys ---------- */
  function onChange(e) {
    var el = e.target, act = el.getAttribute && el.getAttribute('data-act'); if (!act) return;
    var t = el.getAttribute('data-table'), k = el.getAttribute('data-key'), db = A.db, st = t && A.tstate(t);
    switch (act) {
      case 't-col':
        var hidden = (db.prefs.cols[t] || []).filter(function (x) { return x !== k; });
        if (!el.checked) hidden.push(k);
        db.prefs.cols[t] = hidden; A.save(); redrawUnder(el); break;
      case 't-filter': st.filters[k] = el.value; A.render(); break;
      case 't-compact': db.prefs.compact = el.checked; A.save(); redrawUnder(el); break;
      case 't-size': db.prefs.pageSize = +el.value; A.save(); A.render(); break;
      case 't-row': st.sel[k] = el.checked; A.render(); break;
      case 't-all':
        var boxes = document.querySelectorAll('[data-act="t-row"][data-table="' + t + '"]');
        for (var i = 0; i < boxes.length; i++) st.sel[boxes[i].getAttribute('data-key')] = el.checked;
        A.render(); break;
      case 'proc-task':
        var p = A.find(db.processes, el.getAttribute('data-id')); if (!p) break;
        p.done = p.done || {}; p.done[k] = el.checked; A.save(); A.render(); break;
      case 'adv-ctype': UI.adv.ctype = el.value; A.render(); break;
      case 'adv-layout': UI.adv.layout = el.value; if (el.value) UI.adv.tab = 'asset'; A.render(); break;
      case 'demo-check': el.checked = false; A.demo(el.getAttribute('data-what')); break;
      default: if (A.extraChange) A.extraChange(act, el);
    }
  }
  function onInput(e) {
    var el = e.target;
    if (el.id === 'hq') { UI.search.q = el.value; openSearch(); return; }
    var act = el.getAttribute && el.getAttribute('data-act');
    var bad = el.getAttribute('aria-invalid') && el.closest('form'); if (bad) A.clearErrors(el.closest('.field') || bad);
    if (act === 'menu-filter') { narrow(el); return; }
    if (act === 'cat-find') { sift(el.value); return; }
    if (act === 'side-find') { A.sideFind(el.value); return; }
    if (act === 't-search') { A.tstate(el.getAttribute('data-table')).q = el.value; A.render(); }
    else if (act === 'adv-q') { UI.adv.q = el.value; UI.adv.picked = false; A.render(); }
    else if (act && A.extraInput) A.extraInput(act, el);
  }
  function onSubmit(e) {
    var f = e.target; e.preventDefault();
    if (f.id === 'modal-form') A.submitModal(f);
    else if (f.id === 'login-pass') {
      var pass = document.getElementById('login-password');
      A.loginEmail = document.getElementById('login-mail').value; A.loginKeep = document.getElementById('login-keep').checked;
      if (A.remote) {
        navigated = true; A.submitLogin(pass ? pass.value : ''); /* app-account.js */
        return;
      }
      A.setSignedIn(true); A.log('signed in', A.db.user.name); navigated = true; location.hash = '#/dashboard';
    }
    else if (A.extraSubmit) A.extraSubmit(f);
  }
  function onKey(e) {
    var ae = document.activeElement, typing = ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName), modal = document.getElementById('modal-form');
    if (menuKey(e)) return;
    if (e.key === 'Escape') {
      if (modal) { A.leaveModal(); return; }
      var openMenu = document.querySelector('[data-menu][aria-expanded="true"]'); closeMenus(); closeSearch(); if (openMenu) openMenu.focus(); return;
    }
    if (ae && ae.id === 'hq') {
      if (e.key === 'ArrowDown') { e.preventDefault(); moveSearch(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); moveSearch(-1); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        var cur = document.querySelector('#hpanel .menu__item.is-active');
        if (cur) { cur.click(); closeSearch(); }
        else if (UI.search.q.trim()) { advanced(UI.search.scope); closeSearch(); if (/^#\/search/.test(location.hash)) A.render(); else location.hash = '#/search'; }
      }
      return;
    }
    if (modal || !A.signedIn()) return;
    if (e.key === '/' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); shortcuts(); return; }
    if (typing) return;
    if (e.key === '/') { e.preventDefault(); var q = document.getElementById('side-q'); if (!q || !q.offsetParent) q = document.getElementById('hq'); if (q) q.focus(); }
    else if (e.key === 'A' && e.shiftKey && A.aide && A.db.assistant) { e.preventDefault(); A.aide.toggle(); }
    else if (e.key === 'C' && e.shiftKey && CUR && CUR.type === 'password') { var cp = document.querySelector('.titlebar [data-act="copy-secret"]'); if (cp) { e.preventDefault(); cp.click(); } }
    else if (e.key === 'F' && e.shiftKey && CUR) { e.preventDefault(); favorite(CUR.type, CUR.id); }
  }
  function onFocusIn(e) { var p; if (e.target.id === 'hq') openSearch(); else if ((p = panel()) && !p.hidden && !e.target.closest('.header__search')) closeSearch(); }

  /* Opened as plain files: the sample records take the place of a server. */
  function sample(then) {
    var files = ['data.js', 'data-more.js']; (function next() { var f = files.shift(); if (!f) return then(); var s = document.createElement('script'); s.src = 'assets/' + f; s.onload = next; document.head.appendChild(s); })();
  }

  /* ---------- start ---------- */
  document.addEventListener('DOMContentLoaded', function () {
    root = document.getElementById('app');
    A.load();
    var stored = null; try { stored = JSON.parse(localStorage.getItem('docs-proto-v1') || 'null'); } catch (e) {}
    if (stored && stored.prefs) { A.db.prefs = Object.assign(A.db.prefs, stored.prefs); A.prefsOf = stored.of || 'before'; }
    Api.probe().then(function (remote) {
      A.remote = remote;
      /* The server knows whether this browser has a session; a new tab does not have to ask again. */
      var about = remote && A.loadMeta();
      if (remote) A.loadRemote().then(function (ok) { if (ok !== A.signedIn()) A.setSignedIn(ok); if (ok) A.onIdleStart(); A.render(); return about; }).then(function () { if (!A.signedIn()) A.render(); }); else sample(function () { A.load(); A.render(); });
    });
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('input', onInput);
    document.addEventListener('submit', onSubmit);
    document.addEventListener('keydown', onKey);
    document.addEventListener('focusin', onFocusIn);
    window.addEventListener('hashchange', function () { if (A.loadUpdate()) return; navigated = true; UI.sideOpen = false; A.leaveToast(); if (!A.modalDirty()) A.closeModal(); A.render(); }); /* a dialog belongs to its page; one with something entered stays */
    A.render();
  });
})();
