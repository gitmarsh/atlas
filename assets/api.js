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
  /* opts.noRedirect: a 401 is reported to the caller instead of sending the user to #/login. */
  Api.request = function (method, url, body, opts) {
    opts = opts || {};
    return fetch(url, {
      method: method, credentials: 'same-origin', headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    }).then(function (r) {
      return r.text().then(function (text) {
        var data = null; try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
        if (r.status === 401 && !/\/api\/auth\/login/.test(url) && !opts.noRedirect) { location.hash = '#/login'; throw fail(r.status, data); }
        if (r.status === 403 && data && data.error && data.error.code === 'portal_only') { location.href = '/portal.html'; throw fail(r.status, data); }
        if (r.status === 403 && data && data.error && data.error.code === 'two_factor_required') { App.setSignedIn(false); location.hash = '#/login'; }
        if (r.status >= 400) throw fail(r.status, data);
        return data;
      });
    });
  };
  Api.get = function (url, opts) { return Api.request('GET', url, undefined, opts); };
  Api.post = function (url, body) { return Api.request('POST', url, body === undefined ? {} : body); };
  Api.put = function (url, body) { return Api.request('PUT', url, body); };
  Api.del = function (url) { return Api.request('DELETE', url); };
  /* Runs an API mutation and reports the outcome through the toast. Returns the data or null. */
  Api.try = function (promise, okText) {
    return promise.then(function (data) { if (okText) App.toast(okText); return data; },
      function (e) { App.toast(e.details && e.details[Object.keys(e.details)[0]] || e.message || 'Request failed'); return null; });
  };

})();
