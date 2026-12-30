/* The text of an article for the writing page: a tree of known parts, on ProseMirror (assets/prosemirror.js), read from
   HTML and written back. What the tree cannot hold without a loss stays as it is, as one closed part. */
(function () {
  'use strict';
  var A = window.App, PM = window.PM, D = document;
  var BLOCKS = 'p h1 h2 h3 h4 h5 h6 ul ol li blockquote pre table thead tbody tfoot tr th td caption hr div figure figcaption details summary dl dt dd'.split(' ');
  var HOLDERS = 'div,blockquote,li,td,th,dd,figure,details', TEXTS = 'p,h1,h2,h3,h4,h5,h6,dt,summary,figcaption,x-line';
  function isBlock(n) { return n.nodeType === 1 && BLOCKS.indexOf(n.nodeName.toLowerCase()) >= 0; }
  /* A block, or something like <b> around blocks. */
  function blocky(n) { return isBlock(n) || (n.nodeType === 1 && !!n.querySelector(BLOCKS.join())); }
  function each(root, sel, f) { [].forEach.call(root.querySelectorAll(sel), f); }
  function tpl(html) { var t = D.createElement('template'); t.innerHTML = html; return t.content; }

  /* ================= what a text is made of ================= */
  var ANY = '(line | block)+';
  function css(d) { return d.getAttribute('data-css') || null; }
  function attrs(n, more) { var o = more || {}; if (n.attrs.css) o.style = n.attrs.css; return o; }
  function plain(tag, spec) {
    spec.attrs = { css: { default: null } };
    spec.parseDOM = [{ tag: tag, getAttrs: function (d) { return { css: css(d) }; } }];
    if (!spec.toDOM) spec.toDOM = function (n) { return [tag, attrs(n), 0]; };
    return spec;
  }
  function take(d, names) { var o = {}; names.forEach(function (a) { o[a] = d.getAttribute(a); }); return o; }
  function given(o) { var r = {}; Object.keys(o).forEach(function (k) { if (o[k] != null) r[k] = o[k]; }); return r; }
  function none(names) { var o = {}; names.forEach(function (a) { o[a] = { default: null }; }); return o; }
  var IMG = ['src', 'alt', 'title', 'width', 'height'], FRAME = ['src', 'title', 'width', 'height', 'sandbox'];
  var tables = PM.tableNodes({ tableGroup: 'block', cellContent: ANY, cellAttributes: { css: { default: null, getFromDOM: css, setDOMAttr: function (v, a) { if (v) a.style = v; } } } });
  Object.assign(tables.table, {
    attrs: none(['css', 'caption']),
    parseDOM: [{ tag: 'table', getAttrs: function (d) { var c = [].filter.call(d.children, function (x) { return x.nodeName === 'CAPTION'; })[0]; return { css: css(d), caption: c ? c.innerHTML : null }; } }, { tag: 'caption', ignore: true }],
    toDOM: function (n) { return ['table', attrs(n, given({ 'data-caption': n.attrs.caption })), ['tbody', 0]]; }
  });
  Object.assign(tables.table_row, {
    attrs: { css: { default: null }, part: { default: 'tbody' } },
    parseDOM: [{ tag: 'tr', getAttrs: function (d) { var p = d.parentNode ? d.parentNode.nodeName.toLowerCase() : ''; return { css: css(d), part: p === 'thead' || p === 'tfoot' ? p : 'tbody' }; } }],
    toDOM: function (n) { return ['tr', attrs(n, { 'data-part': n.attrs.part }), 0]; }
  });
  var nodes = {
    doc: { content: '(paragraph | block)+' },
    paragraph: plain('p', { content: 'inline*', group: 'block' }),
    /* Words directly in a list item or a cell, without a paragraph around them. */
    line: { content: 'inline*', group: 'block', toDOM: function () { return ['div', { class: 'ln' }, 0]; } },
    heading: {
      content: 'inline*', group: 'block', defining: true, attrs: { css: { default: null }, level: { default: 2 } },
      parseDOM: [1, 2, 3, 4, 5, 6].map(function (l) { return { tag: 'h' + l, getAttrs: function (d) { return { css: css(d), level: l }; } }; }),
      toDOM: function (n) { return ['h' + n.attrs.level, attrs(n), 0]; }
    },
    blockquote: plain('blockquote', { content: ANY, group: 'block', defining: true }),
    code_block: {
      content: 'text*', group: 'block', code: true, defining: true, attrs: none(['css']),
      parseDOM: [{ tag: 'pre', preserveWhitespace: 'full', getAttrs: function (d) { return { css: css(d) }; } }], toDOM: function (n) { return ['pre', attrs(n), 0]; }
    },
    bullet_list: {
      content: 'list_item+', group: 'block', attrs: { css: { default: null }, checks: { default: false } },
      parseDOM: [{ tag: 'ul', getAttrs: function (d) { return { css: css(d), checks: d.classList.contains('checks') }; } }], toDOM: function (n) { return ['ul', attrs(n, n.attrs.checks ? { class: 'checks' } : {}), 0]; }
    },
    ordered_list: {
      content: 'list_item+', group: 'block', attrs: none(['css', 'start']),
      parseDOM: [{ tag: 'ol', getAttrs: function (d) { return { css: css(d), start: d.getAttribute('start') }; } }], toDOM: function (n) { return ['ol', attrs(n, given({ start: n.attrs.start })), 0]; }
    },
    list_item: {
      content: ANY, defining: true, attrs: { css: { default: null }, done: { default: false } },
      parseDOM: [{ tag: 'li', getAttrs: function (d) { return { css: css(d), done: d.classList.contains('is-done') }; } }], toDOM: function (n) { return ['li', attrs(n, n.attrs.done ? { class: 'is-done' } : {}), 0]; }
    },
    table: tables.table, table_row: tables.table_row, table_cell: tables.table_cell, table_header: tables.table_header,
    horizontal_rule: { group: 'block', attrs: none(['css']), parseDOM: [{ tag: 'hr', getAttrs: function (d) { return { css: css(d) }; } }], toDOM: function (n) { return ['hr', attrs(n)]; } },
    div: plain('div', { content: ANY, group: 'block' }),
    figure: plain('figure', { content: '(line | block | figcaption)+', group: 'block' }), figcaption: plain('figcaption', { content: 'inline*' }),
    details: plain('details', { content: '(line | block | summary)+', group: 'block', toDOM: function (n) { return ['details', attrs(n, { open: '' }), 0]; } }), summary: plain('summary', { content: 'inline*' }),
    dl: plain('dl', { content: '(dt | dd)+', group: 'block' }), dt: plain('dt', { content: 'inline*' }), dd: plain('dd', { content: ANY }),
    /* Kept as it is: shown, moved and deleted as a whole. */
    kept: { group: 'block', atom: true, attrs: { html: {} }, toDOM: function (n) { return ['div', { 'data-kept': n.attrs.html }]; } },
    text: { group: 'inline' },
    image: { inline: true, group: 'inline', draggable: true, attrs: none(IMG), parseDOM: [{ tag: 'img[src]', getAttrs: function (d) { return take(d, IMG); } }], toDOM: function (n) { return ['img', given(n.attrs)]; } },
    iframe: { inline: true, group: 'inline', atom: true, attrs: none(FRAME), parseDOM: [{ tag: 'iframe', getAttrs: function (d) { return take(d, FRAME); } }], toDOM: function (n) { return ['iframe', given(n.attrs)]; } },
    held: {
      inline: true, group: 'inline', atom: true, attrs: { html: {}, name: { default: '' } },
      parseDOM: [{ tag: 'span[data-held]', priority: 90, getAttrs: function (d) { return { html: d.getAttribute('data-held'), name: d.textContent }; } }], toDOM: function (n) { return ['span', { 'data-held': n.attrs.html }, n.attrs.name]; }
    },
    hard_break: { inline: true, group: 'inline', selectable: false, parseDOM: [{ tag: 'br' }], toDOM: function () { return ['br']; } }
  };
  /* Marks that look the same are one, and remember which tag they came from. */
  function mark(names) { return { attrs: { tag: { default: names[0] } }, parseDOM: names.map(function (t) { return { tag: t, attrs: { tag: t } }; }), toDOM: function (m) { return [m.attrs.tag, 0]; } }; }
  function colour(prop) { return { attrs: { value: {} }, parseDOM: [{ style: prop, getAttrs: function (v) { return v ? { value: v } : false; } }], toDOM: function (m) { return ['span', { style: prop + ': ' + m.attrs.value }, 0]; } }; }
  var marks = {
    link: { attrs: { href: {}, title: { default: null } }, inclusive: false, parseDOM: [{ tag: 'a[href]', getAttrs: function (d) { return take(d, ['href', 'title']); } }], toDOM: function (m) { return ['a', given(m.attrs), 0]; } },
    color: colour('color'), background: colour('background-color'),
    bold: mark(['b', 'strong']), italic: mark(['i', 'em']), underline: mark(['u', 'ins']), strike: mark(['s', 'strike', 'del']), mark: mark(['mark']), sub: mark(['sub']), sup: mark(['sup']), kbd: mark(['kbd']), code: mark(['code'])
  };
  var schema = new PM.Schema({ nodes: nodes, marks: marks }), N = schema.nodes, parser = PM.DOMParser.fromSchema(schema);

  /* ================= from HTML ================= */
  function blank(n) { return n.nodeType === 8 || (n.nodeType === 3 && !/[^ \t\r\n\f]/.test(n.nodeValue)); }
  /* Different ways to write the same are made one. `whole` is for a text; without it, for a piece that is pasted. */
  function prepare(root, whole) {
    each(root, 'li + ul, li + ol', function (l) { while (l.previousElementSibling && l.previousElementSibling.nodeName === 'LI') l.previousElementSibling.appendChild(l); });
    each(root, 'pre br', function (b) { b.replaceWith('\n'); });
    /* A box around everything says nothing. */
    if (whole) for (var d = root.firstChild, next; d; d = next) {
      next = d.nextSibling;
      if (d.nodeName === 'DIV' && !d.attributes.length && [].every.call(d.childNodes, function (n) { return blank(n) || isBlock(n); })) { next = d.firstChild || next; while (d.firstChild) root.insertBefore(d.firstChild, d); d.remove(); }
    }
    var holders = [].slice.call(root.querySelectorAll(HOLDERS)); if (whole) holders.unshift(root);
    holders.forEach(function (h) {
      var kids = [].slice.call(h.childNodes), run = [], mixed = kids.some(blocky);
      kids.concat(null).forEach(function (n) {
        if (n && !blocky(n)) { run.push(n); return; }
        var words = run.filter(function (x) { return !blank(x); });
        if (words.length && (h === root || (mixed && words.every(function (x) { return x.nodeName === 'BR'; })))) { var p = D.createElement('p'); run[0].before(p); run.forEach(function (x) { p.appendChild(x); }); }
        run = [];
      });
    });
    /* The last line break of a paragraph does not show. */
    each(root, 'br', function (b) {
      for (var n = b; n && n !== root; n = n.parentNode) {
        var s = n.nextSibling; while (s && blank(s)) s = s.nextSibling;
        if (s) { if (blocky(s)) b.remove(); return; }
        if (n.parentNode === root ? whole : isBlock(n.parentNode)) { b.remove(); return; }
      }
    });
    each(root, BLOCKS.join(), function (b) { var s = b.getAttribute('style'); if (s) { b.setAttribute('data-css', s); b.removeAttribute('style'); } });
    return root;
  }
  /* What a text says and how it looks, in one string: two texts with the same one are the same to a reader. */
  var SAME = { strong: 'b', em: 'i', ins: 'u', strike: 's', del: 's', a: '', span: '' };
  function meaning(root) {
    var out = [], last = null;
    function say(key, text) { if (key === last) out[out.length - 1] += text; else out.push(key + text); last = text ? key : null; }
    function names(n) { return [].map.call(n.attributes, function (a) { return a.name + '=' + a.value.trim(); }).filter(function (a) { return !/^(style|target|rel|loading)=|^(class|title|alt)=$/.test(a); }).sort().join(); }
    (function walk(p, path, on, pre, at) {
      [].forEach.call(p.childNodes, function (n) {
        if (n.nodeType === 3) {
          var t = pre ? n.nodeValue : n.nodeValue.replace(/[ \t\r\n\f]+/g, '');
          if (t) say(path + '|' + Object.keys(on).sort().map(function (k) { return k + on[k]; }).join() + '|', t);
          return;
        }
        if (n.nodeType !== 1) return;
        var tag = n.nodeName.toLowerCase();
        if (isBlock(n)) { var way = path + '/' + tag + '[' + names(n) + ']' + at.n++; say(way, ''); walk(n, way, on, pre || tag === 'pre', { n: 0 }); return; }
        if (/^(br|img|iframe)$/.test(tag) || n.hasAttribute('data-held')) { say(path + '|' + (tag === 'img' && on.a || '') + '<' + tag + names(n) + '>', ''); return; }
        var now = Object.assign({}, on); if (SAME[tag] !== '') now[SAME[tag] || tag] = ' '; if (tag === 'a') now.a = names(n);
        ['color', 'background-color'].forEach(function (k) { var v = n.style.getPropertyValue(k); if (v) now[k] = v; });
        walk(n, path, now, pre, at);
      });
    })(root, '', {}, false, { n: 0 });
    return out.join('\n');
  }
  function around(el) { var box = D.createElement('div'); box.appendChild(el.cloneNode(true)); return box; }
  function parse(el) { return parser.parse(around(el)).content; }
  function holds(el, content) { return meaning(around(el)) === meaning(prepare(tpl(A.toEdit(all(content).join(''))), true)); }
  function unprepare(el) { [el].concat([].slice.call(el.querySelectorAll('[data-css]'))).forEach(function (b) { var s = b.getAttribute('data-css'); if (s) { b.setAttribute('style', s); b.removeAttribute('data-css'); } }); return el.outerHTML; }
  var known = new Map();
  /* The parts of a text, as nodes. */
  function read(html) {
    var out = [];
    [].forEach.call(prepare(tpl(A.toEdit(html)), true).childNodes, function (el) {
      if (el.nodeType !== 1) return;
      var key = el.outerHTML, l = known.get(key);
      if (!l) {
        l = []; try { var c = parse(el); if (holds(el, c)) c.forEach(function (n) { l.push(n); }); } catch (e) { l = []; }
        if (!l.length) l = [N.kept.create({ html: A.fromEdit(unprepare(el)) })];
        if (known.size > 3000) known.clear();
        known.set(key, l);
      }
      out.push.apply(out, l);
    });
    return out;
  }

  /* ================= to HTML ================= */
  function serializer(more) { return new PM.DOMSerializer(Object.assign(PM.DOMSerializer.nodesFromSchema(schema), more), PM.DOMSerializer.marksFromSchema(schema)); }
  /* HTML shows one space where the editor shows several, none at the start of a line, and no line break in plain text. */
  function visible(root) {
    var last = ' ';
    (function walk(p) {
      [].slice.call(p.childNodes).forEach(function (n) {
        if (n.nodeType === 1) {
          if (n.nodeName === 'PRE') return;
          var starts = isBlock(n) || n.nodeName === 'X-LINE' || n.nodeName === 'BR'; last = starts ? ' ' : n.firstChild ? last : ''; walk(n); return;
        }
        n.nodeValue.split('\n').forEach(function (t, i) {
          if (i) { n.before(root.ownerDocument.createElement('br')); last = ' '; }
          t = t.replace(/[^]/g, function (c) { last = c === ' ' && last === ' ' ? '\u00a0' : c; return last; }); if (t) n.before(t);
        });
        n.remove();
      });
    })(root);
  }
  var writer = serializer({ line: function () { return ['x-line', 0]; } }), written = new WeakMap();
  function write(node) {
    if (written.has(node)) return written.get(node);
    var box = D.createElement('div'), html;
    if (node.type === N.kept) html = node.attrs.html;
    else {
      box = D.implementation.createHTMLDocument('').importNode(box); /* so that no picture is loaded for this */
      box.appendChild(writer.serializeFragment(PM.Fragment.from(node), { document: box.ownerDocument }));
      visible(box);
      each(box, 'x-line', function (l) { if (l.parentNode === box || [l.previousSibling, l.nextSibling].some(function (s) { return s && s.nodeName === 'X-LINE'; })) l.setAttribute('own', ''); });
      each(box, TEXTS, function (b) {
        /* Spaces at the end do not show, and are not there when the text is read again. */
        for (var end, up; ;) {
          end = b; while (end.nodeType === 1 && end.lastChild) end = end.lastChild;
          if (end.nodeType !== 3 || !/ $/.test(end.nodeValue)) break;
          end.nodeValue = end.nodeValue.replace(/ +$/, '');
          while (end !== b && !end.nodeValue && !end.firstChild) { up = end.parentNode; end.remove(); end = up; }
        }
        if (end === b ? b.nodeName !== 'X-LINE' || b.hasAttribute('own') : end.nodeName === 'BR') b.appendChild(box.ownerDocument.createElement('br'));
      });
      each(box, 'x-line', function (l) { var p = l.hasAttribute('own') ? box.ownerDocument.createElement('p') : box.ownerDocument.createDocumentFragment(); while (l.firstChild) p.appendChild(l.firstChild); l.replaceWith(p); });
      each(box, 'tbody', function (b) {
        var to = null;
        [].slice.call(b.children).forEach(function (r) { var part = r.getAttribute('data-part'); if (!to || to.nodeName.toLowerCase() !== part) { to = box.ownerDocument.createElement(part); b.before(to); } to.appendChild(r); });
        b.remove();
      });
      each(box, 'table[data-caption]', function (x) { x.createCaption().innerHTML = x.getAttribute('data-caption'); });
      each(box, '[data-kept]', function (k) { k.replaceWith(tpl(A.toEdit(k.getAttribute('data-kept')))); });
      html = A.fromEdit(box.innerHTML);
    }
    written.set(node, html); return html;
  }
  function all(content) { var l = []; content.forEach(function (n) { l.push(write(n)); }); return l; }
  function list(content) {
    var l = all(content);
    return l.length === 1 && content.firstChild.type === N.paragraph && !content.firstChild.childCount ? [] : l;
  }

  A.pageText = {
    schema: schema, read: read, list: list, prepare: prepare, blocky: blocky, tpl: tpl, serializer: serializer,
    /* A closed part opened anyway. */
    open: function (html) { var out = []; [].forEach.call(prepare(tpl(A.toEdit(html)), true).children, function (el) { parse(el).forEach(function (n) { out.push(n); }); }); return out; },
    doc: function (l) { return N.doc.create(null, l.length ? l : [N.paragraph.create()]); },
    /* The parts of a stored text, written the way the editor writes them, so the two can be compared. */
    parts: function (html) { return list(PM.Fragment.from(read(html))); }
  };
})();
