/* The archive, moving records, gold standards, documentation quality, leaderboard, my tasks and planned runs,
   creating several records in a row. Server only. */
(function () {
  'use strict';
  var A = window.App, V = A.views, UI = A.ui, H = A.h, W = A.words, esc = A.esc, icon = A.icon, btn = H.btn, enc = encodeURIComponent;
  function reload() { return A.loadRemote().then(function () { A.render(); }); }
  var KIND = { company: 'Client', asset: 'Asset', password: 'Password', article: 'Article', process: 'Process', website: 'Website', network: 'Network', rack: 'Rack', script: 'Script', ai: 'AI asset' };
  var HREF = { company: '#/c/', asset: '#/a/', password: '#/passwords/', article: '#/kba/', process: '#/processes/', website: '#/websites/', network: '#/networks/', rack: '#/racks/', script: '#/scripts/', ai: '#/ai/' };
  var COLL = { asset: 'assets', password: 'passwords', article: 'articles', process: 'processes', website: 'websites', network: 'networks', rack: 'racks', script: 'scripts', ai: 'ai', company: 'companies' };
  function rec(type, id) { return A.find(A.db[COLL[type]] || [], id); }
  function select(label, name, cur, list) { return A.field(label, name, cur, { type: 'select', options: list }); }
  function people(none) { return [['', none]].concat(A.db.people.map(function (p) { return [p.id, p.name]; })); }

  /* ================= the "more" menu of a record ================= */
  A.recordMore = function (type, id) {
    var R = 'data-type="' + type + '" data-id="' + esc(id) + '"', gold = A.goldOf(type, id), item = function (act, ic, label, cls) { return '<button type="button" class="menu__item ' + (cls || '') + '" data-act="' + act + '" ' + R + '>' + icon(ic) + label + '</button>'; };
    return (type === 'company' ? item('handoff', 'file', 'Handoff document (PDF)') : type === 'asset' ? item('qr-one', 'grid', 'QR label') : '') + item('rec-gold', 'star', gold ? 'No longer a gold standard' : 'Make a gold standard') + (type === 'company' ? '' : item('rec-move', 'store', W('Move to another client'))) + item('rec-archive', 'folder', 'Archive') + (type === 'password' || type === 'asset' ? item('rec-portal', 'eye', A.inPortal(type, id) ? 'Hide from the client portal' : 'Show in the client portal') : '');
  };
  A.inPortal = function (type, id) { return (A.db.portal && A.db.portal.records || []).some(function (r) { return r.type === type && r.id === id; }); };
  /* Edit and a menu, for the records that have no flags or favorites (website, network, rack, process). */
  A.kindButtons = function (kind, id, more) {
    var R = 'data-kind="' + kind + '" data-id="' + esc(id) + '"';
    return btn('Edit', 'mut-edit', R, 'edit') + (more || '') + A.menu('more-' + id, icon('more', 'icon--sm'), 'class="btn btn--icon" aria-label="More options"', A.recordMore(kind, id) + '<div class="menu__sep"></div><button type="button" class="menu__item menu__item--danger" data-act="mut-del" ' + R + '>' + icon('trash') + 'Permanent delete</button>');
  };

  /* ================= museum ================= */
  function kept(c) {
    return A.db.museum.filter(function (m) { return m.company === c.id; }).concat(A.db.articles.filter(function (a) { return a.archived && a.company === c.id; }).map(function (a) { return { type: 'article', id: a.id, name: a.name, company: a.company, at: a.updated }; }));
  }
  A.museumCount = function (c) { return kept(c).length; };
  var KEY = function (m) { return m.type + '|' + m.id; };
  V.museum = function (c) {
    return '<p class="muted" style="margin-bottom:12px">Archived records are out of the way but not lost. Restore them here, or delete them for good.' + (A.canDelete('asset') ? '' : ' Assets only an administrator can delete.') + '</p>' + A.table({ id: 'museum-' + c.id, rows: kept(c), rowId: KEY, empty: 'Nothing is archived', bulk: [{ label: 'Restore', act: 'museum-back' }, { label: 'Delete for good', act: 'museum-gone' }],
      columns: [{ key: 'name', label: 'Name' }, { key: 'kind', label: 'Kind', get: function (m) { var l = m.layout && A.layout(m.layout); return l ? l.name : KIND[m.type]; } }, { key: 'at', label: 'Archived', html: function (m) { return A.date(m.at, true); } },
        { key: 'act', label: '', sort: false, hide: false, html: function (m) { return btn('Restore', 'museum-one', 'data-type="' + m.type + '" data-id="' + esc(m.id) + '"', 'redo'); } }], filters: [{ key: 'kind', label: 'Kind', get: function (m) { return KIND[m.type]; } }] });
  };
  function archive(items, on, text) {
    return Api.try(Api.post('/api/records/archive', { items: items, archived: on }), null).then(function (r) {
      if (!r) return;
      A.toast(text, on ? { undo: function () { archive(items, false, items.length === 1 ? 'Restored' : items.length + ' restored'); } } : null); return reload();
    });
  }
  function refOf(k) { var i = k.indexOf('|'); return { type: k.slice(0, i), id: k.slice(i + 1) }; }
  var bulk0 = A.extraBulk;
  A.extraBulk = function (act, ids) {
    if (!A.remote) return bulk0 && bulk0(act, ids);
    if (act === 'museum-back') { archive(ids.map(refOf), false, ids.length + ' restored'); return; }
    if (act === 'museum-gone') { var left = ids.length; ids = ids.filter(function (k) { return A.canDelete(refOf(k).type); }); left -= ids.length; if (!ids.length) { A.toast('Only an administrator can delete assets for good', true); return; } A.confirm('Delete for good', 'Delete ' + ids.length + (ids.length === 1 ? ' archived record' : ' archived records') + '? This cannot be undone.' + (left ? ' ' + left + (left === 1 ? ' asset stays' : ' assets stay') + ', because only an administrator can delete assets.' : ''), 'Delete', function () { var DEL = { process: 'processes' }; Api.many(ids, function (k) { var r = refOf(k); return Api.del('/api/' + (DEL[r.type] || r.type + 's') + '/' + enc(r.id)); }, 'deleted').then(function (ok) { A.untick(ok); return reload(); }); }); return; }
    var m = /^archive:(\w+)$/.exec(act); if (m) { archive(ids.map(function (i) { return { type: m[1], id: i }; }), true, ids.length + ' archived'); return; }
    return bulk0 && bulk0(act, ids);
  };
  /* Archived records that match a search. */
  A.searchMuseum = function (q) {
    q = q.trim().toLowerCase(); if (!q) return [];
    var words = q.split(/\s+/), all = function (s) { s = s.toLowerCase(); return words.every(function (w) { return s.indexOf(w) >= 0; }); };
    return A.db.companies.filter(function (c) { return c.archived && all(c.name); }).map(function (c) { return { icon: 'store', name: c.name, companyName: W('Archived client'), href: '#/c/' + c.id }; }).concat(A.db.companies.reduce(function (out, c) { return out.concat(kept(c)); }, []).filter(function (m) { return all(m.name); }).map(function (m) { var c = A.company(m.company); return { icon: 'folder', name: m.name, companyName: KIND[m.type] + (c ? ' · ' + c.name : ''), href: '#/c/' + m.company + '?museum' }; }));
  };

  /* ================= another client ================= */
  function moveForm(type, id) {
    var r = rec(type, id); if (!r) return;
    var list = A.db.companies.filter(function (c) { return !c.archived && c.id !== r.company; }).map(function (c) { return [c.id, c.name]; });
    if (type === 'article' && r.company) list.unshift(['', W('Knowledge Base (every client)')]);
    if (type === 'ai' && r.company) list.unshift(['', W('The AI library (every client)')]);
    if (type === 'script' && r.company) list.unshift(['', W('The script library (every client)')]);
    var says = { asset: 'Its passwords, addresses and rack place stay with the old client and no longer point to it.', network: 'Its subnets and addresses go along.', password: 'It loses its link to an asset.' }[type];
    if (!list.length) { A.toast(W('There is no other client')); return; }
    A.modal({ title: 'Move ' + r.name, submit: 'Move', body: select(W('To which client'), 'to', list[0][0], list) + (says ? '<p class="note">' + W(says) + '</p>' : ''),
      onSubmit: function (d) { Api.try(Api.post('/api/records/' + type + '/' + enc(id) + '/move', { companyId: d.to || null }), 'Moved ' + r.name).then(function (x) { if (x) { A.closeModal(); reload(); } }); return false; } });
  }

  /* ================= gold standards ================= */
  A.goldOf = function (type, id) { return (A.db.gold || []).filter(function (g) { return g.type === type && g.id === id; })[0]; };
  A.goldBanner = function (type, id) { var g = A.goldOf(type, id); return g ? '<div class="banner banner--gold">' + icon('star') + '<div class="grow"><strong>Gold standard</strong> chosen by ' + esc(g.by) + (g.note ? '<p class="small muted">' + esc(g.note) + '</p>' : '') + '</div></div>' : ''; };
  function goldToggle(type, id) {
    var send = function (on, note) { return Api.try(Api.put('/api/records/' + type + '/' + enc(id) + '/gold', { on: on, note: note || '' }), on ? 'Marked as a gold standard' : 'No longer a gold standard').then(function (r) { if (r) { A.closeModal(); reload(); } }); };
    if (A.goldOf(type, id)) return send(false);
    A.modal({ title: 'Gold standard', submit: 'Mark', body: '<p style="margin-bottom:12px">An example the others can follow. All of them are listed under Global › Gold Standards.</p>' + A.field('What makes it good (optional)', 'note', ''), onSubmit: function (d) { send(true, d.note); return false; } });
  }
  function goldPage() {
    return A.table({ id: 'g-gold', rows: A.db.gold.filter(function (g) { return A.info(g.type, g.id) || rec(g.type, g.id); }), rowId: KEY, empty: 'None yet. Open a good example and choose “Make a gold standard” in its menu',
      columns: [{ key: 'name', label: 'Record', get: function (g) { return rec(g.type, g.id).name; }, html: function (g) { return H.link(HREF[g.type] + g.id, rec(g.type, g.id).name); } }, { key: 'kind', label: 'Kind', get: function (g) { var r = rec(g.type, g.id), l = g.type === 'asset' && A.layout(r.layout); return l ? l.name : W(KIND[g.type]); } },
        { key: 'client', label: W('Client'), get: function (g) { var r = rec(g.type, g.id), c = g.type === 'company' ? r : A.company(r.company); return c ? c.name : ''; } }, { key: 'note', label: 'What makes it good', clip: true }, { key: 'by', label: 'Chosen by' }] });
  }

  /* One after another, so that of two quick clicks the second does not undo the first. */
  var saving = Promise.resolve();

  /* ================= documentation quality ================= */
  var COUNTED = { passwords: 'Passwords', articles: 'Articles', processes: 'Processes', websites: 'Websites', networks: 'Networks', photos: 'Photos' };
  function ruleName(r) { var l = r.kind === 'layout' && A.layout(r.layoutId); return (r.kind === 'layout' ? (l ? l.name : 'Deleted layout') : COUNTED[r.kind]) + (r.min > 1 ? ' × ' + r.min : ''); }
  function filled(f) { return f.t === 'secret' ? f.has : f.html || String(f.v || '').trim() !== ''; }
  /* What a client has of what is expected: 0 to 1 for each rule, and what is missing in words. */
  A.quality = function (c) {
    var rules = (A.db.standards && A.db.standards.rules || []).filter(function (r) { return r.kind !== 'layout' || A.layout(r.layoutId); }); if (!rules.length) return null;
    /* What somebody may not see is not missing: it is left out of their figure, and said. */
    var shut = !A.canUsePasswords(c.id), hidden = shut && rules.some(function (r) { return r.kind === 'passwords'; }), missing = hidden ? ['Passwords are hidden from you and not counted'] : [], sum = 0;
    if (hidden) rules = rules.filter(function (r) { return r.kind !== 'passwords'; });
    if (!rules.length) return { score: 1, stars: 5, missing: missing };
    rules.forEach(function (r) {
      var have = r.kind === 'layout' ? A.db.assets.filter(function (a) { return a.company === c.id && a.layout === r.layoutId; }) : A.db[r.kind].filter(function (x) { return x.company === c.id && !x.archived; }), part = Math.min(1, have.length / r.min);
      if (have.length < r.min) missing.push(ruleName({ kind: r.kind, layoutId: r.layoutId, min: 1 }) + ' (' + have.length + ' of ' + r.min + ')');
      if (r.kind === 'layout' && r.fields.length && have.length) {
        var labels = A.layout(r.layoutId).fields.filter(function (f) { return r.fields.indexOf(f.id) >= 0; }).map(function (f) { return f.label; }), all = 0, good = 0;
        have.forEach(function (a) { labels.forEach(function (l) { all++; if (a.fields.some(function (f) { return f.l === l && filled(f); })) good++; }); });
        if (all && good < all) { part *= good / all; missing.push(A.layout(r.layoutId).name + ': ' + (all - good) + ' empty field' + (all - good === 1 ? '' : 's')); }
      }
      sum += part;
    });
    var score = sum / rules.length; return { score: score, stars: score === 1 ? 5 : Math.min(4, 1 + Math.floor(score * 4)), missing: missing };
  };
  /* The same beside a client's own page, with what is missing first. Nothing while nobody has said what is expected. */
  A.qualityPanel = function (c) {
    var q = A.quality(c); if (!q) return ''; var more = q.missing.length - 5;
    return '<section class="panel" aria-label="Documentation quality">' + A.gauge(q.score, (q.score < 1 ? Math.min(99, Math.round(q.score * 100)) : 100) + '%', 'documented', 'quality:' + c.id, true) +
      (q.missing.length ? '<h2 class="lacks__head">Still missing</h2><ul class="lacks">' + q.missing.slice(0, 5).map(function (m) { return '<li>' + esc(m) + '</li>'; }).join('') + (more > 0 ? '<li>and ' + more + ' more</li>' : '') + '</ul>' : '<p class="gauge__note">Everything that is expected is here.</p>') + '</section>';
  };
  A.starsHtml = function (n) { return '<span class="stars" role="img" aria-label="' + n + ' of 5 stars">' + '★★★★★'.slice(0, n) + '<span>' + '★★★★★'.slice(n) + '</span></span>'; };
  function qualityPage() {
    var rules = A.db.standards.rules, rows = A.db.companies.filter(function (c) { return !c.archived; }).map(function (c) { return { c: c, q: A.quality(c) }; });
    return (UI.stdEdit && A.isAdmin() ? expected() : rules.length ? '<p style="margin-bottom:12px">Expected for every client: ' + rules.map(function (r) { return '<span class="pill">' + esc(ruleName(r)) + '</span>'; }).join(' ') + '</p>' : '<section class="card wants"><header><div><h2>What does good documentation contain?</h2><p class="muted">' + (A.isAdmin() ? 'Choose what every client should have, and Atlas rates each of them from one to five stars.' : 'An administrator has not chosen yet what every client should have.') + '</p></div>' + (A.isAdmin() ? btn('Choose', 'std-edit', '', 'gear', 'btn--primary') : '') + '</header></section>') +
      A.table({ id: 'g-quality', rows: rows, rowId: function (r) { return r.c.id; }, columns: [{ key: 'name', label: W('Client Name'), get: function (r) { return r.c.name; }, html: function (r) { return H.link('#/c/' + r.c.id, r.c.name); } }].concat(rules.length ? [{ key: 'stars', label: 'Rating', get: function (r) { return Math.round(r.q.score * 100); }, html: function (r) { return A.starsHtml(r.q.stars) + ' <span class="muted small">' + Math.round(r.q.score * 100) + '%</span>'; } }, { key: 'missing', label: 'Missing', clip: true, get: function (r) { return r.q.missing.join(', '); }, html: function (r) { return r.q.missing.length ? '<span title="' + esc(r.q.missing.join(', ')) + '">' + esc(r.q.missing.join(', ')) + '</span>' : '<span class="muted">Nothing</span>'; } }] : [],
        [{ key: 'assets', label: 'Assets', get: function (r) { return A.db.assets.filter(function (a) { return a.company === r.c.id; }).length; } }, { key: 'articles', label: 'Articles', get: function (r) { return A.db.articles.filter(function (a) { return a.company === r.c.id && !a.archived; }).length; } }]) });
  }
  /* What is expected is chosen on the page itself, above the table: each change is saved at once, and the ratings below follow.
     `once` remembers what a switch turned off had, for when it is turned on again. */
  var once = {};
  function keyOf(r) { return r.kind === 'layout' ? 'l:' + r.layoutId : r.kind; }
  function ruleOf(key) { return A.db.standards.rules.filter(function (r) { return keyOf(r) === key; })[0]; }
  function wantRow(key, name, pic, list, fields) {
    var r = ruleOf(key), id = 'std-' + key.replace(':', '-'), open = (UI.stdOpen || {})[key], clients = A.db.companies.filter(function (c) { return !c.archived; }), min = r ? r.min : 1, n = r && r.fields ? r.fields.length : 0, has = {};
    list.forEach(function (x) { if (!x.archived) has[x.company] = (has[x.company] || 0) + 1; });
    var got = clients.filter(function (c) { return (has[c.id] || 0) >= min; }).length, data = 'data-key="' + esc(key) + '"', says = W(got + ' of ' + clients.length + ' clients');
    return '<div class="want"><label class="switch">' + icon(pic) + '<span>' + esc(name) + '</span><small title="' + esc(says) + (min > 1 ? ' have at least ' + min : ' have it') + '">' + says + '</small><input type="checkbox" role="switch" id="' + esc(id) + '" data-act="std-on" ' + data + (r ? ' checked' : '') + '></label>' +
      (r ? '<div class="want__more"><label>At least <input class="input" type="number" min="1" max="1000" id="' + esc(id) + '-min" data-act="std-min" ' + data + ' value="' + r.min + '"></label>' + (fields.length ? '<button type="button" class="linklike" data-act="std-fields" ' + data + ' aria-expanded="' + !!open + '">' + (n ? n + ' required field' + (n === 1 ? '' : 's') : 'Required fields') + icon('chev', 'icon--sm') + '</button>' : '') + '</div>' +
        (open && fields.length ? '<fieldset class="want__fields"><legend class="sr-only">Fields of ' + esc(name) + ' that have to be filled in</legend>' + fields.map(function (x) { return '<label class="check"><input type="checkbox" id="' + esc(id + '-' + x.id) + '" data-act="std-field" ' + data + ' value="' + esc(x.id) + '"' + (r.fields.indexOf(x.id) >= 0 ? ' checked' : '') + '>' + esc(x.label) + '</label>'; }).join('') + '</fieldset>' : '') : '') + '</div>';
  }
  function expected() {
    var pics = { passwords: 'c:passwords', articles: 'c:knowledge-base', processes: 'c:processes', websites: 'c:websites', networks: 'c:networks', photos: 'c:photos' };
    var groups = [['Records', Object.keys(COUNTED).map(function (k) { return wantRow(k, COUNTED[k], pics[k], A.db[k] || [], []); })]].concat(A.layoutGroups().map(function (g) { return [g[0], g[1].map(function (l) { return wantRow('l:' + l.id, l.name, l.icon, A.db.assets.filter(function (a) { return a.layout === l.id; }), l.fields); })]; }));
    var rated = A.db.companies.filter(function (c) { return !c.archived; }).map(A.quality).filter(Boolean), sum = rated.reduce(function (n, q) { return n + q.score; }, 0), now = rated.length ? Math.round(sum / rated.length * 100) : 0;
    return '<section class="card wants" aria-label="What is expected"><header><div><h2>' + W('What every client should have') + '</h2><p class="muted">Turn on what you expect. Changes are saved at once.</p></div><div class="wants__now">' + (rated.length ? '<span class="muted">' + W('All clients together') + ' <strong>' + now + '%</strong></span>' : '') + btn('Done', 'std-edit', '', 'check', 'btn--primary') + '</div></header><div class="wants__in">' + groups.map(function (g) { return '<section><h3>' + esc(g[0]) + '</h3>' + g[1].join('') + '</section>'; }).join('') + '</div></section>';
  }
  function setRule(key, change) {
    var list = A.db.standards.rules.slice(), r = ruleOf(key), at = list.indexOf(r), m = /^l:(.*)$/.exec(key), next = change(r ? Object.assign({}, r) : once[key] || { kind: m ? 'layout' : key, layoutId: m ? m[1] : undefined, min: 1, fields: [] });
    if (!next) { once[key] = r; list = list.filter(function (x) { return keyOf(x) !== key; }); } else if (at < 0) list.push(next); else list[at] = next;
    A.db.standards = Object.assign({}, A.db.standards, { rules: list }); A.render();
    saving = saving.then(function () { return Api.try(Api.put('/api/admin/settings/standards', { rules: list }), 'Saved'); }).then(function (x) { if (!x) return reload(); });
  }

  /* ================= leaderboard ================= */
  var board = {};
  function leaderPage() {
    var days = UI.boardDays || 30, b = board[days];
    if (!b) { board[days] = { busy: true }; Api.get('/api/leaderboard?days=' + days).then(function (r) { board[days] = r; setTimeout(function () { delete board[days]; }, 60000); A.render(); }, function () { delete board[days]; }); }
    var max = b && b.items && b.items[0] ? b.items[0].points : 1;
    return '<div class="toolbar"><div class="seg" role="group" aria-label="Period">' + [[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, 'A year']].map(function (d) { return '<button type="button" data-act="board-days" data-key="' + d[0] + '" aria-pressed="' + (d[0] === days) + '">' + d[1] + '</button>'; }).join('') + '</div></div>' +
      (!b || b.busy ? '<p class="muted">Loading…</p>' : !b.items.length ? '<div class="card"><div class="empty"><p>Nobody documented anything in this time</p></div></div>' : '<ol class="card board">' + b.items.map(function (u, i) { return '<li><span class="board__n">' + (i + 1) + '</span>' + A.avatar(u.name) + '<span class="grow"><strong>' + esc(u.name) + '</strong><span class="board__bar"><span style="width:' + Math.max(2, Math.round(u.points / max * 100)) + '%"></span></span><span class="small muted">' + u.created + ' created · ' + u.updated + ' changed · ' + u.other + ' other</span></span><strong>' + u.points + '</strong></li>'; }).join('') + '</ol>') +
      '<p class="note">Creating a record counts 5 points, changing one 2, and commenting, relating, flagging, labeling or finishing a task 1. Looking at things counts nothing.</p>';
  }

  /* ================= runs and my tasks ================= */
  function progress(run) { var p = A.find(A.db.processes, run.process), all = 0, done = 0; if (p) (p.tasks || []).forEach(function (t, i) { (t.subs || []).forEach(function (x, j) { all++; if (run.done[i + '.' + j]) done++; }); }); return { p: p, all: all, done: done, open: !!p && (!all || done < all) }; }
  function late(run) { return run.due && A.daysUntil(run.due) < 0; }
  A.runNote = function (run) {
    var who = A.find(A.db.people, run.assignee);
    return (who ? ' · ' + who.name : '') + (run.due ? ' · due ' + A.date(run.due) + (late(run) && progress(run).open ? ' (late)' : '') : '');
  };
  function mine() { return A.db.runs.filter(function (r) { return r.assignee === A.db.user.id && progress(r).open; }).sort(function (a, b) { return (a.due || '9') < (b.due || '9') ? -1 : 1; }); }
  A.myTasks = function () { return mine().map(function (r) { var s = progress(r), c = A.company(s.p.company); return { icon: 'alert', lead: late(r) ? '' : A.arc(s.all ? s.done / s.all : 0), title: s.p.name, sub: (c ? c.name + ' · ' : '') + s.done + ' of ' + s.all + ' done' + (r.due ? ' · due ' + A.date(r.due) + (late(r) ? ' (late)' : '') : ''), href: '#/processes/' + s.p.id + '?run:' + r.id }; }); };
  V.tasks = function () {
    var all = UI.allTasks, list = all ? A.db.runs.filter(function (r) { return progress(r).open; }) : mine();
    var body = A.table({ id: 'tasks-' + (all ? 'all' : 'mine'), rows: list, rowId: function (r) { return r.id; }, empty: all ? 'No run is open' : 'You’re all caught up',
      columns: [{ key: 'name', label: 'Process', get: function (r) { return progress(r).p.name; }, html: function (r) { return H.link('#/processes/' + r.process + '?run:' + r.id, progress(r).p.name); } }, { key: 'client', label: W('Client'), get: function (r) { var c = A.company(progress(r).p.company); return c ? c.name : ''; } }, { key: 'who', label: 'Assigned to', get: function (r) { var p = A.find(A.db.people, r.assignee); return p ? p.name : ''; } },
        { key: 'due', label: 'Due', html: function (r) { return r.due ? '<span' + (late(r) ? ' style="color:var(--danger);font-weight:650"' : '') + '>' + A.date(r.due) + '</span>' : '<span class="muted">—</span>'; } }, { key: 'done', label: 'Progress', get: function (r) { var s = progress(r); return s.all ? Math.round(s.done / s.all * 100) : 0; }, html: function (r) { var s = progress(r); return A.arcText(s.all ? s.done / s.all : 0, s.done + ' of ' + s.all); } }],
      filters: [{ key: 'client', label: W('Client'), get: function (r) { var c = A.company(progress(r).p.company); return c ? c.name : ''; } }] });
    return { nav: '', title: 'My Tasks', html: '<div class="page"><div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon('c:processes') + '</span><h1>' + (all ? 'Open Tasks' : 'My Tasks') + '</h1></div><div class="seg" role="group" aria-label="Whose"><button type="button" data-act="tasks-who" data-key="" aria-pressed="' + !all + '">Mine</button><button type="button" data-act="tasks-who" data-key="1" aria-pressed="' + !!all + '">Everybody’s</button></div></div>' + body + '</div>' };
  };
  function runForm(p, run) {
    A.modal({ title: run ? 'Plan this run' : 'Start ' + p.name, submit: run ? 'Save' : 'Start', body: select('Assigned to', 'assigneeId', run ? run.assignee || '' : A.db.user.id, people('Nobody')) + '<label class="field"><span>Due (optional)</span><input type="date" name="due" value="' + esc(run && run.due || '') + '"></label>',
      onSubmit: function (d) {
        var body = { assigneeId: d.assigneeId || null, due: d.due || null }, url = '/api/processes/' + enc(p.id) + '/runs';
        Api.try(run ? Api.put(url + '/' + enc(run.id), body) : Api.post(url, body), run ? 'Saved' : 'Run started').then(function (r) { if (r) { A.closeModal(); if (!run) UI.tabs['proc-' + p.id] = 'last'; reload(); } }); return false;
      } });
  }

  /* ================= one after the other ================= */
  /* "Create and add another" on a form for a new record: after saving, the same empty form opens again. */
  A.againButton = '<button type="button" class="btn" data-again>Create and add another</button>';
  var again = false;
  document.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('#modal-form [data-again]'); if (b) { again = true; b.closest('form').requestSubmit(); } }, true);
  /* Enter and the main button create one; what was pressed last does not linger. */
  document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('#modal-form button[type=submit]') && e.detail) again = false; }, true);
  document.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.closest && e.target.closest('#modal-form') && !e.target.closest('[data-again]')) again = false; }, true);
  A.wantsMore = function () { return again; };
  A.oneMore = function (open) { if (!again) return false; again = false; reload().then(open); return true; };

  /* ================= Admin > Client Portal ================= */
  /* The kinds of assets in the groups of the menu, each with a switch. The number says how many assets that is, of all clients. */
  function portalKinds(on) {
    return '<div class="switches">' + A.layoutGroups().map(function (g) {
      var all = g[1].every(function (l) { return on.indexOf(l.id) >= 0; });
      return '<section><header><h3>' + esc(g[0]) + '</h3><button type="button" class="linklike" data-act="portal-group" data-key="' + esc(g[0]) + '" data-on="' + (all ? '' : 1) + '">' + (all ? 'Hide all' : 'Show all') + '<span class="sr-only"> of ' + esc(g[0]) + '</span></button></header>' + g[1].map(function (l) {
        return '<label class="switch">' + icon(l.icon) + '<span>' + esc(l.name) + '</span><small>' + (H.assetsIn(l.id).length || 'None') + '</small><input type="checkbox" role="switch" id="portal-' + esc(l.id) + '" data-act="portal-layout" value="' + esc(l.id) + '"' + (on.indexOf(l.id) >= 0 ? ' checked' : '') + '></label>';
      }).join('') + '</section>';
    }).join('') + '</div>';
  }
  function showKinds(ids, on) {
    var p = A.db.portal; p.layouts = p.layouts.filter(function (x) { return ids.indexOf(x) < 0; }).concat(on ? ids : []); A.render();
    var mine = p.layouts.slice();
    saving = saving.then(function () { return Api.try(Api.put('/api/admin/settings/portal', { layouts: mine }), 'Saved'); }).then(function (r) { if (!r) return reload(); });
  }
  var admin0 = V.admin;
  V.admin = function (key) {
    if (!A.remote || key !== 'portal') return admin0(key);
    var p = A.db.portal, shown = A.db.layouts.filter(function (l) { return p.layouts.indexOf(l.id) >= 0; }).length, people = A.db.users.filter(function (u) { return u.roleId === 'portal'; }), one = function (r) { var x = rec(r.type, r.id), c = x && A.company(x.company); return x ? '<li><div>' + icon(r.type === 'password' ? 'key' : 'circle', 'icon--sm') + '<span class="grow">' + H.link(HREF[r.type] + r.id, x.name) + '<span class="s">' + esc(c ? c.name : '') + '</span></span>' + btn('Hide', 'rec-portal', 'data-type="' + r.type + '" data-id="' + esc(r.id) + '"', 'eyeoff') + '</div></li>' : ''; };
    var main = H.listHead([['Admin', '#/admin'], ['Client Portal']], 'eye', 'Client Portal', W('A page of their own where people of a client see what you share with them. They reach nothing else.'), '') + '<div class="settings">' +
      '<section class="card"><h2>How it works</h2><ol style="padding-left:20px;list-style:decimal"><li>Give somebody an account with the role <strong>Client portal</strong> under ' + H.link('#/admin/users', 'Users') + '.</li><li>They sign in at the same address as you and land in the portal.</li><li>They see the ' + W('portal overview of their client') + ', articles marked “' + W('Show it in the client portal') + '”, and what you choose below.</li></ol><p class="muted" style="margin-top:12px">' + people.length + (people.length === 1 ? ' person has' : ' people have') + ' a portal account.</p></section>' +
      '<section class="card"><h2>Assets</h2><p class="muted" style="margin-bottom:18px"><strong>' + (shown ? shown + ' of ' + A.db.layouts.length + ' kinds are shown.' : 'No kind is shown yet.') + '</strong> ' + W('Every asset of a kind you turn on is shown to its client. Secret fields never are.') + '</p>' + portalKinds(p.layouts) + '</section>' +
      '<section class="card"><h2>Single passwords and assets</h2><p class="muted" style="margin-bottom:12px">Add them with “Show in the client portal” in the menu of the record.</p>' + (p.records.length ? '<ul class="rows">' + p.records.map(one).join('') + '</ul>' : '<p class="muted">None</p>') + '</section></div>';
    return { nav: 'admin', title: 'Client Portal', html: H.shell('', main) };
  };

  /* ================= hooks ================= */
  var global0 = V.global;
  V.global = function (key, sub) {
    if (!A.remote) return global0(key, sub);
    if (key !== 'documentation-quality') UI.stdEdit = false;
    var pages = { 'gold-standards': ['Gold Standards', 'c:gold-standards', 'Records that show how it should be done', goldPage], leaderboard: ['Leaderboard', 'c:leaderboard', 'Who keeps the documentation alive', leaderPage], 'documentation-quality': ['Documentation Quality', 'c:documentation-quality', W('How complete the documentation of each client is'), qualityPage] }, p = pages[key];
    if (!p) return global0(key, sub);
    return { nav: 'global', title: p[0], html: H.shell('', H.listHead([['Global', '#/global'], [p[0]]], p[1], p[0], p[2], key === 'documentation-quality' && A.isAdmin() && !UI.stdEdit && A.db.standards.rules.length ? btn('What is expected', 'std-edit', '', 'gear') : '') + p[3]()) };
  };
  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    var d = function (k) { return el.getAttribute('data-' + k); }, x;
    if (A.remote) switch (act) {
      case 'rec-archive': x = rec(d('type'), d('id')); if (!x) return; A.confirm('Archive ' + x.name, 'Move “' + x.name + '” to the archive? It disappears from lists and searches, and can be restored at any time.', 'Archive', function () { var c = d('type') === 'company' ? '#/c' : x.company ? '#/c/' + x.company : '#/kba'; location.hash = c; archive([{ type: d('type'), id: d('id') }], true, 'Archived ' + x.name); }); return;
      case 'museum-one': archive([{ type: d('type'), id: d('id') }], false, 'Restored'); return;
      case 'rec-move': moveForm(d('type'), d('id')); return;
      case 'rec-portal': x = !A.inPortal(d('type'), d('id')); var put = function () { Api.try(Api.put('/api/records/' + d('type') + '/' + enc(d('id')) + '/portal', { on: x }), x ? 'Shown in the portal now' : 'Hidden from the portal').then(function (r) { if (r) { A.closeModal(); reload(); } }); }; if (x && d('type') === 'password') A.confirm('Show in the client portal', W('Everybody of this client with a portal account will be able to read this password.'), 'Show it', put); else put(); return;
      case 'portal-group': x = A.layoutGroups().filter(function (g) { return g[0] === d('key'); })[0]; if (x) showKinds(x[1].map(function (l) { return l.id; }), !!d('on')); return;
      case 'rec-gold': goldToggle(d('type'), d('id')); return;
      case 'std-edit': UI.stdEdit = !UI.stdEdit; A.render(); x = document.querySelector('.wants .switch input') || document.querySelector('[data-act=std-edit]'); if (x) x.focus({ preventScroll: true }); return;
      case 'std-fields': UI.stdOpen = UI.stdOpen || {}; UI.stdOpen[d('key')] = !UI.stdOpen[d('key')]; A.render(); return;
      case 'board-days': UI.boardDays = +d('key'); A.render(); return;
      case 'tasks-who': UI.allTasks = !!d('key'); A.render(); return;
      case 'run-start': x = A.find(A.db.processes, d('id')); if (x) runForm(x); return;
      case 'run-plan': x = A.find(A.db.runs, d('id')); if (x) runForm(A.find(A.db.processes, x.process), x); return;
    }
    return click0 && click0(act, el, e);
  };
  var change0 = A.extraChange;
  A.extraChange = function (act, el) {
    if (act === 'portal-layout') { showKinds([el.value], el.checked); return; }
    var key = el.getAttribute('data-key');
    if (act === 'std-on') { setRule(key, function (r) { return el.checked ? r : null; }); return; }
    if (act === 'std-min') { setRule(key, function (r) { r.min = Math.min(1000, Math.max(1, parseInt(el.value, 10) || 1)); return r; }); return; }
    if (act === 'std-field') { setRule(key, function (r) { r.fields = r.fields.filter(function (x) { return x !== el.value; }).concat(el.checked ? [el.value] : []); return r; }); return; }
    return change0 && change0(act, el);
  };
  /* "#/c/x?museum" and "#/processes/x?run:y" open the right tab. */
  function openTab() { var m = /^#\/(c|processes)\/([^/?]+)\?(museum|runs|run:[\w-]+)$/.exec(location.hash); if (m) UI.tabs[(m[1] === 'c' ? 'client-' : 'proc-') + decodeURIComponent(m[2])] = m[3]; }
  window.addEventListener('hashchange', openTab, true); openTab();
})();
