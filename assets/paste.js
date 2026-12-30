/* What Word, Google Docs and web pages put on the clipboard, turned into plain structure: real lists instead of
   paragraphs with a dot in front, bold as bold instead of a style. The cleaner drops the rest. */
(function () {
  'use strict';
  function each(root, sel, f) { Array.prototype.forEach.call(root.querySelectorAll(sel), f); }
  function wrap(n, tag) { var x = n.ownerDocument.createElement(tag); while (n.firstChild) x.appendChild(n.firstChild); n.appendChild(x); }
  function unwrap(n) { while (n.firstChild) n.parentNode.insertBefore(n.firstChild, n); n.remove(); }
  function rename(n, tag) { var x = n.ownerDocument.createElement(tag); while (n.firstChild) x.appendChild(n.firstChild); n.replaceWith(x); return x; }

  /* Word writes a list as paragraphs that carry their level, with the bullet or number as text. */
  function wordLists(doc) {
    var open = [], last = null;
    each(doc, 'p, h1, h2, h3, h4, h5, h6', function (p) {
      var m = /mso-list:\s*l\d+\s+level(\d+)/i.exec(p.getAttribute('style') || ''); if (!m) return;
      if (!last || last !== p.previousElementSibling) open = [];
      var level = +m[1], mark = p.querySelector('[style*="mso-list:Ignore"], [style*="mso-list: Ignore"]'), sign = mark ? mark.textContent.trim() : '';
      if (mark) mark.remove();
      var tag = /^\(?([0-9]+|[a-z]|[ivx]+)[.)]/i.test(sign) ? 'ol' : 'ul', item = doc.createElement('li');
      while (p.firstChild) item.appendChild(p.firstChild);
      open.length = Math.min(open.length, level);
      if (!open.length) { open = [doc.createElement(tag)]; p.replaceWith(open[0]); }
      else { p.remove(); while (open.length < level) { var up = open[open.length - 1], inner = doc.createElement(tag); (up.lastElementChild || up.appendChild(doc.createElement('li'))).appendChild(inner); open.push(inner); } }
      open[open.length - 1].appendChild(item); last = open[0];
    });
  }

  window.tidyPaste = function (html) {
    var doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    each(doc, 'style, script, meta, link, title, br.Apple-interchange-newline', function (n) { n.remove(); });
    wordLists(doc);
    each(doc, 'b, strong', function (n) { if (/font-weight:\s*(normal|400)/i.test(n.getAttribute('style') || '')) unwrap(n); }); /* Docs wraps everything in one */
    each(doc, 'span, font', function (n) {
      var s = (n.getAttribute('style') || '').toLowerCase(), w = /font-weight:\s*(\w+)/.exec(s), d = /text-decoration[^:;]*:([^;]*)/.exec(s);
      if (!n.textContent.trim()) return;
      if (w && (w[1] === 'bold' || +w[1] >= 600) && !n.closest('h1,h2,h3,h4,h5,h6,th')) wrap(n, 'b');
      if (/font-style:\s*italic/.test(s)) wrap(n, 'i');
      if (d && /underline/.test(d[1]) && !n.closest('a') && !n.querySelector('a')) wrap(n, 'u');
      if (d && /line-through/.test(d[1])) wrap(n, 's');
      if (/font-family:[^;]*(consolas|courier|menlo|monospace)/.test(s) && !n.closest('pre, code')) wrap(n, 'code');
    });
    each(doc, 'li[role=checkbox], li[aria-checked]', function (li) { li.parentNode.className = 'checks'; if (li.getAttribute('aria-checked') === 'true') li.className = 'is-done'; each(li, 'img', function (i) { i.remove(); }); });
    each(doc, 'li', function (li) { var b = li.querySelector('input[type=checkbox]'); if (b && b.closest('li') === li) { li.parentNode.className = 'checks'; if (b.hasAttribute('checked')) li.className = 'is-done'; } });
    each(doc, 'li > p', function (p) { unwrap(p); });
    each(doc, 'ul > ul, ul > ol, ol > ul, ol > ol', function (l) { if (l.previousElementSibling && l.previousElementSibling.nodeName === 'LI') l.previousElementSibling.appendChild(l); });
    each(doc, 'p.MsoTitle', function (p) { rename(p, 'h2'); });
    each(doc, 'h1', function (h) { rename(h, 'h2'); }); /* the title of the article is the only h1 */
    each(doc, 'p, h2, h3, h4, h5, h6', function (p) { if (!p.textContent.replace(/\u00a0/g, ' ').trim() && !p.querySelector('img,table,hr')) p.remove(); });
    return window.cleanHtml(doc.body.innerHTML, { plain: true }).replace(/<(span|div)>\s*<\/\1>/g, '').replace(/<\/?span>/g, '').trim();
  };
})();
