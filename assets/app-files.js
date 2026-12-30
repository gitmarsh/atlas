/* Files on records, client photos, client logos and texts, public article links, own branding. Server only. */
(function () {
  'use strict';
  var W = window.App.words, A = window.App, V = A.views, UI = A.ui, H = A.h, esc = A.esc, icon = A.icon, btn = H.btn, enc = encodeURIComponent;
  function reload() { return A.loadRemote().then(function () { A.render(); }); }
  Api.upload = function (method, url, blob) {
    return fetch(url, { method: method, credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: blob }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (d) { if (!r.ok) throw new Error(d && d.error && d.error.message || (r.status === 413 ? 'The file is too large' : 'Upload failed')); return d; });
    });
  };
  function size(n) { return n < 1024 ? n + ' bytes' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB'; }
  /* One after the other: a phone's worth of photos at once would choke a small server. */
  function each(files, send, what) {
    var list = Array.prototype.slice.call(files), ok = 0, failed = '';
    return list.reduce(function (before, f, i) {
      return before.then(function () { A.toast('Uploading ' + (list.length > 1 ? (i + 1) + ' of ' + list.length : f.name) + '…'); return send(f).then(function () { ok++; }, function (e) { failed = f.name + ': ' + e.message; }); });
    }, Promise.resolve()).then(reload).then(function () { A.toast(failed || (ok === 1 ? what + ' added' : ok + ' ' + what.toLowerCase() + 's added')); });
  }
  function filePick(label, act, attrs, accept) { return '<label class="btn btn--ghost">' + icon('plus', 'icon--sm') + label + '<input type="file" class="sr-only" multiple data-act="' + act + '" ' + attrs + (accept ? ' accept="' + accept + '"' : '') + '></label>'; }

  /* ================= files on a record ================= */
  A.filesGroup = function (type, id) {
    var list = (A.db.files || []).filter(function (f) { return f.type === type && f.record === id; }), R = 'data-type="' + type + '" data-id="' + esc(id) + '"';
    return '<div data-drop="files" ' + R + '>' + H.group('files', 'Files', list.length, (list.length ? '<ul class="rows">' + list.map(function (f) {
      var opens = /^image\/|pdf$/.test(f.mime);
      return '<li><div>' + icon(/^image\//.test(f.mime) ? 'camera' : 'file', 'icon--sm') + '<a class="grow" href="' + f.url + (opens ? '' : '?download') + '"' + (opens ? ' target="_blank" rel="noopener"' : ' download') + '><span class="t">' + esc(f.name) + '</span><span class="s">' + size(f.size) + ' · ' + esc(f.by) + ' · ' + A.ago(f.created) + '</span></a>' +
        A.menu('file-' + f.id, icon('more', 'icon--sm'), 'class="btn btn--ghost btn--icon" aria-label="More for ' + esc(f.name) + '"', '<a class="menu__item" href="' + f.url + '?download" download>' + icon('file') + 'Download</a><button type="button" class="menu__item" data-act="file-name" data-id="' + f.id + '">' + icon('edit') + 'Rename</button><button type="button" class="menu__item menu__item--danger" data-act="file-del" data-id="' + f.id + '">' + icon('trash') + 'Delete</button>') + '</div></li>';
    }).join('') + '</ul>' : '<p class="muted">Drop files here, or use Add</p>'), filePick('Add', 'file-add', R)) + '</div>';
  };
  function addFiles(files, type, id) { return each(files, function (f) { return Api.upload('POST', '/api/records/' + type + '/' + enc(id) + '/files?name=' + enc(f.name), f); }, 'File'); }
  function fileOf(id) { return A.find(A.db.files, id) || A.find(A.db.photos, id); }
  function rename(f) {
    A.modal({ title: 'Rename ' + f.name, body: A.field('Name', 'name', f.name, { required: true }), onSubmit: function (d) { Api.try(Api.put('/api/files/' + f.id, { name: d.name.trim() }), 'Renamed').then(function (r) { if (r) { A.closeModal(); reload(); } }); return false; } });
  }

  /* ================= photos ================= */
  function photosOf(cid, folder) {
    var sort = UI.photoSort || 'name';
    return A.db.photos.filter(function (p) { return p.company === cid && (p.folder || '') === folder; }).sort(function (a, b) { return sort === 'new' ? (a.created < b.created ? 1 : -1) : a.name.localeCompare(b.name) * (sort === 'za' ? -1 : 1); });
  }
  function photosPage(c, sub) {
    var folder = sub ? A.find(A.db.photoFolders, sub) : null; if (sub && !folder) return H.notFound('Photo folder');
    var base = [[W('Clients'), '#/c'], [c.name, '#/c/' + c.id]], mode = UI.photoMode || 'large', C = 'data-company="' + esc(c.id) + '"', list = photosOf(c.id, folder ? folder.id : '');
    var folders = folder ? [] : A.db.photoFolders.filter(function (f) { return f.company === c.id; });
    var tiles = folders.map(function (f) { var n = photosOf(c.id, f.id); return '<a class="photo-tile" href="#/c/' + c.id + '/photos/' + f.id + '">' + (n[0] ? '<img src="' + n[0].url + '" alt="" loading="lazy">' : icon('folder', 'icon--lg')) + '<strong>' + esc(f.name) + '</strong><span class="small muted">' + n.length + (n.length === 1 ? ' photo' : ' photos') + '</span></a>'; })
      .concat(list.map(function (p) { return '<button type="button" class="photo-tile" data-act="photo-open" data-id="' + p.id + '"><img src="' + p.url + '" alt="" loading="lazy"><span>' + esc(p.name) + '</span></button>'; }));
    var opt = function (v, l) { return '<option value="' + v + '"' + ((UI.photoSort || 'name') === v ? ' selected' : '') + '>' + l + '</option>'; };
    var main = H.listHead(folder ? base.concat([['Photos', '#/c/' + c.id + '/photos'], [folder.name]]) : base.concat([['Photos']]), 'c:photos', folder ? folder.name : 'Photos', '',
      (folder ? btn('Rename', 'pfolder-name', 'data-id="' + folder.id + '"', 'edit') + btn('Delete folder', 'pfolder-del', 'data-id="' + folder.id + '"', 'trash', 'btn--danger') : btn('New Folder', 'pfolder-new', C, 'folder')) +
      filePick('Add photos', 'photo-add', C + ' data-folder="' + (folder ? folder.id : '') + '"', 'image/*').replace('btn btn--ghost', 'btn btn--primary')) +
      '<div class="toolbar"><div class="seg" role="group" aria-label="View">' + [['large', 'Large grid'], ['small', 'Small grid'], ['list', 'List']].map(function (m) { return '<button type="button" data-act="photo-mode" data-key="' + m[0] + '" aria-pressed="' + (mode === m[0]) + '">' + m[1] + '</button>'; }).join('') + '</div>' +
      '<label class="small">Sort by: <select class="input" style="display:inline-block;width:auto" data-act="photo-sort">' + opt('name', 'Name A→Z') + opt('za', 'Name Z→A') + opt('new', 'Newest') + '</select></label></div>' +
      '<div data-drop="photos" ' + C + ' data-folder="' + (folder ? folder.id : '') + '">' + (tiles.length ? '<div class="photo-grid photo-grid--' + mode + '">' + tiles.join('') + '</div>' : '<div class="card"><div class="empty">' + icon('camera', 'icon--lg') + '<p>Drop photos here, or use Add photos</p></div></div>') + '</div>';
    return { nav: 'c', title: 'Photos · ' + c.name, html: H.shell(H.clientSidebar(c, 'photos'), main) };
  }
  function addPhotos(files, cid, folder) {
    files = Array.prototype.filter.call(files, function (f) { return /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif)$/i.test(f.name); });
    if (!files.length) { A.toast('Choose pictures'); return; }
    return each(files, function (f) {
      return A.shrinkImage(f, 2400, 0.88).catch(function () { throw new Error('This picture format is not supported here'); }).then(function (b) { return Api.upload('POST', '/api/companies/' + enc(cid) + '/photos?name=' + enc(f.name) + (folder ? '&folder=' + enc(folder) : ''), b); });
    }, 'Photo');
  }
  function openPhoto(id) {
    var p = A.find(A.db.photos, id); if (!p) return;
    var list = photosOf(p.company, p.folder || ''), at = list.indexOf(p), folders = A.db.photoFolders.filter(function (f) { return f.company === p.company; });
    var step = function (n, l) { var x = list[at + n]; return '<button type="button" class="btn" data-act="photo-open"' + (x ? ' data-id="' + x.id + '"' : ' disabled') + '>' + l + '</button>'; };
    A.modal({ title: p.name, wide: true, cancel: 'Close', body: '<img class="photo-full" src="' + p.url + '" alt="' + esc(p.name) + '"><p class="small muted">' + esc(p.by) + ' · ' + A.date(p.created, true) + ' · ' + size(p.size) + '</p><div class="btn-group" style="flex-wrap:wrap">' + step(-1, '← Previous') + step(1, 'Next →') +
      '<a class="btn" href="' + p.url + '?download" download>' + icon('file', 'icon--sm') + 'Download</a>' + btn('Rename', 'file-name', 'data-id="' + p.id + '"', 'edit') + btn('Delete', 'file-del', 'data-id="' + p.id + '"', 'trash', 'btn--danger') +
      (folders.length ? '<label class="small">Folder <select class="input" style="display:inline-block;width:auto" data-act="photo-move" data-id="' + p.id + '"><option value="">None</option>' + folders.map(function (f) { return '<option value="' + f.id + '"' + (f.id === p.folder ? ' selected' : '') + '>' + esc(f.name) + '</option>'; }).join('') + '</select></label>' : '') + '</div>' });
  }
  function folderForm(cid, f) {
    A.modal({ title: f ? 'Rename folder' : 'New folder', submit: f ? 'Save' : 'Create', body: A.field('Folder name', 'name', f && f.name, { required: true }),
      onSubmit: function (d) { Api.try(f ? Api.put('/api/photo-folders/' + f.id, d) : Api.post('/api/companies/' + enc(cid) + '/photo-folders', d), null).then(function (r) { if (r) { A.closeModal(); reload(); } }); return false; } });
  }

  /* ================= clients: logo and texts ================= */
  /* Without a logo: two letters on a colour of its own, always the same one, so that a client is known at a glance. */
  A.logoTile = function (c, cls) {
    var h = 0, n = c.name || '?'; for (var i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) % 360;
    return '<span class="logo-tile ' + (cls || '') + (c.logo ? ' logo-tile--img' : ' logo-tile--own" style="--h:' + h) + '" aria-hidden="true">' + (c.logo ? '<img src="' + esc(c.logo) + '" alt="">' : esc(A.initials(n))) + '</span>';
  };
  A.logoPick = function (c) { return '<div class="field"><span>Logo</span><div class="btn-group" style="align-items:center">' + (c.id ? A.logoTile(c) : '') + '<input type="file" id="logo-file" aria-label="Logo, a picture file" accept="image/png,image/jpeg,image/webp,image/gif">' + (c.logo ? '<label class="check"><input type="checkbox" name="logoGone">Remove it</label>' : '') + '</div></div>'; };
  /* After the client itself was saved: sends or removes the logo, if the form asked for it. */
  A.logoSend = function (cid, file, gone) {
    if (file) return A.shrinkImage(file, 512).then(function (b) { return Api.upload('PUT', '/api/companies/' + enc(cid) + '/logo', b); });
    return gone ? Api.del('/api/companies/' + enc(cid) + '/logo') : Promise.resolve();
  };
  function textForm(c, key) {
    var over = false;
    A.modal({ title: key === 'notes' ? 'Quick notes of ' + c.name : 'Portal overview of ' + c.name, wide: true, guard: true, body: A.editorField(key === 'notes' ? 'Only your team sees this' : W('The client sees this in the portal'), key, c[key], true, true),
      onSubmit: function (d) { if (d[key] === A.formStart()[key]) return true; var b = {}; b[key] = d[key]; if (!over) b.seen = c[key] || ''; Api.try(Api.put('/api/companies/' + enc(c.id), b).catch(function (e) { over = over || e.status === 409; throw e; }), 'Saved').then(function (r) { if (r) { A.closeModal(); reload(); } }); return false; } });
  }

  /* ================= public article links ================= */
  function shareUrl(a) { return A.address() + '/article.html#' + a.share; }
  A.articleShare = function (a) {
    if (A.db.settings.sharing === false) return '';
    return H.group('art-share', 'Public link', null, a.share ? '<p class="secret"><input type="text" class="input mono small" readonly value="' + esc(shareUrl(a)) + '" aria-label="Public address"><button type="button" class="btn btn--ghost btn--icon" data-act="copy" data-text="' + esc(shareUrl(a)) + '" aria-label="Copy the link">' + icon('copy', 'icon--sm') + '</button></p><p class="btn-group" style="margin-top:8px"><a class="btn" href="' + esc(shareUrl(a)) + '" target="_blank" rel="noopener">' + icon('external', 'icon--sm') + 'Open</a>' + btn('Stop sharing', 'art-unshare', 'data-id="' + esc(a.id) + '"', 'x', 'btn--danger') + '</p><p class="small muted" style="margin-top:8px">Anybody with this link can read the article as it is now, and later changes.</p>'
      : '<p class="muted" style="margin-bottom:8px">Let people without an account read this article.</p>' + btn('Create public link', 'art-share', 'data-id="' + esc(a.id) + '"', 'external'));
  };

  /* ================= own branding ================= */
  A.applyBranding = function (b) {
    A.branding = b || A.branding || {};
    var link = document.getElementById('brand-css'), safe = /[?&]safe\b/.test(location.search);
    if (A.branding.css && !safe) { if (!link) { link = document.createElement('link'); link.id = 'brand-css'; link.rel = 'stylesheet'; document.head.appendChild(link); } if (link.getAttribute('href') !== A.branding.css) link.href = A.branding.css; } else if (link) link.remove();
    if (A.branding.favicon) Array.prototype.forEach.call(document.querySelectorAll('link[rel=icon]'), function (l) { if (l.getAttribute('href') !== A.branding.favicon) l.href = A.branding.favicon; });
  };
  A.brandCards = function () {
    var b = A.branding || {}, one = function (key, title, note) {
      return '<div class="line"><span><strong>' + title + '</strong><br><span class="muted small">' + note + '</span></span><span class="btn-group" style="align-items:center">' + (b[key] ? '<img class="brand-preview" src="' + esc(b[key]) + '" alt="Current ' + title.toLowerCase() + '">' : '') +
        '<label class="btn">' + (b[key] ? 'Change' : 'Choose') + '<input type="file" class="sr-only" accept="image/png,image/jpeg,image/webp,image/gif" data-act="brand-file" data-key="' + key + '"></label>' + (b[key] ? btn('Remove', 'brand-del', 'data-key="' + key + '"', 'trash') : '') + '</span></div>';
    };
    return '<section class="card"><h2>Logos</h2>' + one('header', 'Header', 'Top left, on light and on dark. About 250 × 108 pixels') + one('signin', 'Sign-in and public pages', 'On light and on dark. About 640 × 280 pixels') + one('favicon', 'Browser icon', 'Square, 64 × 64 pixels') + one('dashboard', 'Dashboard background', 'A wide picture, reduced to 1,920 pixels') + '</section>' +
      '<section class="card"><h2>Own stylesheet</h2><label class="field"><span>CSS for every page</span><textarea id="brand-css-text" class="mono" rows="8" spellcheck="false" placeholder="Loading…"></textarea></label>' + btn('Save', 'brand-css', '', 'check', 'btn--primary') + '<p class="note">If it makes Atlas unusable, open <span class="mono">' + esc(location.origin) + '/?safe</span>, which leaves it out.</p></section>';
  };
  var design0 = V.admin;
  V.admin = function (key) {
    var v = design0(key);
    if (A.remote && key === 'design') setTimeout(function () {
      var t = document.getElementById('brand-css-text'); if (!t || t.value || UI.cssText !== undefined && (t.value = UI.cssText, t.placeholder = '', true)) return;
      (A.branding.css ? fetch(A.branding.css).then(function (r) { return r.text(); }) : Promise.resolve('')).then(function (x) { UI.cssText = x; var n = document.getElementById('brand-css-text'); if (n) { n.value = x; n.placeholder = ''; } });
    });
    return v;
  };
  function branded(p, text) { return Api.try(p, text).then(function (b) { if (b) { A.branding = {}; A.db.branding = b; A.applyBranding(b); A.render(); } }); }

  /* ================= hooks ================= */
  var section0 = V.clientSection;
  V.clientSection = function (c, key, sub) { return A.remote && key === 'photos' ? photosPage(c, sub) : section0(c, key, sub); };
  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    var d = function (k) { return el.getAttribute('data-' + k); }, x;
    if (A.remote) switch (act) {
      case 'file-name': x = fileOf(d('id')); if (x) rename(x); return;
      case 'file-del': x = fileOf(d('id')); if (x) A.confirm('Delete ' + x.name, 'Delete “' + x.name + '”? This cannot be undone.', 'Delete', function () { Api.try(Api.del('/api/files/' + x.id), 'Deleted ' + x.name).then(reload); }); return;
      case 'photo-open': openPhoto(d('id')); return;
      case 'pfolder-new': folderForm(d('company')); return;
      case 'pfolder-name': x = A.find(A.db.photoFolders, d('id')); if (x) folderForm(x.company, x); return;
      case 'pfolder-del': x = A.find(A.db.photoFolders, d('id')); if (x) A.confirm('Delete folder', 'Delete “' + x.name + '”? Its photos stay, without a folder.', 'Delete', function () { Api.try(Api.del('/api/photo-folders/' + x.id), 'Folder deleted').then(function (r) { if (r) { location.hash = '#/c/' + x.company + '/photos'; reload(); } }); }); return;
      case 'client-text': x = A.company(d('id')); if (x) textForm(x, d('key')); return;
      case 'art-share': Api.try(Api.post('/api/articles/' + enc(d('id')) + '/share'), 'Public link created').then(function (r) { if (r) reload(); }); return;
      case 'art-unshare': Api.try(Api.del('/api/articles/' + enc(d('id')) + '/share'), 'The link stopped working').then(function (r) { if (r) reload(); }); return;
      case 'brand-del': branded(Api.del('/api/admin/branding/' + d('key')), 'Removed. Reload to see the original browser icon'); return;
      case 'brand-css': x = document.getElementById('brand-css-text').value; UI.cssText = x; branded(x.trim() ? Api.upload('PUT', '/api/admin/branding/css', new Blob([x])) : Api.del('/api/admin/branding/css'), 'Stylesheet saved'); return;
    }
    return click0 && click0(act, el, e);
  };
  var change0 = A.extraChange;
  A.extraChange = function (act, el) {
    var d = function (k) { return el.getAttribute('data-' + k); };
    if (act === 'file-add') { addFiles(el.files, d('type'), d('id')); return; }
    if (act === 'photo-add') { addPhotos(el.files, d('company'), d('folder')); return; }
    if (act === 'photo-move') { Api.try(Api.put('/api/files/' + d('id'), { folder: el.value || null }), 'Moved').then(function (r) { if (r) { A.closeModal(); reload(); } }); return; }
    if (act === 'brand-file') { if (el.files[0]) branded(A.shrinkImage(el.files[0], d('key') === 'dashboard' ? 1920 : 1280, 0.8).then(function (b) { return Api.upload('PUT', '/api/admin/branding/' + d('key'), b); }), 'Logo saved'); return; }
    return change0 && change0(act, el);
  };
  function dropZone(e) { return e.target.closest && e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') >= 0 ? e.target.closest('[data-drop]') : null; }
  document.addEventListener('dragover', function (e) { var z = dropZone(e); if (z) { e.preventDefault(); z.classList.add('is-drop'); } });
  document.addEventListener('dragleave', function (e) { var z = e.target.closest && e.target.closest('[data-drop]'); if (z && !z.contains(e.relatedTarget)) z.classList.remove('is-drop'); });
  document.addEventListener('drop', function (e) {
    var z = dropZone(e); if (!z) return; e.preventDefault(); z.classList.remove('is-drop');
    var d = function (k) { return z.getAttribute('data-' + k); };
    if (d('drop') === 'photos') addPhotos(e.dataTransfer.files, d('company'), d('folder')); else addFiles(e.dataTransfer.files, d('type'), d('id'));
  });
})();
