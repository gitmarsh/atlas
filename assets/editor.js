/* The formatting editor for articles, notes and long fields. The browser does the editing (contenteditable); this adds
   the toolbar, clean pasting, pictures and tables. A hidden textarea carries the value, so forms read it like any
   other field. It keeps the original until something is changed. */
(function () {
  'use strict';
  var A = window.App, esc = A.esc;
  function svg(d) { return '<svg class="icon icon--sm" viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>'; }
  var TOOLS = [
    ['bold', '<b>B</b>', 'Bold (Ctrl+B)'], ['italic', '<i>I</i>', 'Italic (Ctrl+I)'], ['underline', '<u>U</u>', 'Underline (Ctrl+U)'], ['strikeThrough', '<s>S</s>', 'Strikethrough'], '|',
    ['insertUnorderedList', svg('<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>'), 'Bulleted list (Ctrl+Shift+8)'], ['insertOrderedList', svg('<path d="M10 6h10M10 12h10M10 18h10M4 4l1.5-.5V9M3.5 15.5c0-2 3-1.5 2.5.3L3.5 19H6.5"/>'), 'Numbered list (Ctrl+Shift+7)'], ['checks', svg('<path d="M3.5 6l1.5 1.5L8 4.5M3.5 13l1.5 1.5L8 11.5M12 6h8M12 13h8M4 19.5h4M12 19.5h8"/>'), 'Checklist (Ctrl+Shift+9)'], ['outdent', svg('<path d="M20 5H4M20 12h-9M20 19H4M7 9l-3 3 3 3"/>'), 'Less indent'], ['indent', svg('<path d="M20 5H4M20 12h-9M20 19H4M4 9l3 3-3 3"/>'), 'More indent'], '|',
    ['link', svg('<path d="M10 14a4 4 0 006 0l3-3a4 4 0 00-6-6l-1 1M14 10a4 4 0 00-6 0l-3 3a4 4 0 006 6l1-1"/>'), 'Link (Ctrl+K)'], ['image', svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M4 17l5-5 4 4 3-3 4 4M8 9h.01"/>'), 'Picture'], ['table', svg('<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M3 10h18M3 14.5h18M9 5v14M15 5v14"/>'), 'Table'], ['insertHorizontalRule', svg('<path d="M4 12h16"/>'), 'Line'], '|', ['removeFormat', svg('<path d="M6 5h12M12 5v5M10 19h4M5 4l14 16"/>'), 'Clear formatting (Ctrl+\\)'], ['undo', svg('<path d="M8 5L4 9l4 4"/><path d="M4 9h10a5 5 0 010 10h-3"/>'), 'Undo (Ctrl+Z)'], ['redo', svg('<path d="M16 5l4 4-4 4"/><path d="M20 9H10a5 5 0 000 10h3"/>'), 'Redo (Ctrl+Y)']];
  var TABLE = [['row-below', 'Row +'], ['col-right', 'Column +'], ['row-gone', 'Row −'], ['col-gone', 'Column −'], ['table-gone', 'Delete table']];
  var PICTURE = [['25%', 'Small'], ['50%', 'Medium'], ['100%', 'Full width'], ['', 'Original size']];
  A.textToHtml = function (t) { return String(t || '').trim().split(/\n\s*\n/).filter(Boolean).map(function (p) { return '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>'; }).join(''); };
  function frames() { return A.db.settings && A.db.settings.frames; }
  A.show = function (html) { return window.cleanHtml(html, { frames: frames() }); };
  /* For an editor, and back: what Atlas does not show stays where it is, as a marker. */
  A.toEdit = function (html) { return window.cleanHtml(html, { frames: frames(), edit: true }).replace(/ loading="lazy"/g, ''); };
  A.fromEdit = function (html) { return window.cleanHtml(html, { frames: frames(), save: true }).replace(/ loading="lazy"/g, ''); };

  /* The toolbar and the area to write in. `label` names the area, `attrs` go on the box. With `page`, the area is only
     a place for the editor of a whole page, page-editor.js, which has a few more tools. */
  var MORE = '<span class="ed__gap"></span><select data-ed="align" aria-label="Alignment"><option value="">Left</option><option value="center">Centered</option><option value="right">Right</option></select><button type="button" data-ed="highlight" title="Highlight" aria-label="Highlight"><mark>A</mark></button><button type="button" data-ed="code" title="Code in the text" aria-label="Code in the text">' + svg('<path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/>') + '</button>';
  A.editorBox = function (html, label, attrs, page) {
    return '<div class="ed' + attrs + '><div class="ed__bar" role="toolbar" aria-label="Formatting">' +
      '<select data-ed="block" aria-label="Style"><option value="p">Text</option><option value="h2">Heading</option><option value="h3">Subheading</option><option value="h4">Small heading</option><option value="blockquote">Quote</option><option value="pre">Code</option></select>' +
      TOOLS.map(function (t) { return t === '|' ? '<span class="ed__gap"></span>' : '<button type="button" data-ed="' + t[0] + '" title="' + t[2] + '" aria-label="' + t[2].replace(/ \(.*/, '') + '">' + t[1] + '</button>'; }).join('') + (page ? MORE : '') +
      '<span class="ed__table" hidden>' + TABLE.map(function (t) { return '<button type="button" data-ed="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</span>' +
      '<span class="ed__table ed__picture" hidden>' + PICTURE.map(function (t) { return '<button type="button" data-ed="width" data-width="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '<button type="button" data-ed="alt">Describe</button></span></div>' +
      '<div class="ed__link" hidden><input type="text" class="input" aria-label="Address of the link" placeholder="https://"><button type="button" class="btn" data-link="on">Set link</button><button type="button" class="btn" data-link="off">Remove</button><button type="button" class="btn btn--ghost" data-link="no">Cancel</button></div>' +
      (page ? '<div class="ed__place"></div></div>' : '<div class="ed__area rich" contenteditable="true" role="textbox" aria-multiline="true" ' + label + '>' + html + '</div></div>');
  };
  /* `original` is formatted when `isHtml`, else plain text. */
  A.editorField = function (label, name, original, isHtml, tall) {
    var box = A.editorBox(isHtml ? A.toEdit(original) : A.textToHtml(original), 'aria-labelledby="ed-l-' + name + '"', (tall ? ' ed--tall' : '') + '"');
    return '<div class="field"><span id="ed-l-' + name + '">' + esc(label) + '</span>' + box.replace(/<\/div>$/, '') + '<textarea name="' + name + '" hidden>' + esc(original || '') + '</textarea></div></div>';
  };

  function box(el) { return el && el.closest && el.closest('.ed'); }
  function areaOf(b) { return b.querySelector('.ed__area'); }
  A.editorHtml = function (b) {
    var a = areaOf(b); if (!a.textContent.trim() && !a.querySelector('img,table,hr,iframe,[data-held],.checks')) return '';
    /* Browsers put an indented list beside the item it belongs to; it is saved inside it. */
    if (a.querySelector('li + ul, li + ol')) { a = a.cloneNode(true); [].forEach.call(a.querySelectorAll('li + ul, li + ol'), function (l) { while (l.previousElementSibling && l.previousElementSibling.nodeName === 'LI') l.previousElementSibling.appendChild(l); }); }
    return A.fromEdit(a.innerHTML);
  };
  /* Browsers put a new list inside the paragraph it was made from. */
  function tidy(a) {
    var l = a.querySelector('p > ul, p > ol, p > table, p > h2, p > blockquote'); if (!l) return;
    var s = getSelection(), n = s.anchorNode, o = s.anchorOffset, p = l.parentNode;
    while (p.firstChild) p.before(p.firstChild); p.remove();
    if (n && n !== p && a.contains(n)) s.collapse(n, o);
  }
  function changed(b) {
    var a = areaOf(b), t = b.querySelector('textarea');
    tidy(a);
    if (t) t.value = A.editorHtml(b);
    b.setAttribute('data-dirty', '1');
    if (b.onedit) b.onedit();
  }
  function cell() { var s = getSelection(), n = s.rangeCount && s.anchorNode; n = n && (n.nodeType === 1 ? n : n.parentNode); return n && n.closest ? n.closest('td,th') : null; }
  function cmd(b, name, value) { areaOf(b).focus(); document.execCommand(name, false, value); changed(b); }
  function insert(b, html) { cmd(b, 'insertHTML', html); }

  /* Large pictures are reduced before they go into the text. */
  A.shrinkImage = function (file, max, quality) {
    return createImageBitmap(file).then(function (bmp) {
      var k = Math.min(1, max / Math.max(bmp.width, bmp.height));
      if (k === 1 && file.size < 400000 && /^image\/(png|jpeg|gif|webp)$/.test(file.type)) return file;
      var c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      var keep = file.type === 'image/png' && file.size < 3e6, g = c.getContext('2d');
      if (!keep) { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
      g.drawImage(bmp, 0, 0, c.width, c.height);
      return new Promise(function (done) { c.toBlob(done, keep ? 'image/png' : 'image/jpeg', quality || 0.85); });
    });
  };
  function addPictures(b, files) {
    files = Array.prototype.filter.call(files, function (f) { return /^image\//.test(f.type); });
    return files.reduce(function (before, f) {
      return before.then(function () { return A.shrinkImage(f, 1600); }).then(function (blob) {
        return b.upload ? b.upload(blob, f.name || 'picture') : new Promise(function (done) { var r = new FileReader(); r.onload = function () { done(r.result); }; r.readAsDataURL(blob); });
        }).then(function (src) { insert(b, '<p><img src="' + src + '" alt="' + esc((f.name || '').replace(/\.\w+$/, '')) + '"></p>');
      });
    }, Promise.resolve()).catch(function (e) { A.toast(e && (e.status || e.offline) ? Api.words(e) : 'This picture could not be read', true); });
  }
  function tableTool(b, act) {
    var c = cell(); if (!c || !b.contains(c)) return;
    var row = c.parentNode, table = c.closest('table'), at = c.cellIndex, rows = Array.prototype.slice.call(table.rows);
    if (act === 'row-below') { var r = document.createElement('tr'); for (var i = 0; i < row.cells.length; i++) r.appendChild(document.createElement('td')).innerHTML = '<br>'; row.closest('thead') ? (table.tBodies[0] || table.createTBody()).prepend(r) : row.after(r); }
    if (act === 'col-right') rows.forEach(function (x) { var y = x.cells[at]; if (y) { var z = document.createElement(y.nodeName); z.innerHTML = '<br>'; y.after(z); } });
    if (act === 'row-gone') row.remove();
    if (act === 'col-gone') rows.forEach(function (x) { if (x.cells[at]) x.cells[at].remove(); });
    if (act === 'table-gone' || !table.querySelector('td,th')) table.remove();
    changed(b); state(b);
  }
  function run(b, act, el) {
    if (b.page) return b.page.run(act, el);
    if (act === 'block') return cmd(b, 'formatBlock', '<' + el.value + '>');
    if (act === 'link') {
      var s = getSelection(), a = s.anchorNode && s.anchorNode.parentNode.closest('a'), range = s.rangeCount ? s.getRangeAt(0).cloneRange() : null, bar = b.querySelector('.ed__link'), field = bar.querySelector('input');
      bar.hidden = false; field.value = a ? a.getAttribute('href') : ''; bar.querySelector('[data-link=off]').hidden = !a; field.focus(); field.select();
      bar.apply = function (url) {
        bar.hidden = true; areaOf(b).focus(); if (range) { s = getSelection(); s.removeAllRanges(); s.addRange(range); }
        if (url == null) return;
        url = url.trim(); if (!url) return cmd(b, 'unlink');
        if (!/^(https?:|mailto:|tel:|#|\/)/i.test(url)) url = 'https://' + url;
        if (s.isCollapsed && !a) insert(b, '<a href="' + esc(url) + '">' + esc(url) + '</a>'); else { if (a && s.isCollapsed) s.selectAllChildren(a); cmd(b, 'createLink', url); }
      };
      return;
    }
    if (act === 'image') { var f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*'; f.multiple = true; f.onchange = function () { addPictures(b, f.files); }; return f.click(); }
    if (act === 'table') { var td = '<td><br></td><td><br></td><td><br></td>'; return insert(b, '<table><thead><tr>' + td.replace(/td/g, 'th') + '</tr></thead><tbody><tr>' + td + '</tr><tr>' + td + '</tr></tbody></table><p><br></p>'); }
    if (/^(row|col|table)-/.test(act)) return tableTool(b, act);
    if (act === 'checks') return checks(b);
    if (act === 'indent') { /* the inner list of a checklist is one, too */
      var li = item(), sub = li && li.parentNode.classList.contains('checks'); cmd(b, act); li = item();
      if (sub && li && li.parentNode.nodeName === 'UL' && !li.parentNode.className) { li.parentNode.className = 'checks'; changed(b); }
      return;
    }
    if (act === 'width') { var i = b.picture; if (i) { i.removeAttribute('height'); if (el.getAttribute('data-width')) i.setAttribute('width', el.getAttribute('data-width')); else i.removeAttribute('width'); changed(b); } return; }
    if (act === 'alt') return describe(b);
    cmd(b, act);
  }
  /* The item of a list the cursor is in. */
  function item() { var s = getSelection(), n = s.rangeCount && s.anchorNode; n = n && (n.nodeType === 1 ? n : n.parentNode); return n && n.closest ? n.closest('.ed__area li') : null; }
  function checks(b) {
    areaOf(b).focus(); var li = item(), l = li && li.parentNode;
    if (l && l.classList.contains('checks')) { l.removeAttribute('class'); document.execCommand('insertUnorderedList'); return changed(b); }
    if (!l || l.nodeName !== 'UL') { document.execCommand('insertUnorderedList'); tidy(areaOf(b)); li = item(); l = li && li.parentNode; }
    if (l) l.className = 'checks';
    changed(b);
  }
  /* What a picture shows, for those who cannot see it. Uses the row of the link. */
  function describe(b) {
    var i = b.picture, bar = b.querySelector('.ed__link'), f = bar.querySelector('input'); if (!i) return;
    bar.hidden = false; f.value = i.alt; f.placeholder = 'What the picture shows'; bar.querySelector('[data-link=on]').textContent = 'Save'; bar.querySelector('[data-link=off]').hidden = true; f.focus();
    bar.apply = function (t) { bar.hidden = true; f.placeholder = 'https://'; bar.querySelector('[data-link=on]').textContent = 'Set link'; if (t != null) { i.alt = t.trim(); changed(b); } areaOf(b).focus(); };
  }
  function pick(b, img) {
    if (b.picture) b.picture.classList.remove('is-picked'); b.picture = img; if (img) img.classList.add('is-picked');
    b.querySelector('.ed__picture').hidden = !img;
  }
  /* Signs typed at the start of a paragraph, as in other editors: "- ", "1. ", "[] ", "## ", "> ". */
  var SIGNS = { '-': 'insertUnorderedList', '*': 'insertUnorderedList', '1.': 'insertOrderedList', '1)': 'insertOrderedList', '[]': 'checks', '[ ]': 'checks', '#': 'h2', '##': 'h3', '###': 'h4', '>': 'blockquote' };
  function typedSign(b) {
    var s = getSelection(), n = s.anchorNode; if (!s.isCollapsed || !n || n.nodeType !== 3) return false;
    var p = n.parentNode.closest('p, div, li, td, th, h2, h3, h4, blockquote, pre'); if (!p || p.nodeName !== 'P' && !p.classList.contains('ed__area')) return false;
    var sign = n.nodeValue.slice(0, s.anchorOffset), act = SIGNS[sign]; if (!act || n.previousSibling && p.nodeName !== 'P' || p.nodeName === 'P' && p.firstChild !== n) return false;
    var r = document.createRange(); r.setStart(n, 0); r.setEnd(n, s.anchorOffset); s.removeAllRanges(); s.addRange(r); document.execCommand('delete');
    if (/^(h\d|blockquote)$/.test(act)) cmd(b, 'formatBlock', '<' + act + '>'); else if (act === 'checks') checks(b); else cmd(b, act);
    return true;
  }
  /* An address becomes a link when the word is finished. */
  function linkWord(b) {
    var s = getSelection(), n = s.anchorNode; if (!s.isCollapsed || !n || n.nodeType !== 3 || n.parentNode.closest('a, pre, code')) return;
    var at = s.anchorOffset, m = /(?:^|\s)((?:https?:\/\/|www\.)[^\s<>"]+[^\s<>".,;:!?)])$/i.exec(n.nodeValue.slice(0, at)); if (!m) return;
    var r = document.createRange(); r.setStart(n, at - m[1].length); r.setEnd(n, at); s.removeAllRanges(); s.addRange(r);
    document.execCommand('createLink', false, /^www/i.test(m[1]) ? 'https://' + m[1] : m[1]); s.collapseToEnd(); changed(b);
  }

  function state(b) {
    if (b.page) return b.page.state();
    ['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList'].forEach(function (c) { var on = false; try { on = document.queryCommandState(c); } catch (e) {} b.querySelector('[data-ed=' + c + ']').setAttribute('aria-pressed', on); });
    var block = String(document.queryCommandValue('formatBlock') || 'p').toLowerCase(), sel = b.querySelector('select'); sel.value = block; if (!sel.value) sel.value = 'p';
    if (/^h\d$/.test(block)) b.querySelector('[data-ed=bold]').setAttribute('aria-pressed', false); /* a heading is always bold */
    b.querySelector('.ed__table').hidden = !cell();
    var li = item(); b.querySelector('[data-ed=checks]').setAttribute('aria-pressed', !!li && li.parentNode.classList.contains('checks'));
  }

  document.addEventListener('click', function (e) { var l = e.target.closest && e.target.closest('[data-link]'); if (!l) return; var bar = l.closest('.ed__link'), k = l.getAttribute('data-link'); bar.apply(k === 'on' ? bar.querySelector('input').value : k === 'off' ? '' : null); });
  document.addEventListener('keydown', function (e) { var bar = e.target.closest && e.target.closest('.ed__link'); if (!bar || (e.key !== 'Enter' && e.key !== 'Escape')) return; e.preventDefault(); e.stopPropagation(); bar.apply(e.key === 'Enter' ? bar.querySelector('input').value : null); }, true);
  document.addEventListener('mousedown', function (e) { if (e.target.closest && e.target.closest('button[data-ed]')) e.preventDefault(); }); /* keeps the selection */
  document.addEventListener('click', function (e) { var t = e.target.closest && e.target.closest('button[data-ed]'), b = box(t); if (b) { run(b, t.getAttribute('data-ed'), t); state(b); } });
  document.addEventListener('change', function (e) { var act = e.target.nodeName === 'SELECT' && e.target.getAttribute('data-ed'); if (act) run(box(e.target), act, e.target); });
  document.addEventListener('input', function (e) { if (e.target.classList && e.target.classList.contains('ed__area')) changed(box(e.target)); });
  document.addEventListener('selectionchange', function () { var n = getSelection().anchorNode, b = n && box(n.nodeType === 1 ? n : n.parentNode); if (b) state(b); });
  document.addEventListener('focusin', function (e) { if (e.target.classList && e.target.classList.contains('ed__area')) { document.execCommand('defaultParagraphSeparator', false, 'p'); document.execCommand('styleWithCSS', false, false); } });
  document.addEventListener('paste', function (e) {
    var b = e.target.closest && e.target.closest('.ed__area') && box(e.target); if (!b) return;
    var d = e.clipboardData, html = d.getData('text/html');
    var text = d.getData('text/plain').trim(), here = getSelection().anchorNode;
    if (here && (here.nodeType === 1 ? here : here.parentNode).closest('pre')) { e.preventDefault(); document.execCommand('insertText', false, d.getData('text/plain')); return changed(b); }
    if (/^https?:\/\/\S+$/i.test(text)) { e.preventDefault(); if (getSelection().isCollapsed) insert(b, '<a href="' + esc(text) + '">' + esc(text) + '</a>'); else cmd(b, 'createLink', text); return; }
    if (html && !(d.files.length && /^\s*(<meta[^>]*>)?\s*<img[^>]*>\s*$/i.test(html.replace(/<!--.*?-->|<\/?(html|body)[^>]*>/g, '')))) { e.preventDefault(); insert(b, window.tidyPaste(html)); }
    else if (d.files.length) { e.preventDefault(); addPictures(b, d.files); }
  });
  document.addEventListener('drop', function (e) {
    var b = e.target.closest && e.target.closest('.ed__area') && box(e.target); if (!b || !e.dataTransfer.files.length) return;
    e.preventDefault(); areaOf(b).focus(); addPictures(b, e.dataTransfer.files);
  });
  document.addEventListener('keydown', function (e) {
    var b = e.target.classList && e.target.classList.contains('ed__area') && box(e.target); if (!b) return;
    if (e.key === 'Tab') { var c = cell(); if (!c) { if (item()) { e.preventDefault(); run(b, e.shiftKey ? 'outdent' : 'indent'); } return; } e.preventDefault(); var all = Array.prototype.slice.call(c.closest('table').querySelectorAll('td,th')), next = all[all.indexOf(c) + (e.shiftKey ? -1 : 1)]; if (!next && !e.shiftKey) { tableTool(b, 'row-below'); next = c.parentNode.nextElementSibling && c.parentNode.nextElementSibling.cells[0]; } if (next) { var r = document.createRange(); r.selectNodeContents(next); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); } }
    var ctrl = e.ctrlKey || e.metaKey, key = e.code.replace(/^(Digit|Key|Numpad)/, ''), to = null;
    if (ctrl && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') to = 'link';
    if (ctrl && e.shiftKey && !e.altKey) to = { 7: 'insertOrderedList', 8: 'insertUnorderedList', 9: 'checks', X: 'strikeThrough' }[key] || null;
    if (ctrl && !e.shiftKey && !e.altKey && e.key === '\\') to = 'removeFormat';
    if (to) { e.preventDefault(); run(b, to); return state(b); }
    if (ctrl && e.altKey && /^[0-3]$/.test(key)) { e.preventDefault(); cmd(b, 'formatBlock', '<' + ['p', 'h2', 'h3', 'h4'][key] + '>'); return state(b); }
  });
  /* Not by key: the keyboard of a phone does not say which one was pressed. */
  document.addEventListener('beforeinput', function (e) {
    var b = e.target.classList && e.target.classList.contains('ed__area') && box(e.target); if (!b || e.isComposing) return;
    var space = e.inputType === 'insertText' && e.data === ' ', enter = e.inputType === 'insertParagraph';
    if (space && typedSign(b)) { e.preventDefault(); return state(b); }
    if (space || enter) linkWord(b);
    if (enter) { var was = item(); if (was && was.classList.contains('is-done')) setTimeout(function () { var now = item(); if (now && now !== was) { now.removeAttribute('class'); changed(b); } }); }
  });
  /* The box of a checklist item is drawn in the space left of the text. */
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('.ed__area') && box(e.target); if (!b) return;
    pick(b, e.target.nodeName === 'IMG' ? e.target : null);
    var li = e.target.closest('.checks > li'); if (!li || e.target !== li) return;
    var z = parseFloat(getComputedStyle(document.body).zoom) || 1;
    if (e.clientX < li.getBoundingClientRect().left + 26 * z) { li.classList.toggle('is-done'); if (!li.classList.length) li.removeAttribute('class'); changed(b); }
  });
  /* A link is followed with Ctrl, as in other editors. */
  document.addEventListener('click', function (e) { var a = (e.ctrlKey || e.metaKey) && e.target.closest && e.target.closest('.ed__area a[href]'); if (a) { e.preventDefault(); window.open(a.href, '_blank', 'noopener'); } });
  A.editorsDirty = function () { return !!document.querySelector('#modal-form .ed[data-dirty]'); };
})();
