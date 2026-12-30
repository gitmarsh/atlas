/* The client portal: what a client's own people see. A page of its own, so that none of the staff interface is in it. */
(function () {
  'use strict';
  var root = document.getElementById('portal'), D = null, own = {}, q = '', shown = {}, timer, dark = matchMedia('(prefers-color-scheme: dark)').matches;
  var LINE = { search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.5-4.5"/>', key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9"/><path d="M16 7l3 3"/>', out: '<path d="M10 4H5v16h5"/><path d="M15 8l4 4-4 4M19 12H9"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5"/>', moon: '<path d="M20 14A8 8 0 0110 4a8 8 0 1010 10z"/>' };
  function line(name, cls) { return '<svg class="icon ' + (cls || '') + '" viewBox="0 0 24 24" aria-hidden="true">' + LINE[name] + '</svg>'; }
  try { var kept = localStorage.getItem('atlas-portal-look'); if (kept) dark = kept === 'dark'; } catch (e) { /* the system decides */ }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function toast(t) { var el = document.getElementById('toast'); el.textContent = t; el.hidden = false; clearTimeout(timer); timer = setTimeout(function () { el.hidden = true; }, 3400); }
  function call(method, url, body) {
    return fetch(url, { method: method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (d) {
        if (r.status === 401 || r.status === 403 && d && d.error && d.error.code === 'two_factor_required') { location.href = '/'; throw new Error('Sign in again'); }
        if (!r.ok) { var e = d && d.error || {}; throw new Error(e.details && e.details[Object.keys(e.details)[0]] || e.message || 'Something went wrong'); }
        return d;
      });
    });
  }
  /* Safari wants to be told of the text while the click is still fresh. */
  function copy(text) {
    var late = function () { return text.then(function (t) { return navigator.clipboard.writeText(t).catch(function () { throw new Error('Copy was blocked by the browser. Use Show instead'); }); }); };
    if (!window.ClipboardItem || !navigator.clipboard.write) return late();
    return navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(function (t) { return new Blob([t], { type: 'text/plain' }); }) })]).catch(late);
  }
  function hit(s) { return !q || String(s).toLowerCase().indexOf(q) >= 0; }
  function plain(html) { return String(html).replace(/<[^>]+>/g, ' '); }
  function field(f) {
    var v = f.html ? '<div class="rich">' + window.cleanHtml(f.html) + '</div>' : f.href ? '<a href="' + esc(f.href) + '" target="_blank" rel="noopener noreferrer">' + esc(f.v) + '</a>' : esc(f.v).replace(/\n/g, '<br>');
    return '<div class="fields__row"><dt>' + esc(f.l) + '</dt><dd>' + v + '</dd></div>';
  }
  function section(id, title, file, items) { return items.length ? '<section class="card portal__part" id="' + id + '"><h2><img class="icon icon--color" src="assets/brand/icons/' + file + '.svg" alt="">' + title + '</h2>' + items.join('') + '</section>' : ''; }
  function fold(key, name, note, inside) { return '<details class="portal__row" data-key="' + esc(key) + '"><summary><span><strong>' + esc(name) + '</strong>' + (note ? '<span class="item__note">' + esc(note) + '</span>' : '') + '</span></summary>' + inside + '</details>'; }
  function button(what, p, text) { return '<button type="button" class="btn" data-do="' + what + '" data-id="' + esc(p.id) + '" aria-label="' + (what === 'show' ? text + ' the password of ' : what === 'copy' ? 'Copy the password of ' : 'One-time code of ') + esc(p.name) + '">' + text + '</button>'; }
  /* What is open and where the keyboard is stay as they are when the list is drawn again. */
  function draw() {
    var c = D.company, box = document.getElementById('portal-list'), at = document.activeElement, held = at && box.contains(at) && at.getAttribute('data-do') ? [at.getAttribute('data-do'), at.getAttribute('data-id')] : null, open = {};
    [].forEach.call(box.querySelectorAll('details[open]'), function (d) { open[d.getAttribute('data-key')] = 1; });
    var art = D.articles.filter(function (a) { return hit(a.name + a.folder + plain(a.html)); }), pw = D.passwords.filter(function (p) { return hit(p.name + p.username + p.url); });
    var as = D.assets.filter(function (a) { return hit(a.name + a.layout + a.fields.map(function (f) { return f.v || ''; }).join(' ')); });
    box.innerHTML = (!q && c.overview ? '<section class="card portal__part portal__over rich">' + window.cleanHtml(c.overview) + '</section>' : '') +
      section('articles', 'Articles', 'knowledge-base', art.map(function (a) { return fold('r' + a.id, a.name, a.folder, '<div class="rich">' + window.cleanHtml(a.html) + '</div>'); })) +
      section('passwords', 'Passwords', 'passwords', pw.map(function (p) {
        var s = shown[p.id], on = s !== undefined;
        return '<div class="portal__row portal__pw"><div class="portal__who"><strong>' + esc(p.name) + '</strong>' + (p.username ? '<span class="mono">' + esc(p.username) + '</span>' : '') + (p.url && /^https?:/.test(p.url) ? '<a class="small" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">' + esc(p.url) + '</a>' : '') + '</div><span class="mono portal__secret">' + (on ? esc(s) || '(empty)' : '••••••••') + '</span><div class="btn-group">' + button('show', p, on ? 'Hide' : 'Show') + (navigator.clipboard ? button('copy', p, 'Copy') : '') + (p.hasOtp ? button('otp', p, 'Code') : '') + '</div></div>';
      })) +
      section('assets', 'Documentation', 'asset-layouts', as.map(function (a) { return fold('a' + a.id, a.name, a.layout, '<dl class="fields">' + a.fields.filter(function (f) { return f.l && (f.v || f.html); }).map(field).join('') + '</dl>'); })) ||
      '<section class="card portal__part"><div class="empty">' + (q ? '<p>Nothing found for “' + esc(q) + '”. Try another word.</p>' : '<h2>Nothing is shared here yet</h2><p>Articles, passwords and documentation appear on this page as soon as they are shared with ' + esc(c.name) + '.</p>') + '</div></section>';
    [].forEach.call(box.querySelectorAll('details'), function (d) { if (open[d.getAttribute('data-key')]) d.open = true; });
    if (held) [].forEach.call(box.querySelectorAll('[data-do="' + held[0] + '"]'), function (b) { if (b.getAttribute('data-id') === held[1]) b.focus({ preventScroll: true }); });
  }
  function look() {
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var b = document.getElementById('portal-look'), logo = document.getElementById('portal-logo'), say = 'Switch to ' + (dark ? 'light' : 'dark') + ' mode', src = own.header || own.signin;
    if (b) { b.innerHTML = line(dark ? 'sun' : 'moon'); b.title = say; b.setAttribute('aria-label', say); }
    if (logo) logo.innerHTML = src ? '<img src="' + esc(src) + '" alt="' + esc(D ? D.instance : '') + '">' : '<img src="assets/brand/img/atlas-logo-' + (dark ? 'dark' : 'light') + '.webp" alt="Atlas by Ariat Systems" width="127" height="54">';
  }
  function bar(act, name, text) { return '<button type="button" class="btn btn--ghost" data-do="' + act + '">' + line(name, 'icon--sm') + '<span>' + text + '</span></button>'; }
  function frame(tools, inside) {
    root.innerHTML = '<header class="header"><span class="header__logo" id="portal-logo"></span><div class="header__tools portal__tools"><button type="button" class="tool-btn" id="portal-look" data-do="look"></button>' + tools + '</div></header><main class="portal"><div class="page">' + inside + '</div></main>'; look();
  }
  function start() {
    var c = D.company, any = D.articles.length || D.passwords.length || D.assets.length;
    frame(bar('password', 'key', 'Change password') + bar('out', 'out', 'Sign out'), '<div class="head"><div class="head__name">' + (c.logo ? '<img class="portal__logo" src="' + esc(c.logo) + '" alt="">' : '<img class="icon icon--color" src="assets/brand/icons/client-portal.svg" alt="">') + '<h1>' + esc(c.name) + '</h1></div><p class="head__sub">Signed in as ' + esc(D.user.name) + '</p></div>' +
      (any ? '<label class="toolbar__search portal__search">' + line('search', 'icon--sm') + '<span class="sr-only">Search</span><input type="search" id="portal-q" placeholder="Search"></label>' : '') + '<div id="portal-list"></div>');
    document.title = c.name + ' - ' + D.instance; draw();
  }
  function dialog() {
    var d = document.createElement('dialog'); d.className = 'portal__dialog'; d.setAttribute('aria-labelledby', 'portal-dialog');
    d.innerHTML = '<form class="modal"><div class="modal__head"><h2 id="portal-dialog">Change password</h2><button type="button" class="btn btn--ghost btn--icon" data-do="close" aria-label="Close">' + line('close') + '</button></div><div class="modal__body">' + [['current', 'Current password', 'current-password'], ['next', 'New password (at least 8 characters)', 'new-password'], ['again', 'New password again', 'new-password']].map(function (f) { return '<label class="field"><span>' + f[1] + '</span><input type="password" name="' + f[0] + '" autocomplete="' + f[2] + '" required></label>'; }).join('') + '<p class="field__error" role="alert" hidden></p></div><div class="modal__foot"><button type="button" class="btn" data-do="close">Cancel</button><button type="submit" class="btn btn--primary">Change password</button></div></form>';
    document.body.appendChild(d); d.showModal(); d.addEventListener('close', function () { d.remove(); });
    d.querySelector('form').onsubmit = function (e) {
      e.preventDefault(); var f = e.target.elements, error = d.querySelector('.field__error'), no = function (t) { error.textContent = t; error.hidden = false; }; error.hidden = true;
      if (f.next.value !== f.again.value) { no('The two new passwords differ'); f.again.focus(); return; }
      call('POST', '/api/auth/password', { current: f.current.value, next: f.next.value }).then(function () { d.close(); toast('Password changed'); }, function (x) { no(x.message); });
    };
  }
  document.addEventListener('input', function (e) { if (e.target.id === 'portal-q') { q = e.target.value.trim().toLowerCase(); draw(); } });
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-do]'); if (!b) return;
    var id = b.getAttribute('data-id'), url = '/api/portal/passwords/' + encodeURIComponent(id);
    switch (b.getAttribute('data-do')) {
      case 'out': call('POST', '/api/auth/logout', {}).then(function () { location.href = '/'; }); break;
      case 'password': dialog(); break;
      case 'look': dark = !dark; try { localStorage.setItem('atlas-portal-look', dark ? 'dark' : 'light'); } catch (x) { /* for this visit only */ } look(); break;
      case 'close': b.closest('dialog').close(); break;
      case 'show':
        if (shown[id] !== undefined) { delete shown[id]; draw(); break; }
        call('GET', url + '/reveal').then(function (r) { shown[id] = r.password; draw(); setTimeout(function () { delete shown[id]; draw(); }, 45000); }, function (x) { toast(x.message); }); break;
      case 'copy': copy(call('GET', url + '/reveal').then(function (r) { return r.password; })).then(function () { toast('Password copied'); }, function (x) { toast(x.message); }); break;
      case 'otp': call('GET', url + '/otp').then(function (r) { toast('Code ' + r.code + ', valid ' + r.expiresIn + ' seconds'); }, function (x) { toast(x.message); }); break;
    }
  });
  look();
  /* The branding first, so that no other logo shows for a moment. */
  fetch('/api/meta').then(function (r) { return r.json(); }).catch(function () { return {}; }).then(function (m) {
    own = m.branding || {};
    if (own.css) { var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = own.css; document.head.appendChild(l); }
    return call('GET', '/api/portal');
  }).then(function (d) { D = d; start(); }).catch(function (e) { frame(bar('out', 'out', 'Sign out'), '<div class="head"><h1>Not available</h1><p class="head__sub">' + esc(e.message) + '</p></div>'); });
})();
