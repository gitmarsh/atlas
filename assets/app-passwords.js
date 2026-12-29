/* Password extras: the generator, one-time codes, automatic hiding, easy reading, and links that share or request a
   login. Loaded after app-api-c.js, whose form calls P.generator and P.otpField. Server only. */
(function () {
  'use strict';
  var A = window.App, V = A.views, UI = A.ui, H = A.h, esc = A.esc, icon = A.icon, P = A.pw = {};
  var enc = encodeURIComponent, HIDE_AFTER = 45;

  /* ---------- generator ---------- */
  var MODES = [['all', 'All characters'], ['say', 'Easier to say (letters only)'], ['read', 'Easier to read (no look-alikes)'], ['words', 'Easier to remember (words)']];
  /* An unbiased random number below n. */
  function pick(n) { var a = new Uint32Array(1), top = Math.floor(4294967296 / n) * n; do { crypto.getRandomValues(a); } while (a[0] >= top); return a[0] % n; }
  function from(s) { return s.charAt(pick(s.length)); }
  function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = pick(i + 1), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  P.SEPARATORS = [['-', 'Hyphen'], ['.', 'Dot'], ['_', 'Underscore'], [' ', 'Space']];
  /* What the generator starts with: Admin > Security. */
  P.defaults = function () { return Object.assign({ mode: 'all', length: 20, words: 6, sep: '-', caps: false, number: true }, A.db.settings && A.db.settings.generator); };
  P.generate = function (o) {
    if (o.mode === 'words') {
      var words = []; for (var i = 0; i < o.words; i++) { var w = window.WORDS[pick(window.WORDS.length)]; words.push(o.caps && i % 2 ? w.toUpperCase() : w); }
      if (o.number) words[pick(words.length)] += pick(10);
      return words.join(o.sep);
    }
    var lower = 'abcdefghijklmnopqrstuvwxyz', upper = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', digits = '0123456789', other = '!@#$%^&*-_=+?';
    if (o.mode === 'read') { lower = 'abcdefghjkmnpqrstuvwxyz'; upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; digits = '23456789'; other = '@#%*-_=+?'; }
    var sets = o.mode === 'say' ? [lower, upper] : [lower, upper, digits, other], all = sets.join(''), out = sets.map(from); /* one of each kind */
    while (out.length < o.length) out.push(from(all));
    return shuffle(out).join('');
  };
  /* The password input with its tools. The panel's controls have no name, so the form does not submit them. */
  P.generator = function (placeholder, value) {
    var g = P.defaults(), on = function (x) { return x ? ' checked' : ''; };
    return '<div class="field"><span>Password</span><div class="pw-input"><input type="password" name="password" aria-label="Password" autocomplete="new-password" placeholder="' + esc(placeholder) + '" value="' + esc(value || '') + '">' +
      '<button type="button" class="btn btn--icon" data-act="pg-show" aria-label="Show password">' + icon('eye', 'icon--sm') + '</button><button type="button" class="btn" data-act="pg-open">' + icon('redo', 'icon--sm') + 'Generate</button></div>' +
      '<div class="pw-gen card" id="pw-gen" hidden><label class="field"><span>Kind</span><select id="pg-mode">' + MODES.map(function (m) { return '<option value="' + m[0] + '"' + (m[0] === g.mode ? ' selected' : '') + '>' + m[1] + '</option>'; }).join('') + '</select></label>' +
      '<label class="field" data-for="chars"><span>Length: <output id="pg-len-out">' + g.length + '</output></span><input type="range" id="pg-length" min="8" max="64" value="' + g.length + '"></label>' +
      '<div data-for="words" hidden><label class="field"><span>Words: <output id="pg-words-out">' + g.words + '</output></span><input type="range" id="pg-words" min="4" max="10" value="' + g.words + '"></label><label class="field"><span>Between words</span><select id="pg-sep">' + P.SEPARATORS.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === g.sep ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></label>' +
      '<label class="check"><input type="checkbox" id="pg-caps"' + on(g.caps) + '>Alternate capitals</label><label class="check"><input type="checkbox" id="pg-number"' + on(g.number) + '>Include a number</label></div></div></div>';
  };
  function el(id) { return document.getElementById(id); }
  function regenerate() {
    var mode = el('pg-mode').value, words = mode === 'words', input = document.querySelector('#modal-form [name=password]');
    document.querySelector('#pw-gen [data-for=chars]').hidden = words; document.querySelector('#pw-gen [data-for=words]').hidden = !words;
    el('pg-len-out').textContent = el('pg-length').value; el('pg-words-out').textContent = el('pg-words').value;
    input.value = P.generate({ mode: mode, length: +el('pg-length').value, words: +el('pg-words').value, sep: el('pg-sep').value, caps: el('pg-caps').checked, number: el('pg-number').checked });
    show(true);
  }
  function show(on) { var i = document.querySelector('#modal-form [name=password]'); i.type = on ? 'text' : 'password'; i.classList.toggle('mono', on); }
  ['input', 'change'].forEach(function (t) { document.addEventListener(t, function (e) { if (e.target.closest && e.target.closest('#pw-gen')) regenerate(); }); });

  P.otpField = function (p, value) {
    return '<label class="field"><span>One-time password key</span><input type="text" name="otp" class="mono" autocomplete="off" spellcheck="false" placeholder="' + (p.hasOtp ? 'Leave blank to keep the current one' : 'The setup key or otpauth:// address, optional') + '" value="' + esc(value || '') + '"></label>' +
      (p.hasOtp ? '<label class="check"><input type="checkbox" name="otpRemove">Remove the one-time password</label>' : '');
  };

  /* ---------- what is on screen, and until when ---------- */
  var until = {}, codes = {}, links = {};
  /* The shown value lives in app-api-c.js; it hands over these two. */
  P.revealed = function (id) { until[id] = Date.now() + HIDE_AFTER * 1000; };
  setInterval(function () {
    var now = Date.now(), changed = false;
    Object.keys(until).forEach(function (id) {
      if (!UI.reveal[id]) { delete until[id]; return; }
      var left = Math.ceil((until[id] - now) / 1000), out = el('hide-' + id);
      if (left <= 0) { delete until[id]; UI.reveal[id] = false; A.forgetPassword(id); changed = true; } else if (out) out.textContent = left;
    });
    Object.keys(codes).forEach(function (id) {
      var c = codes[id], out = el('otp-left-' + id);
      if (now >= c.stop || !out) { delete codes[id]; changed = changed || !!out; return; }
      var left = Math.ceil((c.next - now) / 1000);
      if (left <= 0) { if (!c.busy) { c.busy = true; code(id, c.stop); } } else out.textContent = left;
    });
    if (changed) A.render();
  }, 500);
  function code(id, stop) {
    Api.try(Api.get('/api/passwords/' + enc(id) + '/otp'), null).then(function (r) {
      if (!r) { delete codes[id]; return; }
      codes[id] = { code: r.code, next: Date.now() + r.expiresIn * 1000, stop: stop || Date.now() + 120000 }; A.render();
    });
  }
  function spaced(c) { return c.length === 6 ? c.slice(0, 3) + ' ' + c.slice(3) : c; }

  /* ---------- the record page ---------- */
  function row(l, v) { return '<div class="fields__row fields__row--full" style="grid-template-columns:minmax(120px,30%) minmax(0,1fr)"><dt>' + l + '</dt><dd>' + v + '</dd></div>'; }
  /* Rows below the password, called by V.password. */
  P.rows = function (p) {
    var id = p.id, c = codes[id], out = '';
    if (UI.reveal[id]) out += row('', '<span class="small muted">Hides in <span id="hide-' + esc(id) + '">' + HIDE_AFTER + '</span> seconds</span> ' + H.btn('Easy read', 'pw-easy', 'data-id="' + esc(id) + '"', 'eye', 'btn--ghost'));
    if (p.hasPassword) out += row('Last changed', p.passwordChanged ? A.date(p.passwordChanged) + ' <span class="muted">· ' + A.ago(p.passwordChanged) + '</span>' : '<span class="muted">Not known</span>');
    if (p.hasOtp) out += row('One-time password', c ? '<span class="secret"><span class="mono" style="font-size:22px">' + esc(spaced(c.code)) + '</span><button type="button" class="btn btn--ghost btn--icon" data-act="copy" data-text="' + esc(c.code) + '" aria-label="Copy code">' + icon('copy', 'icon--sm') + '</button></span><p class="small muted">New code in <span id="otp-left-' + esc(id) + '">' + Math.max(1, Math.ceil((c.next - Date.now()) / 1000)) + '</span> seconds</p>' : H.btn('Show code', 'otp-show', 'data-id="' + esc(id) + '"', 'clock'));
    return out;
  };
  var LABEL = { username: 'Username', password: 'Password', url: 'URL', notes: 'Notes', otp: 'One-time code' };
  P.panel = function (p) {
    if (A.db.settings.sharing === false) return '';
    var list = links[p.id]; if (!list) { load(p.id); list = []; }
    var section = function (kind, title, empty, button) {
      var mine = list.filter(function (l) { return l.kind === kind; });
      return H.group('links-' + kind, title, mine.length, mine.length ? '<ul class="rows">' + mine.map(function (l) {
        var over = new Date(l.expires) <= new Date();
        return '<li><div>' + icon(l.received ? 'check' : 'send', 'icon--sm') + '<span class="grow"><span>' + (l.received ? '<strong>A login was sent in</strong>' : esc(l.fields.map(function (f) { return LABEL[f]; }).join(', '))) + '</span><span class="s">by ' + esc(l.by) + ' · ' + (over ? 'expired ' : 'expires ') + A.date(l.expires, true) + (kind === 'share' ? ' · opened ' + l.uses + (l.uses === 1 ? ' time' : ' times') + (l.once && l.uses ? ', used up' : '') : '') + '</span></span>' +
          (l.received ? H.btn('Review', 'link-review', 'data-id="' + esc(p.id) + '" data-key="' + esc(l.id) + '"', 'eye', 'btn--primary') : '') +
          '<button type="button" class="btn btn--ghost btn--icon btn--danger" data-act="link-del" data-id="' + esc(p.id) + '" data-key="' + esc(l.id) + '" aria-label="Delete link">' + icon('trash', 'icon--sm') + '</button></div></li>';
      }).join('') + '</ul>' : '<p class="muted">' + empty + '</p>', H.btn(button, 'link-new', 'data-id="' + esc(p.id) + '" data-kind="' + kind + '"', 'plus', 'btn--ghost'));
    };
    return '<div class="measure" style="margin-top:16px">' + section('share', 'Share password via link', 'Let someone without an account see parts of this login once.', 'Share') +
      (p.synced && !p.synced.writable ? '' : section('request', 'Request password via link', 'Ask someone without an account to send you this login.', 'Request')) + '</div>';
  };
  function load(id) {
    links[id] = [];
    Api.get('/api/passwords/' + enc(id) + '/links').then(function (r) { links[id] = r.items; if (r.items.length) A.render(); }, function () {});
  }
  function linkForm(p, kind) {
    var share = kind === 'share', fields = share ? ['username', 'password', 'url', 'notes', 'otp'].filter(function (f) { return f === 'otp' ? p.hasOtp : f === 'password' ? p.hasPassword : p[f]; }) : ['username', 'password', 'url', 'notes', 'otp'];
    if (!fields.length) { A.toast('This record has nothing to share yet'); return; }
    var on = { username: 1, password: 1 };
    A.modal({ title: share ? 'Share ' + p.name : 'Request ' + p.name, submit: 'Create link',
      body: '<div class="field"><span>' + (share ? 'Show' : 'Ask for') + '</span>' + fields.map(function (f) { return '<label class="check"><input type="checkbox" name="f_' + f + '"' + (on[f] ? ' checked' : '') + '>' + (f === 'otp' && !share ? 'One-time password key' : LABEL[f]) + '</label>'; }).join('') + '</div>' +
        A.field('Expires in', 'hours', '24', { type: 'select', options: [['0.5', '30 minutes'], ['1', '1 hour'], ['4', '4 hours'], ['8', '8 hours'], ['24', '24 hours'], ['72', '3 days'], ['168', '1 week'], ['720', '30 days']] }) +
        A.field('Message', 'message', '', { type: 'textarea' }) + (share ? '<label class="check"><input type="checkbox" name="once" checked>Stop working after it was opened once</label>' : '') +
        '<p class="note">Anyone who has the link can use it, so send it only to the person it is for.' + (share ? '' : ' What they send waits here until you accept it.') + '</p>',
      onSubmit: function (d) {
        var body = { kind: kind, fields: fields.filter(function (f) { return d['f_' + f]; }), hours: +d.hours, message: d.message.trim(), once: share ? d.once : true };
        if (!body.fields.length) { A.toast('Choose at least one field'); return false; }
        Api.try(Api.post('/api/passwords/' + enc(p.id) + '/links', body), null).then(function (r) {
          if (!r) return;
          var url = A.address() + r.path;
          links[p.id] = [r].concat(links[p.id] || []); A.closeModal(); A.render();
          A.modal({ title: 'Link created', cancel: 'Done', body: '<p>Copy the link now. Atlas cannot show it again.</p><p class="mono" style="overflow-wrap:anywhere;margin:12px 0">' + esc(url) + '</p><button type="button" class="btn btn--primary" data-act="copy" data-text="' + esc(url) + '">' + icon('copy', 'icon--sm') + 'Copy link</button>' + A.addressNote() });
        });
        return false;
      } });
  }
  function easyRead(value) {
    var kind = function (c) { return /[0-9]/.test(c) ? 'digit' : /[a-z]/i.test(c) ? (c === c.toUpperCase() ? 'capital' : 'letter') : c === ' ' ? 'space' : 'symbol'; };
    A.modal({ title: 'Easy read', cancel: 'Close', body: '<div class="easy">' + Array.from(value).map(function (c, i) { var k = kind(c); return '<span class="easy__c easy__c--' + k + '"><strong class="mono">' + (c === ' ' ? '␣' : esc(c)) + '</strong><small>' + (i + 1) + ' · ' + k + '</small></span>'; }).join('') + '</div>' });
  }

  var prevClick = A.extraClick;
  A.extraClick = function (act, node, e) {
    var id = node.getAttribute('data-id'), p = id && A.find(A.db.passwords, id), key = node.getAttribute('data-key');
    switch (act) {
      case 'pg-show': show(document.querySelector('#modal-form [name=password]').type === 'password'); break;
      case 'pg-open': el('pw-gen').hidden = false; regenerate(); break;
      case 'otp-show': code(id); break;
      case 'pw-easy': easyRead(A.revealedPassword(id)); break;
      case 'link-new': if (p) linkForm(p, node.getAttribute('data-kind')); break;
      case 'link-del':
        A.confirm('Delete link', 'Delete this link? It stops working at once, and anything received through it is lost.', 'Delete', function () {
          Api.try(Api.del('/api/passwords/' + enc(id) + '/links/' + enc(key)), 'Link deleted').then(function (r) { if (r) { links[id] = links[id].filter(function (l) { return l.id !== key; }); A.render(); } });
        });
        break;
      case 'link-review':
        Api.try(Api.get('/api/passwords/' + enc(id) + '/links/' + enc(key) + '/submission'), null).then(function (r) {
          if (r && p) A.passwordForm(p, p.company, r, function () { Api.del('/api/passwords/' + enc(id) + '/links/' + enc(key)).then(function () { load(id); p.received = false; A.render(); }, function () {}); });
        });
        break;
      default: return prevClick && prevClick(act, node, e);
    }
  };
  /* Leaving a record forgets its links, so coming back shows what happened meanwhile. */
  window.addEventListener('hashchange', function () { links = {}; codes = {}; });
})();
