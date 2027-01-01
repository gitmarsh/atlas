/* The sections Admin, Global and AI with a menu that stays in place on the left. Their start page leads with what needs
   somebody. Everybody can go back to the page of cards, per section (prefs.looks); then nothing here touches the page. */
(function () {
  'use strict';
  var A = window.App, H = A.h, W = A.words, UI = A.ui, D = document, esc = A.esc, icon = A.icon, btn = H.btn, many = H.many;
  var drawn = null, typed = '', scrolls = {};
  function on(key) { return ((A.db.prefs.looks || {})[key] || 'menu') === 'menu'; }
  function num(n) { return n.toLocaleString('en-US'); }
  function first(list) { return H.names(list.filter(function (x, i) { return list.indexOf(x) === i; }).map(function (x) { return { name: x }; })); }
  /* A button that opens a page with its table filtered. */
  A.overGo = function (label, href, table, col, value) { return [label, 'over-go', 'data-href="' + href + '" data-table="' + table + '" data-key="' + col + '" data-value="' + esc(value) + '"']; };

  /* ================= Admin ================= */
  /* What people type for a setting that its name and text do not say. */
  var ALSO = { integrations: 'sync', export: 'backup', security: 'sign-in single sign-on two-factor', email: 'mail server smtp', users: 'people invite sign-in' };
  function adminMenu(at) {
    var todo = H.admin.todo(), wants = {}, order = ['integrations', 'email', 'ai'];
    todo.forEach(function (t) { wants[t.at] = (wants[t.at] || 0) + t.n; });
    var item = function (x) { return { key: x[0], name: x[0] === 'integrations' ? 'Connections' : x[1], icon: x[2], href: '#/admin/' + x[0], n: H.admin.count(x[0]), wants: wants[x[0]], also: x[1] + ' ' + W(x[3]) + ' ' + (ALSO[x[0]] || '') }; };
    return { name: 'Admin', find: 'Find a setting', none: 'No setting matches that.', at: at || '', groups: H.ADMIN.map(function (g, n) {
      var l = H.built(g[1]).map(item); if (n) return [g[0], l];
      l.sort(function (a, b) { return (order.indexOf(a.key) + 9) % 9 - (order.indexOf(b.key) + 9) % 9; });
      return ['', [overview('#/admin', todo)].concat(l)];
    }) };
  }
  function state(i) {
    if (i.id && A.syncing && A.syncing(i.id)) return [0, '', 'Running'];
    return i.error ? [0, 'wants', diamond() + 'Failed'] : i.status === 'paused' ? [2, '', 'Paused'] : i.next ? [3, 'ok', 'On'] : [1, '', 'By hand'];
  }
  function adminOver() {
    H.admin.load();
    var runs = (A.db.integrations || []).map(function (i) { return { i: i, s: state(i) }; }).sort(function (a, b) { return a.s[0] - b.s[0] || a.i.name.localeCompare(b.i.name); }), failed = runs.filter(function (r) { return r.i.error; }).length, shown = runs.length > 12 ? 11 : 12;
    var log = (A.db.activity || []).filter(function (e) { return !/^signed (in|out)/.test(e.action); }).slice(0, 8);
    return over({ rows: H.admin.todo(), wait: !H.admin.ready(), checked: H.admin.all() ? 'Connections, backups, email and sign-in were checked.' : '',
      side: card('Connections', H.link('#/admin/integrations', runs.length ? 'Manage' : 'Connect one'), runs.length ? many(runs.length, 'connection') + (failed ? ', ' + failed + ' failed' : '') : 'Connect the tools you already use.',
        runs.slice(0, shown).map(function (r) { return [H.mark(r.i), esc(r.i.name), '<span class="' + r.s[1] + '">' + r.s[2] + '</span>']; }), runs.length > shown ? 'and ' + (runs.length - shown) + ' more' : ''),
      after: lately('Latest activity', H.link('#/admin/activity-logs', 'View all'), log.map(function (e) { return [esc(e.who + ' ' + e.action) + (e.title && e.title !== e.who ? ' <strong>' + esc(e.title) + '</strong>' : ''), A.remote ? A.ago(e.at) : '']; })) });
  }

  /* ================= Global ================= */
  function live(cid) { var c = cid && A.company(cid); return !cid || c && !c.archived; }
  function dated() { return A.db.expirations.map(function (e) { var a = H.expOf(e); return a && live(a.company) ? { e: e, a: a, days: A.daysUntil(e.date) } : null; }).filter(Boolean).sort(function (a, b) { return a.days - b.days; }); }
  function globalTodo() {
    var db = A.db, out = [], known = {}, has = {}, client = function (r) { var c = A.company(r.company); return c ? c.name : ''; };
    var add = function (at, pic, title, more, act, n) { out.push({ at: at, mark: icon(pic), title: title, more: more, act: act, n: n || 1 }); };
    var bad = db.websites.filter(function (w) { var s = H.answer(w); return live(w.company) && (s === 'down' || typeof s === 'number'); }), some = bad.length > 4 ? 3 : 4;
    bad.slice(0, some).forEach(function (w) { var s = H.answer(w); add('websites', 'c:websites', w.name + (s === 'down' ? ' is down' : ' answers with error ' + s), [client(w), s === 'down' ? w.status : ''].filter(Boolean).join(' · '), ['Open', '#/websites/' + w.id]); });
    if (bad.length > some) add('websites', 'c:websites', many(bad.length - some, 'more website') + ' with problems', first(bad.slice(some).map(function (w) { return w.name; })), ['See websites', '#/global/websites'], bad.length - some);
    var all = dated(), late = all.filter(function (x) { return x.days < 0; }), soon = all.filter(function (x) { return x.days >= 0 && x.days <= 30; }), name = function (x) { return x.a.name; };
    if (late.length) add('expirations', 'c:expirations', many(late.length, 'thing has', 'things have') + ' expired', first(late.slice().reverse().map(name)), ['Review expired', '#/global/expirations'], late.length);
    if (soon.length) add('expirations', 'c:expirations', many(soon.length, 'thing expires', 'things expire') + ' within 30 days', first(soon.map(name)), ['See dates', '#/global/expirations'], soon.length);
    var flags = db.flags.map(function (f) { return A.info(f.type, f.record); }).filter(Boolean);
    if (flags.length) add('flag-review', 'c:flag-review', many(flags.length, 'flag is', 'flags are') + ' waiting for review', first(flags.map(function (i) { return i.name; })), ['Review flags', '#/global/flag-review'], flags.length);
    [db.assets, db.passwords, db.articles, db.networks, db.websites, db.processes].forEach(function (l) { l.forEach(function (r) { has[r.company] = 1; }); });
    /* Somebody who may not see every password cannot tell an empty client from one with only passwords. */
    var bare = A.remote && db.passwordAccess !== 'all' ? [] : db.companies.filter(function (c) { return !c.archived && !has[c.id]; });
    if (bare.length) add('documentation-quality', 'c:documentation-quality', W(many(bare.length, 'client has', 'clients have')) + ' nothing documented yet', first(bare.map(function (c) { return c.name; })), bare.length === 1 ? [W('Open client'), '#/c/' + bare[0].id] : ['See which', '#/global/documentation-quality'], bare.length);
    H.said(H.built(H.GLOBAL_TOOLS).concat(H.GLOBAL_CORE)).forEach(function (x) { known[x[0]] = 1; }); /* without the parts that are turned off */
    return out.filter(function (t) { return known[t.at]; });
  }
  function globalMenu(at, sub) {
    var db = A.db, todo = globalTodo(), wants = {}; todo.forEach(function (t) { wants[t.at] = (wants[t.at] || 0) + t.n; });
    var cnt = { networks: db.networks.length, racks: db.racks.length, websites: db.websites.length, scripts: (db.scripts || []).length, expirations: db.expirations.length };
    if (!A.remote || db.passwordAccess === 'all' || db.passwordAccess.length) cnt.passwords = db.passwords.length;
    var item = function (x) { return { key: x[0], name: x[1], icon: x[2], href: '#/global/' + x[0], n: cnt[x[0]], wants: wants[x[0]], also: x[3] }; };
    var order = ['Security', 'Devices', 'Business', 'Services', 'Network'], groups = A.layoutGroups().slice().sort(function (a, b) { return (order.indexOf(a[0]) + 99) % 99 - (order.indexOf(b[0]) + 99) % 99; });
    return { name: 'Global', find: 'Find a category', none: 'No category matches that.', at: at === 'l' ? 'l:' + sub : at || '', groups: [['', [overview('#/global', todo)].concat(H.said(H.GLOBAL_CORE).map(item))], ['Documentation tools', H.said(H.built(H.GLOBAL_TOOLS)).map(item)]].concat(groups.map(function (g) {
      return [g[0], g[1].map(function (l) { return { key: 'l:' + l.id, name: l.name, icon: l.icon, href: '#/global/l/' + l.id, n: H.assetsIn(l.id).length, also: l.desc || '' }; })];
    })) };
  }
  function globalOver() {
    var next = dated().filter(function (x) { return x.days >= 0; }), near = next.filter(function (x) { return x.days <= 90; }).length;
    var log = (A.db.activity || []).filter(function (e) { return e.type && A.info(e.type, e.id); }).slice(0, 8);
    return over({ rows: globalTodo(), checked: W('Websites, dates and flags were checked, across all clients.'),
      side: card('Expiring next', next.length ? H.link('#/global/expirations', 'View all') : '', next.length ? (near ? many(near, 'date') + ' in the next 90 days' : 'Nothing in the next 90 days') : 'Nothing with a date ahead.',
        next.slice(0, 8).map(function (x) { var l = !x.e.website && A.layout(x.a.layout), c = A.company(x.a.company); return [icon(l ? l.icon : 'c:websites'), '<a href="' + H.expHref(x.e) + '">' + esc(x.a.name) + '</a><small>' + esc([c && c.name, x.e.type].filter(Boolean).join(' · ')) + '</small>', A.daysHtml(x.e.date)]; })),
      after: lately('Latest activity', A.isAdmin() ? H.link('#/admin/activity-logs', 'View all') : '', log.map(function (e) { return [esc(e.who + ' ' + e.action) + ' ' + H.link(A.info(e.type, e.id).href, e.title), A.remote ? A.ago(e.at) : '']; })) });
  }

  /* ================= AI ================= */
  function aiMenu(at) {
    var s = A.aiSection(at), wants = {}, more = [{ key: 'scripts', name: 'Scripts', icon: 'c:scripts', href: '#/global/scripts', n: (A.db.scripts || []).length }];
    s.todo.forEach(function (t) { wants[t.at] = (wants[t.at] || 0) + t.n; });
    if (A.isAdmin()) more.push({ key: 'settings', name: 'AI Settings', icon: 'c:ai-settings', href: '#/admin/ai', also: 'assistant provider' });
    return { name: 'AI Library', find: 'Find a part', none: 'No part matches that.', at: s.at, groups: [['', [overview('#/ai', s.todo)].concat(s.kinds.map(function (k) { k.wants = wants[k.key]; return k; }))], ['Elsewhere in Atlas', more]] };
  }
  function aiOver() {
    var s = A.aiSection();
    /* Nothing in it yet: the list says what to begin with. */
    var begin = s.late.length ? [] : s.kinds.filter(function (k) { return ['agent', 'prompt', 'skill', 'connection'].indexOf(k.key) >= 0; }).map(function (k) { return { mark: icon(k.icon), title: k.name, more: W(k.also), act: ['New ' + k.one.toLowerCase(), 'ai-make', 'data-kind="' + k.key + '" data-company=""'] }; });
    return over({ rows: s.todo, begin: begin, title: s.late.length ? '' : 'The library is empty', checked: s.late.length ? 'Secrets, keys and descriptions were checked.' : W('Agents, prompts, skills and what they are made of: shared by the team, given to clients, and ready to download.'),
      side: '<section class="card over__card"><header><h2>Add to the library</h2></header><p class="muted">Import SKILL.md folders, plugins, agent files, .mcp.json, or a repository as a ZIP file.</p><div class="btn-group">' + s.add + '</div></section>',
      after: (s.late.length ? lately('Changed last', '', s.late.map(function (x) { return [icon(x.icon, 'icon--sm') + H.link(x.href, x.name) + ' ' + esc(x.sub), A.ago(x.at)]; })) : '') + s.old });
  }

  /* ================= what they share ================= */
  var SECTIONS = { admin: [adminMenu, adminOver, '#/admin'], global: [globalMenu, globalOver, '#/global'], ai: [aiMenu, aiOver, '#/ai'] };
  function overview(href, todo) { return { key: '', name: 'Overview', icon: 'grid', href: href, wants: todo.length, always: true }; }
  function diamond() { return '<i class="gem" aria-hidden="true"></i>'; }
  function card(title, tool, sub, rows, more) {
    return '<section class="card over__card"><header><h2>' + esc(title) + '</h2>' + tool + '</header><p class="muted">' + esc(sub) + '</p>' + (rows.length ? '<ul>' + rows.map(function (r) { return '<li>' + r[0] + '<span>' + r[1] + '</span><span>' + r[2] + '</span></li>'; }).join('') + '</ul>' : '') + (more ? '<p class="muted">' + esc(more) + '</p>' : '') + '</section>';
  }
  function lately(title, tool, rows) {
    return '<section class="over__log"><header><h2>' + esc(title) + '</h2>' + tool + '</header>' + (rows.length ? '<ul>' + rows.map(function (r) { return '<li><span>' + r[0] + '</span><small>' + esc(r[1]) + '</small></li>'; }).join('') + '</ul>' : '<p class="muted">Nothing yet.</p>') + '</section>';
  }
  /* The button of a row: words, then an address or the name of an action with its attributes, then the connection it runs. */
  function act(a, lead) {
    var cls = lead ? 'btn--primary' : '', busy = a[3] && A.syncing && A.syncing(a[3]);
    if (a[1].charAt(0) === '#') return '<a class="btn ' + cls + '" href="' + esc(a[1]) + '">' + esc(a[0]) + '</a>';
    return btn(busy ? 'Running…' : a[0], a[1], (a[2] || '') + (busy ? ' disabled' : ''), '', cls);
  }
  function over(o) {
    var n = o.rows.length, shown = n ? o.rows : o.begin || [];
    return '<div class="page over"><header class="over__head"><h1>' + (n ? '<strong>' + n + '</strong> ' + (n === 1 ? 'thing needs' : 'things need') + ' attention' : o.wait ? 'Checking…' : esc(o.title || 'Nothing needs attention')) + '</h1><p>' + esc(n ? 'Most serious first. ' + (n === 1 ? 'It leaves' : 'Each one leaves') + ' the list once it’s fixed.' : o.wait ? '' : o.checked) + '</p></header>' +
      '<div class="over__in' + (shown.length ? '' : ' is-calm') + '">' + (shown.length ? '<ul class="todo">' + shown.map(function (t, i) { return '<li><span class="todo__mark">' + t.mark + '</span><div><h2>' + esc(t.title) + '</h2><p title="' + esc(t.more) + '">' + esc(t.more) + '</p></div>' + act(t.act, n && !i) + '</li>'; }).join('') + '</ul>' : '') + '<aside class="over__side">' + o.side + '</aside><div class="over__after">' + o.after + '</div></div></div>';
  }
  function looks(key, words) {
    var now = on(key) ? 'menu' : 'cards';
    return '<div class="looks" role="group" aria-label="Layout">' + [['menu', 'panel', 'Menu'], ['cards', 'grid', 'Cards']].map(function (x) { return '<button type="button" data-act="look" data-key="' + key + '" data-value="' + x[0] + '" aria-pressed="' + (now === x[0]) + '"' + (words ? '' : ' aria-label="' + x[2] + '" title="Layout: ' + x[2].toLowerCase() + '"') + '>' + icon(x[1], 'icon--sm') + (words ? x[2] : '') + '</button>'; }).join('') + '</div>';
  }
  /* The end of a row in the menu: how many there are, and a diamond when something there needs somebody. */
  function note(x) {
    var plain = x.n == null ? '' : x.n ? num(x.n) : 'None';
    if (!x.wants) return plain ? '<span class="side__n">' + plain + '</span>' : '';
    var own = !x.n && (x.always || x.wants > 1);
    return '<span class="side__n' + (x.n ? '' : ' wants') + '">' + diamond() + '<span class="sr-only">Needs attention</span>' + (x.n ? '<span>' + plain + '</span>' : own ? '<span>' + num(x.wants) + '</span>' : '') + '</span>';
  }
  function list(m) {
    return m.groups.map(function (g) {
      return g[1].length ? '<section>' + (g[0] ? '<h3>' + esc(g[0]) + '</h3>' : '') + g[1].map(function (x) {
        return '<a class="side__item" href="' + x.href + '"' + (x.key === m.at ? ' aria-current="page"' : '') + ' data-find="' + esc((x.name + ' ' + (x.also || '')).toLowerCase()) + '">' + icon(x.icon) + '<span class="side__name">' + esc(x.name) + '</span>' + note(x) + '</a>';
      }).join('') + '</section>' : '';
    }).join('') + '<p class="muted side__none" hidden>' + esc(m.none) + '</p>';
  }
  /* Every page passes here on its way to the screen (A.render). */
  A.framed = function (view, p) {
    var key = p[0], s = SECTIONS[key], box = D.getElementById('side-list'), at = p[1] || ''; if (box && drawn) scrolls[drawn.key] = box.scrollTop;
    var client = view.nav === 'c' && /id="side-list" data-side="([^"]+)"/.exec(view.html);
    /* A client's menu is part of its pages (H.shell). What is typed and how far it is scrolled is kept here for it, too. */
    if (client) { var moved = !drawn || drawn.hash !== location.hash; if (moved) typed = ''; drawn = { key: 'c:' + client[1], hash: location.hash, fresh: moved }; return view; }
    if (!s || view.bare || view.nav === 'c' || key === 'admin' && !A.isAdmin() || key === 'ai' && !A.remote) { drawn = null; return view; }
    if (!on(key)) { drawn = null; if (!at) view.html = view.html.replace('<div class="page">', '<div class="page">' + looks(key, true)); return view; }
    var fresh = !drawn || drawn.hash !== location.hash; if (fresh) typed = '';
    drawn = { key: key, hash: location.hash, at: at, sub: p[2], fresh: fresh };
    var m = s[0](at, p[2]), inner = at ? view.html.replace(/^<main>/, '').replace('</main>', '') : s[1]();
    view.html = '<main class="has-side"><div class="side' + (UI.sideOpen ? ' is-open' : '') + '"><button type="button" class="side-open" data-act="side-open" aria-expanded="' + !!UI.sideOpen + '">' + icon('menu', 'icon--sm') + '<span>' + esc(m.name) + ' menu</span>' + icon('chev', 'icon--sm') + '</button>' +
      '<nav class="side__menu no-print" aria-label="' + esc(m.name) + '"><header><strong>' + esc(m.name) + '</strong>' + looks(key) + '</header><label class="side__find">' + icon('search', 'icon--sm') + '<input type="search" id="side-q" data-act="side-find" autocomplete="off" aria-label="' + esc(m.find) + '" placeholder="' + esc(m.find) + '" value="' + esc(typed) + '"><span class="kbd" aria-hidden="true">/</span></label><div class="side__list" id="side-list">' + list(m) + '</div></nav>' +
      '<div class="side__body">' + inner + '</div></div></main>';
    return view;
  };
  A.sideFind = function (text) {
    typed = text; var q = text.trim().toLowerCase(), any = false, box = D.getElementById('side-list'); if (!box) return;
    [].forEach.call(box.querySelectorAll('section'), function (g) { var some = false; [].forEach.call(g.querySelectorAll('a'), function (a) { a.hidden = !!q && a.getAttribute('data-find').indexOf(q) < 0; some = some || !a.hidden; }); g.hidden = !some; any = any || some; });
    box.querySelector('.side__none').hidden = any;
  };
  /* Only the menu anew, when a number in it came later than the page. */
  A.sideAgain = function () {
    var box = D.getElementById('side-list'), e = D.activeElement, href; if (!box || !drawn || !SECTIONS[drawn.key]) return;
    href = box.contains(e) && e.getAttribute('href'); box.innerHTML = list(SECTIONS[drawn.key][0](drawn.at, drawn.sub)); A.sideFind(typed);
    if (href) [].forEach.call(box.querySelectorAll('a'), function (a) { if (a.getAttribute('href') === href) a.focus({ preventScroll: true }); });
  };
  var after0 = A.afterRender;
  A.afterRender = function () {
    if (after0) after0.apply(this, arguments);
    var box = D.getElementById('side-list'); if (!box || !drawn) return;
    if (drawn.key === 'admin') H.admin.load();
    if (typed) { D.getElementById('side-q').value = typed; A.sideFind(typed); }
    box.scrollTop = scrolls[drawn.key] || 0;
    var now = drawn.fresh && box.querySelector('[aria-current]'); if (!now || !box.clientHeight) return;
    var a = now.getBoundingClientRect(), b = box.getBoundingClientRect(); if (a.top < b.top || a.bottom > b.bottom) box.scrollTop += a.top - b.top - b.height / 3;
  };
  D.addEventListener('keydown', function (e) {
    var box = D.getElementById('side-list'), at = D.activeElement; if (!box || !at || at.id !== 'side-q' && !box.contains(at)) return;
    var l = [].filter.call(box.querySelectorAll('a'), function (a) { return !a.hidden; }), i = l.indexOf(at);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { var to = i + (e.key === 'ArrowDown' ? 1 : -1); e.preventDefault(); if (to < 0) D.getElementById('side-q').focus(); else if (l[to]) l[to].focus(); }
    else if (e.key === 'Enter' && at.id === 'side-q' && typed.trim() && l[0]) { e.preventDefault(); l[0].click(); }
    else if (e.key === 'Escape' && at.id === 'side-q' && at.value) { e.preventDefault(); at.value = ''; A.sideFind(''); }
  });
  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    var key = el.getAttribute('data-key'), value = el.getAttribute('data-value');
    if (act === 'look') {
      A.db.prefs.looks = Object.assign({}, A.db.prefs.looks); A.db.prefs.looks[key] = value; A.save();
      if (location.hash === SECTIONS[key][2]) A.render(); else location.hash = SECTIONS[key][2];
      return;
    }
    if (act === 'over-go') { var st = A.tstate(el.getAttribute('data-table')); st.q = ''; st.page = 0; st.filters = {}; st.filters[key] = value; location.hash = el.getAttribute('data-href'); return; }
    return click0 && click0(act, el, e);
  };
})();
