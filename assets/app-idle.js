/* Signs out after the time set in Admin > Security. The server enforces it by the last request; this file tells the
   server about work that sends none (reading, typing), warns a minute before the end, and clears the screen at the end.
   Tabs share the time of the last activity, so working in one keeps the others open. */
(function () {
  'use strict';
  var A = window.App, KEY = 'atlas-last-active', WARN = 60000, told = 0, warning = false;
  function read() { try { return +localStorage.getItem(KEY) || 0; } catch (e) { return 0; } }
  var last = Date.now();
  function active() {
    if (warning || !A.remote || !A.signedIn()) return; /* once warned, only the button counts */
    var now = Date.now(); if (now - last < 1000) return;
    last = now; try { localStorage.setItem(KEY, String(now)); } catch (e) {}
    if (now - told > 60000) { told = now; Api.get('/api/auth/me', { noRedirect: true }).catch(function (e) { if (e.status === 401) end(); }); }
  }
  ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'].forEach(function (t) { document.addEventListener(t, active, { passive: true, capture: true }); });
  function forget() {
    if (A.aide) A.aide.clear();
    A.db = Object.assign(A.db, { companies: [], assets: [], passwords: [], articles: [], vault: [], processes: [], networks: [], racks: [], websites: [], scripts: [], ai: [], activity: [], flags: [], recents: [], favorites: [] });
  }
  A.forget = forget;
  /* The session is over, here or because it was ended elsewhere. Nothing of the workspace stays on the screen or in
     memory; only a form somebody was filling in waits behind a cover until they are back. */
  A.sessionEnded = function (why) {
    calm();
    if (!A.signedIn() || document.getElementById('again')) return;
    var keep = (A.modalDirty() || A.unsaved && A.unsaved()) && A.db.user && A.db.user.email, email = keep; warning = false;
    if (!keep) { A.closeModal(); A.setSignedIn(false, true); forget(); A.render(); A.toast(why, true); return; }
    forget(); document.getElementById('app').innerHTML = '';
    var d = document.createElement('dialog'); d.id = 'again'; d.className = 'again';
    d.innerHTML = '<form class="card"><h2>Sign in again</h2><p class="muted">' + A.esc(why.replace(/\.?$/, '.')) + ' What you entered is kept.</p><p class="form-alert" role="alert" hidden></p><label class="field"><span>Email</span><input type="email" value="' + A.esc(email) + '" readonly autocomplete="username"></label><label class="field"><span>Password</span><input type="password" name="p" autocomplete="current-password" required autofocus></label><label class="field" hidden><span>Code from your authenticator app</span><input type="text" name="c" inputmode="numeric" autocomplete="one-time-code"></label><div class="btn-group"><button type="submit" class="btn btn--primary">Sign In</button>' + (A.passkey.supported() ? '<button type="button" class="btn" data-passkey>Use a passkey</button>' : '') + '<button type="button" class="btn" data-leave>Discard and leave</button></div></form>';
    document.body.appendChild(d); d.showModal();
    var f = d.querySelector('form'), say = d.querySelector('.form-alert'), code = f.elements.c.closest('.field');
    d.addEventListener('cancel', function (e) { e.preventDefault(); });
    f.querySelector('[data-leave]').addEventListener('click', function () { d.remove(); A.closeModal(); A.setSignedIn(false, true); A.render(); });
    function back() { return A.loadRemote().then(function () { d.remove(); A.onIdleStart(); A.render(); document.getElementById('app').inert = !!document.getElementById('modal-form'); A.toast('You are back. Nothing was lost'); }); }
    var key = f.querySelector('[data-passkey]');
    if (key) key.addEventListener('click', function () { say.hidden = true; A.passkey.signIn({ email: email }).then(back).catch(function (x) { say.textContent = x.message; say.hidden = false; }); });
    f.addEventListener('submit', function (e) {
      e.preventDefault(); e.stopPropagation(); say.hidden = true;
      Api.post('/api/auth/login', { email: email, password: f.elements.p.value, code: f.elements.c.value || undefined }).then(function (r) {
        if (r.setUpTwoFactor) { location.reload(); return; }
        return back();
      }).catch(function (x) { if (x.code === 'otp_required') { code.hidden = false; f.elements.c.focus(); return; } say.textContent = x.message; say.hidden = false; });
    });
  };
  /* The question stands in a dialog of its own: a form that is open under it stays as it is. */
  function ask() {
    var d = document.createElement('dialog'); d.id = 'idle'; d.className = 'again again--over'; d.setAttribute('aria-labelledby', 'idle-title');
    d.innerHTML = '<div class="card"><h2 id="idle-title">Still there?</h2><p>You will be signed out in <strong id="idle-left"></strong> seconds.</p><button type="button" class="btn btn--primary">Stay signed in</button></div>';
    d.querySelector('button').addEventListener('click', stay);
    d.addEventListener('close', stay); /* Escape is a yes, too */
    document.body.appendChild(d); d.showModal();
  }
  function stay() { if (!warning) return; calm(); last = 0; active(); }
  function calm() { var d = document.getElementById('idle'); warning = false; if (d) d.remove(); }
  function end() { A.sessionEnded('You were signed out because Atlas was not used for a while'); }
  A.onIdleStart = function () { last = told = Date.now(); warning = false; try { localStorage.setItem(KEY, String(last)); } catch (e) {} };
  setInterval(function () {
    if (!A.remote || !A.signedIn() || !A.db.settings) return;
    var limit = (A.db.settings.idleMinutes || 10080) * 60000, left = limit - (Date.now() - Math.max(last, read()));
    if (left <= 0) return end();
    if (left > WARN) { if (warning) calm(); return; } /* someone went on in another tab */
    if (document.getElementById('again')) return;
    if (!warning) { warning = true; ask(); }
    var out = document.getElementById('idle-left'); if (out) out.textContent = Math.ceil(left / 1000);
  }, 1000);
})();
