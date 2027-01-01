/* Second pass: KB folders, process runs, network / website pages, photo folders, museum, related items,
   admin settings pages, dashboard customizing and profile editing. Loaded after app-views.js. */
(function () {
  'use strict';
  var W = window.App.words, A = window.App, V = A.views, UI = A.ui, H = A.h, esc = A.esc, icon = A.icon, more = function () { return window.SEED_MORE || {}; };
  var link = H.link, btn = H.btn, demoBtn = H.demoBtn, tab = H.tab, tabState = H.tabState;

  /* ---------- defaults for data added in this pass ---------- */
  var load0 = A.load;
  A.load = function () {
    load0();
    var db = A.db, id = function (p) { return A.uid(p); };
    if (!db.relations) db.relations = [];
    if (!db.runs) {
      db.runs = [];
      db.processes.forEach(function (p) { for (var i = 0; i < (p.runs || 0); i++) db.runs.push({ id: id('run'), process: p.id, started: '2026-05-30T02:22:00', by: 'Atlas', done: {} }); });
    }
    if (!db.photoFolders) { db.photoFolders = [{ id: 'pf-1', company: 'exampleco', name: 'Server Room' }]; db.photos.forEach(function (p) { if (!p.folder) p.folder = 'pf-1'; }); }
    if (!db.settings) db.settings = { singular: 'Client', plural: 'Clients', weekStart: 'Sunday', timezone: '(GMT-06:00) Central Time (US & Canada)', ipControl: false, ips: [], csp: { frame: true, media: true, style: true, script: true }, frames: (more().frameSources || []).slice(), accentLight: '', accentDark: '' };
    if (!db.groups) db.groups = [{ id: 'grp-default', name: 'Default Group', members: 0, type: 'Allow', created: '2026-05-30' }];
    if (!db.lists) db.lists = (more().lists || []).map(function (l, i) { return { id: 'list-' + i, name: l.name, items: l.items, created: '2026-05-30' }; });
    ['labels', 'alerts', 'workflows', 'templates', 'passwordFolders', 'rackRoles'].forEach(function (k) { if (!db[k]) db[k] = []; });
    if (!db.prefs.dash) db.prefs.dash = { order: [], hidden: [] };
    db.processes.forEach(function (p) { if (p.desc == null) p.desc = (more().procDesc || {})[p.name] || ''; });
    var w = db.websites[0];
    if (w && w.id === 'web-1' && !w.checked) { w.status = 'execution expired'; w.checked = '2026-07-12T22:00:00'; w.domainExpires = '2026-08-12'; w.sslExpires = '2026-08-29'; }
    var n = db.networks[0];
    if (n && n.id === 'net-1' && n.assigned == null) { n.assigned = 4; n.firstFree = '192.168.1.2'; n.notes = 'Primary office network.'; }
  };

  /* accent colours chosen on Admin > Design */
  /* A chosen accent brings its companions along: text on top of it, a readable shade for links, a soft background. */
  var ACCENT = ['--accent', '--accent-hover', '--accent-ink', '--accent-soft', '--on-accent'];
  function rgb(h) { return [1, 3, 5].map(function (i) { return parseInt(h.slice(i, i + 2), 16); }); }
  function mix(a, b, part) { return a.map(function (x, i) { return Math.round(x + (b[i] - x) * part); }); }
  function light(c) { var l = c.map(function (x) { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; }
  function contrast(a, b) { var x = light(a), y = light(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  A.accentShades = function (hex, dark) {
    var c = rgb(hex), ground = dark ? [28, 30, 33] : [240, 242, 245], away = dark ? [255, 255, 255] : [0, 0, 0], ink = c, black = [0, 0, 0], white = [255, 255, 255];
    for (var part = 0.05; contrast(ink, ground) < 4.5 && part <= 1; part += 0.05) ink = mix(c, away, part);
    var css = function (x) { return 'rgb(' + x.join(', ') + ')'; };
    return [hex, css(mix(c, white, 0.18)), css(ink), css(mix(c, dark ? [24, 28, 35] : white, dark ? 0.78 : 0.85)), css(contrast(c, black) >= contrast(c, white) ? black : white)];
  };
  function applyAccent() {
    var s = A.db.settings, dark = A.dark(), v = s && (dark ? s.accentDark : s.accentLight), st = document.documentElement.style, shades = v && A.accentShades(v, dark);
    ACCENT.forEach(function (k, i) { if (v) st.setProperty(k, shades[i]); else st.removeProperty(k); });
  }
  A.applyAccent = applyAccent;
  var header0 = V.header; V.header = function (nav) { applyAccent(); return header0(nav); };
  var login0 = V.login; V.login = function (step) { applyAccent(); return login0(step); };

  /* ================= related items ================= */
  function same(x, type, id) { return x.type === type && x.id === id; }
  function related(type, id) {
    return A.db.relations.map(function (r) { return same(r.a, type, id) ? r.b : same(r.b, type, id) ? r.a : null; }).filter(Boolean)
      .map(function (x) { return A.info(x.type, x.id); }).filter(Boolean);
  }
  A.relCount = function (type, id) { return related(type, id).length; };
  A.relatedBody = function (type, id) {
    var list = related(type, id), R = 'data-type="' + type + '" data-id="' + esc(id) + '"';
    return (list.length ? '<ul class="rows">' + list.map(function (i) {
      return '<li><div>' + icon(i.icon, 'icon--sm') + '<span class="grow"><a class="t" href="' + i.href + '">' + esc(i.name) + '</a><span class="s">' + esc(i.kind || i.companyName || '') + '</span></span>' +
        '<button type="button" class="btn btn--ghost btn--icon" data-act="rel-del" ' + R + ' data-otype="' + i.type + '" data-oid="' + esc(i.id) + '" aria-label="Remove link to ' + esc(i.name) + '">' + icon('x', 'icon--sm') + '</button></div></li>';
    }).join('') + '</ul>' : '<p class="muted" style="margin-bottom:8px">Add related items to link important information together</p>') +
      btn('Add related item', 'rel-add', R, 'plus', 'btn--ghost');
  };
  function relAdd(type, id) {
    var db = A.db, have = related(type, id), opts = [];
    [['company', db.companies], ['asset', db.assets], ['password', db.passwords], ['article', db.articles]].forEach(function (g) {
      g[1].forEach(function (r) {
        if (same({ type: g[0], id: r.id }, type, id) || have.some(function (h) { return same(h, g[0], r.id); })) return;
        var i = A.info(g[0], r.id); opts.push([g[0] + '|' + r.id, i.name + ' — ' + (i.kind || g[0].charAt(0).toUpperCase() + g[0].slice(1))]);
      });
    });
    if (!opts.length) { A.toast('Everything is already linked to this record'); return; }
    A.modal({ title: 'Add related item', submit: 'Link', body: A.field('Record', 'target', opts[0][0], { type: 'select', options: opts }) + '<p class="note">The link shows on both records.</p>',
      onSubmit: function (d) { var p = d.target.split('|'); db.relations.push({ a: { type: type, id: id }, b: { type: p[0], id: p.slice(1).join('|') } }); A.save(); } });
  }

  /* ================= museum ================= */
  function archived(c) { return A.db.articles.filter(function (a) { return a.company === c.id && a.archived; }); }
  A.museumCount = function (c) { return archived(c).length; };
  V.museum = function (c) {
    var arts = archived(c), chips = ['Passwords', 'Processes', 'Articles', 'Photos', 'Networks', 'VLANs', 'VLAN Zones', 'Racks', 'Websites', 'Assets', 'Expirations'];
    return '<div class="chips" style="margin-bottom:12px">' + chips.map(function (n) { return '<span class="pill">' + n + ' (' + (n === 'Articles' ? arts.length : 0) + ')</span>'; }).join('') + '</div>' +
      A.table({ id: 'museum-' + c.id, rows: arts, rowId: function (a) { return a.id; }, bulk: [{ label: 'Restore', act: 'restore-articles' }], search: false,
        columns: [{ key: 'name', label: 'Name', html: function (a) { return link('#/kba/' + a.id, a.name); } }, { key: 'updated', label: 'Date Archived', html: function (a) { return A.date(a.updated, true); } }] });
  };

  /* ================= client sections: KB folders and photos ================= */
  var section0 = V.clientSection;
  V.clientSection = function (c, key, sub) {
    var db = A.db, cid = c.id, base = [[W('Clients'), '#/c'], [c.name, '#/c/' + cid]], C = 'data-company="' + cid + '"', main;
    if (key === 'kb') {
      var arts = H.byCompany(db.articles, cid).filter(function (a) { return !a.archived; });
      var newBtn = btn('New Article', 'new-article', C + (sub ? ' data-folder="' + esc(sub) + '"' : ''), 'plus', 'btn--primary');
      if (sub) {
        main = H.listHead(base.concat([['Knowledge Base', '#/c/' + cid + '/kb'], [sub]]), 'folder', sub, '', btn('Edit', 'kbf-rename', C + ' data-key="' + esc(sub) + '"', 'edit') + newBtn) +
          H.articlesTable('kbf-' + cid + '-' + sub.replace(/[^a-z0-9]+/gi, '-'), arts.filter(function (a) { return a.folder === sub; }));
      } else {
        var folders = {}; arts.forEach(function (a) { if (a.folder) folders[a.folder] = (folders[a.folder] || 0) + 1; });
        var names = Object.keys(folders).sort();
        main = H.listHead(base.concat([['Knowledge Base']]), 'c:knowledge-base', c.name + ' Knowledge Base', '', newBtn) +
          (names.length ? '<div class="linkcards">' + names.map(function (n) { return '<a class="linkcard" href="#/c/' + cid + '/kb/' + encodeURIComponent(n) + '"><span class="icon-tile">' + icon('folder') + '</span><span><strong>' + esc(n) + ' (' + folders[n] + ')</strong><p>Folder</p></span></a>'; }).join('') + '</div>' : '') +
          H.articlesTable('kb-' + cid, arts, false, cid);
      }
      return { nav: 'c', title: 'Knowledge Base · ' + c.name, html: H.shell(H.clientSidebar(c, 'kb'), main) };
    }
    if (key === 'photos') {
      var mode = UI.photoMode || 'large', sort = UI.photoSort || 'name';
      var folder = sub ? A.find(db.photoFolders, sub) : null;
      if (sub && !folder) return H.notFound('Photo folder');
      var photos = H.byCompany(db.photos, cid).filter(function (p) { return folder ? p.folder === folder.id : !p.folder; })
        .sort(function (a, b) { return sort === 'name' ? a.name.localeCompare(b.name) : sort === 'za' ? b.name.localeCompare(a.name) : 0; });
      var tiles = (folder ? [] : H.byCompany(db.photoFolders, cid).map(function (f) {
        return '<a class="photo-tile" href="#/c/' + cid + '/photos/' + f.id + '">' + icon('folder', 'icon--lg') + '<strong>' + esc(f.name) + '</strong><span class="small muted">' + db.photos.filter(function (p) { return p.folder === f.id; }).length + ' photos</span></a>';
      })).concat(photos.map(function (p) { return '<div class="photo-tile">' + icon('camera', 'icon--lg') + '<span>' + esc(p.name) + '</span></div>'; }));
      var seg = [['large', 'Large grid'], ['small', 'Small grid'], ['list', 'List']].map(function (m) { return '<button type="button" data-act="photo-mode" data-key="' + m[0] + '" aria-pressed="' + (mode === m[0]) + '">' + m[1] + '</button>'; }).join('');
      var opt = function (v, l) { return '<option value="' + v + '"' + (sort === v ? ' selected' : '') + '>' + l + '</option>'; };
      main = H.listHead(folder ? base.concat([['Photos', '#/c/' + cid + '/photos'], [folder.name]]) : base.concat([['Photos']]), 'c:photos', folder ? folder.name : 'Photos', '',
          folder ? btn('Rename', 'pf-rename', 'data-id="' + folder.id + '"', 'edit') + btn('Delete folder', 'pf-del', 'data-id="' + folder.id + '"', 'trash', 'btn--danger') : btn('New Folder', 'pf-new', C, 'folder')) +
        '<div class="toolbar"><div class="seg" role="group" aria-label="View">' + seg + '</div><label class="small">Sort by: <select class="input" style="display:inline-block;width:auto" data-act="photo-sort">' + opt('name', 'Name A→Z') + opt('za', 'Name Z→A') + opt('new', 'Newest') + '</select></label></div>' +
        (tiles.length ? '<div class="photo-grid photo-grid--' + mode + '">' + tiles.join('') + '</div>' : '<div class="card"><div class="empty"><p>None</p></div></div>') +
        '<p class="note">Photo files were not copied into the prototype, so tiles are placeholders. Uploading is not available.</p>';
      return { nav: 'c', title: 'Photos · ' + c.name, html: H.shell(H.clientSidebar(c, 'photos'), main) };
    }
    return section0(c, key, sub);
  };

  /* ================= process: tasks + runs ================= */
  function subCount(p) { var n = 0; (p.tasks || []).forEach(function (t) { n += (t.subs || []).length; }); return n; }
  function runDone(run) { return Object.keys(run.done).filter(function (k) { return run.done[k]; }).length; }
  function syncProcess(p) {
    var runs = A.db.runs.filter(function (r) { return r.process === p.id; }), total = subCount(p);
    var complete = runs.filter(function (r) { return total && runDone(r) >= total; }).length;
    p.runs = runs.length; p.complete = runs.length ? Math.round(complete / runs.length * 100) : 0;
    return { runs: runs, completed: complete, total: total };
  }
  /* The tab says what is shown: 'tasks' the process itself, 'runs' all its runs, 'run:x' one of them, 'last' the newest. */
  V.process = function (id) {
    var db = A.db, p = A.find(db.processes, id); if (!p) return H.notFound('Process');
    var c = A.company(p.company), s = syncProcess(p), g = 'proc-' + id, t = tabState(g, 'tasks'), T = 'data-act="tab" data-group="' + esc(g) + '"';
    var run = t === 'last' ? s.runs.slice().sort(function (a, b) { return a.started < b.started ? 1 : -1; })[0] : A.find(s.runs, t.replace(/^run:/, '')), open = s.runs.filter(function (r) { return !s.total || runDone(r) < s.total; }), done = run ? runDone(run) : 0;
    var steps = (p.tasks || []).map(function (task, i) {
      var subs = task.subs || [], ticked = run ? subs.filter(function (x, j) { return run.done[i + '.' + j]; }).length : 0;
      var full = run && subs.length && ticked === subs.length;
      return '<div class="flow__step' + (full ? ' flow__step--done' : '') + '"' + (run ? ' data-live="step ' + esc(run.id) + ':' + i + '" data-is="' + (full ? 1 : 0) + '"' : '') + '><span class="flow__n" aria-hidden="true">' + (i + 1) + '</span><div class="flow__in"><div class="flow__head"><h2>' + esc(task.name) + '</h2><span>' + (run ? ticked + ' of ' + subs.length + ' done' : subs.length + (subs.length === 1 ? ' subtask' : ' subtasks')) + '</span>' + (task.desc ? '<p>' + esc(task.desc) + '</p>' : '') + '</div>' +
        subs.map(function (x, j) { var k = i + '.' + j; return run ? '<label class="check flow__sub"><input type="checkbox" data-act="run-task" data-id="' + esc(run.id) + '" data-key="' + k + '"' + (run.done[k] ? ' checked' : '') + '>' + esc(x) + '</label>' : '<p class="flow__sub">' + esc(x) + '</p>'; }).join('') + '</div></div>';
    }).join('');
    var stat = function (n, l) { return '<div class="card wtile" style="cursor:default"><span class="n">' + n + '</span><span class="l">' + l + '</span></div>'; };
    var list = '<div class="statrow">' + stat(s.runs.length, 'Runs') + stat(s.completed, 'Completed') + stat(p.complete + '%', 'Completion rate') + '</div><section class="card list">' + s.runs.map(function (r) { var d = runDone(r); return '<button type="button" class="item" style="width:100%;border-width:1px 0 0;background:none;text-align:left;cursor:pointer" ' + T + ' data-key="run:' + esc(r.id) + '"><span class="item__name">' + A.date(r.started, true) + '<br><span class="item__note">' + esc('Started by ' + r.by + (A.remote ? A.runNote(r) : '')) + '</span></span><span class="item__note">' + A.arcText(s.total ? d / s.total : 0, s.total && d >= s.total ? 'Completed' : d + ' of ' + s.total + ' done') + '</span></button>'; }).join('') + (s.runs.length ? '' : '<p class="muted" style="padding:14px 0">No runs yet</p>') + '</section>';
    var side = (run ? A.gauge(s.total ? done / s.total : 0, (s.total ? Math.round(done / s.total * 100) : 0) + '%', done + ' of ' + s.total + ' done', 'run:' + run.id, true) + '<button type="button" class="btn" ' + T + ' data-key="tasks">' + (s.total && done >= s.total ? 'Close' : 'Back to the process') + '</button><p>' + esc('Started ' + A.date(run.started, true) + ' by ' + run.by + (A.remote ? A.runNote(run) : '')) + '</p>'
      : A.gauge(0, String(s.total), 'subtasks in ' + (p.tasks || []).length + ((p.tasks || []).length === 1 ? ' task' : ' tasks')) + btn('Start run', 'run-start', 'data-id="' + esc(id) + '"', '', 'btn--primary') + (p.desc ? '<p>' + esc(p.desc) + '</p>' : '')) +
      open.filter(function (r) { return r !== run; }).slice(0, 4).map(function (r) { return '<button type="button" class="flow__line" ' + T + ' data-key="run:' + esc(r.id) + '">Run of ' + A.date(r.started) + '<span>' + runDone(r) + ' of ' + s.total + '</span></button>'; }).join('') +
      (s.runs.length ? '<button type="button" class="flow__line" ' + T + ' data-key="runs">All runs<span>' + s.runs.length + '</span></button>' : '') +
      '<div class="flow__tools">' + (run ? H.serverBtn('Plan', 'run-plan', 'data-id="' + esc(run.id) + '"') + '<button type="button" class="btn btn--danger" data-act="run-del" data-id="' + esc(run.id) + '">Delete run</button>' : H.serverBtn('Edit', 'mut-edit', 'data-kind="process" data-id="' + esc(id) + '"') + H.serverBtn('Print', 'print', '')) + '</div>';
    var main = H.crumbs([[W('Clients'), '#/c'], [c.name, '#/c/' + c.id], ['Processes', '#/c/' + c.id + '/processes'], [p.name]]) +
      '<div class="titlebar">' + H.recordTitle('c:processes', 'Process', p.name) + (A.remote ? '<div class="btn-group">' + A.menu('more-' + id, icon('more', 'icon--sm'), 'class="btn btn--icon" aria-label="More options"', A.recordMore('process', id) + '<div class="menu__sep"></div><button type="button" class="menu__item menu__item--danger" data-act="mut-del" data-kind="process" data-id="' + esc(id) + '">' + icon('trash') + 'Permanent delete</button>', true) + '</div>' : '') + '</div>' +
      '<div class="flow"><div>' + (t === 'runs' ? list : '<section class="card flow__steps" aria-label="Tasks">' + (steps || '<div class="empty"><p>No tasks yet</p></div>') + '</section>') + '</div><aside class="panel flow__side" aria-label="' + (run ? 'This run' : 'This process') + '">' + side + '</aside></div>';
    return { nav: 'c', title: p.name, html: H.shell(H.clientSidebar(c, 'processes'), main) };
  };

  /* ================= network and website pages ================= */
  function cidrInfo(cidr) {
    var m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/.exec(cidr || ''); if (!m) return null;
    var bits = +m[5], mask = bits === 0 ? 0 : (0xFFFFFFFF << (32 - bits)) >>> 0;
    var ip = function (n) { return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'); };
    return { mask: ip(mask), wildcard: ip((~mask) >>> 0), bits: bits, usable: bits >= 31 ? 0 : Math.pow(2, 32 - bits) - 2 };
  }
  function dl(l, v) { return '<div><dt>' + l + '</dt><dd>' + v + '</dd></div>'; }
  V.network = function (id) {
    var n = A.find(A.db.networks, id); if (!n) return H.notFound('Network');
    var c = A.company(n.company), ci = cidrInfo(n.cidr) || { mask: '—', wildcard: '—', bits: '—', usable: 0 }, used = n.assigned || 0, free = Math.max(0, ci.usable - used), pct = ci.usable ? Math.min(100, Math.round(used / ci.usable * 100)) : 0;
    var trail = [], up = A.find(A.db.networks, n.parent); while (up && trail.length < 40) { trail.unshift([up.cidr, '#/networks/' + up.id]); up = A.find(A.db.networks, up.parent); }
    var kids = A.db.networks.filter(function (x) { return A.remote && x.parent === id; }), ips = n.addresses || [], from = n.details || {}, R = 'data-id="' + esc(id) + '"', text = function (v) { return v ? esc(v) : '<span class="muted">—</span>'; };
    var main = H.crumbs([[W('Clients'), '#/c'], [c.name, '#/c/' + c.id], ['Networks', '#/c/' + c.id + '/networks']].concat(trail, [[n.name]])) +
      '<div class="titlebar">' + H.recordTitle('c:networks', 'Network', n.name) + '<div class="btn-group">' + H.editButtons('network', id) + '</div></div>' + (n.description ? '<p class="page-desc">' + esc(n.description) + '</p>' : '') +
      '<div class="railed"><div><h2 class="section-title">Network Details</h2><dl class="card summary">' + dl('CIDR Range', '<span class="mono">' + esc(n.cidr) + '</span>') + (A.remote ? dl('Status', text(n.status)) + dl('Role', text(n.role)) + dl('VLAN', text(n.vlan)) + (from.from ? dl('Gateway', '<span class="mono">' + text(from.gateway) + '</span>') + dl('DHCP', text(from.dhcp)) + dl('DNS', text(from.dns)) + (from.reserved.length ? dl('Not given out by DHCP', from.reserved.map(esc).join('<br>')) : '') : '') : '') + dl('Number of Usable IP Addresses', ci.usable) + dl('Available Addresses', free) +
      dl('First Available IP Address', '<span class="mono">' + esc(n.firstFree || '—') + '</span>') + dl('Mask', '<span class="mono">' + ci.mask + '</span>') + dl('Wildcard', '<span class="mono">' + ci.wildcard + '</span>') + dl('Mask Bits', ci.bits) + '</dl>' + (from.from ? '<p class="note" style="margin:0 0 16px">' + icon('sync', 'icon--sm') + ' From ' + esc(from.from) + ', site ' + (/^https:/.test(from.url) ? '<a href="' + esc(from.url) + '" target="_blank" rel="noopener noreferrer">' + esc(from.site) + '</a>' : esc(from.site)) + '. It stays up to date by itself; what you type here is kept.</p>' : '') +
      '<section class="card" style="padding:16px;margin-bottom:16px"><h2>Notes</h2><p>' + (esc(n.notes).replace(/\n/g, '<br>') || '<span class="muted">No notes...</span>') + '</p></section></div>' +
      '<aside class="panel" aria-label="Allocation">' + A.gauge(ci.usable ? used / ci.usable : 0, used && !pct ? 'Under 1%' : pct + '%', used + ' of ' + ci.usable.toLocaleString('en-US') + ' in use', 'network:' + id) + '<p class="gauge__note"><strong>' + free.toLocaleString('en-US') + '</strong> addresses free</p></aside></div>' +
      '<div class="titlebar"><h2 class="section-title">Subnets (' + (A.remote ? kids.length : n.subnets || 0) + ')</h2><div class="btn-group">' + H.serverBtn('New Subnet', 'subnet-new', R, 'plus') + '</div></div>' +
      (kids.length ? A.networksTable('subnets-' + id, kids) : '<div class="card"><div class="empty"><p>None</p></div></div>') +
      (A.remote ? '<div class="titlebar"><h2 class="section-title">IP addresses (' + ips.length + ')</h2><div class="btn-group">' + H.serverBtn('New Address', 'ip-new', R, 'plus') + '</div></div>' +
        (ips.length ? A.table({ id: 'ips-' + id, rows: ips, rowId: function (x) { return x.id; }, columns: [
          { key: 'address', label: 'Address', html: function (x) { return '<strong class="mono">' + esc(x.address) + '</strong>'; } }, { key: 'name', label: 'Name' }, { key: 'status', label: 'Status' },
          { key: 'asset', label: 'Asset', get: function (x) { var a = A.asset(x.asset); return a ? a.name : ''; }, html: function (x) { var a = A.asset(x.asset); return a ? link('#/a/' + a.id, a.name) : '<span class="muted">—</span>'; } },
          { key: 'mac', label: 'MAC address' }, { key: 'notes', label: 'Notes', clip: true },
          { key: 'act', label: '', sort: false, hide: false, html: function (x) { var K = R + ' data-key="' + esc(x.id) + '"'; return '<span class="btn-group"><button type="button" class="btn btn--ghost btn--icon" data-act="ip-edit" ' + K + ' aria-label="Edit ' + esc(x.address) + '">' + icon('edit', 'icon--sm') + '</button><button type="button" class="btn btn--ghost btn--icon btn--danger" data-act="ip-remove" ' + K + ' aria-label="Remove ' + esc(x.address) + '">' + icon('trash', 'icon--sm') + '</button></span>'; } }] })
          : '<div class="card"><div class="empty"><p>None listed</p></div></div>') + '<div style="margin-top:16px">' + A.filesGroup('network', id) + '</div>' : '');
    return { nav: 'c', title: n.name, html: H.shell(H.clientSidebar(c, 'networks'), main) };
  };
  V.website = function (id) {
    var w = A.find(A.db.websites, id); if (!w) return H.notFound('Website');
    var c = A.company(w.company);
    var exp = function (iso) { return iso ? '<strong>' + A.daysUntil(iso) + ' days</strong><p class="small muted">' + A.date(iso) + '</p>' : '<span class="muted">Not checked</span>'; };
    var recs = function (title, cols) { return '<section class="card" style="margin-bottom:12px"><header class="block__head"><h2>' + title + '</h2></header><div class="table-wrap" style="border:0"><table class="data"><thead><tr>' + cols.map(function (x) { return '<th>' + x + '</th>'; }).join('') + '</tr></thead><tbody><tr><td colspan="' + cols.length + '" class="muted">None</td></tr></tbody></table></div></section>'; };
    var main = H.crumbs([[W('Clients'), '#/c'], [c.name, '#/c/' + c.id], ['Websites', '#/c/' + c.id + '/websites'], [w.name]]) +
      '<div class="titlebar">' + H.recordTitle('c:websites', 'Website', w.name) + '<div class="btn-group">' + H.editButtons('website', id, demoBtn('Refresh', 'Website monitoring', 'redo') + (w.monitor ? H.serverBtn('Check now', 'web-check', 'data-id="' + esc(id) + '"', 'redo') : '') +
      '<a class="btn" href="' + esc(w.name) + '" target="_blank" rel="noopener noreferrer">' + icon('external', 'icon--sm') + 'Open Website</a>') + '</div></div>' + H.flagBanners('website', id) +
      (w.notes ? '<p class="page-desc">' + esc(w.notes) + '</p>' : '') +
      '<dl class="card summary">' + dl('Status', w.status ? (A.remote ? A.stateHtml(w) + ' ' : '') + esc(w.status) + '<p class="small muted">' + A.date(w.checked, true) + '</p>' : '<span class="muted">Not monitored</span>') + dl('Name Expires In', exp(w.domainExpires)) + dl('SSL Cert Expires In', exp(w.sslExpires)) + '</dl>' +
      '<div>' + (A.remote ? A.websiteBody(w) + A.filesGroup('website', id) : recs('A Records', ['IP Address', 'TTL']) + recs('AAAA Records', ['IP Address', 'TTL']) + recs('MX Records', ['Pref', 'Hostname', 'TTL']) + recs('Nameservers', ['Hostname'])) + '</div>';
    return { nav: 'c', title: w.name, html: H.shell(H.clientSidebar(c, 'websites'), main) };
  };

  /* ================= admin pages ================= */
  function groupAccess(g) {
    if (g.allClients) return W('All clients');
    return (g.clientIds || []).map(function (id) { var c = A.company(id); return c ? c.name : ''; }).filter(Boolean).join(', ') || 'None';
  }
  var SIMPLE = {
    groups: { store: 'groups', intro: ['Create Custom Groups', 'Groups decide whose passwords your users can see: an allow group opens clients, a deny group closes them.'], add: 'New Group', fields: [['name', 'Name']], make: function (d) { return { members: 0, type: 'Allow' }; },
      cols: [['name', 'Name'], ['members', 'No. of Members'], ['type', 'List Type'], ['access', 'Password access', 0, groupAccess], ['created', 'Created', 1]] },
    labels: { store: 'labels', intro: ['Create Custom Labels', 'Improve documentation quality with custom color-coded labels.'], add: 'New Label', fields: [['name', 'Name'], ['color', 'Color']], empty: 'None yet. Add custom, color-coded labels to better organize documentation',
      cols: [['name', 'Name'], ['color', 'Color'], ['created', 'Created', 1]] },
    lists: { store: 'lists', intro: ['Create Custom Lists', 'Lists are customizable groupings of items that can be used across the workspace.'], add: 'New list', fields: [['name', 'Name']], make: function () { return { items: 0 }; },
      cols: [['name', 'Name'], ['items', 'Number of Items'], ['created', 'Created', 1]] },
    alerts: { store: 'alerts', intro: ['Create Automatic Alerts', 'Configure alerts for things such as expirations, website outages, record changes and more.'], add: 'New Alert', fields: [['name', 'Name'], ['type', 'Type'], ['email', 'Email']],
      cols: [['name', 'Name'], ['type', 'Type'], ['email', 'Email'], ['created', 'Created', 1]], note: 'Alerts are saved as rows only; nothing is ever sent.' },
    workflows: { store: 'workflows', intro: ['Set Up Workflows', 'Set up workflows to automate behaviors when events occur.'], add: 'New Workflow', fields: [['name', 'Name']], empty: 'You haven’t created any workflows yet',
      cols: [['name', 'Name'], ['created', 'Created', 1]], note: 'Workflows are saved as rows only; they do not run.' },
    'process-templates': { store: 'templates', intro: ['Create Global Process Templates', 'Global process templates can be accessed and re-used easily across all client spaces.'], add: 'New Process Template', fields: [['name', 'Name']], make: function () { return { tasks: 0 }; },
      cols: [['name', 'Name'], ['tasks', 'Number of tasks'], ['created', 'Created', 1]] },
    'password-folders': { store: 'passwordFolders', intro: ['Organize Passwords and Access', 'Create global or client specific folders to organize passwords and set folder permissions.'], add: 'New Password Folder',
      fields: [['name', 'Name'], ['client', 'Client', function () { return [['Global', 'Global']].concat(A.db.companies.map(function (c) { return [c.name, c.name]; })); }], ['visibility', 'Visibility', function () { return [['All users', 'All users'], ['Specific groups', 'Specific groups']]; }]],
      cols: [['name', 'Name'], ['client', 'Client'], ['visibility', 'Visibility']], note: 'Folders are listed here only; password entries are not yet filed into them.' },
    racks: { store: 'rackRoles', intro: ['Rack Storage Roles', 'Define global defaults for rack storage roles.'], add: 'New Rack Storage Role', fields: [['name', 'Name'], ['description', 'Description'], ['color', 'Color']], empty: 'None.',
      cols: [['name', 'Name'], ['description', 'Description'], ['color', 'Color']] }
  };
  /* The title above says it already, so only the sentence is shown. */
  function intro(i) { return '<p class="page-desc">' + esc(i[1]) + '</p>'; }
  function adminHead(key, buttons) {
    var item = null; H.ADMIN.forEach(function (g) { g[1].forEach(function (x) { if (x[0] === key) item = x; }); });
    return H.listHead([['Admin', '#/admin'], [item[1]]], item[2], item[1], '', buttons);
  }
  function templatesPage() {
    return adminHead('process-templates', btn('New Process Template', 'mut-new', 'data-kind="template"', 'plus', 'btn--primary')) + intro(['Create Global Process Templates', W('Prepare a checklist once and start processes for any client from it. Changing a template does not change processes made earlier.')]) +
      A.table({ id: 'ad-templates', rows: A.db.templates, rowId: function (r) { return r.id; }, empty: 'Onboarding, offboarding, monthly maintenance: write the steps down once, and start them for every client.', add: btn('New Process Template', 'mut-new', 'data-kind="template"', 'plus'),
        columns: [{ key: 'name', label: 'Name' }, { key: 'desc', label: 'Description', clip: true }, { key: 'tasks', label: 'Number of tasks', get: function (r) { return r.tasks.length; } }, { key: 'updated', label: 'Updated', html: function (r) { return A.date(r.updated); } },
          { key: 'actions', label: '', sort: false, hide: false, html: function (r) { return '<span class="btn-group">' + H.editButtons('template', r.id) + '</span>'; } }] });
  }
  function simplePage(key) {
    var cfg = SIMPLE[key], rows = A.db[cfg.store];
    return adminHead(key, btn(cfg.add, 'simple-new', 'data-key="' + key + '"', 'plus', 'btn--primary')) + intro(cfg.intro) +
      A.table({ id: 'ad-' + key, rows: rows, rowId: function (r) { return r.id; }, empty: cfg.empty || (cfg.intro && cfg.intro[1]), add: btn(cfg.add, 'simple-new', 'data-key="' + key + '"', 'plus'), bulk: [{ label: 'Delete', act: 'simple-del:' + cfg.store }],
        columns: cfg.cols.map(function (c) { return c[3] ? { key: c[0], label: c[1], get: c[3], clip: true } : c[2] ? { key: c[0], label: c[1], html: function (r) { return A.date(r[c[0]]); } } : { key: c[0], label: c[1] }; }).concat(A.remote && key === 'groups' ? [{ key: 'actions', label: '', sort: false, hide: false, html: function (g) { return btn('Edit', 'group-edit', 'data-id="' + esc(g.id) + '"', 'edit'); } }] : []) }) +
      (cfg.note ? '<p class="note">' + cfg.note + '</p>' : '');
  }
  function generalPage() {
    var s = A.db.settings, sel = function (name, cur, opts) { return '<label class="field"><span>' + name[1] + '</span><select id="set-' + name[0] + '">' + opts.map(function (o) { return '<option' + (o === cur ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') + '</select></label>'; };
    var inp = function (id, label, v, hint) { return '<label class="field"><span>' + label + '</span><input type="text" id="set-' + id + '" value="' + esc(v) + '">' + (hint ? '<span class="small muted" style="font-weight:400">' + hint + '</span>' : '') + '</label>'; };
    return adminHead('general') + intro(['Customize General Settings', A.remote ? 'Update basic info for your instance.' : 'Update basic info for your instance such as business name, start of the week, default time zone and more.']) +
      '<div class="settings"><section class="card"><h2>Defaults</h2>' + inp('business', 'Business name', A.db.instance) + H.local(inp('singular', 'Structure name (singular)', s.singular, 'How to refer to a singular version of a "Company"') +
      inp('plural', 'Structure name (plural)', s.plural, 'How to refer to a plural version of a "Company"') + sel(['weekStart', 'Start of week'], s.weekStart, ['Sunday', 'Monday']) +
      sel(['timezone', 'Time zone'], s.timezone, ['(GMT-08:00) Pacific Time (US & Canada)', '(GMT-07:00) Mountain Time (US & Canada)', '(GMT-06:00) Central Time (US & Canada)', '(GMT-05:00) Eastern Time (US & Canada)', '(GMT+00:00) UTC', '(GMT+00:00) London', '(GMT+01:00) Berlin'])) +
      (A.remote ? inp('singular', 'What you call one of the people you work for', s.singular, 'For example Client, Customer, Site') + inp('plural', 'And several of them', s.plural) +
        '<label class="field"><span>Time zone</span><select id="set-timezone"><option value="">That of each person’s device</option>' + (Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : []).map(function (z) { return '<option value="' + esc(z) + '"' + (z === s.timeZone ? ' selected' : '') + '>' + esc(z.replace(/_/g, ' ')) + '</option>'; }).join('') + '</select><span class="small muted" style="font-weight:400">For everybody who has not chosen one in their profile</span></label>' : '') +
      (A.remote ? inp('publicurl', 'Address people open Atlas with', s.publicUrl || '', 'For links in mails, single sign-on and passkeys, like https://atlas.example.com. Passkeys stop working when its host changes') : '') +
      btn('Save', 'settings-save', '', 'check', 'btn--primary') + '<p class="note">' + (A.remote ? 'Shown on the sign-in page and in page titles.' : 'Only the business name takes effect in the prototype (header, sign-in and page titles). The other values are saved but not applied.') + '</p></section>' + (A.remote ? '<section class="card"><h2>Core tools</h2><p class="muted" style="margin-bottom:12px">Take away what you do not use. The records stay, and come back when you tick the tool again.</p>' + [['passwords', 'Passwords'], ['processes', 'Processes'], ['kb', 'Knowledge Base'], ['photos', 'Photos'], ['networks', 'Networks'], ['racks', 'Racks'], ['websites', 'Websites'], ['scripts', 'Scripts'], ['ai', 'AI library'], ['expirations', 'Expirations'], ['vault', 'My Vault']].map(function (t) { return '<label class="check"><input type="checkbox" data-act="tool-on" data-key="' + t[0] + '"' + ((s.hidden || []).indexOf(t[0]) < 0 ? ' checked' : '') + '>' + t[1] + '</label>'; }).join('') + '</section>' +
        '<section class="card"><h2>Websites</h2><label class="check"><input type="checkbox" data-act="find-websites"' + (s.findWebsites === false ? '' : ' checked') + '>Find the websites of clients</label><p class="note">Atlas looks at the domains it knows: the website of the client, its Microsoft 365 domains, or the email addresses of its people. A site that answers is added and watched. One you delete does not come back.</p></section>' : '') + '</div>';
  }
  var IDLE = [[15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [240, '4 hours'], [540, '9 hours'], [1440, '1 day'], [2880, '2 days'], [4320, '3 days'], [10080, '1 week']];
  function securityPage() {
    var s = A.db.settings, chk = function (k, l) { return '<label class="check"><input type="checkbox" data-act="csp" data-key="' + k + '"' + (s.csp[k] ? ' checked' : '') + '>' + l + '</label>'; };
    return adminHead('security') + intro(['Customize Security Settings', A.remote ? 'Decide from where Atlas can be used, and what its pages may load.' : 'Customize security settings such as 2FA, IP access and password generator defaults.']) + '<div class="settings">' +
      (A.remote ? A.authCards() : '') + H.local('<section class="card"><h2>Authentication</h2><div class="line"><strong>2FA</strong>' + demoBtn('Configure', 'Two-factor authentication') + '</div><div class="line"><strong>SAML/SSO</strong>' + demoBtn('Configure', 'Single sign-on') + '</div></section>') +
      '<section class="card"><h2>IP Access Control</h2><p class="muted" style="margin-bottom:12px">Turning on IP Access Control will only allow specified IP addresses access. These rules do not apply to password share links.</p>' +
      '<div class="seg" role="group" aria-label="IP access control"><button type="button" data-act="ip-set" data-key="off" aria-pressed="' + !s.ipControl + '">Off</button><button type="button" data-act="ip-set" data-key="on" aria-pressed="' + !!s.ipControl + '">On</button></div>' +
      '<div style="margin-top:12px">' + (s.ips.length ? s.ips.map(function (x, i) { return '<div class="line"><span><span class="mono">' + esc(x.ip) + '</span> <span class="muted">' + esc(x.desc) + '</span></span><button type="button" class="btn btn--ghost btn--icon btn--danger" data-act="ip-del" data-key="' + i + '" aria-label="Remove ' + esc(x.ip) + '">' + icon('trash', 'icon--sm') + '</button></div>'; }).join('') : '<p class="muted">None. Add at least one IP address to enable this feature.</p>') +
      '</div><p style="margin-top:12px">' + btn('New IP Address', 'ip-add', '', 'plus') + '</p><p class="note">' + (A.remote ? 'Takes effect at once, for people and API keys. Atlas refuses a list that leaves out your own address.' : 'This switch is recorded only. The prototype has no server, so no access is restricted.') + '</p></section>' +
      (A.remote ? '<section class="card"><h2>Sign out when idle</h2><label class="field"><span>After this long without using Atlas</span><select data-act="idle-minutes">' + IDLE.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === (s.idleMinutes || 10080) ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label><p class="note">Atlas warns a minute before. Everyone signs in again after seven days in any case.</p></section>' +
        '<section class="card"><h2>Sharing outside Atlas</h2><label class="check"><input type="checkbox" data-act="sharing"' + (s.sharing === false ? '' : ' checked') + '>Allow links that share or request a password</label><p class="note">Turned off, nobody can create a link, administrators included, and links sent earlier stop working until you turn it on again.</p></section>' +
        '<section class="card"><h2>Leaked passwords</h2><label class="check"><input type="checkbox" data-act="pwned-check"' + (s.pwnedCheck ? ' checked' : '') + '>Check passwords against Have I Been Pwned</label><p class="note">Atlas sends the first five characters of each password’s SHA-1 hash to api.pwnedpasswords.com, never the password or the full hash. Every password is checked within a few minutes and again each week.</p></section>' : '') +
      '<section class="card"><h2>Content Security</h2>' + (A.remote ? '<p class="muted">Pages in Atlas run only Atlas’s own scripts. They may embed frames from these addresses; changes count after a page reload.</p>' : '<p class="muted" style="margin-bottom:8px">Enable CSPs for:</p>' + chk('frame', 'Frame sources') + chk('media', 'Media sources') + chk('style', 'Style sources') + chk('script', 'Script sources')) +
      '<h3 style="margin:16px 0 8px">Approved Frame Sources</h3>' + s.frames.map(function (f, i) { return '<div class="line"><span class="mono">' + esc(f) + '</span><button type="button" class="btn btn--ghost btn--icon btn--danger" data-act="frame-del" data-key="' + i + '" aria-label="Remove ' + esc(f) + '">' + icon('trash', 'icon--sm') + '</button></div>'; }).join('') +
      '<p style="margin-top:12px">' + btn('Add Frame Source', 'frame-add', '', 'plus') + '</p></section></div>';
  }
  function designPage() {
    var s = A.db.settings, col = function (k, l, def) { return '<div class="line"><label for="acc-' + k + '"><strong>' + l + '</strong></label><input type="color" id="acc-' + k + '" data-act="accent" data-key="' + k + '" value="' + (s[k] || def) + '"></div>'; };
    return adminHead('design') + intro(['Customize Your Instance Appearance', 'Customize your instance’s colors, logos, styles and more.']) + '<div class="settings">' +
      '<section class="card"><h2>Branding</h2>' + col('accentLight', 'Light mode accent color', '#f08a24') + col('accentDark', 'Dark mode accent color', '#f08a24') + '<p style="margin-top:12px">' + btn('Reset Colors to Default', 'accent-reset', '', 'redo') + '</p>' +
      '<p class="note">The accent colors apply straight away. Atlas picks readable shades of it for links and button text.</p></section>' +
      (A.remote ? A.brandCards() : '') + H.local('<section class="card"><h2>Logos, emails, stylesheet, PDF handoffs, QR codes</h2><p class="muted">These sections exist on the reference site but are not rebuilt in the prototype.</p></section>') + '</div>';
  }
  function integrationsPage() {
    var db = A.db;
    return adminHead('integrations') +
      '<h2 class="section-title">Active</h2><div class="linkcards">' + db.integrations.map(function (i) { return '<div class="linkcard"><span class="icon-tile">' + icon('plug') + '</span><span><strong>' + esc(i.name) + '</strong><p>Active · next run at ' + esc(i.next) + '</p><p>' + demoBtn('Configure', 'Configuring an integration') + '</p></span></div>'; }).join('') + '</div>';
  }
  /* ---------- import / export / IPAM defaults ---------- */
  var STD = { companies: ['Clients', ['name', 'type', 'id_number', 'address', 'city', 'state', 'zip', 'phone', 'website']], articles: ['Knowledge Base Articles', ['name', 'folder', 'content']], passwords: ['Passwords', ['name', 'username', 'url', 'notes']] };
  function layoutHeaders(l) {
    var ex = A.db.assets.filter(function (a) { return a.layout === l.id; })[0];
    return ['name'].concat(ex ? ex.fields.filter(function (f) { return f.l; }).map(function (f) { return f.l; }) : (l.cols || []));
  }
  function kindInfo(kind) {
    if (STD[kind]) return { label: STD[kind][0], headers: STD[kind][1] };
    var l = A.layout(kind); return l ? { label: l.name, headers: layoutHeaders(l), layout: l } : null;
  }
  function cell(v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function toCsv(rows) { return rows.map(function (r) { return r.map(cell).join(','); }).join('\n') + '\n'; }
  function parseCsv(text) {
    var rows = [], row = [], cur = '', q = false, i, ch;
    text = String(text || '').replace(/\r\n?/g, '\n');
    for (i = 0; i < text.length; i++) {
      ch = text.charAt(i);
      if (q) { if (ch === '"') { if (text.charAt(i + 1) === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n') { row.push(cur); cur = ''; rows.push(row); row = []; }
      else cur += ch;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return c.trim() !== ''; }); });
  }
  A.csv = { read: parseCsv, write: toCsv };
  var download = A.download = function (name, text) {
    var url = URL.createObjectURL(new Blob([text], { type: /\.csv$/.test(name) ? 'text/csv' : 'text/plain' })), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000); A.toast('Downloaded ' + name);
  }
  function runImport(kind, cid, text) {
    var db = A.db, info = kindInfo(kind), rows = parseCsv(text), n = 0;
    if (!info) return 'Choose what to import';
    if (rows.length < 2) return 'Paste a header row and at least one data row';
    var head = rows[0].map(function (h) { return h.trim().toLowerCase(); });
    if (head.indexOf('name') < 0) return 'The header row needs a "name" column';
    if (kind !== 'companies' && !A.company(cid)) return W('Choose a client to import into');
    rows.slice(1).forEach(function (r) {
      var o = {}; head.forEach(function (h, i) { o[h] = (r[i] || '').trim(); });
      if (!o.name) return;
      var now = A.now();
      if (kind === 'companies') db.companies.push({ id: A.uid('c'), name: o.name, type: o.type || 'Client', idNumber: o.id_number || '', address: o.address || '', city: o.city || '', state: o.state || '', zip: o.zip || '', phone: o.phone || '', fax: '', website: o.website || '', archived: false, created: now, notes: '' });
      else if (kind === 'articles') db.articles.push({ id: A.uid('kb'), company: cid, folder: o.folder || '', name: o.name, html: (o.content || '').split(/\n\s*\n/).map(function (p) { return '<p>' + esc(p.trim()) + '</p>'; }).join(''), created: now, updated: now, public: false, archived: false });
      else if (kind === 'passwords') db.passwords.push({ id: A.uid('p'), company: cid, name: o.name, username: o.username || '', url: o.url || '', notes: o.notes || '' });
      else db.assets.push({ id: A.uid('a'), company: cid, layout: info.layout.id, name: o.name, created: now, updated: now, createdBy: db.user.name, comments: [],
        fields: info.headers.slice(1).map(function (l) { return { l: l, v: o[l.toLowerCase()] || '' }; }) });
      n++;
    });
    if (!n) return 'No rows with a name were found';
    A.log('imported ' + n + ' ' + info.label.toLowerCase() + ' rows', 'CSV import'); A.save();
    return n;
  }
  function importPage() {
    var tpl = function (k, label) { return '<button type="button" class="btn" data-act="tpl" data-key="' + esc(k) + '">' + icon('file', 'icon--sm') + esc(label) + '</button>'; };
    return adminHead('import', btn('Import CSV', 'imp-open', '', 'upload', 'btn--primary')) + intro(['Import Data', A.remote ? 'Bring another documentation system over, or import spreadsheets.' : 'Import information from existing spreadsheets directly into the workspace.']) + '<div class="settings">' + (A.docsCard ? A.docsCard() : '') +
      '<section class="card"><h2>Import templates for standard data</h2><div class="btn-group">' + Object.keys(STD).map(function (k) { return tpl(k, STD[k][0]); }).join('') + '</div></section>' +
      '<section class="card"><h2>Import templates for custom asset layouts</h2><div class="btn-group">' + demoBtn('Start From Scratch', 'Creating a new asset layout from an import') + A.db.layouts.map(function (l) { return tpl(l.id, l.name); }).join('') + '</div></section>' +
      '<p class="note">Each template downloads a CSV with the right header row. “Import CSV” takes pasted CSV text and adds the rows' + (A.remote ? '' : ' to the data in this browser') + '. A password column is ignored on purpose.</p></div>';
  }
  function exportPage() {
    var row = function (title, text, button) { return '<section class="card"><div class="line" style="border:0;align-items:flex-start"><div><h2 style="margin-bottom:4px">' + title + '</h2><p class="muted">' + text + '</p></div><div class="btn-group">' + button + '</div></div></section>'; };
    return adminHead('export') + intro(['Export Data', A.remote ? 'Export data as CSV files.' : 'Export data manually as PDF or CSV files, or run automatic weekly CSV exports.']) + '<div class="settings">' +
      H.local(row('Portal Record Export', 'Export a CSV of all records currently shared in portals across the instance', demoBtn('Export Portal CSV', 'Portal exports')) +
      row('Rest API', 'Export data with the full power of the REST API', demoBtn('View API Documentation', 'The API documentation')) +
      row('PDF', 'Download a copy of your data in a PDF format', demoBtn('Export PDF', 'PDF export'))) +
      row('CSV Export', W('Download a copy of your data in a CSV format for one or all clients.'), btn('Export Data via CSV', 'exp-csv', '', 'download', 'btn--primary') + btn('Export Activity via CSV', 'exp-activity', '', 'download')) +
      (A.remote ? A.backupCard() : '') + H.local(row('Automatic S3 Export', 'Enter S3-compatible credentials and your data is exported automatically every Sunday morning', demoBtn('Set Up Automatic S3 Exports', 'Scheduled S3 exports'))) +
      '<p class="note">' + (A.remote ? 'CSV files' : 'The files') + ' never contain password values.' + (A.remote ? ' Everything about one client as a PDF: “Handoff document” in the menu of the client.' : '') + '</p></div>';
  }
  function exportCsv(kind, cid) {
    var db = A.db, keep = function (r) { return !cid || (kind === 'companies' ? r.id === cid : r.company === cid); }, cn = function (r) { var c = A.company(r.company); return c ? c.name : ''; }, rows;
    if (kind === 'companies') rows = [STD.companies[1]].concat(db.companies.filter(keep).map(function (c) { return [c.name, c.type, c.idNumber, c.address, c.city, c.state, c.zip, c.phone, c.website]; }));
    else if (kind === 'assets') rows = [['client', 'layout', 'name', 'fields']].concat(db.assets.filter(keep).map(function (a) { var l = A.layout(a.layout); return [cn(a), l ? l.name : '', a.name, a.fields.filter(function (f) { return f.l && f.v; }).map(function (f) { return f.l + ': ' + f.v; }).join('; ')]; }));
    else if (kind === 'passwords') rows = [['client', 'name', 'username', 'url', 'notes']].concat(db.passwords.filter(keep).map(function (p) { return [cn(p), p.name, p.username, p.url || '', p.notes || '']; }));
    else if (kind === 'articles') rows = [['client', 'folder', 'name', 'content']].concat(db.articles.filter(keep).map(function (a) { return [cn(a), a.folder || '', a.name, String(a.html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()]; }));
    else rows = [['client', 'name', 'notes']].concat(db.websites.filter(keep).map(function (w) { return [cn(w), w.name, w.notes || '']; }));
    download(kind + '-export.csv', toCsv(rows));
  }
  function ipamPage() {
    var s = A.db.settings, sel = function (id, label, cur) { return '<label class="field"><span>' + label + '</span><select id="set-' + id + '"><option value="">Select an option</option>' + A.db.lists.map(function (l) { return '<option' + (l.name === cur ? ' selected' : '') + '>' + esc(l.name) + '</option>'; }).join('') + '</select></label>'; };
    return adminHead('ipam') + intro(['Networks', 'Define global defaults for network and VLAN statuses and roles.']) + '<div class="settings"><section class="card"><h2>IPAM Defaults</h2>' +
      '<p class="muted" style="margin-bottom:12px">Select the lists you’d like to use to populate network and VLAN status and role options. Lists can be created and edited in ' + link('#/admin/lists', 'Admin/Lists') + '. Leave these blank if you do not want status and/or role to be a field option for new networks or VLANs.</p>' +
      sel('ipamStatus', 'Status list', s.ipamStatus) + sel('ipamRole', 'Role list', s.ipamRole) + btn('Save', 'ipam-save', '', 'check', 'btn--primary') +
      '<p class="note">The choice is saved. Networks in the prototype do not have status or role fields yet, so it has no visible effect elsewhere.</p></section></div>';
  }

  var admin0 = V.admin;
  V.admin = function (key) {
    if (A.remote && H.NOT_BUILT[key]) return H.notFound('Page');
    var main = key === 'process-templates' && A.remote ? templatesPage() : SIMPLE[key] ? simplePage(key) : key === 'general' ? generalPage() : key === 'security' ? securityPage() : key === 'design' ? designPage() : key === 'integrations' ? integrationsPage() : key === 'import' ? importPage() : key === 'export' ? exportPage() : key === 'ipam' ? ipamPage()
      : key === 'api-keys' ? adminHead(key, demoBtn('New API Key', 'Generating API keys', 'plus')) + intro(['Generate API Keys', 'Use the REST API to automate your documentation processes and to customize assets, articles, and more.']) + A.table({ id: 'ad-keys', rows: [], rowId: function () { return ''; }, search: false, columns: [{ key: 'name', label: 'Name' }, { key: 'scope', label: W('Client Scope') }, { key: 'ips', label: 'Allowed IP Origin(s)' }, { key: 'by', label: 'Created By' }, { key: 'created', label: 'Date Created' }, { key: 'used', label: 'Last Used' }, { key: 'expires', label: 'Expires' }] })
      : null;
    if (main == null) return admin0(key);
    var title = 'Admin'; H.ADMIN.forEach(function (g) { g[1].forEach(function (x) { if (x[0] === key) title = x[1]; }); });
    return { nav: 'admin', title: title, html: H.shell('', main) };
  };

  /* ================= dashboard customizing ================= */
  var block0 = A.block, collecting = null;
  A.block = function (ic, title, body, foot, cls) {
    var html = block0(ic, title, body, foot, cls);
    if (!collecting) return html;
    collecting.push({ title: title, html: html }); return '\u0001';
  };
  function dashOrder(titles) {
    var d = A.db.prefs.dash, known = d.order.filter(function (t) { return titles.indexOf(t) >= 0; });
    return known.concat(titles.filter(function (t) { return known.indexOf(t) < 0; }));
  }
  var dash0 = V.dashboard, dashTitles = [];
  V.dashboard = function () {
    collecting = []; var view; try { view = dash0(); } finally { var got = collecting; collecting = null; }
    dashTitles = got.map(function (b) { return b.title; });
    var hidden = A.db.prefs.dash.hidden, ordered = dashOrder(dashTitles).filter(function (t) { return hidden.indexOf(t) < 0; })
      .map(function (t) { return got.filter(function (b) { return b.title === t; })[0].html; }).join('');
    var first = view.html.indexOf('\u0001');
    view.html = view.html.slice(0, first) + (ordered || '<div class="card" style="grid-column:1/-1"><div class="empty"><p>Every block is hidden. Use “Customize Dashboard” to bring some back.</p></div></div>') + view.html.slice(first).replace(/\u0001/g, '');
    return view;
  };
  function customize() {
    var d = A.db.prefs.dash, order = dashOrder(dashTitles);
    A.modal({ title: 'Customize Dashboard', cancel: 'Done', body: '<p class="muted" style="margin-bottom:12px">Show, hide and reorder the dashboard blocks.</p>' + order.map(function (t, i) {
      return '<div class="line"><label class="check"><input type="checkbox" data-act="dash-show" data-key="' + esc(t) + '"' + (d.hidden.indexOf(t) < 0 ? ' checked' : '') + '>' + esc(t) + '</label><span class="btn-group">' +
        '<button type="button" class="btn btn--ghost btn--icon" data-act="dash-move" data-key="' + esc(t) + '" data-dir="-1" aria-label="Move ' + esc(t) + ' up"' + (i === 0 ? ' disabled' : '') + '><span aria-hidden="true">↑</span></button>' +
        '<button type="button" class="btn btn--ghost btn--icon" data-act="dash-move" data-key="' + esc(t) + '" data-dir="1" aria-label="Move ' + esc(t) + ' down"' + (i === order.length - 1 ? ' disabled' : '') + '><span aria-hidden="true">↓</span></button></span></div>';
    }).join('') + '<p style="margin-top:12px">' + btn('Reset layout', 'dash-reset', '', 'redo', 'btn--ghost') + '</p>' });
  }
  function profile() {
    var u = A.db.user;
    A.modal({ title: 'Edit profile', body: A.field('Full name', 'name', u.name, { required: true }) + '<p class="note">The avatar shows your initials. Earlier activity entries keep the old name.</p>',
      onSubmit: function (d) {
        var n = d.name.trim().replace(/\s+/g, ' '); if (!n) return false;
        var parts = n.split(' '), old = u.name;
        u.name = n; u.first = parts[0]; u.short = parts[0] + (parts.length > 1 ? ' ' + parts[parts.length - 1].charAt(0) + '.' : '');
        A.db.users.forEach(function (x) { if (x.name === old) x.name = n; });
        A.log('updated profile', n); A.save();
      } });
  }

  /* ================= actions ================= */
  A.extraClick = function (act, el, e) {
    var db = A.db, d = function (k) { return el.getAttribute('data-' + k); }, s = db.settings, cfg, p, f;
    switch (act) {
      case 'profile': profile(); break;
      case 'dash-custom': customize(); break;
      case 'dash-move':
        var order = dashOrder(dashTitles), i = order.indexOf(d('key')), j = i + (+d('dir'));
        if (i < 0 || j < 0 || j >= order.length) break;
        order.splice(j, 0, order.splice(i, 1)[0]); db.prefs.dash.order = order; A.save(); A.render(); customize(); break;
      case 'dash-reset': db.prefs.dash = { order: [], hidden: [] }; A.save(); A.render(); customize(); break;
      case 'rel-add': relAdd(d('type'), d('id')); break;
      case 'rel-del':
        db.relations = db.relations.filter(function (r) { return !((same(r.a, d('type'), d('id')) && same(r.b, d('otype'), d('oid'))) || (same(r.b, d('type'), d('id')) && same(r.a, d('otype'), d('oid')))); });
        A.save(); A.render(); break;
      case 'kbf-rename':
        var old = d('key'), cid = d('company');
        A.modal({ title: 'Edit folder', body: A.field('Folder name', 'name', old, { required: true }), onSubmit: function (v) {
          var n = v.name.trim(); if (!n) return false;
          db.articles.forEach(function (a) { if (a.company === cid && a.folder === old) a.folder = n; }); A.save(); location.hash = '#/c/' + cid + '/kb/' + encodeURIComponent(n);
        } }); break;
      case 'photo-mode': UI.photoMode = d('key'); A.render(); break;
      case 'pf-new':
        A.modal({ title: 'New Folder', submit: 'Create', body: A.field('Folder name', 'name', '', { required: true }), onSubmit: function (v) { if (!v.name.trim()) return false; db.photoFolders.push({ id: A.uid('pf'), company: d('company'), name: v.name.trim() }); A.save(); } }); break;
      case 'pf-rename':
        f = A.find(db.photoFolders, d('id')); if (!f) break;
        A.modal({ title: 'Rename folder', body: A.field('Folder name', 'name', f.name, { required: true }), onSubmit: function (v) { if (!v.name.trim()) return false; f.name = v.name.trim(); A.save(); } }); break;
      case 'pf-del':
        f = A.find(db.photoFolders, d('id')); if (!f) break;
        A.confirm('Delete folder', 'Delete “' + f.name + '”? Its photos move back to the top level.', 'Delete', function () {
          db.photos.forEach(function (x) { if (x.folder === f.id) x.folder = ''; }); db.photoFolders = db.photoFolders.filter(function (x) { return x.id !== f.id; }); A.save(); location.hash = '#/c/' + f.company + '/photos';
        }); break;
      case 'run-start':
        p = A.find(db.processes, d('id')); if (!p) break;
        db.runs.unshift({ id: A.uid('run'), process: p.id, started: A.now(), by: db.user.name, done: {} }); syncProcess(p);
        UI.tabs['proc-' + p.id] = 'last'; A.log('started a run of', p.name); A.save(); A.render(); break;
      case 'run-del':
        var run = A.find(db.runs, d('id')); if (!run) break;
        db.runs = db.runs.filter(function (r) { return r.id !== run.id; }); p = A.find(db.processes, run.process); if (p) syncProcess(p); A.save(); A.render(); break;
      case 'simple-new':
        cfg = SIMPLE[d('key')];
        A.modal({ title: cfg.add, submit: 'Create', body: cfg.fields.map(function (x, n) { var o = x[2] ? x[2]() : null; return o ? A.field(x[1], x[0], o[0][0], { type: 'select', options: o }) : A.field(x[1], x[0], '', n === 0 ? { required: true } : {}); }).join(''), onSubmit: function (v) {
          if (!v.name.trim()) return false;
          var row = cfg.make ? cfg.make(v) : {}; row.id = A.uid('row'); row.created = A.now();
          cfg.fields.forEach(function (x) { row[x[0]] = v[x[0]].trim(); }); db[cfg.store].push(row); A.save();
        } }); break;
      case 'settings-save':
        var val = function (k) { var x = document.getElementById('set-' + k); return x ? x.value.trim() : ''; };
        if (!val('business')) { A.toast('Business name cannot be empty'); break; }
        db.instance = val('business'); s.singular = val('singular'); s.plural = val('plural'); s.weekStart = val('weekStart'); s.timezone = val('timezone');
        A.save(); A.render(); A.toast('Settings saved'); break;
      case 'ip-set': s.ipControl = d('key') === 'on' && s.ips.length > 0; if (d('key') === 'on' && !s.ips.length) A.toast('Add at least one IP address first'); A.save(); A.render(); break;
      case 'ip-add':
        A.modal({ title: 'New IP Address', submit: 'Add', body: A.field('Allowed IP address', 'ip', '', { required: true }) + A.field('Description', 'desc', ''), onSubmit: function (v) {
          if (!/^[0-9a-fA-F:.\/]+$/.test(v.ip.trim())) { A.toast('Enter an IP address or CIDR range'); return false; }
          s.ips.push({ ip: v.ip.trim(), desc: v.desc.trim() }); A.save();
        } }); break;
      case 'ip-del': s.ips.splice(+d('key'), 1); if (!s.ips.length) s.ipControl = false; A.save(); A.render(); break;
      case 'frame-add':
        A.modal({ title: 'Add Frame Source', submit: 'Add', body: A.field('Source', 'src', 'https://', { required: true }), onSubmit: function (v) {
          if (!/^https:\/\/\S+$/.test(v.src.trim())) { A.toast('Enter a source starting with https://'); return false; }
          s.frames.push(v.src.trim()); A.save();
        } }); break;
      case 'frame-del': s.frames.splice(+d('key'), 1); A.save(); A.render(); break;
      case 'print': window.print(); break;
      case 'exp-list':
        var lay = A.layout(d('layout')), labels = (lay.fields || []).map(function (x) { return x.label; });
        download(lay.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.csv', toCsv([['name'].concat(labels)].concat(db.assets.filter(function (a) { return a.layout === lay.id && a.company === d('company'); }).map(function (a) {
          var v = {}; a.fields.forEach(function (x) { if (x.l) v[x.l.toLowerCase()] = x.v; });
          return [a.name].concat(labels.map(function (l) { return v[l.toLowerCase()] || ''; }));
        }))));
        break;
      case 'tpl':
        var ti = kindInfo(d('key')); if (ti) download(ti.label.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-template.csv', toCsv([ti.headers]));
        break;
      case 'imp-open':
        var kinds = Object.keys(STD).map(function (k) { return [k, STD[k][0]]; }).concat(db.layouts.map(function (l) { return [l.id, l.name]; }));
        A.modal({ title: 'Import', submit: 'Import', body: A.field('What to import', 'kind', 'companies', { type: 'select', options: kinds }) +
          A.field(W('Client (not used for Companies)'), 'company', db.companies[0] ? db.companies[0].id : '', { type: 'select', options: db.companies.map(function (c) { return [c.id, c.name]; }) }) +
          A.field('CSV text, including the header row', 'csv', '', { type: 'textarea', required: true }) + '<p class="note">Download a template from the page behind this dialog to get the expected header row.</p>',
          onSubmit: function (v) { var r = runImport(v.kind, v.company, v.csv); if (typeof r === 'string') { A.toast(r); return false; } A.toast('Imported ' + r + (r === 1 ? ' row' : ' rows')); } });
        break;
      case 'exp-csv':
        A.modal({ title: 'Export Data via CSV', submit: 'Download', body: A.field('Records', 'kind', 'assets', { type: 'select', options: [['companies', W('Clients')], ['assets', 'Assets'], ['passwords', 'Passwords (no secret values)'], ['articles', 'Articles'], ['websites', 'Websites']] }) +
          A.field(W('Client'), 'company', '', { type: 'select', options: [['', W('All clients')]].concat(db.companies.map(function (c) { return [c.id, c.name]; })) }),
          onSubmit: function (v) { exportCsv(v.kind, v.company); } });
        break;
      case 'exp-activity':
        download('activity-export.csv', toCsv([['record', 'action', 'user', 'when']].concat(db.activity.map(function (a) { return [a.title, a.action, a.who, a.at]; })))); break;
      case 'ipam-save':
        s.ipamStatus = (document.getElementById('set-ipamStatus') || {}).value || ''; s.ipamRole = (document.getElementById('set-ipamRole') || {}).value || '';
        A.save(); A.render(); A.toast('IPAM defaults saved'); break;
      case 'accent-reset': s.accentLight = ''; s.accentDark = ''; A.save(); A.render(); break;
    }
  };
  A.extraChange = function (act, el) {
    var db = A.db, k = el.getAttribute('data-key');
    switch (act) {
      case 'dash-show':
        var h = db.prefs.dash.hidden.filter(function (t) { return t !== k; }); if (!el.checked) h.push(k);
        db.prefs.dash.hidden = h; A.save(); A.render(); break;
      case 'photo-sort': UI.photoSort = el.value; A.render(); break;
      case 'run-task':
        var run = A.find(db.runs, el.getAttribute('data-id')); if (!run) break;
        run.done[k] = el.checked; var p = A.find(db.processes, run.process); if (p) syncProcess(p); A.save(); A.render(); break;
      case 'csp': db.settings.csp[k] = el.checked; A.save(); break;
      case 'accent': db.settings[k] = el.value; A.save(); A.render(); break;
    }
  };
  A.extraBulk = function (act, ids) {
    var db = A.db;
    if (act.indexOf('simple-del:') === 0) { var k = act.slice(11); db[k] = db[k].filter(function (r) { return ids.indexOf(r.id) < 0; }); }
    else if (act === 'restore-articles') db.articles.forEach(function (a) { if (ids.indexOf(a.id) >= 0) a.archived = false; });
  };
})();
