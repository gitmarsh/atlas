/* Screens: sign-in, dashboard, clients, client workspace, records, global, knowledge base, vault, admin, search. */
(function () {
  'use strict';
  var W = window.App.words, A = window.App, esc = A.esc, icon = A.icon;
  var V = A.views = {};
  var UI = A.ui = { search: { q: '', scope: '', comp: false, museum: false, idx: -1 }, adv: { q: '', tab: 'asset', comp: false, layout: '', ctype: '' }, tabs: {}, reveal: {} };

  function link(href, text) { return '<a href="' + href + '">' + esc(text) + '</a>'; }
  function crumbs(items) {
    return '<nav aria-label="Breadcrumb"><ul class="breadcrumb">' + items.map(function (i) { return i[1] ? '<li>' + link(i[1], i[0]) + '</li>' : '<li aria-current="page" title="' + esc(i[0]) + '"><span>' + esc(i[0]) + '</span></li>'; }).join('') + '</ul></nav>';
  }
  /* The head of a record says what it is, so that a long name never runs into the buttons. The name is the last part of the
     breadcrumb; here only a screen reader and paper get it. Articles keep their name as the title: it is part of the text. */
  function recordTitle(ic, type, name) {
    return '<div class="titlebar__name"><span class="icon-tile">' + icon(ic) + '</span><h1>' + esc(type) + '<span class="sr-only">: ' + esc(name) + '</span></h1></div>';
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
  /* The logo: the own one of this installation, or that of Atlas for a light and a dark ground. */
  function brand(key, w, h) { var own = A.branding && A.branding[key]; return '<img src="' + (own ? esc(own) : 'assets/brand/img/atlas-logo-' + (A.dark() ? 'dark' : 'light') + '.webp') + '" alt="' + (own ? esc(A.db.instance) : 'Atlas by Ariat Systems') + '"' + (own ? '' : ' width="' + w + '" height="' + h + '"') + '>'; }
  function modeButton(dark, opt) { var say = 'Switch to ' + (dark ? 'light' : 'dark') + ' mode'; return '<button type="button" class="tool-btn' + (opt ? ' tool-btn--opt' : '') + '" data-act="theme" aria-label="' + say + '" title="' + say + '">' + icon(dark ? 'sun' : 'moon') + '</button>'; }
  V.header = function (nav) {
    var db = A.db, s = UI.search, sc = A.SCOPES.filter(function (x) { return x[0] === s.scope; })[0] || A.SCOPES[0];
    var navLinks = function () { return NAV.filter(function (n) { return (n[0] !== 'admin' || A.isAdmin()) && (n[0] !== 'ai' || A.remote) && !off(n[0]); }).map(function (n) { return '<a href="' + n[2] + '"' + (nav === n[0] ? ' aria-current="page"' : '') + '>' + esc(W(n[1])) + '</a>'; }).join(''); };
    var dark = A.dark(), notes = A.remote && db.settings.sharing !== false;
    var exp = expiringSoon().map(function (e) { var a = expOf(e); return a ? '<a class="menu__item" href="' + expHref(e) + '">' + icon('calendar') + '<span class="grow">' + esc(a.name) + '<span class="sub">' + esc(e.type) + ' · ' + A.daysHtml(e.date) + '</span></span></a>' : ''; }).join('');
    return '<header class="header">' +
      '<button type="button" class="skip" data-act="skip">Skip to the content</button><button type="button" class="tool-btn header__menu-btn" data-act="mobile-nav" aria-label="Toggle navigation">' + icon('menu') + '</button>' +
      '<a class="header__logo" href="#/dashboard" aria-label="' + esc(db.instance) + ' dashboard">' + brand('header', 127, 54) + '</a>' +
      '<nav class="header__nav" aria-label="Sections">' + navLinks() + '</nav>' +
      '<div class="header__search" id="hsearch">' +
        '<div class="search-bar">' +
          A.menu('scope', icon(s.scope ? sc[2] : 'search') + icon('chev', 'icon--sm'), 'class="scope-btn" aria-label="Search scope: ' + esc(W(sc[1])) + '"',
            A.SCOPES.map(function (x) { return '<button type="button" class="menu__item" data-act="scope" data-key="' + x[0] + '">' + icon(x[2]) + esc(W(x[1])) + '</button>'; }).join(''), true) +
          '<input type="search" id="hq" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="hits" aria-haspopup="grid" aria-autocomplete="list" aria-label="Search" title="Press / to search" placeholder="Search' + (window.innerWidth < 640 ? '' : ' ' + esc(W(sc[1]).toLowerCase())) + '" value="' + esc(s.q) + '">' +
        '</div>' +
        '<div class="search-panel" id="hpanel" hidden></div>' +
      '</div>' +
      '<div class="header__tools">' +
        A.menu('recents', icon('clock'), 'class="tool-btn tool-btn--opt" aria-label="Recent" title="Recent"', '<h3>Recent</h3>' + recordItems(db.recents, 'Nothing viewed yet')) +
        A.menu('favs', icon('heart'), 'class="tool-btn tool-btn--opt" aria-label="Favorites" title="Favorites"', '<h3>Favorites</h3>' + recordItems(db.favorites, 'No favorites yet')) +
        A.menu('exp', icon('calendar'), 'class="tool-btn tool-btn--opt" aria-label="Overdue and expiring soon" title="Overdue and expiring soon"', '<h3>Overdue and expiring soon</h3>' + (exp || '<p class="menu__empty">Nothing expires in the next 30 days</p>')) +
        modeButton(dark, true) +
        A.menu('account', A.avatar(db.user.name), 'class="tool-btn" aria-label="Your account"',
          '<h3>' + esc(db.user.name || 'Account') + '</h3>' +
          '<button type="button" class="menu__item" data-act="profile">' + icon('edit') + 'Edit profile</button>' + (A.remote ? '<a class="menu__item" href="#/tasks">' + icon('check') + 'My tasks</a>' : '') + (notes ? '<button type="button" class="menu__item" data-act="note-new">' + icon('send') + 'New secure note</button>' : '') +
          '<button type="button" class="menu__item tool-btn--phone" data-act="theme">' + icon(dark ? 'sun' : 'moon') + (dark ? 'Light mode' : 'Dark mode') + '</button><button type="button" class="menu__item" data-act="compact" aria-pressed="' + !!db.prefs.compact + '">' + icon('menu') + '<span class="grow">Compact rows</span>' + (db.prefs.compact ? icon('check', 'icon--sm') : '') + '</button>' +
          '<div class="menu__sep"></div>' +
          (A.remote ? '<a class="menu__item" href="#/help">' + icon('book') + 'Help</a>' : '') + '<button type="button" class="menu__item" data-act="shortcuts">' + icon('keyboard') + '<span class="grow">Shortcuts</span><span class="kbd">CTRL</span><span class="kbd">/</span></button>' +
          local('<button type="button" class="menu__item" data-act="reset">' + icon('redo') + 'Reset demo data</button>') +
          '<div class="menu__sep"></div>' +
          '<button type="button" class="menu__item" data-act="signout">' + icon('logout') + 'Sign out</button>' +
          (A.remote ? '' : '<p class="menu__foot">Prototype · data stays in this browser</p>')) +
      '</div></header>' +
      '<nav class="mobile-nav' + (UI.mobileNav ? ' is-open' : '') + '" aria-label="Sections">' + navLinks() + (UI.mobileNav ? '<div class="mobile-nav__more">' + (notes ? '<button type="button" class="btn" data-act="note-new">' + icon('send', 'icon--sm') + 'New secure note</button>' : '') + '<details><summary>' + icon('calendar', 'icon--sm') + 'Overdue and expiring soon</summary>' + (exp || '<p class="menu__empty">Nothing in the next 30 days</p>') + '</details><details><summary>' + icon('heart', 'icon--sm') + 'My favorites</summary>' + recordItems(db.favorites, 'No favorites yet') + '</details><details open><summary>' + icon('clock', 'icon--sm') + 'My recents</summary>' + recordItems(db.recents, 'Nothing viewed yet') + '</details></div>' : '') + '</nav>';
  };

  var LOOKED = 'Atlas looked in names, fields, notes and addresses. Check the spelling, or try a part of the word.';
  /* A result is a row of a grid, so that a screen reader also reaches the copy buttons beside the name. */
  function searchHit(n, i, sub, old) {
    return '<div class="search-hit" role="row"><div class="search-hit__name" role="gridcell" id="hit-' + n + '"><a class="menu__item" href="' + esc(i.href) + '">' + icon(i.icon) + '<span class="grow">' + esc(i.name) + (sub ? '<span class="sub">' + esc(sub) + '</span>' : '') + '</span></a></div>' + (!old && i.type === 'password' && i.rec.hasPassword ? '<div role="gridcell">' + A.copyButtons(i.rec) + '</div>' : '') + '</div>';
  }
  /* header search panel (updated in place while typing) */
  V.searchPanel = function () {
    var s = UI.search, res = A.search(s.q, { scope: s.scope }), total = 0, body = '', n = 0;
    A.bestFirst(res).forEach(function (sc) {
      var list = res[sc[0]]; total += list.length; if (!list.length) return;
      body += '<section class="search-group" role="rowgroup" aria-label="' + esc(W(sc[1])) + '"><h3 role="presentation">' + icon(sc[2], 'icon--sm') + esc(W(sc[1])) + ' (' + list.length + ')</h3>' + list.slice(0, 6).map(function (i) {
        var sub = [i.companyName, i.found].filter(Boolean).join(' · ');
        return searchHit(n++, i, sub);
      }).join('') + (list.length > 6 ? '<div role="row"><div role="gridcell" id="hit-' + n++ + '"><a class="menu__item small" href="#/search" data-act="s-adv" data-key="' + sc[0] + '">All ' + list.length + ' in ' + esc(W(sc[1])) + '</a></div></div>' : '') + '</section>';
    });
    var old = A.remote && s.q.trim() && (s.museum || !total) ? A.searchMuseum(s.q) : [];
    if (old.length) body += '<section class="search-group" role="rowgroup" aria-label="Archived"><h3 role="presentation">' + icon('folder', 'icon--sm') + 'Archived (' + old.length + ')</h3>' + old.slice(0, 6).map(function (i) { return searchHit(n++, i, i.companyName, true); }).join('') + '</section>';
    total += old.length;
    var blank = !s.q.trim() ? '<div class="search-panel__blank"><p>' + W('Type a name, a serial number, an IP address or a word from a note') + '</p></div>' : total ? '' : '<div class="search-panel__blank"><p>Nothing found for “' + esc(s.q.trim()) + '”' + (s.scope ? ' in ' + esc(W(A.SCOPES.filter(function (x) { return x[0] === s.scope; })[0][1])) : '') + '</p>' + (s.scope ? '<button type="button" class="btn" data-act="scope" data-key="">Search everything</button>' : '<p class="small muted">' + LOOKED + '</p>') + '</div>', rows = s.q.trim() ? body : recentHits();
    return '<div class="search-panel__top"><span class="small" role="status">' + (s.q.trim() ? total + (total === 1 ? ' result' : ' results') : 'Search') + '</span>' +
      '<span class="btn-group"><button type="button" class="chip" data-act="s-chip" data-key="museum" aria-pressed="' + s.museum + '">Archived too</button><a class="small" href="#/search" data-act="s-adv">Advanced search</a></span></div>' +
      '<div class="search-panel__body">' + blank + '<div id="hits"' + (rows ? ' role="grid" aria-label="Results"' : '') + '>' + rows + '</div></div>' +
      '<div class="search-panel__foot"><span><span class="kbd">↑↓</span> Navigate</span><span><span class="kbd">↵</span> Select</span><span><span class="kbd">Esc</span> Close</span></div>';
  };
  /* Before anything is typed: where somebody was last, which is where they mostly want to go. */
  function recentHits() { var l = A.db.recents.slice(0, 6).map(function (x) { return A.info(x.type, x.id); }).filter(Boolean); return l.length ? '<section class="search-group" role="rowgroup" aria-label="Recent"><h3 role="presentation">' + icon('clock', 'icon--sm') + 'Recent</h3>' + l.map(function (i, k) { return searchHit(k, i, i.companyName); }).join('') + '</section>' : ''; }
  /* User name and password to the clipboard, without opening the record. */
  A.copyButtons = function (p) {
    var one = function (word, what, attrs) { return '<button type="button" class="btn btn--ghost btn--copy" ' + attrs + ' aria-label="Copy the ' + what + ' of ' + esc(p.name) + '" title="Copy the ' + what + '">' + icon('copy', 'icon--sm') + word + '</button>'; };
    return '<span class="copies">' + (p.username ? one('User', 'user name', 'data-act="copy" data-text="' + esc(p.username) + '"') : '') +
      (!A.remote ? '' : p.hasPassword ? one('Password', 'password', 'data-act="copy-secret" data-kind="password" data-id="' + esc(p.id) + '"') : '<span class="copies__none">No password</span>') + '</span>';
  };

  /* ================= sign-in ================= */
  /* Every step of signing in stands in the same place; app-account.js adds the ones after the password. */
  A.authPage = function (title, sub, body) {
    return '<main class="auth"><div class="auth__mode">' + modeButton(A.dark()) + '</div><div class="auth__card"><div class="auth__brand">' + brand('signin', 290, 123) + '</div><h1>' + title + '</h1>' + (sub ? '<p class="auth__sub">' + sub + '</p>' : '') + body + '</div></main>';
  };
  /* The first sight of the sign-in page: the ball comes rolling over the arch and settles, once per visit. The form can be used
     all the while. The layer is one element that moves along when the page is drawn anew, so a next step does not start it again. */
  var scene = null, arrived = false;
  /* Where the middle of the ball is along the top of the arch, in pixels of the 2688 x 1520 picture. The last is its place. */
  var ROLL = [[-130, 432], [71, 326], [296, 222], [500, 152], [624, 121], [738, 108], [839, 113], [920, 131], [1000, 157], [1054, 186]];
  function rolling() {
    var last = ROLL[ROLL.length - 1], far = [0], out = [], all, n = 40;
    for (var i = 1; i < ROLL.length; i++) far.push(far[i - 1] + Math.hypot(ROLL[i][0] - ROLL[i - 1][0], ROLL[i][1] - ROLL[i - 1][1]));
    all = far[far.length - 1];
    function at(d) { var k = 1; while (k < far.length - 1 && far[k] < d) k++; var t = (d - far[k - 1]) / (far[k] - far[k - 1]), a = ROLL[k - 1], b = ROLL[k]; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
    for (var j = 0; j <= n; j++) {
      /* Slower the higher it gets, over the top, and one small rock back when it meets the arch in front. */
      var t = j / n, d = t < 0.82 ? 1 - Math.pow(1 - t / 0.82, 2.2) * (1 - 0.12 * t) : 1 - 0.016 * Math.sin(Math.PI * (t - 0.82) / 0.18), p = at(all * d);
      out.push({ transform: 'translate(' + ((p[0] - last[0]) / 26.88).toFixed(3) + '%,' + ((p[1] - last[1]) / 15.2).toFixed(3) + '%)' });
    }
    return out;
  }
  A.arrive = function () {
    var page = document.querySelector('main.auth'); if (!page) { if (scene) scene.remove(); return; }
    if (scene) { page.insertBefore(scene, page.firstChild); return; }
    if (arrived) return; arrived = true;
    if (!Element.prototype.animate || !matchMedia('(min-width: 761px) and (prefers-reduced-motion: no-preference)').matches) return;
    scene = document.createElement('div'); scene.className = 'auth__scene'; scene.setAttribute('aria-hidden', 'true'); scene.innerHTML = '<div class="auth__fit"><i class="auth__behind"></i><i class="auth__roll"><b></b></i></div><div class="auth__shade"></div>';
    page.insertBefore(scene, page.firstChild);
    function gone() { if (scene) { scene.remove(); scene = null; } }
    var pics = [getComputedStyle(page).backgroundImage, getComputedStyle(scene.querySelector('.auth__behind')).backgroundImage, getComputedStyle(scene.querySelector('b')).backgroundImage].map(function (u) { var i = new Image(); i.src = (/url\("([^"]+)"\)/.exec(u) || [])[1] || ''; return i.decode(); });
    /* Slow line or a picture missing: the page as it is, without the show. */
    Promise.race([Promise.all(pics), new Promise(function (_, no) { setTimeout(no, 1200); })]).then(function () {
      if (!scene) return;
      scene.querySelector('.auth__shade').animate([{ transform: 'translateX(-38%)' }, { transform: 'translateX(60%)' }], { duration: 1100, easing: 'cubic-bezier(.3, 0, .2, 1)', fill: 'forwards' });
      scene.querySelector('.auth__roll').animate(rolling(), { duration: 1500, fill: 'both' }).finished.then(function () { return scene && scene.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: 'forwards' }).finished; }).then(gone, gone);
    }, gone);
  };
  /* The arch below the name of the section: it swings over from the section somebody comes from. */
  var arch = null;
  A.moveArch = function () {
    var a = document.querySelector('.header__nav a[aria-current="page"]'), old = arch; if (!a || !a.offsetWidth) { arch = null; return; }
    var now = { key: a.getAttribute('href'), x: a.offsetLeft + 8, w: a.offsetWidth - 16, t: 0 }; arch = now;
    if (!a.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    /* Drawn anew on the way: it goes on from where it is. */
    if (old && old.key === now.key) { if (!old.from || performance.now() - old.t > SWING) return; now.from = old.from; now.t = old.t; }
    else { now.from = old && { x: old.x, w: old.w }; now.t = performance.now(); }
    var f = now.from, dx = f ? f.x + f.w / 2 - now.x - now.w / 2 : 0, wide = Math.abs(dx) + (f ? (f.w + now.w) / 2 : 0);
    var run = a.animate(f ? [
      { transform: 'translateX(' + dx + 'px) scaleX(' + f.w / now.w + ')', easing: 'cubic-bezier(.45, 0, .7, .6)' },
      { transform: 'translateX(' + dx / 2 + 'px) scale(' + Math.min(wide / now.w, 5) + ', 1.25)', offset: 0.4, easing: 'cubic-bezier(.16, 1, .3, 1)' },
      { transform: 'none' }
    ] : [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: SWING, easing: f ? 'linear' : 'cubic-bezier(.16, 1, .3, 1)', pseudoElement: '::after' });
    run.currentTime = performance.now() - now.t;
  };
  var SWING = 460;
  V.login = function () {
    return { bare: true, title: 'Sign in', html: A.authPage('Sign in', '', '<form id="login-pass"><label class="field"><span>Email</span><input type="email" id="login-mail" autocomplete="username" required' + (A.loginEmail ? '' : ' autofocus') + ' value="' + esc(A.loginEmail || '') + '"></label>' +
      '<label class="field"><span>Password</span><input type="password" id="login-password" autocomplete="current-password" required' + (A.loginEmail ? ' autofocus' : '') + '></label>' +
      '<div class="auth__row"><label class="check"><input type="checkbox" id="login-keep"' + (A.loginKeep ? ' checked' : '') + '>Keep me signed in</label>' + (A.remote && A.forgot ? '<a href="#/login/forgot">Forgot password?</a>' : '') + '</div>' +
      '<button type="submit" class="btn btn--primary btn--block">Sign in</button>' + (A.remote ? '' : '<p class="note"><strong>Prototype.</strong> Nothing you type is checked, sent or stored. Any password opens the dashboard.</p>') + '</form>') };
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
      return total && done < total ? { lead: A.arc(done / total), title: p.name, sub: (c ? c.name + ' · ' : '') + done + ' of ' + total + ' done · started ' + A.ago(r.started), href: '#/processes/' + p.id } : null;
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
      '<div class="hello"><h1>Hi, ' + esc(db.user.first) + '</h1>' +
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
      A.block('sync', 'Integrations', A.rowList(db.integrations.map(function (i) { return { icon: i.error ? 'alert' : 'check', title: i.name, sub: runState(i) }; }), 'No provider is connected'), A.isAdmin() ? link('#/admin/integrations', 'View all') : '') +
      (A.remote && !A.db.settings.pwnedCheck ? '' : A.block('alert', 'Pwned Passwords', A.rowList(db.passwords.filter(function (p) { return p.pwned > 0; }).map(function (p) { return { icon: 'alert', title: p.name, sub: 'Seen in leaks ' + p.pwned.toLocaleString() + ' times', href: '#/passwords/' + p.id }; }), 'None was found in known leaks'), link('#/global/passwords', 'View all'))) +
      A.block('play', 'In Progress Runs', A.rowList(openRuns(), 'No process is running')) +
      '</div></div>';
    return { nav: '', title: 'Dashboard', html: html };
  };

  /* ================= sidebars / shells ================= */
  /* How much of a page is its head: the way here, the title with its buttons, and the sentence below. */
  function headOf(html) {
    var at = 0, m, depth = 0, div = /<(\/?)div\b/g;
    if (html.indexOf('<nav aria-label="Breadcrumb"') === 0) at = html.indexOf('</nav>') + 6;
    if (html.substr(at, 21) === '<div class="titlebar"') { div.lastIndex = at; while ((m = div.exec(html))) { depth += m[1] ? -1 : 1; if (!depth) { at = html.indexOf('>', m.index) + 1; break; } } }
    return html.substr(at, 21) === '<p class="page-desc">' ? html.indexOf('</p>', at) + 4 : at;
  }
  /* The head goes across the page; below it stand the menu of the client, if there is one, and the content. */
  function shell(sidebar, main) {
    var hid = A.db.prefs.sidebarHidden, at = headOf(main);
    return '<main><div class="page page--sub">' + main.slice(0, at) + '<div class="shell' + (!sidebar ? ' shell--wide' : hid ? ' is-collapsed' : '') + (UI.sideOpen ? ' is-open' : '') + '">' +
      (sidebar ? '<button type="button" class="side-open" data-act="side-open" aria-expanded="' + !!UI.sideOpen + '">' + icon('menu', 'icon--sm') + W('<span>Client menu</span>') + icon('chev', 'icon--sm') + '</button>' + sidebar : '') + '<div class="shell__body" tabindex="-1">' + main.slice(at) + '</div></div></div></main>' +
      (sidebar ? '<button type="button" class="btn btn--icon pane-toggle" data-act="side-toggle" aria-label="' + (hid ? 'Show' : 'Hide') + ' sidebar" aria-expanded="' + !hid + '">' + icon(hid ? 'right' : 'left', 'icon--sm') + '</button>' : '');
  }
  function sideGroup(key, title, items) {
    var open = !A.db.prefs.collapsed[key];
    return '<button type="button" class="sidebar__group-btn" data-act="side-group" data-key="' + key + '" aria-expanded="' + open + '">' + icon('chev', 'icon--sm') + esc(title) + '</button>' +
      (open ? '<div>' + items.join('') + '</div>' : '');
  }
  function sideItem(o) {
    return '<div class="sidebar__item' + (o.current ? ' is-current' : '') + '"><a class="sidebar__link" href="' + o.href + '"' + (o.current ? ' aria-current="page"' : '') + '>' + icon(o.icon) +
      '<span class="name">' + esc(o.name) + '</span>' + (o.locked ? '<span class="count" title="You have no access">' + icon('lock', 'icon--sm') + '<span class="sr-only">No access</span></span>' : o.count == null ? '' : count(o.count)) + '</a>' +
      (o.quick ? '<button type="button" class="sidebar__quick" style="border:0;background:none;cursor:pointer" ' + o.quick + ' aria-label="New in ' + esc(o.name) + '">' + icon('plus', 'icon--sm') + '</button>' : '') + '</div>';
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
      { key: 'home', name: 'Home', icon: 'c:home', href: base },
      { key: 'passwords', name: 'Passwords', icon: 'c:passwords', href: base + '/passwords', count: may ? n(db.passwords) : null, locked: !may, quick: may ? 'data-act="new-password" data-company="' + cid + '"' : '' },
      { key: 'processes', name: 'Processes', icon: 'c:processes', href: base + '/processes', count: n(db.processes) },
      { key: 'kb', name: 'Knowledge Base', icon: 'c:knowledge-base', href: base + '/kb', count: n(db.articles.filter(function (a) { return !a.archived; })), quick: 'data-act="new-article" data-company="' + cid + '"' },
      { key: 'photos', name: 'Photos', icon: 'c:photos', href: base + '/photos', count: n(db.photos) },
      { key: 'networks', name: 'Networks', icon: 'c:networks', href: base + '/networks', count: n(db.networks) },
      { key: 'racks', name: 'Racks', icon: 'c:racks', href: base + '/racks', count: n(db.racks) },
      { key: 'websites', name: 'Websites', icon: 'c:websites', href: base + '/websites', count: n(db.websites), quick: 'data-act="new-website" data-company="' + cid + '"' },
      { key: 'scripts', name: 'Scripts', icon: 'c:scripts', href: base + '/scripts', count: n(db.scripts || []), quick: 'data-act="scr-new" data-company="' + cid + '"' },
      { key: 'ai', name: 'AI', icon: 'c:ai', href: base + '/ai', count: n(db.ai || []) },
      { key: 'expirations', name: 'Expirations', icon: 'c:expirations', href: base + '/expirations' }
    ].filter(function (x) { return !off(x.key) && (A.remote || (x.key !== 'scripts' && x.key !== 'ai')); });
    /* Sections with nothing in them step aside until they are asked for. */
    var used = {}, hidden = 0; core = core.filter(function (x) { var on = all || x.count !== 0 || cur === x.key; if (!on) hidden++; return on; }); db.assets.forEach(function (a) { if (a.company === cid) used[a.layout] = (used[a.layout] || 0) + 1; }); used['network-devices'] = assetsIn('network-devices', cid).length;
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
      '<nav>' + core.map(item).join('') + groups + '</nav>' +
      '<div class="sidebar__foot">' + (hidden || all ? '<button type="button" class="linklike" data-act="show-empty" aria-pressed="' + all + '">' + (all ? 'Hide empty sections' : 'Show ' + hidden + ' empty section' + (hidden === 1 ? '' : 's')) + '</button>' : '') + A.menu('kinds', icon('plus', 'icon--sm') + 'Add an asset', 'class="btn btn--block"', pick, true) + '</div></aside>';
  }
  var GLOBAL_CORE = [['passwords', 'Passwords', 'c:passwords', 'View all passwords across all clients'], ['networks', 'Networks', 'c:networks', 'View all networks across all clients'], ['racks', 'Racks', 'c:racks', 'View all racks across all clients'], ['websites', 'Websites', 'c:websites', 'View all websites across all clients'], ['scripts', 'Scripts', 'c:scripts', 'A library for every client, and the scripts each client has'], ['expirations', 'Expirations', 'c:expirations', 'View and sort all expirations across all clients']];
  var GLOBAL_TOOLS = [['warranties', 'Warranties', 'c:warranties', 'Which devices are covered, and until when'], ['flag-review', 'Flag Review', 'c:flag-review', 'Review flags across the account to improve documentation'], ['process-completion', 'Process Completion', 'c:process-completion', 'View all processes and their overall completion'], ['documentation-quality', 'Documentation Quality', 'c:documentation-quality', 'See how much is documented for each client'], ['gold-standards', 'Gold Standards', 'c:gold-standards', 'View all examples of high-quality documentation'], ['leaderboard', 'Leaderboard', 'c:leaderboard', 'Track user engagement with documentation scores']];
  /* The fixed pages, in the words of this installation and without the tools that are switched off. */
  function said(list) { return list.filter(function (x) { return !off(x[0]) && (A.remote || x[0] !== 'scripts' && x[0] !== 'warranties'); }).map(function (x) { return [x[0], W(x[1]), x[2], W(x[3])]; }); }
  /* Pages without anything behind them on the server. */
  var NOT_BUILT = { 'password-folders': 1, 'external-apps': 1, bridge: 1, license: 1 };
  function built(items) { return items.filter(function (x) { return A.remote ? !NOT_BUILT[x[0]] : x[0] !== 'portal'; }); }
  /* How a connection to another system is doing, in a few words. */
  function runState(i) { return i.error ? 'Last run failed' : i.status === 'paused' ? 'Paused' : i.next ? 'Next run ' + (A.remote ? A.date(i.next, true) : i.next) : A.remote ? 'Runs by hand or not set up yet' : ''; }
  var ADMIN = [
    ['Connections', [['integrations', 'Integrations', 'c:integrations', 'Integrate with other tools and services'], ['ai', 'AI', 'c:ai-settings', 'Configure the assistant with your preferred AI provider'], ['email', 'Email Setup', 'c:email', 'Manage your mailer settings'], ['external-apps', 'External Apps', 'external', 'Configure external app access'], ['bridge', 'Bridge', 'network', 'Connect instances together']]],
    ['People and access', [['users', 'Users', 'c:users', 'Invite and manage your users'], ['groups', 'Groups', 'c:groups', 'Add security groups for easy user management'], ['security', 'Security', 'c:security', 'Enhance the security of the workspace'], ['portal', 'Client Portal', 'c:client-portal', 'Choose what your clients see of their documentation'], ['api-keys', 'API Keys', 'c:api-keys', 'Extend with a simple REST API'], ['activity-logs', 'Activity Logs', 'c:activity-logs', 'View activity across the workspace'], ['license', 'License Key', 'key', 'Enter the license key']]],
    ['Documentation', [['asset-layouts', 'Asset Layouts', 'c:asset-layouts', 'Categorize your documentation'], ['process-templates', 'Process Templates', 'c:process-templates', 'Create reusable global templates for processes'], ['labels', 'Labels', 'c:labels', 'Create custom labels to better organize records'], ['lists', 'Lists', 'c:lists', 'Create useful lists for documentation'], ['flags', 'Flags', 'c:flags', 'Create flags for documentation review'], ['ipam', 'Networks', 'c:lan', 'The statuses and roles that networks and addresses can have (IPAM)'], ['racks', 'Racks', 'c:racks', 'Manage rack storage roles'], ['password-folders', 'Password Folders', 'folder', 'Organize and secure your passwords']]],
    ['Workspace', [['general', 'General Settings', 'c:general-settings', 'Configure instance defaults and turn core features on/off'], ['design', 'Design', 'c:design', 'Customize the design'], ['alerts', 'Alerts', 'c:alerts', 'Set up alerts when events occur'], ['workflows', 'Workflows', 'c:workflows', 'Set up automatic workflows when events occur'], ['import', 'Import Data', 'c:import-data', 'Get data in'], ['export', 'Export Data', 'c:export-data', 'Get data out in the format of your choice']]]
  ];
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
        (!A.canDelete || A.canDelete(type) ? '<button type="button" class="menu__item menu__item--danger" data-act="rec-del" ' + R + '>' + icon('trash') + 'Permanent delete</button>' : '')) +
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
    return '<section class="group"><header class="group__head"><h2><button type="button" class="group__toggle" data-act="side-group" data-key="grp-' + key + '" aria-expanded="' + open + '">' + icon('chev', 'icon--sm') +
      '<span>' + esc(title) + (n == null ? '' : ' (' + n + ')') + '</span></button></h2>' + (extra || '') + '</header>' + (open ? '<div class="group__body">' + body + '</div>' : '') + '</section>';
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
  /* The big title of a section, what it is, and what can be done first. */
  function top(title, o) { return '<div class="head"><div class="head__name">' + (o.icon ? icon(o.icon) : '') + '<h1>' + esc(title) + '</h1></div>' + (o.sub ? '<p class="head__sub">' + esc(o.sub) + '</p>' : '') + (o.tools ? '<div class="head__tools">' + o.tools + '</div>' : '') + '</div>'; }
  function finder(label, attrs, value) { return '<label class="find">' + icon('search') + '<input type="search" aria-label="' + esc(label) + '" placeholder="' + esc(label) + '" value="' + esc(value || '') + '" autocomplete="off" ' + attrs + '></label>'; }
  V.clients = function () {
    var db = A.db, t = tabState('clients', 'active'), asTable = !!db.prefs.clientsTable, id = 'clients-' + t, T = 'data-table="' + id + '"', st = A.tstate(id);
    var rows = db.companies.filter(function (c) { return t === 'archived' ? c.archived : !c.archived; });
    /* The clients of what was opened last, each once: an asset counts for its client. */
    var recents = [];
    db.recents.forEach(function (r) { var i = A.info(r.type, r.id), c = i && A.company(r.type === 'company' ? r.id : i.rec.company); if (c && !c.archived && recents.indexOf(c) < 0) recents.push(c); });
    var cfg = {
      id: id, rows: rows, alpha: rows.length > 0, search: false, empty: t === 'archived' ? W('No client is archived') : W('Everything in Atlas belongs to a client. Create the first one, or bring them over from another documentation system or a spreadsheet.'), add: t === 'archived' ? '' : btn(W('New client'), 'new-client', '', 'plus') + (A.remote && A.isAdmin() ? '<a class="btn" href="#/admin/import">' + icon('upload', 'icon--sm') + 'Import</a>' : ''), rowId: function (c) { return c.id; },
      columns: [
        { key: 'name', label: 'Name', html: function (c) { return '<a href="#/c/' + c.id + '" style="display:inline-flex;align-items:center;gap:12px">' + logo(c, 'logo-tile--sm') + esc(c.name) + '</a>'; } },
        { key: 'idNumber', label: 'ID Number', low: 1 }, { key: 'type', label: 'Type', low: 1 }, { key: 'city', label: 'City', low: 2 }, { key: 'state', label: 'State/Province', low: 1 },
        flagCol('company')
      ],
      filters: [{ key: 'type', label: 'Type', get: function (c) { return c.type; } }, { key: 'state', label: 'State/Province', get: function (c) { return c.state; } }].concat(labelFilter('company')),
      bulk: [{ label: t === 'archived' ? 'Unarchive' : 'Archive', act: 'archive-clients' }]
    };
    var list = asTable ? [] : A.tableRows(cfg), note = function (c) { return c.type && !/^(customer|client)$/i.test(c.type) ? c.type : c.state || ''; };
    var html = '<div class="page">' + top(W('Clients'), { tools: finder(W('Find a client'), 'id="cq" data-act="t-search" ' + T, st.q) + btn(W('New client'), 'new-client', '', '', 'btn--primary') }) +
      (recents.length && !st.q ? '<section class="recents" aria-label="Recents"><h2>Recents</h2><div class="recents__row">' + recents.slice(0, 8).map(function (c) { return '<a class="recent" href="#/c/' + c.id + '">' + logo(c, 'logo-tile--lg') + '<span>' + esc(c.name) + '</span></a>'; }).join('') + '</div></section>' : '') +
      '<div class="table-top"><div class="tabs" role="group" style="margin:0">' + tab('clients', 'active', 'Active') + tab('clients', 'archived', 'Archived') + '</div><div class="btn-group">' + (asTable ? '' : '<button type="button" class="btn" data-act="t-filters" ' + T + ' aria-expanded="' + st.open + '">Filters</button>') + btn(asTable ? 'View as list' : 'View as table', 'clients-view') + '</div></div>' +
      (asTable ? A.table(cfg) : A.filterPanel(cfg) + (list.length ? '<div class="card list"><div class="list__rows">' + list.map(function (c) { return '<a class="item" href="#/c/' + c.id + '">' + logo(c, 'logo-tile--md') + '<span class="item__name">' + esc(c.name) + '</span>' + flagIcons('company', c.id) + '<span class="item__note">' + esc(note(c)) + '</span></a>'; }).join('') + '</div></div>'
        : '<div class="card"><div class="empty"><p>' + (rows.length ? W('No client matches that.') + '</p>' + btn('Show everything', 't-clear', T) : esc(cfg.empty) + '</p><div class="btn-group">' + cfg.add + '</div>') + '</div></div>')) + '</div>';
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
    var rail = A.remote && A.qualityPanel ? A.qualityPanel(c) : '', files = A.remote ? '<div style="margin-bottom:16px">' + A.filesGroup('company', cid) + '</div>' : '';
    var over = flagBanners('company', cid) + (rail ? '<div class="railed"><div>' : '') +
      '<dl class="card summary">' + (c.nickname ? dl('Nickname', esc(c.nickname)) : '') + (up ? dl('Belongs to', cl(up)) : '') + (kids.length ? dl('Has', kids.map(cl).join(', ')) : '') + dl('Type', esc(c.type)) + dl(W('Client ID Number'), esc(c.idNumber)) + dl('Address', address + (A.remote && addr ? '<a class="small" href="https://www.google.com/maps/search/?api=1&amp;query=' + encodeURIComponent(addr) + '" target="_blank" rel="noopener noreferrer">Open map ' + icon('external', 'icon--sm') + '</a>' : ''), true) + dl('Phone', esc(c.phone)) + dl('Fax', esc(c.fax)) +
      dl('Website', c.website ? '<a href="https://' + esc(c.website) + '" target="_blank" rel="noopener noreferrer">' + esc(c.website) + ' ' + icon('external', 'icon--sm') + '</a>' : '') + '</dl>' +
      '<section class="card" style="margin-bottom:16px"><div class="tabs" role="group" style="margin:0 24px;transform:translateY(20px)">' + tab('notes', 'internal', 'Internal Quick Notes') + tab('notes', 'portal', 'Portal Overview') + '</div>' +
      '<div style="padding:36px 24px 22px">' + (nt === 'internal' ? (c.notes ? '<div class="rich">' + show(c.notes) + '</div>' : '<p class="muted">No quick notes yet</p>') : c.portalNotes ? '<div class="rich">' + show(c.portalNotes) + '</div>' : W('<p class="muted">Document information visible to portal users on this client</p>')) +
      '<div style="margin-top:16px">' + serverBtn('Edit', 'client-text', 'data-id="' + esc(cid) + '" data-key="' + (nt === 'internal' ? 'notes' : 'portalNotes') + '"', 'edit') + '</div></div></section>' + (rail ? '</div><div class="railed__side">' + rail + files + '</div></div>' : files) +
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
    return A.table({ id: id, rows: rows, phone: ['username', 'client'], empty: global ? (A.remote && A.db.passwordAccess !== 'all' ? 'None that you may see' : 'No passwords yet') : 'Logins for routers, portals and services belong here. They are stored encrypted, and every look is logged.', add: cid ? btn('New Password', 'new-password', 'data-company="' + cid + '"', 'plus') : '', rowId: function (p) { return p.id; }, filters: clientFilter(global).concat(filed ? [{ key: 'folder', label: 'Folder', get: function (p) { return p.folder || ''; } }] : []).concat(labelFilter('password')), bulk: (A.remote ? [{ label: 'Move to folder', act: 'folder:password' }, { label: 'Archive', act: 'archive:password' }] : []).concat([{ label: 'Delete', act: 'del:password' }]),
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
    return A.table({ id: id, rows: rows, empty: layout.desc ? layout.desc + '.' : 'Nothing here yet', add: cid ? btn('New ' + (A.singular ? A.singular(layout) : layout.name), 'new-asset', 'data-company="' + cid + '" data-layout="' + layout.id + '"', 'plus') : '', rowId: function (a) { return a.id; }, columns: withClient(cols, global), bulk: (A.remote ? [{ label: 'QR labels', act: 'labels' }, { label: 'Archive', act: 'archive:asset' }] : []).concat(!A.canDelete || A.canDelete('asset') ? [{ label: 'Delete', act: 'del:asset' }] : []),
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
  /* How a website answered last. A site can be up and still say no: "Up, answers 403". */
  function answer(w) { var m = /^Up, (\d+)/.exec(w.status || ''); return w.state === 'down' ? 'down' : w.state !== 'up' ? '' : m && +m[1] >= 400 ? +m[1] : 'up'; }
  function speed(w) {
    var a = answer(w), late = w.ms > 1000;
    if (!a) return '<span class="muted">' + (w.monitor ? w.status ? esc(w.status) : 'First check in a moment' : A.remote ? 'Not watched' : esc(w.status)) + '</span>';
    return '<span class="speed speed--' + (a > 0 ? 'odd' : a) + '" title="' + esc(w.status + (w.monitored ? ', ' + A.ago(w.monitored) : '')) + '"><i></i><span>' + (a === 'down' ? 'Down' : a > 0 ? 'Up, answers ' + a : 'Up') + '</span>' + (a === 'down' || w.ms == null ? '' : '<em' + (late ? ' class="is-late"' : '') + '>' + w.ms.toLocaleString('en-US') + ' ms</em>') + '</span>' + (a === 'down' || w.ms == null ? '' : '<span class="meter" aria-hidden="true"><i' + (late ? ' class="is-slow"' : '') + ' style="width:' + Math.min(100, Math.max(3, Math.round(w.ms / 20))) + '%"></i></span>');
  }
  function until(iso) { if (!iso) return '<span class="muted">—</span>'; var n = A.daysUntil(iso), d = Math.abs(n) + (Math.abs(n) === 1 ? ' day' : ' days'); return '<span class="stack' + (n <= 30 ? ' is-late' : '') + '"><strong>' + A.date(iso) + '</strong><small>' + (n < 0 ? 'Expired ' + d + ' ago' : n ? 'in ' + d : 'today') + '</small></span>'; }
  var SITES = [['', 'All sites', function () { return true; }], ['cert', 'Certificate expired or due in 30 days', function (w) { return w.sslExpires && A.daysUntil(w.sslExpires) <= 30; }], ['odd', 'Not answering normally', function (w) { var a = answer(w); return a && a !== 'up'; }], ['slow', 'Slower than 1 second', function (w) { return w.ms > 1000 && w.state !== 'down'; }]];
  function sitesPage(all) {
    var cur = UI.tabs.sites || '', on = SITES.filter(function (x) { return x[0] === cur; })[0], last = all.map(function (w) { return w.monitored; }).filter(Boolean).sort().pop();
    return '<div class="statrow" role="group" aria-label="Show only">' + SITES.map(function (x) { var n = all.filter(x[2]).length; return '<button type="button" class="card wtile' + (x[0] && n ? ' is-hot' : '') + '" data-act="tab" data-group="sites" data-key="' + x[0] + '" aria-pressed="' + (x === on) + '"><span class="n">' + n + '</span><span class="l">' + x[1] + '</span></button>'; }).join('') + '</div>' +
      websitesTable('g-web' + cur, all.filter(on[2]), true) + (last ? '<p class="muted small" style="margin:14px 4px 0">Checked ' + A.ago(last) + '.</p>' : '');
  }
  function websitesTable(id, rows, global, cid) {
    return A.table({ id: id, rows: rows, empty: 'Atlas can watch a website and tell you before its domain or certificate runs out.' + (A.remote ? ' It looks for them by itself, at the domains it knows of a client.' : ''), add: cid ? btn('New Website', 'new-website', 'data-company="' + cid + '"', 'plus') : '', rowId: function (w) { return w.id; }, filters: clientFilter(global), bulk: (A.remote ? [{ label: 'Archive', act: 'archive:website' }] : []).concat([{ label: 'Delete', act: 'del:website' }]),
      columns: withClient([
        { key: 'name', label: 'Site', get: function (w) { return w.name.replace(/^https?:\/\//, ''); }, html: function (w) { var http = /^http:/.test(w.name); return '<span class="stack">' + link('#/websites/' + w.id, w.name.replace(/^https?:\/\//, '').replace(/\/$/, '')) + (http ? '<small>http, no certificate</small>' : '') + '</span>'; } },
        { key: 'ms', label: 'Response', get: function (w) { return w.ms == null ? -1 : w.ms; }, html: speed }].concat([['sslExpires', 'Certificate until'], ['domainExpires', 'Domain until']].map(function (x) { return { key: x[0], label: x[1], get: function (w) { return w[x[0]] || ''; }, html: function (w) { return until(w[x[0]]); } }; }), A.remote ? [
        ['purpose', 'Purpose', 2], ['hosting', 'Hosting', 1], ['registrar', 'Registrar', 1], ['platform', 'Platform', 1]].map(function (x) { return { key: x[0], label: x[1], low: x[2], clip: true, get: function (w) { return A.siteValue(w, x[0]); } }; }) : [], [{ key: 'notes', label: 'Notes', clip: true, low: 1 },
        flagCol('website')])
      , global) });
  }
  /* '12%' with its arch; a dash where there is nothing to say. */
  function used(x) { var n = parseFloat(x.utilization); return isNaN(n) ? esc(x.utilization || '—') : A.arcText(n / 100, x.utilization); }
  function networksTable(id, rows, global, cid) {
    /* Rows come in the order of their addresses, so a subnet follows its parent; it is set in by its depth. */
    var depth = function (n) { var d = 0; while (n && n.parent && d < 12) { n = A.find(A.db.networks, n.parent); if (n && rows.indexOf(n) >= 0) d++; } return d; };
    var one = function (k, l) { return { key: k, label: l, get: function (n) { return n[k]; } }; };
    return A.table({ id: id, rows: rows, empty: 'Address ranges, what is in them, and which address is free next.', add: cid ? serverBtn('New Network', 'mut-new', 'data-company="' + cid + '" data-kind="network"', 'plus') : '', rowId: function (n) { return n.id; }, filters: clientFilter(global).concat(A.remote ? [one('status', 'Status'), one('role', 'Role')] : []),
      columns: withClient([{ key: 'cidr', label: 'CIDR Range', get: function (n) { return n.cidr + ' ' + n.name; }, html: function (n) { return '<a href="#/networks/' + n.id + '" style="padding-left:' + depth(n) * 20 + 'px"><strong class="mono">' + esc(n.cidr) + '</strong> ' + esc(n.name) + '</a>'; } }].concat(A.remote ? [{ key: 'status', label: 'Status' }, { key: 'role', label: 'Role' }] : [], [{ key: 'subnets', label: 'Subnets' }, { key: 'description', label: 'Description' }, { key: 'utilization', label: 'Utilization', html: used }, { key: 'vlan', label: 'VLAN' }]), global) });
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
      columns: withClient([{ key: 'name', label: 'Name', html: function (r) { return link('#/racks/' + r.id, r.name); } }, { key: 'role', label: 'Role' }, { key: 'height', label: 'Height', get: function (r) { return r.height; }, html: function (r) { return r.height + 'U'; } }, { key: 'utilization', label: 'Rack Utilization', html: used }, { key: 'power', label: 'Power Utilization' }], global) });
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
      return '<li><a href="#/processes/' + p.id + '">' + icon('c:processes') + '<span class="grow"><span class="t">' + esc(p.name) + '</span><span class="s">' + p.runs + (p.runs === 1 ? ' run' : ' runs') + ' · ' + (p.tasks || []).length + ' tasks</span></span></a></li>';
    }).join('') + '</ul><div class="table-foot"><span>1 - ' + rows.length + ' of ' + rows.length + '</span></div></div>';
  }
  V.clientSection = function (c, key, sub) {
    var db = A.db, cid = c.id, base = [[W('Clients'), '#/c'], [c.name, '#/c/' + cid]], main, title, cur = key;
    var C = 'data-company="' + cid + '"';
    if (key === 'passwords' && !A.canUsePasswords(cid)) { title = 'Passwords'; main = listHead(base.concat([[title]]), 'c:passwords', title, '') + '<div class="card"><div class="empty">' + icon('lock', 'icon--lg') + W('<h2>No access</h2><p>You do not have access to this client’s passwords. An administrator can give it to you through a group.</p></div></div>'); }
    else if (key === 'passwords') { title = 'Passwords'; main = listHead(base.concat([[title]]), 'c:passwords', title, '', demoBtn('New Folder', 'Password folders', 'folder') + serverBtn('New Folder', 'folder-new', C + ' data-kind="password"', 'folder') + btn('New', 'new-password', C, 'plus', 'btn--primary')) + (A.remote ? A.folders.bar('pw-' + cid, byCompany(db.passwords, cid)) : '') + passwordsTable('pw-' + cid, byCompany(db.passwords, cid), false, cid); }
    else if (key === 'processes') { title = 'Processes'; main = listHead(base.concat([[title]]), 'c:processes', title, '', serverBtn('New Process', 'mut-new', C + ' data-kind="process"', 'plus', 'btn--primary')) + processList(byCompany(db.processes, cid), cid); }
    else if (key === 'kb') { title = 'Knowledge Base'; main = listHead(base.concat([[title]]), 'c:knowledge-base', c.name + ' Knowledge Base', '', btn('New Article', 'new-article', C, 'plus', 'btn--primary')) + articlesTable('kb-' + cid, byCompany(db.articles, cid).filter(function (a) { return !a.archived; })); }
    else if (key === 'photos') { title = 'Photos'; var ph = byCompany(db.photos, cid); main = listHead(base.concat([[title]]), 'c:photos', title, '', demoBtn('New Folder', 'Photo folders', 'folder')) +
      (ph.length ? '<div class="linkcards">' + ph.map(function (p) { return '<div class="card"><div class="empty">' + icon('camera', 'icon--lg') + '<p>' + esc(p.name) + '</p><p class="small">Photo files were not copied into the prototype.</p></div></div>'; }).join('') + '</div>' : '<div class="card"><div class="empty"><p>None</p></div></div>'); }
    else if (key === 'networks') { title = 'Networks'; var nt = tabState('ipam', 'networks'), nets = byCompany(db.networks, cid), vlans = byCompany(db.vlans || [], cid), zones = byCompany(db.vlanZones || [], cid);
      main = listHead(base.concat([[title]]), 'c:networks', title, '', serverBtn('New Network', 'mut-new', C + ' data-kind="network"', 'plus', nt === 'networks' ? 'btn--primary' : '') + serverBtn('New VLAN', 'mut-new', C + ' data-kind="vlan"', 'plus', nt === 'vlans' ? 'btn--primary' : '') + serverBtn('New VLAN Zone', 'mut-new', C + ' data-kind="zone"', 'plus', nt === 'zones' ? 'btn--primary' : '')) + '<div class="tabs" role="group">' + tab('ipam', 'networks', 'Networks', nets.length) + tab('ipam', 'vlans', 'VLANs', vlans.length) + tab('ipam', 'zones', 'VLAN Zones', zones.length) + '</div>' +
        (nt === 'networks' ? networksTable('net-' + cid, nets, false, cid) : nt === 'vlans' && vlans.length ? vlansTable('vlan-' + cid, vlans) : nt === 'zones' && zones.length ? zonesTable('zone-' + cid, zones) : '<div class="card"><div class="empty"><p>' + (nt === 'vlans' ? 'VLANs with their numbers, names and what they are for.' : W('Zones reserve a range of VLAN numbers for a building or a purpose.')) + '</p>' + (nt === 'vlans' ? serverBtn('New VLAN', 'mut-new', C + ' data-kind="vlan"', 'plus') : serverBtn('New VLAN Zone', 'mut-new', C + ' data-kind="zone"', 'plus')) + '</div></div>'); }
    else if (key === 'racks') { title = 'Racks'; var racks = byCompany(db.racks, cid), newRack = serverBtn('New Rack', 'mut-new', C + ' data-kind="rack"', 'plus', 'btn--primary');
      main = racks.length === 1 ? A.rackPage(c, racks[0])
        : listHead(base.concat([[title]]), 'c:racks', title, '', newRack) + (racks.length ? racksTable('rack-' + cid, racks) : '<div class="card"><div class="empty"><p>Draw a rack, put the devices in it, and see at a glance what is free.</p>' + serverBtn('New Rack', 'mut-new', C + ' data-kind="rack"', 'plus') + '</div></div>'); }
    else if (key === 'websites') { title = 'Websites'; main = listHead(base.concat([[title]]), 'c:websites', title, '', serverBtn('Find websites', 'web-find', C, 'search') + btn('New', 'new-website', C, 'plus', 'btn--primary')) + websitesTable('web-' + cid, byCompany(db.websites, cid), false, cid); }
    else if (key === 'scripts' && A.remote) { title = 'Scripts'; main = A.scriptsOf(c); }
    else if (key === 'ai' && A.remote) { title = 'AI'; main = A.aiOf(c); }
    else if (key === 'expirations') { title = 'Expirations'; main = listHead(base.concat([[title]]), 'c:expirations', title, '') + expirationsTable('exp-' + cid, db.expirations.filter(function (e) { var a = expOf(e); return a && a.company === cid; })); }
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
    var rack = where ? '<div class="banner"><span class="icon-tile">' + icon('c:racks') + '</span><div class="grow"><strong>' + esc(where.name) + '</strong><p class="small muted">' + esc(where.pos) + '</p></div>' + link(where.id ? '#/racks/' + where.id : '#/c/' + a.company + '/racks', 'Open rack') + '</div>' : '';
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
      '<div class="titlebar">' + recordTitle(l.icon, A.singular(l), a.name) + '<div class="btn-group">' + recordButtons('asset', id) + asideToggle() + '</div></div>' +
      '<div class="record' + (db.prefs.asideHidden ? ' is-aside-hidden' : '') + '"><div>' + flagBanners('asset', id) + rack + (A.remote ? A.docs.banner('asset', id, a.doc) + (a.doc && a.doc.device ? '' : A.docs.line(a.doc)) : '') + (a.synced ? '<p class="note" style="margin:0 0 12px">' + icon('sync', 'icon--sm') + ' Kept up to date by ' + esc(a.synced) + '. What you type in a field stays; clear the field to let ' + esc(a.synced) + ' fill it again.' + (a.doc && a.doc.device && a.doc.mode !== 'in' ? ' The NinjaOne custom fields ' + (a.doc.mode === 'both' ? 'go both ways' : 'are sent from Atlas') + '.' : '') + '</p>' : '') + '<h2 class="sr-only">Details</h2><dl class="card fields" style="margin:0">' + fields + '</dl></div><aside class="record__aside" aria-label="Details">' + aside + '</aside></div>';
    return { nav: 'c', title: a.name, html: shell(clientSidebar(c, 'l:' + a.layout), main), cur: { type: 'asset', id: id } };
  };

  V.password = function (id) {
    var db = A.db, p = A.find(db.passwords, id); if (!p) return notFound('Password');
    var c = A.company(p.company), a = p.asset && A.asset(p.asset), shown = UI.reveal[id];
    var row = function (l, v) { return '<div class="fields__row fields__row--full" style="grid-template-columns:minmax(120px,30%) minmax(0,1fr)"><dt>' + l + '</dt><dd>' + v + '</dd></div>'; };
    var main = crumbs([[W('Clients'), '#/c'], [c.name, '#/c/' + c.id], ['Passwords', '#/c/' + c.id + '/passwords'], [p.name]]) +
      '<div class="titlebar">' + recordTitle('c:passwords', 'Password', p.name) + (A.remote && p.hasPassword ? '<div class="btn-group">' + btn('Copy password', 'copy-secret', 'data-kind="password" data-id="' + esc(id) + '"', 'copy', 'btn--primary') + recordButtons('password', id) + '</div>' : recordButtons('password', id)) + '</div><div class="measure">' + (A.remote ? A.bw.banner(p) : '') + flagBanners('password', id) + '</div>' +
      '<h2 class="sr-only">Details</h2><dl class="card fields measure" style="margin:0">' +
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
    var c = a.company && A.company(a.company), on = !!A.write && A.write.on(id);
    var words = String(a.html).replace(/<[^>]+>/g, ' ').split(/\s+/).length, mins = Math.max(1, Math.round(words / 220));
    var cr = c ? [[W('Clients'), '#/c'], [c.name, '#/c/' + c.id], ['Knowledge Base', '#/c/' + c.id + '/kb']].concat(a.folder ? [[a.folder, '#/c/' + c.id + '/kb/' + encodeURIComponent(a.folder)]] : [], [[a.name]]) : [['Knowledge Base', '#/kba'], [a.name]];
    var aside = '<section class="group"><header class="group__head"><strong style="padding:8px">Public Share Link</strong>' + demoBtn('Create Public Share', 'Public sharing') + '</header></section>';
    if (A.remote) aside = A.articleShare(a);
    aside +=
      group('art-related', 'Related Items', A.relCount('article', id), A.relatedBody('article', id)) + (A.remote ? A.filesGroup('article', id) : '') +
      group('art-activity', 'Activity', null, '<ul class="rows"><li><div>' + A.avatar(a.createdBy || 'Atlas', 'avatar--sm') + '<span class="grow"><span>' + (A.remote && a.createdBy ? esc(a.createdBy) + ' created' : 'Created') + '</span><span class="s">' + A.ago(a.created) + '</span></span></div></li></ul>');
    var main = crumbs(cr) + '<div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon('c:knowledge-base') + '</span>' + (on ? '<h1 class="write__h"><span id="write-name"></span></h1>' : '<h1>' + esc(a.name) + '</h1>') + '</div><div class="btn-group">' + (A.write ? A.write.buttons(a) : '') + recordButtons('article', id, { edit: !on && (!A.remote || A.write.can(a)) }) + asideToggle() + '</div></div>' +
      '<div class="record' + (db.prefs.asideHidden ? ' is-aside-hidden' : '') + '"><div>' + (A.remote ? A.docs.banner('article', id, a.synced) + A.docs.line(a.synced) : '') + flagBanners('article', id) + (on
        ? '<article class="card sheet"><div class="sheet__cols"><nav class="outline" id="outline" aria-label="On this page" hidden></nav><div class="sheet__text"><p class="write__line"><span id="write-state" role="status"></span><span id="write-others" aria-live="polite"></span></p><div id="write-slot"></div></div></div></article></div>'
        : '<article class="card sheet"><div class="sheet__cols"><nav class="outline" id="outline" aria-label="On this page" hidden></nav><div class="sheet__text"><p class="small muted" style="margin-bottom:16px">' + mins + ' min. read</p>' + (A.write ? A.write.portal(a) : '') + '<div class="rich"' + (A.write && A.write.can(a) ? ' data-write="' + esc(id) + '"' : '') + '>' + (show(a.html) || '<p class="muted">Nothing written yet.</p>') + '</div></div></div></article></div>') +
      '<aside class="record__aside" aria-label="Details">' + aside + '</aside></div>';
    return c ? { nav: 'c', title: a.name, html: shell(clientSidebar(c, 'kb'), main), cur: { type: 'article', id: id } }
      : { nav: 'kba', title: a.name, html: '<div class="page">' + main + '</div>', cur: { type: 'article', id: id } };
  };

  /* ================= global ================= */
  V.global = function (key, sub) {
    var db = A.db, main, title = 'Global', cur = key, base = [['Global', '#/global']];
    var find = function (list) { return list.filter(function (x) { return x[0] === key; })[0]; };
    if (!key) {
      var none = A.remote && db.passwordAccess !== 'all' && !db.passwordAccess.length, cnt = { networks: db.networks.length, racks: db.racks.length, websites: db.websites.length, scripts: (db.scripts || []).length }; if (!none) cnt.passwords = db.passwords.length;
      var fixed = function (list) { return said(list).map(function (x) { return { name: x[1], icon: x[2], href: '#/global/' + x[0], n: cnt[x[0]] }; }); };
      var kinds = function (l) { return { name: l.name, icon: l.icon, href: '#/global/l/' + l.id, n: assetsIn(l.id).length, desc: l.desc }; };
      var order = ['Security', 'Devices', 'Business', 'Services', 'Network'], sorted = A.layoutGroups().sort(function (a, b) { return (order.indexOf(a[0]) + 99) % 99 - (order.indexOf(b[0]) + 99) % 99; });
      var cats = [['Core', fixed(GLOBAL_CORE)], ['Documentation tools', fixed(built(GLOBAL_TOOLS))]].concat(sorted.map(function (gr) { return [gr[0], gr[1].map(kinds)]; }));
      var most = [].concat.apply([], cats.map(function (c) { return c[1]; })).filter(function (x) { return x.n; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 5), num = function (n) { return n.toLocaleString('en-US'); };
      return { nav: 'global', title: 'Global', html: '<div class="page">' + top('Global', { icon: 'c:global', sub: W('Everything documented, across all clients.'), tools: finder('Find a category', 'data-act="cat-find"') }) +
        '<section class="bigs" aria-label="Largest categories">' + most.map(function (x) { return '<a class="big panel" href="' + x.href + '">' + icon(x.icon) + '<span><strong>' + num(x.n) + '</strong>' + esc(x.name) + '</span></a>'; }).join('') + '</section>' +
        '<div class="cats">' + cats.map(function (c) { return '<section class="card cat"><h2>' + esc(c[0]) + '</h2>' + c[1].map(function (x) { return '<a class="item" href="' + x.href + '"' + (x.desc ? ' title="' + esc(x.desc) + '"' : '') + '>' + icon(x.icon) + '<span class="item__name">' + esc(x.name) + '</span><span class="item__note' + (x.n === 0 ? ' item__note--none' : '') + '">' + (x.n == null ? '' : x.n ? num(x.n) : 'None yet') + '</span></a>'; }).join('') + '</section>'; }).join('') + '</div><p class="muted" id="cat-none" hidden>No category matches that.</p></div>' };
    } else if (key === 'l') {
      var l = A.layout(sub); if (!l) return notFound('Asset layout');
      title = l.name; cur = 'l:' + l.id; main = listHead(base.concat([[title]]), l.icon, title, about(l)) + assetsTable('g-as-' + l.id, l, assetsIn(l.id), true);
    } else {
      var m = find(said(GLOBAL_CORE)) || find(said(built(GLOBAL_TOOLS))); if (!m) return notFound('Page'); if (/^View (all|and sort)/.test(m[3])) m[3] = ''; /* the title says it */
      title = m[1]; var head = listHead(base.concat([[title]]), m[2], title, m[3], key === 'websites' ? serverBtn('Find websites', 'web-find', '') : '');
      if (key === 'passwords') main = head + (A.remote && db.passwordAccess !== 'all' ? '<p class="note" style="margin:0 0 16px">' + icon('lock', 'icon--sm') + ' ' + W(db.passwordAccess.length ? 'You see the passwords of ' + db.passwordAccess.length + (db.passwordAccess.length === 1 ? ' client' : ' clients') + '. Those of the others are hidden from you.' : 'You have no access to any client’s passwords. An administrator can give it to you through a group.') + '</p>' : '') + passwordsTable('g-pw', db.passwords, true);
      else if (key === 'networks') main = head + networksTable('g-net', db.networks, true);
      else if (key === 'racks') main = head + racksTable('g-rack', db.racks, true);
      else if (key === 'websites') main = head + sitesPage(db.websites);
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
        columns: [{ key: 'name', label: 'Process Name', html: function (p) { return link('#/processes/' + p.id, p.name); } }, clientCol(), { key: 'runs', label: 'Number of Runs' }, { key: 'complete', label: '% Run Completed', html: function (p) { return A.arcText(p.complete / 100, p.complete + '%'); } }, { key: 'created', label: 'Created', html: function (p) { return A.date(p.created); } }] });
      else if (key === 'documentation-quality') main = head + A.table({ id: 'g-quality', rows: db.companies.filter(function (c) { return !c.archived; }), rowId: function (c) { return c.id; }, search: false,
        columns: [{ key: 'name', label: W('Client Name'), html: function (c) { return link('#/c/' + c.id, c.name); } }, A.remote ? { key: 'filled', label: 'Layouts in use', get: function (c) { var used = {}; db.assets.forEach(function (a) { if (a.company === c.id) used[a.layout] = 1; }); return Object.keys(used).length; } } : { key: 'rating', label: 'Rating', get: function () { return 5; } }].concat(db.layouts.map(function (l) {
          return { key: 'l-' + l.id, label: l.name, get: function (c) { return db.assets.filter(function (a) { return a.company === c.id && a.layout === l.id; }).length; } };
        })) });
      else main = head + '<div class="card"><div class="empty"><p>' + (key === 'leaderboard' ? 'Scores are calculated on the server and are not part of this prototype.' : 'None') + '</p></div></div>';
    }
    return { nav: 'global', title: title, html: shell('', main) };
  };

  /* ================= central KB / vault ================= */
  V.kb = function () {
    var db = A.db, t = tabState('kb', 'active');
    var rows = db.articles.filter(function (a) { return !a.company && (t === 'archived' ? a.archived : !a.archived); });
    return { nav: 'kba', title: 'Knowledge Base', html: '<div class="page"><div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon('c:knowledge-base') + '</span><h1>Knowledge Base</h1></div><div class="btn-group">' + btn('New Article', 'new-article', 'data-company=""', 'plus', 'btn--primary') + '</div></div>' +
      '<div class="tabs" role="group">' + tab('kb', 'active', 'Active') + tab('kb', 'archived', 'Archived') + '</div>' + articlesTable('kb-central-' + t, rows) + '</div>' };
  };
  V.vault = function () {
    var db = A.db, filed = A.remote && db.vault.some(function (v) { return v.folder; });
    return { nav: 'vault', title: 'My Vault', html: '<div class="page"><div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon('c:passwords') + '</span><h1>My Vault</h1></div><div class="btn-group">' +
      demoBtn('New Folder', 'Vault folders', 'folder') + demoBtn('Export', 'Exporting the vault', 'file') + demoBtn('Bulk Import', 'Bulk import', 'file') + serverBtn('New Folder', 'folder-new', 'data-kind="vault"', 'folder') + serverBtn('Export', 'vault-export', '', 'download') + serverBtn('Bulk Import', 'vault-import', '', 'upload') + btn('New', 'new-vault', '', 'plus', 'btn--primary') + '</div></div>' +
      (A.remote ? A.folders.bar('vault', db.vault) : '') + A.table({ id: 'vault', phone: ['username'], below: true, rows: db.vault, rowId: function (v) { return v.id; }, filters: filed ? [{ key: 'folder', label: 'Folder', get: function (v) { return v.folder || ''; } }] : [], bulk: (A.remote ? [{ label: 'Move to folder', act: 'folder:vault' }] : []).concat([{ label: 'Delete', act: 'del-vault' }]), empty: 'Logins that are yours alone. Nobody else sees them, administrators included.', add: serverBtn('New Entry', 'new-vault', '', 'plus') + serverBtn('Bulk Import', 'vault-import', '', 'upload'),
        columns: [{ key: 'name', label: 'Name' }, { key: 'username', label: 'Username', html: function (v) { return '<span class="secret"><span class="mono">' + esc(v.username) + '</span><button type="button" class="btn btn--ghost btn--icon" data-act="copy" data-text="' + esc(v.username) + '" aria-label="Copy username">' + icon('copy', 'icon--sm') + '</button></span>'; } }, { key: 'notes', label: 'Notes', clip: true }].concat(filed ? [{ key: 'folder', label: 'Folder' }] : []).concat(A.remote ? [{ key: 'actions', label: '', sort: false, hide: false, html: function (v) {
          var R = 'data-kind="vault" data-id="' + esc(v.id) + '"';
          return '<span class="btn-group">' + (v.hasPassword ? serverBtn('Copy password', 'copy-secret', R, 'copy') : '') + serverBtn('Edit', 'mut-edit', R, 'edit') + '</span>';
        } }] : []) }) + '</div>' };
  };

  /* ================= admin ================= */
  function many(n, one, more) { return n + ' ' + (n === 1 ? one : more || one + 's'); }
  /* Email, backups and rules are not part of the workspace: Admin asks for them when it opens, again after half a minute,
     and at once when one of them was changed. */
  var live = {}, liveAt = 0;
  function loadLive(now) {
    if (!A.remote || !now && Date.now() - liveAt < 30000) return;
    liveAt = Date.now();
    Promise.all(['mail', 'backup', 'rules'].map(function (k) { return Api.get('/api/admin/' + k).catch(function () { return null; }); })).then(function (r) {
      live = { ready: true, mail: r[0], backup: r[1], rules: r[2] && r[2].items }; if (/^#\/admin\/?$/.test(location.hash)) A.render(); else if (A.sideAgain) A.sideAgain();
    });
  }
  A.adminAgain = function () { if (/^#\/admin/.test(location.hash)) loadLive(true); else liveAt = 0; };
  function adminTeam() {
    var team = (A.db.users || []).filter(function (u) { return u.roleId !== 'portal'; });
    return { all: team, waiting: team.filter(function (u) { return u.invited; }), weak: team.filter(function (u) { return !u.invited && !u.twoFactor && !u.sso; }) };
  }
  function names(list) { return list.slice(0, 3).map(function (u) { return u.name; }).join(', ') + (list.length > 3 ? ' and ' + (list.length - 3) + ' more' : ''); }
  function mark(i) { return A.providerLogo ? A.providerLogo(i.provider, true) : icon('plug', 'icon--sm'); }
  /* What an administrator has to do something about, the most serious first. page: where it is settled; at: the setting it counts
     for in the menu; act: the button that settles it, or leads there. Passwords that do not arrive come before other connections. */
  function adminTodo() {
    if (!A.remote) return [];
    var out = [], t = adminTeam(), m = live.mail, b = live.backup, failed = (A.db.integrations || []).filter(function (i) { return i.error; });
    var add = function (page, at, pic, title, more, act, n) { out.push({ page: page, at: at, mark: pic, title: title, more: more, act: act, n: n || 1 }); }, first = function (u) { return u.name.split(' ')[0]; };
    var run = function (i) { add('integrations', 'integrations', mark(i), 'The last run of ' + i.name + ' failed', i.error, ['Retry', 'int-sync', 'data-id="' + esc(i.id) + '" aria-label="Retry ' + esc(i.name) + '"', i.id]); }, vault = function (i) { return i.provider === 'bitwarden'; };
    failed.filter(vault).forEach(run);
    if (t.weak.length) add('users', 'security', icon('c:security'), many(t.weak.length, 'person signs', 'people sign') + ' in with only a password', names(t.weak), A.overGo('Review sign-in', '#/admin/users', 'ad-users', 'signin', 'Password only'), t.weak.length);
    if (b && b.schedule === 'off') add('export', 'export', icon('c:export-data'), 'Automatic backups are off', 'Atlas can copy itself to a storage bucket every day or week', ['Turn on backups', 'backup-edit']);
    else if (b && b.runs[0] && b.runs[0].error) add('export', 'export', icon('c:export-data'), 'The last backup failed', b.runs[0].error, ['Back up again', 'backup-run']);
    if (m && m.kind === 'off') add('email', 'email', icon('c:email'), 'Email is not set up', 'Invitations, password resets and alerts are not sent', ['Set up email', 'mail-edit']);
    else if (m && m.problems.length) add('email', 'email', icon('c:email'), 'Some emails were not delivered', m.waiting + ' waiting', ['See emails', '#/admin/email']);
    var rest = failed.filter(function (i) { return !vault(i); }), shown = rest.length > 5 ? 4 : 5; rest.slice(0, shown).forEach(run);
    if (rest.length > shown) add('integrations', 'integrations', icon('c:integrations'), many(rest.length - shown, 'more connection') + ' failed', names(rest.slice(shown)), ['See connections', '#/admin/integrations'], rest.length - shown);
    if (t.waiting.length) add('users', 'users', icon('c:users'), many(t.waiting.length, 'person has', 'people have') + ' no password yet', names(t.waiting), t.waiting.length === 1 ? ['Help ' + first(t.waiting[0]) + ' sign in', 'user-invite', 'data-id="' + esc(t.waiting[0].id) + '"'] : A.overGo('Help them sign in', '#/admin/users', 'ad-users', 'signin', 'No password yet'), t.waiting.length);
    return out;
  }
  /* How many there are of a setting, or null for what cannot be counted. */
  function adminCount(key) {
    var db = A.db, rules = function (kind) { return live.rules ? live.rules.filter(function (r) { return r.kind === kind; }).length : null; };
    if (key === 'users') return adminTeam().all.length;
    if (key === 'portal') return (db.users || []).filter(function (u) { return u.roleId === 'portal'; }).length;
    if (key === 'alerts') return rules('alert');
    if (key === 'workflows') return rules('workflow');
    var list = { groups: db.groups, 'api-keys': db.apiKeys, 'asset-layouts': db.layouts, labels: db.labels, lists: db.lists, flags: db.flagTypes }[key]; return list ? list.length : null;
  }
  function adminNote(key) { var n = adminCount(key); return n === null ? '' : '<span class="item__note' + (n ? '' : ' item__note--none') + '">' + (n || 'None') + '</span>'; }
  function adminItem(x, small, note) { return '<a class="item" href="#/admin/' + x[0] + '">' + icon(x[2]) + '<span class="item__name">' + esc(x[1]) + '<small>' + esc(small || W(x[3])) + '</small></span>' + (note || '') + '</a>'; }
  function adminStart() {
    loadLive();
    var db = A.db, todo = adminTodo(), runs = (db.integrations || []).slice().sort(function (a, b) { return !!b.error - !!a.error || a.name.localeCompare(b.name); }), shown = runs.length > 12 ? 11 : 12;
    var failed = runs.filter(function (i) { return i.error; }).length, recent = (db.activity || []).filter(function (e) { return !/^signed (in|out)/.test(e.action); }).slice(0, Math.max(3, 17 - 2 * todo.length));
    var state = { integrations: runs.length ? many(runs.length, 'connection') + (failed ? ', ' + failed + ' failed' : '') : 'Connect the tools you already use', ai: !A.remote || db.assistant ? 'The assistant is on' : 'The assistant is off',
      email: !live.mail ? '' : live.mail.kind === 'off' ? 'Not set up' : live.mail.kind === 'graph' ? 'Sent with Microsoft 365' : 'Sent through ' + live.mail.host };
    var need = '<section class="panel need"><h2>' + (todo.length ? '<strong>' + todo.length + '</strong> ' + (todo.length === 1 ? 'thing needs' : 'things need') + ' attention' : A.remote && !live.ready ? 'Checking…' : 'Nothing needs attention') + '</h2>' +
      (!todo.length && live.mail && live.backup ? '<p class="muted">Connections, backups, email and sign-in were checked.</p>' : '') +
      (todo.length ? '<div class="need__rows">' + todo.map(function (t) { return '<a class="item" href="#/admin/' + t.page + '"><span class="need__mark">' + t.mark + '</span><span class="item__name">' + esc(t.title) + '<small title="' + esc(t.more) + '">' + esc(t.more) + '</small></span></a>'; }).join('') + '</div>' : '') +
      '<div class="need__log"><div><h3>Latest activity</h3>' + link('#/admin/activity-logs', 'View all') + '</div><ul>' + recent.map(function (e) { return '<li><span>' + esc(e.who + ' ' + e.action) + (e.title && e.title !== e.who ? ' <strong>' + esc(e.title) + '</strong>' : '') + '</span>' + (A.remote ? '<small>' + esc(A.ago(e.at)) + '</small>' : '') + '</li>'; }).join('') + '</ul></div></section>';
    return '<div class="page">' + top('Admin', { sub: 'Settings for the whole workspace.' }) + '<div class="desk">' + need + ADMIN.map(function (g, n) {
      return '<section class="card set' + (n ? '' : ' set--wide') + '"><h2>' + esc(g[0]) + '</h2><div class="list__rows">' + built(g[1]).map(function (x) { return adminItem(x, state[x[0]], n ? adminNote(x[0]) : ''); }).join('') + '</div>' +
        (n || !runs.length ? '' : '<ul class="wires">' + runs.slice(0, shown).map(function (i) { return '<li>' + mark(i) + '<span>' + esc(i.name) + '<small' + (i.error ? ' class="is-late"' : '') + '>' + esc(runState(i)) + '</small></span></li>'; }).join('') + (runs.length > shown ? '<li class="muted">and ' + (runs.length - shown) + ' more</li>' : '') + '</ul>') + '</section>'; }).join('') + '</div></div>';
  }
  V.admin = function (key) {
    var db = A.db, main, title = 'Admin', item = null;
    ADMIN.forEach(function (g) { g[1].forEach(function (x) { if (x[0] === key) item = x; }); });
    if (A.remote && NOT_BUILT[key]) return notFound('Page');
    if (!key) return { nav: 'admin', title: 'Admin', html: adminStart() };
    if (!item) return notFound('Page');
    else {
      title = item[1]; var head = listHead([['Admin', '#/admin'], [title]], item[2], title, item[3]);
      if (key === 'users') main = head + A.table({ id: 'ad-users', rows: db.users || [], rowId: function (u) { return u.name; }, columns: [{ key: 'name', label: 'Name', html: function (u) { return '<span style="display:inline-flex;align-items:center;gap:8px">' + A.avatar(u.name, 'avatar--sm') + esc(u.name) + '</span>'; } }, { key: 'email', label: 'Email' }, { key: 'groups', label: 'Groups' }, { key: 'role', label: 'Role' }, { key: 'last', label: 'Last login' }] });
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
    return { nav: 'admin', title: title, html: shell('', main) };
  };

  /* ================= advanced search ================= */
  V.search = function () {
    var s = UI.adv, db = A.db, res = A.search(s.q, { layout: s.layout });
    if (s.ctype) res.company = res.company.filter(function (i) { return i.rec.type === s.ctype; });
    var best = A.bestFirst(res)[0][0]; if (!s.picked && res[best].length && (!s.layout || !(res[s.tab] || []).length)) s.tab = best;
    var list = res[s.tab] || [], full = A.SCOPES.slice(1).filter(function (x) { return res[x[0]].length; });
    var tabs = A.SCOPES.slice(1).map(function (x) { return '<button type="button" data-act="adv-tab" data-key="' + x[0] + '" aria-pressed="' + (s.tab === x[0]) + '">' + icon(x[2], 'icon--sm') + esc(W(x[1])) + count(res[x[0]].length) + '</button>'; }).join('');
    var body = !s.q.trim() ? '<div class="empty"><h2>Search everything</h2><p>Names, fields, serial numbers, IP addresses and notes</p></div>'
      : !list.length ? '<div class="empty"><h2>Nothing here</h2><p>' + (full.length ? 'There are results under ' + full.map(function (x) { return esc(W(x[1])); }).join(', ') + '.' : LOOKED) + '</p></div>'
      : '<ul class="rows" style="padding:8px">' + list.map(function (i) { return '<li class="has-copies"><a href="' + i.href + '">' + icon(i.icon) + '<span class="grow"><span class="t">' + esc(i.name) + '</span><span class="s">' + esc([i.companyName || i.kind, i.found].filter(Boolean).join(' · ')) + '</span></span></a>' + (i.type === 'password' ? A.copyButtons(i.rec) : '') + '</li>'; }).join('') + '</ul>';
    var opt = function (v, l, cur) { return '<option value="' + esc(v) + '"' + (cur === v ? ' selected' : '') + '>' + esc(l) + '</option>'; };
    return { nav: '', title: 'Advanced Search', html: '<div class="page"><h1 style="margin-bottom:16px">Search</h1>' +
      '<label class="toolbar__search" style="max-width:none;margin-bottom:12px">' + icon('search', 'icon--sm') + '<span class="sr-only">Search everything</span><input type="search" id="adv-q" placeholder="Search" value="' + esc(s.q) + '" data-act="adv-q">' +
      local('<button type="button" class="btn btn--ghost" data-act="demo" data-what="AI Search">' + icon('sparkle', 'icon--sm') + 'AI Search</button>') + '</label>' +
      '<div class="record"><div>' + (s.q.trim() ? '<div class="tabs" role="group" style="margin-top:0">' + tabs + '</div>' : '') + '<div class="card">' + body + '</div></div>' +
      '<aside class="record__aside card" style="padding:16px" aria-label="Filters"><h2 style="margin-bottom:12px">Filters</h2>' +
      local('<label class="check"><input type="checkbox" data-act="demo-check" data-what="The museum">Include museum</label>') +
      W('<label class="field" style="margin-top:12px"><span>Client Type</span><select data-act="adv-ctype">') + opt('', 'All types', s.ctype) + db.companies.map(function (c) { return c.type; }).filter(function (t, i, l) { return t && l.indexOf(t) === i; }).sort().map(function (t) { return opt(t, t, s.ctype); }).join('') + '</select></label>' +
      '<label class="field"><span>Asset Layout</span><select data-act="adv-layout">' + opt('', 'All layouts', s.layout) + db.layouts.map(function (l) { return opt(l.id, l.name, s.layout); }).join('') + '</select></label>' +
      '<button type="button" class="btn btn--ghost" data-act="adv-clear">Clear All</button></aside></div></div>' };
  };

  /* helpers shared with app-more.js */
  A.h = { top: top, said: said, built: built, GLOBAL_CORE: GLOBAL_CORE, GLOBAL_TOOLS: GLOBAL_TOOLS, assetsIn: assetsIn, expOf: expOf, expHref: expHref, answer: answer, openRuns: openRuns, mark: mark, many: many, names: names, admin: { load: loadLive, todo: adminTodo, count: adminCount, ready: function () { return !A.remote || !!live.ready; }, all: function () { return !!(live.mail && live.backup); } }, finder: finder, flagCol: flagCol, labelFilter: labelFilter, link: link, crumbs: crumbs, recordTitle: recordTitle, btn: btn, demoBtn: demoBtn, local: local, serverBtn: serverBtn, editButtons: editButtons, count: count, tab: tab, tabState: tabState, notFound: notFound, shell: shell, sideGroup: sideGroup, sideItem: sideItem, clientSidebar: clientSidebar, listHead: listHead, group: group, recordButtons: recordButtons, flagBanners: flagBanners, NOT_BUILT: NOT_BUILT, articlesTable: articlesTable, byCompany: byCompany, ADMIN: ADMIN };
})();
