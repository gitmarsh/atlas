/* The formatting editor for articles, notes and long fields. The browser does the editing (contenteditable); this adds
   the toolbar, clean pasting, pictures and tables. A hidden textarea carries the value, so forms read it like any
   other field. It keeps the original until something is changed. */
(function () {
  'use strict';
  var A = window.App, esc = A.esc;
  function svg(d) { return '<svg class="icon icon--sm" viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>'; }
  var TOOLS = [
    ['bold', '<b>B</b>', 'Bold'], ['italic', '<i>I</i>', 'Italic'], ['underline', '<u>U</u>', 'Underline'], ['strikeThrough', '<s>S</s>', 'Strikethrough'], '|',
    ['insertUnorderedList', svg('<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>'), 'Bulleted list'], ['insertOrderedList', svg('<path d="M10 6h10M10 12h10M10 18h10M4 4l1.5-.5V9M3.5 15.5c0-2 3-1.5 2.5.3L3.5 19H6.5"/>'), 'Numbered list'], ['outdent', svg('<path d="M20 5H4M20 12h-9M20 19H4M7 9l-3 3 3 3"/>'), 'Less indent'], ['indent', svg('<path d="M20 5H4M20 12h-9M20 19H4M4 9l3 3-3 3"/>'), 'More indent'], '|',
    ['link', svg('<path d="M10 14a4 4 0 006 0l3-3a4 4 0 00-6-6l-1 1M14 10a4 4 0 00-6 0l-3 3a4 4 0 006 6l1-1"/>'), 'Link'], ['image', svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M4 17l5-5 4 4 3-3 4 4M8 9h.01"/>'), 'Picture'], ['table', svg('<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M3 10h18M3 14.5h18M9 5v14M15 5v14"/>'), 'Table'], ['insertHorizontalRule', svg('<path d="M4 12h16"/>'), 'Line'], '|', ['removeFormat', svg('<path d="M6 5h12M12 5v5M10 19h4M5 4l14 16"/>'), 'Clear formatting'], ['undo', svg('<path d="M8 5L4 9l4 4"/><path d="M4 9h10a5 5 0 010 10h-3"/>'), 'Undo'], ['redo', svg('<path d="M16 5l4 4-4 4"/><path d="M20 9H10a5 5 0 000 10h3"/>'), 'Redo']];
  var TABLE = [['row-below', 'Row +'], ['col-right', 'Column +'], ['row-gone', 'Row −'], ['col-gone', 'Column −'], ['table-gone', 'Delete table']];
  A.textToHtml = function (t) { return String(t || '').trim().split(/\n\s*\n/).filter(Boolean).map(function (p) { return '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>'; }).join(''); };
  A.show = function (html) { return window.cleanHtml(html, { frames: A.db.settings && A.db.settings.frames }); };

  /* `original` is formatted when `isHtml`, else plain text. */
  A.editorField = function (label, name, original, isHtml, tall) {
    var html = isHtml ? A.show(original) : A.textToHtml(original);
    return '<div class="field"><span id="ed-l-' + name + '">' + esc(label) + '</span><div class="ed' + (tall ? ' ed--tall' : '') + '"><div class="ed__bar" role="toolbar" aria-label="Formatting">' +
      '<select data-ed="block" aria-label="Style"><option value="p">Text</option><option value="h2">Heading</option><option value="h3">Subheading</option><option value="h4">Small heading</option><option value="blockquote">Quote</option><option value="pre">Code</option></select>' +
      TOOLS.map(function (t) { return t === '|' ? '<span class="ed__gap"></span>' : '<button type="button" data-ed="' + t[0] + '" title="' + t[2] + '" aria-label="' + t[2] + '">' + t[1] + '</button>'; }).join('') +
      '<span class="ed__table" hidden>' + TABLE.map(function (t) { return '<button type="button" data-ed="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</span></div>' +
      '<div class="ed__link" hidden><input type="text" class="input" aria-label="Address of the link" placeholder="https://"><button type="button" class="btn" data-link="on">Set link</button><button type="button" class="btn" data-link="off">Remove</button><button type="button" class="btn btn--ghost" data-link="no">Cancel</button></div>' +
      '<div class="ed__area rich" contenteditable="true" role="textbox" aria-multiline="true" aria-labelledby="ed-l-' + name + '">' + html + '</div><textarea name="' + name + '" hidden>' + esc(original || '') + '</textarea></div></div>';
  };

  function box(el) { return el && el.closest && el.closest('.ed'); }
  function areaOf(b) { return b.querySelector('.ed__area'); }
  function changed(b) {
    var a = areaOf(b), empty = !a.textContent.trim() && !a.querySelector('img,table,hr,iframe');
    b.querySelector('textarea').value = empty ? '' : window.cleanHtml(a.innerHTML, { frames: A.db.settings && A.db.settings.frames }).replace(/ loading="lazy"/g, '');
    b.setAttribute('data-dirty', '1');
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
        return new Promise(function (done) { var r = new FileReader(); r.onload = function () { insert(b, '<p><img src="' + r.result + '" alt="' + esc((f.name || '').replace(/\.\w+$/, '')) + '"></p>'); done(); }; r.readAsDataURL(blob); });
      });
    }, Promise.resolve()).catch(function () { A.toast('This picture could not be read'); });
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
    cmd(b, act);
  }
  function state(b) {
    ['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList'].forEach(function (c) { var on = false; try { on = document.queryCommandState(c); } catch (e) {} b.querySelector('[data-ed=' + c + ']').setAttribute('aria-pressed', on); });
    var block = String(document.queryCommandValue('formatBlock') || 'p').toLowerCase(), sel = b.querySelector('select'); sel.value = block; if (!sel.value) sel.value = 'p';
    b.querySelector('.ed__table').hidden = !cell();
  }

  document.addEventListener('click', function (e) { var l = e.target.closest && e.target.closest('[data-link]'); if (!l) return; var bar = l.closest('.ed__link'), k = l.getAttribute('data-link'); bar.apply(k === 'on' ? bar.querySelector('input').value : k === 'off' ? '' : null); });
  document.addEventListener('keydown', function (e) { var bar = e.target.closest && e.target.closest('.ed__link'); if (!bar || (e.key !== 'Enter' && e.key !== 'Escape')) return; e.preventDefault(); e.stopPropagation(); bar.apply(e.key === 'Enter' ? bar.querySelector('input').value : null); }, true);
  document.addEventListener('mousedown', function (e) { if (e.target.closest && e.target.closest('button[data-ed]')) e.preventDefault(); }); /* keeps the selection */
  document.addEventListener('click', function (e) { var t = e.target.closest && e.target.closest('button[data-ed]'), b = box(t); if (b) { run(b, t.getAttribute('data-ed'), t); state(b); } });
  document.addEventListener('change', function (e) { if (e.target.getAttribute && e.target.getAttribute('data-ed') === 'block') run(box(e.target), 'block', e.target); });
  document.addEventListener('input', function (e) { if (e.target.classList && e.target.classList.contains('ed__area')) changed(box(e.target)); });
  document.addEventListener('selectionchange', function () { var n = getSelection().anchorNode, b = n && box(n.nodeType === 1 ? n : n.parentNode); if (b) state(b); });
  document.addEventListener('focusin', function (e) { if (e.target.classList && e.target.classList.contains('ed__area')) { document.execCommand('defaultParagraphSeparator', false, 'p'); document.execCommand('styleWithCSS', false, false); } });
  document.addEventListener('paste', function (e) {
    var b = e.target.closest && e.target.closest('.ed__area') && box(e.target); if (!b) return;
    var d = e.clipboardData, html = d.getData('text/html');
    if (html) { e.preventDefault(); insert(b, window.cleanHtml(html, { plain: true }).replace(/<(p|span|div)>\s*<\/\1>/g, '')); }
    else if (d.files.length) { e.preventDefault(); addPictures(b, d.files); }
  });
  document.addEventListener('drop', function (e) {
    var b = e.target.closest && e.target.closest('.ed__area') && box(e.target); if (!b || !e.dataTransfer.files.length) return;
    e.preventDefault(); areaOf(b).focus(); addPictures(b, e.dataTransfer.files);
  });
  document.addEventListener('keydown', function (e) {
    var b = e.target.classList && e.target.classList.contains('ed__area') && box(e.target); if (!b) return;
    if (e.key === 'Tab') { var c = cell(); if (!c) return; e.preventDefault(); var all = Array.prototype.slice.call(c.closest('table').querySelectorAll('td,th')), next = all[all.indexOf(c) + (e.shiftKey ? -1 : 1)]; if (!next && !e.shiftKey) { tableTool(b, 'row-below'); next = c.parentNode.nextElementSibling && c.parentNode.nextElementSibling.cells[0]; } if (next) { var r = document.createRange(); r.selectNodeContents(next); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); } }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); run(b, 'link'); }
  });
  A.editorsDirty = function () { return !!document.querySelector('#modal-form .ed[data-dirty]'); };
})();
