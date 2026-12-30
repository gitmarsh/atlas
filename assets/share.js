/* The page behind a share or request link, for people without an account. The token is in the #fragment, so it
   reaches the server only in the body of these requests. */
(function () {
  'use strict';
  var gate = document.getElementById('gate'), box = document.getElementById('share'), mode = document.getElementById('mode'), token = location.hash.slice(1);
  var dark = matchMedia('(prefers-color-scheme: dark)').matches, own = null, DOTS = '••••••••••';
  var LABEL = { url: 'Site', username: 'Username', password: 'Password', otp: 'One-time code', notes: 'Notes' };
  function node(tag, text, attrs) { var n = document.createElement(tag); if (text) n.textContent = text; Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); }); return n; }
  function fill(n, parts) { parts.forEach(function (p) { if (p) n.appendChild(p); }); return n; }
  /* One scene at a time: '' before the arch, 'is-open' through it, 'is-cold' when there is nothing any more. */
  function scene(name, n) {
    var first = !box.querySelector('h1');
    gate.className = 'gate ' + name; box.textContent = ''; box.appendChild(n); scrollTo(0, 0);
    var h = box.querySelector('h1'); h.tabIndex = -1; if (!first) h.focus({ preventScroll: true });
  }
  function words(name, title, parts) { scene(name, fill(node('div', '', { class: 'gate__words' }), [typeof title === 'string' ? node('h1', title) : title].concat(parts))); }
  function sheet(from, title, parts) { scene('is-open', fill(node('section', '', { class: 'gate__sheet' }), [from ? node('p', 'From ' + from, { class: 'gate__from' }) : null, node('h1', title)].concat(parts))); }
  /* With cookies: Atlas needs none here, but a sign-in page in front of it does. */
  function call(path, body) {
    return fetch('/api/public/' + (/^n\./.test(token) ? 'note' : 'link') + path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ token: token }, body)) })
      .then(function (r) { return r.json().catch(function () { throw new Error('Atlas cannot be reached from here. There may be a sign-in in front of it'); }).then(function (d) {
        if (r.ok) return d;
        var e = d.error || {}, x = new Error((e.details && e.details[Object.keys(e.details)[0]]) || e.message || 'Something went wrong'); x.gone = r.status === 404; throw x;
      }); });
  }
  function failed(e) {
    if (e.gone) words('is-cold', 'There is nothing here now', [node('p', 'This link has expired, or it was already used. If you still need it, ask the person who sent it for a new one.')]);
    else words('is-cold', 'This link does not work', [node('p', e.message + '. Ask the person who sent it' + (/reached/.test(e.message) ? '.' : ' for a new one.'))]);
  }
  function button(text, act, kind) { var b = node('button', text, { type: 'button', class: 'btn' + (kind ? ' btn--' + kind : '') }); b.onclick = act; return b; }
  function until(iso) { return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); }
  function quote(m) { return m ? node('blockquote', m, { class: 'gate__quote' }) : null; }
  function say(t) { var n = document.getElementById('said'); n.textContent = ''; setTimeout(function () { n.textContent = t; }, 50); }
  function copy(value, what) {
    if (!navigator.clipboard) return null; // browsers offer it over https only
    var timer, b = button('Copy', function () {
      navigator.clipboard.writeText(value).then(function () { b.textContent = 'Copied'; say('Copied'); clearTimeout(timer); timer = setTimeout(function () { b.textContent = 'Copy'; }, 1800); }, function () { b.textContent = 'Not copied'; say('Copy did not work. Select the text and copy it.'); });
    });
    if (what) b.setAttribute('aria-label', 'Copy ' + what.toLowerCase());
    return b;
  }
  /* "Done" takes what was opened off the page, so that it does not stay on a screen somebody walks away from. */
  function end(l) {
    return fill(node('div', '', { class: 'gate__end' }), [node('p', l.once ? 'Copy what you need first. You can’t come back to this page.' : 'You can open this link until ' + until(l.expires) + '.'), button('Done', function () {
      if (l.once) words('is-cold', 'There is nothing here now', [node('p', 'This link worked once, and it has been opened. If you still need what was in it, ask ' + (l.from || 'the person who sent it') + ' to send it again.')]);
      else words('', 'You can close this page', [node('p', 'The link works until ' + until(l.expires) + '.')]);
    }, 'primary')]);
  }
  /* Nothing is used up yet: who sent it, and how often it opens. */
  function ready(l, what, open) {
    var title = node('h1'), error = node('p', '', { class: 'gate__error', role: 'alert' }), b = button('Show it', function () {
      b.disabled = true; error.textContent = '';
      call('/open').then(open).catch(function (e) { if (e.gone) failed(e); else { b.disabled = false; error.textContent = e.message + '.'; } });
    }, 'primary');
    title.appendChild(node('span', l.from || 'Someone')); title.appendChild(document.createTextNode(' sent you ' + what));
    words('', title, [quote(l.message), node('p', l.once ? 'You can open it once. ' + (l.kind === 'note' ? 'It is deleted after that.' : 'The link stops working after that.') : 'You can open it until ' + until(l.expires) + '.'), b, error]);
  }

  function share(l) {
    ready(l, 'a login', function (r) {
      var list = node('dl', '', { class: 'gate__list' });
      Object.keys(LABEL).forEach(function (k) {
        if (!(k in r.values)) return;
        var v = r.values[k], secret = k === 'password' && v, value = node('dd', secret ? DOTS : v || 'Empty', { class: k === 'notes' ? 'is-long' : k === 'password' || k === 'otp' ? 'mono' : '' }), peek = null;
        if (secret) {
          peek = button('Show', function () { var on = value.textContent === DOTS; value.textContent = on ? v : DOTS; peek.textContent = on ? 'Hide' : 'Show'; peek.setAttribute('aria-label', peek.textContent + ' password'); }, 'ghost');
          peek.classList.add('gate__peek'); peek.setAttribute('aria-label', 'Show password');
        }
        list.appendChild(fill(node('div', '', { class: 'gate__item' }), [fill(node('div'), [node('dt', LABEL[k]), value]), peek, v ? copy(v, LABEL[k]) : null]));
      });
      sheet(l.from, r.name, [list, end(l)]);
    });
  }
  function secret(l) {
    ready(l, 'a secure note', function (r) {
      var c = copy(r.text);
      sheet(l.from, 'Secure note', [node('div', r.text, { class: 'gate__text' }), c ? fill(node('div', '', { class: 'gate__copy' }), [c]) : null, end(l)]);
    });
  }
  function request(l) {
    var form = node('form');
    l.fields.forEach(function (f) {
      var label = node('label', '', { class: 'field' }); label.appendChild(node('span', f === 'otp' ? 'One-time password key' : LABEL[f]));
      label.appendChild(node(f === 'notes' ? 'textarea' : 'input', '', f === 'notes' ? { name: f } : { name: f, type: 'text', autocomplete: 'off', spellcheck: 'false' })); form.appendChild(label);
    });
    var send = node('button', 'Send securely', { type: 'submit', class: 'btn btn--primary' }), error = node('p', '', { class: 'gate__error', role: 'alert' });
    form.appendChild(error);
    form.appendChild(fill(node('div', '', { class: 'gate__end' }), [node('p', 'What you enter is encrypted, and only they can see it. The link works until ' + until(l.expires) + '.'), send]));
    form.onsubmit = function (e) {
      e.preventDefault(); send.disabled = true; error.textContent = '';
      var body = {}; l.fields.forEach(function (f) { body[f] = form.elements[f].value.trim(); });
      call('/submit', body).then(function () { words('', 'Sent, thank you', [node('p', (l.from || 'The person who asked') + ' can see it in Atlas now. You can close this page.')]); }).catch(function (x) { if (x.gone) failed(x); else { send.disabled = false; error.textContent = x.message; } });
    };
    sheet('', (l.from || 'Someone') + ' asks for a login', [node('p', 'For “' + l.name + '”', { class: 'gate__for' }), quote(l.message), form]);
  }

  function look() {
    var tip = 'Switch to ' + (dark ? 'light' : 'dark') + ' mode', brand = document.getElementById('brand');
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    mode.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">' + (dark ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5"/>' : '<path d="M20 14A8 8 0 0110 4a8 8 0 1010 10z"/>') + '</svg>';
    mode.setAttribute('aria-label', tip); mode.title = tip; brand.textContent = '';
    brand.appendChild(node('img', '', own ? { src: own.src, alt: own.name } : { src: 'assets/brand/img/atlas-logo-' + (dark ? 'dark' : 'light') + '.webp', alt: 'Atlas by Ariat Systems', width: 150, height: 64 }));
  }
  mode.onclick = function () { dark = !dark; look(); };
  look();
  fetch('/api/meta', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (m) {
    var b = m.branding || {};
    if (b.signin) { own = { src: b.signin, name: m.instance }; look(); }
    if (b.css) document.head.appendChild(node('link', '', { rel: 'stylesheet', href: b.css }));
  }).catch(function () {});

  if (!token) failed(new Error('The address is incomplete'));
  else call('').then(function (l) { if (l.kind === 'note') secret(l); else if (l.kind === 'share') share(l); else request(l); }).catch(failed);
})();
