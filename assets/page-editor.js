/* The editor of the writing page, on ProseMirror (assets/prosemirror.js): keys, buttons, pasting, pictures and tables.
   What the text is made of is in page-text.js, when it is saved in app-write.js. */
(function () {
  'use strict';
  var A = window.App, PM = window.PM, D = document, T = A.pageText, N = T.schema.nodes, M = T.schema.marks;

  /* ================= where the cursor is ================= */
  function above($p, test) { for (var d = $p.depth; d > 0; d--) if (test($p.node(d))) return { depth: d, node: $p.node(d), pos: $p.before(d) }; return null; }
  function isItem(n) { return n.type === N.list_item; }
  function isList(n) { return n.type === N.bullet_list || n.type === N.ordered_list; }
  function isQuote(n) { return n.type === N.blockquote; }
  function listAt(state) { return above(state.selection.$from, isList); }
  function same(l, type, checks) { return l.type === type && (type !== N.bullet_list || l.attrs.checks === checks); }
  function on(state, type) { var s = state.selection; return s.empty ? !!type.isInSet(state.storedMarks || s.$from.marks()) : state.doc.rangeHasMark(s.from, s.to, type); }

  /* ================= what the keys and buttons do ================= */
  var lift = PM.liftListItem(N.list_item);
  function toList(type, checks) {
    return function (state, dispatch) {
      var l = listAt(state);
      if (l && same(l.node, type, checks)) return lift(state, dispatch);
      if (l) {
        if (!dispatch) return true;
        var t = state.tr.setNodeMarkup(l.pos, type, type === N.bullet_list ? { css: l.node.attrs.css, checks: checks } : { css: l.node.attrs.css });
        if (!checks) l.node.forEach(function (li, off) { if (li.attrs.done) t.setNodeMarkup(l.pos + 1 + off, null, { css: li.attrs.css, done: false }); });
        dispatch(t); return true;
      }
      return PM.wrapInList(type, type === N.bullet_list ? { checks: checks } : null)(state, dispatch && function (tr) {
        var s = tr.selection, spots = [];
        tr.doc.nodesBetween(s.from, s.to, function (n, pos, up) { if (n.type === N.paragraph && up.type === N.list_item && !n.attrs.css) spots.push(pos); });
        spots.forEach(function (pos) { tr.setNodeMarkup(pos, N.line); });
        var now = above(tr.selection.$from, isList), before = now && tr.doc.resolve(now.pos).nodeBefore;
        if (before && same(before, type, checks)) tr.join(now.pos);
        dispatch(tr);
      });
    };
  }
  function sink(state, dispatch) {
    var l = listAt(state);
    return PM.sinkListItem(N.list_item)(state, dispatch && function (tr) {
      var n = above(tr.selection.$from, isList);
      if (l.node.attrs.checks && n && n.node.type === N.bullet_list && !n.node.attrs.checks) tr.setNodeMarkup(n.pos, null, { css: n.node.attrs.css, checks: true });
      dispatch(tr);
    });
  }
  /* At the start of a list item the dot goes first, then the line. */
  function backspace(state, dispatch) {
    var $c = state.selection.$cursor, li = $c && !$c.parentOffset && above($c, isItem);
    return !!li && li.depth === $c.depth - 1 && $c.index(li.depth) === 0 && lift(state, dispatch);
  }
  function enter(state, dispatch, view) {
    var $f = state.selection.$from, marks = state.storedMarks || ($f.parentOffset ? $f.marks() : null);
    if ($f.parent.type.spec.code) return false;
    var empty = state.selection.empty && !$f.parent.childCount && $f.depth > 1 && isItem($f.node(-1)) && $f.node(-1).childCount === 1;
    return PM.chainCommands(empty ? lift : PM.splitListItem(N.list_item, { done: false }), PM.baseKeymap.Enter)(state, dispatch && function (tr) {
      /* After a paragraph comes a paragraph, also in a quote or a cell, and on the same side. */
      var $n = tr.selection.$from, p = $n.parent, side = /text-align:[^;]+/.exec($f.parent.attrs.css || '');
      if ((p.type === N.line && $f.parent.type === N.paragraph && !isItem($n.node(-1))) || (side && !p.attrs.css && (p.type === N.paragraph || p.type === N.line))) tr.setNodeMarkup($n.before(), N.paragraph, { css: side ? side[0] : null });
      if (marks && marks.length && $f.parent.type !== N.heading) tr.ensureMarks(marks.filter(function (m) { return m.type !== M.link; }));
      dispatch(tr);
    }, view);
  }
  function newline(state, dispatch) {
    if (dispatch) dispatch((state.selection.$from.parent.type.spec.code ? state.tr.insertText('\n') : state.tr.replaceSelectionWith(N.hard_break.create())).scrollIntoView());
    return true;
  }
  function tab(back) {
    return function (state, dispatch, view) {
      if (listAt(state)) { (back ? lift : sink)(state, dispatch); return true; } /* inside a list the key never leaves the text */
      if (!PM.isInTable(state)) return false;
      if (PM.goToNextCell(back ? -1 : 1)(state, dispatch) || back) return true;
      PM.addRowAfter(state, dispatch); PM.goToNextCell(1)(view.state, dispatch); return true;
    };
  }
  function block(kind) {
    return function (state, dispatch) {
      var $f = state.selection.$from, quote = above($f, isQuote), css = $f.parent.attrs.css || null;
      if (kind === 'blockquote') return !quote && PM.wrapIn(N.blockquote)(state, dispatch);
      if (kind === 'pre') return PM.setBlockType(N.code_block)(state, dispatch);
      if (kind !== 'p') return PM.setBlockType(N.heading, { level: +kind[1], css: css })(state, dispatch);
      if ($f.parent.type === N.paragraph || $f.parent.type === N.line) return !!quote && PM.lift(state, dispatch);
      return PM.setBlockType(css || $f.depth === 1 ? N.paragraph : N.line, css || $f.depth === 1 ? { css: css } : null)(state, dispatch);
    };
  }
  function align(to) {
    return function (state, dispatch) {
      var tr = state.tr;
      state.doc.nodesBetween(state.selection.from, state.selection.to, function (n, pos) {
        if (n.type !== N.paragraph && n.type !== N.heading && n.type !== N.line) return;
        var s = D.createElement('i').style; s.cssText = n.attrs.css || '';
        if (to) s.textAlign = to; else s.removeProperty('text-align');
        if ((n.attrs.css || '') !== s.cssText) tr.setNodeMarkup(pos, n.type === N.line ? N.paragraph : null, Object.assign({}, n.attrs, { css: s.cssText || null }));
      });
      if (dispatch && tr.docChanged) dispatch(tr);
      return true;
    };
  }
  function clear(state, dispatch) {
    var s = state.selection, tr = state.tr;
    Object.keys(M).forEach(function (k) { if (k !== 'link') { tr.removeMark(s.from, s.to, M[k]); tr.removeStoredMark(M[k]); } });
    if (dispatch) dispatch(tr);
    return true;
  }
  /* Something of its own goes behind the paragraph the cursor is in, or in the place of an empty one. */
  function add(tr, node) {
    var $f = tr.selection.$from, d = $f.depth; while (d > 1 && !$f.node(d - 1).type.spec.tableRole && $f.node(d - 1).type !== N.doc) d--;
    var at, whole = d && $f.node(d).isTextblock && !$f.node(d).childCount;
    if (whole) { at = $f.before(d); tr.replaceWith(at, $f.after(d), node); } else { at = d ? $f.after(d) : tr.selection.to; tr.insert(at, node); }
    var end = at + node.nodeSize, next = tr.doc.resolve(end).nodeAfter;
    if (!next || !next.isTextblock) tr.insert(end, N.paragraph.create());
    return { at: at, end: end };
  }
  function table(state, dispatch) {
    function row(type, part) { return N.table_row.create({ part: part }, [0, 1, 2].map(function () { return type.createAndFill(); })); }
    var tr = state.tr, spot = add(tr, N.table.create(null, [row(N.table_header, 'thead'), row(N.table_cell, 'tbody'), row(N.table_cell, 'tbody')]));
    if (dispatch) dispatch(tr.setSelection(PM.TextSelection.near(tr.doc.resolve(spot.at + 1))).scrollIntoView());
    return true;
  }
  function line(state, dispatch) {
    var tr = state.tr, spot = add(tr, N.horizontal_rule.create());
    if (dispatch) dispatch(tr.setSelection(PM.TextSelection.near(tr.doc.resolve(spot.end + 1))).scrollIntoView());
    return true;
  }
  function gone(what) { return function (state, dispatch) { return what(state, dispatch) || PM.deleteTable(state, dispatch); }; }
  function tickAt(state, $p) { var li = above($p, isItem); return li ? state.tr.setNodeMarkup(li.pos, null, Object.assign({}, li.node.attrs, { done: !li.node.attrs.done })) : null; }
  function tick(state, dispatch) { var l = listAt(state); if (!l || !l.node.attrs.checks) return false; if (dispatch) dispatch(tickAt(state, state.selection.$from)); return true; }

  var DO = {
    bold: PM.toggleMark(M.bold), italic: PM.toggleMark(M.italic), underline: PM.toggleMark(M.underline), strikeThrough: PM.toggleMark(M.strike), code: PM.toggleMark(M.code), highlight: PM.toggleMark(M.mark),
    insertUnorderedList: toList(N.bullet_list, false), checks: toList(N.bullet_list, true), insertOrderedList: toList(N.ordered_list, false), indent: sink, outdent: lift,
    table: table, insertHorizontalRule: line, removeFormat: clear, undo: PM.undo, redo: PM.redo,
    'row-below': PM.addRowAfter, 'col-right': PM.addColumnAfter, 'row-gone': gone(PM.deleteRow), 'col-gone': gone(PM.deleteColumn), 'table-gone': PM.deleteTable
  };
  var PRESSED = { bold: 'bold', italic: 'italic', underline: 'underline', strikeThrough: 'strike', code: 'code', highlight: 'mark' };

  /* Signs typed at the start of a paragraph, as in other editors: they go, and the command runs on what is left. */
  function sign(re, cmd) {
    return new PM.InputRule(re, function (state, m, from, to) {
      var p = state.doc.resolve(from).parent, out = null; if (p.type !== N.paragraph && (p.type !== N.line || listAt(state))) return null;
      var tr = state.tr.delete(from, to); cmd({ doc: tr.doc, selection: tr.selection, tr: tr, storedMarks: null }, function (t) { out = t; }, m); return out;
    });
  }
  var ADDRESS = /(?:^|\s)((?:https?:\/\/|www\.)[^\s<>"]+[^\s<>".,;:!?)])([.,;:!?)]*)$/i;
  /* An address becomes a link when the word is finished. */
  function linkWord(view) {
    var $c = view.state.selection.$cursor, m = $c && !$c.parent.type.spec.code && ADDRESS.exec($c.parent.textBetween(0, $c.parentOffset, null, '\ufffc')); if (!m) return;
    var to = $c.pos - m[2].length, from = to - m[1].length; if (view.state.doc.rangeHasMark(from, to, M.link) || view.state.doc.rangeHasMark(from, to, M.code)) return;
    view.dispatch(view.state.tr.addMark(from, to, M.link.create({ href: /^www/i.test(m[1]) ? 'https://' + m[1] : m[1] })).removeStoredMark(M.link));
  }
  var plugins = [
    new PM.Plugin({ props: { handleKeyDown: function (view, e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) linkWord(view); return false; }, handleTextInput: function (view, from, to, text) { if (text === ' ') linkWord(view); return false; } } }),
    PM.inputRules({ rules: [
      sign(/^[-*] $/, DO.insertUnorderedList), sign(/^1[.)] $/, DO.insertOrderedList), sign(/^\[ ?\] $/, DO.checks), sign(/^> $/, block('blockquote')), sign(/^```$/, block('pre')), sign(/^---$/, line),
      sign(/^(#{1,3}) $/, function (state, dispatch, m) { return block('h' + (m[1].length + 1))(state, dispatch); })
    ] }),
    PM.keymap({
      'Mod-b': DO.bold, 'Mod-i': DO.italic, 'Mod-u': DO.underline, 'Mod-Shift-x': DO.strikeThrough, 'Mod-\\': clear, 'Mod-Shift-7': DO.insertOrderedList, 'Mod-Shift-8': DO.insertUnorderedList, 'Mod-Shift-9': DO.checks,
      'Mod-Alt-0': block('p'), 'Mod-Alt-1': block('h2'), 'Mod-Alt-2': block('h3'), 'Mod-Alt-3': block('h4'), 'Mod-Shift-l': align(''), 'Mod-Shift-e': align('center'), 'Mod-Shift-r': align('right'),
      'Mod-z': PM.undo, 'Mod-y': PM.redo, 'Mod-Shift-z': PM.redo, Enter: enter, 'Shift-Enter': newline, 'Mod-Enter': PM.chainCommands(tick, PM.exitCode), Tab: tab(false), 'Shift-Tab': tab(true), Backspace: PM.chainCommands(PM.undoInputRule, backspace)
    }),
    PM.keymap(PM.baseKeymap), PM.history(), PM.dropCursor({ color: 'var(--accent)', width: 2 }), PM.gapCursor(), PM.tableEditing(),
    /* A line that left its list is a paragraph. */
    new PM.Plugin({ appendTransaction: function (trs, old, state) {
      if (!trs.some(function (t) { return t.docChanged; })) return null;
      var tr = null; state.doc.forEach(function (n, pos) { if (n.type === N.line) (tr = tr || state.tr).setNodeMarkup(pos, N.paragraph); });
      return tr && state.storedMarks ? tr.setStoredMarks(state.storedMarks) : tr;
    } })
  ];

  /* ================= pasting ================= */
  /* One paragraph alone in a list item or a cell is a line, as if it had been typed there, and a first row of headers is the head. */
  function looser(f) {
    var l = [];
    f.forEach(function (n) {
      var c = n.isLeaf ? n : n.copy(looser(n.content)), p = (isItem(c) || c.type === N.table_cell || c.type === N.table_header) && c.firstChild, r = c.type === N.table && c.firstChild;
      if (p && p.type === N.paragraph && !p.attrs.css && (c.childCount === 1 || isList(c.child(1)))) c = c.copy(c.content.replaceChild(0, N.line.create(null, p.content)));
      if (r && r.attrs.part === 'tbody' && c.childCount > 1 && r.content.content.every(function (x) { return x.type === N.table_header; })) c = c.copy(c.content.replaceChild(0, r.type.create(Object.assign({}, r.attrs, { part: 'thead' }), r.content)));
      l.push(c);
    });
    return PM.Fragment.from(l);
  }
  /* The boxes a web page is built of are not part of its text; words directly in one are a paragraph. */
  function unbox(root) {
    [].slice.call(root.querySelectorAll('div, figure')).reverse().forEach(function (b) {
      var p = null;
      [].slice.call(b.childNodes).forEach(function (n) {
        if (n.nodeName === 'FIGCAPTION') { var c = D.createElement('p'); while (n.firstChild) c.appendChild(n.firstChild); n = c; }
        if (T.blocky(n)) { p = null; b.before(n); return; }
        if (!p && !n.textContent.trim() && !(n.nodeType === 1 && (n.matches('img') || n.querySelector('img')))) return;
        if (!p) { p = D.createElement('p'); b.before(p); }
        p.appendChild(n);
      });
      b.remove();
    });
    return root;
  }
  function pasted(html) {
    var own = /data-pm-slice="([^"]*)"/.exec(html), t = T.prepare(own ? T.tpl(A.toEdit(A.fromEdit(html))) : unbox(T.tpl(window.tidyPaste(html))), false), d = D.createElement('div');
    if (own && t.firstElementChild) { var x = D.createElement('textarea'); x.innerHTML = own[1]; t.firstElementChild.setAttribute('data-pm-slice', x.value); }
    d.appendChild(t); return d.innerHTML;
  }
  var copier = T.serializer({ line: function () { return ['p', 0]; }, kept: function (n) { var d = D.createElement('div'); d.innerHTML = A.toEdit(n.attrs.html); return d; } });

  /* ================= the editor itself ================= */
  /* `box` is the frame with the toolbar, `place` the element that becomes the text.
     opts: {label, change(), upload(blob, name) that gives the address} */
  A.pageEditor = function (box, place, html, opts) {
    var jobs = [], view = null;
    function el(sel) { return box.querySelector(sel); }
    function run(cmd) { view.focus(); cmd(view.state, view.dispatch, view); state(); }
    function picture() { var n = view.state.selection.node; return n && n.type === N.image ? n : null; }

    function click(v, e) {
      var a = e.target.closest('a[href]');
      if (a && (e.ctrlKey || e.metaKey)) { e.preventDefault(); window.open(a.href, '_blank', 'noopener'); return true; }
      if (a || e.target.closest('summary')) e.preventDefault();
      if (e.target.matches('.checks > li')) { /* the box is drawn in the space left of the text */
        var z = parseFloat(getComputedStyle(D.body).zoom) || 1; if (e.clientX >= e.target.getBoundingClientRect().left + 30 * z) return false;
        var tr = tickAt(v.state, v.state.doc.resolve(v.posAtDOM(e.target, 0))); if (tr) v.dispatch(tr); return true;
      }
      /* Below a table or a closed part at the end there is room to go on. */
      var end = v.dom.lastElementChild;
      if (e.target === v.dom && end && e.clientY > end.getBoundingClientRect().bottom && v.state.doc.lastChild.type !== N.paragraph) {
        var t = v.state.tr.insert(v.state.doc.content.size, N.paragraph.create()); v.dispatch(t.setSelection(PM.Selection.atEnd(t.doc))); return true;
      }
      return false;
    }
    /* A part that is kept as it is, with the choice to open it anyway. */
    function keptView(node, v, getPos) {
      var d = D.createElement('div'), b = D.createElement('button'), t = D.createElement('div'); d.className = 'kept'; d.contentEditable = 'false'; t.innerHTML = A.toEdit(node.attrs.html);
      b.type = 'button'; b.className = 'btn'; b.textContent = 'Edit this part'; b.title = 'Its layout may become simpler. The version before stays under History';
      b.addEventListener('click', function () { var p = getPos(); v.dispatch(v.state.tr.replaceWith(p, p + node.nodeSize, T.open(node.attrs.html))); v.focus(); });
      d.appendChild(t); d.appendChild(b);
      return { dom: d, ignoreMutation: function () { return true; }, stopEvent: function (e) { return e.target === b; } };
    }

    function pictures(files, pos) {
      files = [].filter.call(files, function (f) { return /^image\//.test(f.type); }); if (!files.length) return;
      var job = { pos: pos }; jobs.push(job); A.toast(files.length > 1 ? 'Adding pictures…' : 'Adding the picture…');
      files.reduce(function (before, f) {
        return before.then(function () { return A.shrinkImage(f, 1600); }).then(function (blob) { return opts.upload(blob, f.name || 'picture'); }).then(function (src) {
          if (view.isDestroyed) return;
          var img = N.image.create({ src: src, alt: (f.name || '').replace(/\.\w+$/, '') }), $p = view.state.doc.resolve(job.pos), words = $p.parent.inlineContent && !$p.parent.type.spec.code;
          view.dispatch(words ? view.state.tr.insert(job.pos, img) : view.state.tr.insert($p.depth ? $p.after(1) : job.pos, N.paragraph.create(null, img)));
        });
      }, Promise.resolve()).catch(function (e) { A.toast(e && (e.status || e.offline) ? window.Api.words(e) : 'This picture could not be read', true); }).then(function () { jobs.splice(jobs.indexOf(job), 1); });
    }

    /* The link around the cursor, or null. */
    function linkHere() {
      var $f = view.state.selection.$from, p = $f.parent, i = p.childAfter($f.parentOffset), m = i.node && M.link.isInSet(i.node.marks);
      if (!m) { i = p.childBefore($f.parentOffset); m = i.node && M.link.isInSet(i.node.marks); }
      if (!m) return null;
      var a = i.index, z = i.index, from = $f.start() + i.offset, to = from + i.node.nodeSize;
      while (a > 0 && m.isInSet(p.child(a - 1).marks)) from -= p.child(--a).nodeSize;
      while (z + 1 < p.childCount && m.isInSet(p.child(z + 1).marks)) to += p.child(++z).nodeSize;
      return { from: from, to: to, mark: m };
    }
    /* The row below the toolbar, for one short text. */
    function ask(value, hint, save, remove, apply) {
      var bar = el('.ed__link'), f = bar.querySelector('input'); bar.hidden = false; f.value = value; f.placeholder = hint; f.setAttribute('aria-label', hint);
      bar.querySelector('[data-link=on]').textContent = save; bar.querySelector('[data-link=off]').hidden = !remove; f.focus(); f.select();
      bar.apply = function (t) { bar.hidden = true; view.focus(); if (t != null) apply(t.trim()); };
    }
    function link() {
      var s = view.state.selection, here = linkHere(), from = s.empty && here ? here.from : s.from, to = s.empty && here ? here.to : s.to;
      ask(here ? here.mark.attrs.href : '', 'Address of the link', 'Set link', !!here, function (url) {
        var tr = view.state.tr;
        if (!url) { view.dispatch(tr.removeMark(from, to, M.link)); return; }
        if (!/^(https?:|mailto:|tel:|#|\/)/i.test(url)) url = 'https://' + url;
        var m = M.link.create({ href: url }); view.dispatch(from === to ? tr.insert(from, T.schema.text(url, [m])) : tr.addMark(from, to, m));
      });
    }
    function setPicture(more) {
      var s = view.state.selection, n = picture(); if (!n) return;
      var tr = view.state.tr.setNodeMarkup(s.from, null, Object.assign({}, n.attrs, more)); view.dispatch(tr.setSelection(PM.NodeSelection.create(tr.doc, s.from)));
    }

    function state() {
      if (!view) return;
      var s = view.state, $f = s.selection.$from, l = listAt(s), kind = l && (l.node.type === N.ordered_list ? 'insertOrderedList' : l.node.attrs.checks ? 'checks' : 'insertUnorderedList');
      function press(name, is) { el('[data-ed="' + name + '"]').setAttribute('aria-pressed', is); }
      Object.keys(PRESSED).forEach(function (a) { press(a, on(s, M[PRESSED[a]])); });
      ['insertUnorderedList', 'insertOrderedList', 'checks'].forEach(function (a) { press(a, a === kind); });
      ['undo', 'redo'].forEach(function (a) { el('[data-ed=' + a + ']').disabled = !PM[a](s); });
      el('[data-ed=indent]').disabled = !l || !sink(s); el('[data-ed=outdent]').disabled = !l;
      el('select[data-ed=block]').value = $f.parent.type === N.heading ? 'h' + $f.parent.attrs.level : $f.parent.type === N.code_block ? 'pre' : above($f, isQuote) ? 'blockquote' : 'p';
      var way = /text-align:\s*(center|right)/.exec($f.parent.attrs.css || ''); el('select[data-ed=align]').value = way ? way[1] : '';
      var pic = picture(); el('.ed__table').hidden = !!pic || !PM.isInTable(s); el('.ed__picture').hidden = !pic;
    }

    view = new PM.EditorView({ mount: place }, {
      state: PM.EditorState.create({ doc: T.doc(T.read(html)), plugins: plugins }),
      attributes: function (s) { return { class: 'ed__page rich' + (s.doc.childCount === 1 && s.doc.firstChild.type === N.paragraph && !s.doc.firstChild.childCount ? ' is-empty' : ''), role: 'textbox', 'aria-multiline': 'true', 'aria-label': opts.label, spellcheck: 'true' }; },
      nodeViews: { kept: keptView },
      dispatchTransaction: function (tr) {
        view.updateState(view.state.apply(tr));
        jobs.forEach(function (j) { j.pos = tr.mapping.map(j.pos); });
        state(); if (tr.docChanged && !tr.getMeta('theirs')) opts.change();
      },
      transformPastedHTML: pasted, clipboardSerializer: copier,
      transformPasted: function (slice) { return new PM.Slice(looser(slice.content), slice.openStart, slice.openEnd); },
      handlePaste: function (v, e) {
        var d = e.clipboardData, text = d.getData('text/plain').trim(), h = d.getData('text/html'), s = v.state.selection;
        if (/^https?:\/\/\S+$/i.test(text) && !s.$from.parent.type.spec.code) {
          var m = M.link.create({ href: text }), tr = s.empty ? v.state.tr.insert(s.from, T.schema.text(text, m.addToSet(v.state.storedMarks || s.$from.marks()))) : v.state.tr.addMark(s.from, s.to, m);
          v.dispatch(tr.removeStoredMark(M.link).scrollIntoView()); return true;
        }
        if (d.files.length && (!h || /^\s*(<meta[^>]*>)?\s*<img[^>]*>\s*$/i.test(h.replace(/<!--.*?-->|<\/?(html|body)[^>]*>/g, '')))) { pictures(d.files, s.from); return true; }
        return false;
      },
      handleDrop: function (v, e) {
        if (!e.dataTransfer || !e.dataTransfer.files.length) return false;
        var p = v.posAtCoords({ left: e.clientX, top: e.clientY }); e.preventDefault(); pictures(e.dataTransfer.files, p ? p.pos : v.state.selection.from); return true;
      },
      handleDOMEvents: { click: click }
    });
    var ofOthers = function () { return view.state.tr.setMeta('theirs', true).setMeta('addToHistory', false); };
    var me = box.page = {
      view: view, dom: view.dom, state: state,
      focus: function () { view.focus(); },
      run: function (act, from) {
        if (act === 'block') return run(block(from.value));
        if (act === 'align') return run(align(from.value));
        if (act === 'link') return link();
        if (act === 'width') return setPicture({ width: from.getAttribute('data-width') || null, height: null });
        if (act === 'alt') { var n = picture(); if (n) ask(n.attrs.alt || '', 'What the picture shows', 'Save', false, function (t) { setPicture({ alt: t }); }); return; }
        if (act === 'image') { var f = D.createElement('input'); f.type = 'file'; f.accept = 'image/*'; f.multiple = true; f.onchange = function () { pictures(f.files, view.state.selection.from); }; f.click(); return; }
        if (DO[act]) run(DO[act]);
      },
      parts: function () { return T.list(view.state.doc.content); },
      html: function () { return me.parts().join(''); },
      /* Another text in place of this one. Only what differs is replaced, so the cursor and undo stay. */
      put: function (next) {
        var doc = view.state.doc, now = me.parts(), tr = ofOthers(), at = [0]; doc.forEach(function (n, off) { at.push(off + n.nodeSize); });
        if (!now.length || !next.length) tr.replaceWith(0, doc.content.size, T.doc(T.read(next.join(''))).content);
        else window.Merge.changes(now, next).reverse().forEach(function (c) { tr.replaceWith(at[c.from], at[c.to], T.read(c.by.join(''))); });
        if (tr.docChanged) view.dispatch(tr);
      },
      /* The server keeps pasted pictures as files; the text then points to those. */
      settlePictures: function (stored) {
        var theirs = T.tpl(A.toEdit(stored)).querySelectorAll('img'), here = [], tr = ofOthers();
        view.state.doc.descendants(function (n, pos) { if (n.type === N.image) here.push([n, pos]); });
        if (here.length === theirs.length) here.forEach(function (x, i) { if (/^data:/.test(x[0].attrs.src)) tr.setNodeMarkup(x[1], null, Object.assign({}, x[0].attrs, { src: theirs[i].getAttribute('src') })); });
        if (tr.docChanged) view.dispatch(tr);
      },
      /* Puts the cursor behind the n-th letter, spaces not counted. Gives where that is on the screen. */
      caret: function (n) {
        var pos = -1;
        view.state.doc.descendants(function (t, p) {
          for (var i = 0; pos < 0 && t.isText && i < t.text.length; i++) if (/\S/.test(t.text[i])) { if (!n) pos = p + i; else if (!--n) pos = p + i + 1; }
          return pos < 0;
        });
        view.dispatch(view.state.tr.setSelection(pos < 0 ? PM.Selection.atEnd(view.state.doc) : PM.TextSelection.near(view.state.doc.resolve(pos)))); view.focus();
        return view.coordsAtPos(view.state.selection.from);
      },
      destroy: function () { view.destroy(); }
    };
    state(); return me;
  };
})();
