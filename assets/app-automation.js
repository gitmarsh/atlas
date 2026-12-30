/* Email settings, alerts and workflows, website monitoring, secure notes. Server only. */
(function () {
  'use strict';
  var W = window.App.words, A = window.App, V = A.views, H = A.h, esc = A.esc, icon = A.icon, btn = H.btn, enc = encodeURIComponent;
  var S = { mail: null, rules: null, notes: null, up: {} };
  function reload() { return A.loadRemote().then(function () { A.render(); }); }
  function page(key, title, ic, desc, button, body) { return { nav: 'admin', title: title, html: H.shell('', H.listHead([['Admin', '#/admin'], [title]], ic, title, desc, button) + body) }; }
  function select(name, label, cur, options, attrs) { return '<label class="field"><span>' + label + '</span><select name="' + name + '" ' + (attrs || '') + '>' + options.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(cur) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select></label>'; }
  function password(name, label, has) { return '<label class="field"><span>' + label + '</span><input type="password" name="' + name + '" autocomplete="new-password" placeholder="' + (has ? 'Unchanged if left blank' : '') + '"></label>'; }

  /* ================= Admin > Email ================= */
  function loadMail() { return Api.get('/api/admin/mail').then(function (r) { S.mail = r; A.render(); }, function (e) { A.toast(e.message, true); }); }
  function mailPage() {
    var m = S.mail; if (!m) { loadMail(); return page('email', 'Email', 'c:email', '', '', '<p class="muted">Loading…</p>'); }
    var kind = m.kind === 'smtp' ? 'SMTP: ' + m.host + ':' + m.port : m.kind === 'graph' ? 'Microsoft 365' : 'Off';
    return page('email', 'Email', 'c:email', 'Atlas sends invitations, password resets and alerts.', btn('Configure', 'mail-edit', '', 'gear', 'btn--primary'), '<div class="settings"><section class="card"><div class="line"><span><strong>Sending</strong><br><span class="muted">' + esc(kind) + (m.kind === 'off' ? '' : ' · from ' + esc(m.from)) + '</span></span><span class="pill' + (m.kind === 'off' ? '' : ' pill--ok') + '">' + (m.kind === 'off' ? 'Off' : 'On') + '</span></div>' +
      '<div class="line"><span><strong>Address of Atlas</strong><br><span class="muted">' + (esc(m.publicUrl) || 'Not set. Mails cannot contain links, so invitations and resets stay off') + '</span></span></div>' + (m.kind === 'off' ? '' : '<p style="margin-top:12px">' + btn('Send a test message', 'mail-test', '', 'send') + '</p>') + '</section>' +
      (m.waiting || m.problems.length ? '<section class="card"><h2>Not delivered yet</h2><p class="muted">' + m.waiting + ' waiting. Atlas tries six times over nine hours.</p><ul class="rows">' + m.problems.map(function (p) { return '<li><div>' + icon('alert', 'icon--sm') + '<span class="grow"><span class="t">' + esc(p.subject) + '</span><span class="s">' + esc(p.error) + ' · ' + (p.next ? 'next try ' + A.date(p.next, true) : 'given up') + '</span></span></div></li>'; }).join('') + '</ul></section>' : '') + '</div>');
  }
  function mailFields(m) {
    if (m.kind === 'smtp') return A.field('Mail server', 'host', m.host, { required: true }) + select('security', 'Encryption', m.security, [['starttls', 'STARTTLS (usually port 587)'], ['tls', 'TLS (usually port 465)'], ['none', 'None (only inside your own network)']]) + A.field('Port', 'port', m.port) + A.field('User name', 'user', m.user) + password('password', 'Password', m.hasPassword) + '<label class="check"><input type="checkbox" name="trustCert"' + (m.trustCert ? ' checked' : '') + '>Accept a self-signed certificate</label>';
    if (m.kind === 'graph') return '<p class="note">Register an app in Microsoft Entra with the application permission <strong>Mail.Send</strong> and administrator consent. Limit it to the sender’s mailbox with an application access policy.</p>' + A.field('Tenant ID', 'tenant', m.tenant, { required: true }) + A.field('Client ID', 'clientId', m.clientId, { required: true }) + password('clientSecret', 'Client secret', m.hasClientSecret);
    return '';
  }
  function mailForm() {
    var m = S.mail;
    A.modal({ title: 'Email', body: select('kind', 'Send with', m.kind, [['off', 'Do not send email'], ['smtp', 'A mail server (SMTP)'], ['graph', 'Microsoft 365 (Graph)']], 'data-act="mail-kind"') + A.field('Sender address', 'from', m.from) + A.field('Sender name', 'fromName', m.fromName) + '<div id="mail-more">' + mailFields(m) + '</div>' + A.field('Address people open Atlas with', 'publicUrl', m.publicUrl || location.origin),
      onSubmit: function (d) {
        if (d.port !== undefined) d.port = parseInt(d.port, 10) || 0;
        Api.try(Api.put('/api/admin/mail', d), 'Email settings saved').then(function (r) { if (r) { S.mail = r; A.closeModal(); A.render(); A.adminAgain(); } }); return false;
      } });
  }

  /* ================= Admin > Alerts and Workflows ================= */
  var EVENTS = [['record', 'A record is created or changed'], ['expiration', 'A date comes closer'], ['website', 'A website goes down or comes back'], ['leaked', 'A password turns up in a leak'], ['integration', 'A connection fails'], ['account', 'Somebody signs in, or accounts and settings change']];
  var TYPES = [['company', 'Clients'], ['asset', 'Assets'], ['password', 'Passwords'], ['article', 'Articles'], ['process', 'Processes'], ['website', 'Websites'], ['network', 'Networks'], ['rack', 'Racks'], ['script', 'Scripts'], ['ai', 'AI library']];
  var DONE = [['created', 'Created'], ['updated', 'Changed'], ['deleted', 'Deleted'], ['archived', 'Archived'], ['restored', 'Restored'], ['revealed', 'Password looked at'], ['flagged', 'Flagged'], ['labelled', 'Labelled'], ['commented', 'Commented']];
  var ACCOUNT = [['signed in', 'Signed in'], ['created user', 'User created'], ['invited user', 'User invited'], ['deleted user', 'User deleted'], ['updated user', 'User changed'], ['updated group', 'Group changed'], ['updated settings', 'Settings changed'], ['created api key', 'API key created'], ['refused a single sign-on', 'Single sign-on refused'], ['reset two-factor for', 'Two-factor reset']];
  function word(list, v) { var x = list.filter(function (o) { return o[0] === v; })[0]; return x ? x[1] : v; }
  function names(coll, ids) { return ids.map(function (i) { var x = A.find(A.db[coll], i); return x ? x.name : 'deleted'; }).join(', '); }
  function sayWhen(t) {
    var s = word(EVENTS, t.event);
    if (t.event === 'record' || t.event === 'account') { if (t.types.length || t.actions.length) s = (t.types.length ? t.types.map(function (x) { return word(TYPES, x); }).join(', ') : t.event === 'record' ? 'Any record' : 'Accounts') + ': ' + (t.actions.length ? t.actions.map(function (x) { return word(DONE.concat(ACCOUNT), x).toLowerCase(); }).join(', ') : 'any change'); }
    if (t.event === 'expiration') s = 'Dates ' + t.days.slice().sort(function (a, b) { return b - a; }).join(', ') + ' days ahead';
    if (t.event === 'website' && t.states.length === 1) s = t.states[0] === 'down' ? 'A website goes down' : 'A website comes back';
    if (t.layoutIds.length) s += ' · ' + names('layouts', t.layoutIds); if (t.clientIds.length) s += ' · ' + names('companies', t.clientIds); if (t.words) s += ' · “' + t.words + '”';
    return s;
  }
  function sayDo(a) { return a.do === 'email' ? 'Email to ' + a.to.join(', ') : a.do === 'webhook' ? 'Webhook ' + a.url.replace(/^https?:\/\/([^/]+).*/, '$1') : a.do === 'flag' ? 'Flag: ' + names('flagTypes', [a.flagTypeId]) : a.do === 'label' ? 'Label: ' + names('labels', [a.labelId]) : 'Start: ' + names('templates', [a.templateId]); }
  function loadRules() { return Api.get('/api/admin/rules').then(function (r) { S.rules = r.items; A.render(); A.adminAgain(); }, function () {}); }
  function rulesPage(kind) {
    var alert = kind === 'alert', key = alert ? 'alerts' : 'workflows', title = alert ? 'Alerts' : 'Workflows', add = btn(alert ? 'New Alert' : 'New Workflow', 'rule-new', 'data-kind="' + kind + '"', 'plus', 'btn--primary');
    var desc = alert ? 'Be told by email, or in Teams and Slack, when something happens.' : 'Let Atlas do something by itself when something happens.';
    if (!S.rules) { loadRules(); return page(key, title, alert ? 'alert' : 'sync', desc, add, '<p class="muted">Loading…</p>'); }
    return page(key, title, alert ? 'alert' : 'sync', desc, add, A.table({ id: 'ad-' + key, rows: S.rules.filter(function (r) { return r.kind === kind; }), rowId: function (r) { return r.id; }, empty: alert ? 'Nobody is told anything yet. A good first one: a mail 30 days before a certificate, a domain or a warranty ends.' : 'Nothing runs by itself yet. For example: start the onboarding checklist whenever a person is added.', add: btn(alert ? 'New Alert' : 'New Workflow', 'rule-new', 'data-kind="' + kind + '"', 'plus'),
      columns: [{ key: 'name', label: 'Name' }, { key: 'when', label: 'When', get: function (r) { return sayWhen(r.trigger); }, clip: true }, { key: 'then', label: 'Then', get: function (r) { return r.actions.map(sayDo).join('; '); }, clip: true },
        { key: 'last', label: 'Last time', get: function (r) { return r.runs[0] ? r.runs[0].at : ''; }, html: function (r) { var x = r.runs[0]; return x ? A.ago(x.at) + (x.error ? '<br><span class="small" style="color:var(--danger)">' + esc(x.error) + '</span>' : '<br><span class="small muted">' + esc(x.title) + '</span>') : '<span class="muted">Never</span>'; } },
        { key: 'on', label: 'On', sort: false, html: function (r) { return '<input type="checkbox" data-act="rule-on" data-id="' + r.id + '"' + (r.active ? ' checked' : '') + ' aria-label="' + esc(r.name) + ' is on">'; } },
        { key: 'act', label: '', sort: false, hide: false, html: function (r) { return '<span class="btn-group">' + (r.actions.some(function (a) { return a.do === 'email' || a.do === 'webhook'; }) ? btn('Test', 'rule-test', 'data-id="' + r.id + '"', 'send') : '') + '<button type="button" class="btn btn--ghost btn--icon" data-act="rule-edit" data-id="' + r.id + '" aria-label="Edit ' + esc(r.name) + '">' + icon('edit', 'icon--sm') + '</button><button type="button" class="btn btn--ghost btn--icon btn--danger" data-act="rule-del" data-id="' + r.id + '" aria-label="Delete ' + esc(r.name) + '">' + icon('trash', 'icon--sm') + '</button></span>'; } }] }));
  }
  function boxes(group, list, on) { return '<div class="boxes" data-group="' + group + '">' + list.map(function (o) { return '<label class="check"><input type="checkbox" value="' + esc(o[0]) + '"' + (on.indexOf(o[0]) >= 0 ? ' checked' : '') + '>' + esc(o[1]) + '</label>'; }).join('') + '</div>'; }
  function ticked(group) { return Array.prototype.map.call(document.querySelectorAll('#modal-form [data-group="' + group + '"] input:checked'), function (i) { return i.value; }); }
  function sub(title, hint, body) { return '<div class="field"><span>' + title + (hint ? ' <span class="small muted" style="font-weight:400">' + hint + '</span>' : '') + '</span>' + body + '</div>'; }
  function whenFields(t) {
    if (!t.event) return '';
    var clients = A.db.companies.filter(function (c) { return !c.archived; }).map(function (c) { return [c.id, c.name]; }), out = '', any = 'none ticked means all';
    if (t.event === 'record') out += sub('What kind', any, boxes('types', TYPES, t.types)) + sub('What happens', any, boxes('actions', DONE, t.actions));
    if (t.event === 'account') out += sub('What happens', any, boxes('actions', ACCOUNT, t.actions));
    if (t.event === 'expiration') out += A.field('Days ahead, separated by commas', 'days', t.days.join(', '), { required: true });
    if (t.event === 'website') out += sub('Which way', '', boxes('states', [['down', 'It goes down'], ['up', 'It comes back']], t.states));
    if (t.event === 'record' || t.event === 'expiration') out += select('layout', 'Asset layout', t.layoutIds[0] || '', [['', 'All']].concat(A.db.layouts.map(function (l) { return [l.id, l.name]; })));
    if (t.event !== 'account' && t.event !== 'integration' && clients.length) out += sub(W('Clients'), any, '<div class="scrollbox">' + boxes('clients', clients, t.clientIds) + '</div>');
    if (t.event === 'record') out += A.field('Only if the name contains', 'words', t.words);
    return out;
  }
  function doRow(a, kind) {
    var kinds = (a.do ? [] : [['', 'Choose what to do…']]).concat([['email', 'Send an email'], ['webhook', 'Call a webhook (Teams, Slack, …)']], kind === 'alert' ? [] : [['flag', 'Put a flag on the record'], ['label', 'Put a label on the record'], ['process', 'Start a process']]);
    var pick = function (coll, cur, none, choose) { var l = (A.db[coll] || []).map(function (x) { return [x.id, x.name]; }); return '<select class="input" data-part="value" aria-label="Which one">' + (!l.length ? [['', none]] : l.some(function (o) { return o[0] === cur; }) ? l : [['', choose]].concat(l)).map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === cur ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>'; };
    var v = !a.do ? '<input type="hidden" data-part="value">' : a.do === 'email' ? '<input class="input" type="text" data-part="value" placeholder="name@company.com, other@company.com" value="' + esc((a.to || []).join(', ')) + '">' : a.do === 'webhook' ? '<input class="input" type="text" data-part="value" placeholder="https://…" value="' + esc(a.url || '') + '">' : a.do === 'flag' ? pick('flagTypes', a.flagTypeId, 'No flags yet', 'Choose a flag…') : a.do === 'label' ? pick('labels', a.labelId, 'No labels yet', 'Choose a label…') : pick('templates', a.templateId, 'No process templates yet', 'Choose a template…');
    return '<li class="rowed do-row" data-kind="' + kind + '"><select class="input" data-part="do" data-act="do-kind" aria-label="What to do">' + kinds.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === a.do ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>' + v + '<button type="button" class="btn btn--ghost btn--icon btn--danger" data-act="row-del" aria-label="Remove">' + icon('trash', 'icon--sm') + '</button></li>';
  }
  var BLANK = { event: 'record', types: [], actions: [], layoutIds: [], clientIds: [], words: '', days: [30, 7, 1], states: ['down', 'up'] };
  /* A new workflow is off until somebody has read what it will do. */
  function askOn(r) {
    var t = r.trigger, all = t.event === 'record' && !t.types.length && !t.actions.length && !t.layoutIds.length && !t.clientIds.length && !t.words;
    A.modal({ title: 'Turn on “' + r.name + '”?', submit: 'Turn on', cancel: 'Leave it off', body: '<dl class="fields"><div class="fields__row"><dt>When</dt><dd>' + esc(sayWhen(t)) + '</dd></div><div class="fields__row"><dt>Then</dt><dd>' + r.actions.map(sayDo).map(esc).join('<br>') + '</dd></div></dl>' +
        (all ? W('<p class="form-alert" style="margin-top:12px">Nothing narrows this down. It runs whenever anything happens to any record of any client.</p>') : '') + '<p class="note">The workflow is saved and switched off. You can turn it on and off in the list at any time.</p>',
      onSubmit: function () { Api.try(Api.put('/api/admin/rules/' + r.id, { active: true }), 'Workflow is on').then(function (x) { if (x) { A.closeModal(); loadRules(); } }); return false; } });
  }
  function ruleForm(kind, r) {
    var t = r ? r.trigger : Object.assign({}, BLANK, { event: kind === 'alert' ? 'expiration' : '' }), what = kind === 'alert' ? 'alert' : 'workflow';
    A.modal({ title: r ? 'Edit ' + r.name : 'New ' + what, submit: r ? 'Save' : 'Create', wide: true, body: A.field('Name', 'name', r && r.name, { required: true }) + select('event', 'When', t.event, (t.event ? [] : [['', 'Choose what starts it…']]).concat(EVENTS), 'data-act="rule-event"') + '<div id="rule-when">' + whenFields(t) + '</div>' +
        '<h3 style="margin:8px 0">Then</h3><ol class="rowed-list" id="rule-do">' + (r ? r.actions : [{ do: kind === 'alert' ? 'email' : '' }]).map(function (a) { return doRow(a, kind); }).join('') + '</ol><p style="margin-top:8px">' + btn('Add', 'do-add', 'data-kind="' + kind + '"', 'plus') + '</p>',
      onSubmit: function (d) {
        if (!d.event) { A.showErrors({ details: { event: 'Choose what starts the workflow' } }); return false; }
        var open = Array.prototype.filter.call(document.querySelectorAll('.do-row select'), function (x) { return !x.value; })[0];
        if (open) { A.showErrors({ message: open.getAttribute('data-part') === 'do' ? 'Choose what the ' + what + ' does under “Then”' : 'Choose which one under “Then”' }); open.focus(); return false; }
        var days = (d.days || '').split(/[\s,;]+/).filter(Boolean).map(Number);
        var body = { kind: kind, name: d.name.trim(), active: r ? r.active : kind === 'alert', trigger: Object.assign({}, BLANK, { event: d.event, types: ticked('types'), actions: ticked('actions'), clientIds: ticked('clients'), layoutIds: d.layout ? [d.layout] : [], words: (d.words || '').trim() }, d.event === 'expiration' ? { days: days } : {}, d.event === 'website' ? { states: ticked('states') } : {}),
          actions: Array.prototype.map.call(document.querySelectorAll('.do-row'), function (li) { var k = li.querySelector('[data-part=do]').value, v = li.querySelector('[data-part=value]').value.trim(); return k === 'email' ? { do: k, to: v.split(/[\s,;]+/).filter(Boolean) } : k === 'webhook' ? { do: k, url: v } : k === 'flag' ? { do: k, flagTypeId: v } : k === 'label' ? { do: k, labelId: v } : { do: k, templateId: v }; }) };
        if (d.event === 'expiration' && (!days.length || days.some(isNaN))) { A.toast('Enter the days as numbers, like 30, 7, 1'); return false; }
        Api.try(r ? Api.put('/api/admin/rules/' + r.id, body) : Api.post('/api/admin/rules', body), r ? 'Saved' : kind === 'alert' ? 'Created' : null).then(function (x) { if (x) { A.closeModal(); loadRules(); if (!r && kind !== 'alert') askOn(x); } });
        return false;
      } });
  }

  /* ================= websites ================= */
  A.stateHtml = function (w) { return w.state === 'up' ? '<span class="pill pill--ok">Up</span>' : w.state === 'down' ? '<span class="pill pill--bad">Down</span>' : ''; };
  function loadUp(id) { S.up[id] = S.up[id] || {}; if (S.up[id].busy) return; S.up[id].busy = true; Api.get('/api/websites/' + enc(id) + '/uptime').then(function (r) { S.up[id] = Object.assign(r, { at: Date.now() }); if (location.hash.indexOf(id) >= 0) A.render(); }, function () { S.up[id].busy = false; }); }
  function table(title, cols, rows) { return '<section class="card" style="margin-bottom:12px"><header class="block__head"><h2>' + title + '</h2></header><div class="table-wrap" style="border:0"><table class="data"><thead><tr>' + cols.map(function (x) { return '<th>' + x + '</th>'; }).join('') + '</tr></thead><tbody>' + (rows.length ? rows.map(function (r) { return '<tr>' + r.map(function (x) { return '<td class="mono">' + esc(x) + '</td>'; }).join('') + '</tr>'; }).join('') : '<tr><td colspan="' + cols.length + '" class="muted">None</td></tr>') + '</tbody></table></div></section>'; }
  /* What a site is about: the typed value, else the one Atlas found. */
  A.siteValue = function (w, k) { return (w.info || {})[k] || (w.found || {})[k] || ''; };
  var ABOUT = [['Site', [['purpose', 'Purpose'], ['platform', 'Platform'], ['title', 'Page title'], ['redirectsTo', 'Leads to'], ['hosting', 'Hosting'], ['server', 'Web server'], ['adminUrl', 'Admin page'], ['managedBy', 'Looked after by'], ['contact', 'Contact']]],
    ['Domain', [['registrar', 'Registrar'], ['registered', 'Registered since'], ['autoRenew', 'Renews automatically'], ['cost', 'Renewal cost'], ['transferLock', 'Transfer lock'], ['dnssec', 'DNSSEC'], ['dnsProvider', 'DNS provider'], ['emailProvider', 'Email provider']]]];
  function about(w) {
    var LINK = { redirectsTo: 1, adminUrl: 1 };
    return ABOUT.map(function (g) {
      var rows = g[1].map(function (f) {
        var v = A.siteValue(w, f[0]); if (!v) return '';
        return '<div class="fields__row"><dt>' + f[1] + '</dt><dd>' + (LINK[f[0]] && /^https?:\/\//i.test(v) ? '<a href="' + esc(v) + '" target="_blank" rel="noopener noreferrer">' + esc(v) + ' ' + icon('external', 'icon--sm') + '</a>' : f[0] === 'registered' ? A.date(v) : esc(v)) + '</dd></div>';
      }).join('');
      return rows ? '<h2 class="fields__heading">' + g[0] + '</h2>' + rows : '';
    }).join('');
  }
  A.websiteBody = function (w) {
    var d = w.details || {}, u = S.up[w.id], dns = d.dns, R = 'data-id="' + esc(w.id) + '"', out = '';
    if (w.monitor && (!u || !u.busy && Date.now() - (u.at || 0) > 60000)) loadUp(w.id);
    var pct = function (x) { return x && x.uptime !== null ? x.uptime + '%' : '—'; }, dl = function (l, v) { return '<div><dt>' + l + '</dt><dd>' + v + '</dd></div>'; }, facts = about(w);
    if (facts) out += '<dl class="card fields" style="margin-bottom:12px">' + facts + '</dl>';
    if (w.monitor && u && u.slots) out += '<section class="card" style="padding:16px;margin-bottom:12px"><h2>Availability</h2><div class="uptime" role="img" aria-label="Last 24 hours: ' + pct(u.day) + ' available">' + u.slots.map(function (s) { return '<span class="' + (!s.checks ? '' : s.ok === s.checks ? 'is-up' : s.ok ? 'is-part' : 'is-down') + '" title="' + esc(A.date(s.at, true) + ': ' + (!s.checks ? 'not checked' : s.ok + ' of ' + s.checks + ' checks good' + (s.ms ? ', ' + s.ms + ' ms' : ''))) + '"></span>'; }).join('') + '</div>' +
      '<p class="small muted" style="display:flex;justify-content:space-between"><span>24 hours ago</span><span>Now</span></p><dl class="summary" style="margin:12px 0 0">' + dl('Last 24 hours', pct(u.day)) + dl('Last 7 days', pct(u.week)) + dl('Last 30 days', pct(u.month)) + dl('Answers in', u.day.ms === null ? '—' : u.day.ms + ' ms') + '</dl></section>';
    if (d.tls) out += '<section class="card" style="padding:16px;margin-bottom:12px"><h2>Certificate</h2><p>' + (d.tls.valid ? '<span class="pill pill--ok">Trusted</span>' : '<span class="pill pill--bad">Not trusted</span> ' + esc(d.tls.error)) + (d.tls.issuer ? ' Issued by ' + esc(d.tls.issuer) : '') + (d.tls.expires ? ', valid until ' + A.date(d.tls.expires) : '') + '</p></section>';
    if (dns) {
      var mail = [['SPF', dns.spf, 'Says which servers may send mail for the domain'], ['DKIM', dns.dkim.length ? 'Keys found: ' + dns.dkim.join(', ') : '', 'Signs mails. Only common selector names are tried'], ['DMARC', dns.dmarc, 'Says what to do with forged mails']];
      out += '<section class="card" style="padding:16px;margin-bottom:12px"><h2>Email protection</h2>' + mail.map(function (m) { return '<div class="line"><span style="min-width:0"><strong>' + m[0] + '</strong><br><span class="small ' + (m[1] ? 'mono' : 'muted') + '" style="overflow-wrap:anywhere">' + esc(m[1] || m[2]) + '</span></span><span class="pill' + (m[1] ? ' pill--ok' : '') + '">' + (m[1] ? 'Found' : 'Not found') + '</span></div>'; }).join('') + '</section>' +
        table('A Records', ['IP Address', 'TTL'], dns.a.map(function (x) { return [x.address, x.ttl]; })) + table('AAAA Records', ['IP Address', 'TTL'], dns.aaaa.map(function (x) { return [x.address, x.ttl]; })) + table('MX Records', ['Priority', 'Hostname'], dns.mx.map(function (x) { return [x.priority, x.exchange]; })) + table('Nameservers', ['Hostname'], dns.ns.map(function (x) { return [x]; }));
    }
    return (w.monitor ? '' : '<section class="card" style="padding:16px;margin-bottom:12px"><h2>Not monitored</h2><p class="muted" style="margin-bottom:12px">Atlas can check every five minutes whether this site answers, and look up its certificate, domain and DNS. The domain name is sent to rdap.org to find out when it expires.</p>' + btn('Start monitoring', 'web-watch', R, 'play', 'btn--primary') + '</section>') + out;
  };

  /* ================= secure notes ================= */
  var HOURS = [[1, '1 hour'], [24, '1 day'], [72, '3 days'], [168, '1 week'], [720, '30 days']];
  function noteForm() {
    A.modal({ title: 'New secure note', submit: 'Create link', body: '<p class="muted" style="margin-bottom:12px">For a password, a key or anything else that should not sit in a mailbox. Whoever has the link can read it.</p>' + A.field('Name, only for you', 'title', '') + A.field('Text', 'text', '', { type: 'textarea', required: true }) + select('hours', 'Works for', 24, HOURS) + '<label class="check"><input type="checkbox" name="once" checked>Can be opened once, then it is deleted</label><p style="margin-top:12px"><button type="button" class="btn btn--ghost" data-act="notes-list">' + icon('clock', 'icon--sm') + 'Notes I sent</button></p>',
      onSubmit: function (d) {
        Api.try(Api.post('/api/notes', { title: d.title.trim(), text: d.text, hours: +d.hours, once: d.once }), null).then(function (n) {
          if (!n) return; var url = A.address() + n.path; A.closeModal();
          A.modal({ title: 'Your link', cancel: 'Done', body: '<p>Send this link. Atlas cannot show it again.</p><p class="secret"><input type="text" class="input mono small" readonly value="' + esc(url) + '" aria-label="Link"></p><p style="margin-top:12px"><button type="button" class="btn btn--primary" data-act="copy" data-text="' + esc(url) + '">' + icon('copy', 'icon--sm') + 'Copy</button></p>' + A.addressNote() });
        }); return false;
      } });
  }
  function notesList() {
    Api.try(Api.get('/api/notes'), null).then(function (r) {
      if (!r) return;
      A.modal({ title: 'Notes I sent', cancel: 'Close', body: r.items.length ? '<ul class="rows">' + r.items.map(function (n) { return '<li><div>' + icon(n.opened ? 'check' : n.readable ? 'send' : 'clock', 'icon--sm') + '<span class="grow"><span class="t">' + esc(n.title) + '</span><span class="s">' + (n.opened ? 'Opened ' + A.ago(n.opened) : n.readable ? 'Not opened yet · until ' + A.date(n.expires, true) : 'Expired, never opened') + '</span></span><button type="button" class="btn btn--ghost btn--icon btn--danger" data-act="note-del" data-id="' + n.id + '" aria-label="Delete ' + esc(n.title) + '">' + icon('trash', 'icon--sm') + '</button></div></li>'; }).join('') + '</ul>' : '<p class="muted">None</p>' });
    });
  }

  /* ================= hooks ================= */
  var admin0 = V.admin;
  V.admin = function (key) { if (A.remote) { if (key === 'email') return mailPage(); if (key === 'alerts') return rulesPage('alert'); if (key === 'workflows') return rulesPage('workflow'); } return admin0(key); };
  function rule(id) { return A.find(S.rules, id); }
  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    var id = el.getAttribute('data-id'), r;
    if (A.remote) switch (act) {
      case 'mail-edit': if (S.mail) mailForm(); else loadMail().then(function () { if (S.mail) mailForm(); }); return;
      case 'mail-test': A.modal({ title: 'Send a test message', submit: 'Send', body: A.field('To', 'to', A.db.user.email, { required: true }), onSubmit: function (d) { A.toast('Sending…'); Api.try(Api.post('/api/admin/mail/test', d), 'Sent. Look in the inbox of ' + d.to).then(function (x) { if (x) A.closeModal(); }); return false; } }); return;
      case 'rule-new': ruleForm(el.getAttribute('data-kind')); return;
      case 'rule-edit': r = rule(id); if (r) ruleForm(r.kind, r); return;
      case 'rule-del': r = rule(id); if (r) A.confirm('Delete ' + r.kind, 'Delete “' + r.name + '”?', 'Delete', function () { Api.try(Api.del('/api/admin/rules/' + id), 'Deleted ' + r.name).then(loadRules); }); return;
      case 'rule-test': A.toast('Sending…'); Api.try(Api.post('/api/admin/rules/' + id + '/test'), 'Test sent').then(loadRules); return;
      case 'do-add': var k = el.getAttribute('data-kind'); document.getElementById('rule-do').insertAdjacentHTML('beforeend', doRow({ do: k === 'alert' ? 'email' : '' }, k)); return;
      case 'web-find': var cid = el.getAttribute('data-company'); A.toast('Looking at the domains…'); Api.try(Api.post('/api/websites/find', cid ? { companyId: cid } : {}), null).then(function (r) {
        if (!r) return; var n = r.added.length, no = r.silent.map(function (x) { return x.domain; });
        A.toast((n ? n + (n === 1 ? ' website' : ' websites') + ' added' : 'Nothing new') + (no.length ? '. No website at ' + no.slice(0, 3).join(', ') + (no.length > 3 ? ' and ' + (no.length - 3) + ' more' : '') : '')); reload();
      }); return;
      case 'web-check': A.toast('Checking…'); Api.try(Api.post('/api/websites/' + enc(id) + '/check'), 'Checked').then(function () { delete S.up[id]; reload(); }); return;
      case 'web-watch': A.toast('First check…'); Api.try(Api.put('/api/websites/' + enc(id), { monitor: true }).then(function () { return Api.post('/api/websites/' + enc(id) + '/check'); }), 'Monitoring is on').then(reload); return;
      case 'note-new': noteForm(); return;
      case 'notes-list': notesList(); return;
      case 'note-del': Api.try(Api.del('/api/notes/' + id), 'Deleted').then(notesList); return;
      case 'user-invite': Api.try(Api.post('/api/admin/users/' + id + '/invite'), null).then(function (x) { if (x) A.showInvite(x, A.find(A.db.users, id)); }); return;
    }
    return click0 && click0(act, el, e);
  };
  A.showInvite = function (x, u) {
    if (x.mailed) { A.toast('Invitation sent to ' + u.email); return; }
    var url = x.link.indexOf('/#') === 0 ? A.address() + x.link : x.link;
    A.modal({ title: 'Invite ' + u.name, cancel: 'Done', body: '<p>Email is not set up, so send this link yourself. It lets ' + esc(u.name) + ' choose a password within seven days, once.</p><p class="secret"><input type="text" class="input mono small" readonly value="' + esc(url) + '" aria-label="Invitation link"></p><p style="margin-top:12px"><button type="button" class="btn btn--primary" data-act="copy" data-text="' + esc(url) + '">' + icon('copy', 'icon--sm') + 'Copy</button></p>' });
  };
  var change0 = A.extraChange;
  A.extraChange = function (act, el) {
    if (act === 'mail-kind') { document.getElementById('mail-more').innerHTML = mailFields(Object.assign({}, S.mail, { kind: el.value })); return; }
    if (act === 'rule-event') { document.getElementById('rule-when').innerHTML = whenFields(Object.assign({}, BLANK, { event: el.value })); return; }
    if (act === 'do-kind') { var li = el.closest('.do-row'); li.outerHTML = doRow({ do: el.value }, li.getAttribute('data-kind')); return; }
    if (act === 'rule-on') { var r = rule(el.getAttribute('data-id')); Api.try(Api.put('/api/admin/rules/' + r.id, { active: el.checked }), el.checked ? 'On' : 'Off').then(loadRules); return; }
    return change0 && change0(act, el);
  };
})();
