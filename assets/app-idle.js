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
  function end() {
    warning = false; A.closeModal(); A.setSignedIn(false);
    A.db = Object.assign(A.db, { companies: [], assets: [], passwords: [], articles: [], vault: [], processes: [], networks: [], racks: [], websites: [], activity: [], flags: [], recents: [], favorites: [] });
    A.render(); A.toast('You were signed out because Atlas was not used for a while');
  }
  A.onIdleStart = function () { last = told = Date.now(); warning = false; try { localStorage.setItem(KEY, String(last)); } catch (e) {} };
  setInterval(function () {
    if (!A.remote || !A.signedIn() || !A.db.settings) return;
    var limit = (A.db.settings.idleMinutes || 10080) * 60000, left = limit - (Date.now() - Math.max(last, read()));
    if (left <= 0) return end();
    if (left > WARN) { if (warning) { warning = false; A.closeModal(); } return; } /* someone went on in another tab */
    if (!warning) {
      warning = true;
      A.modal({ title: 'Still there?', cancel: 'Stay signed in', body: '<p>You will be signed out in <strong id="idle-left"></strong> seconds.</p>' });
    }
    var out = document.getElementById('idle-left'); if (out) out.textContent = Math.ceil(left / 1000);
    else { warning = false; last = 0; active(); } /* the dialog was closed: that is a yes */
  }, 1000);
})();
