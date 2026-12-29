/* The page behind a share or request link, for people without an account. The token is in the #fragment, so it
   reaches the server only in the body of these requests. */
(function () {
  'use strict';
  var box = document.getElementById('share'), token = location.hash.slice(1);
  var LABEL = { username: 'Username', password: 'Password', url: 'URL', notes: 'Notes', otp: 'One-time code' };
  function node(tag, text, attrs) { var n = document.createElement(tag); if (text) n.textContent = text; Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); }); return n; }
  function put() { box.textContent = ''; Array.prototype.forEach.call(arguments, function (n) { if (n) box.appendChild(n); }); }
  /* With cookies: Atlas needs none here, but a sign-in page in front of it does. */
  function call(path, body) {
    return fetch('/api/public/' + (/^n\./.test(token) ? 'note' : 'link') + path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ token: token }, body)) })
      .then(function (r) { return r.json().catch(function () { throw new Error('Atlas cannot be reached from here. There may be a sign-in in front of it'); }).then(function (d) { if (!r.ok) { var e = d.error || {}; throw new Error((e.details && e.details[Object.keys(e.details)[0]]) || e.message || 'Something went wrong'); } return d; }); });
  }
  function failed(e) { put(node('h1', 'This link does not work'), node('p', e.message + '. Ask the person who sent it' + (/reached/.test(e.message) ? '.' : ' for a new one.'))); }
  function button(text, act) { var b = node('button', text, { type: 'button', class: 'btn btn--primary' }); b.onclick = act; return b; }
  function until(iso) { return new Date(iso).toLocaleString(); }
  function say(m) { return m ? node('blockquote', m, { class: 'share__msg' }) : null; }

  function share(l) {
    var b = button('Show it', function () {
      b.disabled = true;
      call('/open').then(function (r) {
        var list = node('dl');
        Object.keys(r.values).forEach(function (k) {
          var dd = node('dd'), v = r.values[k], text = node('span', v || '—', { class: k === 'notes' ? 'share__notes' : 'mono' });
          dd.appendChild(text);
          if (v && navigator.clipboard) { var c = node('button', 'Copy', { type: 'button', class: 'btn btn--ghost' }); c.onclick = function () { navigator.clipboard.writeText(v).then(function () { c.textContent = 'Copied'; }); }; dd.appendChild(c); }
          list.appendChild(node('dt', LABEL[k])); list.appendChild(dd);
        });
        put(node('h1', r.name), list, node('p', l.once ? 'This link has now stopped working. Save what you need before you close this page.' : 'This link works until ' + until(l.expires) + '.', { class: 'note' }));
      }).catch(failed);
    });
    put(node('h1', (l.from || 'Someone') + ' shared a login with you'), say(l.message), node('p', l.once ? 'You can open it once. It is gone after that.' : 'You can open it until ' + until(l.expires) + '.'), b);
  }
  function secret(l) {
    var b = button('Show it', function () {
      b.disabled = true;
      call('/open').then(function (r) {
        var text = node('pre', r.text, { class: 'share__note' }), c = navigator.clipboard ? button('Copy', function () { navigator.clipboard.writeText(r.text).then(function () { c.textContent = 'Copied'; }); }) : null;
        put(node('h1', 'Secure note'), text, c, node('p', l.once ? 'This note is deleted now. Save what you need before you close this page.' : 'You can open it until ' + until(l.expires) + '.', { class: 'note' }));
      }).catch(failed);
    });
    put(node('h1', (l.from || 'Someone') + ' sent you a secure note'), node('p', l.once ? 'You can open it once. It is deleted after that.' : 'You can open it until ' + until(l.expires) + '.'), b);
  }
  function request(l) {
    var form = node('form');
    l.fields.forEach(function (f) {
      var label = node('label', '', { class: 'field' }); label.appendChild(node('span', f === 'otp' ? 'One-time password key' : LABEL[f]));
      label.appendChild(node(f === 'notes' ? 'textarea' : 'input', '', f === 'notes' ? { name: f } : { name: f, type: 'text', autocomplete: 'off', spellcheck: 'false' })); form.appendChild(label);
    });
    var send = node('button', 'Send securely', { type: 'submit', class: 'btn btn--primary' }), error = node('p', '', { class: 'share__error', role: 'alert' });
    form.appendChild(error); form.appendChild(send);
    form.onsubmit = function (e) {
      e.preventDefault(); send.disabled = true; error.textContent = '';
      var body = {}; l.fields.forEach(function (f) { body[f] = form.elements[f].value.trim(); });
      call('/submit', body).then(function () { put(node('h1', 'Sent'), node('p', 'Thank you. ' + (l.from || 'The sender') + ' can see it in Atlas now. You can close this page.')); }).catch(function (x) { send.disabled = false; error.textContent = x.message; });
    };
    put(node('h1', (l.from || 'Someone') + ' asks for the login “' + l.name + '”'), say(l.message), node('p', 'What you enter is encrypted and only visible to them. The link works until ' + until(l.expires) + '.'), form);
  }
  if (!token) failed(new Error('The address is incomplete'));
  else call('').then(function (l) { if (l.kind === 'note') secret(l); else if (l.kind === 'share') share(l); else request(l); }).catch(failed);
})();
