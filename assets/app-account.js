/* Accounts: the sign-in steps (password, code, passkey, single sign-on, setting up two-factor), the profile page with picture
   and time zone, and the sign-in part of Admin > Security. Server only. */
(function () {
  'use strict';
  var A = window.App, V = A.views, H = A.h, esc = A.esc, icon = A.icon, btn = H.btn;
  var S = { meta: null, me: null, sso: null, password: '', setup: null, codes: null };
  var remote = function () { return !!A.remote; };
  function val(id) { var e = document.getElementById(id); return e ? e.value.trim() : ''; }

  /* ================= signing in ================= */
  A.loadMeta = function () { return Api.get('/api/meta', { noRedirect: true }).then(function (m) { S.meta = m; if (m.setup && location.hash !== '#/login/first') location.hash = '#/login/first'; A.db.instance = m.instance; A.applyBranding(m.branding); A.forgot = m.forgot; }, function () {}); };
  var WHY = {
    expired: 'That took too long or was started in another window. Try again.', provider: 'The sign-in service did not answer as expected. Try again, or tell an administrator.',
    token: 'The answer of the sign-in service could not be trusted. Tell an administrator.', email: 'The sign-in service did not confirm your email address. Tell an administrator.',
    unknown_user: 'You have no Atlas account yet. Ask an administrator for one.'
  };
  var login0 = V.login;
  V.login = function (step) {
    var v = login0(step);
    if (!remote()) return v;
    var page = function (title, sub, body) { v.html = A.authPage(title, sub, body); return v; };
    if (step === 'first' && S.meta && S.meta.setup) {
      return page('Set Up Atlas', 'You are the first one here. Create the administrator account.', '<form id="first-form"><label class="field"><span>Setup code</span><input type="text" id="first-code" autocomplete="off" required autofocus placeholder="XXXX-XXXX-XXXX"></label><p class="note" style="margin:-8px 0 16px">The server printed it when it started. Look in its output or log.</p>' +
        '<label class="field"><span>Your name</span><input type="text" id="first-name" autocomplete="name" required></label><label class="field"><span>Email</span><input type="email" id="first-mail" autocomplete="username" required></label><label class="field"><span>Password (at least 8 characters)</span><input type="password" id="first-pass" autocomplete="new-password" minlength="8" required></label>' +
        '<button type="submit" class="btn btn--primary btn--block">Create account</button></form>');
    }
    if (step === 'code' && S.password) {
      return page('One more step', 'Enter the 6-digit code from your authenticator app', '<form id="login-code"><label class="field"><span>Code</span><input type="text" id="login-otp" class="auth__code" inputmode="numeric" autocomplete="one-time-code" maxlength="20" required autofocus></label>' +
        '<button type="submit" class="btn btn--primary btn--block">Sign in</button><div class="auth__links"><a href="#/login">← Back</a></div><p class="note">No phone at hand? Enter one of your recovery codes.</p></form>');
    }
    if (step === 'setup' && S.codes) return page('Save these codes', 'Each one signs you in once if you lose your phone', codesBody() + btn('I saved them', 'signin-done', '', 'check', 'btn--primary btn--block'));
    if (step === 'setup' && S.setup) return page('Protect your account', 'Your administrator requires two-factor sign-in', '<form id="setup-code">' + setupBody() + '<button type="submit" class="btn btn--primary btn--block">Turn on</button></form>');
    if (step === 'forgot') return page('New password', 'We send you a link to choose one', '<form id="forgot-form"><label class="field"><span>Email</span><input type="email" id="forgot-mail" autocomplete="username" required autofocus value="' + esc(A.loginEmail || '') + '"></label><button type="submit" class="btn btn--primary btn--block">Send link</button><div class="auth__links"><a href="#/login">← Back</a></div></form>');
    if (step === 'welcome') {
      var who = S.welcome; if (!who) { S.welcome = { wait: true }; Api.request('POST', '/api/auth/token', { token: welcomeToken() }, { noRedirect: true }).then(function (r) { S.welcome = r; A.render(); }, function (e) { S.welcome = { error: e.message }; A.render(); }); }
      if (!who || who.wait) return page('One moment', '', '');
      if (who.error) return page('This link does not work', esc(who.error), '<div class="auth__links" style="justify-content:center"><a href="#/login">To sign-in</a></div>');
      return page(who.kind === 'invite' ? 'Welcome, ' + esc(who.name) : 'New password', esc(who.email), '<form id="welcome-form"><label class="field"><span>Choose a password (at least 8 characters)</span><input type="password" id="welcome-pass" autocomplete="new-password" minlength="8" required autofocus></label><label class="field"><span>Once more</span><input type="password" id="welcome-again" autocomplete="new-password" required></label><button type="submit" class="btn btn--primary btn--block">Save</button></form>');
    }
    if (step) { setTimeout(function () { location.hash = '#/login'; }); return v; }
    var why = /[?&]sso=(\w+)/.exec(location.hash);
    if (S.meta && S.meta.sso) v.html = v.html.replace('</form>', function () { return '</form><a class="btn btn--block auth__sso" href="/api/auth/sso/start">Sign in with ' + esc(S.meta.sso) + '</a>'; });
    if (S.meta && S.meta.passkeys && A.passkey.supported()) v.html = v.html.replace('</form>', function () { return '</form>' + btn('Sign in with a passkey', 'passkey-signin', '', 'key', 'btn--block auth__sso'); });
    if (why && WHY[why[1]]) v.html = v.html.replace('<form', function () { return '<p class="auth__alert" role="alert">' + WHY[why[1]] + '</p><form'; });
    return v;
  };
  function welcomeToken() { return (/[?&]token=([\w-]+)/.exec(location.hash) || [])[1] || ''; }
  function refused(e) {
    var form = document.querySelector('.auth form'), old = form && form.querySelector('.auth__alert'); if (old) old.remove();
    if (form) form.insertAdjacentHTML('afterbegin', '<p class="auth__alert" role="alert">' + esc(Api.words(e)) + '</p>'); else A.toast(Api.words(e), true);
  }
  function passkeyIn(el) {
    var keep = document.getElementById('login-keep'); A.loginKeep = !!(keep && keep.checked); el.disabled = true;
    A.passkey.signIn({ remember: A.loginKeep }).then(finish, refused).then(function () { el.disabled = false; });
  }
  function signIn(code) {
    return Api.post('/api/auth/login', { email: A.loginEmail || '', password: S.password, code: code || undefined, remember: !!A.loginKeep }).then(function (r) {
      if (!r.setUpTwoFactor) return finish();
      return Api.post('/api/auth/2fa/setup', { password: S.password }).then(function (s) { S.setup = s; S.codes = null; location.hash = '#/login/setup'; });
    }).catch(function (e) {
      if (e.code === 'otp_required') { location.hash = '#/login/code'; return; }
      refused(e);
      var again = document.getElementById('login-password'); if (again) again.select();
      var otp = document.getElementById('login-otp'); if (otp) { otp.value = ''; otp.focus(); }
    });
  }
  function finish() {
    S.password = ''; S.setup = S.codes = S.me = null;
    return A.loadRemote().then(function (ok) { if (!ok) { A.toast('Your data could not be loaded. Try again'); return; } A.setSignedIn(true); A.onIdleStart(); A.go('#/login'); });
  }
  A.submitLogin = function (password) { S.password = password; signIn(); };
  A.extraSubmit = function (form) {
    if (form.id === 'login-code') signIn(val('login-otp'));
    else if (form.id === 'setup-code') enable().then(function (ok) { if (ok) A.render(); });
    else if (form.id === 'first-form') Api.try(Api.post('/api/auth/setup', { code: val('first-code'), name: val('first-name'), email: val('first-mail'), password: document.getElementById('first-pass').value }), null).then(function (r) { if (r) { S.meta.setup = false; finish(); } });
    else if (form.id === 'profile-form') saveProfile();
    else if (form.id === 'forgot-form') Api.try(Api.post('/api/auth/forgot', { email: val('forgot-mail') }), 'If there is an account for this address, a mail is on its way').then(function (r) { if (r) location.hash = '#/login'; });
    else if (form.id === 'welcome-form') {
      var pass = document.getElementById('welcome-pass').value;
      if (pass !== document.getElementById('welcome-again').value) { A.toast('The two passwords differ'); return; }
      Api.try(Api.request('POST', '/api/auth/reset', { token: welcomeToken(), password: pass }, { noRedirect: true }), 'Password saved').then(function (r) { if (r) { S.welcome = null; A.loginEmail = r.email; A.submitLogin(pass); } });
    }
  };

  /* ================= two-factor ================= */
  function setupBody() {
    return '<div class="twofa"><p>Scan this with an authenticator app, such as Microsoft or Google Authenticator, Bitwarden or 1Password.</p>' + QR.svg(S.setup.uri, 190, 'QR code for your authenticator app') +
      '<p class="small">No camera? Enter this key: <span class="mono twofa__key">' + S.setup.secret.replace(/(.{4})(?=.)/g, '$1 ') + '</span></p></div>' +
      '<label class="field"><span>The 6-digit code it shows</span><input type="text" id="setup-otp" name="code" class="auth__code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required></label>';
  }
  function codesBody() {
    return '<ul class="codes mono">' + S.codes.map(function (c) { return '<li>' + c + '</li>'; }).join('') + '</ul><p class="btn-group codes__tools"><button type="button" class="btn" data-act="copy" data-text="' + S.codes.join('\n') + '">' + icon('copy', 'icon--sm') + 'Copy</button>' + btn('Download', 'codes-file', '', 'file') + '</p>';
  }
  function enable() {
    return Api.try(Api.post('/api/auth/2fa/enable', { code: val('setup-otp') }), 'Two-factor sign-in is on').then(function (r) { if (r) { S.codes = r.recoveryCodes; S.setup = null; } return !!r; });
  }
  function showCodes() { A.modal({ title: 'Recovery codes', cancel: 'Done', body: '<p>Each code signs you in once if you lose your phone. Keep them somewhere safe; Atlas shows them only now.</p>' + codesBody() }); }
  /* Asks for the password, sends the request, and hands over the answer. */
  function withPassword(title, text, submit, url, then) {
    A.modal({ title: title, submit: submit, body: '<p>' + text + '</p>' + secretField('Your password', 'password', 'current-password'),
      onSubmit: function (d) { Api.try(Api.post(url, { password: d.password }), null).then(function (r) { if (r) then(r); }); return false; } });
  }
  function secretField(label, name, auto) { return '<label class="field"><span>' + label + '</span><input type="password" name="' + name + '" autocomplete="' + auto + '" required></label>'; }
  function turnOn() {
    withPassword('Turn on two-factor', 'After your password, Atlas will ask for a code from an app on your phone.', 'Continue', '/api/auth/2fa/setup', function (s) {
      S.setup = s;
      A.modal({ title: 'Turn on two-factor', submit: 'Turn on', body: setupBody(), onSubmit: function () { enable().then(function (ok) { if (ok) { showCodes(); loadMe(); } }); return false; } });
    });
  }

  /* ================= passkeys ================= */
  function passkeyCard(u) {
    return '<section class="card"><h2>Passkeys</h2><p class="muted" style="margin-bottom:12px">Sign in with your fingerprint, face or device PIN instead of your password and code.</p>' +
      u.passkeys.map(function (p) { return '<div class="line"><span><strong>' + esc(p.name) + '</strong><br><span class="muted small">Added ' + A.date(p.created) + ' · ' + (p.last ? 'last used ' + A.ago(p.last) : 'not used yet') + (p.synced ? ' · synced between your devices' : '') + '</span></span><button type="button" class="btn btn--ghost btn--icon btn--danger" data-act="passkey-del" data-id="' + esc(p.id) + '" aria-label="Remove ' + esc(p.name) + '">' + icon('trash', 'icon--sm') + '</button></div>'; }).join('') +
      (A.passkey.supported() ? '<p' + (u.passkeys.length ? ' style="margin-top:12px"' : '') + '>' + btn('Add a passkey', 'passkey-add', '', 'plus') + '</p>' : '<p class="note">This browser cannot add one here. Passkeys need a current browser and an address that starts with https.</p>') + '</section>';
  }
  function addPasskey() {
    A.modal({ title: 'Add a passkey', submit: 'Continue', body: '<p>After your password, your browser asks where to keep the passkey.</p>' + secretField('Your password', 'password', 'current-password') + A.field('Name', 'name', A.passkey.guess(), { required: true }),
      onSubmit: function (d) {
        A.passkey.add(d.password, d.name).then(function (r) { S.me = r.user; if (S.meta) S.meta.passkeys = true; A.closeModal(); A.toast('Passkey added'); A.render(); }, function (e) { if (!e.ended && !A.showErrors(e)) A.toast(Api.words(e), true); });
        return false;
      } });
  }

  /* ================= profile page ================= */
  function loadMe() { return Api.get('/api/auth/me').then(function (r) { S.me = r.user; A.db.user.timezone = r.user.timezone; if (/^#\/profile/.test(location.hash)) A.render(); }, function () {}); }
  function zones(cur) {
    var here = Intl.DateTimeFormat().resolvedOptions().timeZone, all = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [];
    if (cur && all.indexOf(cur) < 0) all = [cur].concat(all);
    return '<option value="">Same as this device (' + esc(here.replace(/_/g, ' ')) + ')</option>' + all.map(function (z) { return '<option value="' + esc(z) + '"' + (z === cur ? ' selected' : '') + '>' + esc(z.replace(/_/g, ' ')) + '</option>'; }).join('');
  }
  V.profile = function () {
    var u = S.me; if (!u) loadMe();
    var body = !u ? '<p class="muted">Loading…</p>' : '<div class="settings">' +
      '<section class="card"><h2>Picture</h2><div class="line">' + A.avatar(u.name, 'avatar--lg') + '<span class="btn-group"><label class="btn">' + icon('camera', 'icon--sm') + 'Choose a picture<input type="file" class="sr-only" accept="image/png,image/jpeg,image/webp" data-act="avatar-file"></label>' + (u.avatar ? btn('Remove', 'avatar-del', '', 'trash') : '') + '</span></div></section>' +
      '<section class="card"><h2>Details</h2><form id="profile-form"><label class="field"><span>Full name</span><input type="text" id="me-name" autocomplete="name" maxlength="120" required value="' + esc(u.name) + '"></label>' +
      '<label class="field"><span>Email</span><input type="email" id="me-email" autocomplete="email" required value="' + esc(u.email) + '"' + (u.hasPassword ? '' : ' readonly') + '>' + (u.hasPassword ? '' : '<span class="small muted" style="font-weight:400">Comes from single sign-on</span>') + '</label>' +
      '<label class="field"><span>Time zone</span><select id="me-zone">' + zones(u.timezone) + '</select></label><button type="submit" class="btn btn--primary">' + icon('check', 'icon--sm') + 'Save</button></form></section>' +
      (u.hasPassword ? '<section class="card"><h2>Password</h2><p class="muted" style="margin-bottom:12px">Changing it signs you out everywhere else.</p>' + btn('Change password', 'me-password', '', 'key') + '</section>' +
        '<section class="card"><h2>Two-factor sign-in</h2>' + (u.twoFactor ? '<p><span class="pill pill--ok">On</span> ' + u.recoveryLeft + ' recovery code' + (u.recoveryLeft === 1 ? '' : 's') + ' left</p><p class="btn-group" style="margin-top:12px">' + btn('New recovery codes', 'me-codes', '', 'redo') + (A.db.settings.require2fa ? '' : btn('Turn off', 'me-2fa-off', '', 'x', 'btn--danger')) + '</p>'
          : '<p class="muted" style="margin-bottom:12px">A code from your phone, on top of your password. It keeps others out even if they learn the password.</p>' + btn('Turn on', 'me-2fa-on', '', 'lock', 'btn--primary')) + '</section>' + passkeyCard(u)
        : '<section class="card"><h2>Sign-in</h2><p>You sign in with ' + esc(S.meta && S.meta.sso || 'single sign-on') + '. Password and second factor are managed there.</p></section>') + '</div>';
    return { nav: '', title: 'Profile', html: '<div class="page"><div class="titlebar"><div class="titlebar__name"><h1>Profile</h1></div></div>' + body + '</div>' };
  };
  function saveProfile() {
    var body = { name: val('me-name').replace(/\s+/g, ' '), timezone: val('me-zone') }, email = val('me-email');
    if (email.toLowerCase() === S.me.email.toLowerCase()) return send(body);
    body.email = email;
    A.modal({ title: 'Change your email', submit: 'Change', body: '<p>From now on you sign in with <strong>' + esc(email) + '</strong>.</p>' + secretField('Your password', 'password', 'current-password'), onSubmit: function (d) { body.password = d.password; send(body); return false; } });
  }
  function send(body) { return Api.try(Api.put('/api/auth/profile', body), 'Profile saved').then(function (r) { if (r) { S.me = r.user; A.closeModal(); return refresh(); } }); }
  function refresh() { return A.loadRemote().then(function () { A.render(); }); }
  function picture(image, text) { return Api.try(Api.put('/api/auth/avatar', { image: image }), text).then(function (r) { if (r) { S.me = r.user; return refresh(); } }); }
  /* Cut to a square and shrunk here, so a photo from a phone becomes a few kilobytes. */
  function shrink(file) {
    return createImageBitmap(file).then(function (b) {
      var n = 192, side = Math.min(b.width, b.height), c = document.createElement('canvas'); c.width = c.height = n;
      var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, n, n);
      g.drawImage(b, (b.width - side) / 2, (b.height - side) / 2, side, side, 0, 0, n, n);
      return c.toDataURL('image/jpeg', 0.86);
    });
  }
  var avatar0 = A.avatar;
  A.avatar = function (name, cls) {
    var src = remote() && A.db.avatars && Object.prototype.hasOwnProperty.call(A.db.avatars, name) && A.db.avatars[name];
    return src ? '<span class="avatar ' + (cls || '') + '" aria-hidden="true"><img src="' + esc(src) + '" alt=""></span>' : avatar0(name, cls);
  };

  /* ================= Admin > Security ================= */
  var MODES = [['all', 'All characters'], ['say', 'Letters only'], ['read', 'No look-alikes'], ['words', 'Words']];
  function loadSso() { if (!S.sso) { S.sso = {}; Api.get('/api/admin/sso').then(function (r) { S.sso = r; A.render(); }, function () {}); } return S.sso; }
  function options(list, cur) { return list.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === cur ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join(''); }
  A.authCards = function () {
    var s = A.db.settings, sso = loadSso(), g = A.pw.defaults();
    return '<section class="card"><h2>Signing in</h2><label class="check"><input type="checkbox" data-act="require-2fa"' + (s.require2fa ? ' checked' : '') + '>Require two-factor sign-in for everyone</label><p class="note">Whoever has not set it up does so at the next sign-in. Set up your own first, on your <a href="#/profile">profile</a>. If someone loses their phone, reset it under <a href="#/admin/users">Users</a>.</p>' +
      '<div class="line"><span><strong>Single sign-on</strong> <span class="pill' + (sso.enabled ? ' pill--ok' : '') + '">' + (sso.enabled ? 'On' : 'Off') + '</span><br><span class="muted small">' + (sso.enabled ? esc(sso.issuer) : 'OpenID Connect: Authentik, Microsoft Entra, Okta, Google, Keycloak') + '</span></span>' + btn('Configure', 'sso-edit', '', 'gear') + '</div>' +
      '<p class="note">After five wrong passwords an account has to wait, one minute at first and up to fifteen.</p></section>' +
      '<section class="card"><h2>Password generator</h2><p class="muted" style="margin-bottom:12px">What it starts with. Everyone can still change it each time.</p><label class="field"><span>Kind</span><select data-act="gen" data-key="mode">' + options(MODES, g.mode) + '</select></label>' +
      (g.mode === 'words' ? '<label class="field"><span>Words</span><input type="number" min="4" max="10" data-act="gen" data-key="words" value="' + g.words + '"></label><label class="field"><span>Between words</span><select data-act="gen" data-key="sep">' + options(A.pw.SEPARATORS, g.sep) + '</select></label>' +
        '<label class="check"><input type="checkbox" data-act="gen" data-key="caps"' + (g.caps ? ' checked' : '') + '>Alternate capitals</label><label class="check"><input type="checkbox" data-act="gen" data-key="number"' + (g.number ? ' checked' : '') + '>Include a number</label>'
        : '<label class="field"><span>Length</span><input type="number" min="8" max="64" data-act="gen" data-key="length" value="' + g.length + '"></label>') + '</section>';
  };
  function saveSecurity(patch, text) {
    return Api.try(Api.put('/api/admin/settings/security', patch), text).then(function (r) { if (r) Object.assign(A.db.settings, r); A.render(); });
  }
  function ssoForm() {
    var s = S.sso || {}, box = function (k, label) { return '<label class="check"><input type="checkbox" name="' + k + '"' + (s[k] ? ' checked' : '') + '>' + label + '</label>'; };
    var url = s.publicUrl || location.origin;
    A.modal({ title: 'Single sign-on', submit: 'Save', body:
      '<p>Create an OpenID Connect application at your provider and enter what it gives you. Allow this redirect address there:</p><p class="secret"><span class="mono" id="sso-callback">' + esc(url.replace(/\/+$/, '')) + '/api/auth/sso/callback</span></p>' +
      box('enabled', '<strong>Offer single sign-on</strong>') + A.field('Address people open Atlas with', 'publicUrl', url) + A.field('Issuer', 'issuer', s.issuer) + A.field('Client ID', 'clientId', s.clientId) +
      '<label class="field"><span>Client secret</span><input type="password" name="clientSecret" autocomplete="new-password" placeholder="' + (s.hasSecret ? 'Unchanged if left blank' : '') + '"></label>' + A.field('Name on the button', 'label', s.label) +
      box('autoCreate', 'Make an account for people Atlas does not know. They see no passwords until a group allows it') + box('trustEmail', 'Trust email addresses the provider does not mark as verified. Only if people cannot choose their own address there') + box('only', 'Everyone except administrators must use it'),
      onSubmit: function (d) {
        if (!d.clientSecret) delete d.clientSecret;
        Api.try(Api.put('/api/admin/sso', d), 'Single sign-on saved').then(function (r) { if (r) { S.sso = r; A.closeModal(); A.loadMeta().then(function () { A.render(); }); } });
        return false;
      } });
  }

  /* ================= hooks ================= */
  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    if (remote()) switch (act) {
      case 'signin-done': finish(); return;
      case 'codes-file': A.download('atlas-recovery-codes.txt', S.codes.join('\n') + '\n'); return;
      case 'avatar-del': picture('', 'Picture removed'); return;
      case 'passkey-signin': passkeyIn(el); return;
      case 'passkey-add': addPasskey(); return;
      case 'passkey-del':
        var key = S.me.passkeys.filter(function (p) { return p.id === el.getAttribute('data-id'); })[0]; if (!key) return;
        A.confirm('Remove passkey', 'Atlas will no longer accept “' + key.name + '”. Delete it on your device, too, so that it is not offered any more.', 'Remove', function () { Api.try(Api.del('/api/auth/passkeys?id=' + encodeURIComponent(key.id)), 'Passkey removed').then(function (r) { if (r) { S.me = r.user; A.render(); } }); }); return;
      case 'me-2fa-on': turnOn(); return;
      case 'me-2fa-off': withPassword('Turn off two-factor', 'Your password alone will be enough to sign in.', 'Turn off', '/api/auth/2fa/disable', function () { A.closeModal(); A.toast('Two-factor sign-in is off'); loadMe(); }); return;
      case 'me-codes': withPassword('New recovery codes', 'The old codes stop working.', 'Make new codes', '/api/auth/2fa/recovery-codes', function (r) { S.codes = r.recoveryCodes; showCodes(); loadMe(); }); return;
      case 'me-password':
        A.modal({ title: 'Change password', submit: 'Change', body: secretField('Current password', 'current', 'current-password') + secretField('New password (at least 8 characters)', 'next', 'new-password') + secretField('New password again', 'again', 'new-password'),
          onSubmit: function (d) {
            if (d.next !== d.again) { A.toast('The two new passwords differ'); return false; }
            Api.try(Api.post('/api/auth/password', { current: d.current, next: d.next }), 'Password changed').then(function (r) { if (r) A.closeModal(); }); return false;
          } }); return;
      case 'sso-edit': ssoForm(); return;
      case 'user-2fa':
        var u = A.find(A.db.users, el.getAttribute('data-id'));
        A.confirm('Reset two-factor and passkeys', 'Turn off two-factor and remove the passkeys of ' + u.name + '? They are signed out and can sign in with the password alone' + (A.db.settings.require2fa ? ', then have to set it up again.' : '.'), 'Reset', function () { Api.try(Api.del('/api/admin/users/' + u.id + '/2fa'), 'Two-factor and passkeys reset for ' + u.name).then(refresh); }); return;
    }
    return click0 && click0(act, el, e);
  };
  var change0 = A.extraChange;
  A.extraChange = function (act, el) {
    if (remote()) {
      if (act === 'require-2fa') { saveSecurity({ require2fa: el.checked }, el.checked ? 'Two-factor sign-in is required now' : 'Two-factor sign-in is optional now'); return; }
      if (act === 'gen') { var g = A.pw.defaults(), k = el.getAttribute('data-key'); g[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Math.min(+el.max, Math.max(+el.min, Math.round(+el.value) || 0)) : el.value; saveSecurity({ generator: g }, 'Saved'); return; }
      if (act === 'avatar-file') { if (el.files[0]) shrink(el.files[0]).then(function (img) { return picture(img, 'Picture saved'); }, function () { A.toast('This file is not a picture Atlas can read'); }); return; }
    }
    return change0 && change0(act, el);
  };
})();
