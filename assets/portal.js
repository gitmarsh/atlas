/* The client portal: what a client's own people see. A page of its own, so that none of the staff interface is in it. */
(function () {
  'use strict';
  var root = document.getElementById('portal'), D = null, q = '', shown = {}, timer;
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
  function hit(s) { return !q || String(s).toLowerCase().indexOf(q) >= 0; }
  function plain(html) { return String(html).replace(/<[^>]+>/g, ' '); }
  function field(f) {
    var v = f.html ? '<div class="rich">' + window.cleanHtml(f.html) + '</div>' : f.href ? '<a href="' + esc(f.href) + '" target="_blank" rel="noopener noreferrer">' + esc(f.v) + '</a>' : esc(f.v).replace(/\n/g, '<br>');
    return '<dt>' + esc(f.l) + '</dt><dd>' + v + '</dd>';
  }
  function section(id, title, items) { return items.length ? '<section id="' + id + '"><h2>' + title + '</h2>' + items.join('') + '</section>' : ''; }
  function draw() {
    var c = D.company, art = D.articles.filter(function (a) { return hit(a.name + a.folder + plain(a.html)); }), pw = D.passwords.filter(function (p) { return hit(p.name + p.username + p.url); });
    var as = D.assets.filter(function (a) { return hit(a.name + a.layout + a.fields.map(function (f) { return f.v || ''; }).join(' ')); });
    var body = (!q && c.overview ? '<section class="card portal__box rich">' + window.cleanHtml(c.overview) + '</section>' : '') +
      section('articles', 'Articles', art.map(function (a) { return '<details class="card portal__box"><summary><strong>' + esc(a.name) + '</strong>' + (a.folder ? ' <span class="muted small">' + esc(a.folder) + '</span>' : '') + '</summary><div class="rich">' + window.cleanHtml(a.html) + '</div></details>'; })) +
      section('passwords', 'Passwords', pw.map(function (p) {
        var s = shown[p.id];
        return '<div class="card portal__box portal__pw"><div><strong>' + esc(p.name) + '</strong><br><span class="mono">' + esc(p.username) + '</span>' + (p.url && /^https?:/.test(p.url) ? '<br><a class="small" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">' + esc(p.url) + '</a>' : '') + '</div><div><span class="mono">' + (s === undefined ? '••••••••' : esc(s) || '(empty)') + '</span> <button type="button" class="btn" data-do="show" data-id="' + esc(p.id) + '">' + (s === undefined ? 'Show' : 'Hide') + '</button> ' + (navigator.clipboard ? '<button type="button" class="btn" data-do="copy" data-id="' + esc(p.id) + '">Copy</button> ' : '') + (p.hasOtp ? '<button type="button" class="btn" data-do="otp" data-id="' + esc(p.id) + '">Code</button>' : '') + '</div></div>';
      })) +
      section('assets', 'Documentation', as.map(function (a) { return '<details class="card portal__box"><summary><strong>' + esc(a.name) + '</strong> <span class="muted small">' + esc(a.layout) + '</span></summary><dl class="portal__fields">' + a.fields.filter(function (f) { return f.l && (f.v || f.html); }).map(field).join('') + '</dl></details>'; }));
    document.getElementById('portal-main').innerHTML = body || '<div class="card portal__box"><p class="muted">' + (q ? 'Nothing found' : 'Nothing is shared here yet.') + '</p></div>';
  }
  function frame() {
    var c = D.company;
    root.innerHTML = '<header class="portal__head"><div class="portal__who">' + (c.logo ? '<img src="' + esc(c.logo) + '" alt="">' : '') + '<div><strong>' + esc(c.name) + '</strong><br><span class="small">' + esc(D.instance) + '</span></div></div><label class="portal__search"><span class="sr-only">Search</span><input type="search" class="input" id="portal-q" placeholder="Search"></label><div class="btn-group"><span class="small">' + esc(D.user.name) + '</span><button type="button" class="btn" data-do="password">Change password</button><button type="button" class="btn" data-do="out">Sign out</button></div></header><main class="portal" id="portal-main"></main>';
    document.title = c.name + ' - ' + D.instance; draw();
  }
  function dialog() {
    var d = document.createElement('dialog'); d.className = 'portal__dialog card';
    d.innerHTML = '<form><h2>Change password</h2>' + [['current', 'Current password', 'current-password'], ['next', 'New password (at least 8 characters)', 'new-password'], ['again', 'New password again', 'new-password']].map(function (f) { return '<label class="field"><span>' + f[1] + '</span><input type="password" name="' + f[0] + '" autocomplete="' + f[2] + '" required></label>'; }).join('') + '<div class="btn-group"><button type="button" class="btn" data-do="close">Cancel</button><button type="submit" class="btn btn--primary">Change</button></div></form>';
    document.body.appendChild(d); d.showModal(); d.addEventListener('close', function () { d.remove(); });
    d.querySelector('form').onsubmit = function (e) {
      e.preventDefault(); var f = e.target.elements;
      if (f.next.value !== f.again.value) { toast('The two new passwords differ'); return; }
      call('POST', '/api/auth/password', { current: f.current.value, next: f.next.value }).then(function () { d.close(); toast('Password changed'); }, function (x) { toast(x.message); });
    };
  }
  document.addEventListener('input', function (e) { if (e.target.id === 'portal-q') { q = e.target.value.trim().toLowerCase(); draw(); } });
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-do]'); if (!b) return;
    var id = b.getAttribute('data-id'), url = '/api/portal/passwords/' + encodeURIComponent(id);
    switch (b.getAttribute('data-do')) {
      case 'out': call('POST', '/api/auth/logout', {}).then(function () { location.href = '/'; }); break;
      case 'password': dialog(); break;
      case 'close': b.closest('dialog').close(); break;
      case 'show':
        if (shown[id] !== undefined) { delete shown[id]; draw(); break; }
        call('GET', url + '/reveal').then(function (r) { shown[id] = r.password; draw(); setTimeout(function () { delete shown[id]; draw(); }, 45000); }, function (x) { toast(x.message); }); break;
      case 'copy': call('GET', url + '/reveal').then(function (r) { return navigator.clipboard.writeText(r.password); }).then(function () { toast('Password copied'); }, function (x) { toast(x.message); }); break;
      case 'otp': call('GET', url + '/otp').then(function (r) { toast('Code ' + r.code + ', valid ' + r.expiresIn + ' seconds'); }, function (x) { toast(x.message); }); break;
    }
  });
  if (matchMedia('(prefers-color-scheme: dark)').matches) document.documentElement.setAttribute('data-theme', 'dark');
  call('GET', '/api/portal').then(function (d) { D = d; frame(); }, function (e) { root.innerHTML = '<main class="portal"><div class="card portal__box"><h1>Not available</h1><p>' + esc(e.message) + '</p></div></main>'; });
  fetch('/api/meta').then(function (r) { return r.json(); }).then(function (m) { if (m.branding && m.branding.css) { var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = m.branding.css; document.head.appendChild(l); } }).catch(function () {});
})();
