/* The assistant: questions about the documentation, answered by the provider set under Admin > AI. Its face is the
   Atlas orb (app-orb.js). It is a sidebar on the right that the page makes room for and that folds to a strip of icons;
   on a phone the orb floats at the edge and opens a sheet. It stays while somebody goes through the pages. The
   conversations live in this tab only. */
(function () {
  'use strict';
  var A = window.App, V = A.views, H = A.h, W = A.words, esc = A.esc, icon = A.icon, btn = H.btn;
  var talks = [], cur = fresh(), folds = {}, S = null;
  /* One conversation. It joins the list with its first question. */
  function fresh() { return { turns: [], busy: false, draft: '' }; }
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
  var D = document, KEY = 'atlas-assistant', KEPT = 'atlas-assistant-talk', shell = null, orb = null, off = '', was = '', spoke = 0, saved = {};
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
      '<div class="aide__strip">' + tool('aide', 'panel', 'Open the assistant') + tool('aide-new', 'plus', 'New conversation') + '</div>' +
      '<section class="aide__card" id="aide-card" aria-label="Assistant" hidden><div class="aide__head"><div class="aide__switch" id="aide-switch"></div><span class="aide__tools">' + tool('aide-new', 'plus', 'New conversation') + '<button type="button" class="aide__btn" data-act="aide-close" aria-label="Close the assistant" title="Close the assistant">' + icon('panel', 'icon--sm aide__fold') + icon('x', 'icon--sm aide__x') + '</button></span></div>' +
      '<div class="aide__log" id="aide-log" aria-live="polite"></div><form id="ai-form" class="aide__ask"><span id="aide-about"></span><textarea id="ai-text" rows="1" placeholder="Ask your documentation" aria-label="Your question"></textarea><button type="submit" class="btn btn--primary btn--icon" aria-label="Ask">' + icon('send', 'icon--sm') + '</button></form></section>' +
      '<button type="button" class="aide__rail" data-act="aide" tabindex="-1" aria-hidden="true" title="Open or close the assistant"></button>';
    D.body.insertBefore(shell, el('modal-root'));
    orb = A.orb(shell, el('orb'), { side: saved.side, at: saved.at, docked: function () { return !small(); }, moved: function (side, at) { saved.side = side; saved.at = at; keep(); place(); } });
    el('aide-log').addEventListener('toggle', function (e) { var k = e.target.getAttribute('data-fold'); if (k) folds[k] = e.target.open; }, true);
    matchMedia('(max-width: 760px)').addEventListener('change', function () { place(); orb.settle(true); });
    el('ai-text').addEventListener('input', mood); el('ai-text').addEventListener('blur', mood); el('ai-text').addEventListener('focus', mood);
    /* A reload, also the one after an update, keeps the conversation. It never outlives the tab or the session. */
    try { var k = JSON.parse(sessionStorage.getItem(KEPT)); sessionStorage.removeItem(KEPT); if (k && A.db.user && k.of === A.db.user.id) { talks = (k.talks || [k.turns || []]).filter(function (t) { return t.length; }).map(function (t) { return { turns: t, busy: false, draft: '' }; }); cur = (k.talks ? talks[k.at] : talks[0]) || cur; el('ai-text').value = k.draft; } } catch (e) {}
    log();
  }
  /* What the orb shows: it thinks while a question is out, speaks for as long as the answer takes to look over, and listens while one is typed. */
  function mood() { if (orb) orb.mood(cur.busy ? 'thinking' : Date.now() < spoke ? 'speaking' : up() && D.activeElement === el('ai-text') && el('ai-text').value ? 'listening' : 'idle'); }
  function speak(text) { var ms = Math.min(7000, 1500 + text.length * 12); spoke = Date.now() + ms; mood(); setTimeout(mood, ms + 20); }
  function up() { return !!shell && !shell.hidden && !el('aide-card').hidden; }
  function log() {
    if (!shell) return;
    var turns = cur.turns;
    el('aide-log').innerHTML = turns.map(function (t, n) {
      return '<div class="chat__turn chat__turn--' + t.role + '">' + (t.role === 'user' ? (t.about ? '<span class="aide__of">' + esc(t.about) + '</span>' : '') + esc(t.text).replace(/\n/g, '<br>') : '<div class="rich">' + pretty(t.text) + '</div>' + (t.sources && t.sources.length ? '<p class="chat__sources">' + t.sources.map(function (s) { return '<a class="pill" href="' + HREF[s.type] + esc(s.id) + '">' + icon(ICON[s.type], 'icon--sm') + esc(s.name) + '</a>'; }).join(' ') + '</p>' : '') + (t.proposals || []).map(function (p, k) {
        return '<section class="card proposal"><h3>' + esc(p.title) + '</h3><ul>' + p.lines.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' + (p.state ? '<p class="muted">' + icon(p.state === 'done' ? 'check' : 'x', 'icon--sm') + ' ' + (p.state === 'done' ? 'Applied' : 'Not applied') + '</p>' : '<div class="btn-group"><button type="button" class="btn btn--primary btn--sm" data-act="ai-apply" data-turn="' + n + '" data-key="' + k + '">Apply and sync</button><button type="button" class="btn btn--ghost btn--sm" data-act="ai-refuse" data-turn="' + n + '" data-key="' + k + '">No</button></div>') + '</section>'; }).join('')) + '</div>';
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
    return '<div class="aide__start"><p>Ask about anything in your documentation. The assistant names its sources and never sees passwords or secret fields. ' + (A.isAdmin() ? 'It can prepare changes to the NinjaOne mapping, and you apply them.' : 'It changes nothing.') + '</p>' +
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
    var on = up(), m = !shell || shell.hidden ? '' : !small() ? (on ? 'open' : 'shut') : on ? 'open-' + orb.side() : orb.low() ? 'low-' + orb.side() : 'high'; if (m) D.documentElement.setAttribute('data-aide', m); else D.documentElement.removeAttribute('data-aide');
    if (m && small()) D.documentElement.setAttribute('data-aide-side', orb.side()); else D.documentElement.removeAttribute('data-aide-side');
    if (shell) { shell.toggleAttribute('data-open', on); el('orb-how').textContent = small() ? 'Arrow keys move it to another place at the edge.' : ''; var b = el('orb'), n = on ? 'Close the assistant' : 'Assistant'; b.setAttribute('aria-expanded', String(on)); b.setAttribute('aria-label', n); b.title = on ? n : 'Ask the assistant (Shift+A)'; }
    if (m !== was) { was = m; A.placeToast(); }
  }
  function sync() {
    var may = A.remote && A.signedIn() && A.db.assistant && !!D.querySelector('#app > .header'), show = !!(may && saved.open), hid = !shell || shell.hidden;
    if (!A.signedIn()) try { sessionStorage.removeItem(KEPT); } catch (e) {}
    if (may && !shell) build();
    if (shell) { shell.hidden = !may; el('aide-card').hidden = !show; if (may && hid) orb.settle(true); }
    if (show) {
      var p = page(), a = about();
      el('aide-about').innerHTML = !p ? '' : '<button type="button" class="aide__about" data-act="aide-about" aria-pressed="' + !!a + '" title="' + (a ? 'The question is about this record. Click to leave it out' : 'Click to ask about this record') + '">' + icon(a ? p.icon : 'plus', 'icon--sm') + '<span>' + esc(p.name) + '</span></button>';
      if (!cur.turns.length && !cur.busy) log();
    }
    place(); mood();
  }
  function open(text) { saved.open = true; keep(); sync(); if (!up()) return; orb.wake(); var t = el('ai-text'); if (text) t.value = text; if (text || !matchMedia('(pointer: coarse)').matches) t.focus(); }
  function close() { saved.open = false; keep(); sync(); if (shell && !shell.hidden) el('orb').focus(); }
  function clear() { talks = []; cur = fresh(); spoke = 0; round++; if (shell) { el('ai-text').value = ''; log(); mood(); } }
  var round = 0;
  function ask(text) {
    text = text.trim(); if (!text || cur.busy) return;
    var p = about(), mine = round, t = cur, turns = t.turns; if (talks.indexOf(t) < 0) talks.unshift(t);
    turns.push({ role: 'user', text: text, about: p ? p.name : '' }); t.busy = true; spoke = 0; el('ai-text').value = ''; log(); mood();
    Api.post('/api/assistant', { page: p ? { type: p.type, id: p.id } : undefined, turns: turns.slice(-39).map(function (t) { return { role: t.role, text: t.text }; }).filter(function (t, i) { return i || t.role === 'user'; }) }).then(function (r) { if (mine === round) turns.push({ role: 'assistant', text: r.text, sources: r.sources, proposals: r.proposals }); return true; }, function (e) {
      if (mine !== round) return; turns.pop(); if (!turns.length) talks = talks.filter(function (x) { return x !== t; }); A.toast(e.message, true);
      if (t !== cur) t.draft = t.draft || text; else if (!el('ai-text').value) el('ai-text').value = text;
    }).then(function (ok) {
      if (mine !== round) return; t.busy = false; if (t === cur) { log(); if (ok) speak(turns[turns.length - 1].text); else mood(); } else if (!cur.turns.length) log(); else head();
      if (ok && talks.indexOf(t) >= 0 && (!up() || t !== cur) && A.signedIn()) A.toast('The assistant has answered', { undo: function () { turnTo(t); open(); }, label: 'Show' });
    });
  }
  A.aide = { toggle: function () { if (up()) close(); else open(); }, clear: clear };
  /* Old addresses and links to the assistant open the conversation. */
  V.assistant = function () { history.replaceState(null, '', '#/dashboard'); saved.open = true; return V.dashboard(); };
  D.addEventListener('click', function (e) { var a = e.target.closest && e.target.closest('a[href="#/assistant"]'); if (a && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); open(); } });
  window.addEventListener('hashchange', function () { if (small() && saved.open && up()) { saved.open = false; sync(); } });
  window.addEventListener('pagehide', function () { if (!shell || !A.signedIn() || !(talks.length || el('ai-text').value)) return; try { sessionStorage.setItem(KEPT, JSON.stringify({ of: A.db.user.id, draft: el('ai-text').value || (cur.busy ? cur.turns[cur.turns.length - 1].text : ''), at: talks.indexOf(cur), talks: talks.map(function (t) { return t.busy ? t.turns.slice(0, -1) : t.turns; }) })); } catch (e) {} });
  var after0 = A.afterRender; A.afterRender = function () { if (after0) after0.apply(this, arguments); sync(); };
  var signed0 = A.setSignedIn; A.setSignedIn = function (yes) { if (!yes) clear(); return signed0.apply(this, arguments); };
  function load() { return Api.get('/api/admin/ai').then(function (r) { S = r; A.render(); }, function () {}); }
  function aiPage() {
    if (!S) { load(); return { nav: 'admin', title: 'AI', html: H.shell('', '<p class="muted">Loading…</p>') }; }
    var name = { off: 'Off', anthropic: 'Anthropic', openai: 'Compatible service' }[S.provider];
    var main = H.listHead([['Admin', '#/admin'], ['AI']], 'sparkle', 'AI', 'An assistant that answers from your documentation, with a provider of your choice.', '') + '<div class="settings"><section class="card"><div class="line"><span><strong>Assistant</strong><br><span class="muted">' + esc(name) + (S.provider === 'off' ? '' : ' · ' + esc(S.model || S.defaultModel)) + '</span></span><span class="btn-group">' + btn('Configure', 'ai-setup', '', 'gear', 'btn--primary') + (S.provider === 'off' ? '' : btn('Test', 'ai-test', '', 'send')) + '</span></div>' +
      '<p class="note">Questions and the records that answer them are sent to this provider. Passwords, secret fields and vault entries never are. For data that may not leave your house, use a model on your own server, for example with Ollama.</p></section>' +
      '<section class="card"><h2>Your own assistants (MCP)</h2><p>Claude, and other assistants that speak MCP, can read the documentation too. They need this address and an API key.</p><p class="secret" style="margin:12px 0"><span class="mono">' + esc((A.db.settings.publicUrl || location.origin).replace(/\/+$/, '')) + '/api/mcp</span></p><p class="muted">Make the key under ' + H.link('#/admin/api-keys', 'API Keys') + W(' and limit it to one client if the assistant is for one client. It is sent as “Authorization: Bearer …”.') + '</p></section></div>';
    return { nav: 'admin', title: 'AI', html: H.shell('', main) };
  }
  function fields(s) {
    if (s.provider === 'off') return '';
    return (s.provider === 'openai' ? A.field('Address', 'baseUrl', s.baseUrl || 'https://api.openai.com/v1') + '<p class="note">OpenAI, Azure, OpenRouter, Mistral, or your own server: Ollama is at http://…:11434/v1. The model has to be able to use tools.</p>' : '') + A.field(s.provider === 'openai' ? 'Model' : 'Model (empty for ' + s.defaultModel + ')', 'model', s.model) +
      '<label class="field"><span>API key</span><input type="password" name="key" autocomplete="new-password" placeholder="' + (s.hasKey ? 'Unchanged if left blank' : s.provider === 'openai' ? 'Not needed by most local servers' : 'sk-ant-…') + '"></label>';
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
      case 'aide-new': turnTo(cur.turns.length ? fresh() : cur); open(); return;
      case 'aide-talk': turnTo(talks[el.getAttribute('data-key')] || cur); D.getElementById('ai-text').focus(); return;
      case 'aide-drop': var gone = talks[el.getAttribute('data-key')]; talks = talks.filter(function (t) { return t !== gone; }); if (gone === cur) turnTo(fresh()); log(); D.getElementById('ai-text').focus(); return;
      case 'aide-about': var p = page(); if (p) { off = off === p.type + p.id ? '' : p.type + p.id; sync(); D.getElementById('ai-text').focus(); } return;
      case 'ai-try': ask(el.textContent); return;
      case 'ai-refuse': case 'ai-apply':
        var said = cur.turns[el.getAttribute('data-turn')], pr = said && said.proposals[el.getAttribute('data-key')]; if (!pr || pr.state) return;
        if (act === 'ai-refuse') { pr.state = 'no'; log(); return; }
        el.disabled = true; Api.try(Api.put('/api/admin/integrations/' + encodeURIComponent(pr.connection) + '/mapping', pr.body), null).then(function (r) { if (!r) { el.disabled = false; return; } pr.state = 'done'; log(); return A.syncDocs(pr.connection); }); return;
      case 'ai-setup': form(); return;
      case 'ai-test': A.toast('Asking…'); Api.try(Api.post('/api/admin/ai/test'), null).then(function (r) { if (r) A.toast('It answers: ' + r.text); }); return;
    }
    return click0 && click0(act, el, e);
  };
  var change0 = A.extraChange;
  A.extraChange = function (act, el) { if (act === 'ai-provider') { document.getElementById('ai-more').innerHTML = fields(Object.assign({}, S, { provider: el.value }, el.value === S.provider ? {} : { model: '', baseUrl: '', hasKey: false })); return; } return change0 && change0(act, el); };
  var submit0 = A.extraSubmit;
  A.extraSubmit = function (f) { if (f.id === 'ai-form') { ask(document.getElementById('ai-text').value); return; } return submit0 && submit0(f); };
  document.addEventListener('keydown', function (e) { if (e.target.id === 'ai-text' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(e.target.value); } });
  /* Escape closes an open list first. This comes before the rest of the page has closed it. */
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !e.defaultPrevented && e.target.closest && e.target.closest('#aide') && up() && !D.querySelector('#aide [data-menu][aria-expanded="true"]')) { e.preventDefault(); close(); } }, true);
})();
