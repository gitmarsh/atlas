/* Values from the documentation: choosing where one comes from, the parameters of scripts and prompts, and filling them
   in for a client. A record keeps only where a value is; the server looks it up when somebody uses it. Server only. */
(function () {
  'use strict';
  var A = window.App, C = A.code, H = A.h, W = A.words, UI = A.ui, esc = A.esc, icon = A.icon, btn = H.btn, D = document, many = C.many;
  var FROM = [['', 'Typed in when it is used'], ['text', 'Always the same text'], ['client', W('The client')], ['asset', 'An asset'], ['password', 'A password'], ['network', 'A network']];
  var CLIENT = [['name', 'Name'], ['nickname', 'Nickname'], ['id_number', 'ID number'], ['address', 'Address'], ['address2', 'Address line 2'], ['city', 'City'], ['state', 'State'], ['zip', 'ZIP'], ['country', 'Country'], ['phone', 'Phone'], ['fax', 'Fax'], ['website', 'Website']];
  var PART = [['password', 'Password'], ['username', 'User name'], ['url', 'Address'], ['otp', 'One-time code']], NET = [['cidr', 'Range'], ['name', 'Name'], ['vlan', 'VLAN'], ['description', 'Description']];
  var TYPES = [['text', 'Text'], ['number', 'Number'], ['switch', 'Yes or no'], ['choice', 'One of several'], ['secret', 'Secret'], ['login', 'Login (user name and password)']];
  function said(list, k) { var x = list.filter(function (l) { return l[0] === k; })[0]; return x ? x[1] : ''; }
  function rows(kind) { return A.db[{ password: 'passwords', asset: 'assets', network: 'networks' }[kind]] || []; }
  function place(r) { var c = A.company(r.company); return r.name + ' · ' + (c ? c.name : ''); }

  /* ================= where a value comes from ================= */
  A.sourceText = function (s) {
    if (!s) return '';
    if (s.from === 'text') return '“' + (s.text.length > 40 ? s.text.slice(0, 40) + '…' : s.text) + '”';
    if (s.from === 'client') return W('Client') + ' · ' + said(CLIENT, s.field);
    var r = s.id && A.find(rows(s.from), s.id), what = s.from === 'password' ? said(PART, s.part) : s.from === 'network' ? said(NET, s.field) : s.field || 'Name', l = s.layout && A.layout(s.layout);
    return (r ? r.name : s.id ? 'not found' : s.name || (s.from === 'asset' ? 'the ' + (l ? A.singular(l).toLowerCase() : 'asset') : 'the ' + s.from)) + ' · ' + what;
  };
  /* o: { company: the client it is for or '', only: kinds of sources, guard: a secret may not be typed, blank: words for none } */
  function select(part, options, cur) { return '<select data-src="' + part + '"' + (part === 'from' || part === 'layout' ? ' data-act="src-again"' : '') + '>' + options.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === (cur || '') ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>'; }
  function wrap(label, ctl) { return '<label class="field"><span>' + esc(label) + '</span>' + ctl + '</label>'; }
  var lists = 0;
  function record(kind, s, o, some) {
    var own = {}, far = {}, id = 'src-' + (++lists), r = s.id && A.find(rows(kind), s.id);
    (some || rows(kind)).forEach(function (x) { if (o.company && x.company === o.company) own[x.name] = 1; else { if (!o.company) own[x.name] = 1; far[place(x)] = 1; } });
    var names = (o.pinned ? [] : Object.keys(own).sort()).concat(Object.keys(far).sort()).slice(0, 1500);
    return '<input type="text" data-src="name" list="' + id + '" autocomplete="off" placeholder="' + (o.pinned ? 'Choose' : kind === 'asset' ? 'The only one there is' : 'Its name') + '" value="' + esc(r ? (o.company && r.company === o.company ? r.name : place(r)) : s.name || '') + '"><datalist id="' + id + '">' + names.map(function (n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist>';
  }
  function inner(s, o) {
    var kinds = FROM.filter(function (f) { return (!o.only || !f[0] || o.only.indexOf(f[0]) >= 0) && !(o.guard && f[0] === 'text'); }).map(function (f) { return f[0] ? f : ['', o.blank || f[1]]; }), h = wrap('Where it comes from', select('from', kinds, s ? s.from : ''));
    if (!s) return h;
    if (s.from === 'text') return h + wrap('Text', '<input type="text" data-src="text" value="' + esc(s.text || '') + '">');
    if (s.from === 'client') return h + wrap('Which part', select('field', CLIENT, s.field));
    if (s.from === 'password') h += wrap('Password', record('password', s, o)) + wrap('Which part', select('part', o.guard ? PART.filter(function (p) { return p[0] === 'password' || p[0] === 'otp'; }) : PART, s.part || 'password'));
    if (s.from === 'network') h += wrap('Network', record('network', s, o)) + wrap('Which part', select('field', NET, s.field || 'cidr'));
    if (s.from === 'asset') {
      var r = s.id && A.asset(s.id), lay = s.layout || (r && r.layout) || '', l = A.layout(lay), fields = l ? l.fields.map(function (f) { return f.label; }) : [];
      h += wrap('Kind of asset', select('layout', [['', 'Any']].concat(A.db.layouts.map(function (x) { return [x.id, x.name]; })), lay)) + wrap('Asset', record('asset', s, o, A.db.assets.filter(function (a) { return !lay || a.layout === lay; }))) +
        (l ? wrap('Field', select('field', [['', 'Its name']].concat(fields.map(function (f) { return [f, f]; })), s.field)) : wrap('Field', '<input type="text" data-src="field" placeholder="Its name" value="' + esc(s.field || '') + '">'));
    }
    return h + (o.pinned ? '' : '<p class="small muted src__note">' + W(o.company ? 'Records of other clients are listed with the name of the client.' : 'A name alone is looked up at whichever client this is used for. With the name of a client behind it, it is always that one.') + '</p>');
  }
  var opts = {};
  function box(key, s, o) { opts[key] = o; return '<div class="src" data-key="' + esc(key) + '">' + inner(s, o) + '</div>'; }
  function read(el) {
    var v = function (p) { var x = el.querySelector('[data-src="' + p + '"]'); return x ? x.value.trim() : ''; }, from = v('from'), o = opts[el.getAttribute('data-key')], out = { from: from };
    if (!from) return null;
    if (from === 'text') { out.text = el.querySelector('[data-src="text"]') ? el.querySelector('[data-src="text"]').value : ''; return out; }
    if (from === 'client') { out.field = v('field') || 'name'; return out; }
    var text = v('name'), hit = rows(from).filter(function (r) { return place(r) === text; }), own = o.company ? rows(from).filter(function (r) { return r.company === o.company && r.name === text; }) : [];
    if (hit.length === 1) out.id = hit[0].id; else if (own.length === 1) out.id = own[0].id; else if (text) out.name = text;
    if (from === 'password') out.part = v('part') || 'password'; else { out.field = v('field') || (from === 'network' ? 'cidr' : ''); if (from === 'asset' && v('layout')) out.layout = v('layout'); }
    return out;
  }
  A.sourceBox = box; A.sourceRead = function (key) { var el = D.querySelector('.src[data-key="' + key + '"]'); return el ? read(el) : null; };

  /* ================= parameters ================= */
  /* What the text itself says it needs: param() in PowerShell, argparse in Python, ${NAME:?} in Bash, and {{Name}} anywhere. */
  function blanks(text) { var out = [], re = /\{\{\s*([A-Za-z_][\w-]*)\s*\}\}/g, m; while ((m = re.exec(text))) if (!out.some(function (n) { return n.toLowerCase() === m[1].toLowerCase(); })) out.push(m[1]); return out; }
  var HUSH = /pass(word|wd)?$|pwd$|secret$|token$|api_?key$|credential/i;
  A.detectParams = function (text, syntax) {
    var out = [], add = function (p) { if (!/^[A-Za-z_][\w-]{0,79}$/.test(p.name) || out.some(function (x) { return x.name.toLowerCase() === p.name.toLowerCase(); })) return; if (!p.type || p.type === 'text') p.type = HUSH.test(p.name) ? 'secret' : 'text'; out.push(p); }, m, re;
    if (syntax === 'powershell') {
      var code = text.replace(/<#[\s\S]*?#>/g, function (x) { return x.replace(/[^\n]/g, ' '); }).replace(/(^|[\s,(])#.*/g, '$1'), at = /(^|\s)param\s*\(/i.exec(code), fn = /(^|\n)\s*(function|filter)\s/i.exec(code);
      if (at && (!fn || at.index < fn.index)) {
        var i = at.index + at[0].length, depth = 0, quote = '', part = '', parts = [];
        for (; i < code.length; i++) {
          var ch = code[i];
          if (quote) { if (ch === quote) quote = ''; } else if (ch === '"' || ch === "'") quote = ch; else if ('([{'.indexOf(ch) >= 0) depth++; else if (')]}'.indexOf(ch) >= 0) { if (!depth) break; depth--; } else if (ch === ',' && !depth) { parts.push(part); part = ''; continue; }
          part += ch;
        }
        parts.concat(part).forEach(function (p) {
          var name = /^([\s\S]*?)\$(\w+)\s*(?:=\s*([\s\S]*))?$/.exec(p.replace(/\[[A-Za-z]+\([\s\S]*?\)\]/g, '').trim()); if (!name) return;
          var type = (/\[([\w.]+)(?:\[\])?\]\s*$/.exec(name[1].trim()) || [])[1] || '', set = /ValidateSet\s*\(([^)]*)\)/i.exec(p), def = (name[3] || '').trim(), text_ = /^(["'])([^"'$`]*)\1$/.exec(def) || /^()(-?\d+)$/.exec(def), choices = set ? (set[1].match(/(["'])(.*?)\1/g) || []).map(function (x) { return x.slice(1, -1); }) : [];
          add({ name: name[2], type: choices.length ? 'choice' : /^(switch|bool(ean)?)$/i.test(type) ? 'switch' : /^(u?int(16|32|64)?|long|double|decimal)$/i.test(type) ? 'number' : /securestring$/i.test(type) ? 'secret' : /pscredential$/i.test(type) ? 'login' : 'text', options: choices, required: /Mandatory(?!\s*=\s*\$false)/i.test(p), source: text_ && text_[2] !== '' ? { from: 'text', text: text_[2] } : null });
        });
      }
    }
    if (syntax === 'python') { re = /add_argument\(([^\n]*?)\)\s*(?:$|#|\n)/gm; while ((m = re.exec(text))) { var n = /["']--([\w-]+)["']/.exec(m[1]); if (n) add({ name: n[1], type: /store_true/.test(m[1]) ? 'switch' : /type\s*=\s*(int|float)/.test(m[1]) ? 'number' : 'text', required: /required\s*=\s*True/.test(m[1]) }); } }
    if (syntax === 'bash') { re = /\$\{([A-Za-z_]\w*):\?/g; while ((m = re.exec(text))) add({ name: m[1], required: true }); }
    blanks(text).forEach(function (b) { add({ name: b, required: true }); });
    return out.map(function (p) { p.options = p.options || []; p.label = ''; p.source = p.type === 'secret' || p.type === 'login' ? null : p.source || null; p.required = !!p.required; return p; });
  };
  function newOnes(s) { var have = s.params.map(function (p) { return p.name.toLowerCase(); }); return A.detectParams(C.w(s).body, C.syntax(s)).filter(function (p) { return have.indexOf(p.name.toLowerCase()) < 0; }); }
  function word(s) { return s.kind ? 'Blanks' : 'Parameters'; }
  A.paramStrip = function (s) {
    var more = newOnes(s), chip = function (p, i) {
      var from = A.sourceText(p.source), type = p.type === 'secret' || p.type === 'login' || (p.source && p.source.from === 'password') ? 'lock' : p.source && p.source.from !== 'text' ? 'sync' : 'edit';
      return '<button type="button" class="param" data-act="par-edit" ' + C.R(s) + ' data-key="' + i + '">' + icon(type, 'icon--sm') + '<span><strong>' + esc(p.name) + '</strong>' + (p.required ? '<span class="param__must" title="Required">*<span class="sr-only"> required</span></span>' : '') + '<span class="sub">' + esc(from || 'Typed in when it is used') + '</span></span></button>';
    };
    return '<section class="params" aria-label="' + word(s) + '"><h2>' + word(s) + '</h2><div class="params__list">' + s.params.map(chip).join('') +
      (s.params.length ? '' : '<p class="muted small">' + (s.kind ? 'Words that change from use to use, like {{Client}} in the text.' : 'What the script needs to know: typed in, or taken from the documentation and Passwords.') + '</p>') + '</div><span class="btn-group">' +
      (more.length ? btn('Take over ' + many(more.length, s.kind ? 'blank' : 'parameter', s.kind ? 'blanks' : 'parameters') + ' from the text', 'par-take', C.R(s) + ' title="' + esc(more.map(function (p) { return p.name; }).join(', ')) + '"', 'plus') : '') + btn('Add', 'par-new', C.R(s), 'plus') + '</span></section>';
  };
  function saveParams(s, params, words) {
    return Api.try(Api.put(C.url(s), { params: params }), words).then(function (r) { if (!r) return null; C.put(r); var k = C.work(r.id); if (k) k.was = r.updated; A.closeModal(); A.render(); return r; });
  }
  function paramForm(s, i) {
    var n = i == null, p = n ? { type: 'text', options: [], source: null } : s.params[i], guard = function (t) { return t === 'secret' || t === 'login'; }, text = C.on() === s.id;
    var types = s.kind ? TYPES.filter(function (t) { return !guard(t[0]); }) : TYPES;
    A.modal({ cols: 2, title: n ? 'New ' + (s.kind ? 'blank' : 'parameter') : p.name, submit: n ? 'Add' : 'Save', extra: n ? null : { label: 'Delete', run: function () { saveParams(s, s.params.filter(function (x, j) { return j !== i; }), 'Deleted ' + p.name); } },
      body: A.field('Name in the ' + (s.kind ? 'text' : 'script'), 'name', p.name, { required: true }) + A.field('What it is, for people', 'label', p.label) + '<label class="field"><span>Kind</span><select name="type" data-act="par-type">' + types.map(function (t) { return '<option value="' + t[0] + '"' + (t[0] === p.type ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('') + '</select></label>' +
        '<label class="field" id="par-options"' + (p.type === 'choice' ? '' : ' hidden') + '><span>Choices, separated by commas</span><input type="text" name="options" value="' + esc(p.options.join(', ')) + '"></label>' + box('par', p.source, { company: s.company, guard: guard(p.type), only: s.kind ? ['text', 'client', 'asset', 'network'] : null }) +
        '<label class="check"><input type="checkbox" name="required"' + (p.required ? ' checked' : '') + '>Required</label>' + (n && text ? '<label class="check"><input type="checkbox" name="insert" checked>Put {{Name}} where the cursor is</label>' : '') +
        '<p class="note">' + (s.kind ? '{{Name}} in the text stands for the value.' : '{{Name}} in the script stands for the value, with the quotes it needs. A parameter that is not in the text goes on the command line.') + '</p>',
      onSubmit: function (v) {
        var name = v.name.trim(), out = { name: name, label: v.label.trim(), type: v.type, required: v.required, options: v.type === 'choice' ? v.options.split(',').map(function (o) { return o.trim(); }).filter(Boolean) : [], source: A.sourceRead('par') };
        if (!/^[A-Za-z_][\w-]{0,79}$/.test(name)) { A.showErrors({ details: { name: 'Letters, digits, - and _ only, starting with a letter' } }); return false; }
        if (v.type === 'choice' && !out.options.length) { A.showErrors({ details: { options: 'Enter at least one choice' } }); return false; }
        saveParams(s, n ? s.params.concat(out) : s.params.map(function (x, j) { return j === i ? out : x; }), n ? 'Added ' + name : 'Saved').then(function (r) { if (r && v.insert && C.on() === s.id) C.insert('{{' + name + '}}'); });
        return false;
      } });
  }

  /* ================= filling in ================= */
  var F = null, asked = 0;
  function typed(p) { return !p.source || p.source.from === 'text'; }
  function control(p) {
    var v = p.source && p.source.from === 'text' ? p.source.text : '', a = 'data-act="fill-text" data-key="' + esc(p.name) + '" aria-label="' + esc(p.label || p.name) + '"';
    if (p.type === 'switch') return '<label class="check"><input type="checkbox" ' + a + (/^(true|yes|on|1)$/i.test(v) ? ' checked' : '') + '>Yes</label>';
    if (p.type === 'choice') return '<select class="input" ' + a + '><option value="">Choose</option>' + p.options.map(function (o) { return '<option' + (o === v ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') + '</select>';
    return '<input class="input" type="' + (p.type === 'secret' ? 'password' : 'text') + '" autocomplete="' + (p.type === 'secret' ? 'new-password' : 'off') + '" ' + a + ' value="' + esc(v) + '">';
  }
  function rowHtml(p) {
    var open = F.open[p.name], other = p.type !== 'switch' && p.type !== 'choice', body = open ? box('fill-' + p.name, p.source, { company: F.cid, guard: false, only: F.s.kind ? ['text', 'client', 'asset', 'network'] : p.type === 'login' ? ['password'] : null, blank: 'Typed in here' }) + btn('Take it', 'fill-take', 'data-key="' + esc(p.name) + '"', 'check', 'btn--sm') : typed(p) && p.type !== 'login' ? control(p) : '';
    return '<li class="fill" data-name="' + esc(p.name) + '"><div class="fill__name"><strong>' + esc(p.label || p.name) + '</strong>' + (p.required ? '<span class="param__must" title="Required">*<span class="sr-only"> required</span></span>' : '') + (p.label ? '<span class="sub mono">' + esc(p.name) + '</span>' : '') + '</div><div class="fill__value">' + body + '<p class="fill__says" role="status"></p></div>' +
      (other && !open ? btn(typed(p) && p.type !== 'login' ? 'From Atlas' : 'Change', 'fill-open', 'data-key="' + esc(p.name) + '"', '', 'btn--sm btn--ghost') : '<span></span>') + '</li>';
  }
  function says(p) {
    var there = p.read ? '<span class="muted">' + icon(p.secret ? 'alert' : 'lock', 'icon--sm') + ' ' + esc(p.read) + '</span> ' : '';
    if (p.error) return '<span class="' + (p.error === 'Still missing' ? 'muted' : 'warn') + '">' + esc(p.error) + '</span>';
    return typed(p) || !p.from ? '' : there + (there ? '<span class="muted">· ' + esc(p.from) + '</span>' : (p.secret ? icon('lock', 'icon--sm') + ' ' : '<span class="mono">' + esc(p.shown) + '</span> ') + '<span class="muted">' + esc(p.from) + '</span>');
  }
  function drawFill(all) {
    var r = F.res, list = D.getElementById('fill-list'); if (!list || !r) return;
    if (all) list.innerHTML = r.values.map(rowHtml).join('') || '<li class="muted">It needs nothing. It works as it is.</li>';
    r.values.forEach(function (p) { var li = [].filter.call(list.children, function (x) { return x.getAttribute('data-name') === p.name; })[0]; if (li) li.querySelector('.fill__says').innerHTML = says(p); });
    var after = r.problems.map(function (p) { return (p.line ? 'Line ' + p.line + ', ' : '') + (p.name ? '{{' + p.name + '}}: ' : '') + p.what; }).concat(r.open.filter(function (n) { return !r.values.some(function (v) { return v.name === n && v.error; }); }).map(function (n) { return '{{' + n + '}} is still empty'; }));
    D.getElementById('fill-out').innerHTML = (after.length ? '<div class="banner banner--warn">' + icon('alert') + '<div class="grow">' + after.map(esc).join('<br>') + '</div></div>' : '') +
      (r.command && !F.s.kind ? '<h3>Command</h3><pre class="fill__pre">' + C.colour(r.command, C.syntax(F.s)) + '</pre>' : '') + '<h3>' + (F.s.kind ? 'Prompt' : 'Script') + '</h3><pre class="fill__pre fill__pre--long">' + C.colour(r.body, C.syntax(F.s)) + '</pre>';
    var bare = !F.s.kind && r.command && r.values.some(function (v) { return r.command.indexOf(v.name) >= 0 || C.syntax(F.s) === 'batch'; });
    D.getElementById('fill-do').innerHTML = (bare ? btn('Copy the command', 'fill-go', 'data-key="command"' + (r.ready ? '' : ' disabled'), 'copy') : '') + btn(F.s.kind ? 'Copy the prompt' : 'Copy the script', 'fill-go', 'data-key="body"' + (r.ready ? '' : ' disabled'), 'copy', 'btn--primary') + (F.s.kind ? '' : btn('Download', 'fill-go', 'data-key="file"' + (r.ready ? '' : ' disabled'), 'download')) +
      (r.secrets ? '<p class="small muted">' + icon('lock', 'icon--sm') + ' What you copy or download holds ' + many(r.secrets, 'secret', 'secrets') + ' in plain text. Using ' + (r.secrets === 1 ? 'it' : 'them') + ' is written to the activity log.</p>' : '');
  }
  /* Whether it can be made to read its secrets in NinjaOne. */
  function ninja(s) { return !s.kind && /^(powershell|bash)$/.test(s.language) && (A.db.integrations || []).some(function (i) { return i.provider === 'ninjaone'; }); }
  function askFill(all, reveal) {
    var n = ++asked, f = F;
    return Api.post(C.url(f.s) + '/fill', { companyId: f.cid || null, values: f.values, reveal: !!reveal, ninja: !!(UI.fillNinja && ninja(f.s)) }).then(function (r) { if (reveal) return r; if (n === asked && F === f) { f.res = r; drawFill(all); } return r; }, function (e) { if (!e.ended) A.toast(Api.words(e), true); return null; });
  }
  A.fillIn = function (s) {
    var clients = A.db.companies.filter(function (c) { return !c.archived; }), last = UI.fillFor && A.company(UI.fillFor) ? UI.fillFor : '';
    F = { s: s, cid: s.company || last, values: {}, open: {}, res: null };
    A.modal({ title: (s.kind ? 'Use “' : 'Fill in “') + s.name + '”', wide: true, cancel: 'Close', body: (C.dirty(s.id) ? '<div class="banner banner--warn">' + icon('alert') + '<div class="grow">Your unsaved changes are not in it. ' + btn('Save them', 'fill-save', '', 'check', 'btn--sm') + '</div></div>' : '') +
      (s.company ? '' : '<label class="field"><span>' + W('For which client') + '</span><select data-act="fill-client"><option value="">' + W('No client') + '</option>' + clients.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === F.cid ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select></label>') +
      (ninja(s) ? '<label class="check" style="margin-bottom:12px"><input type="checkbox" data-act="fill-ninja"' + (UI.fillNinja ? ' checked' : '') + '><span>It runs in NinjaOne<span class="small muted" style="display:block">Secrets that are a custom field there are read when it runs, and are not in the script.</span></span></label>' : '') +
      '<ul class="fills" id="fill-list"><li class="muted">Looking it up…</li></ul><div class="btn-group fill__do" id="fill-do"></div><div id="fill-out"></div>' });
    askFill(true);
  };
  function use(what) {
    var f = F, ready = askFill(false, true);
    var done = function (r) { if (!r) return; A.toast(what === 'file' ? 'Downloaded' : 'Copied'); if (r.secrets) A.loadRemote().then(function () { A.render(); }); };
    if (what === 'file') { ready.then(function (r) { if (!r) return; var ps = f.s.language === 'powershell', crlf = ps || f.s.language === 'batch'; save(r.file, (ps ? '\uFEFF' : '') + (crlf ? r.body.replace(/\n/g, '\r\n') : r.body)); done(r); }); return; }
    A.copyLater(ready.then(function (r) { return r ? r[what] : null; })).then(function (ok) { if (ok) ready.then(done); });
  }
  function save(name, text) { var a = D.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' })); a.download = name; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000); }
  A.saveFile = save;
  /* To the clipboard once the server has answered. Safari wants to be told of the text while the click is still fresh. */
  A.copyLater = function (promise) {
    var no = function () { A.toast('The browser did not allow copying. It needs an https address', true); return false; };
    if (!navigator.clipboard) return Promise.resolve(no());
    if (window.ClipboardItem && navigator.clipboard.write) return navigator.clipboard.write([new ClipboardItem({ 'text/plain': promise.then(function (t) { if (t == null) throw new Error('nothing'); return new Blob([t], { type: 'text/plain' }); }) })]).then(function () { return true; }, function () { return promise.then(function (t) { return t == null ? false : navigator.clipboard.writeText(t).then(function () { return true; }, no); }); });
    return promise.then(function (t) { return t == null ? false : navigator.clipboard.writeText(t).then(function () { return true; }, no); });
  };

  /* ================= files dropped or chosen ================= */
  /* Everything in it, folders included, as [{ path, file }]. */
  function walk(entry, path) {
    if (entry.isFile) return new Promise(function (ok) { entry.file(function (f) { ok([{ path: path + entry.name, file: f }]); }, function () { ok([]); }); });
    if (/^(\.git|node_modules)$/.test(entry.name)) return Promise.resolve([]);
    var reader = entry.createReader(), all = [];
    return new Promise(function (ok) { (function more() { reader.readEntries(function (l) { if (!l.length) return ok(all); all = all.concat([].slice.call(l)); more(); }, function () { ok(all); }); })(); }).then(function (l) { return Promise.all(l.map(function (e) { return walk(e, path + entry.name + '/'); })); }).then(function (l) { return [].concat.apply([], l); });
  }
  var taker = null;
  A.dropBox = function (id, words, take, folders) {
    taker = take;
    return '<div class="drop" id="' + id + '"><p>' + words + '</p><span class="btn-group"><label class="btn">' + icon('upload', 'icon--sm') + 'Choose files<input type="file" multiple class="sr-only" data-act="drop-files"></label>' + (folders ? '<label class="btn">' + icon('folder', 'icon--sm') + 'Choose a folder<input type="file" webkitdirectory class="sr-only" data-act="drop-files"></label>' : '') + '</span></div>';
  };
  function files(list) { return [].map.call(list, function (f) { return { path: f.webkitRelativePath || f.name, file: f }; }); }
  D.addEventListener('dragover', function (e) { var z = e.target.closest && e.target.closest('.drop'); if (z) { e.preventDefault(); z.classList.add('is-drop'); } });
  D.addEventListener('dragleave', function (e) { var z = e.target.closest && e.target.closest('.drop'); if (z && !z.contains(e.relatedTarget)) z.classList.remove('is-drop'); });
  D.addEventListener('drop', function (e) {
    var z = e.target.closest && e.target.closest('.drop'); if (!z) return;
    e.preventDefault(); z.classList.remove('is-drop');
    var entries = [].map.call(e.dataTransfer.items || [], function (i) { return i.webkitGetAsEntry && i.webkitGetAsEntry(); }).filter(Boolean);
    (entries.length ? Promise.all(entries.map(function (x) { return walk(x, ''); })).then(function (l) { return [].concat.apply([], l); }) : Promise.resolve(files(e.dataTransfer.files))).then(function (l) { if (l.length && taker) taker(l); });
  });

  /* ================= hooks ================= */
  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    var key = el.getAttribute('data-key'), s = !act.indexOf('par-') && C.find(el.getAttribute('data-id'));
    switch (act) {
      case 'par-new': paramForm(s, null); return;
      case 'par-edit': paramForm(s, +key); return;
      case 'par-take': var more = newOnes(s); saveParams(s, s.params.concat(more), many(more.length, s.kind ? 'blank' : 'parameter', s.kind ? 'blanks' : 'parameters') + ' taken over. Click one to say where it comes from'); return;
      case 'fill-in': A.fillIn(C.find(el.getAttribute('data-id'))); return;
      case 'fill-open': F.open[key] = true; drawFill(true); var b = D.querySelector('.src[data-key="fill-' + key + '"] select'); if (b) b.focus(); return;
      case 'fill-take': F.values[key] = A.sourceRead('fill-' + key) || { from: 'text', text: '' }; delete F.open[key]; askFill(true); return;
      case 'fill-go': use(key); return;
      case 'fill-save': var note = el.closest('.banner'), saving = C.save(); if (saving) saving.then(function () { if (F && !C.dirty(F.s.id)) { F.s = C.find(F.s.id); note.remove(); askFill(true); } }); return;
    }
    return click0 && click0(act, el, e);
  };
  var change0 = A.extraChange;
  A.extraChange = function (act, el) {
    if (act === 'src-again') {
      var z = el.closest('.src'), s = read(z), part = el.getAttribute('data-src'); if (s && part === 'layout') { s.field = ''; }
      z.innerHTML = inner(s, opts[z.getAttribute('data-key')]); var f = z.querySelector('[data-src="' + part + '"]'); if (f) f.focus(); return;
    }
    if (act === 'par-type') {
      D.getElementById('par-options').hidden = el.value !== 'choice'; var hush = el.value === 'secret' || el.value === 'login', z2 = D.querySelector('.src[data-key="par"]'), now = read(z2); opts.par.guard = hush;
      if (hush && (!now || now.from !== 'password' && now.from !== 'asset')) now = { from: 'password', part: 'password' }; z2.innerHTML = inner(now, opts.par); return;
    }
    if (act === 'fill-ninja') { UI.fillNinja = el.checked; askFill(true); return; }
    if (act === 'fill-client') { F.cid = el.value; UI.fillFor = el.value; F.values = {}; F.open = {}; askFill(true); return; }
    if (act === 'fill-text' && (el.type === 'checkbox' || el.tagName === 'SELECT')) { F.values[el.getAttribute('data-key')] = { from: 'text', text: el.type === 'checkbox' ? String(el.checked) : el.value }; askFill(false); return; }
    if (act === 'drop-files') { var l = files(el.files); el.value = ''; if (l.length && taker) taker(l); return; }
    return change0 && change0(act, el);
  };
  var input0 = A.extraInput, soon = null;
  A.extraInput = function (act, el) {
    if (act !== 'fill-text' || el.type === 'checkbox' || el.tagName === 'SELECT') return input0 && input0(act, el);
    F.values[el.getAttribute('data-key')] = { from: 'text', text: el.value }; clearTimeout(soon); soon = setTimeout(function () { askFill(false); }, 250);
  };
})();
