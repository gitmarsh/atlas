/* Formatted texts are shown through this: a list of allowed tags, attributes and addresses. Whatever is not on it is
   dropped, its words stay. The page's content policy already stops scripts; this also stops fake forms and overlays. */
(function () {
  'use strict';
  var TAGS = 'p br b strong i em u s strike del ins sub sup mark kbd h1 h2 h3 h4 h5 h6 ul ol li blockquote pre code a img table thead tbody tfoot tr th td caption hr div span figure figcaption details summary dl dt dd iframe'.split(' ');
  var GONE = 'script style template object embed noscript svg math form textarea select button input title head link meta'.split(' ');
  var ATTRS = { a: ['href', 'title'], img: ['src', 'alt', 'title', 'width', 'height'], td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'], ol: ['start'], iframe: ['src', 'width', 'height', 'title'] };
  var STYLE = { 'text-align': /^(left|right|center|justify)$/, 'color': /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]{3,20})$/i, 'background-color': /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]{3,20})$/i };
  var LINK = /^(https?:|mailto:|tel:|ftp:|#|\/(?!\/))/i, PICTURE = /^(https:\/\/|\/api\/|data:image\/(png|jpeg|gif|webp);base64,)/i;

  function walk(from, to, doc, opts) {
    Array.prototype.forEach.call(from.childNodes, function (n) {
      if (n.nodeType === 3) { to.appendChild(doc.createTextNode(n.nodeValue)); return; }
      if (n.nodeType !== 1) return;
      var tag = n.nodeName.toLowerCase(), src = (n.getAttribute('src') || '').trim();
      if (GONE.indexOf(tag) >= 0) return;
      if (tag === 'img' && !PICTURE.test(src)) return;
      if (tag === 'iframe' && !(opts.frames || []).some(function (f) { return src === f || src.indexOf(f.replace(/\/*$/, '/')) === 0; })) return;
      if (TAGS.indexOf(tag) < 0 || (tag === 'a' && !LINK.test((n.getAttribute('href') || '').trim()))) { walk(n, to, doc, opts); return; }
      var out = doc.createElement(tag);
      (ATTRS[tag] || []).forEach(function (a) {
        var v = n.getAttribute(a); if (v == null) return;
        if (a === 'href' && !LINK.test(v.trim())) return;
        if (/^(width|height|colspan|rowspan|start)$/.test(a) && !/^\d{1,4}%?$/.test(v)) return;
        out.setAttribute(a, v.trim());
      });
      if (tag === 'a' && /^(https?:|ftp:)/i.test(out.getAttribute('href') || '')) { out.setAttribute('target', '_blank'); out.setAttribute('rel', 'noopener noreferrer'); }
      if (tag === 'img') out.setAttribute('loading', 'lazy');
      if (tag === 'iframe') out.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-presentation');
      if (!opts.plain || tag === 'p' || tag === 'td' || tag === 'th') Object.keys(STYLE).forEach(function (k) {
        if (opts.plain && k !== 'text-align') return;
        var v = n.style && n.style.getPropertyValue(k).trim(); if (v && STYLE[k].test(v)) out.style.setProperty(k, v);
      });
      walk(n, out, doc, opts); to.appendChild(out);
    });
  }
  var memo = {}, order = [];
  /* opts.plain: for pasting; leaves foreign colours behind. opts.frames: addresses that may be embedded. */
  window.cleanHtml = function (html, opts) {
    opts = opts || {}; html = String(html || '');
    var key = (opts.plain ? 'p' : '') + (opts.frames || []).join() + '|' + html;
    if (memo[key] !== undefined) return memo[key];
    var from = new DOMParser().parseFromString(html, 'text/html'), doc = document.implementation.createHTMLDocument(''), box = doc.createElement('div');
    walk(from.body, box, doc, opts);
    memo[key] = box.innerHTML; order.push(key); if (order.length > 60) delete memo[order.shift()];
    return box.innerHTML;
  };
})();
