/* Screens: sign-in, dashboard, clients, client workspace, records, global, knowledge base, vault, admin, search. */
(function () {
  'use strict';
  var W = window.App.words, A = window.App, esc = A.esc, icon = A.icon;
  var V = A.views = {};
  var UI = A.ui = { search: { q: '', scope: '', comp: false, museum: false, idx: -1 }, adv: { q: '', tab: 'asset', comp: false, layout: '', ctype: '' }, tabs: {}, reveal: {} };

  function link(href, text) { return '<a href="' + href + '">' + esc(text) + '</a>'; }
  function crumbs(items) {
    return '<nav aria-label="Breadcrumb"><ul class="breadcrumb">' + items.map(function (i) { return '<li>' + (i[1] ? link(i[1], i[0]) : esc(i[0])) + '</li>'; }).join('') + '</ul></nav>';
  }
  function btn(label, act, attrs, ic, cls) {
    return '<button type="button" class="btn ' + (cls || '') + '" data-act="' + act + '" ' + (attrs || '') + '>' + (ic ? icon(ic, 'icon--sm') : '') + esc(label) + '</button>';
  }
  /* A button for something only the server can do; the standalone prototype does not show it. */
  function serverBtn(label, act, attrs, ic, cls) { return A.remote ? btn(label, act, attrs, ic, cls) : ''; }
  /* Edit and delete for the record kinds app-api-d.js handles (website, network, vlan, rack, process). */
  function editButtons(kind, id, more) {
    if (A.remote && /^(website|network|rack|process)$/.test(kind)) return A.kindButtons(kind, id, more);
    var R = 'data-kind="' + kind + '" data-id="' + esc(id) + '"'; return serverBtn('Edit', 'mut-edit', R, 'edit') + serverBtn('Delete', 'mut-del', R, 'trash', 'btn--danger') + (more || ''); }
  /* Things the server version does not do are not drawn there at all. */
  function local(html) { return A.remote ? '' : html; }
  function demoBtn(label, what, ic) { return local(btn(label, 'demo', 'data-what="' + esc(what) + '"', ic)); }
  function count(n) { return '<span class="count">' + n + '</span>'; }
  function byCompany(list, cid) { return list.filter(function (r) { return r.company === cid; }); }
  function tab(group, key, label, n) {
    var cur = UI.tabs[group];
    return '<button type="button" data-act="tab" data-group="' + group + '" data-key="' + key + '" aria-pressed="' + (cur === key) + '">' + esc(label) + (n == null ? '' : count(n)) + '</button>';
  }
  function tabState(group, def) { if (!UI.tabs[group]) UI.tabs[group] = def; return UI.tabs[group]; }
  function logo(c, cls) { return A.remote ? A.logoTile(c, cls) : '<span class="logo-tile ' + (cls || '') + '">' + esc(c.name.charAt(0)) + '</span>'; }
  function show(html) { return A.remote ? A.show(html) : html; }
  /* Core tools an administrator switched off in Admin > General. */
  function off(key) { return !!(A.remote && A.db.settings && (A.db.settings.hidden || []).indexOf(key) >= 0); }
  function flagIcons(type, id) { var f = A.flagsFor(type, id); return (f.length ? A.flagPills(f) + ' ' : '') + (A.remote ? A.labelChips(type, id) : ''); }
  /* The column for both, and the filter for labels once there are any. */
  function flagCol(type) { return { key: 'flags', label: A.remote && (A.db.labels || []).length ? 'Flags and labels' : 'Flags', sort: false, html: function (r) { return flagIcons(type, r.id); } }; }
  function labelFilter(type) { return A.remote && (A.db.labels || []).length ? [{ key: 'label', label: 'Label', get: function (r) { return A.labelNames(type, r.id); } }] : []; }
  function notFound(what) { return { nav: '', title: 'Not found', html: '<div class="page"><div class="card"><div class="empty"><h2>' + esc(what) + ' not found</h2><p>' + link('#/dashboard', 'Back to the dashboard') + '</p></div></div></div>' }; }

  /* ================= header ================= */
  var NAV = [['c', 'Clients', '#/c', 'store'], ['global', 'Global', '#/global', 'globe'], ['kba', 'Knowledge Base', '#/kba', 'book'], ['ai', 'AI', '#/ai', 'sparkle'], ['vault', 'My Vault', '#/vault', 'lock'], ['admin', 'Admin', '#/admin', 'gear']];
  function recordItems(refs, emptyText) {
    var items = refs.map(function (r) { return A.info(r.type, r.id); }).filter(Boolean);
    if (!items.length) return '<p class="menu__empty">' + esc(emptyText) + '</p>';
    return items.map(function (i) {
      return '<a class="menu__item" href="' + i.href + '">' + icon(i.icon) + '<span class="grow">' + esc(i.name) + (i.companyName ? '<span class="sub">' + esc(i.companyName) + '</span>' : '') + '</span></a>';
    }).join('');
  }
  /* What a date belongs to: an asset, or a website (its domain or certificate). */
  function expOf(e) { return e.website ? A.find(A.db.websites, e.website) : A.asset(e.asset); }
  function expHref(e) { return e.website ? '#/websites/' + e.website : '#/a/' + e.asset; }
  /* What is overdue comes first: it needs somebody more than what is due next week. */
  function expiringSoon() { return A.db.expirations.filter(function (e) { return expOf(e) && A.daysUntil(e.date) <= 30; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; }); }
  V.header = function (nav) {
    var db = A.db, s = UI.search, sc = A.SCOPES.filter(function (x) { return x[0] === s.scope; })[0] || A.SCOPES[0];
    var navLinks = function () { return NAV.filter(function (n) { return (n[0] !== 'admin' || A.isAdmin()) && (n[0] !== 'ai' || A.remote) && !off(n[0]); }).map(function (n) { return '<a href="' + n[2] + '"' + (nav === n[0] ? ' aria-current="page"' : '') + '>' + esc(W(n[1])) + '</a>'; }).join(''); };
    var dark = db.prefs.theme === 'dark';
    var exp = expiringSoon().map(function (e) { var a = expOf(e); return a ? '<a class="menu__item" href="' + expHref(e) + '">' + icon('calendar') + '<span class="grow">' + esc(a.name) + '<span class="sub">' + esc(e.type) + ' · ' + A.daysHtml(e.date) + '</span></span></a>' : ''; }).join('');
    return '<header class="header">' +
      '<button type="button" class="skip" data-act="skip">Skip to the content</button><button type="button" class="tool-btn header__menu-btn" data-act="mobile-nav" aria-label="Toggle navigation">' + icon('menu') + '</button>' +
      '<a class="header__logo" href="#/dashboard" aria-label="' + esc(db.instance) + ' dashboard">' + (A.branding && A.branding.header ? '<img src="' + esc(A.branding.header) + '" alt="' + esc(db.instance) + '">' : '<img src="assets/brand/atlas-logo-dark.png" alt="Atlas" width="245" height="86">') + '</a>' +
      '<nav class="header__nav" aria-label="Sections">' + navLinks() + '</nav>' +
      '<div class="header__search" id="hsearch">' +
        '<div class="search-bar">' +
          A.menu('scope', icon(sc[2], 'icon--sm') + icon('chev', 'icon--sm'), 'class="scope-btn" aria-label="Search scope: ' + esc(W(sc[1])) + '"',
            A.SCOPES.map(function (x) { return '<button type="button" class="menu__item" data-act="scope" data-key="' + x[0] + '">' + icon(x[2]) + esc(W(x[1])) + '</button>'; }).join(''), true) +
          icon('search', 'icon--sm') +
          '<input type="search" id="hq" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="hits" aria-autocomplete="list" aria-label="Search" placeholder="Search' + (window.innerWidth < 600 ? '' : ' ' + esc(W(sc[1]).toLowerCase())) + '" value="' + esc(s.q) + '">' +
          '<span class="kbd" aria-hidden="true">/</span>' +
        '</div>' +
        '<div class="search-panel" id="hpanel" hidden></div>' +
      '</div>' +
      '<div class="header__tools">' +
        A.menu('recents', icon('clock'), 'class="tool-btn tool-btn--opt" aria-label="My Recents"', '<h3>My Recents</h3>' + recordItems(db.recents, 'Nothing viewed yet')) +
        A.menu('favs', icon('heart'), 'class="tool-btn tool-btn--opt" aria-label="My Favorites"', '<h3>My Favorites</h3>' + recordItems(db.favorites, 'No favorites yet')) +
        A.menu('exp', icon('calendar'), 'class="tool-btn tool-btn--opt" aria-label="Overdue and expiring soon"', '<h3>Overdue and expiring soon</h3>' + (exp || '<p class="menu__empty">Nothing expires in the next 30 days</p>')) +
        (!A.isAdmin() ? '' : A.menu('integ', icon('plug'), 'class="tool-btn tool-btn--opt" aria-label="Active Integrations"', '<h3>Active Integrations</h3>' +
          db.integrations.map(function (i) { return '<div class="menu__item">' + (i.provider && A.providerLogo ? A.providerLogo(i.provider, true) : '') + '<span class="grow">' + link('#/admin/integrations', i.name) + '</span><button type="button" class="btn btn--ghost btn--icon" data-act="demo" data-what="Refreshing an integration" aria-label="Refresh ' + esc(i.name) + '">' + icon('redo', 'icon--sm') + '</button></div>'; }).join('') || '<p class="menu__empty">No provider is connected</p>')) +
        (A.remote && db.assistant ? '<button type="button" class="tool-btn" data-act="aide" aria-label="Assistant" title="Assistant">' + icon('sparkle') + '</button>' : '') +
        (A.remote && db.settings.sharing !== false ? '<button type="button" class="tool-btn tool-btn--opt" data-act="note-new" aria-label="New secure note">' + icon('send') + '</button>' : '') +
        local('<button type="button" class="tool-btn tool-btn--opt" data-act="demo" data-what="Secure notes" aria-label="New secure note">' + icon('send') + '</button>' +
        '<button type="button" class="tool-btn tool-btn--opt" data-act="demo" data-what="The AI assistant" aria-label="AI assistant">' + icon('sparkle') + 'AI</button>') +
        A.menu('account', A.avatar(db.user.name), 'class="tool-btn" aria-label="Account menu"',
          '<h3>Account</h3>' +
          '<button type="button" class="menu__item" data-act="profile">' + icon('edit') + 'Edit profile</button>' + (A.remote ? '<a class="menu__item" href="#/tasks">' + icon('check') + 'My tasks</a>' : '') +
          '<button type="button" class="menu__item" data-act="theme">' + icon(dark ? 'sun' : 'moon') + (dark ? 'Enable light mode' : 'Enable dark mode') + '</button>' + '<button type="button" class="menu__item" data-act="compact" aria-pressed="' + !!db.prefs.compact + '">' + icon('menu') + '<span class="grow">Compact rows</span>' + (db.prefs.compact ? icon('check', 'icon--sm') : '') + '</button>' +
          '<div class="menu__sep"></div><h3>Support</h3>' +
          (A.remote ? '<a class="menu__item" href="#/help">' + icon('book') + 'Help</a>' : '') + '<button type="button" class="menu__item" data-act="shortcuts">' + icon('keyboard') + '<span class="grow">Shortcuts</span><span class="kbd">CTRL</span><span class="kbd">/</span></button>' +
          local('<button type="button" class="menu__item" data-act="reset">' + icon('redo') + 'Reset demo data</button>') +
          '<div class="menu__sep"></div>' +
          '<button type="button" class="menu__item" data-act="signout">' + icon('logout') + 'Sign out</button>' +
          (A.remote ? '' : '<p class="menu__foot">Prototype · data stays in this browser</p>')) +
      '</div></header>' +
      '<nav class="mobile-nav' + (UI.mobileNav ? ' is-open' : '') + '" aria-label="Sections">' + navLinks() + (UI.mobileNav ? '<div class="mobile-nav__more">' + (A.remote && db.settings.sharing !== false ? '<button type="button" class="btn" data-act="note-new">' + icon('send', 'icon--sm') + 'New secure note</button>' : '') + '<details><summary>' + icon('calendar', 'icon--sm') + 'Overdue and expiring soon</summary>' + (exp || '<p class="menu__empty">Nothing in the next 30 days</p>') + '</details><details><summary>' + icon('heart', 'icon--sm') + 'My favorites</summary>' + recordItems(db.favorites, 'No favorites yet') + '</details><details open><summary>' + icon('clock', 'icon--sm') + 'My recents</summary>' + recordItems(db.recents, 'Nothing viewed yet') + '</details></div>' : '') + '</nav>';
  };

  /* header search panel (updated in place while typing) */
  V.searchPanel = function () {
    var s = UI.search, res = A.search(s.q, { scope: s.scope }), total = 0, body = '', n = 0;
    A.bestFirst(res).forEach(function (sc) {
      var list = res[sc[0]]; total += list.length; if (!list.length) return;
      body += '<section class="search-group" role="group" aria-label="' + esc(W(sc[1])) + '"><h3>' + icon(sc[2], 'icon--sm') + esc(W(sc[1])) + ' (' + list.length + ')</h3>' + list.slice(0, 6).map(function (i) {
        var sub = [i.companyName, i.found].filter(Boolean).join(' · ');
        return '<div class="search-hit"><a class="menu__item" role="option" id="hit-' + n++ + '" href="' + i.href + '">' + icon(i.icon) + '<span class="grow">' + esc(i.name) + (sub ? '<span class="sub">' + esc(sub) + '</span>' : '') + '</span></a>' + (i.type === 'password' && i.rec.hasPassword ? A.copyButtons(i.rec) : '') + '</div>';
      }).join('') + (list.length > 6 ? '<a class="menu__item small" href="#/search" data-act="s-adv" data-key="' + sc[0] + '">All ' + list.length + ' in ' + esc(W(sc[1])) + '</a>' : '') + '</section>';
    });
    var old = A.remote && s.q.trim() && (s.museum || !total) ? A.searchMuseum(s.q) : [];
    if (old.length) body += '<section class="search-group" role="group" aria-label="Archived"><h3>' + icon('folder', 'icon--sm') + 'Archived (' + old.length + ')</h3>' + old.slice(0, 6).map(function (i) { return '<a class="menu__item" role="option" id="hit-' + n++ + '" href="' + esc(i.href) + '">' + icon(i.icon) + '<span class="grow">' + esc(i.name) + '<span class="sub">' + esc(i.companyName) + '</span></span></a>'; }).join('') + '</section>';
    total += old.length;
    var blank = !s.q.trim() ? '<div class="search-panel__blank"><p>' + W('Type a name, a serial number, an IP address or a word from a note') + '</p></div>' + recentHits() : total ? body : '<div class="search-panel__blank"><p>Nothing found for “' + esc(s.q.trim()) + '”' + (s.scope ? ' in ' + esc(W(A.SCOPES.filter(function (x) { return x[0] === s.scope; })[0][1])) : '') + '</p>' + (s.scope ? '<button type="button" class="btn" data-act="scope" data-key="">Search everything</button>' : '') + '</div>';
    return '<div class="search-panel__top"><span class="small" role="status">' + (s.q.trim() ? total + (total === 1 ? ' result' : ' results') : 'Search') + '</span>' +
      '<span class="btn-group"><button type="button" class="chip" data-act="s-chip" data-key="museum" aria-pressed="' + s.museum + '">Archived too</button><a class="small" href="#/search" data-act="s-adv">Advanced search</a></span></div>' +
      '<div class="search-panel__body" id="hits" role="listbox" aria-label="Results">' + blank + '</div>' +
      '<div class="search-panel__foot"><span><span class="kbd">↑↓</span> Navigate</span><span><span class="kbd">↵</span> Select</span><span><span class="kbd">Esc</span> Close</span></div>';
  };
  /* Before anything is typed: where somebody was last, which is where they mostly want to go. */
  function recentHits() { var l = A.db.recents.slice(0, 6).map(function (x) { return A.info(x.type, x.id); }).filter(Boolean); return l.length ? '<section class="search-group"><h3>' + icon('clock', 'icon--sm') + 'Recent</h3>' + l.map(function (i, k) { return '<div class="search-hit"><a class="menu__item" role="option" id="hit-' + k + '" href="' + i.href + '">' + icon(i.icon) + '<span class="grow">' + esc(i.name) + (i.companyName ? '<span class="sub">' + esc(i.companyName) + '</span>' : '') + '</span></a>' + (i.type === 'password' && i.rec.hasPassword ? A.copyButtons(i.rec) : '') + '</div>'; }).join('') + '</section>' : ''; }
  /* User name and password to the clipboard, without opening the record. */
  A.copyButtons = function (p) {
    return '<span class="copies">' + (p.username ? '<button type="button" class="btn btn--ghost btn--icon" data-act="copy" data-text="' + esc(p.username) + '" aria-label="Copy the user name of ' + esc(p.name) + '">' + icon('user', 'icon--sm') + '</button>' : '') +
      (A.remote && p.hasPassword ? '<button type="button" class="btn btn--ghost btn--icon" data-act="copy-secret" data-kind="password" data-id="' + esc(p.id) + '" aria-label="Copy the password of ' + esc(p.name) + '">' + icon('key', 'icon--sm') + '</button>' : '') + '</span>';
  };

  /* ================= sign-in ================= */
  V.login = function (step) {
    var db = A.db, pass = step === 'password', sub = pass && A.loginEmail ? A.loginEmail : 'Please sign in to continue', body;
    if (pass) {
      body = '<form id="login-pass"><label class="field"><span>Password</span><input type="password" id="login-password" autocomplete="current-password" required autofocus></label>' +
        '<button type="submit" class="btn btn--primary btn--block">Sign In</button><div class="auth__links"><a href="#/login">← Back</a></div>' +
        '<p class="note">' + (A.remote ? A.forgot ? '<a href="#/login/forgot">Forgot your password?</a>' : 'Forgot your password? Ask an administrator to set a new one.' : '<strong>Prototype.</strong> Nothing you type is checked, sent or stored. Any password opens the dashboard.') + '</p></form>';
    } else {
      body = '<form id="login-email"><label class="field"><span>Email</span><input type="email" id="login-mail" autocomplete="username" required autofocus></label>' +
        '<button type="submit" class="btn btn--primary btn--block">Next</button>' +
        (A.remote ? '' : '<p class="note"><strong>Prototype.</strong> No real sign-in happens here. Any email continues to the password step.</p>') + '</form>';
    }
    return { bare: true, title: 'Sign in to your account', html: '<main class="auth"><div class="auth__card"><div class="auth__brand">' + (A.branding && A.branding.signin ? '<img src="' + esc(A.branding.signin) + '" alt="' + esc(db.instance) + '">' : '<img src="assets/brand/atlas-login-logo.webp" width="640" height="280" alt="Atlas by Ariat Systems">') + '</div><h1>Welcome Back</h1><p class="auth__sub">' + esc(sub) + '</p>' + body +
      '<p class="auth__foot">© ' + new Date().getFullYear() + ' ' + esc(db.instance) + '</p></div></main>' };
  };

  /* ================= dashboard ================= */
  function activityItems(list) {
    return list.map(function (e) {
      var i = e.type ? A.info(e.type, e.id) : null;
      return { lead: A.avatar(e.who, 'avatar--sm'), title: e.title, sub: e.who + ' ' + e.action + ' ' + A.ago(e.at), href: i ? i.href : null };
    });
  }
  /* Runs with subtasks left, newest first. */
  function openRuns() {
    return (A.db.runs || []).map(function (r) {
      var p = A.find(A.db.processes, r.process), total = p ? (p.tasks || []).reduce(function (n, t) { return n + (t.subs || []).length; }, 0) : 0;
      var done = Object.keys(r.done || {}).filter(function (k) { return r.done[k]; }).length, c = p && A.company(p.company);
      return total && done < total ? { icon: 'play', title: p.name, sub: (c ? c.name + ' · ' : '') + done + ' of ' + total + ' done · started ' + A.ago(r.started), href: '#/processes/' + p.id } : null;
    }).filter(Boolean).slice(0, 8);
  }
  function qualityChart(counts) {
    var max = Math.max(1, Math.max.apply(null, counts)), x0 = 40, w = 510, bw = w / 5, top = 40, base = 240;
    var bars = counts.map(function (n, i) {
      var h = (n / max) * (base - top);
      return (n ? '<rect class="bar" x="' + (x0 + i * bw + 12) + '" y="' + (base - h) + '" width="' + (bw - 24) + '" height="' + h + '"/>' : '') +
        '<text x="' + (x0 + i * bw + bw / 2) + '" y="260" text-anchor="middle">' + (i + 1) + ' star</text>';
    }).join('');
    return W('<svg class="chart" viewBox="0 0 560 280" role="img" aria-label="Number of clients per documentation rating: ') + counts.map(function (n, i) { return (i + 1) + ' star ' + n; }).join(', ') + '">' +
      W('<rect x="212" y="8" width="40" height="12" class="bar"/><text x="258" y="19">Number of clients</text>') +
      '<line class="grid-line" x1="40" y1="40" x2="550" y2="40"/><line class="grid-line" x1="40" y1="240" x2="550" y2="240"/>' +
      '<text x="32" y="44" text-anchor="end">' + max + '</text><text x="32" y="244" text-anchor="end">0</text>' + bars + '</svg>';
  }
  V.dashboard = function () {
    var db = A.db;
    var favs = db.favorites.map(function (r) { return A.info(r.type, r.id); }).filter(Boolean).map(function (i) { return { icon: i.icon, title: i.name, sub: i.companyName, href: i.href }; });
    var flagged = db.flags.map(function (f) {
      var i = A.info(f.type, f.record), t = A.flagType(f.flag); if (!i) return null;
      return { lead: '<span class="flag-dot flag-dot--' + t.color + '">' + icon('flag', 'icon--sm') + '</span>', title: i.name, sub: (i.companyName || i.name) + ' · ' + t.name, href: i.href };
    }).filter(Boolean);
    var exp = expiringSoon().map(function (e) { var a = expOf(e); return a ? { icon: 'calendar', title: a.name, subHtml: esc(e.type) + ' · ' + A.daysHtml(e.date), href: expHref(e) } : null; }).filter(Boolean);
    var active = db.companies.filter(function (c) { return !c.archived; });
    var stat = function (n, l) { return '<section><span class="n">' + n + '</span><span class="l">' + l + '</span></section>'; };
    var html = '<div class="page' + (A.branding && A.branding.dashboard ? ' page--photo' : '') + '"' + (A.branding && A.branding.dashboard ? ' style="--photo:url(' + esc(A.branding.dashboard) + ')"' : '') + '>' +
      '<div class="hello"><div class="hello__who">' + A.avatar(db.user.name) + '<h1>Hi, ' + esc(db.user.first) + '</h1></div>' +
      '<div class="btn-group">' + btn('Edit Profile', 'profile', '', 'edit') + btn('Customize Dashboard', 'dash-custom', '', 'gear') + '</div></div>' +
      '<div class="grid">' +
      A.block('calendar', 'Overdue and Expiring Soon', A.rowList(exp, 'Nothing is overdue or expires in the next 30 days'), link('#/global/expirations', 'View all')) +
      A.block('flag', 'Recently Flagged', A.rowList(flagged, 'Nothing is flagged'), link('#/global/flag-review', 'View all')) +
      A.block('check', 'My Tasks', A.rowList(A.remote ? A.myTasks().slice(0, 8) : [], 'You’re all caught up'), A.remote ? link('#/tasks', 'View all') : '') +
      A.block('clock', 'My Recents', A.rowList(db.recents.slice(0, 8).map(function (r) { return A.info(r.type, r.id); }).filter(Boolean).map(function (i) { return { icon: i.icon, title: i.name, sub: i.companyName || i.kind, href: i.href }; }), 'Nothing opened yet')) +
      A.block('heart', 'My Favorites', A.rowList(favs, W('Mark clients, passwords and other records as favorites, in the ⋯ menu of each, to have them here'))) +
      A.block('eye', 'Activity Feed', A.rowList(activityItems(db.activity.slice(0, 8)), 'Nothing has happened yet'), A.isAdmin() ? link('#/admin/activity-logs', 'View all') : '') +
      A.block('chart', 'Stats', '<div class="stats">' + stat(active.length, W('Active Clients')) + stat(db.articles.filter(function (a) { return !a.archived; }).length, 'Active Articles') +
        stat(db.assets.length, 'Active Assets') + stat(db.websites.length, 'Active Websites') + (A.remote ? '' : stat(0, 'Active Portal Members')) + '</div>') +
      (A.remote ? A.db.standards && A.db.standards.rules.length ? A.block('star', 'Documentation Quality', qualityChart(active.reduce(function (n, c) { n[A.quality(c).stars - 1]++; return n; }, [0, 0, 0, 0, 0])), link('#/global/documentation-quality', 'View all')) : '' : A.block('star', 'Documentation Quality', qualityChart([0, 0, 0, 0, active.length]))) +
      A.block('sync', 'Integrations', A.rowList(db.integrations.map(function (i) { return { icon: i.error ? 'alert' : 'check', title: i.name, sub: i.error ? 'Last run failed' : i.status === 'paused' ? 'Paused' : i.next ? 'Next run ' + (A.remote ? A.date(i.next, true) : i.next) : A.remote ? 'Runs by hand or not set up yet' : '' }; }), 'No provider is connected'), A.isAdmin() ? link('#/admin/integrations', 'View all') : '') +
      (A.remote && !A.db.settings.pwnedCheck ? '' : A.block('alert', 'Pwned Passwords', A.rowList(db.passwords.filter(function (p) { return p.pwned > 0; }).map(function (p) { return { icon: 'alert', title: p.name, sub: 'Seen in leaks ' + p.pwned.toLocaleString() + ' times', href: '#/passwords/' + p.id }; }), 'None was found in known leaks'), link('#/global/passwords', 'View all'))) +
      A.block('play', 'In Progress Runs', A.rowList(openRuns(), 'No process is running')) +
      '</div></div>';
    return { nav: '', title: 'Dashboard', html: html };
  };

  /* ================= sidebars / shells ================= */
  function shell(sidebar, main) {
    var hid = A.db.prefs.sidebarHidden;
    return '<div class="shell' + (hid ? ' is-collapsed' : '') + (UI.sideOpen ? ' is-open' : '') + '"><button type="button" class="side-open" data-act="side-open" aria-expanded="' + !!UI.sideOpen + '">' + icon('menu', 'icon--sm') + '<span>Menu</span>' + icon('chev', 'icon--sm') + '</button>' + sidebar + '<main class="shell__main">' + main + '</main></div>' +
      '<button type="button" class="btn btn--icon pane-toggle" data-act="side-toggle" aria-label="' + (hid ? 'Show' : 'Hide') + ' sidebar" aria-expanded="' + !hid + '">' + icon(hid ? 'right' : 'left', 'icon--sm') + '</button>';
  }
  function sideGroup(key, title, items) {
    var open = !A.db.prefs.collapsed[key];
    return '<button type="button" class="sidebar__group-btn" data-act="side-group" data-key="' + key + '" aria-expanded="' + open + '">' + icon('chev', 'icon--sm') + esc(title) + '</button>' +
      (open ? '<div>' + items.join('') + '</div>' : '');
  }
  function sideItem(o) {
    return '<div class="sidebar__item' + (o.current ? ' is-current' : '') + '"><a class="sidebar__link" href="' + o.href + '"' + (o.current ? ' aria-current="page"' : '') + '>' + icon(o.icon, 'icon--sm') +
      '<span class="name">' + esc(o.name) + '</span>' + (o.locked ? '<span class="count" title="You have no access">' + icon('lock', 'icon--sm') + '<span class="sr-only">No access</span></span>' : o.count == null ? '' : count(o.count)) + '</a>' +
      (o.quick ? '<button type="button" class="sidebar__quick btn--ghost" style="border:0;background:none;cursor:pointer" ' + o.quick + ' aria-label="New in ' + esc(o.name) + '">' + icon('plus', 'icon--sm') + '</button>' : '') + '</div>';
  }
  /* The kinds of asset by group, so that thirty of them are not one long list. */
  A.layoutGroups = function () {
    var order = ['Devices', 'Network', 'Services', 'Security', 'Business'], by = {};
    A.db.layouts.forEach(function (l) { var k = l.category || 'Other assets'; (by[k] = by[k] || []).push(l); });
    return Object.keys(by).sort(function (a, b) { var x = order.indexOf(a), y = order.indexOf(b); return (a === 'Other assets') - (b === 'Other assets') || (x < 0 ? 99 : x) - (y < 0 ? 99 : y) || a.localeCompare(b); }).map(function (k) { return [k, by[k]]; });
  };
  function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-'); }
  /* A menu with a field that narrows it down (app-main.js does the narrowing). */
  function filterBox(label) { return '<label class="menu__filter">' + icon('search', 'icon--sm') + '<span class="sr-only">' + esc(label) + '</span><input type="search" data-act="menu-filter" placeholder="' + esc(label) + '" autocomplete="off"></label>'; }
  function clientSidebar(c, cur) {
    var db = A.db, cid = c.id, base = '#/c/' + cid, all = !!db.prefs.showEmpty;
    var n = function (list) { return byCompany(list, cid).length; }, may = A.canUsePasswords(cid);
    var core = [
      { key: 'home', name: 'Home', icon: 'glo:home', href: base },
      { key: 'passwords', name: 'Passwords', icon: 'glo:passwords', href: base + '/passwords', count: may ? n(db.passwords) : null, locked: !may, quick: may ? 'data-act="new-password" data-company="' + cid + '"' : '' },
      { key: 'processes', name: 'Processes', icon: 'glo:process-completion', href: base + '/processes', count: n(db.processes) },
      { key: 'kb', name: 'Knowledge Base', icon: 'glo:knowledge-base', href: base + '/kb', count: n(db.articles.filter(function (a) { return !a.archived; })), quick: 'data-act="new-article" data-company="' + cid + '"' },
      { key: 'photos', name: 'Photos', icon: 'glo:photos', href: base + '/photos', count: n(db.photos) },
      { key: 'networks', name: 'Networks', icon: 'glo:networks', href: base + '/networks', count: n(db.networks) },
      { key: 'racks', name: 'Racks', icon: 'glo:racks', href: base + '/racks', count: n(db.racks) },
      { key: 'websites', name: 'Websites', icon: 'glo:websites', href: base + '/websites', count: n(db.websites), quick: 'data-act="new-website" data-company="' + cid + '"' },
      { key: 'scripts', name: 'Scripts', icon: 'glo:scripts', href: base + '/scripts', count: n(db.scripts || []), quick: 'data-act="scr-new" data-company="' + cid + '"' },
      { key: 'ai', name: 'AI', icon: 'glo:ai', href: base + '/ai', count: n(db.ai || []) },
      { key: 'expirations', name: 'Expirations', icon: 'glo:expirations', href: base + '/expirations' }
    ].filter(function (x) { return !off(x.key) && (A.remote || (x.key !== 'scripts' && x.key !== 'ai')); });
    var used = {}, hidden = 0; db.assets.forEach(function (a) { if (a.company === cid) used[a.layout] = (used[a.layout] || 0) + 1; }); used['network-devices'] = assetsIn('network-devices', cid).length;
    var item = function (o) { o.current = o.key === cur; return sideItem(o); };
    var groups = A.layoutGroups().map(function (gr) {
      var list = gr[1].filter(function (l) { var on = all || used[l.id] || cur === 'l:' + l.id; if (!on) hidden++; return on; });
      return list.length ? sideGroup('c-' + slug(gr[0]), gr[0], list.map(function (l) { return item({ key: 'l:' + l.id, name: l.name, icon: l.icon, href: base + '/l/' + l.id, count: used[l.id] || 0, quick: 'data-act="new-asset" data-company="' + cid + '" data-layout="' + l.id + '"' }); })) : '';
    }).join('');
    var pick = filterBox('Find a kind of asset') + A.layoutGroups().map(function (gr) { return '<div class="menu__part"><h3>' + esc(gr[0]) + '</h3>' + gr[1].map(function (l) { return '<button type="button" class="menu__item" data-act="new-asset" data-company="' + cid + '" data-layout="' + l.id + '">' + icon(l.icon, 'icon--sm') + '<span class="grow">' + esc(l.name) + '</span></button>'; }).join('') + '</div>'; }).join('');
    var others = db.companies.filter(function (x) { return !x.archived && x.id !== cid; }), late = []; db.recents.forEach(function (x) { var i = A.info(x.type, x.id), y = i && A.company(x.type === 'company' ? x.id : i.rec.company); if (y && others.indexOf(y) >= 0 && late.indexOf(y) < 0 && late.length < 5) late.push(y); });
    var one = function (x) { return '<a class="menu__item" href="#/c/' + x.id + '">' + logo(x, 'logo-tile--sm') + '<span class="grow">' + esc(x.name) + '</span></a>'; };
    return '<aside class="sidebar" aria-label="Client navigation">' +
      A.menu('switch', '<span>' + esc(c.name) + '</span>' + icon('chev', 'icon--sm'), W('class="sidebar__switch" aria-label="Switch client, current: ') + esc(c.name) + '"',
        filterBox(W('Find a client')) + (late.length && others.length > 8 ? '<div class="menu__part"><h3>Recent</h3>' + late.map(one).join('') + '</div>' : '') + '<div class="menu__part"><h3>' + W('All clients') + '</h3>' + others.map(one).join('') + '</div>', true) +
      '<nav>' + sideGroup('c-core', 'Core', core.map(item)) + groups + '</nav>' +
      '<div class="sidebar__foot">' + A.menu('kinds', icon('plus', 'icon--sm') + 'Add an asset', 'class="btn btn--block"', pick, true) + (hidden || all ? '<button type="button" class="btn btn--ghost btn--block" data-act="show-empty" aria-pressed="' + all + '">' + icon(all ? 'eyeoff' : 'eye', 'icon--sm') + (all ? 'Hide empty kinds' : 'Show ' + hidden + ' empty kinds') + '</button>' : '') + '</div></aside>';
  }
  var GLOBAL_CORE = [['passwords', 'Passwords', 'glo:passwords', 'View all passwords across all clients'], ['networks', 'Networks', 'glo:networks', 'View all networks across all clients'], ['racks', 'Racks', 'glo:racks', 'View all racks across all clients'], ['websites', 'Websites', 'glo:websites', 'View all websites across all clients'], ['scripts', 'Scripts', 'glo:scripts', 'A library for every client, and the scripts each client has'], ['expirations', 'Expirations', 'glo:expirations', 'View and sort all expirations across all clients']];
  var GLOBAL_TOOLS = [['warranties', 'Warranties', 'glo:warranties', 'Which devices are covered, and until when'], ['flag-review', 'Flag Review', 'glo:flag-review', 'Review flags across the account to improve documentation'], ['process-completion', 'Process Completion', 'glo:process-completion', 'View all processes and their overall completion'], ['documentation-quality', 'Documentation Quality', 'glo:documentation-quality', 'See how much is documented for each client'], ['gold-standards', 'Gold Standards', 'glo:gold-standards', 'View all examples of high-quality documentation'], ['leaderboard', 'Leaderboard', 'glo:leaderboard', 'Track user engagement with documentation scores']];
  /* The fixed pages, in the words of this installation and without the tools that are switched off. */
  function said(list) { return list.filter(function (x) { return !off(x[0]) && (A.remote || x[0] !== 'scripts' && x[0] !== 'warranties'); }).map(function (x) { return [x[0], W(x[1]), x[2], W(x[3])]; }); }
  function globalSidebar(cur) {
    var db = A.db, cnt = { passwords: db.passwords.length, networks: db.networks.length, racks: db.racks.length, websites: db.websites.length, scripts: (db.scripts || []).length };
    var none = A.remote && db.passwordAccess !== 'all' && !db.passwordAccess.length, mk = function (x) { var shut = none && x[0] === 'passwords'; return sideItem({ name: x[1], icon: x[2], href: '#/global/' + x[0], locked: shut, count: shut ? null : cnt[x[0]], current: cur === x[0] }); };
    return '<aside class="sidebar" aria-label="Global navigation"><nav>' + sideGroup('g-core', 'Core', said(GLOBAL_CORE).map(mk)) + sideGroup('g-tools', 'Documentation Tools', said(built(GLOBAL_TOOLS)).map(mk)) +
      A.layoutGroups().map(function (gr) { return sideGroup('g-' + slug(gr[0]), gr[0], gr[1].map(function (l) { return sideItem({ name: l.name, icon: l.icon, href: '#/global/l/' + l.id, count: assetsIn(l.id).length, current: cur === 'l:' + l.id }); })); }).join('') + '</nav></aside>';
  }
  /* Pages without anything behind them on the server. */
  var NOT_BUILT = { 'password-folders': 1, 'external-apps': 1, bridge: 1, license: 1 };
  function built(items) { return items.filter(function (x) { return A.remote ? !NOT_BUILT[x[0]] : x[0] !== 'portal'; }); }
  var ADMIN = [
    ['Basic Setup', [['general', 'General Settings', 'adm:general-settings', 'Configure instance defaults and turn core features on/off'], ['security', 'Security', 'adm:security', 'Enhance the security of the workspace'], ['design', 'Design', 'adm:design', 'Customize the design'], ['users', 'Users', 'adm:users', 'Invite and manage your users'], ['groups', 'Groups', 'adm:groups', 'Add security groups for easy user management'], ['labels', 'Labels', 'adm:labels', 'Create custom labels to better organize records'], ['lists', 'Lists', 'adm:lists', 'Create useful lists for documentation'], ['alerts', 'Alerts', 'adm:alerts', 'Set up alerts when events occur'], ['flags', 'Flags', 'adm:flags', 'Create flags for documentation review'], ['workflows', 'Workflows', 'adm:workflows', 'Set up automatic workflows when events occur']]],
    ['Core', [['password-folders', 'Password Folders', 'folder', 'Organize and secure your passwords'], ['process-templates', 'Process Templates', 'adm:process-templates', 'Create reusable global templates for processes'], ['ipam', 'Networks', 'adm:networks', 'The statuses and roles that networks and addresses can have (IPAM)'], ['racks', 'Racks', 'adm:racks', 'Manage rack storage roles'], ['portal', 'Client Portal', 'adm:client-portal', 'Choose what your clients see of their documentation'], ['asset-layouts', 'Asset Layouts', 'adm:asset-layouts', 'Categorize your documentation']]],
    ['Apps & Services', [['integrations', 'Integrations', 'adm:integrations', 'Integrate with other tools and services'], ['external-apps', 'External Apps', 'external', 'Configure external app access'], ['bridge', 'Bridge', 'network', 'Connect instances together'], ['ai', 'AI', 'adm:ai', 'Configure the assistant with your preferred AI provider']]],
    ['Account Administration', [['import', 'Import Data', 'adm:import-data', 'Get data in'], ['export', 'Export Data', 'adm:export-data', 'Get data out in the format of your choice'], ['api-keys', 'API Keys', 'adm:api-keys', 'Extend with a simple REST API'], ['activity-logs', 'Activity Logs', 'adm:activity-logs', 'View activity across the workspace'], ['license', 'License Key', 'key', 'Enter the license key'], ['email', 'Email Setup', 'adm:email-setup', 'Manage your mailer settings']]]
  ];
  function adminSidebar(cur) {
    return '<aside class="sidebar" aria-label="Admin navigation"><nav>' + ADMIN.map(function (g, i) {
      return sideGroup('a-' + i, g[0], built(g[1]).map(function (x) { return sideItem({ name: x[1], icon: x[2], href: '#/admin/' + x[0], current: cur === x[0] }); }));
    }).join('') + '</nav></aside>';
  }
  function linkCards(base, items) {
    return '<div class="linkcards">' + items.map(function (x) { return '<a class="linkcard" href="' + base + x[0] + '"><span class="icon-tile">' + icon(x[2]) + '</span><span><strong>' + esc(x[1]) + '</strong><p>' + esc(x[3]) + '</p></span></a>'; }).join('') + '</div>';
  }

  /* ================= record chrome ================= */
  function recordButtons(type, id, opts) {
    opts = opts || {};
    var fav = A.isFav(type, id), R = 'data-type="' + type + '" data-id="' + esc(id) + '"';
    return '<div class="btn-group">' +
      (opts.edit === false ? '' : btn('Edit', 'rec-edit', R, 'edit')) +
      (A.remote ? btn('Print', 'print', '', 'print') : A.menu('print', icon('print', 'icon--sm') + icon('chev', 'icon--sm'), 'class="btn" aria-label="Print"',
        '<button type="button" class="menu__item" data-act="demo" data-what="Printing and PDF export">' + icon('print') + 'Print</button>' +
        '<button type="button" class="menu__item" data-act="demo" data-what="CSV export">' + icon('file') + 'Print CSV</button>')) +
      '<button type="button" class="btn btn--icon" data-act="flag-add" ' + R + ' aria-label="Add flag">' + icon('flag', 'icon--sm') + '</button>' +
      A.menu('more', icon('more', 'icon--sm'), 'class="btn btn--icon" aria-label="More options"',
        '<button type="button" class="menu__item" data-act="fav" ' + R + '>' + icon('heart') + '<span class="grow">' + (fav ? 'Remove favorite' : 'Favorite') + '</span><span class="kbd">SHIFT</span><span class="kbd">F</span></button>' +
        (A.remote ? '<button type="button" class="menu__item" data-act="label-pick" ' + R + '>' + icon('tag') + 'Labels</button>' + A.recordMore(type, id) : '') +
        '<div class="menu__sep"></div>' +
        local('<button type="button" class="menu__item" data-act="demo" data-what="Changing permissions">' + icon('user') + 'Change permissions</button>' +
        W('<button type="button" class="menu__item" data-act="demo" data-what="Moving a record to another client">') + icon('store') + W('Change client</button>') + '<div class="menu__sep"></div>') +
        '<button type="button" class="menu__item menu__item--danger" data-act="rec-del" ' + R + '>' + icon('trash') + 'Permanent delete</button>') +
      '</div>';
  }
  function flagBanners(type, id) {
    var chips = A.remote ? A.labelChips(type, id) : '';
    return (chips ? '<p class="labels">' + chips + '</p>' : '') + (A.remote ? A.goldBanner(type, id) : '') + A.flagsFor(type, id).map(function (f) {
      var t = A.flagType(f.flag);
      return '<div class="banner"><span class="flag-dot flag-dot--' + t.color + '">' + icon('flag', 'icon--sm') + '</span><div class="grow"><strong>' + esc(t.name) + '</strong> on ' + A.date(f.date) + ' by ' + esc(f.by) +
        (f.desc ? '<p class="small muted">' + esc(f.desc) + '</p>' : '') + '</div>' + (A.remote ? '<button type="button" class="btn btn--ghost btn--icon" data-act="flag-edit" data-id="' + f.id + '" aria-label="Edit flag ' + esc(t.name) + '">' + icon('edit', 'icon--sm') + '</button>' : '') + '<button type="button" class="btn btn--ghost btn--icon btn--danger" data-act="flag-del" data-id="' + f.id + '" aria-label="Remove flag ' + esc(t.name) + '">' + icon('trash', 'icon--sm') + '</button></div>';
    }).join('');
  }
  function group(key, title, n, body, extra) {
    var open = !A.db.prefs.collapsed['grp-' + key];
    return '<section class="group"><header class="group__head"><button type="button" class="group__toggle" data-act="side-group" data-key="grp-' + key + '" aria-expanded="' + open + '">' + icon('chev', 'icon--sm') +
      '<span>' + esc(title) + (n == null ? '' : ' (' + n + ')') + '</span></button>' + (extra || '') + '</header>' + (open ? '<div class="group__body">' + body + '</div>' : '') + '</section>';
  }
  function fieldValue(f, id) {
    var special = A.remote && f.t ? A.fieldHtml(f, id) : null; if (special) return special;
    if (f.html) return '<div class="rich">' + show(f.html) + '</div>';
    if (!f.v) return '<span class="muted">—</span>';
    if (f.href) return '<a href="' + esc(f.href) + '" target="_blank" rel="noopener noreferrer">' + esc(f.v) + ' ' + icon('external', 'icon--sm') + '</a>';
    return esc(f.v).replace(/\n/g, '<br>');
  }
  function asideToggle() {
    var hid = A.db.prefs.asideHidden;
    return '<button type="button" class="btn btn--ghost btn--icon" data-act="aside-toggle" aria-label="' + (hid ? 'Show' : 'Hide') + ' details panel" aria-expanded="' + !hid + '">' + icon('panel', 'icon--sm') + '</button>';
  }

  /* ================= clients ================= */
  V.clients = function () {
    var db = A.db, t = tabState('clients', 'active');
    var rows = db.companies.filter(function (c) { return t === 'archived' ? c.archived : !c.archived; });
    /* The clients of what was opened last, each once: an asset counts for its client. */
    var recents = [];
    db.recents.forEach(function (r) { var i = A.info(r.type, r.id), c = i && A.company(r.type === 'company' ? r.id : i.rec.company); if (c && !c.archived && recents.indexOf(c) < 0) recents.push(c); });
    var html = '<div class="page"><div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon('store') + W('</span><h1>Clients</h1></div>') +
      '<div class="btn-group">' + btn(W('New Client'), 'new-client', '', 'plus', 'btn--primary') + '</div></div>' +
      (recents.length ? '<section class="recents"><h2><button type="button" data-act="recents-fold" aria-expanded="' + !db.prefs.recentsClosed + '">' + icon('chev') + 'Recents</button></h2>' + (db.prefs.recentsClosed ? '' : '<div class="recents__row">' + recents.map(function (c) { return '<a href="#/c/' + c.id + '" title="' + esc(c.name) + '">' + logo(c, 'logo-tile--lg') + '<span>' + esc(c.name) + '</span></a>'; }).join('') + '</div>') + '</section>' : '') +
      '<div class="tabs" role="group">' + tab('clients', 'active', 'Active') + tab('clients', 'archived', 'Archived') + '</div>' +
      A.table({
        id: 'clients-' + t, rows: rows, alpha: rows.length > 0, empty: t === 'archived' ? W('No client is archived') : W('Everything in Atlas belongs to a client. Create the first one, or bring them over from another documentation system or a spreadsheet.'), add: t === 'archived' ? '' : btn(W('New Client'), 'new-client', '', 'plus') + (A.remote && A.isAdmin() ? '<a class="btn" href="#/admin/import">' + icon('upload', 'icon--sm') + 'Import</a>' : ''), rowId: function (c) { return c.id; },
        columns: [
          { key: 'name', label: 'Name', html: function (c) { return '<a href="#/c/' + c.id + '" style="display:inline-flex;align-items:center;gap:8px">' + logo(c, 'logo-tile--sm') + esc(c.name) + '</a>'; } },
          { key: 'idNumber', label: 'ID Number', low: 1 }, { key: 'type', label: 'Type', low: 1 }, { key: 'city', label: 'City', low: 2 }, { key: 'state', label: 'State/Province', low: 1 },
          flagCol('company')
        ],
        filters: [{ key: 'type', label: 'Type', get: function (c) { return c.type; } }].concat(labelFilter('company')),
        bulk: [{ label: t === 'archived' ? 'Unarchive' : 'Archive', act: 'archive-clients' }]
      }) + '</div>';
    return { nav: 'c', title: W('Clients'), html: html };
  };

  V.clientHome = function (c) {
    var db = A.db, cid = c.id, t = tabState('client-' + cid, 'overview'), nt = tabState('notes', 'internal');
    var mine = function (r) { var i = A.info(r.type, r.id); return i && (i.type === 'company' ? i.id === cid : i.rec.company === cid) ? i : null; };
    var rec = db.recents.map(mine).filter(Boolean).map(function (i) { return { icon: i.icon, title: i.name, sub: i.companyName, href: i.href }; });
    var visited = Object.keys(db.prefs.visits).map(function (k) { var p = k.split(':'); var i = mine({ type: p[0], id: p.slice(1).join(':') }); return i ? { n: db.prefs.visits[k], i: i } : null; })
      .filter(Boolean).sort(function (a, b) { return b.n - a.n; }).slice(0, 6).map(function (x) { return { icon: x.i.icon, title: x.i.name, sub: x.i.companyName, href: x.i.href }; });
    var act = activityItems(db.activity.filter(function (e) { return e.company === cid; }).slice(0, 8));
    var lines = A.addressLines(c), addr = lines.map(function (l) { return l.join(', '); }).join(', ');
    /* Each part stays in one piece, so a narrow column breaks after a comma. */
    var address = lines.map(function (l) { return '<span class="addr">' + l.map(function (p, i) { return '<span>' + esc(p) + (i < l.length - 1 ? ',' : '') + '</span>'; }).join(' ') + '</span>'; }).join('');
    var up = c.parent && A.company(c.parent), kids = db.companies.filter(function (x) { return A.remote && x.parent === cid; }), cl = function (x) { return link('#/c/' + x.id, x.name); };
    var dl = function (l, v, wide) { return '<div' + (wide ? ' class="summary__wide"' : '') + '><dt>' + l + '</dt><dd>' + (v || '<span class="muted">—</span>') + '</dd></div>'; };
    var over = flagBanners('company', cid) +
      '<dl class="card summary">' + (c.nickname ? dl('Nickname', esc(c.nickname)) : '') + (up ? dl('Belongs to', cl(up)) : '') + (kids.length ? dl('Has', kids.map(cl).join(', ')) : '') + dl('Type', esc(c.type)) + dl(W('Client ID Number'), esc(c.idNumber)) + dl('Address', address + (A.remote && addr ? '<a class="small" href="https://www.google.com/maps/search/?api=1&amp;query=' + encodeURIComponent(addr) + '" target="_blank" rel="noopener noreferrer">Open map ' + icon('external', 'icon--sm') + '</a>' : ''), true) + dl('Phone', esc(c.phone)) + dl('Fax', esc(c.fax)) +
      dl('Website', c.website ? '<a href="https://' + esc(c.website) + '" target="_blank" rel="noopener noreferrer">' + esc(c.website) + ' ' + icon('external', 'icon--sm') + '</a>' : '') + '</dl>' +
      '<section class="card" style="margin-bottom:16px"><div class="tabs" role="group" style="margin:0 16px">' + tab('notes', 'internal', 'Internal Quick Notes') + tab('notes', 'portal', 'Portal Overview') + '</div>' +
      '<div style="padding:16px">' + (nt === 'internal' ? (c.notes ? '<div class="rich">' + show(c.notes) + '</div>' : '<p class="muted">No quick notes yet</p>') : c.portalNotes ? '<div class="rich">' + show(c.portalNotes) + '</div>' : W('<p class="muted">Document information visible to portal users on this client</p>')) +
      serverBtn('Edit', 'client-text', 'data-id="' + esc(cid) + '" data-key="' + (nt === 'internal' ? 'notes' : 'portalNotes') + '"', 'edit') + '</div></section>' + (A.remote ? '<div style="margin-bottom:16px">' + A.filesGroup('company', cid) + '</div>' : '') +
      '<div class="grid">' + A.block('clock', 'My Recents', A.rowList(rec, 'Nothing opened yet')) + A.block('star', 'My Most Visited', A.rowList(visited.length ? visited : rec, 'Nothing opened yet')) + A.block('eye', 'Activity Feed', A.rowList(act, 'Nothing has happened yet')) + '</div>';
    var body = t === 'overview' ? over : t === 'related' ? '<div class="card" style="padding:16px">' + A.relatedBody('company', cid) + '</div>' : V.museum(c);
    var main = crumbs([[W('Clients'), '#/c'], [c.name]]) +
      '<div class="titlebar"><div class="titlebar__name">' + logo(c) + '<h1>' + esc(c.name) + '</h1></div>' + recordButtons('company', cid) + '</div>' +
      '<div class="tabs" role="group">' + tab('client-' + cid, 'overview', 'Overview') + tab('client-' + cid, 'related', 'Related Items', A.relCount('company', cid)) + tab('client-' + cid, 'museum', 'Archived', A.museumCount(c)) + '</div>' + body;
    return { nav: 'c', title: c.name, html: shell(clientSidebar(c, 'home'), main), cur: { type: 'company', id: cid } };
  };

  /* ---------- list pages (shared by the client workspace and Global) ---------- */
  function listHead(crumbList, ic, title, desc, buttons) {
    if (crumbList[0][1] === '#/admin') ADMIN.forEach(function (g) { g[1].forEach(function (x) { if (x[1] === title) ic = x[2]; }); });
    return crumbs(crumbList) + '<div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon(ic) + '</span><h1>' + esc(title) + '</h1></div><div class="btn-group">' + (buttons || '') + '</div></div>' +
      (desc ? '<p class="page-desc">' + esc(desc) + '</p>' : '');
  }
  function clientCol() { return { key: 'client', label: W('Client'), get: function (r) { var c = A.company(r.company); return c ? c.name : ''; }, html: function (r) { var c = A.company(r.company); return c ? link('#/c/' + c.id, c.name) : ''; } }; }
  function withClient(cols, global) { if (global) cols.splice(1, 0, clientCol()); return cols; }
  function clientFilter(global) { return global ? [{ key: 'client', label: W('Client'), get: clientCol().get }] : []; }

  function passwordsTable(id, rows, global, cid) {
    var filed = A.remote && rows.some(function (p) { return p.folder; });
    return A.table({ id: id, rows: rows, cls: 'data--pw', empty: global ? (A.remote && A.db.passwordAccess !== 'all' ? 'None that you may see' : 'No passwords yet') : 'Logins for routers, portals and services belong here. They are stored encrypted, and every look is logged.', add: cid ? btn('New Password', 'new-password', 'data-company="' + cid + '"', 'plus') : '', rowId: function (p) { return p.id; }, filters: clientFilter(global).concat(filed ? [{ key: 'folder', label: 'Folder', get: function (p) { return p.folder || ''; } }] : []).concat(labelFilter('password')), bulk: (A.remote ? [{ label: 'Move to folder', act: 'folder:password' }, { label: 'Archive', act: 'archive:password' }] : []).concat([{ label: 'Delete', act: 'del:password' }]),
      columns: withClient([
        { key: 'name', label: 'Name', html: function (p) { return link('#/passwords/' + p.id, p.name) + (p.synced ? (A.bw.troubled(p) ? ' <span class="warn" title="Needs a look: Bitwarden has something else">' + icon('alert', 'icon--sm') + '<span class="sr-only">Needs a look</span></span>' : ' <span class="muted" title="Synced with Bitwarden (' + esc(p.synced.name) + ')">' + icon('sync', 'icon--sm') + '<span class="sr-only">Synced with Bitwarden</span></span>') : ''); } },
        { key: 'username', label: 'Username', html: function (p) { return '<span class="secret"><span class="mono">' + esc(p.username) + '</span>' + (A.remote ? '' : '<button type="button" class="btn btn--ghost btn--icon" data-act="copy" data-text="' + esc(p.username) + '" aria-label="Copy username">' + icon('copy', 'icon--sm') + '</button>') + '</span>'; } },
        { key: 'parent', label: 'Parent', low: 2, get: function (p) { var a = p.asset && A.asset(p.asset); return a ? a.name : ''; }, html: function (p) { var a = p.asset && A.asset(p.asset); return a ? link('#/a/' + a.id, a.name) : '<span class="muted">—</span>'; } },
        filed ? { key: 'folder', label: 'Folder' } : null,
        A.remote && !A.db.settings.pwnedCheck ? null : { key: 'pwned', label: 'Pwned', get: function (p) { return A.remote ? (!p.hasPassword ? '' : p.pwned == null ? 'Not checked' : p.pwned) : 0; } },
        { key: 'notes', label: 'Notes', clip: true, low: 1 },
        flagCol('password'),
        A.remote ? { key: 'actions', label: '', sort: false, hide: false, html: function (p) { return A.copyButtons(p); } } : null
      ].filter(Boolean), global) });
  }
  /* “Network Devices” shows all network equipment in one list; each record stays in the list of its kind too. */
  var GEAR = ['network-devices', 'firewalls', 'switches', 'wireless', 'cellular-backup'], ALSO = { 'IP address': ['IP Address', 'Management IP Address/URL', 'Management IP Address', 'Management IP'], Model: ['Make/Model'], Location: ['Meraki network'] };
  function about(l) { return l.id === 'network-devices' ? 'Firewalls, switches, access points and all other network equipment in one list.' : l.desc; }
  function assetsIn(id, cid) { return A.db.assets.filter(function (a) { return (cid === undefined || a.company === cid) && (a.layout === id || id === 'network-devices' && GEAR.indexOf(a.layout) >= 0); }); }
  function assetsTable(id, layout, rows, global, cid) {
    var all = layout.id === 'network-devices', kind = function (a) { return (A.layout(a.layout) || { name: '' }).name; };
    if (all) layout = Object.assign({}, layout, { cols: ['Model', 'IP address', 'Location'] });
    var fv = function (a, label) { var r = field1(a, label); if (all && !(r && r.v)) (ALSO[label] || []).some(function (x) { var y = field1(a, x); if (y && y.v) r = y; return y && y.v; }); return r; }, field1 = function (a, label) { for (var i = 0; i < a.fields.length; i++) if (a.fields[i].l === label) return a.fields[i]; return null; }, text = function (a, label, sort) { var r = fv(a, label); return r ? (A.remote ? A.fieldText(r, sort) : r.v) : ''; };
    var cols = [{ key: 'name', label: 'Name', html: function (a) { return link('#/a/' + a.id, a.name); } }];
    if (all) cols.push({ key: 'kind', label: 'Kind', get: kind });
    (layout.cols || []).forEach(function (label, i) { cols.push({ key: 'f' + i, label: label, clip: true, get: function (a) { return text(a, label, true); }, html: function (a) { return esc(text(a, label)) || '<span class="muted">—</span>'; } }); });
    cols.push(flagCol('asset'),
      { key: 'created', label: 'Created', low: 1, get: function (a) { return a.created; }, html: function (a) { return A.date(a.created, true); } },
      { key: 'updated', label: 'Last Updated', low: 2, get: function (a) { return a.updated; }, html: function (a) { return A.date(a.updated, true); } });
    return A.table({ id: id, rows: rows, empty: layout.desc ? layout.desc + '.' : 'Nothing here yet', add: cid ? btn('New ' + (A.singular ? A.singular(layout) : layout.name), 'new-asset', 'data-company="' + cid + '" data-layout="' + layout.id + '"', 'plus') : '', rowId: function (a) { return a.id; }, columns: withClient(cols, global), bulk: (A.remote ? [{ label: 'QR labels', act: 'labels' }, { label: 'Archive', act: 'archive:asset' }] : []).concat([{ label: 'Delete', act: 'del:asset' }]),
      filters: clientFilter(global).concat(all ? [{ key: 'kind', label: 'Kind', get: kind }] : [], (layout.cols || []).map(function (label, i) { return { key: 'f' + i, label: label, get: function (a) { return text(a, label); } }; }), labelFilter('asset')) });
  }
  function articlesTable(id, rows, global, cid) {
    return A.table({ id: id, rows: rows, empty: 'How-tos, checklists and decisions that are not about a single device.', add: cid == null ? '' : btn('New Article', 'new-article', 'data-company="' + cid + '"', 'plus'), rowId: function (a) { return a.id; }, filters: clientFilter(global).concat(labelFilter('article')), bulk: [{ label: 'Archive', act: 'archive-articles' }, { label: 'Delete', act: 'del:article' }],
      columns: withClient([
        { key: 'name', label: 'Name', html: function (a) { return link('#/kba/' + a.id, a.name); } },
        { key: 'folder', label: 'Folder' },
        { key: 'created', label: 'Created', low: 1, html: function (a) { return A.date(a.created, true); } },
        { key: 'updated', label: 'Last Updated', low: 2, html: function (a) { return A.date(a.updated, true); } },
        flagCol('article'),
        { key: 'public', label: 'Public', get: function (a) { return a.public ? 'Yes' : 'No'; } }
      ], global) });
  }
  function websitesTable(id, rows, global, cid) {
    return A.table({ id: id, rows: rows, empty: 'Atlas can watch a website and tell you before its domain or certificate runs out.' + (A.remote ? ' It looks for them by itself, at the domains it knows of a client.' : ''), add: cid ? btn('New Website', 'new-website', 'data-company="' + cid + '"', 'plus') : '', rowId: function (w) { return w.id; }, filters: clientFilter(global), bulk: (A.remote ? [{ label: 'Archive', act: 'archive:website' }] : []).concat([{ label: 'Delete', act: 'del:website' }]),
      columns: withClient([
        { key: 'name', label: 'Name', html: function (w) { return link('#/websites/' + w.id, w.name); } },
        { key: 'monitored', label: 'Last Monitored', html: function (w) { return w.monitored ? A.ago(w.monitored) : '<span class="muted">' + (w.monitor ? 'First check in a moment' : 'Not monitored') + '</span>'; } },
        { key: 'status', label: 'Status', html: function (w) { return (A.remote ? A.stateHtml(w) + ' ' : '') + (esc(w.status) || '<span class="muted">—</span>'); } }].concat(A.remote ? [
        ['domainExpires', 'Domain Until'], ['sslExpires', 'Certificate Until', 2]].map(function (x) { return { key: x[0], label: x[1], low: x[2], get: function (w) { return w[x[0]] || ''; }, html: function (w) { return w[x[0]] ? A.date(w[x[0]]) : '<span class="muted">—</span>'; } }; }).concat([['purpose', 'Purpose', 2], ['hosting', 'Hosting', 1], ['registrar', 'Registrar', 1], ['platform', 'Platform', 1]].map(function (x) { return { key: x[0], label: x[1], low: x[2], clip: true, get: function (w) { return A.siteValue(w, x[0]); } }; })) : [], [{ key: 'notes', label: 'Notes', clip: true, low: A.remote ? 1 : 0 },
        flagCol('website')])
      , global) });
  }
  function networksTable(id, rows, global, cid) {
    /* Rows come in the order of their addresses, so a subnet follows its parent; it is set in by its depth. */
    var depth = function (n) { var d = 0; while (n && n.parent && d < 12) { n = A.find(A.db.networks, n.parent); if (n && rows.indexOf(n) >= 0) d++; } return d; };
    var one = function (k, l) { return { key: k, label: l, get: function (n) { return n[k]; } }; };
    return A.table({ id: id, rows: rows, empty: 'Address ranges, what is in them, and which address is free next.', add: cid ? serverBtn('New Network', 'mut-new', 'data-company="' + cid + '" data-kind="network"', 'plus') : '', rowId: function (n) { return n.id; }, filters: clientFilter(global).concat(A.remote ? [one('status', 'Status'), one('role', 'Role')] : []),
      columns: withClient([{ key: 'cidr', label: 'CIDR Range', get: function (n) { return n.cidr + ' ' + n.name; }, html: function (n) { return '<a href="#/networks/' + n.id + '" style="padding-left:' + depth(n) * 20 + 'px"><strong class="mono">' + esc(n.cidr) + '</strong> ' + esc(n.name) + '</a>'; } }].concat(A.remote ? [{ key: 'status', label: 'Status' }, { key: 'role', label: 'Role' }] : [], [{ key: 'subnets', label: 'Subnets' }, { key: 'description', label: 'Description' }, { key: 'utilization', label: 'Utilization' }, { key: 'vlan', label: 'VLAN' }]), global) });
  }
  A.networksTable = networksTable;
  function vlansTable(id, rows) {
    return A.table({ id: id, rows: rows, rowId: function (v) { return v.id; },
      columns: [{ key: 'tag', label: 'VLAN ID' }, { key: 'name', label: 'Name' }, { key: 'zone', label: 'Zone', get: function (v) { var z = A.find(A.db.vlanZones || [], v.zone); return z ? z.name : ''; } }, { key: 'description', label: 'Description', clip: true }, { key: 'notes', label: 'Notes', clip: true },
        { key: 'actions', label: '', sort: false, hide: false, html: function (v) { return '<span class="btn-group">' + editButtons('vlan', v.id) + '</span>'; } }] });
  }
  function zonesTable(id, rows) {
    return A.table({ id: id, rows: rows, rowId: function (z) { return z.id; },
      columns: [{ key: 'name', label: 'Name' }, { key: 'first', label: 'VLAN IDs', html: function (z) { return z.first + ' to ' + z.last; } }, { key: 'vlans', label: 'VLANs', get: function (z) { return A.db.vlans.filter(function (v) { return v.zone === z.id; }).length; } }, { key: 'description', label: 'Description', clip: true },
        { key: 'actions', label: '', sort: false, hide: false, html: function (z) { return '<span class="btn-group">' + editButtons('zone', z.id) + '</span>'; } }] });
  }
  function racksTable(id, rows, global) {
    return A.table({ id: id, rows: rows, rowId: function (r) { return r.id; }, filters: clientFilter(global),
      columns: withClient([{ key: 'name', label: 'Name', html: function (r) { return link('#/racks/' + r.id, r.name); } }, { key: 'role', label: 'Role' }, { key: 'height', label: 'Height', get: function (r) { return r.height; }, html: function (r) { return r.height + 'U'; } }, { key: 'utilization', label: 'Rack Utilization' }, { key: 'power', label: 'Power Utilization' }], global) });
  }
  function expirationsTable(id, rows, global) {
    var cols = [
      { key: 'name', label: 'Name', get: function (e) { var a = expOf(e); return a ? a.name : ''; }, html: function (e) { var a = expOf(e); return a ? link(expHref(e), a.name) : ''; } },
      { key: 'type', label: 'Type' },
      { key: 'date', label: 'Expiration Date', html: function (e) { return A.date(e.date) + ' · ' + A.daysHtml(e.date); } }
    ];
    if (global) cols.splice(1, 0, { key: 'client', label: W('Client'), get: function (e) { var a = expOf(e), c = a && A.company(a.company); return c ? c.name : ''; } });
    return A.table({ id: id, rows: rows, empty: 'Warranties, contracts, domains and certificates appear here by themselves: every date field marked as an expiration, and every monitored website.', rowId: function (e) { return (e.website || e.asset) + e.type; }, columns: cols, filters: (global ? [{ key: 'client', label: W('Client'), get: cols[1].get }] : []).concat([{ key: 'type', label: 'Type', get: function (e) { return e.type; } }]) });
  }
  function processList(rows, cid) {
    if (!rows.length) return '<div class="card"><div class="empty"><p>Checklists for work that comes back: a new employee, a monthly check, an offboarding.</p>' + (cid ? serverBtn('New Process', 'mut-new', 'data-company="' + cid + '" data-kind="process"', 'plus') : '') + '</div></div>';
    return '<div class="card"><ul class="rows" style="padding:8px">' + rows.map(function (p) {
      return '<li><a href="#/processes/' + p.id + '">' + icon('check') + '<span class="grow"><span class="t">' + esc(p.name) + '</span><span class="s">' + p.runs + (p.runs === 1 ? ' run' : ' runs') + ' · ' + (p.tasks || []).length + ' tasks</span></span></a></li>';
    }).join('') + '</ul><div class="table-foot"><span>1 - ' + rows.length + ' of ' + rows.length + '</span></div></div>';
  }
  function rackView(r) {
    var rowsHtml = '', list = [], x, last;
    /* As it stands: unit 1 at the bottom, unless the rack is numbered from the top. A device is one block as tall as
       it is; three or more free units in a row are drawn as one gap. */
    for (var i = 0; i < r.height; i++) {
      var u = A.remote && !r.descending ? r.start + r.height - 1 - i : r.start + i; x = r.units[u] || {}; last = list[list.length - 1];
      var same = last && (x.a ? last.a === x.a : x.r ? last.r === x.r : !last.a && !last.r);
      if (same) { last.units.push(u); last.w += x.w || 0; } else list.push({ a: x.a, r: x.r, w: x.w || 0, units: [u] });
    }
    list.forEach(function (b) {
      var from = Math.min.apply(null, b.units), to = Math.max.apply(null, b.units), n = b.units.length, name = n > 1 ? from + '–' + to : String(from), watts = b.w ? '<span class="muted small" style="margin-left:auto">' + b.w + ' W</span>' : '', free = !b.a && !b.r;
      var edit = function (unit, text, label) { return A.remote ? '<button type="button" class="btn btn--ghost" data-act="rack-unit" data-id="' + esc(r.id) + '" data-key="' + unit + '" aria-label="' + label + '">' + text + '</button>' : text; };
      if (free && n < 3) { b.units.forEach(function (unit) { rowsHtml += '<div class="u">' + edit(unit, unit, 'Fill unit ' + unit) + '</div><div class="muted">Free</div>'; }); return; }
      var h = ' style="min-height:' + (free ? 44 : Math.min(n, 8) * 28) + 'px"', a = b.a && A.asset(b.a);
      rowsHtml += '<div class="u"' + h + '>' + (free ? name : edit(from, name, 'Change unit ' + name)) + '</div>' + (free ? '<div class="is-gap"' + h + '><span>' + n + ' units free</span>' + edit(from, '+ Use one', 'Use one of the units ' + from + ' to ' + to) + '</div>'
        : b.a ? '<div class="is-device"' + h + '>' + (a ? link('#/a/' + a.id, a.name) : 'Device removed') + (n > 1 ? ' <span class="muted small">' + n + 'U</span>' : '') + watts + '</div>' : '<div class="is-reserved"' + h + '>Reserved for ' + esc(b.r) + watts + '</div>');
    });
    var dl = function (l, v) { return '<div><dt>' + l + '</dt><dd>' + esc(v) + '</dd></div>'; };
    return '<h2 class="section-title">Details</h2><dl class="card summary">' + dl('Rack Utilization', r.utilization) + dl('Power Utilization', r.power) + dl('Power Draw', r.draw) + dl('Height', r.height + 'U (' + (r.descending ? 'Descending' : 'Ascending') + ')') + dl('Starting Unit', r.start) +
      (A.remote ? dl('Role', r.role || '—') + dl('Width', r.width + ' in') + dl('Power available', r.maxWatts ? r.maxWatts + ' W' : '—') + dl('Serial number', r.serial || '—') + dl('Asset tag', r.assetTag || '—') : '') + '</dl>' + (r.description ? '<p class="page-desc">' + esc(r.description) + '</p>' : '') +
      '<h2 class="section-title">Front</h2><div class="rack">' + rowsHtml + '</div>' + (A.remote ? '<div style="margin-top:16px;max-width:560px">' + A.filesGroup('rack', r.id) + '</div>' : '');
  }

  V.clientSection = function (c, key, sub) {
    var db = A.db, cid = c.id, base = [[W('Clients'), '#/c'], [c.name, '#/c/' + cid]], main, title, cur = key;
    var C = 'data-company="' + cid + '"';
    if (key === 'passwords' && !A.canUsePasswords(cid)) { title = 'Passwords'; main = listHead(base.concat([[title]]), 'glo:passwords', title, '') + '<div class="card"><div class="empty">' + icon('lock', 'icon--lg') + W('<h2>No access</h2><p>You do not have access to this client’s passwords. An administrator can give it to you through a group.</p></div></div>'); }
    else if (key === 'passwords') { title = 'Passwords'; main = listHead(base.concat([[title]]), 'glo:passwords', title, '', demoBtn('New Folder', 'Password folders', 'folder') + serverBtn('New Folder', 'folder-new', C + ' data-kind="password"', 'folder') + btn('New', 'new-password', C, 'plus', 'btn--primary')) + (A.remote ? A.folders.bar('pw-' + cid, byCompany(db.passwords, cid)) : '') + passwordsTable('pw-' + cid, byCompany(db.passwords, cid), false, cid); }
    else if (key === 'processes') { title = 'Processes'; main = listHead(base.concat([[title]]), 'glo:process-completion', title, '', serverBtn('New Process', 'mut-new', C + ' data-kind="process"', 'plus', 'btn--primary')) + processList(byCompany(db.processes, cid), cid); }
    else if (key === 'kb') { title = 'Knowledge Base'; main = listHead(base.concat([[title]]), 'glo:knowledge-base', c.name + ' Knowledge Base', '', btn('New Article', 'new-article', C, 'plus', 'btn--primary')) + articlesTable('kb-' + cid, byCompany(db.articles, cid).filter(function (a) { return !a.archived; })); }
    else if (key === 'photos') { title = 'Photos'; var ph = byCompany(db.photos, cid); main = listHead(base.concat([[title]]), 'glo:photos', title, '', demoBtn('New Folder', 'Photo folders', 'folder')) +
      (ph.length ? '<div class="linkcards">' + ph.map(function (p) { return '<div class="card"><div class="empty">' + icon('camera', 'icon--lg') + '<p>' + esc(p.name) + '</p><p class="small">Photo files were not copied into the prototype.</p></div></div>'; }).join('') + '</div>' : '<div class="card"><div class="empty"><p>None</p></div></div>'); }
    else if (key === 'networks') { title = 'Networks'; var nt = tabState('ipam', 'networks'), nets = byCompany(db.networks, cid), vlans = byCompany(db.vlans || [], cid), zones = byCompany(db.vlanZones || [], cid);
      main = listHead(base.concat([[title]]), 'glo:networks', title, '', serverBtn('New Network', 'mut-new', C + ' data-kind="network"', 'plus', nt === 'networks' ? 'btn--primary' : '') + serverBtn('New VLAN', 'mut-new', C + ' data-kind="vlan"', 'plus', nt === 'vlans' ? 'btn--primary' : '') + serverBtn('New VLAN Zone', 'mut-new', C + ' data-kind="zone"', 'plus', nt === 'zones' ? 'btn--primary' : '')) + '<div class="tabs" role="group">' + tab('ipam', 'networks', 'Networks', nets.length) + tab('ipam', 'vlans', 'VLANs', vlans.length) + tab('ipam', 'zones', 'VLAN Zones', zones.length) + '</div>' +
        (nt === 'networks' ? networksTable('net-' + cid, nets, false, cid) : nt === 'vlans' && vlans.length ? vlansTable('vlan-' + cid, vlans) : nt === 'zones' && zones.length ? zonesTable('zone-' + cid, zones) : '<div class="card"><div class="empty"><p>' + (nt === 'vlans' ? 'VLANs with their numbers, names and what they are for.' : W('Zones reserve a range of VLAN numbers for a building or a purpose.')) + '</p>' + (nt === 'vlans' ? serverBtn('New VLAN', 'mut-new', C + ' data-kind="vlan"', 'plus') : serverBtn('New VLAN Zone', 'mut-new', C + ' data-kind="zone"', 'plus')) + '</div></div>'); }
    else if (key === 'racks') { title = 'Racks'; var racks = byCompany(db.racks, cid), newRack = serverBtn('New Rack', 'mut-new', C + ' data-kind="rack"', 'plus', 'btn--primary');
      main = racks.length === 1 ? crumbs(base.concat([['Racks'], [racks[0].name]])) + '<div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon('glo:racks') + '</span><h1>' + esc(racks[0].name) + '</h1></div><div class="btn-group">' + editButtons('rack', racks[0].id, newRack) + '</div></div>' + rackView(racks[0])
        : listHead(base.concat([[title]]), 'glo:racks', title, '', newRack) + (racks.length ? racksTable('rack-' + cid, racks) : '<div class="card"><div class="empty"><p>Draw a rack, put the devices in it, and see at a glance what is free.</p>' + serverBtn('New Rack', 'mut-new', C + ' data-kind="rack"', 'plus') + '</div></div>'); }
    else if (key === 'websites') { title = 'Websites'; main = listHead(base.concat([[title]]), 'glo:websites', title, '', serverBtn('Find websites', 'web-find', C, 'search') + btn('New', 'new-website', C, 'plus', 'btn--primary')) + websitesTable('web-' + cid, byCompany(db.websites, cid), false, cid); }
    else if (key === 'scripts' && A.remote) { title = 'Scripts'; main = A.scriptsOf(c); }
    else if (key === 'ai' && A.remote) { title = 'AI'; main = A.aiOf(c); }
    else if (key === 'expirations') { title = 'Expirations'; main = listHead(base.concat([[title]]), 'glo:expirations', title, '') + expirationsTable('exp-' + cid, db.expirations.filter(function (e) { var a = expOf(e); return a && a.company === cid; })); }
    else if (key === 'l') {
      var l = A.layout(sub); if (!l) return notFound('Asset layout');
      title = l.name; cur = 'l:' + l.id;
      main = listHead(base.concat([[title]]), l.icon, title, about(l), (l.id === 'network-devices' ? '' : demoBtn('Export', 'Exporting a list', 'file') + serverBtn('Export', 'exp-list', C + ' data-layout="' + l.id + '"', 'download')) + (A.isAdmin() ? '<a class="btn" href="#/admin/asset-layouts">' + icon('gear', 'icon--sm') + 'Manage Asset Layout</a>' : '') + btn('New', 'new-asset', C + ' data-layout="' + l.id + '"', 'plus', 'btn--primary')) +
        assetsTable('as-' + cid + '-' + l.id, l, assetsIn(l.id, cid));
    } else return notFound('Page');
    return { nav: 'c', title: title + ' · ' + c.name, html: shell(clientSidebar(c, cur), main) };
  };

  /* ================= record pages ================= */
  /* A device says where it stands by name. That leads to the record of the location, unless two are called the same. */
  var placeOf = function (a) { var f = a.fields.filter(function (x) { return x.l === 'Location' && x.v; })[0]; return f ? f.v.trim().toLowerCase() : ''; };
  function placeNamed(cid, name) { var hits = A.db.assets.filter(function (x) { return x.layout === 'locations' && x.company === cid && x.name.trim().toLowerCase() === name; }); return hits.length === 1 ? hits[0] : null; }
  function hereGroup(a) {
    if (a.layout !== 'locations' || placeNamed(a.company, a.name.trim().toLowerCase()) !== a) return '';
    var here = A.db.assets.filter(function (x) { return x.company === a.company && x.layout !== 'locations' && placeOf(x) === a.name.trim().toLowerCase(); }), per = {};
    here.forEach(function (x) { per[x.layout] = (per[x.layout] || 0) + 1; });
    return !here.length ? '' : group('here', 'At this location', here.length, here.length > 12
      ? '<ul class="rows">' + Object.keys(per).sort(function (x, y) { return per[y] - per[x]; }).map(function (k) { var l = A.layout(k) || { name: k, icon: 'circle' }; return '<li><a href="#/c/' + a.company + '/l/' + k + '">' + icon(l.icon, 'icon--sm') + '<span class="grow t">' + esc(l.name) + '</span><span class="muted">' + per[k] + '</span></a></li>'; }).join('') + '</ul>'
      : '<ul class="rows">' + here.sort(function (x, y) { return x.name.localeCompare(y.name); }).map(function (x) { return '<li><a href="#/a/' + x.id + '">' + icon((A.layout(x.layout) || { icon: 'circle' }).icon, 'icon--sm') + '<span class="grow t">' + esc(x.name) + '</span></a></li>'; }).join('') + '</ul>');
  }
  V.asset = function (id) {
    var db = A.db, a = A.asset(id); if (!a) return notFound('Asset');
    var c = A.company(a.company), l = A.layout(a.layout) || { name: 'Asset', icon: 'circle', id: '' };
    var pws = db.passwords.filter(function (p) { return p.asset === id; }), at = tabState('activity', 'history'), place = a.layout !== 'locations' && placeOf(a) ? placeNamed(a.company, placeOf(a)) : null;
    var fields = a.fields.map(function (f) {
      if (f.h) return '<h2 class="fields__heading">' + esc(f.h) + '</h2>';
      return '<div class="fields__row' + (f.full ? ' fields__row--full' : '') + '"><dt>' + esc(f.l) + '</dt><dd>' + (place && f.l === 'Location' ? link('#/a/' + place.id, f.v) : fieldValue(f, id)) + '</dd></div>';
    }).join('');
    var where = a.rack;
    if (A.remote) db.racks.forEach(function (r) { var us = Object.keys(r.units).filter(function (u) { return r.units[u].a === id; }).map(Number); if (us.length) where = { name: r.name, id: r.id, pos: 'Unit ' + Math.min.apply(null, us) + (us.length > 1 ? ' to ' + Math.max.apply(null, us) : '') }; });
    var rack = where ? '<div class="banner"><span class="icon-tile">' + icon('glo:racks') + '</span><div class="grow"><strong>' + esc(where.name) + '</strong><p class="small muted">' + esc(where.pos) + '</p></div>' + link(where.id ? '#/racks/' + where.id : '#/c/' + a.company + '/racks', 'Open rack') + '</div>' : '';
    var views = db.prefs.visits['asset:' + id] || 0;
    var aside = (A.remote ? A.warranty.group(a) : '') + hereGroup(a) +
      group('related', 'Related Items', A.relCount('asset', id), A.relatedBody('asset', id)) +
      group('pw', 'Passwords', A.canUsePasswords(a.company) ? pws.length : null, !A.canUsePasswords(a.company) ? '<p class="muted">' + icon('lock', 'icon--sm') + W(' Hidden: you have no access to this client’s passwords.</p>') : pws.length ? '<ul class="rows">' + pws.map(function (p) { return '<li class="has-copies"><a href="#/passwords/' + p.id + '">' + icon('key', 'icon--sm') + '<span class="grow t">' + esc(p.name) + '</span></a>' + A.copyButtons(p) + '</li>'; }).join('') + '</ul>' : '<p class="muted">None</p>') +
      local(group('photos', 'Photos', 0, '<p class="muted">None</p>') +
      group('files', 'Files', 0, '<p class="muted">File uploads are not part of the prototype.</p>')) +
      (A.remote ? A.filesGroup('asset', id) : '') +
      group('comments', 'Comments', a.comments.length, (a.comments.length ? '<ul class="rows">' + a.comments.map(function (m) { return '<li><div>' + A.avatar(m.who, 'avatar--sm') + '<span class="grow"><span>' + esc(m.text) + '</span><span class="s">' + esc(m.who) + ' · ' + A.ago(m.at) + '</span></span>' + (A.remote && m.id ? '<button type="button" class="btn btn--ghost btn--icon btn--danger" data-act="comment-del" data-id="' + esc(id) + '" data-key="' + esc(m.id) + '" aria-label="Delete comment by ' + esc(m.who) + '">' + icon('trash', 'icon--sm') + '</button>' : '') + '</div></li>'; }).join('') + '</ul>' : '<p class="muted">Add relevant notes for additional context</p>'),
        btn('New', 'comment-add', 'data-id="' + esc(id) + '"', 'plus', 'btn--ghost')) +
      group('activity', 'Activity', null, '<div class="tabs" role="group" style="margin-top:0">' + tab('activity', 'history', 'Changes') + tab('activity', 'views', 'Views') + '</div>' +
        (at === 'history' ? '<ul class="rows">' + (A.remote ? db.activity.filter(function (x) { return x.type === 'asset' && x.id === id && !/^(created|updated)$/.test(x.action); }).slice(0, 8).map(function (x) { return '<li><div>' + A.avatar(x.who, 'avatar--sm') + '<span class="grow"><span>' + esc(x.who + ' ' + x.action.replace(/ of$/, '')) + '</span><span class="s">' + A.ago(x.at) + '</span></span></div></li>'; }).join('') : '') + '<li><div>' + A.avatar(a.createdBy, 'avatar--sm') + '<span class="grow"><span>' + esc(a.createdBy) + ' created</span><span class="s">' + A.ago(a.created) + '</span></span></div></li>' +
          (a.updated !== a.created ? '<li><div>' + A.avatar(a.updatedBy || db.user.name, 'avatar--sm') + '<span class="grow"><span>' + esc(a.updatedBy || db.user.short) + ' updated</span><span class="s">' + A.ago(a.updated) + '</span></span></div></li>' : '') + '</ul>'
          : '<p class="muted">' + esc(db.user.short) + ' viewed ' + views + (views === 1 ? ' time' : ' times') + '</p>'));
    if (A.remote) {
      var ips = []; db.networks.forEach(function (n) { (n.addresses || []).forEach(function (x) { if (x.asset === id) ips.push('<li><a href="#/networks/' + n.id + '">' + icon('network', 'icon--sm') + '<span class="grow"><span class="t mono">' + esc(x.address) + '</span><span class="s">' + esc(n.name) + '</span></span></a></li>'); }); });
      if (ips.length) aside = group('ips', 'IP addresses', ips.length, '<ul class="rows">' + ips.join('') + '</ul>') + aside;
    }
    var main = crumbs([[W('Clients'), '#/c'], [c ? c.name : 'Client', '#/c/' + a.company], [l.name, '#/c/' + a.company + '/l/' + l.id], [a.name]]) +
      '<div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon(l.icon) + '</span><h1>' + esc(a.name) + '</h1></div><div class="btn-group">' + recordButtons('asset', id) + asideToggle() + '</div></div>' +
      '<div class="record' + (db.prefs.asideHidden ? ' is-aside-hidden' : '') + '"><div>' + flagBanners('asset', id) + rack + (A.remote ? A.docs.banner('asset', id, a.doc) + (a.doc && a.doc.device ? '' : A.docs.line(a.doc)) : '') + (a.synced ? '<p class="note" style="margin:0 0 12px">' + icon('sync', 'icon--sm') + ' Kept up to date by ' + esc(a.synced) + '. What you type in a field stays; clear the field to let ' + esc(a.synced) + ' fill it again.' + (a.doc && a.doc.device && a.doc.mode !== 'in' ? ' The NinjaOne custom fields ' + (a.doc.mode === 'both' ? 'go both ways' : 'are sent from Atlas') + '.' : '') + '</p>' : '') + '<dl class="card fields" style="margin:0">' + fields + '</dl></div><aside class="record__aside" aria-label="Details">' + aside + '</aside></div>';
    return { nav: 'c', title: a.name, html: shell(clientSidebar(c, 'l:' + a.layout), main), cur: { type: 'asset', id: id } };
  };

  V.password = function (id) {
    var db = A.db, p = A.find(db.passwords, id); if (!p) return notFound('Password');
    var c = A.company(p.company), a = p.asset && A.asset(p.asset), shown = UI.reveal[id];
    var row = function (l, v) { return '<div class="fields__row fields__row--full" style="grid-template-columns:minmax(120px,30%) minmax(0,1fr)"><dt>' + l + '</dt><dd>' + v + '</dd></div>'; };
    var main = crumbs([[W('Clients'), '#/c'], [c.name, '#/c/' + c.id], ['Passwords', '#/c/' + c.id + '/passwords'], [p.name]]) +
      '<div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon('glo:passwords') + '</span><h1>' + esc(p.name) + '</h1></div>' + recordButtons('password', id) + '</div>' + (A.remote ? A.bw.banner(p) : '') + flagBanners('password', id) +
      '<dl class="card fields measure" style="margin:0">' +
      row('Username', '<span class="secret"><span class="mono">' + esc(p.username) + '</span><button type="button" class="btn btn--ghost btn--icon" data-act="copy" data-text="' + esc(p.username) + '" aria-label="Copy username">' + icon('copy', 'icon--sm') + '</button></span>') +
      row('Password', A.remote && !p.hasPassword ? '<span class="muted">Not set</span> ' + (p.synced && !p.synced.writable ? '' : btn('Set a password', 'rec-edit', 'data-type="password" data-id="' + esc(id) + '"', 'key')) :
        '<span class="secret"><span class="mono">' + (shown ? esc(db.passwordNote) : '••••••••••••') + '</span><button type="button" class="btn btn--ghost btn--icon" data-act="reveal" data-id="' + esc(id) + '" aria-label="' + (shown ? 'Hide' : 'Show') + ' password" aria-pressed="' + !!shown + '">' + icon(shown ? 'eyeoff' : 'eye', 'icon--sm') + '</button>' +
        '<button type="button" class="btn btn--ghost btn--icon" ' + (A.remote ? 'data-act="copy-secret" data-kind="password" data-id="' + esc(id) + '"' : 'data-act="demo" data-what="Copying a real password"') + ' aria-label="Copy password">' + icon('copy', 'icon--sm') + '</button></span>' + (A.remote ? A.bw.line(p) : '<p class="small muted">Real secrets are not included in this prototype.</p>')) +
      (A.remote ? A.pw.rows(p) : '') +
      (p.url ? row('URL', '<a href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">' + esc(p.url) + ' ' + icon('external', 'icon--sm') + '</a>') : '') +
      (p.folder ? row('Folder', esc(p.folder)) : '') + (p.pwned > 0 ? row('Leaked', '<strong style="color:var(--danger)">Seen ' + p.pwned.toLocaleString() + ' times in known leaks.</strong> Change it.') : '') + (a ? row('Parent', link('#/a/' + a.id, a.name)) : '') + row('Notes', esc(p.notes).replace(/\n/g, '<br>') || '<span class="muted">—</span>') + '</dl>' + (A.remote ? A.passwordPast(p) + A.docs.password(p) + A.pw.panel(p) + '<div class="measure" style="margin-top:16px">' + A.filesGroup('password', id) + '</div>' : '');
    return { nav: 'c', title: p.name, html: shell(clientSidebar(c, 'passwords'), main), cur: { type: 'password', id: id } };
  };

  V.article = function (id) {
    var db = A.db, a = A.find(db.articles, id); if (!a) return notFound('Article');
    var c = a.company && A.company(a.company);
    var words = String(a.html).replace(/<[^>]+>/g, ' ').split(/\s+/).length, mins = Math.max(1, Math.round(words / 220));
    var cr = c ? [[W('Clients'), '#/c'], [c.name, '#/c/' + c.id], ['Knowledge Base', '#/c/' + c.id + '/kb']].concat(a.folder ? [[a.folder, '#/c/' + c.id + '/kb/' + encodeURIComponent(a.folder)]] : [], [[a.name]]) : [['Knowledge Base', '#/kba'], [a.name]];
    var aside = '<section class="group"><header class="group__head"><strong style="padding:8px">Public Share Link</strong>' + demoBtn('Create Public Share', 'Public sharing') + '</header></section>';
    if (A.remote) aside = A.articleShare(a);
    aside +=
      group('art-related', 'Related Items', A.relCount('article', id), A.relatedBody('article', id)) + (A.remote ? A.filesGroup('article', id) : '') +
      group('art-activity', 'Activity', null, '<ul class="rows"><li><div>' + A.avatar(a.createdBy || 'Atlas', 'avatar--sm') + '<span class="grow"><span>' + (A.remote && a.createdBy ? esc(a.createdBy) + ' created' : 'Created') + '</span><span class="s">' + A.ago(a.created) + '</span></span></div></li></ul>');
    var main = crumbs(cr) + '<div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon('glo:knowledge-base') + '</span><h1>' + esc(a.name) + '</h1></div><div class="btn-group">' + recordButtons('article', id) + asideToggle() + '</div></div>' +
      '<div class="record' + (db.prefs.asideHidden ? ' is-aside-hidden' : '') + '"><div>' + (A.remote ? A.docs.banner('article', id, a.synced) + A.docs.line(a.synced) : '') + flagBanners('article', id) + '<article class="card" style="padding:24px"><p class="small muted" style="margin-bottom:16px">' + mins + ' min. read</p><div class="rich">' + show(a.html) + '</div></article></div>' +
      '<aside class="record__aside" aria-label="Details">' + aside + '</aside></div>';
    return c ? { nav: 'c', title: a.name, html: shell(clientSidebar(c, 'kb'), main), cur: { type: 'article', id: id } }
      : { nav: 'kba', title: a.name, html: '<div class="page">' + main + '</div>', cur: { type: 'article', id: id } };
  };

  V.process = function (id) {
    var db = A.db, p = A.find(db.processes, id); if (!p) return notFound('Process');
    var c = A.company(p.company), done = p.done || {};
    var total = 0, n = 0;
    var tasks = (p.tasks || []).map(function (t, i) {
      return '<section class="group"><header class="group__head"><strong style="padding:8px">' + (i + 1) + '. ' + esc(t.name) + '</strong></header><div class="group__body">' + (t.desc ? '<p class="muted" style="margin-bottom:8px">' + esc(t.desc) + '</p>' : '') +
        (t.subs || []).map(function (s, j) { var k = i + '.' + j; total++; if (done[k]) n++; return '<label class="check"><input type="checkbox" data-act="proc-task" data-id="' + esc(id) + '" data-key="' + k + '"' + (done[k] ? ' checked' : '') + '>' + esc(s) + '</label>'; }).join('') + '</div></section>';
    }).join('');
    var main = crumbs([[W('Clients'), '#/c'], [c.name, '#/c/' + c.id], ['Processes', '#/c/' + c.id + '/processes'], [p.name]]) +
      '<div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon('glo:process-completion') + '</span><h1>' + esc(p.name) + '</h1></div><div class="btn-group">' + demoBtn('Start Run', 'Starting a tracked process run', 'play') + '</div></div>' +
      '<p class="page-desc">' + p.runs + (p.runs === 1 ? ' run' : ' runs') + ' · ' + n + ' of ' + total + ' subtasks ticked in this browser</p><div class="measure">' + (tasks || '<div class="card"><div class="empty"><p>No tasks</p></div></div>') + '</div>';
    return { nav: 'c', title: p.name, html: shell(clientSidebar(c, 'processes'), main) };
  };

  V.rack = function (id) {
    var r = A.find(A.db.racks, id); if (!r) return notFound('Rack');
    var c = A.company(r.company);
    var main = crumbs([[W('Clients'), '#/c'], [c.name, '#/c/' + c.id], ['Racks', '#/c/' + c.id + '/racks'], [r.name]]) + '<div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon('glo:racks') + '</span><h1>' + esc(r.name) + '</h1></div><div class="btn-group">' + editButtons('rack', r.id) + '</div></div>' + rackView(r);
    return { nav: 'c', title: r.name, html: shell(clientSidebar(c, 'racks'), main) };
  };

  /* ================= global ================= */
  V.global = function (key, sub) {
    var db = A.db, main, title = 'Global', cur = key, base = [['Global', '#/global']];
    var find = function (list) { return list.filter(function (x) { return x[0] === key; })[0]; };
    if (!key) {
      main = '<h1 style="margin-bottom:16px">Global</h1><h2 class="section-title">Core</h2>' + linkCards('#/global/', said(GLOBAL_CORE)) + '<h2 class="section-title">Documentation Tools</h2>' + linkCards('#/global/', said(built(GLOBAL_TOOLS))) +
        A.layoutGroups().map(function (gr) { return '<h2 class="section-title">' + esc(gr[0]) + '</h2>' + linkCards('#/global/l/', gr[1].map(function (l) { return [l.id, l.name, l.icon, l.desc]; })); }).join('');
    } else if (key === 'l') {
      var l = A.layout(sub); if (!l) return notFound('Asset layout');
      title = l.name; cur = 'l:' + l.id; main = listHead(base.concat([[title]]), l.icon, title, about(l)) + assetsTable('g-as-' + l.id, l, assetsIn(l.id), true);
    } else {
      var m = find(said(GLOBAL_CORE)) || find(said(built(GLOBAL_TOOLS))); if (!m) return notFound('Page');
      title = m[1]; var head = listHead(base.concat([[title]]), m[2], title, m[3], key === 'websites' ? serverBtn('Find websites', 'web-find', '', 'search') : '');
      if (key === 'passwords') main = head + (A.remote && db.passwordAccess !== 'all' ? '<p class="note" style="margin:0 0 16px">' + icon('lock', 'icon--sm') + ' ' + W(db.passwordAccess.length ? 'You see the passwords of ' + db.passwordAccess.length + (db.passwordAccess.length === 1 ? ' client' : ' clients') + '. Those of the others are hidden from you.' : 'You have no access to any client’s passwords. An administrator can give it to you through a group.') + '</p>' : '') + passwordsTable('g-pw', db.passwords, true);
      else if (key === 'networks') main = head + networksTable('g-net', db.networks, true);
      else if (key === 'racks') main = head + racksTable('g-rack', db.racks, true);
      else if (key === 'websites') main = head + websitesTable('g-web', db.websites, true);
      else if (key === 'expirations') main = head + expirationsTable('g-exp', db.expirations, true);
      else if (key === 'flag-review') main = head + A.table({ id: 'g-flags', rows: db.flags.filter(function (f) { return A.info(f.type, f.record); }), rowId: function (f) { return f.id; }, bulk: [{ label: 'Remove flags', act: 'del-flags' }],
        columns: [
          { key: 'item', label: 'Flagged Item', get: function (f) { return A.info(f.type, f.record).name; }, html: function (f) { var i = A.info(f.type, f.record); return link(i.href, i.name); } },
          { key: 'client', label: W('Client'), get: function (f) { var i = A.info(f.type, f.record); return i.companyName || i.name; } },
          { key: 'date', label: 'Date Flagged', html: function (f) { return A.date(f.date); } },
          { key: 'type', label: 'Item Type', get: function (f) { return f.type.charAt(0).toUpperCase() + f.type.slice(1); } },
          { key: 'flag', label: 'Flag Name', get: function (f) { return A.flagType(f.flag).name; }, html: function (f) { return A.flagPills([f]); } },
          { key: 'desc', label: 'Description', clip: true, low: 1 }, { key: 'by', label: 'User', low: 2 }
        ], filters: [{ key: 'flag', label: 'Flag Name', get: function (f) { return A.flagType(f.flag).name; } }, { key: 'type', label: 'Item Type', get: function (f) { return f.type.charAt(0).toUpperCase() + f.type.slice(1); } }] });
      else if (key === 'process-completion') main = head + A.table({ id: 'g-proc', rows: db.processes, rowId: function (p) { return p.id; },
        columns: [{ key: 'name', label: 'Process Name', html: function (p) { return link('#/processes/' + p.id, p.name); } }, clientCol(), { key: 'runs', label: 'Number of Runs' }, { key: 'complete', label: '% Run Completed', html: function (p) { return p.complete + '%'; } }, { key: 'created', label: 'Created', html: function (p) { return A.date(p.created); } }] });
      else if (key === 'documentation-quality') main = head + A.table({ id: 'g-quality', rows: db.companies.filter(function (c) { return !c.archived; }), rowId: function (c) { return c.id; }, search: false,
        columns: [{ key: 'name', label: W('Client Name'), html: function (c) { return link('#/c/' + c.id, c.name); } }, A.remote ? { key: 'filled', label: 'Layouts in use', get: function (c) { var used = {}; db.assets.forEach(function (a) { if (a.company === c.id) used[a.layout] = 1; }); return Object.keys(used).length; } } : { key: 'rating', label: 'Rating', get: function () { return 5; } }].concat(db.layouts.map(function (l) {
          return { key: 'l-' + l.id, label: l.name, get: function (c) { return db.assets.filter(function (a) { return a.company === c.id && a.layout === l.id; }).length; } };
        })) });
      else main = head + '<div class="card"><div class="empty"><p>' + (key === 'leaderboard' ? 'Scores are calculated on the server and are not part of this prototype.' : 'None') + '</p></div></div>';
    }
    return { nav: 'global', title: title, html: shell(globalSidebar(cur), main) };
  };

  /* ================= central KB / vault ================= */
  V.kb = function () {
    var db = A.db, t = tabState('kb', 'active');
    var rows = db.articles.filter(function (a) { return !a.company && (t === 'archived' ? a.archived : !a.archived); });
    return { nav: 'kba', title: 'Knowledge Base', html: '<div class="page"><div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon('glo:knowledge-base') + '</span><h1>Knowledge Base</h1></div><div class="btn-group">' + btn('New Article', 'new-article', 'data-company=""', 'plus', 'btn--primary') + '</div></div>' +
      '<div class="tabs" role="group">' + tab('kb', 'active', 'Active') + tab('kb', 'archived', 'Archived') + '</div>' + articlesTable('kb-central-' + t, rows) + '</div>' };
  };
  V.vault = function () {
    var db = A.db, filed = A.remote && db.vault.some(function (v) { return v.folder; });
    return { nav: 'vault', title: 'My Vault', html: '<div class="page"><div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon('lock') + '</span><h1>My Vault</h1></div><div class="btn-group">' +
      demoBtn('New Folder', 'Vault folders', 'folder') + demoBtn('Export', 'Exporting the vault', 'file') + demoBtn('Bulk Import', 'Bulk import', 'file') + serverBtn('New Folder', 'folder-new', 'data-kind="vault"', 'folder') + serverBtn('Export', 'vault-export', '', 'download') + serverBtn('Bulk Import', 'vault-import', '', 'upload') + btn('New', 'new-vault', '', 'plus', 'btn--primary') + '</div></div>' +
      (A.remote ? A.folders.bar('vault', db.vault) : '') + A.table({ id: 'vault', rows: db.vault, rowId: function (v) { return v.id; }, filters: filed ? [{ key: 'folder', label: 'Folder', get: function (v) { return v.folder || ''; } }] : [], bulk: (A.remote ? [{ label: 'Move to folder', act: 'folder:vault' }] : []).concat([{ label: 'Delete', act: 'del-vault' }]), empty: 'Logins that are yours alone. Nobody else sees them, administrators included.', add: serverBtn('New Entry', 'new-vault', '', 'plus') + serverBtn('Bulk Import', 'vault-import', '', 'upload'),
        columns: [{ key: 'name', label: 'Name' }, { key: 'username', label: 'Username', html: function (v) { return '<span class="secret"><span class="mono">' + esc(v.username) + '</span><button type="button" class="btn btn--ghost btn--icon" data-act="copy" data-text="' + esc(v.username) + '" aria-label="Copy username">' + icon('copy', 'icon--sm') + '</button></span>'; } }, { key: 'notes', label: 'Notes', clip: true }].concat(filed ? [{ key: 'folder', label: 'Folder' }] : []).concat(A.remote ? [{ key: 'actions', label: '', sort: false, hide: false, html: function (v) {
          var R = 'data-kind="vault" data-id="' + esc(v.id) + '"';
          return '<span class="btn-group">' + (v.hasPassword ? serverBtn('Copy password', 'copy-secret', R, 'copy') : '') + serverBtn('Edit', 'mut-edit', R, 'edit') + '</span>';
        } }] : []) }) + '</div>' };
  };

  /* ================= admin ================= */
  V.admin = function (key) {
    var db = A.db, main, title = 'Admin', item = null;
    ADMIN.forEach(function (g) { g[1].forEach(function (x) { if (x[0] === key) item = x; }); });
    if (A.remote && NOT_BUILT[key]) return notFound('Page');
    if (!key) main = '<h1 style="margin-bottom:16px">Admin</h1>' + ADMIN.map(function (g) { return '<h2 class="section-title">' + esc(g[0]) + '</h2>' + linkCards('#/admin/', built(g[1])); }).join('');
    else if (!item) return notFound('Page');
    else {
      title = item[1]; var head = listHead([['Admin', '#/admin'], [title]], item[2], title, item[3]);
      if (key === 'users') main = head + A.table({ id: 'ad-users', rows: db.users, rowId: function (u) { return u.name; }, columns: [{ key: 'name', label: 'Name', html: function (u) { return '<span style="display:inline-flex;align-items:center;gap:8px">' + A.avatar(u.name, 'avatar--sm') + esc(u.name) + '</span>'; } }, { key: 'email', label: 'Email' }, { key: 'groups', label: 'Groups' }, { key: 'role', label: 'Role' }, { key: 'last', label: 'Last login' }] });
      else if (key === 'flags') main = head + A.table({ id: 'ad-flags', rows: db.flagTypes, rowId: function (f) { return f.id; }, search: false,
        columns: [{ key: 'name', label: 'Flag', html: function (f) { return A.flagPills([{ flag: f.id }]); } }, { key: 'color', label: 'Color' }, { key: 'used', label: 'In use', get: function (f) { return db.flags.filter(function (x) { return x.flag === f.id; }).length; } }] });
      else if (key === 'asset-layouts') main = head + A.table({ id: 'ad-layouts', rows: db.layouts, rowId: function (l) { return l.id; },
        columns: [{ key: 'name', label: 'Name', html: function (l) { return '<a href="#/global/l/' + l.id + '" style="display:inline-flex;align-items:center;gap:8px">' + icon(l.icon, 'icon--sm') + esc(l.name) + '</a>'; } }, { key: 'desc', label: 'Description', clip: true }, { key: 'fields', label: 'List columns', get: function (l) { return (l.cols || []).join(', '); }, clip: true }, { key: 'count', label: 'Assets', get: function (l) { return db.assets.filter(function (a) { return a.layout === l.id; }).length; } }] });
      else if (key === 'activity-logs') main = head + A.table({ id: 'ad-logs', rows: db.activity, rowId: function (e) { return e.at + e.title; },
        columns: [{ key: 'title', label: 'Record', html: function (e) { var i = e.type ? A.info(e.type, e.id) : null; return i ? link(i.href, e.title) : esc(e.title); } }, { key: 'client', label: W('Client'), get: function (e) { var c = e.company && A.company(e.company); return c ? c.name : ''; } }, { key: 'action', label: 'Action' }, { key: 'who', label: 'Users' }, { key: 'at', label: 'When', html: function (e) { return A.date(e.at, true); } }],
        filters: [{ key: 'action', label: 'Action', get: function (e) { return e.action; } }] });
      else if (key === 'integrations') main = head + '<div class="linkcards">' + db.integrations.map(function (i) { return '<div class="linkcard"><span class="icon-tile">' + icon('plug') + '</span><span><strong>' + esc(i.name) + '</strong><p>Active · next run at ' + esc(i.next) + '</p><p>' + demoBtn('Configure', 'Configuring an integration') + '</p></span></div>'; }).join('') + '</div>';
      else main = head + '<div class="card"><div class="empty">' + icon(item[2], 'icon--lg') + '<p>This settings page is a placeholder in the prototype.</p></div></div>';
    }
    return { nav: 'admin', title: title, html: shell(adminSidebar(key), main) };
  };

  /* ================= advanced search ================= */
  V.search = function () {
    var s = UI.adv, db = A.db, res = A.search(s.q, { layout: s.layout });
    if (s.ctype) res.company = res.company.filter(function (i) { return i.rec.type === s.ctype; });
    var best = A.bestFirst(res)[0][0]; if (!s.picked && res[best].length && (!s.layout || !(res[s.tab] || []).length)) s.tab = best;
    var list = res[s.tab] || [], full = A.SCOPES.slice(1).filter(function (x) { return res[x[0]].length; });
    var tabs = A.SCOPES.slice(1).map(function (x) { return '<button type="button" data-act="adv-tab" data-key="' + x[0] + '" aria-pressed="' + (s.tab === x[0]) + '">' + icon(x[2], 'icon--sm') + esc(W(x[1])) + count(res[x[0]].length) + '</button>'; }).join('');
    var body = !s.q.trim() ? '<div class="empty"><h2>Search everything</h2><p>Names, fields, serial numbers, IP addresses and notes</p></div>'
      : !list.length ? '<div class="empty"><h2>Nothing here</h2><p>' + (full.length ? 'There are results under ' + full.map(function (x) { return esc(W(x[1])); }).join(', ') + '.' : 'Atlas looked in names, fields, notes and addresses. Check the spelling, or try a part of the word.') + '</p></div>'
      : '<ul class="rows" style="padding:8px">' + list.map(function (i) { return '<li class="has-copies"><a href="' + i.href + '">' + icon(i.icon) + '<span class="grow"><span class="t">' + esc(i.name) + '</span><span class="s">' + esc([i.companyName || i.kind, i.found].filter(Boolean).join(' · ')) + '</span></span></a>' + (i.type === 'password' ? A.copyButtons(i.rec) : '') + '</li>'; }).join('') + '</ul>';
    var opt = function (v, l, cur) { return '<option value="' + esc(v) + '"' + (cur === v ? ' selected' : '') + '>' + esc(l) + '</option>'; };
    return { nav: '', title: 'Advanced Search', html: '<div class="page"><h1 style="margin-bottom:16px">Search</h1>' +
      '<label class="toolbar__search" style="max-width:none;margin-bottom:12px">' + icon('search', 'icon--sm') + '<span class="sr-only">Search everything</span><input type="search" id="adv-q" placeholder="Search" value="' + esc(s.q) + '" data-act="adv-q">' +
      local('<button type="button" class="btn btn--ghost" data-act="demo" data-what="AI Search">' + icon('sparkle', 'icon--sm') + 'AI Search</button>') + '</label>' +
      '<div class="record"><div><div class="tabs" role="group" style="margin-top:0">' + tabs + '</div><div class="card">' + body + '</div></div>' +
      '<aside class="record__aside card" style="padding:16px" aria-label="Filters"><h2 style="margin-bottom:12px">Filters</h2>' +
      local('<label class="check"><input type="checkbox" data-act="demo-check" data-what="The museum">Include museum</label>') +
      W('<label class="field" style="margin-top:12px"><span>Client Type</span><select data-act="adv-ctype">') + opt('', 'All types', s.ctype) + opt('Client', 'Client', s.ctype) + '</select></label>' +
      '<label class="field"><span>Asset Layout</span><select data-act="adv-layout">' + opt('', 'All layouts', s.layout) + db.layouts.map(function (l) { return opt(l.id, l.name, s.layout); }).join('') + '</select></label>' +
      '<button type="button" class="btn btn--ghost" data-act="adv-clear">Clear All</button></aside></div></div>' };
  };

  /* helpers shared with app-more.js */
  A.h = { flagCol: flagCol, labelFilter: labelFilter, globalSidebar: globalSidebar, link: link, crumbs: crumbs, btn: btn, demoBtn: demoBtn, local: local, serverBtn: serverBtn, editButtons: editButtons, count: count, tab: tab, tabState: tabState, notFound: notFound, shell: shell, sideGroup: sideGroup, sideItem: sideItem, clientSidebar: clientSidebar, adminSidebar: adminSidebar, listHead: listHead, group: group, recordButtons: recordButtons, flagBanners: flagBanners, NOT_BUILT: NOT_BUILT, articlesTable: articlesTable, byCompany: byCompany, ADMIN: ADMIN };
})();
