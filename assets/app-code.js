/* The editor for scripts and for the texts of the AI library: colours, comparing, history, and the assistant beside it.
   It is a plain text field over a coloured copy of the same text, kept outside the page's own drawing, so that typing,
   undo and scrolling survive every redraw. Server only. */
(function () {
  'use strict';
  var A = window.App, UI = A.ui, H = A.h, W = A.words, esc = A.esc, icon = A.icon, btn = H.btn, enc = encodeURIComponent, D = document;
  var LANGS = [['powershell', 'PowerShell'], ['bash', 'Bash'], ['python', 'Python'], ['batch', 'Windows batch'], ['text', 'Plain text']];
  var REM = { powershell: '#', bash: '#', python: '#', batch: 'REM', yaml: '#', toml: '#' };
  function lang(k) { return (LANGS.filter(function (l) { return l[0] === k; })[0] || LANGS[4])[1]; }
  /* A script or an AI asset, which has a kind. */
  function find(id) { return A.find(A.db.scripts || [], id) || A.find(A.db.ai || [], id); }
  /* The workspace brings scripts without their text. It comes when it is needed, and stays until the script changes. */
  var texts = {}, coming = {};
  function keep(r) { if (!r.kind && r.body !== undefined) texts[r.id] = { at: r.updated, body: r.body }; }
  function fillIn() { (A.db.scripts || []).forEach(function (s) { var t = texts[s.id]; if (s.body === undefined && t && t.at === s.updated) s.body = t.body; }); }
  function lacks(s) { return !s.kind && s.body === undefined; }
  /* `id` for one, nothing for all of them. */
  function need(id) {
    var k = id || '*', session = A.session;
    if (id ? !find(id) || !lacks(find(id)) : !(A.db.scripts || []).some(lacks)) return Promise.resolve(true);
    return coming[k] = coming[k] || Api.get(id ? '/api/scripts/' + enc(id) : '/api/global/scripts').then(function (r) {
      delete coming[k]; if (A.session !== session) return false;
      (id ? [r] : r.items).forEach(function (x) { keep(x); if (find(x.id)) put(x); });
      if (!id) A.db.scripts.forEach(function (x) { if (lacks(x)) x.body = ''; }); /* deleted meanwhile */
      return true;
    }, function (e) { delete coming[k]; throw e; });
  }
  var load0 = A.loadRemote; A.loadRemote = function () { return load0().then(function (ok) { if (ok) fillIn(); return ok; }); };
  /* A search also looks inside scripts: the first one fetches the texts, and is done again when they are here. */
  var search0 = A.search, failed = false;
  A.search = function (q, opts) {
    if (A.remote && !failed && String(q || '').trim() && (A.db.scripts || []).some(lacks)) need().then(function (ok) { if (!ok) return; if (A.searchAgain) A.searchAgain(); if (/^#\/search/.test(location.hash)) A.render(); }, function () { failed = true; });
    return search0.apply(this, arguments);
  };
  function put(r) { keep(r); var k = r.kind ? 'ai' : 'scripts', l = A.db[k] = A.db[k] || []; for (var i = 0; i < l.length; i++) if (l[i].id === r.id) { l[i] = r; return r; } l.push(r); return r; }
  function type_(s) { return s.kind ? 'ai' : 'script'; }
  function url(s) { return '/api/' + (s.kind ? 'ai/' : 'scripts/') + enc(s.id); }
  function href(s) { return '#/' + (s.kind ? 'ai/' : 'scripts/') + enc(s.id); }
  function syntax(s) {
    if (!s.kind) return s.language;
    var m = s.kind === 'config' && /\.(jsonc?|ya?ml|toml|ps1|sh)$/i.exec(s.data.file || ''); if (!m) return s.kind === 'config' && /\.(ini|conf|txt)$/i.test(s.data.file || '') ? 'text' : 'markdown';
    return { json: 'json', jsonc: 'json', yaml: 'yaml', yml: 'yaml', toml: 'toml', ps1: 'powershell', sh: 'bash' }[m[1].toLowerCase()];
  }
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
  var BLANK = '\\{\\{\\s*[A-Za-z_][\\w-]*\\s*\\}\\}';
  var END = '$(?![\\s\\S])';
  var RULES = {
    powershell: [['rem', '<#[\\s\\S]*?(?:#>|' + END + ')|(?<![\\w`$-])#.*'], ['str', '@"[\\s\\S]*?(?:\\n"@|' + END + ')|@\'[\\s\\S]*?(?:\\n\'@|' + END + ')|"(?:`[\\s\\S]|""|[^"`])*"?|\'(?:\'\'|[^\'])*\'?'], ['var', '\\$(?:\\{[^}\\n]*\\}?|[\\w:]+|[?^$_])|@\\w+'], ['opt', '(?<=[\\s(,|])-[A-Za-z]\\w*'], ['cmd', '\\b[A-Za-z]+-[A-Za-z]\\w*'], ['key', '\\b(?:' + WORDS.powershell + ')\\b'], ['type', '\\[[A-Za-z][\\w.]*(?:\\[\\])?\\]'], ['num', '\\b(?:0x[\\da-f]+|\\d+(?:\\.\\d+)?(?:[kmgtp]b)?)\\b']],
    bash: [['rem', '(?<![\\w$\\\\{&"\'])#.*'], ['str', '"(?:\\\\[\\s\\S]|[^"\\\\])*"?|\'[^\']*\'?'], ['var', '\\$(?:\\{[^}\\n]*\\}?|\\w+|[@*#?$!-])'], ['opt', '(?<=\\s)--?[A-Za-z][\\w-]*'], ['key', '(?<![\\w./-])(?:' + WORDS.bash + ')(?![\\w./=-])'], ['cmd', '(?<=^[ \\t]*|[|;&(][ \\t]*|\\b(?:do|then|else|sudo)[ \\t]+)[A-Za-z_][\\w.-]*(?=\\s|$)'], ['num', '\\b\\d+\\b']],
    python: [['rem', '#.*'], ['str', '"""[\\s\\S]*?(?:"""|' + END + ')|\'\'\'[\\s\\S]*?(?:\'\'\'|' + END + ')|"(?:\\\\.|[^"\\\\\\n])*"?|\'(?:\\\\.|[^\'\\\\\\n])*\'?'], ['key', '\\b(?:' + WORDS.python + ')\\b'], ['cmd', '\\b[A-Za-z_]\\w*(?=\\()'], ['num', '\\b\\d+(?:\\.\\d+)?\\b']],
    batch: [['rem', '^[ \\t]*(?:rem\\b|::).*'], ['str', '"[^"\\n]*"?'], ['var', '%%?~?[\\w:~,-]+%?|![\\w:~,-]+!'], ['key', '\\b(?:' + WORDS.batch + ')\\b'], ['opt', '(?<=\\s)/[A-Za-z?][\\w:-]*'], ['num', '\\b\\d+\\b']],
    markdown: [['rem', '<!--[\\s\\S]*?(?:-->|' + END + ')'], ['str', '^```[\\s\\S]*?(?:^```|' + END + ')|`[^`\\n]+`'], ['key', '^#{1,6} .*'], ['var', BLANK], ['cmd', '\\*\\*[^*\\n]+\\*\\*|\\[[^\\]\\n]+\\]\\([^)\\n]+\\)'], ['opt', '^\\s*(?:[-*+]|\\d+\\.) |</?[A-Za-z][\\w-]*(?:\\s[^<>\\n]*)?>']],
    json: [['cmd', '"(?:\\\\.|[^"\\\\\\n])*"(?=\\s*:)'], ['str', '"(?:\\\\.|[^"\\\\\\n])*"?'], ['rem', '//.*'], ['key', '\\b(?:true|false|null)\\b'], ['num', '-?\\b\\d+(?:\\.\\d+)?\\b']],
    yaml: [['rem', '(?<=^|\\s)#.*'], ['cmd', '^[ \\t]*(?:- )?[\\w./-]+(?=:(?:\\s|$))'], ['str', '"(?:\\\\.|[^"\\\\\\n])*"?|\'[^\'\\n]*\'?'], ['key', '\\b(?:true|false|null|yes|no)\\b'], ['num', '\\b\\d+(?:\\.\\d+)?\\b']],
    toml: [['rem', '(?<=^|\\s)#.*'], ['key', '^\\s*\\[.*\\]\\s*$|\\b(?:true|false)\\b'], ['str', '"""[\\s\\S]*?(?:"""|' + END + ')|"(?:\\\\.|[^"\\\\\\n])*"?|\'[^\'\\n]*\'?'], ['cmd', '^\\s*[\\w.-]+(?=\\s*=)'], ['num', '\\b\\d+(?:\\.\\d+)?\\b']],
    text: [['var', BLANK]]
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
  window.addEventListener('beforeunload', function (e) { if (A.signedIn() && (A.unsaved() || A.modalDirty())) { e.preventDefault(); e.returnValue = ''; } });
  var signed0 = A.setSignedIn;
  A.setSignedIn = function (yes) { if (!yes) { work = {}; texts = {}; coming = {}; node = on = null; } return signed0.apply(this, arguments); };

  /* Sentences wrap, code does not. Wrapped lines have no numbers beside them. */
  function prose(s) { return syntax(s) === 'markdown'; }
  function field() { return node && node.querySelector('textarea'); }
  function build(s) {
    node = D.createElement('div'); node.className = 'code' + (prose(s) ? ' code--wrap' : ''); node.setAttribute('data-syntax', syntax(s)); on = s.id;
    node.innerHTML = '<div class="code__nums" aria-hidden="true"></div><div class="code__in"><pre class="code__paint" aria-hidden="true"></pre><textarea id="code" class="code__text" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="' + (prose(s) ? 'soft' : 'off') + '" aria-label="' + (s.kind ? 'Text' : 'Script') + '" aria-describedby="code-keys"></textarea></div>';
    var t = field(); t.value = w(s).body;
    t.addEventListener('input', function () { if (!work[on]) return; work[on].body = t.value; paint(); status(); });
    t.addEventListener('keydown', keys);
    ['keyup', 'click', 'focus'].forEach(function (n) { t.addEventListener(n, status); });
  }
  function paint() {
    var s = find(on), t = field(); if (!s || !t) return;
    var n = t.value.split('\n').length, warn = {}, h = '';
    if (!dirty(on)) s.secrets.forEach(function (x) { warn[x.line] = 1; });
    node.querySelector('.code__paint').innerHTML = colour(t.value, syntax(s)) + '\n';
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
    if (mod && e.key === '/' && REM[syntax(s)]) {
      stop(); var c = REM[syntax(s)], was = new RegExp('^([ \\t]*)' + c + ' ?');
      eachLine(function (l) {
        var off = l.filter(function (x) { return x.trim(); }).every(function (x) { return was.test(x); });
        return l.map(function (x) { return !x.trim() ? x : off ? x.replace(was, '$1') : x.replace(/^([ \t]*)/, '$1' + c + ' '); });
      });
      return;
    }
    var l = syntax(s), unit = /^(bash|markdown|json|yaml|toml)$/.test(l) ? '  ' : '    ';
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
      var from = t.selectionStart ? t.value.lastIndexOf('\n', t.selectionStart - 1) + 1 : 0, before = t.value.slice(from, t.selectionStart), more = l === 'bash' ? /(?:\b(?:then|do|else)|[{(])\s*$/ : l === 'python' || l === 'yaml' ? /:\s*$/ : /[{(]\s*$/;
      /* A list goes on by itself; an empty point ends it. */
      var point = l === 'markdown' && /^[ \t]*([-*+] |\d+\. )(.*)$/.exec(before);
      if (point && !point[2]) { type('', from, t.selectionStart); return; }
      type('\n' + /^[ \t]*/.exec(before)[0] + (point ? (/^\d/.test(point[1]) ? parseInt(point[1], 10) + 1 + '. ' : point[1]) : more.test(before) ? unit : ''));
    }
  }
  /* The page draws itself anew all the time; the editor is taken out before and put back after. */
  var had = null;
  A.beforeRender = function () {
    if (!node) return;
    var t = field(); had = node.isConnected ? { focus: D.activeElement === t, a: t.selectionStart, b: t.selectionEnd, y: node.scrollTop, x: node.scrollLeft } : null;
  };
  var after0 = A.afterRender;
  A.afterRender = function () {
    if (after0) after0.apply(this, arguments);
    var slot = D.getElementById('code-slot'), s = slot && find(slot.getAttribute('data-id')); if (!s) return;
    if (!node || on !== s.id || node.getAttribute('data-syntax') !== syntax(s)) { build(s); had = null; }
    slot.appendChild(node); paint();
    if (had) { node.scrollTop = had.y; node.scrollLeft = had.x; if (had.focus) { var t = field(); t.focus({ preventScroll: true }); t.setSelectionRange(had.a, had.b); } }
    status(); helpDown();
  };

  function save(over) {
    var s = find(on), k = work[on]; if (!s || k.saving || (!dirty(s.id) && !over)) return;
    var body = k.body, send = { body: body, was: over || k.was }; if (k.current) send.current = true;
    k.saving = true;
    return Api.put(url(s), send).then(function (r) {
      put(r); k.saved = body; k.was = r.updated; k.current = false;
      A.toast(r.secrets.length ? 'Saved. Line ' + r.secrets[0].line + ' looks like it holds ' + r.secrets[0].what : 'Saved');
    }, function (e) {
      if (e.code !== 'conflict') { if (!e.ended) A.toast(Api.words(e), true); return; }
      return Api.get(url(s)).then(function (theirs) {
        A.modal({ title: 'Saved by somebody else', wide: true, submit: 'Save mine over it', cancel: 'Keep editing',
          extra: { label: 'Take theirs', run: function () { A.closeModal(); put(theirs); k.saved = theirs.body; k.was = theirs.updated; setAll(theirs.body); A.render(); } },
          body: '<p style="margin-bottom:12px">' + esc(Api.words(e)) + '. This is how yours differs. What you replace stays under History.</p>' + diff(theirs.body, body),
          onSubmit: function () { A.closeModal(); put(theirs); save(theirs.updated); return false; } });
      });
    }).then(function () { k.saving = false; A.render(); });
  }

  /* ================= the assistant beside it ================= */
  var ASK_AI = { some: ['Look for gaps and contradictions', 'Make it shorter and clearer', 'Add examples', 'Say when it should ask a person'], prompt: ['Summarize a ticket for the client', 'Turn notes into an article', 'Write a reply to an upset client'], skill: ['Check a new computer against our standard', 'Write a monthly report for a client', 'Take over an employee who leaves'], agent: ['Sorts new tickets and proposes a first answer', 'Checks what is missing in the documentation', 'Prepares the quarterly review of a client'], config: ['A CLAUDE.md for our PowerShell scripts', 'An AGENTS.md with our rules for client data'] };
  var ASK = { some: ['Explain what this does', 'Look for mistakes and risks', 'Add help, parameters and error handling', 'Add a trial mode that changes nothing'], none: ['Report free disk space on every drive', 'List local administrators', 'Restart a service when it has stopped', 'Remove temporary files older than 30 days'] };
  function answerHtml(t, i, k) {
    var use = t.code == null ? '' : t.code === k.body ? '<span class="pill">' + icon('check', 'icon--sm') + 'In the editor</span>' : btn('Use it', 'scr-use', 'data-key="' + i + '"', 'check', 'btn--primary btn--sm') + btn('Compare', 'scr-diff', 'data-key="' + i + '"', 'eye', 'btn--sm');
    return '<div class="chat__turn chat__turn--assistant"><div class="rich">' + A.pretty(t.text || 'Here it is.') + '</div>' + (use ? '<p class="btn-group" style="margin-top:8px">' + use + '</p>' : '') +
      (t.hidden ? '<p class="small muted">' + icon('lock', 'icon--sm') + ' ' + many(t.hidden, 'value that looks like a secret was', 'values that look like secrets were') + ' not sent.</p>' : '') + '</div>';
  }
  function helpHtml(s, k) {
    var log = k.chat.map(function (t, i) { return t.role === 'user' ? '<div class="chat__turn chat__turn--user">' + esc(t.text).replace(/\n/g, '<br>') + '</div>' : answerHtml(t, i, k); }).join('');
    if (!log) log = '<p class="muted">' + (s.kind ? 'Say what you need, or ask about the text.' : 'Say what the script should do, or ask about it.') + ' Mark some lines to ask about those. Nothing changes until you press “Use it”.</p><div class="chat__try">' + (s.kind ? (k.body.trim() ? ASK_AI.some : ASK_AI[s.kind] || []) : k.body.trim() ? ASK.some : ASK.none).map(function (t) { return '<button type="button" class="chip" data-act="scr-ask">' + t + '</button>'; }).join('') + '</div>';
    return '<div class="ide__log" id="ide-log" aria-live="polite">' + log + (k.busy ? '<div class="chat__turn chat__turn--assistant muted">Writing…</div>' : '') + '</div>' +
      '<form id="scr-form" class="ide__ask"><textarea id="scr-text" class="input" rows="3" aria-label="To the assistant" placeholder="' + (s.kind ? 'What should it say?' : 'What should it do?') + '"' + (k.busy ? ' disabled' : '') + '>' + esc(k.draft || '') + '</textarea><button type="submit" class="btn btn--primary"' + (k.busy ? ' disabled' : '') + '>' + icon('send', 'icon--sm') + 'Ask</button>' +
      (k.chat.length && !k.busy ? btn('Start over', 'scr-over', '', '', 'btn--ghost') : '') + '</form><p class="small muted">' + (s.kind ? 'The text goes to the AI provider set up for Atlas.' : 'The script goes to the AI provider set up for Atlas. It can be wrong: read a script before you run it.') + '</p>';
  }
  function helpDown() { var l = D.getElementById('ide-log'); if (l) l.scrollTop = l.scrollHeight; }
  function drawHelp(id) { var p = D.getElementById('ide-help'), s = find(id); if (p && s && on === id) { p.innerHTML = helpHtml(s, w(s)); helpDown(); } }
  function ask(id, text) {
    var s = find(id), k = s && w(s), t = field(); text = text.trim(); if (!s || !text || k.busy) return;
    var part = t && on === id ? t.value.slice(t.selectionStart, t.selectionEnd) : '', empty = !k.body.trim(), sent = k.body;
    k.chat.push({ role: 'user', text: text }); k.busy = true; k.draft = ''; drawHelp(id);
    var turns = k.chat.slice(-11).map(function (x) { return { role: x.role, text: [x.text, x.code == null ? '' : '' + (s.kind ? '(I sent the complete text.)' : '(I sent a complete script.)') + ''].filter(Boolean).join('\n') || '…' }; });
    while (turns[0].role !== 'user') turns.shift();
    Api.post('/api/assistant/script', { name: s.name, kind: s.kind, description: s.kind ? s.description : undefined, language: s.kind ? undefined : s.language, body: k.body, selection: part.length < k.body.length ? part : '', companyId: s.company || null, turns: turns }).then(function (r) {
      k.chat.push({ role: 'assistant', text: r.text, code: r.code, hidden: r.hidden });
      /* Into an empty editor it goes by itself: there is nothing to lose. */
      if (r.code != null && empty && k.body === sent && on === id && node.isConnected) { setAll(r.code); A.toast('Written. Read it before you save it'); }
    }, function (e) { k.chat.pop(); k.draft = text; if (!e.ended) A.toast(Api.words(e), true); }).then(function () { k.busy = false; drawHelp(id); });
  }


  /* The editor with everything around it, for a page. */
  function bar(s) {
    return '<button type="button" class="btn btn--primary" id="code-save" data-act="scr-save"' + (dirty(s.id) ? '' : ' disabled') + '>' + icon('check', 'icon--sm') + 'Save</button>';
  }
  function ide(s, more) {
    var k = w(s), help = A.db.assistant && UI.scriptHelp !== false;
    return '<div class="ide' + (help ? ' ide--help' : '') + '"><section class="ide__main" aria-label="Editor"><div class="ide__bar"><span id="code-state" class="ide__state"></span><span class="btn-group">' + (more || '') + btn('Copy', 'scr-copy', '', 'copy', 'btn--ghost') +
      (A.db.assistant ? '<button type="button" class="btn btn--ghost" data-act="scr-help" aria-pressed="' + help + '">' + icon('sparkle', 'icon--sm') + 'Assistant</button>' : '') + '</span></div>' +
      '<div id="code-slot" class="ide__slot" data-id="' + esc(s.id) + '"></div><p class="ide__keys small muted" id="code-keys">Ctrl+S saves' + (REM[syntax(s)] ? ' · Ctrl+/ turns lines into comments' : '') + ' · Tab indents; Escape, then Tab, leaves the editor</p></section>' +
      (help ? '<aside class="ide__help" aria-label="Assistant" id="ide-help">' + helpHtml(s, k) + '</aside>' : '') + '</div>' +
      (A.db.assistant || !A.isAdmin() ? '' : '<p class="note">An assistant can write, explain and check ' + (s.kind ? 'texts' : 'scripts') + ' here. Turn it on under ' + H.link('#/admin/ai', 'Admin › AI') + '.</p>');
  }
  /* A script that comes from NinjaOne, whose API gives everything but the code. */
  var FROM = { missing: 'Code missing', older: 'Newer in NinjaOne', gone: 'No longer in NinjaOne' };
  function fromState(s) { return !s.synced ? '' : s.synced.gone ? 'gone' : s.synced.code === 'same' ? '' : s.synced.code; }
  function origin(s) {
    var o = s.synced, st = fromState(s); if (!o) return '';
    var open = '<a class="btn btn--sm" href="' + esc(o.url) + '" target="_blank" rel="noopener noreferrer">' + icon('external', 'icon--sm') + 'Open in ' + esc(o.from) + '</a>', when = A.date(o.changed, true) + (o.by ? ' by ' + esc(o.by) : '');
    var box = function (title, text, more) { return '<div class="banner banner--warn">' + icon('alert') + '<div class="grow"><strong>' + title + '</strong><p class="small muted">' + text + '</p></div><span class="btn-group">' + open + (more || '') + '</span></div>'; };
    var facts = [o.systems.length ? 'Runs on ' + esc(o.systems.join(', ')) : '', o.presets.length ? 'Ready-made parameters: ' + o.presets.map(function (p) { return '<code>' + esc(p) + '</code>'; }).join(', ') : ''].filter(Boolean).join(' · ');
    return (st === 'missing' ? box('The code is not here yet', esc(o.from) + ' does not give code to other programs. Open the script there, copy its code into the editor below and save.') :
      st === 'older' ? box('The code in ' + esc(o.from) + ' may be newer', 'It was changed there on ' + when + '. Copy it into the editor and save, then say that both are the same.', btn('They are the same', 'scr-same', R(s), 'check', 'btn--sm')) :
      '<p class="note" style="margin:0 0 12px">' + icon('sync', 'icon--sm') + (st === 'gone' ? ' <strong>No longer in ' + esc(o.from) + '.</strong> It stays here.' : ' From ' + esc(o.from) + ', changed there on ' + when + '. ' + open) + '</p>') + (facts ? '<p class="small muted" style="margin:0 0 12px">' + facts + '</p>' : '');
  }
  /* Above it: a secret in the text, and a library that has moved on. */
  function notices(s) {
    var k = w(s), lib = s.from && find(s.from), newer = lib && !lacks(lib) && lib.updated > (s.fromAt || '') && lib.body !== k.body;
    return (s.secrets.length ? '<div class="banner banner--warn">' + icon('alert') + '<div class="grow"><strong>There seems to be ' + s.secrets[0].what + ' in line ' + s.secrets.map(function (x) { return x.line; }).join(', ') + '</strong><p class="small muted">Everybody in Atlas can read this. Keep it under Passwords' + (s.kind ? '.' : ', and let the script take it from there: add a parameter for it.') + '</p></div></div>' : '') +
      origin(s) + (lib ? '<p class="note" style="margin:0 0 12px">' + icon('book', 'icon--sm') + ' A copy of ' + H.link(href(lib), lib.name) + ' from the library.' + (newer ? ' <strong>That one is different now.</strong> ' + btn('Compare', 'scr-lib', R(s), '', 'btn--sm') : '') + '</p>' : '');
  }
  function client(s) { var c = A.company(s.company); return c ? c.name : ''; }
  function marks(s) { return (dirty(s.id) ? ' <span class="pill">Unsaved</span>' : '') + (fromState(s) ? ' <span class="pill">' + FROM[fromState(s)] + '</span>' : '') + (s.secrets.length ? ' <span class="warn" title="There seems to be a password in it">' + icon('alert', 'icon--sm') + '<span class="sr-only">There seems to be a password in it</span></span>' : ''); }
  /* A category: one of the list an administrator keeps, or a word of one's own. */
  function categoryField(cur, listId, rows) {
    var names = A.listItems(listId).slice(); rows.forEach(function (x) { if (x.category && names.indexOf(x.category) < 0) names.push(x.category); });
    return '<label class="field"><span>Category</span><input type="text" name="category" list="scr-cats" autocomplete="off" placeholder="Choose or type" value="' + esc(cur || '') + '"><datalist id="scr-cats">' + names.map(function (f) { return '<option value="' + esc(f) + '">'; }).join('') + '</datalist></label>';
  }
  /* Labels as boxes in a form, and what to send for them. */
  function labelsField(type, id) {
    var have = id ? A.labelsOf(type, id).map(function (l) { return l.id; }) : [], all = A.db.labels || [];
    if (!all.length) return A.isAdmin() ? '<p class="small muted" style="margin:0 0 16px">Labels for it can be made under ' + H.link('#/admin/labels', 'Admin › Labels') + '.</p>' : '';
    return '<fieldset class="field picklabels"><legend>Labels</legend>' + all.map(function (l) { return '<label class="check"><input type="checkbox" name="label-' + esc(l.id) + '"' + (have.indexOf(l.id) >= 0 ? ' checked' : '') + '><span class="pill label" style="--label:' + esc(l.color) + '">' + esc(l.name) + '</span></label>'; }).join('') + '</fieldset>';
  }
  function saveLabels(type, ids, form) {
    var want = (A.db.labels || []).map(function (l) { return l.id; }).filter(function (x) { return form['label-' + x]; });
    return ids.reduce(function (p, id) {
      var have = A.labelsOf(type, id).map(function (l) { return l.id; }); if (have.join() === want.join()) return p;
      return p.then(function () { return Api.put('/api/records/' + type + '/' + enc(id) + '/labels', { labelIds: want }); }).then(function (r) { A.db.recordLabels = A.db.recordLabels.filter(function (x) { return x.type !== type || x.id !== id; }).concat(r.labelIds.map(function (x) { return { label: x, type: type, id: id }; })); });
    }, Promise.resolve());
  }
  var labelFilter = function (type) { return { key: 'label', label: 'Label', get: function (s) { return A.labelNames(type, s.id); } }; };

  /* ================= history and copies ================= */
  function past(s) {
    Api.try(Api.get(url(s) + '/versions'), null).then(function (r) {
      if (!r) return;
      A.modal({ title: 'History of ' + s.name, cancel: 'Close', body: r.items.length ? '<p class="muted" style="margin-bottom:12px">What it was before each save.</p><ul class="rows">' + r.items.map(function (v) {
        return '<li><div>' + icon('clock', 'icon--sm') + '<span class="grow"><span>' + A.date(v.at, true) + '</span><span class="s">' + (v.by ? 'by ' + esc(v.by) + ' · ' : '') + many(v.lines, 'line', 'lines') + '</span></span>' + btn('Compare', 'scr-then', R(s) + ' data-key="' + esc(v.id) + '"', '', 'btn--sm') + '</div></li>';
      }).join('') + '</ul>' : '<div class="empty empty--slim"><p>It has not been changed yet.</p></div>' });
    });
  }
  function then(s, k, version) {
    Api.try(Api.get(url(s) + '/versions/' + enc(version)), null).then(function (v) {
      if (!v) return;
      var back = v.body === k.body ? null : function () { setAll(v.body); A.toast('It is back in the editor. Save to keep it'); };
      compare('Then and now', v.body, k.body, 'Bring the old one back', back, 'What was added and removed since ' + A.date(v.at, true) + '.');
    });
  }
  /* What the library has is copied to a client, and stays. */
  function copied(s, cid, open) {
    return Api.try(Api.post(url(s) + '/copy', { companyId: cid }), 'Added to ' + (A.company(cid) || {}).name).then(function (r) { if (!r) return; put(r); A.closeModal(); if (open) A.go(href(r)); else A.render(); });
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
    var s = A.remote && !act.indexOf('scr-') && find(el.getAttribute('data-id') || on), k = s && !lacks(s) && w(s), key = el.getAttribute('data-key');
    if (s) switch (act) {
      case 'scr-add': copied(s, el.getAttribute('data-company')); return;
      case 'scr-save': save(); return;
      case 'scr-same':
        if (dirty(el.getAttribute('data-id'))) { A.toast('Save your changes first', true); return; }
        Api.try(Api.put(url(find(el.getAttribute('data-id'))), { current: true }), 'Noted').then(function (r) { if (r) { put(r); w(r).was = r.updated; A.render(); } }); return;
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
    return click0 && click0(act, el, e);
  };
  A.code = { need: need, lacks: lacks, LANGS: LANGS, lang: lang, find: find, put: put, url: url, href: href, type: type_, syntax: syntax, many: many, R: R, work: work_, w: w, dirty: dirty, save: save, ask: ask, colour: colour, diff: diff, bar: bar, ide: ide, notices: notices, client: client, marks: marks, fromState: function (s) { return s.synced ? FROM[fromState(s)] || 'Up to date' : 'Not from there'; },
    categoryField: categoryField, labelsField: labelsField, saveLabels: saveLabels, labelFilter: labelFilter, insert: function (text) { type(text); }, setAll: setAll, text: function () { var t = field(); return t ? t.value : ''; }, on: function () { return on; }, before: function () { var t = field(); return t ? [t.value.slice(0, t.selectionStart), t.value.slice(t.selectionEnd)] : ['', '']; } };
  function work_(id) { return work[id]; }
  var submit0 = A.extraSubmit; A.extraSubmit = function (f) { if (f.id === 'scr-form') { ask(on, D.getElementById('scr-text').value); return; } return submit0 && submit0(f); };
  D.addEventListener('keydown', function (e) { if (e.target.id === 'scr-text' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(on, e.target.value); } });
  D.addEventListener('input', function (e) { if (e.target.id === 'scr-text' && work[on]) work[on].draft = e.target.value; });
})();
