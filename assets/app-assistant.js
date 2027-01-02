/* The assistant: questions about the documentation, answered by the provider set under Admin > AI. Its face is the
   Atlas orb (app-orb.js). It waits in the lower right corner and turns into a bar for a question; the answer comes in a
   sidebar on the right that the page makes room for. On a phone the orb floats at the edge and opens a sheet. It stays while
   somebody goes through the pages. The conversations live in this tab only. */
(function () {
  'use strict';
  var A = window.App, V = A.views, H = A.h, W = A.words, esc = A.esc, icon = A.icon, btn = H.btn;
  var talks = [], cur = fresh(), folds = {}, S = null;
  /* One conversation. It joins the list with its first question. */
  function fresh() { return { turns: [], busy: false, draft: '', files: [] }; }
  function titleOf(t) { return t.turns.length ? t.turns[0].text : 'New conversation'; }
  var HREF = { company: '#/c/', asset: '#/a/', password: '#/passwords/', article: '#/kba/', process: '#/processes/', website: '#/websites/', network: '#/networks/', rack: '#/racks/', script: '#/scripts/', ai: '#/ai/' }, ICON = { company: 'store', asset: 'circle', password: 'key', article: 'book', process: 'check', website: 'globe', network: 'network', rack: 'rack', script: 'code', ai: 'sparkle' };
  /* Plain text with the little formatting models like to use. Everything is escaped first; links and pictures stay text. */
  function pretty(t) {
    var out = [], list = null, code = null, inline = function (s) { return esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>'); }, end = function () { if (list) { out.push('</' + list + '>'); list = null; } };
    String(t).split('\n').forEach(function (line) {
      if (/^\s*```/.test(line)) { if (code) { out.push('<pre>' + esc(code.join('\n')) + '</pre>'); code = null; } else { end(); code = []; } return; }
      if (code) { code.push(line); return; }
      var b = /^\s*[-*•]\s+(.*)$/.exec(line), n = /^\s*\d+[.)]\s+(.*)$/.exec(line), h = /^#{1,4}\s+(.*)$/.exec(line), kind = b ? 'ul' : n ? 'ol' : null;
      if (kind) { if (list !== kind) { end(); out.push('<' + kind + '>'); list = kind; } out.push('<li>' + inline((b || n)[1]) + '</li>'); return; }
      end(); if (h) out.push('<h4>' + inline(h[1]) + '</h4>'); else if (line.trim()) out.push('<p>' + inline(line) + '</p>');
    });
    end(); if (code) out.push('<pre>' + esc(code.join('\n')) + '</pre>');
    return out.join('');
  }
  A.pretty = pretty;
  /* ================= the panel ================= */
  var D = document, KEY = 'atlas-assistant', KEPT = 'atlas-assistant-talk', shell = null, orb = null, off = '', was = '', spoke = 0, bar = false, saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}
  var TRY = ['Which warranties end in the next 90 days?', 'How do we offboard an employee?', 'Which clients have no backup documented?'];
  var TRY_HERE = { company: ['What should I know about this client?', 'What ends here in the next 90 days?', 'What is missing in this documentation?'], '': ['Sum this up for me', 'What else do we know about this?', 'What is missing here?'] };
  var PATH = { c: 'company', a: 'asset', passwords: 'password', processes: 'process', racks: 'rack', websites: 'website', networks: 'network', scripts: 'script', ai: 'ai', kba: 'article' };
  function el(id) { return D.getElementById(id); }
  function keep() { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (e) {} }
  /* Beside the page, not above it: everywhere but on a phone. */
  function small() { return matchMedia('(max-width: 760px)').matches; }
  /* The record on the page. The question goes along with it, unless somebody took it out. */
  function page() { var p = location.hash.replace(/^#\/?/, '').split('/'), t = PATH[p[0]], i = t && p[1] && A.info(t, decodeURIComponent(p[1])); return i ? { type: t, id: i.id || decodeURIComponent(p[1]), name: i.name, icon: i.icon } : null; }
  function about() { var p = page(); return p && off !== p.type + p.id ? p : null; }
  function tool(act, ic, name, key) { return '<button type="button" class="aide__btn" data-act="' + act + '"' + (key ? ' data-key="' + key + '"' : '') + ' aria-label="' + name + '" title="' + name + '">' + icon(ic, 'icon--sm') + '</button>'; }
  function build() {
    shell = D.createElement('div'); shell.id = 'aide'; shell.className = 'aide';
    shell.innerHTML = '<button type="button" class="orb" id="orb" data-act="aide" aria-controls="aide-card" aria-describedby="orb-how">' + icon('c:assistant', 'orb__still') + '<canvas aria-hidden="true"></canvas></button><span id="orb-how" class="sr-only"></span>' +
      '<div class="aide__shape" aria-hidden="true"></div>' +
      '<section class="aide__card" id="aide-card" aria-label="Assistant" hidden><div class="aide__head"><div class="aide__switch" id="aide-switch"></div><span class="aide__tools">' + tool('aide-new', 'plus', 'New conversation') + '<button type="button" class="aide__btn" data-act="aide-close" aria-label="Close the assistant" title="Close the assistant">' + icon('panel', 'icon--sm aide__fold') + icon('x', 'icon--sm aide__x') + '</button></span></div>' +
      '<div class="aide__log" id="aide-log" aria-live="polite"></div><form id="ai-form" class="aide__ask"><span class="aide__top"><span id="aide-about"></span><span class="aide__hint"></span>' + tool('aide-full', 'panel', 'Open the conversation') + '</span><span id="aide-files"></span><button type="button" class="aide__seat" data-act="aide" tabindex="-1" aria-hidden="true">Ask Atlas</button><button type="button" class="aide__btn" id="aide-clip" data-act="aide-clip" aria-label="Attach a file" title="Attach a file" hidden>' + icon('clip', 'icon--sm') + '</button><input type="file" id="aide-pick" multiple hidden><textarea id="ai-text" rows="1" placeholder="Ask your documentation" aria-label="Your question"></textarea><button type="submit" class="btn btn--primary btn--icon" aria-label="Ask">' + icon('send', 'icon--sm') + '</button></form></section>' +
      '<button type="button" class="aide__rail" data-act="aide" tabindex="-1" aria-hidden="true" title="Close the assistant"></button>';
    D.body.insertBefore(shell, el('modal-root'));
    orb = A.orb(shell, el('orb'), { side: saved.side, at: saved.at, docked: function () { return !small(); }, moved: function (side, at) { saved.side = side; saved.at = at; keep(); place(); } });
    el('aide-log').addEventListener('toggle', function (e) { var k = e.target.getAttribute('data-fold'); if (k) folds[k] = e.target.open; }, true);
    matchMedia('(max-width: 760px)').addEventListener('change', function () { place(); orb.settle(true); });
    el('ai-text').addEventListener('input', mood); el('ai-text').addEventListener('blur', mood); el('ai-text').addEventListener('focus', mood);
    /* A reload, also the one after an update, keeps the conversation. It never outlives the tab or the session. */
    try { var k = JSON.parse(sessionStorage.getItem(KEPT)); sessionStorage.removeItem(KEPT); if (k && A.db.user && k.of === A.db.user.id) { talks = (k.talks || [k.turns || []]).filter(function (t) { return t.length; }).map(function (t) { return { turns: t, busy: false, draft: '', files: [] }; }); cur = (k.talks ? talks[k.at] : talks[0]) || cur; el('ai-text').value = k.draft; } } catch (e) {}
    log();
  }
  /* What the orb shows: it thinks while a question is out, speaks for as long as the answer takes to look over, and listens while one is typed. */
  function mood() { if (orb) orb.mood(cur.busy ? 'thinking' : Date.now() < spoke ? 'speaking' : up() && D.activeElement === el('ai-text') && el('ai-text').value ? 'listening' : 'idle'); }
  function speak(text) { var ms = Math.min(7000, 1500 + text.length * 12); spoke = Date.now() + ms; mood(); setTimeout(mood, ms + 20); }
  function up() { return !!shell && !shell.hidden && !el('aide-card').hidden; }
  /* Open with the conversation, not only as the bar for a question. */
  function wide() { return up() && !!saved.open; }
  /* Between its three shapes: the orb glides to where the bar begins, the bar grows out of it, then what is in it appears.
     Back it goes the other way round. Another change in between starts from where things are. */
  function box(e) { var b = e.getBoundingClientRect(), z = parseFloat(getComputedStyle(D.body).zoom) || 1; return { left: b.left / z, top: b.top / z, width: b.width / z, height: b.height / z }; }
  function px(b, round) { return { left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', height: b.height + 'px', borderRadius: round + 'px' }; }
  function morph(change) {
    if (!shell || shell.hidden || small() || matchMedia('(prefers-reduced-motion: reduce)').matches) return change();
    var card = el('aide-card'), o = el('orb'), shape = shell.querySelector('.aide__shape'), on = up(), was0 = on ? box(card) : null, at = box(o), corner = on ? 16 : at.width / 2;
    [card, o, shape].forEach(function (e) { e.getAnimations().forEach(function (a) { if (a.id === 'morph') a.cancel(); }); });
    change(); if (shell.hidden) return;
    var now = up(), to = box(o), is = now ? box(card) : null; if (!on && !now) return;
    var ms = on && now ? 320 : 460, glide = { duration: ms, easing: 'linear', id: 'morph' }, soft = 'cubic-bezier(.3, .7, .2, 1)', from = { translate: (at.left - to.left) + 'px ' + (at.top - to.top) + 'px' };
    if (on && now) { shape.animate([Object.assign(px(was0, 16), { opacity: 1, easing: soft }), Object.assign(px(is, wide() ? 0 : 16), { opacity: 1 })], glide); o.animate([Object.assign({ easing: soft }, from), { translate: '0 0' }], glide); }
    else if (now) {
      var seat = { left: is.left, top: is.top + is.height - at.height, width: at.width, height: at.height }; if (wide()) seat.top = is.top;
      shape.animate([Object.assign(px(at, corner), { opacity: 1, easing: soft }), Object.assign(px(seat, corner), { opacity: 1, offset: .45, easing: soft }), Object.assign(px(is, wide() ? 0 : 16), { opacity: 1 })], glide);
      o.animate([Object.assign({ easing: soft }, from), { translate: '0 0', offset: .45 }, { translate: '0 0' }], glide);
    } else {
      var back = { left: was0.left, top: at.top, width: to.width, height: to.height };
      shape.animate([Object.assign(px(was0, 16), { opacity: 1, easing: soft }), Object.assign(px(back, to.width / 2), { opacity: 1, offset: .45, easing: soft }), Object.assign(px(to, to.width / 2), { opacity: 1 })], glide);
      o.animate([from, Object.assign({ offset: .45, easing: soft }, from), { translate: '0 0' }], glide);
    }
    if (now) card.animate([{ opacity: 0 }, { opacity: 0, offset: .7 }, { opacity: 1 }], glide);
  }
  /* Secrets come beside the text, which only has stand-ins for them. What goes back to the provider later is the text. */
  function unveil(html, t, n) {
    return html.replace(/«secret:[0-9a-f]{6}»/g, function (k) {
      var v = t.secrets && t.secrets[k], at = ' data-turn="' + n + '" data-key="' + k + '"'; if (!v) return '<span class="muted">(hidden, ask again to see it)</span>';
      return '<span class="aide__secret"><span class="mono">' + (t.shown && t.shown[k] ? esc(full(v)) : '••••••••') + '</span>' + ['show', 'copy'].map(function (w) { var name = w === 'copy' ? 'Copy' : t.shown && t.shown[k] ? 'Hide' : 'Show'; return '<button type="button" class="aide__btn" data-act="ai-secret-' + w + '"' + at + ' aria-label="' + name + '" title="' + name + '">' + icon(w === 'copy' ? 'copy' : 'eye', 'icon--sm') + '</button>'; }).join('') + '</span>';
    });
  }
  function full(v) { return v.indexOf('/share.html#') === 0 ? (A.db.settings.publicUrl || location.origin).replace(/\/+$/, '') + v : v; }
  /* Several to click, or all of them clicked: one button for what comes next. */
  function rest(t, n) {
    var l = t.proposals || [], open = l.filter(function (p) { return !p.state; }); if (!l.length || n !== cur.turns.length - 1 || cur.busy) return '';
    var many = open.filter(function (p) { return p.kind !== 'mapping'; }).length;
    return many > 1 ? '<p class="aide__rest">' + btn('Do all ' + many, 'ai-apply-all', 'data-turn="' + n + '"', 'check', 'btn--sm') + '</p>' : !open.length && l.some(function (p) { return p.state === 'done'; }) ? '<p class="aide__rest">' + btn('Go on', 'ai-go-on', '', 'send', 'btn--sm') + '</p>' : '';
  }
  /* What the provider has to know about its own answer: what was done, and what became of the proposals. */
  function told(t) {
    var of = function (x) { return x.title + (x.lines.length ? ' (' + x.lines.join('; ').slice(0, 300) + ')' : ''); }, l = (t.done || []).map(function (d) { return 'Done: ' + of(d); }).concat((t.proposals || []).map(function (p) { return (p.state === 'done' ? (p.auto ? 'Done: ' : 'The person clicked, done: ') : p.state === 'no' ? 'The person refused: ' : p.error ? 'The person clicked, it failed (' + p.error + '): ' : 'Not clicked yet: ') + of(p) + (p.made ? ', id ' + p.made : ''); }));
    return t.text + (l.length ? '\n\n[Atlas: ' + l.join('\n') + ']' : '');
  }
  /* The page shows what changed, unless somebody is in the middle of something there. */
  function refresh() { return A.loadRemote().then(function (ok) { if (!ok) return; if (A.unsaved && A.unsaved() || A.modalDirty && A.modalDirty() || D.getElementById('modal-root').firstChild) A.toast('The assistant changed something. Reload when you are done here'); else A.render(); }); }
  function fileOf(t, ref) { var f = t.files.filter(function (x) { return x.ref === ref; })[0]; if (!f) throw new Error('The file is no longer here. Attach it again'); return f.file; }
  /* The contents of attached files go in here, in the browser: as text, or as Base64 where the field is called data. */
  function filled(t, v, key) {
    var m = typeof v === 'string' && /^«(file-\d+)»$/.exec(v);
    if (m) return key !== 'data' ? fileOf(t, m[1]).text() : new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(r.result.slice(r.result.indexOf(',') + 1)); }; r.onerror = no; r.readAsDataURL(fileOf(t, m[1])); });
    if (!v || typeof v !== 'object') return Promise.resolve(v);
    var out = Array.isArray(v) ? [] : {}; return Promise.all(Object.keys(v).map(function (k) { return filled(t, v[k], k).then(function (x) { out[k] = x; }); })).then(function () { return out; });
  }
  function send(p, t) {
    if (p.text === undefined && !p.file) return Promise.resolve().then(function () { return filled(t, p.body, ''); }).then(function (body) { return Api.request(p.method, p.url, body); });
    return Promise.resolve().then(function () { return fetch(p.url, { method: p.method, credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: p.file ? fileOf(t, p.file) : p.text }); }).then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.error.message); return d; }); });
  }
  function apply(p, t) {
    if (p.state || p.busy) return Promise.resolve(false); p.busy = true; p.error = '';
    return send(p, t).then(function (r) { p.busy = false; p.state = 'done'; p.body = undefined; p.made = r && typeof r.id === 'string' ? r.id : r && typeof r.url === 'string' ? r.url : ''; p.got = r && (r.key || r.path && full(r.path) || r.link || r.invitation && r.invitation.link) || ''; return true; }, function (e) { p.busy = false; if (!e.ended) p.error = Api.words(e); return false; });
  }
  /* One after another, those that need no click but a file only this page has. */
  function autos(t, turn) {
    var did = 0; return (turn.proposals || []).filter(function (p) { return p.auto; }).reduce(function (before, p) { return before.then(function () { return apply(p, t).then(function (ok) { if (ok) did++; if (t === cur) log(); }); }); }, Promise.resolve()).then(function () { if (did) refresh(); });
  }
  function chips() {
    el('aide-clip').hidden = !A.isAdmin() || A.db.assistant === 'off';
    el('aide-files').innerHTML = cur.files.filter(function (f) { return !f.sent; }).map(function (f) { return '<span class="pill">' + icon('file', 'icon--sm') + '<span>' + esc(f.file.name) + '</span><button type="button" class="aide__btn" data-act="aide-unclip" data-key="' + f.ref + '" aria-label="Remove ' + esc(f.file.name) + '" title="Remove">' + icon('x', 'icon--sm') + '</button></span>'; }).join('');
  }
  function clip(list) { [].forEach.call(list, function (f) { cur.n = (cur.n || 0) + 1; cur.files.push({ ref: 'file-' + cur.n, file: f }); }); chips(); }
  function log() {
    if (!shell) return; chips();
    var turns = cur.turns;
    el('aide-log').innerHTML = turns.map(function (t, n) {
      return '<div class="chat__turn chat__turn--' + t.role + '">' + (t.role === 'user' ? (t.about ? '<span class="aide__of">' + esc(t.about) + '</span>' : '') + (t.names && t.names.length ? '<span class="aide__of">' + esc(t.names.join(', ')) + '</span>' : '') + esc(t.text).replace(/\n/g, '<br>') : '<div class="rich">' + unveil(pretty(t.text), t, n) + '</div>' + (t.done && t.done.length ? '<details class="aide__done"' + (t.done.length < 4 ? ' open' : '') + '><summary>' + icon('check', 'icon--sm') + '<span>' + t.done.length + (t.done.length === 1 ? ' change in Atlas' : ' changes in Atlas') + '</span></summary><ul>' + t.done.map(function (d) { return '<li><strong>' + esc(d.title) + '</strong><br>' + d.lines.map(esc).join('<br>') + '</li>'; }).join('') + '</ul></details>' : '') + (t.sources && t.sources.length ? '<p class="chat__sources">' + t.sources.map(function (s) { return '<a class="pill" href="' + HREF[s.type] + esc(s.id) + '">' + icon(ICON[s.type], 'icon--sm') + esc(s.name) + '</a>'; }).join(' ') + '</p>' : '') + (t.proposals || []).map(function (p, k) {
        return '<section class="card proposal"><h3>' + esc(p.title) + '</h3><ul>' + p.lines.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' + (p.state ? '<p class="muted">' + icon(p.state === 'done' ? 'check' : 'x', 'icon--sm') + ' ' + (p.state === 'done' ? 'Done' : p.state === 'gone' ? 'No longer available. Ask for it again' : 'Not done') + '</p>' + (p.got ? '<p class="secret"><span class="mono">' + esc(p.got) + '</span></p>' : '') : (p.error ? '<p class="field__error">' + esc(p.error) + '</p>' : '') + '<div class="btn-group"><button type="button" class="btn ' + (p.method === 'DELETE' ? 'btn--danger' : 'btn--primary') + ' btn--sm" data-act="ai-apply" data-turn="' + n + '" data-key="' + k + '">' + (p.kind === 'mapping' ? 'Apply and sync' : p.method === 'DELETE' ? 'Delete' : 'Do it') + '</button><button type="button" class="btn btn--ghost btn--sm" data-act="ai-refuse" data-turn="' + n + '" data-key="' + k + '">No</button></div>') + '</section>'; }).join('') + (t.downloads || []).map(function (d) { var name = d.lines.join(' · ') || d.title, body = icon('download', 'icon--sm') + '<span>' + esc(name) + '</span>'; return '<p class="aide__rest">' + (d.method === 'GET' ? '<a class="btn btn--sm" download href="' + esc(d.url + (/^\/api\/files\//.test(d.url) && !/[?&]download/.test(d.url) ? (d.url.indexOf('?') < 0 ? '?' : '&') + 'download' : '')) + '" title="' + esc(d.title) + '">' + body + '</a>' : '<button type="button" class="btn btn--sm" data-act="vault-export">' + icon('download', 'icon--sm') + 'Export My Vault</button>') + '</p>'; }).join('') + rest(t, n)) + '</div>';
    }).join('') + (cur.busy ? '<div class="chat__turn chat__turn--assistant muted">Looking it up…</div>' : '') ||
      start();
    head();
    shell.toggleAttribute('data-talk', !!turns.length); shell.querySelector('#ai-form [type=submit]').disabled = cur.busy;
    var l = el('aide-log'), q = l.querySelectorAll('.chat__turn--user'); if (q.length) l.scrollTop += (q[q.length - 1].getBoundingClientRect().top - l.getBoundingClientRect().top) / (parseFloat(getComputedStyle(D.body).zoom) || 1) - 12;
  }
  /* Before the first question: what somebody could ask, in groups that fold, and the other conversations. */
  function group(key, ic, name, open, rows) { return rows ? '<details class="aide__group" data-fold="' + key + '"' + ((key in folds ? folds[key] : open) ? ' open' : '') + '><summary>' + icon(ic, 'icon--sm') + '<span>' + esc(name) + '</span>' + icon('chev', 'icon--sm') + '</summary><ul>' + rows + '</ul></details>' : ''; }
  function start() {
    var p = about(), ask = function (l) { return l.map(function (t) { return '<li><button type="button" class="aide__row" data-act="ai-try">' + esc(W(t)) + '</button></li>'; }).join(''); };
    return '<div class="aide__start"><p>Ask about anything in your documentation. The assistant names its sources. Passwords and secret fields are never sent to the AI provider. ' + (!A.isAdmin() || A.db.assistant === 'off' ? 'It changes nothing.' : 'It can do what you can do in Atlas' + (A.db.assistant === 'all' ? ', at once.' : ', and asks before it deletes, shares or changes settings.')) + '</p>' +
      (p ? group('here', p.icon, 'About ' + p.name, true, ask(TRY_HERE[p.type] || TRY_HERE[''])) : '') + group(p ? 'all-too' : 'all', 'book', 'All documentation', !p, ask(TRY)) +
      group('talks', 'clock', 'Conversations', true, talks.map(function (t, i) { return '<li><button type="button" class="aide__row" data-act="aide-talk" data-key="' + i + '">' + esc(titleOf(t)) + '</button><button type="button" class="aide__btn aide__drop" data-act="aide-drop" data-key="' + i + '" aria-label="Remove ' + esc(titleOf(t)) + '" title="Remove">' + icon('trash', 'icon--sm') + '</button></li>'; }).join('')) + '</div>';
  }
  /* The name of the conversation, which switches to another one. */
  function head() {
    el('aide-switch').innerHTML = A.menu('aide', '<span class="aide__name"><strong>Assistant</strong><small>' + esc(titleOf(cur)) + '</small></span>' + icon('chev', 'icon--sm'), 'class="aide__pick" aria-label="Conversation: ' + esc(titleOf(cur)) + '"',
      (talks.length ? '<h3>Conversations</h3>' + talks.map(function (t, i) { return '<button type="button" class="menu__item" data-act="aide-talk" data-key="' + i + '"' + (t === cur ? ' aria-current="true"' : '') + '><span class="grow">' + esc(titleOf(t)) + '</span>' + (t === cur ? icon('check', 'icon--sm') : '') + '</button>'; }).join('') : '') +
      '<button type="button" class="menu__item" data-act="aide-new">' + icon('plus') + 'New conversation</button>', true);
  }
  /* To another conversation; what was typed stays with the one it was typed in. */
  function turnTo(t) { if (t === cur) return; cur.draft = el('ai-text').value; cur = t; spoke = 0; el('ai-text').value = t.draft; log(); mood(); }
  /* What the page around it has to know: how much room the assistant takes, or where it covers the page. */
  function place() {
    var on = up(), m = !shell || shell.hidden ? '' : !small() ? (wide() ? 'open' : on ? 'bar' : 'shut') : on ? 'open-' + orb.side() : orb.low() ? 'low-' + orb.side() : 'high'; if (m) D.documentElement.setAttribute('data-aide', m); else D.documentElement.removeAttribute('data-aide');
    if (m && small()) D.documentElement.setAttribute('data-aide-side', orb.side()); else D.documentElement.removeAttribute('data-aide-side');
    if (shell) { shell.toggleAttribute('data-open', wide()); shell.toggleAttribute('data-bar', on && !wide()); el('orb-how').textContent = small() ? 'Arrow keys move it to another place at the edge.' : ''; var b = el('orb'), n = on ? 'Close the assistant' : 'Assistant'; b.setAttribute('aria-expanded', String(on)); b.setAttribute('aria-label', n); b.title = on ? n : 'Ask the assistant (Shift+A)'; }
    if (m !== was) { was = m; A.placeToast(); }
  }
  function sync() {
    var may = A.remote && A.signedIn() && A.db.assistant && !!D.querySelector('#app > .header'), show = !!(may && (saved.open || bar && !small())), hid = !shell || shell.hidden;
    if (!A.signedIn()) try { sessionStorage.removeItem(KEPT); } catch (e) {}
    if (may && !shell) build();
    if (shell) { shell.hidden = !may; el('aide-card').hidden = !show; if (may && hid) orb.settle(true); }
    if (show) {
      var p = page(), a = about();
      el('aide-about').innerHTML = !p ? '' : '<button type="button" class="aide__about" data-act="aide-about" aria-pressed="' + !!a + '" title="' + (a ? 'The question is about this record. Click to leave it out' : 'Click to ask about this record') + '">' + icon(a ? p.icon : 'plus', 'icon--sm') + '<span>' + esc(p.name) + '</span></button>';
      shell.querySelector('.aide__hint').textContent = A.isAdmin() && A.db.assistant !== 'off' ? 'Ask a question, or say what to change in Atlas' : 'Answers come with their sources';
      if (!cur.turns.length && !cur.busy) log();
    }
    place(); mood();
  }
  function open(text) { if (!wide()) morph(function () { saved.open = true; bar = false; keep(); sync(); if (up()) log(); }); if (up()) ready(text); }
  /* Only the bar; on a phone there is the sheet for everything. */
  function brief() { if (small()) return open(); morph(function () { bar = true; sync(); }); if (up()) ready(); }
  function ready(text) { orb.wake(); var t = el('ai-text'); if (text) t.value = text; if (text || !matchMedia('(pointer: coarse)').matches) t.focus(); }
  function close() { morph(function () { saved.open = bar = false; keep(); sync(); }); if (shell && !shell.hidden) el('orb').focus(); }
  function clear() { talks = []; cur = fresh(); spoke = 0; round++; if (shell) { el('ai-text').value = ''; log(); mood(); } }
  var round = 0;
  function ask(text) {
    text = text.trim(); if (cur.busy && up()) open(); if (!text || cur.busy) return;
    var p = about(), mine = round, t = cur, turns = t.turns; if (talks.indexOf(t) < 0) talks.unshift(t);
    turns.push({ role: 'user', text: text, about: p ? p.name : '', names: t.files.filter(function (f) { return !f.sent; }).map(function (f) { return f.file.name; }) }); var fresh1 = t.files.filter(function (f) { return !f.sent; }); fresh1.forEach(function (f) { f.sent = true; }); t.busy = true; spoke = 0; el('ai-text').value = ''; log(); mood(); if (up() && !wide()) open();
    Api.post('/api/assistant', { files: t.files.slice(-50).map(function (f) { return { ref: f.ref, name: f.file.name.slice(0, 300), type: f.file.type, size: f.file.size }; }), page: p ? { type: p.type, id: p.id } : undefined, turns: turns.slice(-39).map(function (t) { return { role: t.role, text: t.role === 'user' ? t.text : told(t).slice(0, 29000) }; }).filter(function (t, i) { return i || t.role === 'user'; }) }).then(function (r) { if (mine === round) turns.push({ role: 'assistant', text: r.text, sources: r.sources, proposals: r.proposals, done: r.done, downloads: r.downloads, secrets: r.secrets }); autos(t, turns[turns.length - 1]); if (r.done && r.done.length) refresh(); return true; }, function (e) {
      if (mine !== round) return; turns.pop(); fresh1.forEach(function (f) { f.sent = false; }); chips(); if (!turns.length) talks = talks.filter(function (x) { return x !== t; }); A.toast(e.message, true);
      if (t !== cur) t.draft = t.draft || text; else if (!el('ai-text').value) el('ai-text').value = text;
    }).then(function (ok) {
      if (mine !== round) return; t.busy = false; if (t === cur) { log(); if (ok) speak(turns[turns.length - 1].text); else mood(); } else if (!cur.turns.length) log(); else head();
      if (ok && talks.indexOf(t) >= 0 && (!wide() || t !== cur) && A.signedIn()) A.toast('The assistant has answered', { undo: function () { turnTo(t); open(); }, label: 'Show' });
    });
  }
  A.aide = { toggle: function () { if (up()) close(); else brief(); }, clear: clear };
  /* Old addresses and links to the assistant open the conversation. */
  V.assistant = function () { history.replaceState(null, '', '#/dashboard'); saved.open = true; return V.dashboard(); };
  D.addEventListener('click', function (e) { var a = e.target.closest && e.target.closest('a[href="#/assistant"]'); if (a && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); open(); } });
  window.addEventListener('hashchange', function () { if (small() && saved.open && up()) { saved.open = false; sync(); } });
  window.addEventListener('pagehide', function () { if (!shell || !A.signedIn() || !(talks.length || el('ai-text').value)) return; try { sessionStorage.setItem(KEPT, JSON.stringify({ of: A.db.user.id, draft: el('ai-text').value || (cur.busy ? cur.turns[cur.turns.length - 1].text : ''), at: talks.indexOf(cur), talks: talks.map(function (t) { return (t.busy ? t.turns.slice(0, -1) : t.turns).map(keepable); }) })); } catch (e) {} });
  /* No secret stays in the browser: not one that was shown, nor a proposal that holds one. */
  function keepable(t) { return Object.assign({}, t, { secrets: undefined, shown: undefined, proposals: t.proposals && t.proposals.map(function (p) { return Object.assign({}, p, { got: undefined, busy: undefined }, p.secret || p.file || /«file-\d+»/.test(JSON.stringify(p.body || '')) ? { body: undefined, state: p.state || 'gone' } : {}); }) }); }
  var after0 = A.afterRender; A.afterRender = function () { if (after0) after0.apply(this, arguments); sync(); };
  var signed0 = A.setSignedIn; A.setSignedIn = function (yes) { if (!yes) clear(); return signed0.apply(this, arguments); };
  var ACTS = [['off', 'Only answer questions'], ['ask', 'Everything, with a click for what is hard to undo'], ['all', 'Everything, without a click']];
  function load() { return Api.get('/api/admin/ai').then(function (r) { S = r; A.render(); }, function () {}); }
  function aiPage() {
    if (!S) { load(); return { nav: 'admin', title: 'AI', html: H.shell('', '<p class="muted">Loading…</p>') }; }
    var name = { off: 'Off', anthropic: 'Anthropic', openai: 'Compatible service' }[S.provider];
    var main = H.listHead([['Admin', '#/admin'], ['AI']], 'sparkle', 'AI', 'An assistant that answers from your documentation, with a provider of your choice.', '') + '<div class="settings"><section class="card"><div class="line"><span><strong>Assistant</strong><br><span class="muted">' + esc(name) + (S.provider === 'off' ? '' : ' · ' + esc(S.model || S.defaultModel)) + '</span></span><span class="btn-group">' + btn('Configure', 'ai-setup', '', 'gear', 'btn--primary') + (S.provider === 'off' ? '' : btn('Test', 'ai-test', '', 'send')) + '</span></div>' +
      '<p class="note">Questions and the records that answer them are sent to this provider. Passwords and secret fields never are: when you ask for one, only you see it. For data that may not leave your house, use a model on your own server, for example with Ollama.</p></section>' +
      '<section class="card"><h2>Your own assistants (MCP)</h2><p>Claude, and other assistants that speak MCP, can read the documentation too. They need this address and an API key.</p><p class="secret" style="margin:12px 0"><span class="mono">' + esc((A.db.settings.publicUrl || location.origin).replace(/\/+$/, '')) + '/api/mcp</span></p><p class="muted">Make the key under ' + H.link('#/admin/api-keys', 'API Keys') + W(' and limit it to one client if the assistant is for one client. It is sent as “Authorization: Bearer …”.') + '</p></section></div>';
    return { nav: 'admin', title: 'AI', html: H.shell('', main) };
  }
  function fields(s) {
    if (s.provider === 'off') return '';
    return (s.provider === 'openai' ? A.field('Address', 'baseUrl', s.baseUrl || 'https://api.openai.com/v1') + '<p class="note">OpenAI, Azure, OpenRouter, Mistral, or your own server: Ollama is at http://…:11434/v1. The model has to be able to use tools.</p>' : '') + A.field(s.provider === 'openai' ? 'Model' : 'Model (empty for ' + s.defaultModel + ')', 'model', s.model) +
      '<label class="field"><span>API key</span><input type="password" name="key" autocomplete="new-password" placeholder="' + (s.hasKey ? 'Unchanged if left blank' : s.provider === 'openai' ? 'Not needed by most local servers' : 'sk-ant-…') + '"></label>' +
      A.field('What it may do for administrators', 'acts', s.acts, { type: 'select', options: ACTS }) + '<p class="note">It has the rights of whoever asks, never more, and the activity log shows what it did. Everybody else can only ask questions.</p>';
  }
  function form() {
    A.modal({ title: 'Assistant', body: '<label class="field"><span>Provider</span><select name="provider" data-act="ai-provider">' + [['off', 'Off'], ['anthropic', 'Anthropic (Claude)'], ['openai', 'OpenAI or a compatible service']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === S.provider ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label><div id="ai-more">' + fields(S) + '</div>',
      onSubmit: function (d) { if (d.provider === 'anthropic') d.baseUrl = ''; Api.try(Api.put('/api/admin/ai', d), 'Saved').then(function (r) { if (r) { S = r; A.closeModal(); A.loadRemote().then(function () { A.render(); }); } }); return false; } });
  }
  var admin0 = V.admin; V.admin = function (key) { return A.remote && key === 'ai' ? aiPage() : admin0(key); };
  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    if (A.remote) switch (act) {
      case 'aide': A.aide.toggle(); return;
      case 'aide-close': close(); return;
      case 'aide-full': open(); return;
      case 'aide-new': turnTo(cur.turns.length ? fresh() : cur); open(); return;
      case 'aide-talk': turnTo(talks[el.getAttribute('data-key')] || cur); D.getElementById('ai-text').focus(); return;
      case 'aide-drop': var gone = talks[el.getAttribute('data-key')]; talks = talks.filter(function (t) { return t !== gone; }); if (gone === cur) turnTo(fresh()); log(); D.getElementById('ai-text').focus(); return;
      case 'aide-about': var p = page(); if (p) { off = off === p.type + p.id ? '' : p.type + p.id; sync(); D.getElementById('ai-text').focus(); } return;
      case 'aide-clip': D.getElementById('aide-pick').click(); return;
      case 'aide-unclip': cur.files = cur.files.filter(function (f) { return f.ref !== el.getAttribute('data-key'); }); chips(); return;
      case 'ai-try': ask(el.textContent); return;
      case 'ai-refuse': case 'ai-apply':
        var said = cur.turns[el.getAttribute('data-turn')], pr = said && said.proposals[el.getAttribute('data-key')]; if (!pr || pr.state) return;
        if (act === 'ai-refuse') { pr.state = 'no'; log(); return; }
        if (pr.kind !== 'mapping') { el.disabled = true; apply(pr, cur).then(function (ok) { log(); if (ok) refresh(); }); return; }
        el.disabled = true; Api.try(Api.put('/api/admin/integrations/' + encodeURIComponent(pr.connection) + '/mapping', pr.body), null).then(function (r) { if (!r) { el.disabled = false; return; } pr.state = 'done'; log(); return A.syncDocs(pr.connection); }); return;
      case 'ai-apply-all':
        el.disabled = true; var done = 0, talk = cur; (cur.turns[el.getAttribute('data-turn')] || { proposals: [] }).proposals.filter(function (p) { return !p.state && p.kind !== 'mapping'; }).reduce(function (before, p) { return before.then(function (go) { return go && apply(p, talk).then(function (ok) { if (ok) done++; return ok; }); }); }, Promise.resolve(true)).then(function () { log(); if (done) refresh(); }); return;
      case 'ai-go-on': ask('Go on'); return;
      case 'ai-secret-show': case 'ai-secret-copy':
        var turn = cur.turns[el.getAttribute('data-turn')], k = el.getAttribute('data-key'), v = turn && turn.secrets && turn.secrets[k]; if (!v) return;
        if (act === 'ai-secret-copy') { navigator.clipboard.writeText(full(v)).then(function () { A.toast('Copied'); }, function () { A.toast('The browser did not allow copying', true); }); return; }
        turn.shown = turn.shown || {}; turn.shown[k] = !turn.shown[k]; log(); return;
      case 'ai-setup': form(); return;
      case 'ai-test': A.toast('Asking…'); Api.try(Api.post('/api/admin/ai/test'), null).then(function (r) { if (r) A.toast('It answers: ' + r.text); }); return;
    }
    return click0 && click0(act, el, e);
  };
  var change0 = A.extraChange;
  A.extraChange = function (act, el) { if (act === 'ai-provider') { document.getElementById('ai-more').innerHTML = fields(Object.assign({}, S, { provider: el.value }, el.value === S.provider ? {} : { model: '', baseUrl: '', hasKey: false })); return; } return change0 && change0(act, el); };
  D.addEventListener('change', function (e) { if (e.target.id === 'aide-pick') { clip(e.target.files); e.target.value = ''; D.getElementById('ai-text').focus(); } });
  var submit0 = A.extraSubmit;
  A.extraSubmit = function (f) { if (f.id === 'ai-form') { ask(document.getElementById('ai-text').value); return; } return submit0 && submit0(f); };
  document.addEventListener('keydown', function (e) { if (e.target.id === 'ai-text' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(e.target.value); } });
  /* Escape closes an open list first. This comes before the rest of the page has closed it. */
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !e.defaultPrevented && e.target.closest && e.target.closest('#aide') && up() && !D.querySelector('#aide [data-menu][aria-expanded="true"]')) { e.preventDefault(); close(); } }, true);
})();
