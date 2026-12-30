/* The assistant: questions about the documentation, answered by the provider set under Admin > AI. The conversation
   lives in this tab only. */
(function () {
  'use strict';
  var A = window.App, V = A.views, H = A.h, W = A.words, esc = A.esc, icon = A.icon, btn = H.btn;
  var turns = [], busy = false, S = null;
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
  var TRY = ['Which warranties end in the next 90 days?', 'What do we know about the firewall of …?', 'How do we offboard an employee?', 'Which clients have no backup documented?'];
  V.assistant = function () {
    var log = turns.map(function (t) {
      return '<div class="chat__turn chat__turn--' + t.role + '">' + (t.role === 'user' ? esc(t.text).replace(/\n/g, '<br>') : '<div class="rich">' + pretty(t.text) + '</div>' + (t.sources && t.sources.length ? '<p class="chat__sources">' + t.sources.map(function (s) { return '<a class="pill" href="' + HREF[s.type] + esc(s.id) + '">' + icon(ICON[s.type], 'icon--sm') + esc(s.name) + '</a>'; }).join(' ') + '</p>' : '')) + '</div>';
    }).join('');
    return { nav: '', title: 'Assistant', html: '<div class="page chat"><div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon('ai:assistant') + '</span><h1>Assistant</h1></div>' + (turns.length ? btn('New conversation', 'ai-new', '', 'plus') : '') + '</div>' +
      '<div class="chat__log" aria-live="polite">' + (log || '<div class="card" style="padding:20px"><p>Ask about anything in your documentation. The assistant looks it up and names its sources. It cannot change anything, and it never sees passwords or secret fields.</p><div class="chat__try">' + TRY.map(function (t) { return '<button type="button" class="chip" data-act="ai-try">' + esc(W(t)) + '</button>'; }).join('') + '</div></div>') + (busy ? '<div class="chat__turn chat__turn--assistant muted">Looking it up…</div>' : '') + '</div>' +
      '<form id="ai-form" class="chat__form"><textarea id="ai-text" class="input" rows="2" placeholder="Your question" aria-label="Your question"' + (busy ? ' disabled' : '') + '></textarea><button type="submit" class="btn btn--primary"' + (busy ? ' disabled' : '') + '>' + icon('send', 'icon--sm') + 'Ask</button></form></div>' };
  };
  function show() { A.render(); var l = document.querySelector('.chat__log'); if (l) l.lastElementChild.scrollIntoView({ block: 'end' }); var t = document.getElementById('ai-text'); if (t && !busy) t.focus(); }
  function ask(text) {
    text = text.trim(); if (!text || busy) return;
    turns.push({ role: 'user', text: text }); busy = true; show();
    Api.post('/api/assistant', { turns: turns.slice(-39).map(function (t) { return { role: t.role, text: t.text }; }).filter(function (t, i) { return i || t.role === 'user'; }) }).then(function (r) { turns.push({ role: 'assistant', text: r.text, sources: r.sources }); }, function (e) { turns.pop(); A.toast(e.message); A.asked = text; }).then(function () {
      busy = false; if (/^#\/assistant/.test(location.hash)) { show(); if (A.asked) { document.getElementById('ai-text').value = A.asked; A.asked = ''; } }
    });
  }
  function load() { return Api.get('/api/admin/ai').then(function (r) { S = r; A.render(); }, function () {}); }
  function aiPage() {
    if (!S) { load(); return { nav: 'admin', title: 'AI', html: H.shell(H.adminSidebar('ai'), '<p class="muted">Loading…</p>') }; }
    var name = { off: 'Off', anthropic: 'Anthropic', openai: 'Compatible service' }[S.provider];
    var main = H.listHead([['Admin', '#/admin'], ['AI']], 'sparkle', 'AI', 'An assistant that answers from your documentation, with a provider of your choice.', '') + '<div class="settings"><section class="card"><div class="line"><span><strong>Assistant</strong><br><span class="muted">' + esc(name) + (S.provider === 'off' ? '' : ' · ' + esc(S.model || S.defaultModel)) + '</span></span><span class="btn-group">' + btn('Configure', 'ai-setup', '', 'gear', 'btn--primary') + (S.provider === 'off' ? '' : btn('Test', 'ai-test', '', 'send')) + '</span></div>' +
      '<p class="note">Questions and the records that answer them are sent to this provider. Passwords, secret fields and vault entries never are. For data that may not leave your house, use a model on your own server, for example with Ollama.</p></section>' +
      '<section class="card"><h2>Your own assistants (MCP)</h2><p>Claude, and other assistants that speak MCP, can read the documentation too. They need this address and an API key.</p><p class="secret" style="margin:12px 0"><span class="mono">' + esc((A.db.settings.publicUrl || location.origin).replace(/\/+$/, '')) + '/api/mcp</span></p><p class="muted">Make the key under ' + H.link('#/admin/api-keys', 'API Keys') + W(' and limit it to one client if the assistant is for one client. It is sent as “Authorization: Bearer …”.') + '</p></section></div>';
    return { nav: 'admin', title: 'AI', html: H.shell(H.adminSidebar('ai'), main) };
  }
  function fields(s) {
    if (s.provider === 'off') return '';
    return (s.provider === 'openai' ? A.field('Address', 'baseUrl', s.baseUrl || 'https://api.openai.com/v1') + '<p class="note">OpenAI, Azure, OpenRouter, Mistral, or your own server: Ollama is at http://…:11434/v1. The model has to be able to use tools.</p>' : '') + A.field(s.provider === 'openai' ? 'Model' : 'Model (empty for ' + s.defaultModel + ')', 'model', s.model) +
      '<label class="field"><span>API key</span><input type="password" name="key" autocomplete="new-password" placeholder="' + (s.hasKey ? 'Leave blank to keep the current one' : s.provider === 'openai' ? 'Not needed by most local servers' : 'sk-ant-…') + '"></label>';
  }
  function form() {
    A.modal({ title: 'Assistant', body: '<label class="field"><span>Provider</span><select name="provider" data-act="ai-provider">' + [['off', 'Off'], ['anthropic', 'Anthropic (Claude)'], ['openai', 'OpenAI or a compatible service']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === S.provider ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label><div id="ai-more">' + fields(S) + '</div>',
      onSubmit: function (d) { if (d.provider === 'anthropic') d.baseUrl = ''; Api.try(Api.put('/api/admin/ai', d), 'Saved').then(function (r) { if (r) { S = r; A.closeModal(); A.loadRemote().then(function () { A.render(); }); } }); return false; } });
  }
  var admin0 = V.admin; V.admin = function (key) { return A.remote && key === 'ai' ? aiPage() : admin0(key); };
  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    if (A.remote) switch (act) {
      case 'ai-new': turns = []; show(); return;
      case 'ai-try': document.getElementById('ai-text').value = el.textContent; document.getElementById('ai-text').focus(); return;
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
})();
