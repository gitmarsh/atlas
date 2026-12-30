/* Scripts: the library, those of each client, and the editor with the assistant beside it. Server only.
   The editor is a plain text field over a coloured copy of the same text. It is kept outside the page's own drawing,
   so that typing, undo and scrolling survive every redraw. */
(function () {
  'use strict';
  var A = window.App, V = A.views, UI = A.ui, H = A.h, W = A.words, esc = A.esc, icon = A.icon, btn = H.btn, enc = encodeURIComponent, D = document;
  var LANGS = [['powershell', 'PowerShell'], ['bash', 'Bash'], ['python', 'Python'], ['batch', 'Windows batch'], ['text', 'Plain text']];
  var REM = { powershell: '#', bash: '#', python: '#', batch: 'REM' };
  function lang(k) { return (LANGS.filter(function (l) { return l[0] === k; })[0] || LANGS[4])[1]; }
  function all() { return A.db.scripts || []; }
  function find(id) { return A.find(all(), id); }
  function put(r) { var l = A.db.scripts = all(); for (var i = 0; i < l.length; i++) if (l[i].id === r.id) { l[i] = r; return r; } l.push(r); return r; }
  function many(n, one, more) { return n + ' ' + (n === 1 ? one : more); }
  function R(s) { return 'data-id="' + esc(s.id) + '"'; }

  /* ================= colours ================= */
  var WORDS = {
    powershell: 'begin|break|catch|class|continue|data|do|dynamicparam|else|elseif|end|enum|exit|filter|finally|for|foreach|from|function|if|in|param|process|return|switch|throw|trap|try|until|using|while',
    bash: 'if|then|else|elif|fi|for|while|until|do|done|case|esac|in|function|select|return|exit|break|continue|local|export|readonly|declare|set|unset|shift|trap|source|eval|exec',
    python: 'False|None|True|and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield',
    batch: 'if|else|for|in|do|goto|call|exit|set|setlocal|endlocal|echo|not|exist|defined|errorlevel|shift|pause|start'
  };
  /* What it looks like, and the text it has. The first that fits wins; none has a group of its own. */
  var END = '$(?![\\s\\S])';
  var RULES = {
    powershell: [['rem', '<#[\\s\\S]*?(?:#>|' + END + ')|(?<![\\w`$-])#.*'], ['str', '@"[\\s\\S]*?(?:\\n"@|' + END + ')|@\'[\\s\\S]*?(?:\\n\'@|' + END + ')|"(?:`[\\s\\S]|""|[^"`])*"?|\'(?:\'\'|[^\'])*\'?'], ['var', '\\$(?:\\{[^}\\n]*\\}?|[\\w:]+|[?^$_])|@\\w+'], ['opt', '(?<=[\\s(,|])-[A-Za-z]\\w*'], ['cmd', '\\b[A-Za-z]+-[A-Za-z]\\w*'], ['key', '\\b(?:' + WORDS.powershell + ')\\b'], ['type', '\\[[A-Za-z][\\w.]*(?:\\[\\])?\\]'], ['num', '\\b(?:0x[\\da-f]+|\\d+(?:\\.\\d+)?(?:[kmgtp]b)?)\\b']],
    bash: [['rem', '(?<![\\w$\\\\{&"\'])#.*'], ['str', '"(?:\\\\[\\s\\S]|[^"\\\\])*"?|\'[^\']*\'?'], ['var', '\\$(?:\\{[^}\\n]*\\}?|\\w+|[@*#?$!-])'], ['opt', '(?<=\\s)--?[A-Za-z][\\w-]*'], ['key', '(?<![\\w./-])(?:' + WORDS.bash + ')(?![\\w./=-])'], ['cmd', '(?<=^[ \\t]*|[|;&(][ \\t]*|\\b(?:do|then|else|sudo)[ \\t]+)[A-Za-z_][\\w.-]*(?=\\s|$)'], ['num', '\\b\\d+\\b']],
    python: [['rem', '#.*'], ['str', '"""[\\s\\S]*?(?:"""|' + END + ')|\'\'\'[\\s\\S]*?(?:\'\'\'|' + END + ')|"(?:\\\\.|[^"\\\\\\n])*"?|\'(?:\\\\.|[^\'\\\\\\n])*\'?'], ['key', '\\b(?:' + WORDS.python + ')\\b'], ['cmd', '\\b[A-Za-z_]\\w*(?=\\()'], ['num', '\\b\\d+(?:\\.\\d+)?\\b']],
    batch: [['rem', '^[ \\t]*(?:rem\\b|::).*'], ['str', '"[^"\\n]*"?'], ['var', '%%?~?[\\w:~,-]+%?|![\\w:~,-]+!'], ['key', '\\b(?:' + WORDS.batch + ')\\b'], ['opt', '(?<=\\s)/[A-Za-z?][\\w:-]*'], ['num', '\\b\\d+\\b']],
    text: []
  }, ready = {};
  function colour(text, k) {
    var rules = RULES[k] || [];
    if (!rules.length || text.length > 150000) return esc(text); /* so long that colouring would be felt while typing */
    var re = ready[k] || (ready[k] = new RegExp(rules.map(function (r) { return '(' + r[1] + ')'; }).join('|'), k === 'powershell' || k === 'batch' ? 'gim' : 'gm')), out = '', at = 0, m;
    re.lastIndex = 0;
    while ((m = re.exec(text))) {
      if (!m[0]) { re.lastIndex++; continue; }
      for (var i = 0; i < rules.length; i++) if (m[i + 1] !== undefined) break;
      out += esc(text.slice(at, m.index)) + '<span class="c-' + rules[i][0] + '">' + esc(m[0]) + '</span>'; at = m.index + m[0].length;
    }
    return out + esc(text.slice(at));
  }

  /* ================= comparing two texts ================= */
  function lines(a, b) {
    a = a.split('\n'); b = b.split('\n'); var top = 0, end = 0, out = [], i, j;
    while (top < a.length && top < b.length && a[top] === b[top]) top++;
    while (end < a.length - top && end < b.length - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
    var x = a.slice(top, a.length - end), y = b.slice(top, b.length - end), same = function (t, n, m) { out.push([' ', t, n, m]); };
    for (i = 0; i < top; i++) same(a[i], i + 1, i + 1);
    if (x.length * y.length > 4e6) { x.forEach(function (t, n) { out.push(['-', t, top + n + 1, '']); }); y.forEach(function (t, n) { out.push(['+', t, '', top + n + 1]); }); }
    else {
      var L = [];
      for (i = x.length; i >= 0; i--) { L[i] = new Uint32Array(y.length + 1); if (i < x.length) for (j = y.length - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]); }
      i = j = 0;
      while (i < x.length || j < y.length) {
        if (i < x.length && j < y.length && x[i] === y[j]) { same(x[i], top + i + 1, top + j + 1); i++; j++; }
        else if (i < x.length && (j >= y.length || L[i + 1][j] >= L[i][j + 1])) { out.push(['-', x[i], top + i + 1, '']); i++; }
        else { out.push(['+', y[j], '', top + j + 1]); j++; }
      }
    }
    for (i = end; i > 0; i--) same(a[a.length - i], a.length - i + 1, b.length - i + 1);
    return out;
  }
  function diff(a, b) {
    var list = lines(a, b), near = list.map(function () { return false; }), out = '', gap = 0;
    list.forEach(function (l, n) { if (l[0] !== ' ') for (var i = Math.max(0, n - 3); i <= Math.min(list.length - 1, n + 3); i++) near[i] = true; });
    var plus = list.filter(function (l) { return l[0] === '+'; }).length, minus = list.filter(function (l) { return l[0] === '-'; }).length;
    if (!plus && !minus) return '<div class="empty empty--slim"><p>Both are the same.</p></div>';
    var skipped = function () { if (gap) out += '<tr class="diff__gap"><td colspan="3">' + many(gap, 'line', 'lines') + ' unchanged</td></tr>'; gap = 0; };
    list.forEach(function (l, n) {
      if (!near[n]) { gap++; return; }
      skipped();
      out += '<tr class="' + (l[0] === '+' ? 'diff__in' : l[0] === '-' ? 'diff__out' : '') + '"><td class="diff__n">' + l[2] + '</td><td class="diff__n">' + l[3] + '</td><td><span class="sr-only">' + (l[0] === '+' ? 'added ' : l[0] === '-' ? 'removed ' : '') + '</span><span aria-hidden="true">' + l[0] + ' </span>' + esc(l[1]) + '</td></tr>';
    });
    skipped();
    return '<p class="small muted" style="margin-bottom:8px">' + many(plus, 'line', 'lines') + ' added, ' + many(minus, 'line', 'lines') + ' removed</p><div class="diff"><table>' + out + '</table></div>';
  }
  function compare(title, a, b, text, use, note) {
    A.modal({ title: title, wide: true, submit: text, cancel: 'Close', body: (note ? '<p style="margin-bottom:12px">' + note + '</p>' : '') + diff(a, b), onSubmit: use ? function () { A.closeModal(); use(); return false; } : null });
  }

  /* ================= the editor ================= */
  /* What is being worked on, per script: the text, what is saved, the conversation. It lasts as long as the tab. */
  var work = {}, node = null, on = null;
  function w(s) { return work[s.id] || (work[s.id] = { body: s.body, saved: s.body, was: s.updated, chat: [], busy: false, current: false }); }
  function dirty(id) { return !!work[id] && work[id].body !== work[id].saved; }
  A.unsaved = function () { return Object.keys(work).some(dirty); };
  window.addEventListener('beforeunload', function (e) { if (A.signedIn() && A.unsaved()) { e.preventDefault(); e.returnValue = ''; } });
  var signed0 = A.setSignedIn;
  A.setSignedIn = function (yes) { if (!yes) { work = {}; node = on = null; } return signed0.apply(this, arguments); };

  function field() { return node && node.querySelector('textarea'); }
  function build(s) {
    node = D.createElement('div'); node.className = 'code'; on = s.id;
    node.innerHTML = '<div class="code__nums" aria-hidden="true"></div><div class="code__in"><pre class="code__paint" aria-hidden="true"></pre><textarea id="code" class="code__text" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off" aria-label="Script" aria-describedby="code-keys"></textarea></div>';
    var t = field(); t.value = w(s).body;
    t.addEventListener('input', function () { if (!work[on]) return; work[on].body = t.value; paint(); status(); });
    t.addEventListener('keydown', keys);
    ['keyup', 'click', 'focus'].forEach(function (n) { t.addEventListener(n, status); });
  }
  function paint() {
    var s = find(on), t = field(); if (!s || !t) return;
    var n = t.value.split('\n').length, warn = {}, h = '';
    if (!dirty(on)) s.secrets.forEach(function (x) { warn[x.line] = 1; });
    node.querySelector('.code__paint').innerHTML = colour(t.value, s.language) + '\n';
    for (var i = 1; i <= n; i++) h += warn[i] ? '<b>' + i + '</b>\n' : i + '\n';
    node.querySelector('.code__nums').innerHTML = h;
  }
  function status() {
    var s = find(on), t = field(), out = D.getElementById('code-state'), button = D.getElementById('code-save'); if (!s || !t || !out) return;
    var upto = t.value.slice(0, t.selectionStart), sel = t.selectionEnd - t.selectionStart, d = dirty(on);
    out.innerHTML = '<span class="' + (d ? 'code__dirty' : 'muted') + '">' + (d ? 'Unsaved changes' : 'Saved ' + A.ago(s.updated) + (s.updatedBy ? ' by ' + esc(s.updatedBy) : '')) + '</span><span class="muted">Line ' + upto.split('\n').length + ', column ' + (upto.length - upto.lastIndexOf('\n')) + (sel ? ' · ' + sel + ' selected' : '') + '</span>';
    if (button) button.disabled = !d;
  }
  /* Typed in, as far as the browser is concerned, so that Ctrl+Z takes it back. */
  function type(text, from, to) {
    var t = field(), ok = false; t.focus({ preventScroll: true }); if (from != null) t.setSelectionRange(from, to);
    try { ok = D.execCommand(text ? 'insertText' : 'delete', false, text); } catch (e) {}
    if (!ok) { t.setRangeText(text, t.selectionStart, t.selectionEnd, 'end'); t.dispatchEvent(new Event('input')); }
  }
  function setAll(text) { var t = field(); if (!t) return; type(text, 0, t.value.length); t.setSelectionRange(0, 0); node.scrollTop = 0; status(); }
  function eachLine(f) {
    var t = field(), v = t.value, one = t.selectionStart === t.selectionEnd && t.selectionStart, a = v.lastIndexOf('\n', t.selectionStart - 1) + 1, b = t.selectionEnd > t.selectionStart && v[t.selectionEnd - 1] === '\n' ? t.selectionEnd - 1 : t.selectionEnd, e = v.indexOf('\n', b); if (e < 0) e = v.length;
    if (!t.selectionStart) a = 0;
    var was = v.slice(a, e), now = f(was.split('\n')).join('\n'); if (now === was) return;
    type(now, a, e);
    if (one === false) t.setSelectionRange(a, a + now.length); else { one = Math.max(a, one + now.length - was.length); t.setSelectionRange(one, one); }
  }
  var leave = false; /* Escape, then Tab, leaves the field: the keyboard is not caught in it */
  function keys(e) {
    var t = field(), s = find(on), mod = e.ctrlKey || e.metaKey, stop = function () { e.preventDefault(); e.stopPropagation(); }; if (!s) return;
    if (e.key === 'Escape') { leave = true; return; }
    var out = leave; if (e.key !== 'Shift') leave = false;
    if (mod && !e.altKey && e.key.toLowerCase() === 's') { stop(); save(); return; }
    if (mod && e.key === '/' && REM[s.language]) {
      stop(); var c = REM[s.language], was = new RegExp('^([ \\t]*)' + c + ' ?');
      eachLine(function (l) {
        var off = l.filter(function (x) { return x.trim(); }).every(function (x) { return was.test(x); });
        return l.map(function (x) { return !x.trim() ? x : off ? x.replace(was, '$1') : x.replace(/^([ \t]*)/, '$1' + c + ' '); });
      });
      return;
    }
    var unit = s.language === 'bash' ? '  ' : '    ';
    if (e.key === 'Tab' && !mod && !e.altKey) {
      if (out) return;
      stop();
      if (e.shiftKey) eachLine(function (l) { return l.map(function (x) { return x.replace(new RegExp('^( {1,' + unit.length + '}|\\t)'), ''); }); });
      else if (t.value.slice(t.selectionStart, t.selectionEnd).indexOf('\n') >= 0) eachLine(function (l) { return l.map(function (x) { return x ? unit + x : x; }); });
      else type(unit);
      return;
    }
    if (e.key === 'Enter' && !mod && !e.shiftKey && !e.isComposing) {
      stop();
      var from = t.selectionStart ? t.value.lastIndexOf('\n', t.selectionStart - 1) + 1 : 0, before = t.value.slice(from, t.selectionStart), more = s.language === 'bash' ? /(?:\b(?:then|do|else)|[{(])\s*$/ : s.language === 'python' ? /:\s*$/ : /[{(]\s*$/;
      type('\n' + /^[ \t]*/.exec(before)[0] + (more.test(before) ? unit : ''));
    }
  }
  /* The page draws itself anew all the time; the editor is taken out before and put back after. */
  var had = null;
  A.beforeRender = function () {
    if (!node) return;
    var t = field(); had = node.isConnected ? { focus: D.activeElement === t, a: t.selectionStart, b: t.selectionEnd, y: node.scrollTop, x: node.scrollLeft } : null;
  };
  A.afterRender = function () {
    var slot = D.getElementById('code-slot'), s = slot && find(slot.getAttribute('data-id')); if (!s) return;
    if (!node || on !== s.id) { build(s); had = null; }
    slot.appendChild(node); paint();
    if (had) { node.scrollTop = had.y; node.scrollLeft = had.x; if (had.focus) { var t = field(); t.focus({ preventScroll: true }); t.setSelectionRange(had.a, had.b); } }
    status(); helpDown();
  };

  function save(over) {
    var s = find(on), k = work[on]; if (!s || k.saving || (!dirty(s.id) && !over)) return;
    var body = k.body, send = { body: body, was: over || k.was }; if (k.current) send.current = true;
    k.saving = true;
    Api.put('/api/scripts/' + enc(s.id), send).then(function (r) {
      put(r); k.saved = body; k.was = r.updated; k.current = false;
      A.toast(r.secrets.length ? 'Saved. Line ' + r.secrets[0].line + ' looks like it holds ' + r.secrets[0].what : 'Saved');
    }, function (e) {
      if (e.code !== 'conflict') { if (!e.ended) A.toast(Api.words(e), true); return; }
      return Api.get('/api/scripts/' + enc(s.id)).then(function (theirs) {
        A.modal({ title: 'Saved by somebody else', wide: true, submit: 'Save mine over it', cancel: 'Keep editing',
          extra: { label: 'Take theirs', run: function () { A.closeModal(); put(theirs); k.saved = theirs.body; k.was = theirs.updated; setAll(theirs.body); A.render(); } },
          body: '<p style="margin-bottom:12px">' + esc(Api.words(e)) + '. This is how yours differs. What you replace stays under History.</p>' + diff(theirs.body, body),
          onSubmit: function () { A.closeModal(); put(theirs); save(theirs.updated); return false; } });
      });
    }).then(function () { k.saving = false; A.render(); });
  }

  /* ================= the page of a script ================= */
  V.script = function (id) {
    var s = find(id); if (!s) return H.notFound('Script');
    var c = s.company ? A.company(s.company) : null, k = w(s), lib = s.from && find(s.from), help = A.db.assistant && UI.scriptHelp !== false, newer = lib && lib.updated > (s.fromAt || '') && lib.body !== k.body;
    var crumbs = c ? [[W('Clients'), '#/c'], [c.name, '#/c/' + c.id], ['Scripts', '#/c/' + c.id + '/scripts'], [s.name]] : [['Global', '#/global'], ['Scripts', '#/global/scripts'], [s.name]];
    var main = H.crumbs(crumbs) + '<div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon('code') + '</span><h1>' + esc(s.name) + '</h1><span class="pill">' + lang(s.language) + '</span></div><div class="btn-group">' +
      '<button type="button" class="btn btn--primary" id="code-save" data-act="scr-save"' + (dirty(id) ? '' : ' disabled') + '>' + icon('check', 'icon--sm') + 'Save</button>' + btn('Details', 'scr-edit', R(s), 'edit') + btn('History' + (s.versions ? ' (' + s.versions + ')' : ''), 'scr-past', R(s), 'clock') +
      '<a class="btn" href="/api/scripts/' + enc(id) + '/download" download>' + icon('download', 'icon--sm') + 'Download</a>' + (c ? '' : btn(W('Give to a client'), 'scr-give', R(s), 'copy')) + H.recordButtons('script', id, { edit: false }) + '</div></div>' +
      (s.description ? '<p class="page-desc">' + esc(s.description) + '</p>' : '') + H.flagBanners('script', id) +
      (s.secrets.length ? '<div class="banner banner--warn">' + icon('alert') + '<div class="grow"><strong>There seems to be ' + s.secrets[0].what + ' in line ' + s.secrets.map(function (x) { return x.line; }).join(', ') + '</strong><p class="small muted">Everybody in Atlas can read scripts. Keep it under Passwords, and let the script ask for it.</p></div></div>' : '') +
      (lib ? '<p class="note" style="margin:0 0 12px">' + icon('book', 'icon--sm') + ' A copy of ' + H.link('#/scripts/' + lib.id, lib.name) + ' from the library.' + (newer ? ' <strong>That one is different now.</strong> ' + btn('Compare', 'scr-lib', R(s), '', 'btn--sm') : '') + '</p>' : '');
    main += '<div class="ide' + (help ? ' ide--help' : '') + '"><section class="ide__main" aria-label="Editor"><div class="ide__bar"><span id="code-state" class="ide__state"></span><span class="btn-group">' + btn('Copy', 'scr-copy', '', 'copy', 'btn--ghost') +
      (A.db.assistant ? '<button type="button" class="btn btn--ghost" data-act="scr-help" aria-pressed="' + help + '">' + icon('sparkle', 'icon--sm') + 'Assistant</button>' : '') + '</span></div>' +
      '<div id="code-slot" class="ide__slot" data-id="' + esc(id) + '"></div><p class="ide__keys small muted" id="code-keys">Ctrl+S saves · Ctrl+/ turns lines into comments · Tab indents; Escape, then Tab, leaves the editor</p></section>' +
      (help ? '<aside class="ide__help" aria-label="Assistant" id="ide-help">' + helpHtml(s, k) + '</aside>' : '') + '</div>' +
      (A.db.assistant || !A.isAdmin() ? '' : '<p class="note">An assistant can write, explain and check scripts here. Turn it on under ' + H.link('#/admin/ai', 'Admin › AI') + '.</p>') +
      '<div class="measure" style="margin-top:16px">' + A.filesGroup('script', id) + '</div>';
    return { nav: c ? 'c' : 'global', title: s.name, html: H.shell(c ? H.clientSidebar(c, 'scripts') : H.globalSidebar('scripts'), main), cur: { type: 'script', id: id } };
  };

  /* ================= the assistant beside it ================= */
  var ASK = { some: ['Explain what this does', 'Look for mistakes and risks', 'Add help, parameters and error handling', 'Add a trial mode that changes nothing'], none: ['Report free disk space on every drive', 'List local administrators', 'Restart a service when it has stopped', 'Remove temporary files older than 30 days'] };
  function answerHtml(t, i, k) {
    var use = t.code == null ? '' : t.code === k.body ? '<span class="pill">' + icon('check', 'icon--sm') + 'In the editor</span>' : btn('Use it', 'scr-use', 'data-key="' + i + '"', 'check', 'btn--primary btn--sm') + btn('Compare', 'scr-diff', 'data-key="' + i + '"', 'eye', 'btn--sm');
    return '<div class="chat__turn chat__turn--assistant"><div class="rich">' + A.pretty(t.text || 'Here it is.') + '</div>' + (use ? '<p class="btn-group" style="margin-top:8px">' + use + '</p>' : '') +
      (t.hidden ? '<p class="small muted">' + icon('lock', 'icon--sm') + ' ' + many(t.hidden, 'value that looks like a secret was', 'values that look like secrets were') + ' not sent.</p>' : '') + '</div>';
  }
  function helpHtml(s, k) {
    var log = k.chat.map(function (t, i) { return t.role === 'user' ? '<div class="chat__turn chat__turn--user">' + esc(t.text).replace(/\n/g, '<br>') + '</div>' : answerHtml(t, i, k); }).join('');
    if (!log) log = '<p class="muted">Say what the script should do, or ask about it. Mark some lines to ask about those. Nothing changes until you press “Use it”.</p><div class="chat__try">' + (k.body.trim() ? ASK.some : ASK.none).map(function (t) { return '<button type="button" class="chip" data-act="scr-ask">' + t + '</button>'; }).join('') + '</div>';
    return '<div class="ide__log" id="ide-log" aria-live="polite">' + log + (k.busy ? '<div class="chat__turn chat__turn--assistant muted">Writing…</div>' : '') + '</div>' +
      '<form id="scr-form" class="ide__ask"><textarea id="scr-text" class="input" rows="3" aria-label="To the assistant" placeholder="What should it do?"' + (k.busy ? ' disabled' : '') + '>' + esc(k.draft || '') + '</textarea><button type="submit" class="btn btn--primary"' + (k.busy ? ' disabled' : '') + '>' + icon('send', 'icon--sm') + 'Ask</button>' +
      (k.chat.length && !k.busy ? btn('Start over', 'scr-over', '', '', 'btn--ghost') : '') + '</form><p class="small muted">The script goes to the AI provider set up for Atlas. It can be wrong: read a script before you run it.</p>';
  }
  function helpDown() { var l = D.getElementById('ide-log'); if (l) l.scrollTop = l.scrollHeight; }
  function drawHelp(id) { var p = D.getElementById('ide-help'), s = find(id); if (p && s && on === id) { p.innerHTML = helpHtml(s, w(s)); helpDown(); } }
  function ask(id, text) {
    var s = find(id), k = s && w(s), t = field(); text = text.trim(); if (!s || !text || k.busy) return;
    var part = t && on === id ? t.value.slice(t.selectionStart, t.selectionEnd) : '', empty = !k.body.trim(), sent = k.body;
    k.chat.push({ role: 'user', text: text }); k.busy = true; k.draft = ''; drawHelp(id);
    var turns = k.chat.slice(-11).map(function (x) { return { role: x.role, text: [x.text, x.code == null ? '' : '(I sent a complete script.)'].filter(Boolean).join('\n') || '…' }; });
    while (turns[0].role !== 'user') turns.shift();
    Api.post('/api/assistant/script', { name: s.name, language: s.language, body: k.body, selection: part.length < k.body.length ? part : '', companyId: s.company || null, turns: turns }).then(function (r) {
      k.chat.push({ role: 'assistant', text: r.text, code: r.code, hidden: r.hidden });
      /* Into an empty editor it goes by itself: there is nothing to lose. */
      if (r.code != null && empty && k.body === sent && on === id && node.isConnected) { setAll(r.code); A.toast('Written. Read it before you save it'); }
    }, function (e) { k.chat.pop(); k.draft = text; if (!e.ended) A.toast(Api.words(e), true); }).then(function () { k.busy = false; drawHelp(id); });
  }

  /* ================= lists ================= */
  function client(s) { var c = A.company(s.company); return c ? c.name : ''; }
  function table(id, rows, global, add) {
    var marks = function (s) { return (dirty(s.id) ? ' <span class="pill">Unsaved</span>' : '') + (s.secrets.length ? ' <span class="warn" title="There seems to be a password in it">' + icon('alert', 'icon--sm') + '<span class="sr-only">There seems to be a password in it</span></span>' : ''); };
    return A.table({ id: id, rows: rows, rowId: function (s) { return s.id; }, empty: 'PowerShell, Bash and other scripts, with their history.', add: add, bulk: [{ label: 'Archive', act: 'archive:script' }, { label: 'Delete', act: 'del:script' }],
      filters: [{ key: 'language', label: 'Language', get: function (s) { return lang(s.language); } }].concat(rows.some(function (s) { return s.folder; }) ? [{ key: 'folder', label: 'Folder', get: function (s) { return s.folder; } }] : [], global ? [{ key: 'client', label: W('Client'), get: client }] : []),
      columns: [{ key: 'name', label: 'Name', html: function (s) { return H.link('#/scripts/' + s.id, s.name) + marks(s); } }].concat(
        global ? [{ key: 'client', label: W('Client'), get: client, html: function (s) { var c = A.company(s.company); return c ? H.link('#/c/' + c.id + '/scripts', c.name) : ''; } }] : [],
        [{ key: 'language', label: 'Language', get: function (s) { return lang(s.language); } }, { key: 'folder', label: 'Folder' }, { key: 'description', label: 'Description', clip: true, low: 1 },
          { key: 'flags', label: 'Flags', sort: false, html: function (s) { return A.flagPills(A.flagsFor('script', s.id)) + ' ' + A.labelChips('script', s.id); } },
          { key: 'updated', label: 'Last Updated', low: 2, html: function (s) { return A.date(s.updated, true); } }, { key: 'updatedBy', label: 'By', low: 2 }]) });
  }
  function library() { return all().filter(function (s) { return !s.company; }); }
  function stored() { return (A.db.museum || []).filter(function (m) { return m.type === 'script' && !m.company; }); }
  A.scriptsOf = function (c) {
    var g = 'scripts-' + c.id, t = H.tabState(g, 'own'), own = all().filter(function (s) { return s.company === c.id; }), lib = library(), C = 'data-company="' + esc(c.id) + '"';
    var head = H.listHead([[W('Clients'), '#/c'], [c.name, '#/c/' + c.id], ['Scripts']], 'code', 'Scripts', '', btn('New Script', 'scr-new', C, 'plus', 'btn--primary')) + '<div class="tabs" role="group">' + H.tab(g, 'own', c.name, own.length) + H.tab(g, 'library', 'Library', lib.length) + '</div>';
    if (t === 'own') return head + table('scr-' + c.id, own, false, btn('New Script', 'scr-new', C, 'plus'));
    return head + '<p class="muted" style="margin-bottom:12px">' + W('Scripts for every client. Add one, and this client gets a copy that can be changed on its own.') + '</p>' + A.table({ id: 'scr-lib-' + c.id, rows: lib, rowId: function (s) { return s.id; }, empty: 'The library is empty.',
      columns: [{ key: 'name', label: 'Name', html: function (s) { return H.link('#/scripts/' + s.id, s.name); } }, { key: 'language', label: 'Language', get: function (s) { return lang(s.language); } }, { key: 'folder', label: 'Folder' }, { key: 'description', label: 'Description', clip: true, low: 1 },
        { key: 'add', label: '', sort: false, hide: false, html: function (s) { return own.some(function (o) { return o.from === s.id; }) ? '<span class="muted">' + icon('check', 'icon--sm') + ' Added</span>' : btn('Add', 'scr-add', R(s) + ' ' + C, 'plus'); } }] });
  };
  function globalPage() {
    var t = H.tabState('scripts', 'library'), theirs = all().filter(function (s) { var c = s.company && A.company(s.company); return c && !c.archived; }), old = stored(), N = 'data-company=""';
    var main = H.listHead([['Global', '#/global'], ['Scripts']], 'code', 'Scripts', W('A library for every client, and the scripts each client has of its own.'), btn('New Script', 'scr-new', N, 'plus', 'btn--primary')) +
      '<div class="tabs" role="group">' + H.tab('scripts', 'library', 'Library', library().length) + H.tab('scripts', 'clients', W('Client scripts'), theirs.length) + (old.length ? H.tab('scripts', 'archived', 'Archived', old.length) : '') + '</div>';
    if (t === 'archived' && old.length) main += A.table({ id: 'scr-old', rows: old, rowId: function (m) { return 'script|' + m.id; }, bulk: [{ label: 'Restore', act: 'museum-back' }, { label: 'Delete for good', act: 'museum-gone' }],
      columns: [{ key: 'name', label: 'Name' }, { key: 'at', label: 'Archived', html: function (m) { return A.date(m.at, true); } }, { key: 'act', label: '', sort: false, hide: false, html: function (m) { return btn('Restore', 'museum-one', 'data-type="script" data-id="' + esc(m.id) + '"', 'redo'); } }] });
    else main += t === 'clients' ? table('scr-all', theirs, true, '') : table('scr-lib', library(), false, btn('New Script', 'scr-new', N, 'plus'));
    return { nav: 'global', title: 'Scripts', html: H.shell(H.globalSidebar('scripts'), main) };
  }
  var global0 = V.global; V.global = function (key, sub) { return A.remote && key === 'scripts' ? globalPage() : global0(key, sub); };

  /* ================= new, details, history ================= */
  var FRAME = {
    powershell: ['<#', '.SYNOPSIS', '    ', '.EXAMPLE', '    .\\script.ps1 -WhatIf', '#>', '[CmdletBinding(SupportsShouldProcess)]', 'param(', '    [string]$ComputerName = $env:COMPUTERNAME', ')', '', "$ErrorActionPreference = 'Stop'", '', 'try {', '    ', '}', 'catch {', '    Write-Error $_', '    exit 1', '}', ''],
    bash: ['#!/usr/bin/env bash', '#', '# Usage: script.sh', '#', 'set -euo pipefail', '', 'main() {', '  ', '}', '', 'main "$@"', ''],
    python: ['"""', '"""', 'import argparse', '', '', 'def main():', '    parser = argparse.ArgumentParser(description=__doc__)', '    args = parser.parse_args()', '', '', 'if __name__ == "__main__":', '    main()', ''],
    batch: ['@echo off', 'setlocal', '', '', 'endlocal', ''], text: []
  };
  function details(s, cid) {
    var n = !s, folders = {}; s = s || { language: UI.scriptLang || 'powershell' }; cid = n ? cid : s.company;
    all().forEach(function (x) { if (x.folder && (x.company || '') === (cid || '')) folders[x.folder] = 1; });
    A.modal({ title: n ? 'New Script' : 'Details of ' + s.name, submit: n ? 'Create' : 'Save',
      body: A.field('Name', 'name', s.name, { required: true }) + A.field('Language', 'language', s.language, { type: 'select', options: LANGS }) +
        '<label class="field"><span>Folder</span><input type="text" name="folder" list="scr-folders" value="' + esc(s.folder || '') + '"><datalist id="scr-folders">' + Object.keys(folders).sort().map(function (f) { return '<option value="' + esc(f) + '">'; }).join('') + '</datalist></label>' +
        A.field(n && A.db.assistant ? 'What should it do? The assistant writes a first version' : 'Description', 'description', s.description, { type: 'textarea' }) +
        (n ? '<label class="check"><input type="checkbox" name="frame"' + (A.db.assistant ? '' : ' checked') + '>I write it myself: start from a template with parameters and error handling</label>' : ''),
      onSubmit: function (v) {
        if (!v.name.trim()) return false;
        var body = { name: v.name.trim(), language: v.language, folder: v.folder.trim(), description: v.description.trim() }; UI.scriptLang = v.language;
        if (n) body.body = v.frame ? FRAME[v.language].join('\n') : '';
        Api.try(n ? Api.post(cid ? '/api/companies/' + enc(cid) + '/scripts' : '/api/scripts', body) : Api.put('/api/scripts/' + enc(s.id), body), n ? 'Script created' : 'Saved').then(function (r) {
          if (!r) return;
          put(r); if (work[r.id]) work[r.id].was = r.updated; A.closeModal();
          if (!n) { A.render(); return; }
          A.go('#/scripts/' + r.id);
          if (A.db.assistant && r.description && !v.frame) { UI.scriptHelp = true; setTimeout(function () { ask(r.id, r.description); }, 50); }
        });
        return false;
      } });
  }
  function past(s) {
    Api.try(Api.get('/api/scripts/' + enc(s.id) + '/versions'), null).then(function (r) {
      if (!r) return;
      A.modal({ title: 'History of ' + s.name, cancel: 'Close', body: r.items.length ? '<p class="muted" style="margin-bottom:12px">What it was before each save.</p><ul class="rows">' + r.items.map(function (v) {
        return '<li><div>' + icon('clock', 'icon--sm') + '<span class="grow"><span>' + A.date(v.at, true) + '</span><span class="s">' + (v.by ? 'by ' + esc(v.by) + ' · ' : '') + many(v.lines, 'line', 'lines') + '</span></span>' + btn('Compare', 'scr-then', R(s) + ' data-key="' + esc(v.id) + '"', '', 'btn--sm') + '</div></li>';
      }).join('') + '</ul>' : '<div class="empty empty--slim"><p>It has not been changed yet.</p></div>' });
    });
  }
  function then(s, k, version) {
    Api.try(Api.get('/api/scripts/' + enc(s.id) + '/versions/' + enc(version)), null).then(function (v) {
      if (!v) return;
      var back = v.body === k.body ? null : function () { setAll(v.body); A.toast('It is back in the editor. Save to keep it'); };
      compare('Then and now', v.body, k.body, 'Bring the old one back', back, 'What was added and removed since ' + A.date(v.at, true) + '.');
    });
  }
  function copied(s, cid, open) {
    return Api.try(Api.post('/api/scripts/' + enc(s.id) + '/copy', { companyId: cid }), 'Added to ' + (A.company(cid) || {}).name).then(function (r) { if (!r) return; put(r); A.closeModal(); if (open) A.go('#/scripts/' + r.id); else A.render(); });
  }
  function give(s) {
    var to = A.db.companies.filter(function (c) { return !c.archived; }).map(function (c) { return [c.id, c.name]; }); if (!to.length) { A.toast(W('There is no client yet')); return; }
    A.modal({ title: 'Give “' + s.name + '” to', submit: 'Copy', body: A.field(W('Client'), 'to', to[0][0], { type: 'select', options: to }) + '<p class="note">' + W('The client gets a copy of its own. The library keeps this one.') + (dirty(s.id) ? ' Your unsaved changes are not in it.' : '') + '</p>', onSubmit: function (d) { copied(s, d.to, true); return false; } });
  }
  function clip() {
    var t = field();
    navigator.clipboard.writeText(t.value.slice(t.selectionStart, t.selectionEnd) || t.value).then(function () { A.toast('Copied'); }, function () { A.toast('The browser did not allow copying', true); });
  }

  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    if (!A.remote || act.indexOf('scr-')) return click0 && click0(act, el, e);
    var id = el.getAttribute('data-id'), key = el.getAttribute('data-key'), cid = el.getAttribute('data-company') || '', s = find(id || on), k = s && w(s);
    if (act === 'scr-new') { e.preventDefault(); details(null, cid); return; }
    if (!s) return;
    switch (act) {
      case 'scr-add': copied(s, cid); return;
      case 'scr-save': save(); return;
      case 'scr-edit': details(s); return;
      case 'scr-past': past(s); return;
      case 'scr-then': then(s, k, key); return;
      case 'scr-give': give(s); return;
      case 'scr-copy': clip(); return;
      case 'scr-lib':
        var lib = find(s.from); if (!lib) return;
        compare('Compared with the library', k.body, lib.body, 'Take the library’s', function () { setAll(lib.body); k.current = true; A.toast('It is in the editor. Save to keep it'); }, 'Added lines are only in the library, removed ones only here.'); return;
      case 'scr-help': UI.scriptHelp = UI.scriptHelp === false; A.render(); return;
      case 'scr-ask': ask(s.id, el.textContent); return;
      case 'scr-over': k.chat = []; drawHelp(s.id); return;
      case 'scr-use': setAll(k.chat[key].code); drawHelp(s.id); A.toast('In the editor. Ctrl+Z takes it back'); return;
      case 'scr-diff': compare('What would change', k.body, k.chat[key].code, 'Use it', function () { setAll(k.chat[key].code); drawHelp(s.id); }); return;
    }
  };
  var submit0 = A.extraSubmit; A.extraSubmit = function (f) { if (f.id === 'scr-form') { ask(on, D.getElementById('scr-text').value); return; } return submit0 && submit0(f); };
  D.addEventListener('keydown', function (e) { if (e.target.id === 'scr-text' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(on, e.target.value); } });
  D.addEventListener('input', function (e) { if (e.target.id === 'scr-text' && work[on]) work[on].draft = e.target.value; });
})();
