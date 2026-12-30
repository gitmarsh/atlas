/* Backend access. Every call returns parsed JSON or throws an ApiError with {status, code, message, details}.
   A 401 sends the user to #/login. Without a server (opened as plain files) the prototype keeps using its seed. */
(function () {
  'use strict';
  var Api = window.Api = {};
  function fail(status, body) {
    var e = new Error((body && body.error && body.error.message) || 'Request failed (' + status + ')');
    e.status = status; e.code = body && body.error && body.error.code; e.details = body && body.error && body.error.details;
    return e;
  }
  /* Resolves true once a backend answers /api/health. Cached after the first answer. */
  Api.probe = function () {
    if (!Api._probe) Api._probe = fetch('/api/health', { credentials: 'same-origin' }).then(function (r) { return r.ok; }, function () { return false; });
    return Api._probe;
  };
  /* The server names the version of the page with every answer. When that changes, this tab still runs the old one. */
  var running = '';
  function versionOf(r) { var v = r.headers.get('X-Atlas-Version'); if (!v || v === running) return; if (!running) { running = v; return; } if (Api.outdated !== v) { Api.outdated = v; App.updated(); } }
  /* Asks for the page, not for data: that does not count as activity, which would keep a session alive. */
  Api.checkVersion = function () { if (running && !Api.outdated && !document.hidden) fetch('/index.html', { method: 'HEAD', cache: 'no-store' }).then(versionOf, function () {}); };
  document.addEventListener('visibilitychange', Api.checkVersion); setInterval(Api.checkVersion, 300000);
  /* How many requests are under way, and what waits for the last of them. */
  Api.active = 0; var waiting = [];
  Api.whenIdle = function (f) { waiting.push(f); };
  /* opts.noRedirect: a 401 is reported to the caller instead of sending the user to #/login. */
  Api.request = function (method, url, body, opts) {
    opts = opts || {};
    Api.active++;
    var over = function () { if (--Api.active === 0) { var w = waiting; waiting = []; setTimeout(function () { w.forEach(function (f) { f(); }); }); } };
    var asked = fetch(url, {
      method: method, credentials: 'same-origin', headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    }).catch(function () { var e = new Error('Atlas cannot be reached. What you entered is still here. Try again in a moment'); e.offline = true; throw e; }).then(function (r) {
      versionOf(r);
      return r.text().then(function (text) {
        var data = null; try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
        if (r.status === 401 && !/\/api\/auth\/(login|setup)/.test(url) && !opts.noRedirect) { App.sessionEnded('Your session has ended. Sign in again to go on.'); var gone = fail(r.status, data); gone.ended = true; throw gone; }
        if (r.status === 403 && data && data.error && data.error.code === 'portal_only') { location.href = '/portal.html'; throw fail(r.status, data); }
        if (r.status === 403 && data && data.error && data.error.code === 'two_factor_required') { App.setSignedIn(false); location.hash = '#/login'; }
        if (r.status >= 400) throw fail(r.status, data);
        return data;
      });
    });
    asked.then(over, over);
    return asked;
  };
  Api.get = function (url, opts) { return Api.request('GET', url, undefined, opts); };
  Api.post = function (url, body) { return Api.request('POST', url, body === undefined ? {} : body); };
  Api.put = function (url, body) { return Api.request('PUT', url, body); };
  Api.del = function (url) { return Api.request('DELETE', url); };
  /* One sentence for a failure. Details are per field; without a form to put them on, the first that is a sentence will do. */
  Api.words = function (e) { var d = e.details || {}, k = Object.keys(d).filter(function (x) { return / /.test(d[x]); })[0]; return k ? d[k] : e.message || 'Request failed'; };
  /* Runs an API mutation and reports the outcome through the toast. Returns the data or null. */
  Api.try = function (promise, okText) {
    return promise.then(function (data) { if (okText) App.toast(okText); return data; },
      function (e) { if (!e.ended && !App.showErrors(e)) App.toast(Api.words(e), true); return null; });
  };

  /* The same request for many records, one after another. One that fails does not stop the rest, and the message says how many
     were done and why the others were not. Gives back the ids that were done. `o.all`: what to say when all were; `o.undo` gets those ids. */
  Api.many = function (ids, call, done, o) {
    var ok = [], bad = null; o = o || {};
    return ids.reduce(function (before, id) {
      return before.then(function () { return bad && bad.ended ? null : call(id).then(function () { ok.push(id); }, function (e) { if (!bad || e.ended) bad = e; }); });
    }, Promise.resolve()).then(function () {
      var back = o.undo && ok.length ? { undo: function () { o.undo(ok); } } : null;
      if (!bad) App.toast(o.all || ids.length + ' ' + done, back);
      else if (!bad.ended && (ok.length || !App.showErrors(bad))) App.toast((ids.length > 1 ? ok.length + ' of ' + ids.length + ' ' + done + '. ' : '') + Api.words(bad), true);
      return ok;
    });
  };

})();
