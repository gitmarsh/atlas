/* The rack builder: equipment is dragged into the rack, or picked and then placed with a click. What was changed stays a
   draft until "Save layout", which sends every unit at once (PUT /api/racks/:id/units).
   A piece: { id, u: lowest unit number, h: units, k: kind, a: asset, n: name without an asset, w: watts }. Without a kind
   and an asset it is a reservation. */
(function () {
  'use strict';
  var A = window.App, V = A.views, H = A.h, W = A.words, esc = A.esc, btn = H.btn, D = document, draft = {}, next = 1;
  var PARTS = [['server', 'Server', 1], ['server', 'Server', 2], ['switch', 'Switch', 1], ['firewall', 'Firewall', 1], ['patch', 'Patch panel', 1], ['nas', 'NAS', 2], ['ups', 'UPS', 2], ['shelf', 'Shelf', 1], ['cable', 'Cable manager', 1], ['blank', 'Blank panel', 1], ['', 'Reserved space', 1]];
  var LOOKS = { firewalls: 'firewall', switches: 'switch', 'network-devices': 'switch', wireless: 'switch', nas: 'nas', 'ups-pdu': 'ups' };

  var TOUCH = matchMedia('(hover: none)');

  function look(x) { var a = x.a && A.asset(x.a); return x.k || (a ? LOOKS[a.layout] || 'server' : 'reserved'); }
  function name(x) { var a = x.a && A.asset(x.a); return x.a ? a ? a.name : 'Removed device' : x.n; }
  function span(u, h) { return h === 1 ? 'U' + u : 'U' + u + ' to U' + (u + h - 1); }
  function top(r) { return r.start + r.height - 1; }
  /* Units from the floor of the rack, for a piece that begins at unit u. A rack can also be numbered from the top. */
  function floor(r, u, h) { return r.descending ? top(r) - (u + h - 1) : u - r.start; }
  /* Where a piece begins when its lower edge is put on unit u. */
  function base(r, u, h) { return r.descending ? u - h + 1 : u; }

  /* What the server has, as pieces: units of one piece share their lowest unit; older ones the same content next to each other. */
  function read(r) {
    var list = [], last = null;
    for (var u = r.start; u <= top(r); u++) {
      var x = r.units[u]; if (!x) { last = null; continue; }
      if (last && (x.b || last.b ? x.b === last.b : x.a ? x.a === last.a : !last.a && x.r === last.n)) { last.h++; last.w += x.w || 0; }
      else list.push(last = { id: next++, u: u, h: 1, k: x.k || '', a: x.a || '', n: x.r || '', w: x.w || 0, b: x.b });
    }
    return list;
  }
  /* Read anew after saving or a sync: what still stands where it stood stays the same piece, so only what is new moves. */
  function state(r) {
    var s = draft[r.id]; if (s && (s.dirty || s.of === r)) return s;
    var items = read(r); if (s) items.forEach(function (x) { var o = s.items.filter(function (y) { return y.u === x.u && y.h === x.h; })[0]; if (o) x.id = o.id; });
    return draft[r.id] = { of: r, items: items, side: s ? s.side : 'front', sel: null, arm: null, target: null, note: '' };
  }
  function stale(id) { var s = draft[id]; if (s) { s.dirty = false; s.of = null; } }
  function fits(r, s, u, h, skip) { return u >= r.start && u + h - 1 <= top(r) && !s.items.some(function (x) { return x.id !== skip && u < x.u + x.h && x.u < u + h; }); }
  function taken(r, s, but) {
    var on = {}; A.db.racks.forEach(function (o) { if (o.id !== r.id) Object.keys(o.units).forEach(function (u) { if (o.units[u].a) on[o.units[u].a] = 1; }); });
    s.items.forEach(function (x) { if (x.a && x.id !== but) on[x.a] = 1; }); return on;
  }
  function devices(r, s, but) { var on = taken(r, s, but); return A.db.assets.filter(function (a) { return a.company === r.company && !on[a.id] && !/^(people|locations|licenses|email|cloud-accounts|virtual-machines|vendors)$/.test(a.layout); }).sort(function (a, b) { return a.name.localeCompare(b.name); }); }
  function options(list, cur) { return list.map(function (a) { return '<option value="' + esc(a.id) + '"' + (a.id === cur ? ' selected' : '') + '>' + esc(a.name) + '</option>'; }).join(''); }

  /* ================= the page ================= */
  function view(r) {
    var s = state(r), may = A.remote, R = 'data-id="' + esc(r.id) + '"', n = r.height, arm = s.arm, sel = A.find(s.items, s.sel), used = s.items.reduce(function (t, x) { return t + x.h; }, 0), gap = 0, run = 0, draw = s.items.reduce(function (t, x) { return t + (x.w || 0); }, 0), nums = '', slots = '';
    for (var p = 0; p < n; p++) {
      var u = r.descending ? top(r) - p : r.start + p, free = !s.items.some(function (x) { return u >= x.u && u < x.u + x.h; });
      run = free ? run + 1 : 0; gap = Math.max(gap, run); nums = '<span>' + u + '</span>' + nums;
      if (free && may) slots = '<button type="button" class="slot" data-act="rk-slot" ' + R + ' data-key="' + u + '" style="--at:' + p + '" aria-label="Free, U' + u + '" aria-pressed="' + (s.target === u) + '"></button>' + slots;
    }
    var gear = s.items.map(function (x) {
      var f = look(x), rear = s.side === 'rear' && !/^(blank|shelf|cable|reserved)$/.test(f), t = (f === 'reserved' && !/^reserved/i.test(x.n) ? 'Reserved: ' : '') + name(x);
      return '<button type="button" class="gear face f-' + f + (rear ? ' f-rear' : '') + '" data-act="rk-gear" ' + R + ' data-key="' + x.id + '"' + (may ? ' draggable="true"' : '') + ' data-live="gear ' + esc(r.id) + ':' + x.id + '" data-is="' + floor(r, x.u, x.h) + '" style="--at:' + floor(r, x.u, x.h) + ';--h:' + x.h + '" aria-pressed="' + (s.sel === x.id) + '" aria-label="' + esc(t + ', ' + span(x.u, x.h)) + '"><span>' + esc(t) + '</span></button>';
    }).join('');
    var says = arm ? 'Pick a free unit for ' + (arm.move || arm.a ? arm.n : 'the ' + (arm.n === arm.n.toUpperCase() ? arm.n : arm.n.toLowerCase())) + ' (' + arm.h + 'U).' : s.target ? 'U' + s.target + ' picked. Choose what goes there.' : s.note || (!may ? 'What stands where.' : TOUCH.matches ? 'Pick a part, then a free unit.' : 'Drag equipment into the rack, or pick a part and then a unit.');
    var left = devices(r, s), pairs = function (l) { return '<dl class="pairs">' + l.map(function (x) { return '<div><dt>' + x[0] + '</dt><dd>' + esc(x[1]) + '</dd></div>'; }).join('') + '</dl>'; };
    var blank = [['role', 'role'], ['serial', 'serial number'], ['assetTag', 'asset tag'], ['maxWatts', 'power available']].filter(function (x) { return !r[x[0]]; }).map(function (x) { return x[1]; });
    var facts = [['Height', n + 'U'], ['Numbering', 'From U' + r.start + (r.descending ? ' at the top' : ' at the bottom')], ['Width', (r.width || 19) + ' in'], ['Power draw', draw + ' W' + (r.maxWatts ? ' of ' + r.maxWatts + ' W' : '')]].concat([['Role', r.role], ['Serial number', r.serial], ['Asset tag', r.assetTag]].filter(function (x) { return x[1]; }));
    /* What can go in, and under it the piece that is selected: beside the rack, or above and below it where there is no room. */
    var add = '<section class="bench__add"' + (may ? ' aria-label="Add equipment"><h2>Add equipment</h2>' : '>') + '<p class="bench__says" aria-live="polite">' + esc(says) + '</p>' + (!may ? '' : (left.length ? '<label class="field"><span>' + W('A device of this client') + '</span><select data-act="rk-device" ' + R + '><option value="">Choose a device…</option>' + options(left, arm && arm.a) + '</select></label>' : '') + '<div class="parts">' + PARTS.map(function (x, i) { return '<button type="button" class="partbtn" draggable="true" data-act="rk-part" ' + R + ' data-key="' + i + '" aria-pressed="' + !!(arm && arm.part === i) + '"><i class="face f-' + (x[0] || 'reserved') + '" aria-hidden="true"></i><span><b>' + x[1] + '</b><em>' + x[2] + 'U</em></span></button>'; }).join('') + '</div>') + '</section>';
    var piece = !sel ? '' : '<section class="bench__piece" aria-label="' + esc(name(sel)) + '"><div class="bench__name"><h2>' + esc(name(sel) || 'No name yet') + '</h2><button type="button" class="btn btn--ghost btn--icon" data-act="rk-close" ' + R + ' aria-label="Close">' + A.icon('x', 'icon--sm') + '</button></div>' + '<div class="nudge"><span>Position <strong>' + span(sel.u, sel.h) + '</strong></span>' + (may ? btn('Up', 'rk-up', R) + btn('Down', 'rk-down', R) : '') + '</div><div class="nudge"><span>Height <strong>' + sel.h + 'U</strong></span>' + (may ? '<button type="button" class="btn" data-act="rk-less" ' + R + ' aria-label="One unit shorter">−</button><button type="button" class="btn" data-act="rk-more" ' + R + ' aria-label="One unit taller">+</button>' : '') + '</div>' +
        (!may ? '' : (look(sel) === 'reserved' ? '' : '<label class="field"><span>Device in Atlas</span><select data-act="rk-asset" ' + R + '><option value="">None, only a name</option>' + options(devices(r, s, sel.id), sel.a) + '</select></label>') +
          (sel.a ? '' : '<label class="field"><span>' + (look(sel) === 'reserved' ? 'Reserved for' : 'Name') + '</span><input type="text" id="rk-name" data-act="rk-name" ' + R + ' maxlength="200" value="' + esc(sel.n) + '"></label>')) +
        (may && look(sel) !== 'reserved' ? '<label class="nudge"><span>Power draw in watts</span><input class="input" type="number" min="0" max="100000" id="rk-watts" data-act="rk-watts" ' + R + ' style="width:104px" value="' + (sel.w || '') + '"></label>' : '') +
        '<div class="btn-group">' + (sel.a && A.asset(sel.a) ? '<a class="btn" href="#/a/' + esc(sel.a) + '">Open record</a>' : '') + (may ? btn('Remove from rack', 'rk-out', R, '', 'btn--ghost btn--danger') : '') + '</div></section>';
    return (r.description ? '<p class="page-desc">' + esc(r.description) + '</p>' : '') + '<div class="bench"><section class="panel bench__main" aria-label="Rack"><div class="bench__in"><div class="bench__tools">' + add + piece + '</div><div class="bench__rack"><div class="bench__top"><div class="seg" role="group" aria-label="Side">' + [['front', 'Front'], ['rear', 'Rear']].map(function (x) { return '<button type="button" data-act="rk-side" ' + R + ' data-key="' + x[0] + '" aria-pressed="' + (s.side === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div></div>' +
      '<div class="turn"><div class="rack' + (may ? '' : ' rack--fixed') + '" data-rack="' + esc(r.id) + '" data-live="rack ' + esc(r.id) + '" data-is="' + s.side + '"><div class="rack__bay" style="--n:' + n + '"><div class="rack__rail" aria-hidden="true">' + nums + '</div><div class="rack__rail" aria-hidden="true">' + nums + '</div><div class="rack__in">' + slots + gear + '<div class="ghost" aria-hidden="true" hidden></div></div></div></div></div></div></div></section>' +
      '<div class="bench__side"><section class="panel">' + A.gauge(used / n, Math.round(used / n * 100) + '%', used + ' of ' + n + ' units used', 'rack:' + r.id) + '<p class="muted" style="margin-top:14px;text-align:center"><strong style="color:var(--text)">' + (n - used) + '</strong> units free, largest gap <strong style="color:var(--text)">' + gap + 'U</strong></p></section>' +
      '<section class="panel"><h2>Details</h2>' + pairs(facts) + (may && blank.length ? '<p class="muted small" style="margin-top:10px">Not filled in: ' + blank.join(', ') + '. <button type="button" class="linklike" style="min-height:0;padding:0;text-decoration:underline" data-act="mut-edit" data-kind="rack" ' + R + '>Add details</button></p>' : '') + '</section>' + (may ? A.filesGroup('rack', r.id) : '') + '</div></div>';
  }
  A.rackPage = function (c, r) {
    var s = state(r);
    return H.crumbs([[W('Clients'), '#/c'], [c.name, '#/c/' + c.id], ['Racks', '#/c/' + c.id + '/racks'], [r.name]]) + '<div class="titlebar">' + H.recordTitle('c:racks', 'Rack', r.name) + '<div class="btn-group">' +
      (A.remote ? '<button type="button" class="btn btn--primary" data-act="rk-save" data-id="' + esc(r.id) + '"' + (s.dirty ? '' : ' disabled') + '>Save layout</button>' + (s.dirty ? btn('Discard', 'rk-undo', 'data-id="' + esc(r.id) + '"') : H.serverBtn('New rack', 'mut-new', 'data-company="' + esc(c.id) + '" data-kind="rack"')) : '') + H.editButtons('rack', r.id) + '</div></div>' + view(r);
  };
  V.rack = function (id) {
    var r = A.find(A.db.racks, id); if (!r) return H.notFound('Rack'); var c = A.company(r.company);
    return { nav: 'c', title: r.name, html: H.shell(H.clientSidebar(c, 'racks'), A.rackPage(c, r)) };
  };

  /* ================= placing, moving, saving ================= */
  function changed(s, note) { s.dirty = true; s.note = note || ''; }
  /* Puts what is held on unit u, or says why it does not go there. */
  function put(r, s, u) {
    var m = s.arm; if (!m) return; var at = base(r, u, m.h);
    if (!fits(r, s, at, m.h, m.move)) { s.note = 'That needs ' + m.h + ' free units from U' + u + ' up.'; s.arm = m.move ? null : m; return; }
    var x = m.move ? A.find(s.items, m.move) : { id: next++, h: m.h, k: m.k, a: m.a || '', n: m.a ? '' : m.n, w: 0 };
    x.u = at; if (!m.move) s.items.push(x); s.arm = null; s.target = null; s.sel = x.id; changed(s, name(x) + (m.move ? ' moved to ' : ' added at ') + span(at, m.h) + '.');
  }
  function hold(r, s, m) { s.sel = null; s.note = ''; s.arm = m; if (s.target) { var u = s.target; s.target = null; put(r, s, u); } }
  function save(r, s) {
    var units = {}, bare = s.items.filter(function (x) { return !x.a && !x.n.trim(); })[0];
    if (bare) { s.sel = bare.id; s.note = 'Give ' + span(bare.u, bare.h) + ' a name first.'; A.render(); var f = D.getElementById('rk-name'); if (f) f.focus(); return; }
    s.items.forEach(function (x) { for (var i = 0; i < x.h; i++) { var e = units[x.u + i] = x.a ? { assetId: x.a } : { label: x.n.trim() }; e.base = x.u; if (x.k) e.kind = x.k; if (!i && x.w) e.watts = x.w; } });
    Api.try(Api.put('/api/racks/' + encodeURIComponent(r.id) + '/units', { units: units }), 'Layout saved').then(function (ok) { if (ok) { stale(r.id); A.loadRemote().then(function () { A.render(); }); } });
  }
  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    var r = /^rk-/.test(act) && A.find(A.db.racks, el.getAttribute('data-id')); if (!r) return click0 && click0(act, el, e);
    var s = state(r), k = el.getAttribute('data-key'), sel = A.find(s.items, s.sel), step = function (d) { if (sel && fits(r, s, sel.u + d, sel.h, sel.id)) { sel.u += d; changed(s); } }, grow = function (d) { if (sel && sel.h + d > 0 && fits(r, s, sel.u, sel.h + d, sel.id)) { sel.h += d; changed(s); } else if (sel && d > 0) s.note = 'There is no free unit above it.'; };
    switch (act) {
      case 'rk-side': s.side = k; break;
      case 'rk-slot': if (s.arm) put(r, s, +k); else { s.target = s.target === +k ? null : +k; s.sel = null; s.note = ''; } break;
      case 'rk-gear': s.sel = s.sel === +k ? null : +k; s.arm = null; s.target = null; s.note = ''; break;
      case 'rk-part': if (s.arm && s.arm.part === +k) { s.arm = null; break; } hold(r, s, { part: +k, k: PARTS[k][0], n: PARTS[k][1], h: PARTS[k][2] }); break;
      case 'rk-close': s.sel = null; break;
      case 'rk-up': step(r.descending ? -1 : 1); break;
      case 'rk-down': step(r.descending ? 1 : -1); break;
      case 'rk-more': grow(1); break;
      case 'rk-less': grow(-1); break;
      case 'rk-out': if (sel) { s.items = s.items.filter(function (x) { return x !== sel; }); s.sel = null; changed(s, name(sel) + ' removed.'); } break;
      case 'rk-undo': stale(r.id); break;
      case 'rk-save': save(r, s); return;
    }
    A.render();
    if (act === 'rk-close' && sel) { var g = D.querySelector('.gear[data-key="' + sel.id + '"]'); if (g) g.focus({ preventScroll: true }); }
    if (act === 'rk-gear' && s.sel) { var t = D.querySelector('.bench__tools'), p = t.querySelector('.bench__piece'); t.scrollTop = t.scrollHeight; if (getComputedStyle(p).position === 'static') p.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
  };
  /* The page is drawn anew after every step; the parts stay where they were scrolled to. */
  var at = null, before0 = A.beforeRender, after0 = A.afterRender;
  A.beforeRender = function () { if (before0) before0.apply(this, arguments); var t = D.querySelector('.bench__tools'), p = t && t.querySelector('.parts'); at = p && { of: location.hash, y: t.scrollTop, x: p.scrollLeft }; };
  A.afterRender = function () { if (after0) after0.apply(this, arguments); var t = at && at.of === location.hash && D.querySelector('.bench__tools'), p = t && t.querySelector('.parts'); if (p) { t.scrollTop = at.y; p.scrollLeft = at.x; } };
  var change0 = A.extraChange;
  A.extraChange = function (act, el) {
    var r = /^rk-/.test(act) && A.find(A.db.racks, el.getAttribute('data-id')); if (!r) return change0 && change0(act, el);
    var s = state(r), sel = A.find(s.items, s.sel), a = A.asset(el.value);
    if (act === 'rk-device') { if (a) hold(r, s, { a: a.id, k: '', n: a.name, h: 1 }); else s.arm = null; }
    else if (act === 'rk-asset' && sel) { if (!a && sel.a) sel.n = name(sel); if (!a && !sel.k) sel.k = look(sel); sel.a = a ? a.id : ''; changed(s); }
    A.render();
  };
  var input0 = A.extraInput;
  A.extraInput = function (act, el) {
    if (act !== 'rk-name' && act !== 'rk-watts') return input0 && input0(act, el);
    var r = A.find(A.db.racks, el.getAttribute('data-id')), s = state(r), sel = A.find(s.items, s.sel); if (!sel) return;
    if (act === 'rk-name') sel.n = el.value; else sel.w = Math.min(100000, Math.max(0, parseInt(el.value, 10) || 0));
    changed(s); A.render();
  };
  var unsaved0 = A.unsaved; A.unsaved = function () { return Object.keys(draft).some(function (k) { return draft[k].dirty; }) || !!(unsaved0 && unsaved0()); };
  var forget0 = A.forget; A.forget = function () { draft = {}; return forget0 && forget0.apply(this, arguments); };

  /* ================= dragging ================= */
  /* The page is not drawn anew while something is dragged: that would end the drag. Only the ghost moves. */
  var held = null, dropped = false;
  function rackOf(el) { return A.find(A.db.racks, el.getAttribute('data-id') || el.getAttribute('data-rack')); }
  function ghost(r, s, u) {
    var g = D.querySelector('.ghost'); if (!g) return; g.hidden = u == null || !s.arm; if (g.hidden) return;
    var at = base(r, u, s.arm.h), ok = fits(r, s, at, s.arm.h, s.arm.move), low = Math.min(floor(r, at, s.arm.h), r.height - s.arm.h);
    g.style.cssText = '--at:' + Math.max(0, low) + ';--h:' + s.arm.h; g.className = 'ghost' + (ok ? '' : ' ghost--no'); g.textContent = ok ? span(at, s.arm.h) : 'Does not fit';
  }
  /* The unit under the pointer, also above a piece that is there already. */
  function unitAt(r, e) { var b = D.querySelector('.rack__in').getBoundingClientRect(), p = Math.min(r.height - 1, Math.max(0, Math.floor((b.bottom - e.clientY) / (b.height / r.height)))); return r.descending ? top(r) - p : r.start + p; }
  D.addEventListener('dragstart', function (e) {
    var el = e.target.closest && e.target.closest('[data-act="rk-part"], [data-act="rk-gear"]'), r = el && rackOf(el); if (!r) return;
    var s = state(r), k = +el.getAttribute('data-key'), x = el.getAttribute('data-act') === 'rk-gear' && A.find(s.items, k);
    s.arm = x ? { move: x.id, n: name(x), h: x.h } : { part: k, k: PARTS[k][0], n: PARTS[k][1], h: PARTS[k][2] }; s.target = null; held = r; e.dataTransfer.setData('text/plain', s.arm.n); e.dataTransfer.effectAllowed = 'move';
  });
  D.addEventListener('dragover', function (e) { if (!held) return; var on = e.target.closest && e.target.closest('.rack__in'), s = state(held); if (on) { e.preventDefault(); ghost(held, s, unitAt(held, e)); } else ghost(held, s, null); });
  D.addEventListener('drop', function (e) { if (!held || !e.target.closest('.rack__in')) return; e.preventDefault(); put(held, state(held), unitAt(held, e)); });
  D.addEventListener('dragend', function () { if (!held) return; state(held).arm = null; held = null; dropped = true; A.render(); dropped = false; });
  D.addEventListener('mouseover', function (e) { var el = e.target.closest && e.target.closest('.rack__in'), r = el && rackOf(el.closest('.rack')); if (held || !r) return; var slot = e.target.closest('.slot'); ghost(r, state(r), slot ? +slot.getAttribute('data-key') : null); });
  D.addEventListener('keydown', function (e) { if (e.key !== 'Escape' || !D.querySelector('.rack')) return; var r = rackOf(D.querySelector('.rack')), s = r && draft[r.id]; if (s && (s.arm || s.target) && !D.getElementById('modal-form')) { s.arm = s.target = null; A.render(); } });

  /* ================= what moves (app-motion.js) ================= */
  var LIGHTS = /f-(server|switch|firewall|nas|ups)\b/;
  /* New equipment comes in from the front, clicks home, and its lights come on. What was in there already glides to its new unit. */
  A.live.gear = function (el, is, was, o) {
    if (!o.before['rack ' + o.key.slice(5).split(':')[0]]) return;
    if (A.calm()) { if (was === undefined) A.play(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 240 }, o.late); return; }
    if (was !== undefined && !dropped) {
      A.play(el, [{ transform: 'translateY(' + (is - was) * 24 + 'px)', zIndex: 4 }, { transform: 'none', zIndex: 4 }], { duration: Math.min(420, 170 + 9 * Math.abs(is - was)), easing: 'cubic-bezier(.3, 0, .2, 1)' }, o.late); return;
    }
    /* What was dragged is at the rack already, so it only has the last bit to go. */
    var far = 'perspective(900px) translate3d(0, 22px, ' + (dropped ? 90 : 210) + 'px)', home = 'perspective(900px) translate3d(0, 0, 0)', ms = dropped ? 420 : 620, lift = '0 30px 40px -10px rgba(0, 0, 0, .55)', edge = '0 0 0 2px rgba(255, 255, 255, .95)', rest = getComputedStyle(el).boxShadow;
    A.play(el, [
      { transform: far, opacity: dropped ? 1 : 0, boxShadow: lift, zIndex: 5, easing: 'cubic-bezier(.45, 0, .3, 1)' }, { opacity: 1, offset: 0.25 },
      { transform: home, boxShadow: edge, zIndex: 5, offset: 0.68, easing: 'ease-out' }, { transform: 'perspective(900px) translate3d(0, 0, -34px)', boxShadow: edge, zIndex: 5, offset: 0.78, easing: 'ease-out' }, { transform: home, opacity: 1, boxShadow: rest, zIndex: 5 }
    ], { duration: ms }, o.late);
    if (LIGHTS.test(el.className)) A.play(el, [{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 0.1, offset: 0.3 }, { opacity: 1, offset: 0.42 }, { opacity: 0.25, offset: 0.6 }, { opacity: 1 }], { duration: 640, delay: ms * 0.8, fill: 'backwards', pseudoElement: '::after' }, o.late);
  };
  /* And out the same way. */
  A.live.gear.gone = function (el) {
    var rack = el.closest('.rack'), id = rack && rack.getAttribute('data-rack'), now = [].filter.call(D.querySelectorAll('.rack'), function (x) { return x.getAttribute('data-rack') === id; })[0]; if (!now) return;
    el.inert = true; el.removeAttribute('data-live'); now.querySelector('.rack__in').appendChild(el);
    var out = function () { el.remove(); };
    el.animate(A.calm() ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: 'perspective(900px) translate3d(0, 0, 0)', zIndex: 5 }, { transform: 'perspective(900px) translate3d(0, 18px, 170px)', opacity: 0, zIndex: 5 }], { duration: 260, easing: 'cubic-bezier(.4, 0, .8, .5)' }).finished.then(out, out);
  };
  /* Front and Rear are two sides of one cabinet: it turns around, with the side of before on its back. */
  A.live.rack = function (el, is, was, o) {
    var old = o.old, stage = el.parentNode; if (was === undefined || !old || o.late > 900) return;
    old.inert = true; old.setAttribute('aria-hidden', 'true'); old.removeAttribute('data-live'); old.removeAttribute('data-rack'); old.classList.add('rack--away'); stage.appendChild(old);
    var clear = function () { [].forEach.call(stage.querySelectorAll('.rack--away, .turn__side'), function (x) { x.remove(); }); stage.classList.remove('is-turning'); };
    if (A.calm()) { A.play(old, [{ opacity: 1 }, { opacity: 0 }], { duration: 240, fill: 'forwards' }, o.late).finished.then(clear, clear); return; }
    stage.insertAdjacentHTML('beforeend', '<i class="turn__side"></i><i class="turn__side turn__side--right"></i>'); stage.classList.add('is-turning');
    /* Seen from the middle of the window, however tall the rack is. */
    var b = stage.getBoundingClientRect(), z = b.height / stage.offsetHeight || 1; stage.style.transformOrigin = '50% ' + Math.min(stage.offsetHeight, Math.max(0, (innerHeight / 2 - b.top) / z)) + 'px';
    var at = function (deg) { return 'perspective(2200px) translateZ(-70px) rotateY(' + deg + 'deg)'; };
    A.play(stage, [{ transform: at(is === 'rear' ? 180 : -180) }, { transform: at(0) }], { duration: 900, easing: 'cubic-bezier(.55, 0, .2, 1)' }, o.late).finished.then(clear, clear);
  };
})();
