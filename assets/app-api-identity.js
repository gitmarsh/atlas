/* Slice A — identity & admin wired to the backend: users, groups, lists, settings (general / security / design),
   API keys, profile and sign-out. Loaded after app-more.js; every hook wraps the previous one and
   only acts when a server answers (App.remote). Without a server the prototype keeps its local behaviour. */
(function () {
  'use strict';
  var W = window.App.words, A = window.App, V = A.views, H = A.h, esc = A.esc, icon = A.icon;
  var btn = H.btn;
  var remote = function () { return !!A.remote; };
  /* Reloads the workspace (the server is the source of truth after every mutation) and renders. */
  function reload() { return A.loadRemote().then(function () { A.render(); }); }
  function byId(list, id) { return A.find(list, id); }
  function patchSettings(section, patch, okText) {
    return Api.try(Api.put('/api/admin/settings/' + section, patch), okText).then(function (s) {
      if (!s) return null;
      Object.assign(A.db.settings, s); if (section === 'general') A.db.instance = s.instance;
      A.render(); return s;
    });
  }
  function checks(name, rows, checked) {
    return rows.map(function (r) { return '<label class="check"><input type="checkbox" name="' + name + '" value="' + esc(r.id) + '"' + (checked.indexOf(r.id) >= 0 ? ' checked' : '') + '>' + esc(r.name) + '</label>'; }).join('');
  }
  function checkedIds(form, name) {
    var out = [], els = form.elements[name];
    els = els ? (els.length === undefined ? [els] : Array.prototype.slice.call(els)) : [];
    els.forEach(function (el) { if (el.checked) out.push(el.value); }); return out;
  }
  var ROLE = [['admin', 'Super admin'], ['user', 'User'], ['portal', 'Client portal']];
  /* Closes the modal once the request succeeded, then reloads and renders. */
  function saved(r) { if (r) { A.closeModal(); return reload(); } }

  /* ================= Admin › Users ================= */
  function signIn(u) { return u.sso ? 'Single sign-on' : u.invited ? 'No password yet' : u.twoFactor ? 'Two-factor' : u.passkeys ? 'Password or passkey' : 'Password only'; }
  function usersPage() {
    var db = A.db, b = function (l, act, id, ic, cls, label) { return '<button type="button" class="btn btn--ghost btn--icon ' + (cls || '') + '" data-act="' + act + '" data-id="' + esc(id) + '" aria-label="' + esc(label || l) + '">' + icon(ic, 'icon--sm') + '</button>'; };
    var main = H.listHead([['Admin', '#/admin'], ['Users']], 'user', 'Users', 'Invite and manage your users', btn('Invite user', 'user-new', '', 'plus', 'btn--primary')) +
      A.table({ id: 'ad-users', phone: ['email', 'role', 'signin'], below: true, rows: db.users, rowId: function (u) { return u.id; }, filters: [{ key: 'signin', label: 'Sign-in', get: signIn }],
        columns: [
          { key: 'name', label: 'Name', html: function (u) { return '<span style="display:inline-flex;align-items:center;gap:8px">' + A.avatar(u.name, 'avatar--sm') + esc(u.name) + '</span>'; } },
          { key: 'email', label: 'Email' }, { key: 'groups', label: 'Groups', low: 1 }, { key: 'role', label: 'Role', get: function (u) { var c = u.portalCompany && A.company(u.portalCompany); return u.role + (c ? ' · ' + c.name : ''); } },
          { key: 'signin', label: 'Sign-in', get: signIn, html: function (u) { return u.invited ? '<span class="muted">No password yet</span>' : u.sso ? '<span class="pill pill--ok">Single sign-on</span>' : u.twoFactor ? '<span class="pill pill--ok">Two-factor</span>' : '<span class="pill">' + signIn(u) + '</span>'; } },
          { key: 'last', label: 'Last login', low: 2, html: function (u) { return u.last ? A.date(u.last, true) : '<span class="muted">Never</span>'; } },
          { key: 'actions', label: '', sort: false, hide: false, html: function (u) { return '<span class="btn-group">' + b('', 'user-pass', u.id, 'key', '', 'Set password for ' + u.name) + (u.invited ? b('', 'user-invite', u.id, 'send', '', 'Send an invitation to ' + u.name) : '') + (u.twoFactor || u.passkeys ? b('', 'user-2fa', u.id, 'mobile', '', 'Reset two-factor and passkeys for ' + u.name) : '') + b('', 'user-edit', u.id, 'edit', '', 'Edit ' + u.name) + b('', 'user-del', u.id, 'trash', 'btn--danger', 'Delete ' + u.name) + '</span>'; } }
        ] });
    return { nav: 'admin', title: 'Users', html: H.shell('', main) };
  }
  function userForm(u) {
    var n = !u; u = u || { role: 'user', groupIds: [] };
    A.modal({ title: n ? 'Invite user' : 'Edit ' + u.name, submit: n ? 'Invite' : 'Save',
      body: A.field('Full name', 'name', u.name, { required: true }) + A.field('Email', 'email', u.email, { required: true }) +
        '<label class="field"><span>Role</span><select name="role" data-act="user-role">' + ROLE.map(function (r) { return '<option value="' + r[0] + '"' + (r[0] === (u.roleId || u.role) ? ' selected' : '') + '>' + r[1] + '</option>'; }).join('') + '</select></label>' +
        '<div id="user-client"' + (u.roleId === 'portal' ? '' : ' hidden') + '>' + A.field(W('Client whose portal they see'), 'companyId', u.portalCompany || '', { type: 'select', options: [['', '—']].concat(A.db.companies.filter(function (c) { return !c.archived; }).map(function (c) { return [c.id, c.name]; })) }) + '</div>' +
        '<div class="field" id="user-groups"' + (u.roleId === 'portal' ? ' hidden' : '') + '><span>Groups</span>' + (A.db.groups.length ? checks('groups', A.db.groups, u.groupIds || []) : '<span class="muted">No groups yet</span>') + '</div>' +
        '<p class="note" id="user-hint"' + (u.roleId === 'portal' ? ' hidden' : '') + '>' + W('Groups decide which clients’ passwords somebody can see. Without a group they see everything else, but no passwords. Administrators see all.') + '</p>' + (n ? A.pw.generator('Leave empty to send an invitation') : ''),
      onSubmit: function (d) {
        var body = { name: d.name.trim(), email: d.email.trim(), role: d.role, companyId: d.role === 'portal' ? d.companyId || null : null, groupIds: checkedIds(document.getElementById('modal-form'), 'groups') };
        if (n && d.password) body.password = d.password;
        if (!body.name || !body.email) return false;
        Api.try(Api[n ? 'post' : 'put']('/api/admin/users' + (n ? '' : '/' + u.id), body), n ? 'Created ' + body.name : 'Saved ' + body.name).then(function (r) { if (!r) return; return Promise.resolve(saved(r)).then(function () { if (r.invitation) A.showInvite(r.invitation, r); }); });
        return false; /* the modal closes once the request has finished, not before */
      } });
  }
  function userPassword(u) {
    A.modal({ title: 'Set password for ' + u.name, submit: 'Set password', body: A.pw.generator('At least 8 characters') +
      '<p class="note">Their other sessions are signed out.</p>',
      onSubmit: function (d) {
        Api.try(Api.post('/api/admin/users/' + u.id + '/password', { password: d.password }), 'Password set for ' + u.name).then(function (r) { if (r) A.closeModal(); });
        return false;
      } });
  }

  /* ================= Admin › Groups and Lists (the "simple" admin pages) ================= */
  function groupForm(g) {
    var n = !g; g = g || { name: '', type: 'Allow', memberIds: [], allClients: false, clientIds: [] };
    var clients = A.db.companies.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
    A.modal({ title: n ? 'New Group' : 'Edit ' + g.name, submit: n ? 'Create' : 'Save', body: A.field('Name', 'name', g.name, { required: true }) + A.field('What it does', 'type', g.type.toLowerCase(), { type: 'select', options: [['allow', W('Allow: members can use the passwords of these clients')], ['deny', W('Deny: members can never use the passwords of these clients')]] }) +
      '<label class="check"><input type="checkbox" name="allClients"' + (g.allClients ? ' checked' : '') + W('><strong>All clients</strong>, including ones added later</label>') +
      W('<div class="field"><span>Clients <span class="small muted" style="font-weight:400">not needed with “All clients”</span></span><div style="max-height:220px;overflow:auto">') + (clients.length ? checks('clients', clients, g.clientIds) : W('<span class="muted">No clients yet</span>')) + '</div></div>' +
      '<div class="field"><span>Members</span>' + (A.db.users.length ? checks('members', A.db.users, g.memberIds) : '<span class="muted">No users yet</span>') + W('</div><p class="note">Administrators always see every client’s passwords. Everyone else sees only what their groups allow, and a deny group wins.</p>'),
      onSubmit: function (d) {
        if (!d.name.trim()) return false;
        var form = document.getElementById('modal-form'), body = { name: d.name.trim(), type: d.type, allClients: d.allClients, clientIds: checkedIds(form, 'clients'), memberIds: checkedIds(form, 'members') };
        Api.try(n ? Api.post('/api/admin/groups', body) : Api.put('/api/admin/groups/' + g.id, body), (n ? 'Created group ' : 'Saved group ') + body.name).then(saved);
        return false;
      } });
  }
  /* ================= Admin › API Keys ================= */
  function apiKeysPage() {
    var db = A.db;
    var main = H.listHead([['Admin', '#/admin'], ['API Keys']], 'key', 'API Keys', '', '<a class="btn" href="#/admin/api-docs">' + icon('book', 'icon--sm') + 'Reference</a>' + btn('New API Key', 'key-new', '', 'plus', 'btn--primary')) +
      '<p class="page-desc">Use the REST API to automate your documentation processes and to customize assets, articles, and more. Send the key as an <span class="mono">X-API-Key</span> header.</p>' +
      A.table({ id: 'ad-keys', rows: db.apiKeys || [], rowId: function (k) { return k.id; }, empty: 'A key lets a script or another program read and write Atlas. It can be limited to one client, to addresses and in time.', add: btn('New API Key', 'key-new', '', 'plus'),
        columns: [{ key: 'name', label: 'Name' }, { key: 'scope', label: W('Client Scope') }, { key: 'ips', label: 'Allowed IP Origin(s)', get: function (k) { return k.ips.join(', ') || 'Any'; } }, { key: 'by', label: 'Created By' },
          { key: 'created', label: 'Date Created', html: function (k) { return A.date(k.created, true); } }, { key: 'used', label: 'Last Used', html: function (k) { return k.used ? A.date(k.used, true) : '<span class="muted">Never</span>'; } },
          { key: 'expires', label: 'Expires', html: function (k) { return k.expires ? A.date(k.expires) : '<span class="muted">Never</span>'; } },
          { key: 'actions', label: '', sort: false, hide: false, html: function (k) { return '<button type="button" class="btn btn--ghost btn--icon btn--danger" data-act="key-del" data-id="' + esc(k.id) + '" aria-label="Revoke ' + esc(k.name) + '">' + icon('trash', 'icon--sm') + '</button>'; } }] });
    return { nav: 'admin', title: 'API Keys', html: H.shell('', main) };
  }
  function keyForm() {
    var opts = [['all', W('All clients')]].concat((A.db.companies || []).map(function (c) { return [c.id, c.name]; }));
    A.modal({ title: 'New API Key', submit: 'Create', body: A.field('Name', 'name', '', { required: true }) + A.field(W('Client scope'), 'scope', 'all', { type: 'select', options: opts }) +
      A.field('Allowed IP addresses (comma separated; empty allows any)', 'ips', '') + A.field('Expires (YYYY-MM-DD, optional)', 'expires', ''),
      onSubmit: function (d) {
        var body = { name: d.name.trim(), scope: d.scope, ips: d.ips.split(',').map(function (s) { return s.trim(); }).filter(Boolean), expires: d.expires.trim() || null };
        if (!body.name) return false;
        Api.try(Api.post('/api/admin/api-keys', body), null).then(function (r) {
          if (!r) return;
          A.closeModal();
          /* Shown once; the modal lives outside #app, so the re-render after the reload leaves it open. */
          A.modal({ title: 'API key created', cancel: 'Done', body: '<p>Copy the key now. It is shown only this once.</p><p><span class="secret"><span class="mono">' + esc(r.key) + '</span></p>' +
            '<button type="button" class="btn" data-act="copy" data-text="' + esc(r.key) + '">' + icon('copy', 'icon--sm') + 'Copy</button>' });
          return reload();
        });
        return false;
      } });
  }

  /* ================= views: users and API keys ================= */
  var admin0 = V.admin;
  V.admin = function (key) {
    if (remote() && key === 'users') return usersPage();
    if (remote() && key === 'api-keys') return apiKeysPage();
    return admin0(key);
  };

  /* ================= hooks ================= */
  var HANDLED = ['group-edit', 'user-new', 'user-edit', 'user-del', 'user-pass', 'key-new', 'key-del', 'profile', 'settings-save', 'ip-set', 'ip-add', 'ip-del', 'frame-add', 'frame-del', 'accent-reset'];
  var prevClick = A.extraClick;
  A.extraClick = function (act, el, e) {
    if (!remote()) return prevClick && prevClick(act, el, e);
    var d = function (k) { return el.getAttribute('data-' + k); }, s = A.db.settings, key = d('key');
    if (act === 'simple-new' && key === 'groups') return groupForm(null);
    if (HANDLED.indexOf(act) < 0) return prevClick && prevClick(act, el, e);
    switch (act) {
      case 'group-edit': { var g = byId(A.db.groups, d('id')); if (g) groupForm(g); break; }
      case 'user-new': userForm(null); break;
      case 'user-edit': { var u = byId(A.db.users, d('id')); if (u) userForm(u); break; }
      case 'user-pass': { var up = byId(A.db.users, d('id')); if (up) userPassword(up); break; }
      case 'user-del':
        var ud = byId(A.db.users, d('id')); if (!ud) break;
        A.confirm('Delete user', 'Delete “' + ud.name + '” (' + ud.email + ')? Their sessions end and they lose access.', 'Delete', function () {
          Api.try(Api.del('/api/admin/users/' + ud.id), 'Deleted ' + ud.name).then(saved);
        });
        break;
      case 'key-new': keyForm(); break;
      case 'key-del':
        var k = byId(A.db.apiKeys, d('id')); if (!k) break;
        A.confirm('Revoke API key', 'Revoke “' + k.name + '”? Scripts using it stop working straight away.', 'Revoke', function () {
          Api.try(Api.del('/api/admin/api-keys/' + k.id), 'Revoked ' + k.name).then(saved);
        });
        break;
      case 'profile': location.hash = '#/profile'; break;
      case 'settings-save': {
        var val = function (k2) { var x = document.getElementById('set-' + k2); return x ? x.value.trim() : ''; };
        if (!val('business')) { A.toast('Business name cannot be empty'); break; }
        if (!val('singular') || !val('plural')) { A.toast('Both words are needed'); break; }
        patchSettings('general', { instance: val('business'), publicUrl: val('publicurl'), singular: val('singular'), plural: val('plural'), timeZone: val('timezone') }, 'Settings saved');
        break;
      }
      case 'ip-set':
        if (d('key') === 'on' && !s.ips.length) { A.toast('Add at least one IP address first'); A.render(); break; }
        patchSettings('security', { ipControl: d('key') === 'on' }, d('key') === 'on' ? 'Only the listed addresses can use Atlas now' : 'IP access control is off'); break;
      case 'ip-add':
        A.modal({ title: 'New IP Address', submit: 'Add', body: A.field('Allowed IP address', 'ip', '', { required: true }) + A.field('Description', 'desc', ''),
          onSubmit: function (v) {
            if (!/^[0-9a-fA-F:.\/]+$/.test(v.ip.trim())) { A.toast('Enter an IP address or CIDR range'); return false; }
            var ips = s.ips.concat([{ ip: v.ip.trim(), desc: v.desc.trim() }]);
            Api.try(Api.put('/api/admin/settings/security', { ips: ips }), 'Added ' + v.ip.trim()).then(function (r) { if (r) { Object.assign(s, r); A.closeModal(); A.render(); } });
            return false;
          } });
        break;
      case 'ip-del':
        patchSettings('security', { ips: s.ips.filter(function (x, i) { return i !== +key; }), ipControl: s.ips.length > 1 }, 'Removed address'); break;
      case 'frame-add':
        A.modal({ title: 'Add Frame Source', submit: 'Add', body: A.field('Source', 'src', 'https://', { required: true }),
          onSubmit: function (v) {
            if (!/^https:\/\/\S+$/.test(v.src.trim())) { A.toast('Enter a source starting with https://'); return false; }
            Api.try(Api.put('/api/admin/settings/security', { frames: s.frames.concat([v.src.trim()]) }), 'Added frame source').then(function (r) { if (r) { Object.assign(s, r); A.closeModal(); A.render(); } });
            return false;
          } });
        break;
      case 'frame-del': patchSettings('security', { frames: s.frames.filter(function (x, i) { return i !== +key; }) }); break;
      case 'accent-reset': patchSettings('design', { accentLight: '', accentDark: '' }, 'Colors reset'); break;
    }
  };

  var prevChange = A.extraChange;
  A.extraChange = function (act, el) {
    if (!remote()) return prevChange && prevChange(act, el);
    var k = el.getAttribute('data-key');
    if (act === 'user-role') { document.getElementById('user-client').hidden = el.value !== 'portal'; document.getElementById('user-groups').hidden = el.value === 'portal'; document.getElementById('user-hint').hidden = el.value === 'portal'; return; }
    if (act === 'tool-on') { var hid = (A.db.settings.hidden || []).filter(function (x) { return x !== k; }); if (!el.checked) hid.push(k); patchSettings('general', { hidden: hid }, 'Saved'); return; }
    if (act === 'idle-minutes') { patchSettings('security', { idleMinutes: +el.value }, 'Saved'); return; }
    if (act === 'sharing') { patchSettings('security', { sharing: el.checked }, el.checked ? 'Sharing outside Atlas is allowed' : 'Sharing outside Atlas is off; existing links stopped working'); return; }
    if (act === 'find-websites') { patchSettings('general', { findWebsites: el.checked }, el.checked ? 'Atlas looks for the websites of clients' : 'Atlas no longer looks for websites'); return; }
    if (act === 'pwned-check') { patchSettings('security', { pwnedCheck: el.checked }, el.checked ? 'Passwords will be checked in the next few minutes' : 'Check turned off').then(reload); return; }
    if (act === 'csp') { var csp = Object.assign({}, A.db.settings.csp); csp[k] = el.checked; patchSettings('security', { csp: csp }); return; }
    if (act === 'accent') { var p = {}; p[k] = el.value; patchSettings('design', p); return; }
    return prevChange && prevChange(act, el);
  };

  var prevBulk = A.extraBulk;
  A.extraBulk = function (act, ids) {
    if (!remote() || ids.length === 0) return prevBulk && prevBulk(act, ids);
    if (act === 'simple-del:groups') {
      Api.try(Promise.all(ids.map(function (id) { return Api.del('/api/admin/groups/' + id); })), ids.length === 1 ? 'Deleted group' : 'Deleted ' + ids.length + ' groups').then(saved);
      return;
    }
    return prevBulk && prevBulk(act, ids);
  };

  /* Sign-out ends the server session too; "Reset demo data" reloads the workspace instead of the seed. */
  var prevSignedIn = A.setSignedIn;
  A.setSignedIn = function (v, gone) {
    if (!v && !gone && A.signedIn() && remote()) Api.post('/api/auth/logout').catch(function () {});
    return prevSignedIn(v);
  };
  var prevReset = A.reset;
  A.reset = function () { if (remote()) return reload(); return prevReset(); };
})();
