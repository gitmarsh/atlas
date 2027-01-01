/* Passkeys in the browser: turns what the server sends into what navigator.credentials takes, and back. The pages that
   use it are in app-account.js and app-idle.js. */
(function () {
  'use strict';
  var A = window.App, P = A.passkey = {};
  /* Only on https or localhost: elsewhere the browser has no such thing. */
  P.supported = function () { return !!(A.remote && window.PublicKeyCredential && navigator.credentials); };
  function bytes(s) { return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), function (c) { return c.charCodeAt(0); }); }
  function text(buffer) { return btoa(Array.from(new Uint8Array(buffer), function (b) { return String.fromCharCode(b); }).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function answer(c, parts) {
    var r = {}; parts.forEach(function (k) { if (c.response[k]) r[k] = text(c.response[k]); });
    return { id: c.id, rawId: text(c.rawId), type: c.type, clientExtensionResults: {}, response: r };
  }
  function sentence(e) {
    if (e.name === 'InvalidStateError') return new Error('This device already has a passkey for your account');
    if (e.name === 'NotAllowedError' || e.name === 'AbortError') { var quiet = new Error('No passkey was used. Try again when you are ready'); quiet.cancelled = true; return quiet; }
    return new Error('Your browser could not use a passkey here');
  }
  P.add = function (password, name) {
    return Api.post('/api/auth/passkeys/options', { password: password }).then(function (o) {
      o.challenge = bytes(o.challenge); o.user.id = bytes(o.user.id);
      o.excludeCredentials = (o.excludeCredentials || []).map(function (c) { return Object.assign({}, c, { id: bytes(c.id) }); });
      return navigator.credentials.create({ publicKey: o }).catch(function (e) { throw sentence(e); });
    }).then(function (c) {
      var a = answer(c, ['clientDataJSON', 'attestationObject']); if (c.response.getTransports) a.response.transports = c.response.getTransports();
      return Api.post('/api/auth/passkeys', { name: name, response: a });
    });
  };
  /* opts: remember, and email if it has to be a certain person. */
  P.signIn = function (opts) {
    return Api.request('POST', '/api/auth/passkeys/login/options', {}, { noRedirect: true }).then(function (o) {
      o.challenge = bytes(o.challenge); delete o.allowCredentials;
      return navigator.credentials.get({ publicKey: o }).catch(function (e) { throw sentence(e); });
    }).then(function (c) {
      return Api.request('POST', '/api/auth/passkeys/login', Object.assign({ response: answer(c, ['clientDataJSON', 'authenticatorData', 'signature', 'userHandle']) }, opts), { noRedirect: true });
    });
  };
  /* What to call it: the device it is most likely on. */
  P.guess = function () {
    var u = navigator.userAgent, d = [[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows PC'], [/Macintosh/, 'Mac'], [/CrOS/, 'Chromebook'], [/Linux/, 'Linux PC']].filter(function (x) { return x[0].test(u); })[0];
    return d ? d[1] : 'Passkey';
  };
})();
