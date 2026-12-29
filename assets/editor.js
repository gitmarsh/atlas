/* The formatting editor for articles, notes and long fields. The browser does the editing (contenteditable); this adds
   the toolbar, clean pasting, pictures and tables. A hidden textarea carries the value, so forms read it like any
   other field. It keeps the original until something is changed. */
(function () {
  'use strict';
  var A = window.App, esc = A.esc;
  var TOOLS = [
    ['bold', '<b>B</b>', 'Bold'], ['italic', '<i>I</i>', 'Italic'], ['underline', '<u>U</u>', 'Underline'], ['strikeThrough', '<s>S</s>', 'Strikethrough'], '|',
    ['insertUnorderedList', '•', 'Bulleted list'], ['insertOrderedList', '1.', 'Numbered list'], ['outdent', '⇤', 'Less indent'], ['indent', '⇥', 'More indent'], '|',
    ['link', '🔗', 'Link'], ['image', '🖼', 'Picture'], ['table', '▦', 'Table'], ['insertHorizontalRule', '―', 'Line'], '|', ['removeFormat', 'T̸', 'Clear formatting'], ['undo', '↶', 'Undo'], ['redo', '↷', 'Redo']];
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
      var s = getSelection(), a = s.anchorNode && s.anchorNode.parentNode.closest('a'), range = s.rangeCount ? s.getRangeAt(0) : null, url = prompt('Address of the link. Leave it empty to remove the link.', a ? a.getAttribute('href') : 'https://');
      if (url === null) return;
      if (range) { s.removeAllRanges(); s.addRange(range); }
      url = url.trim(); if (!url || url === 'https://') return cmd(b, 'unlink');
      if (!/^(https?:|mailto:|tel:|#|\/)/i.test(url)) url = 'https://' + url;
      return s.isCollapsed && !a ? insert(b, '<a href="' + esc(url) + '">' + esc(url) + '</a>') : cmd(b, 'createLink', url);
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
