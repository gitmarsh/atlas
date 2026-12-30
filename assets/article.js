/* A knowledge-base article behind a public link. The token is in the #fragment, which browsers do not send along. */
(function () {
  'use strict';
  if (matchMedia('(prefers-color-scheme: dark)').matches) document.documentElement.setAttribute('data-theme', 'dark');
  var box = document.getElementById('article');
  function node(tag, text, cls) { var n = document.createElement(tag); n.textContent = text; if (cls) n.className = cls; return n; }
  function get(url) { return fetch(url, { credentials: 'same-origin' }).then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.error && d.error.message || 'Something went wrong'); return d; }); }); }
  get('/api/meta').then(function (m) {
    var b = document.getElementById('brand');
    if (m.branding && m.branding.signin) { var i = document.createElement('img'); i.src = m.branding.signin; i.alt = m.instance; b.appendChild(i); } else b.textContent = m.instance;
    if (m.branding && m.branding.css) { var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = m.branding.css; document.head.appendChild(l); }
  }).catch(function () {});
  get('/api/public/article?token=' + encodeURIComponent(location.hash.slice(1))).then(function (a) {
    var text = document.createElement('div'); text.className = 'rich'; text.innerHTML = window.cleanHtml(a.html);
    box.textContent = ''; box.appendChild(node('h1', a.name)); box.appendChild(node('p', 'Updated ' + new Date(a.updated).toLocaleDateString(undefined, { dateStyle: 'long' }), 'small muted')); box.appendChild(text);
    document.title = a.name;
  }).catch(function (e) { box.textContent = ''; box.appendChild(node('h1', 'This link does not work')); box.appendChild(node('p', e.message + '. Ask the person who sent it for a new one.')); });
})();
