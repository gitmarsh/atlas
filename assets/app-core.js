/* Core of the prototype: storage, helpers, icons, table component, modal, toast, search.
   Everything is client-side. Records live in localStorage under KEY; nothing is sent anywhere. */
(function () {
  'use strict';
  var KEY = 'docs-proto-v1';
  var SESSION = 'docs-proto-session';
  var App = window.App = {};

  /* ---------- storage ---------- */
  App.load = function () {
    var db = null;
    try { db = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { db = null; }
    if (!db || !db.companies) {
      db = JSON.parse(JSON.stringify(window.SEED || { instance: 'Atlas', user: { name: '' }, companies: [], layouts: [], assets: [], passwords: [], articles: [], processes: [], networks: [], racks: [], websites: [], photos: [], vault: [], flags: [], flagTypes: [], favorites: [], recents: [], relations: [], activity: [], integrations: [], expirations: [] }));
      db.prefs = { theme: '', cols: {}, collapsed: {}, visits: {}, hideEmpty: false, sidebarHidden: false, asideHidden: false };
    }
    App.db = db;
  };
  /* As chosen, otherwise like the computer. */
  App.dark = function () { if (App.skyTheme) return App.skyTheme === 'dark'; var t = App.db && App.db.prefs.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; };
  App.save = function () { try { localStorage.setItem(KEY, JSON.stringify(App.db)); } catch (e) {} };
  App.reset = function () { try { localStorage.removeItem(KEY); } catch (e) {} App.load(); };
  /* Loads the workspace from the server when one serves this page; otherwise the seed stays in use.
     Record edits go through Api.* (assets/api.js); App.save() only persists local preferences now. */
  App.loadRemote = function () {
    return Api.get('/api/workspace', { noRedirect: true }).then(function (ws) {
      var mine = App.db && App.db.prefs, same = App.db && App.db.user && App.db.user.id === ws.user.id; /* a change still on its way to the server counts */
      App.db = ws;
      if (same && mine) App.db.prefs = mine; else if (!ws.prefsSaved && mine && App.prefsOf && (App.prefsOf === ws.user.id || App.prefsOf === 'before')) App.db.prefs = Object.assign(App.db.prefs, mine); /* kept in this browser by an older version */
      App.prefsOf = ws.user.id;
      App.save = App.savePrefs;
      return true;
    }, function () { return false; });
  };
  var prefsLater = null;
  function sendPrefs(leaving) {
    clearTimeout(prefsLater); prefsLater = null; if (!App.signedIn() || !App.db.user || !App.db.user.id) return;
    fetch('/api/auth/prefs', { method: 'PUT', credentials: 'same-origin', keepalive: leaving === true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefs: App.db.prefs }) }).catch(function () {});
  }
  window.addEventListener('pagehide', function () { if (prefsLater) sendPrefs(true); });
  App.savePrefs = function () {
    clearTimeout(prefsLater); prefsLater = setTimeout(sendPrefs, 1500);
    try { localStorage.setItem(KEY, JSON.stringify({ prefs: App.db.prefs, of: App.db.user && App.db.user.id })); } catch (e) {} };
  App.signedIn = function () {
    try { var ok = sessionStorage.getItem(SESSION) === '1'; return ok || !!App._mem; } catch (e) { return !!App._mem; }
  };
  App.session = 0; /* counts sign-outs: what one person started does not show up for the next */
  App.setSignedIn = function (v) { App._mem = v; if (!v) { App.session++; App.dropCards(); } try { v ? sessionStorage.setItem(SESSION, '1') : sessionStorage.removeItem(SESSION); } catch (e) {} };

  /* ---------- helpers ---------- */
  var esc = App.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  /* Admin > General can call clients something else. Only the interface's own words go through here, never names. */
  App.words = function (s) {
    var g = App.remote && App.db && App.db.settings, one = g && g.singular, many = g && g.plural;
    if (!one || (one === 'Client' && many === 'Clients')) return s;
    return String(s).replace(/(^|[^\w\-="'\/.#])([Cc])lient(s?)(?![\w\-=])/g, function (all, before, c, more) { var w = more ? many : one; return before + (c === 'C' ? w : w.charAt(0).toLowerCase() + w.slice(1)); });
  };
  App.uid = function (p) { return (p || 'id') + '-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36); };
  App.now = function () { return new Date().toISOString(); };
  /* "2026-05-30" means that day here, not midnight UTC, which west of London is still the 29th. */
  function when(iso) { var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(iso); return m ? new Date(+m[1], m[2] - 1, +m[3]) : new Date(iso); }
  /* The same moment as a wall clock shows it in the time zone the person chose (Profile); without one, here. */
  var ZONES = {};
  function wall(d) {
    var z = App.db && (App.db.user && App.db.user.timezone || App.db.settings && App.db.settings.timeZone); if (!z || isNaN(d)) return d;
    try {
      var f = ZONES[z] || (ZONES[z] = new Intl.DateTimeFormat('en-US', { timeZone: z, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })), p = {};
      f.formatToParts(d).forEach(function (x) { p[x.type] = +x.value; });
      return new Date(p.year, p.month - 1, p.day, p.hour, p.minute);
    } catch (e) { return d; }
  }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  App.date = function (iso, withTime) {
    if (!iso) return '—';
    var d = when(iso);
    if (isNaN(d)) return esc(iso);
    if (String(iso).length > 10) d = wall(d);
    var s = d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
    if (withTime) {
      var h = d.getHours(), m = d.getMinutes();
      s += ' ' + ((h % 12) || 12) + ':' + (m < 10 ? '0' : '') + m + (h < 12 ? ' am' : ' pm');
    }
    return s;
  };
  App.ago = function (iso) {
    var s = (Date.now() - when(iso).getTime()) / 1000;
    if (isNaN(s)) return '';
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    var units = [[3600, 'hour'], [86400, 'day'], [2592000, 'month'], [31536000, 'year']];
    for (var i = units.length - 1; i >= 0; i--) {
      if (s >= units[i][0]) { var n = Math.floor(s / units[i][0]); return n + ' ' + units[i][1] + (n === 1 ? '' : 's') + ' ago'; }
    }
    return '';
  };
  App.daysUntil = function (iso) { var now = new Date(); return Math.round((when(iso).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86400000); };
  App.daysLabel = function (iso) { var n = App.daysUntil(iso), d = Math.abs(n) + (Math.abs(n) === 1 ? ' day' : ' days'); return n < 0 ? 'Overdue by ' + d : n === 0 ? 'Today' : 'in ' + d; };
  App.daysHtml = function (iso) { var n = App.daysUntil(iso); return '<span class="' + (n < 0 ? 'overdue' : n <= 30 ? 'soon' : 'muted') + '">' + App.daysLabel(iso) + '</span>'; };
  App.initials = function (name) { return String(name || '?').split(/\s+/).map(function (w) { return w.charAt(0); }).join('').slice(0, 2).toUpperCase(); };
  App.find = function (list, id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; };

  /* ---------- icons (one simple line-icon family, drawn for this prototype) ---------- */
  var I = {
    home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
    store: '<path d="M4 9l1-5h14l1 5"/><path d="M5 9v11h14V9"/><path d="M9 20v-6h6v6"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c3 3 3 15 0 18"/><path d="M12 3c-3 3-3 15 0 18"/>',
    book: '<path d="M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3z"/><path d="M5 17a3 3 0 013-3h11"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.5-4.5"/>',
    grid: '<rect x="4" y="4" width="7" height="7"/><rect x="13" y="4" width="7" height="7"/><rect x="4" y="13" width="7" height="7"/><rect x="13" y="13" width="7" height="7"/>',
    circle: '<circle cx="12" cy="12" r="8"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9"/><path d="M16 7l3 3"/>',
    check: '<path d="M5 12l5 5 9-10"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    heart: '<path d="M12 20s-7-4.5-7-10a4 4 0 017-2.5A4 4 0 0119 10c0 5.5-7 10-7 10z"/>',
    calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
    plug: '<path d="M9 3v5M15 3v5"/><path d="M6 8h12v3a6 6 0 01-12 0z"/><path d="M12 17v4"/>',
    send: '<path d="M21 3L10 14"/><path d="M21 3l-7 18-4-7-7-4z"/>',
    sparkle: '<path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5"/>',
    moon: '<path d="M20 14A8 8 0 0110 4a8 8 0 1010 10z"/>',
    flag: '<path d="M5 21V4"/><path d="M5 4h12l-2 4 2 4H5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    clip: '<path d="M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.4 3.4 0 0 1 4.8 4.8l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/>',
    chev: '<path d="M6 9l6 6 6-6"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    filter: '<path d="M4 5h16l-6 8v6l-4-2v-4z"/>',
    columns: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M10 4v16M15 4v16"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeoff: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><path d="M4 4l16 16"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5h10"/>',
    edit: '<path d="M4 20h4l11-11-4-4L4 16z"/><path d="M13 7l4 4"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 13v7H4V6h7"/>',
    print: '<path d="M7 8V4h10v4"/><path d="M7 17H4v-7h16v7h-3"/><path d="M7 14h10v6H7z"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    camera: '<path d="M4 8h4l2-3h4l2 3h4v11H4z"/><circle cx="12" cy="13" r="3"/>',
    network: '<rect x="9" y="3" width="6" height="5"/><rect x="3" y="16" width="6" height="5"/><rect x="15" y="16" width="6" height="5"/><path d="M12 8v4M6 16v-4h12v4"/>',
    rack: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M5 9h14M5 15h14M8 6h2M8 12h2M8 18h2"/>',
    tool: '<path d="M15 4a5 5 0 00-5 7l-7 7 3 3 7-7a5 5 0 007-5l-3 3-3-1-1-3z"/>',
    wrench: '<path d="M15 4a5 5 0 00-5 7l-7 7 3 3 7-7a5 5 0 007-5l-3 3-3-1-1-3z"/>',
    redo: '<path d="M20 5v6h-6"/><path d="M20 11a8 8 0 10-2 6"/>',
    signal: '<path d="M5 20v-3M10 20v-7M15 20V9M20 20V4"/>',
    laptop: '<rect x="5" y="5" width="14" height="10" rx="1"/><path d="M3 19h18"/>',
    file: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M9 13h6M9 17h6"/>',
    database: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3 3 7 3s7-1.3 7-3V6"/><path d="M5 12c0 1.7 3 3 7 3s7-1.3 7-3"/>',
    door: '<path d="M6 21V4h9v17M4 21h16"/><path d="M15 6l3 1v14M11 12h1"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 7 9-7"/>',
    folder: '<path d="M3 6h6l2 3h10v10H3z"/>',
    umbrella: '<path d="M3 12a9 9 0 0118 0z"/><path d="M12 12v7a2 2 0 01-4 0"/>',
    mobile: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
    hdd: '<rect x="3" y="13" width="18" height="7" rx="1"/><path d="M5 13l2-8h10l2 8M11 17h6"/>',
    phone: '<path d="M5 4h4l2 5-3 2a12 12 0 005 5l2-3 5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z"/>',
    video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3"/>',
    battery: '<rect x="3" y="8" width="16" height="9" rx="1"/><path d="M21 11v3M7 11v3M11 11v3"/>',
    cloud: '<path d="M7 18a4 4 0 010-8 6 6 0 0111-1 4.5 4.5 0 01-1 9z"/>',
    chart: '<path d="M4 20V4M4 20h16M8 16v-5M12 16V8M16 16v-8"/>',
    star: '<path d="M12 3l2.8 5.8 6.2.9-4.5 4.4 1 6.3L12 17.5 6.5 20.4l1-6.3L3 9.7l6.2-.9z"/>',
    sync: '<path d="M4 12a8 8 0 0114-5l2 2M20 4v5h-5"/><path d="M20 12a8 8 0 01-14 5l-2-2M4 20v-5h5"/>',
    alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/>',
    pause: '<circle cx="12" cy="12" r="9"/><path d="M10 9v6M14 9v6"/>',
    play: '<circle cx="12" cy="12" r="9"/><path d="M10 8l6 4-6 4z"/>',
    panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    grip: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0116 0"/>',
    logout: '<path d="M10 4H5v16h5"/><path d="M15 8l4 4-4 4M19 12H9"/>',
    keyboard: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10"/>',
    back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
    code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14"/>', sort: '<path d="M8 10l4-4 4 4M8 14l4 4 4-4"/>', up: '<path d="M7 14l5-5 5 5"/>', left: '<path d="M14 7l-5 5 5 5"/>', right: '<path d="M10 7l5 5-5 5"/>', first: '<path d="M12 7l-5 5 5 5M18 7l-5 5 5 5"/>', last: '<path d="M6 7l5 5-5 5M12 7l5 5-5 5"/>',
    download: '<path d="M12 4v11M7 11l5 5 5-5"/><path d="M4 20h16"/>', upload: '<path d="M12 16V5M7 9l5-5 5 5"/><path d="M4 20h16"/>', tag: '<path d="M4 4h8l8 8-8 8-8-8z"/><path d="M8.5 8.5h.01"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0113 0"/><path d="M16 5a3.5 3.5 0 010 6.5M18 14a6.5 6.5 0 013.5 6"/>', palette: '<path d="M12 3a9 9 0 100 18c1.5 0 2-1 1.6-2.2C13 17 14 16 15.5 16H18a3 3 0 003-3c0-5.5-4-10-9-10z"/><path d="M7.5 12h.01M10 7.5h.01M15 7.5h.01"/>'
  };
  /* Colour icons, one file each in assets/brand/icons/. `c:name` is any of them; these here can be chosen for a layout,
     which keeps the plain name. Two of the files were renamed since, and two look different in the dark. */
  App.colorIcons = 'active-directory-identity api-secrets applications backup cellular-backup cloud-accounts computer-assets contracts-slas databases door-access-systems email environment-sensors file-sharing firewalls hyper-visor insurance-policies isp-wan-circuits lan licenses locations mobile-devices nas network-devices people phone-systems-voip printing requests-for-change security security-cameras special-role-devices switches ups-pdu vendors virtual-machines voip-phones wireless'.split(' ');
  var RENAMED = { 'environment-sensors': 'sensors', 'hyper-visor': 'hypervisor' }, IN_DARK = { processes: 1, 'process-completion': 1 };
  var icon = App.icon = function (name, cls) {
    var file = /^c:/.test(name) ? name.slice(2) : App.colorIcons.indexOf(name) >= 0 ? RENAMED[name] || name : '';
    if (file) return '<img class="icon icon--color ' + (cls || '') + '" src="assets/brand/icons/' + file + (IN_DARK[file] && App.dark() ? '-dark' : '') + '.svg" alt="">';
    return '<svg class="icon ' + (cls || '') + '" viewBox="0 0 24 24" aria-hidden="true">' + (I[name] || I.circle) + '</svg>';
  };

  /* ---------- record lookups ---------- */
  App.company = function (id) { return App.find(App.db.companies, id); };
  /* Password access of the signed-in user; the server enforces it, this only decides what the page offers. */
  App.canUsePasswords = function (cid) { var a = App.db.passwordAccess; return !App.remote || a === 'all' || (a || []).indexOf(cid) >= 0; };
  App.isAdmin = function () { return !App.remote || App.db.user.role === 'admin'; };
  /* One record of a layout: "Firewall" for "Firewalls". An administrator can set it; this is the guess without. */
  App.singular = function (l) {
    if (l.singular) return l.singular;
    if (/ [\/&] /.test(l.name)) return l.name.split(/ [\/&] /).map(function (x) { return App.singular({ name: x }); }).join(/&/.test(l.name) ? ' or ' : ' / ');
    var one = function (w) { return /^people$/i.test(w) ? 'Person' : /(ss|us|is|\b(atl|canv|g|n)as)$/i.test(w) || w === w.toUpperCase() || w.length < 4 ? w : /ies$/i.test(w) ? w.replace(/ies$/i, 'y') : /(ch|sh|x|ss)es$/i.test(w) ? w.replace(/es$/i, '') : w.replace(/s$/i, ''); };
    return / for /.test(l.name) ? l.name.replace(/^\S+/, one) : l.name.replace(/\S+$/, one);
  };
  App.layout = function (id) { return App.find(App.db.layouts, id); };
  App.asset = function (id) { return App.find(App.db.assets, id); };
  App.flagType = function (id) { return App.find(App.db.flagTypes, id) || { name: id, color: 'blue' }; };
  var COLL = { company: 'companies', asset: 'assets', password: 'passwords', article: 'articles', process: 'processes', website: 'websites', network: 'networks', rack: 'racks', script: 'scripts', ai: 'ai' };
  App.info = function (type, id) {
    var list = App.db[COLL[type]]; if (!list) return null;
    var r = App.find(list, id); if (!r) return null;
    var cid = type === 'company' ? r.id : r.company, c = cid ? App.company(cid) : null;
    var o = { type: type, id: id, rec: r, name: r.name, company: c, companyName: c && type !== 'company' ? c.name : '' };
    if (type === 'company') { o.icon = 'store'; o.href = '#/c/' + id; }
    else if (type === 'asset') { var l = App.layout(r.layout); o.icon = l ? l.icon : 'circle'; o.href = '#/a/' + id; o.kind = l ? l.name : 'Asset'; }
    else if (type === 'password') { o.icon = 'c:passwords'; o.href = '#/passwords/' + id; }
    else if (type === 'article') { o.icon = 'c:knowledge-base'; o.href = '#/kba/' + id; }
    else if (type === 'process') { o.icon = 'c:processes'; o.href = '#/processes/' + id; }
    else if (type === 'website') { o.icon = 'c:websites'; o.href = '#/websites/' + id; }
    else if (type === 'network') { o.icon = 'c:networks'; o.href = '#/networks/' + id; o.name = r.name || r.cidr; o.kind = r.cidr; }
    else if (type === 'rack') { o.icon = 'c:racks'; o.href = '#/racks/' + id; }
    else if (type === 'script') { o.icon = 'c:scripts'; o.href = '#/scripts/' + id; if (!c) o.companyName = 'Script library'; }
    else if (type === 'ai') { o.icon = App.aiIcon(r); o.kind = App.aiKind(r); o.href = '#/ai/' + id; if (!c) o.companyName = 'AI library'; }
    return o;
  };
  App.flagsFor = function (type, id) { return App.db.flags.filter(function (f) { return f.type === type && f.record === id; }); };
  App.isFav = function (type, id) { return App.db.favorites.some(function (f) { return f.type === type && f.id === id; }); };
  App.toggleFav = function (type, id) {
    var db = App.db, was = App.isFav(type, id);
    db.favorites = db.favorites.filter(function (f) { return !(f.type === type && f.id === id); });
    if (!was) db.favorites.unshift({ type: type, id: id });
    App.save(); return !was;
  };
  App.visit = function (type, id) {
    var db = App.db, k = type + ':' + id;
    db.recents = db.recents.filter(function (r) { return !(r.type === type && r.id === id); });
    db.recents.unshift({ type: type, id: id });
    db.recents = db.recents.slice(0, 10);
    db.prefs.visits[k] = (db.prefs.visits[k] || 0) + 1;
    App.save();
  };
  App.log = function (action, title, ref) {
    var e = { who: App.db.user.name, title: title, action: action, at: App.now() };
    if (ref) { e.type = ref.type; e.id = ref.id; e.company = ref.company; }
    App.db.activity.unshift(e); App.db.activity = App.db.activity.slice(0, 60); App.save();
  };
  /* remove a record and anything pointing at it */
  App.removeRecord = function (type, id) {
    var db = App.db, same = function (x) { return !(x.type === type && (x.id === id || x.record === id)); };
    db[COLL[type]] = db[COLL[type]].filter(function (r) { return r.id !== id; });
    db.flags = db.flags.filter(same); db.favorites = db.favorites.filter(same); db.recents = db.recents.filter(same);
    if (type === 'asset') db.expirations = db.expirations.filter(function (e) { return e.asset !== id; });
    App.save();
  };

  /* ---------- small UI pieces ---------- */
  App.flagPills = function (flags) {
    return flags.map(function (f) { var t = App.flagType(f.flag); return '<span class="pill"><span class="dot dot--' + t.color + '"></span>' + esc(t.name) + '</span>'; }).join(' ');
  };
  App.rowList = function (items, emptyText) {
    if (!items.length) return '<div class="empty empty--slim"><p>' + esc(emptyText) + '</p></div>';
    return '<ul class="rows">' + items.map(function (it) {
      var lead = it.lead || icon(it.icon || 'circle');
      var inner = lead + '<span class="grow"><span class="t">' + esc(it.title) + '</span>' + (it.subHtml || it.sub ? '<span class="s">' + (it.subHtml || esc(it.sub)) + '</span>' : '') + '</span>';
      return '<li>' + (it.href ? '<a href="' + it.href + '">' + inner + '</a>' : '<div>' + inner + '</div>') + '</li>';
    }).join('') + '</ul>';
  };
  App.block = function (ic, title, body, foot, cls) {
    return '<section class="block ' + (cls || '') + '"><header class="block__head">' + icon(ic) + '<h2>' + esc(title) + '</h2></header>' +
      '<div class="block__body">' + body + '</div>' + (foot ? '<footer class="block__foot">' + foot + '</footer>' : '') + '</section>';
  };
  /* The arch of the logo as a gauge; the ball stands at `part` (0 to 1). With a `key` the ball rolls when the figure changes
     (app-motion.js); `lap`: reaching 100 % is something to celebrate, so it runs once round. */
  var gauges = 0;
  App.gaugeAt = function (p) { return { x: 110 - 88 * Math.cos(Math.PI * p), y: 112 - 88 * Math.sin(Math.PI * p) }; };
  App.gauge = function (part, big, small, key, lap) {
    var p = Math.max(0, Math.min(1, part || 0)), id = 'gauge-' + ++gauges, arc = '<path d="M22 112A88 88 0 0 1 198 112"', at = App.gaugeAt(p);
    return '<div class="gauge"' + (key ? ' data-live="gauge ' + esc(key) + '" data-is="' + p + '"' : '') + (lap ? ' data-lap' : '') + '><svg role="img" aria-label="' + esc(big + ', ' + small) + '" viewBox="0 0 220 126"><defs><linearGradient id="' + id + 'm"><stop offset="0" class="m1"/><stop offset=".35" class="m2"/><stop offset="1" class="m3"/></linearGradient><radialGradient id="' + id + 'b" cx=".36" cy=".3" r=".8"><stop offset="0" stop-color="#e4f6ff"/><stop offset=".4" stop-color="#6cbbe6"/><stop offset="1" stop-color="#174f82"/></radialGradient></defs>' +
      arc + ' class="gauge__edge" stroke-width="19" stroke-linecap="round"/>' + arc + ' stroke="url(#' + id + 'm)" stroke-width="17" stroke-linecap="round"/>' + arc + ' class="gauge__fill" pathLength="100" stroke-width="9" stroke-dasharray="' + (p * 100).toFixed(1) + ' 200"/>' + arc + ' class="gauge__light" pathLength="100" stroke-width="13" stroke-dasharray="0 200"/>' +
      '<g class="gauge__ball" transform="translate(' + at.x.toFixed(1) + ' ' + at.y.toFixed(1) + ')"><circle r="12" fill="url(#' + id + 'b)" stroke="#174f82"/></g></svg><div class="gauge__say" aria-hidden="true"><strong>' + esc(big) + '</strong>' + esc(small) + '</div></div>';
  };
  /* The same arch, small, before a figure in a table or a list. It stands still. */
  App.arc = function (part) {
    var p = Math.max(0, Math.min(1, part || 0)), at = App.gaugeAt(p), arc = '<path d="M22 112A88 88 0 0 1 198 112" pathLength="100"';
    return '<svg class="arc" viewBox="0 0 220 134" aria-hidden="true">' + arc + ' class="arc__metal"/>' + (p ? arc + ' class="arc__fill" stroke-dasharray="' + (p * 100).toFixed(1) + ' 200"/>' : '') + '<circle cx="' + at.x.toFixed(1) + '" cy="' + at.y.toFixed(1) + '" r="21"/></svg>';
  };
  App.arcText = function (part, text) { return '<span class="arced">' + App.arc(part) + esc(text) + '</span>'; };
  App.avatar = function (name, cls) { return '<span class="avatar ' + (cls || '') + '" aria-hidden="true">' + esc(App.initials(name)) + '</span>'; };
  App.menu = function (id, triggerHtml, triggerAttrs, bodyHtml, left) {
    return '<div class="menu-wrap"><button type="button" ' + triggerAttrs + ' data-menu="' + id + '" aria-expanded="false">' + triggerHtml + '</button>' +
      '<div class="menu ' + (left ? 'menu--left' : '') + '" id="menu-' + id + '" hidden>' + bodyHtml + '</div></div>';
  };

  /* ---------- toast ---------- */
  var toastTimer;
  /* `opts`: true for a failure, which stays until it is dismissed; or {undo: function} for something that can be taken back. */
  var undo = null, toastAt = 0;
  App.toast = function (msg, opts) { /* {undo, label}: what the button says, if not Undo */
    var el = document.getElementById('toast'), failed = opts === true; undo = opts && opts.undo || null;
    el.className = 'toast' + (failed ? ' toast--bad' : ''); el.setAttribute('role', failed ? 'alert' : 'status');
    el.innerHTML = (failed ? icon('alert', 'icon--sm') : '') + '<span>' + esc(msg) + '</span>' + (undo ? '<button type="button" data-act="toast-undo">' + esc(opts.label || 'Undo') + '</button>' : '') + (failed ? '<button type="button" data-act="toast-close" aria-label="Dismiss">' + icon('x', 'icon--sm') + '</button>' : '');
    el.hidden = true; void el.offsetWidth; el.hidden = false; toastAt = Date.now(); App.placeToast();
    clearTimeout(toastTimer); if (!failed) toastTimer = setTimeout(App.hideToast, undo ? 8000 : 3400);
  };
  /* Above the bar with the bulk actions, wherever that is, above the assistant's question, and beside the cards, or above them on a phone. */
  App.placeToast = function () {
    var el = document.getElementById('toast'), ask = document.querySelector('.aide[data-open] .aide__ask, .aide[data-bar] .aide__ask'), r = ask && ask.getBoundingClientRect(), under = r && r.left < innerWidth / 2 && r.right > innerWidth / 2 && r.bottom > innerHeight - 100;
    var bar = document.querySelector('.bulkbar') || (under ? ask : null), z = parseFloat(getComputedStyle(document.body).zoom) || 1;
    el.style.bottom = bar && !el.hidden ? Math.max(24, (innerHeight - bar.getBoundingClientRect().top) / z + 12) + 'px' : '';
    el.style.left = '';
    var c = cards && !el.hidden && cards.firstChild && cards.getBoundingClientRect(), t = c && el.getBoundingClientRect();
    if (!c || c.left >= t.right || c.top >= t.bottom) return;
    if (c.left > t.width + 48) el.style.left = c.left / 2 / z + 'px'; else el.style.bottom = (innerHeight - c.top) / z + 12 + 'px';
  };
  App.leaveToast = function () { var el = document.getElementById('toast'); if (el.classList.contains('toast--bad') && Date.now() - toastAt > 1000) App.hideToast(); };
  App.hideToast = function () { document.getElementById('toast').hidden = true; undo = null; };
  /* ---------- cards: work that goes on for a while, and how it ended ---------- */
  /* One card per `id`; the next call with the same id changes it in place.
     o: { state: 'busy' | 'ok' | 'warn' | 'bad', logo, title, lines: [text], steps: { done, of }, actions: [[label, function]], stay }.
     A busy or failed card stays. The others leave after a while, but not under the pointer or with the focus in them.
     A busy card that was dismissed comes back only with the result, or when the same work begins anew (`begin`). */
  var cards = null, dismissed = {};
  function clock(ms) { var s = Math.floor(ms / 1000); return Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2); }
  App.card = function (id, o) {
    if (o.state !== 'busy' || o.begin) delete dismissed[id]; else if (dismissed[id]) return;
    if (!cards) { cards = document.createElement('section'); cards.id = 'cards'; cards.className = 'cards'; cards.setAttribute('aria-label', 'Notifications'); document.body.appendChild(cards); }
    var el = [].filter.call(cards.children, function (x) { return x.cardId === id; })[0], had = el && el.contains(document.activeElement), steps = '';
    if (!el) { el = document.createElement('div'); el.cardId = id; el.since = Date.now(); cards.appendChild(el); }
    else if (o.state === 'busy' && el.state !== 'busy') el.since = Date.now();
    clearInterval(el.timer); el.state = o.state; el.className = 'toastcard toastcard--' + o.state; el.setAttribute('role', o.state === 'bad' ? 'alert' : 'status');
    if (o.steps) for (var n = 0; n < o.steps.of; n++) steps += '<i class="' + (n < o.steps.done ? 'is-done' : n === o.steps.done ? 'is-now' : '') + '"></i>';
    el.innerHTML = '<span class="toastcard__logo">' + (o.logo || '') + '<span class="toastcard__mark">' + (o.state === 'busy' ? '' : '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="' + (o.state === 'ok' ? 'M5 12l5 5 9-10' : 'M12 4v9M12 19h.01') + '"/></svg>') + '</span></span>' +
      '<div class="toastcard__text"><strong>' + esc(o.title) + '</strong>' + (o.lines || []).map(function (l) { return '<p>' + esc(l) + '</p>'; }).join('') +
      ((o.actions || []).length ? '<div class="toastcard__acts">' + o.actions.map(function (a) { return '<button type="button" class="btn">' + esc(a[0]) + '</button>'; }).join('') + '</div>' : '') + '</div>' +
      (o.state === 'busy' ? '<time class="toastcard__time" aria-hidden="true">' + clock(Date.now() - el.since) + '</time>' : '') +
      '<button type="button" class="toastcard__x" aria-label="Dismiss" title="Dismiss">' + icon('x', 'icon--sm') + '</button>' + (steps ? '<span class="toastcard__steps" aria-hidden="true">' + steps + '</span>' : '');
    var leave = el.leave = function () { clearInterval(el.timer); el.remove(); App.placeToast(); };
    el.querySelector('.toastcard__x').onclick = function () { if (o.state === 'busy') dismissed[id] = 1; leave(); };
    [].forEach.call(el.querySelectorAll('.toastcard__acts .btn'), function (b, i) { b.onclick = function () { if (App.modalDirty()) return App.leaveModal(); /* asks first; the card waits */ leave(); o.actions[i][1](); }; });
    if (had) el.querySelector('.toastcard__x').focus();
    if (o.state === 'busy') el.timer = setInterval(function () { el.querySelector('.toastcard__time').textContent = clock(Date.now() - el.since); }, 1000);
    else if (o.state !== 'bad' && !o.stay) { var left = o.state === 'ok' && !(o.actions || []).length ? 7 : 14; el.timer = setInterval(function () { if (!document.hidden && !el.matches(':hover, :focus-within') && --left <= 0) leave(); }, 1000); }
    /* No room for all of them: the oldest that is over makes way. */
    for (var old; cards.getBoundingClientRect().top < 60 && (old = [].filter.call(cards.children, function (x) { return x !== el && x.state !== 'busy'; })[0]);) old.leave();
    App.placeToast();
  };
  App.dropCards = function () { dismissed = {}; if (cards) { [].forEach.call(cards.children, function (x) { clearInterval(x.timer); }); cards.innerHTML = ''; } };
  /* A newer Atlas is there: offered at once, and loaded with the next page when nothing is open or half done. */
  App.updated = function () { App.toast('Atlas was updated', { undo: function () { location.reload(); }, label: 'Reload' }); };
  App.loadUpdate = function () { if (!Api.outdated || Api.active || App.unsaved && App.unsaved() || document.getElementById('modal-root').firstChild || !App.signedIn()) return false; location.reload(); return true; };
  App.undoToast = function () { var f = undo; App.hideToast(); if (f) f(); };
  App.demo = function (what) { App.toast('Demo only: ' + what + ' needs the real server and is not part of this prototype.'); };

  /* Every change draws the page anew. This finds the control again that had the focus: same kind, same data, same place among its likes. */
  function sign(el) {
    var a = [], d = el.attributes; for (var i = 0; i < d.length; i++) if (/^(id|href|name|type|for)$|^data-/.test(d[i].name)) a.push(d[i].name + '=' + d[i].value);
    return a.length ? a.sort().join('|') : (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 60);
  }
  function likes(tag, sig) { return [].filter.call(document.getElementById('app').getElementsByTagName(tag), function (x) { return sign(x) === sig; }); }
  App.focusKey = function (el) { if (!el || !el.closest || !el.closest('#app')) return null; var s = sign(el); return { tag: el.tagName, sig: s, at: likes(el.tagName, s).indexOf(el) }; };
  App.refocus = function (key) { var l = key ? likes(key.tag, key.sig) : [], el = l[key && key.at] || l[0]; if (el) el.focus({ preventScroll: true }); return !!el; };

  /* The address other people open Atlas with, for links that leave it. */
  App.address = function () { return String(App.db.settings && App.db.settings.publicUrl || location.origin).replace(/\/+$/, ''); };
  /* Under a link for somebody else, while nobody has said which address that is. */
  App.addressNote = function () { return App.db.settings.publicUrl ? '' : '<p class="note">The link starts with ' + esc(location.origin) + ', the address you use yourself. Whoever gets it must be able to open that too.' + (App.isAdmin() ? ' Another one can be set in <a href="#/admin/general">General Settings</a>.' : '') + '</p>'; };
  /* An address the way it stands on a letter: street and suite, then city, state and postal code, then the country. */
  App.addressLines = function (c) {
    var parts = function (s) { return String(s || '').split(/\s*\n\s*/).map(function (x) { return x.trim().replace(/,$/, ''); }).filter(Boolean); };
    return [parts(c.address).concat(parts(c.address2)), parts([c.city, [c.state, c.zip].filter(Boolean).join(' ')].filter(Boolean).join('\n')), parts(c.country)].filter(function (l) { return l.length; });
  };

  /* ---------- modal ---------- */
  var modalCb = null, lastFocus = null, lastKey = null, before = '', start = {};
  function answers(form) {
    var data = {}, els = form.elements;
    for (var i = 0; i < els.length; i++) {
      var el = els[i]; if (!el.name) continue;
      if (el.type === 'checkbox') data[el.name] = el.checked; else if (el.type !== 'radio' || el.checked) data[el.name] = el.value;
    }
    return data;
  }
  /* What the open form said before anybody typed, and what of `now` differs from it. A form sends only that: what somebody
     else changed in the meantime in the other fields stays. Without `was` everything counts as changed. */
  App.formStart = function () { return start; };
  App.changes = function (now, was) { var out = {}; Object.keys(now).forEach(function (k) { if (!was || JSON.stringify(now[k]) !== JSON.stringify(was[k])) out[k] = now[k]; }); return out; };
  App.none = function (o) { return !Object.keys(o).length; };
  function entered(form) { return [].map.call(form.elements, function (x) { return x.type === 'checkbox' || x.type === 'radio' ? x.checked : x.type === 'file' ? x.files.length : x.value; }).join('\u0001'); }
  function lock(on) { ['app', 'aide'].forEach(function (id) { var el = document.getElementById(id); if (el) el.inert = on; }); }
  App.modal = function (opts) {
    var root = document.getElementById('modal-root');
    modalCb = opts.onSubmit || null; App.modalExtra = opts.extra ? opts.extra.run : null;
    if (!root.firstChild) { lastFocus = document.activeElement; lastKey = App.focusKey(lastFocus); }
    lock(true); /* the page behind a dialog is out of reach, for the keyboard too */
    root.innerHTML = '<div class="modal-back" data-act="modal-back"><form class="modal' + (opts.wide ? ' modal--wide' : '') + '"' + (opts.guard ? ' data-guard' : '') + ' id="modal-form" role="dialog" aria-modal="true" aria-label="' + esc(opts.title) + '">' +
      '<header class="modal__head"><h2>' + esc(opts.title) + '</h2><button type="button" class="btn btn--ghost btn--icon" data-act="modal-close" aria-label="Close">' + icon('x') + '</button></header>' +
      '<div class="modal__body">' + opts.body + '</div>' +
      '<footer class="modal__foot">' + (opts.extra ? '<button type="button" class="btn" data-act="modal-extra" style="margin-right:auto">' + esc(opts.extra.label) + '</button>' : '') + '<button type="button" class="btn" data-act="modal-close">' + esc(opts.cancel || 'Cancel') + '</button>' +
      (opts.again && App.remote ? App.againButton : '') + (opts.onSubmit ? '<button type="submit" class="btn ' + (opts.danger ? 'btn--danger' : 'btn--primary') + '">' + esc(opts.submit || 'Save') + '</button>' : '') + '</footer></form></div>';
    /* A long form uses the width of the window: two columns from five fields on, three from thirteen on. */
    var many = root.querySelectorAll('.modal__body > .field').length;
    if (many > 4 || opts.cols) root.firstChild.firstChild.classList.add('modal--form', many > 12 ? 'modal--form3' : 'modal--form2');
    /* In a dialog that deletes, a stray Enter does nothing: Cancel has the focus. */
    var first = root.querySelector('[autofocus]') || (opts.danger && !root.querySelector('.modal__body input') ? root.querySelector('.modal__foot [data-act="modal-close"]') : root.querySelector('input:not([type=hidden]), select, textarea, button[type=submit]'));
    if (first) first.focus();
    before = entered(root.firstChild.firstChild); start = answers(root.firstChild.firstChild);
  };
  App.modalDirty = function () { var f = document.getElementById('modal-form'); return !!f && !!modalCb && (entered(f) !== before || App.editorsDirty()); };
  /* Closing by Escape, Cancel or a click beside it: asks first when something was entered. */
  App.leaveModal = function () {
    var f = document.getElementById('modal-form'); if (!f) return;
    if (!App.modalDirty()) return App.closeModal();
    var foot = f.querySelector('.modal__foot'), ask = f.querySelector('.modal__ask');
    if (!ask) { foot.insertAdjacentHTML('beforebegin', '<footer class="modal__foot modal__ask" role="alert"><span class="grow">Discard what you entered?</span><button type="button" class="btn" data-act="modal-keep">Keep editing</button><button type="button" class="btn btn--danger" data-act="modal-drop">Discard</button></footer>'); foot.hidden = true; ask = f.querySelector('.modal__ask'); }
    ask.querySelector('button').focus();
  };
  App.keepModal = function () { var f = document.getElementById('modal-form'), ask = f && f.querySelector('.modal__ask'); if (!ask) return; ask.remove(); f.querySelector('.modal__foot').hidden = false; (f.querySelector('input:not([type=hidden]), select, textarea') || f).focus(); };
  App.closeModal = function () {
    document.getElementById('modal-root').innerHTML = ''; modalCb = null; lock(false);
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus(); else App.refocus(lastKey);
    lastFocus = lastKey = null;
  };
  App.submitModal = function (form) {
    var data = answers(form), els = form.elements, cb = modalCb; if (!cb || form.dataset.busy) return;
    var blank = [].filter.call(els, function (x) { return x.required && x.type !== 'checkbox' && x.type !== 'file' && !x.value.trim(); })[0];
    if (blank) { var d = {}, l = blank.closest('.field'); d[blank.name] = 'Enter ' + (l && l.querySelector('span') ? 'the ' + l.querySelector('span').textContent.trim().toLowerCase() : 'something'); App.showErrors({ details: d }); return; }
    if (cb(data) !== false) { App.closeModal(); App.render(); return; }
    /* While the server works the button says so and a second click does nothing. */
    if (window.Api && Api.active) {
      var both = form.querySelectorAll('.modal__foot [type=submit], .modal__foot [data-again], .modal__foot [data-act=modal-extra]'), b = App.wantsMore && App.wantsMore() && form.querySelector('[data-again]') || form.querySelector('.modal__foot [type=submit]'), text = b && b.textContent;
      form.dataset.busy = '1'; [].forEach.call(both, function (x) { x.disabled = true; }); if (b) b.textContent = 'Saving…';
      Api.whenIdle(function () { delete form.dataset.busy; [].forEach.call(both, function (x) { x.disabled = false; }); if (b) b.textContent = text; });
    }
  };
  /* What the server refused, next to the field it is about; what belongs to no field on top of the dialog. */
  App.showErrors = function (e) {
    var form = document.getElementById('modal-form'); if (!form) return false;
    App.clearErrors(form);
    var d = e.details || {}, first = null, rest = [];
    Object.keys(d).forEach(function (k) {
      var el = form.elements[k]; if (!el || !el.tagName || el.type === 'hidden' || el.type === 'checkbox') { rest.push(d[k]); return; }
      el.setAttribute('aria-invalid', 'true'); el.setAttribute('aria-describedby', 'err-' + k); first = first || el;
      (el.closest('.field') || el).insertAdjacentHTML(el.closest('.field') ? 'beforeend' : 'afterend', '<p class="field__error" id="err-' + esc(k) + '">' + esc(d[k]) + '</p>');
    });
    if (!first && !rest.length) rest.push(e.message || 'Request failed');
    if (rest.length) { form.querySelector('.modal__body').insertAdjacentHTML('afterbegin', '<p class="form-alert" role="alert">' + rest.map(esc).join('<br>') + '</p>'); if (!first) form.querySelector('.form-alert').scrollIntoView({ block: 'nearest' }); }
    if (first) first.focus();
    return true;
  };
  App.clearErrors = function (scope) {
    [].forEach.call(scope.querySelectorAll('.field__error, .form-alert'), function (x) { x.remove(); });
    [].forEach.call(scope.querySelectorAll('[aria-invalid]'), function (x) { x.removeAttribute('aria-invalid'); x.removeAttribute('aria-describedby'); });
  };
  App.field = function (label, name, value, o) {
    o = o || {};
    var v = esc(value == null ? '' : value), req = o.required ? ' required' : '';
    var ctl = o.type === 'textarea' ? '<textarea name="' + name + '"' + req + '>' + v + '</textarea>'
      : o.type === 'select' ? '<select name="' + name + '">' + o.options.map(function (op) { return '<option value="' + esc(op[0]) + '"' + (op[0] === value ? ' selected' : '') + '>' + esc(op[1]) + '</option>'; }).join('') + '</select>'
      : '<input type="text" name="' + name + '" value="' + v + '"' + req + '>';
    return '<label class="field"><span>' + esc(label) + '</span>' + ctl + '</label>';
  };
  App.confirm = function (title, text, label, fn) {
    App.modal({ title: title, body: '<p>' + esc(text) + '</p>', submit: label, danger: true, onSubmit: function () { fn(); } });
  };

  /* ---------- data table ----------
     cfg: { id, rows, columns:[{key,label,get,html,sort,hide,clip}], rowId, filters:[{key,label,get}], alpha, bulk:[{label,act}], empty, search, phone, below }
     `phone`: the columns that stay on a phone, under the first one; a column with `tell` says its name there. `below`: the
     buttons of a row are too wide to stand beside it on a phone.
     State (query, sort, selection, filters) is kept per table id for the session; hidden columns are saved. */
  var TS = App.tableState = {};
  App.tstate = function (id) { return TS[id] || (TS[id] = { q: '', sort: null, dir: 1, sel: {}, filters: {}, alpha: '', open: false }); };
  /* What is gone or was dealt with is no longer ticked, in any table. */
  App.untick = function (ids) { Object.keys(TS).forEach(function (t) { ids.forEach(function (id) { delete TS[t].sel[id]; }); }); };
  App.pager = function (page, pages, T, size, sizes) {
    var go = function (to, text, label, off) { return '<button type="button" data-act="t-goto"' + T + ' data-key="' + to + '"' + (label ? ' aria-label="' + label + '"' : '') + (off ? ' disabled' : '') + (to === page && !label ? ' aria-current="page"' : '') + '>' + text + '</button>'; };
    var first = Math.max(0, Math.min(page - 2, pages - 5)), h = '';
    if (pages > 1) {
      h += go(0, icon('first', 'icon--sm'), 'First page', !page) + go(page - 1, icon('left', 'icon--sm'), 'Previous page', !page);
      for (var i = first; i < Math.min(pages, first + 5); i++) h += go(i, i + 1);
      h += go(page + 1, icon('right', 'icon--sm'), 'Next page', page >= pages - 1) + go(pages - 1, icon('last', 'icon--sm'), 'Last page', page >= pages - 1);
    }
    return h + '<label>View: <select class="input" data-act="t-size"' + T + '>' + sizes.map(function (n) { return '<option' + (n === size ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select></label>';
  };
  /* The rows a table shows, on all its pages: what the search, the letter and the filters leave, in its order. */
  App.tableRows = function (cfg) {
    var st = App.tstate(cfg.id), val = function (c, r) { var v = c.get ? c.get(r) : r[c.key]; return v == null ? '' : v; };
    var rows = cfg.rows.filter(function (r) {
      if (st.q) { var hay = cfg.columns.map(function (c) { return String(val(c, r)); }).join(' ').toLowerCase(); if (hay.indexOf(st.q.toLowerCase()) < 0) return false; }
      if (st.alpha) { var ch = String(val(cfg.columns[0], r)).charAt(0).toUpperCase(); if (st.alpha === '#' ? /[A-Z]/.test(ch) : ch !== st.alpha) return false; }
      for (var k in st.filters) { if (st.filters[k]) { var f = App.find((cfg.filters || []).map(function (x) { return { id: x.key, f: x }; }), k); if (f && [].concat(f.f.get(r)).map(String).indexOf(st.filters[k]) < 0) return false; } }
      return true;
    });
    if (st.sort) {
      var sc = App.find(cfg.columns.map(function (c) { return { id: c.key, c: c }; }), st.sort);
      if (sc) rows = rows.slice().sort(function (a, b) {
        var x = val(sc.c, a), y = val(sc.c, b);
        if (typeof x === 'number' && typeof y === 'number') return (x - y) * st.dir;
        return String(x).localeCompare(String(y), undefined, { numeric: true }) * st.dir;
      });
    }
    return rows;
  };
  App.filterPanel = function (cfg) {
    var st = App.tstate(cfg.id), T = ' data-table="' + cfg.id + '"'; if (!st.open || !cfg.filters) return '';
    return '<div class="filters"><div class="filters__grid">' + cfg.filters.map(function (f) {
      var opts = {}; cfg.rows.forEach(function (r) { [].concat(f.get(r)).forEach(function (v) { if (v !== '' && v != null) opts[v] = 1; }); });
      return '<label class="field"><span>' + esc(f.label) + '</span><select data-act="t-filter"' + T + ' data-key="' + f.key + '"><option value="">All</option>' +
        Object.keys(opts).sort().map(function (v) { return '<option' + (st.filters[f.key] === v ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('') + '</select></label>';
    }).join('') + '</div><button type="button" class="btn btn--ghost" data-act="t-clear"' + T + '>Clear All</button></div>';
  };
  App.table = function (cfg) {
    var st = App.tstate(cfg.id), hidden = App.db.prefs.cols[cfg.id] || [];
    var cols = cfg.columns.filter(function (c) { return hidden.indexOf(c.key) < 0; });
    var val = function (c, r) { var v = c.get ? c.get(r) : r[c.key]; return v == null ? '' : v; };
    var rows = App.tableRows(cfg);
    /* Only what the search and the filters leave can be selected: an action never reaches a row nobody sees. */
    var here = {}; rows.forEach(function (r) { here[cfg.rowId(r)] = 1; }); Object.keys(st.sel).forEach(function (k) { if (!here[k]) delete st.sel[k]; });
    var found = rows.length, sizes = [25, 50, 100], size = App.db.prefs.pageSize || 25;
    /* A new search, filter or sort starts at the first page again. */
    var view = JSON.stringify([st.q, st.alpha, st.filters, st.sort, st.dir, size]);
    if (st.view !== view) { st.view = view; st.page = 0; }
    st.page = Math.min(st.page || 0, Math.max(0, Math.ceil(found / size) - 1));
    var from = st.page * size, selectable = !!cfg.bulk, selected = rows.map(cfg.rowId).filter(function (i) { return st.sel[i]; }).length;
    rows = rows.slice(from, from + size);
    var ids = rows.map(cfg.rowId), nSel = ids.filter(function (i) { return st.sel[i]; }).length;
    var T = ' data-table="' + cfg.id + '"';
    var h = '<div class="toolbar">';
    if (cfg.search !== false) h += '<label class="toolbar__search">' + icon('search', 'icon--sm') + '<span class="sr-only">Search this list</span><input type="search" id="tq-' + cfg.id + '" placeholder="Search" value="' + esc(st.q) + '" data-act="t-search"' + T + '></label>';
    h += '<div class="btn-group">';
    if (cfg.filters && cfg.filters.length) h += '<button type="button" class="btn" data-act="t-filters"' + T + ' aria-expanded="' + st.open + '">' + icon('filter', 'icon--sm') + 'Filters</button>';
    var hideable = cfg.columns.filter(function (c) { return c.hide !== false && c !== cfg.columns[0]; });
    if (hideable.length) h += App.menu('cols-' + cfg.id, icon('columns', 'icon--sm') + icon('chev', 'icon--sm'), 'class="btn" aria-label="Customize table columns"',
      hideable.map(function (c) { return '<label class="check menu__item"><input type="checkbox" data-act="t-col"' + T + ' data-key="' + c.key + '"' + (hidden.indexOf(c.key) < 0 ? ' checked' : '') + '>' + esc(c.label) + '</label>'; }).join('') + '<div class="menu__sep"></div><label class="check menu__item"><input type="checkbox" data-act="t-compact"' + (App.db.prefs.compact ? ' checked' : '') + '>Compact rows</label>');
    h += '</div></div>';
    h += App.filterPanel(cfg);
    /* The same pages above and below the table: long lists need both. */
    var pages = Math.ceil(found / size), range = (found ? (from + 1) + ' - ' + (from + rows.length) + ' of ' : '') + found + (found < cfg.rows.length ? ' (filtered from ' + cfg.rows.length + ')' : ''), pager = found > sizes[0] ? App.pager(st.page, pages, T, size, sizes) : '';
    /* Only the letters that some name begins with, and none for a list that fits on one page. */
    var some = {}; if (cfg.alpha) cfg.rows.forEach(function (r) { var ch = String(val(cfg.columns[0], r)).charAt(0).toUpperCase(); some[/[A-Z]/.test(ch) ? ch : '#'] = 1; });
    var letters = [''].concat(Object.keys(some).sort()), abc = cfg.alpha && (cfg.rows.length > sizes[0] || st.alpha);
    if (abc || pager) h += '<div class="table-top">';
    if (abc) {
      h += '<div class="alpha" role="group" aria-label="Filter by first letter">' + letters.map(function (l) {
        return '<button type="button" data-act="t-alpha"' + T + ' data-key="' + l + '" aria-pressed="' + (st.alpha === l) + '">' + (l || 'All') + '</button>';
      }).join('') + '</div>';
    }
    if (abc || pager) h += (pager ? '<span class="pager"><span>' + range + '</span>' + pager + '</span>' : '') + '</div>';
    h += '<div class="table-wrap"><table class="data' + (cfg.alpha ? ' data--name' : '') + (cfg.phone ? ' data--phone' + (selectable ? ' has-sel' : '') + (cfg.below ? ' acts-below' : '') : '') + (App.db.prefs.compact ? ' data--compact' : '') + '"><thead><tr>';
    if (selectable) h += '<th class="sel"><label><input type="checkbox" aria-label="Select all" data-act="t-all"' + T + (ids.length && nSel === ids.length ? ' checked' : '') + '></label></th>';
    cols.forEach(function (c) {
      h += '<th' + (c.label ? c.low ? ' class="low-' + c.low + '"' : '' : ' class="acts"') + (st.sort === c.key ? ' aria-sort="' + (st.dir > 0 ? 'ascending' : 'descending') + '"' : '') + '>' + (!c.label ? '<span class="sr-only">Actions</span>' : c.sort === false ? esc(c.label) : '<button type="button" class="sort-btn" data-act="t-sort"' + T + ' data-key="' + c.key + '">' + esc(c.label) +
        '<span class="dir' + (st.sort === c.key ? ' is-on' : '') + '">' + icon(st.sort !== c.key ? 'sort' : st.dir > 0 ? 'up' : 'chev', 'icon--sm') + '</span></button>') + '</th>';
    });
    h += '</tr></thead><tbody>';
    if (!rows.length) h += '<tr><td colspan="' + (cols.length + (selectable ? 1 : 0)) + '"><div class="empty"><p>' + (cfg.rows.length ? 'Nothing matches</p><button type="button" class="btn" data-act="t-clear"' + T + '>Show everything</button>' : esc(cfg.empty || 'Nothing here yet') + '</p>' + (cfg.add || '')) + '</div></td></tr>';
    rows.forEach(function (r) {
      var id = cfg.rowId(r);
      h += '<tr>' + (selectable ? '<td class="sel"><label><input type="checkbox" aria-label="Select ' + esc(val(cfg.columns[0], r) || 'row') + '" data-act="t-row"' + T + ' data-key="' + esc(id) + '"' + (st.sel[id] ? ' checked' : '') + '></label></td>' : '');
      cols.forEach(function (c) {
        var ph = !cfg.phone || !c.label ? '' : c === cfg.columns[0] ? 'ph-1' : cfg.phone.indexOf(c.key) >= 0 ? 'ph' : '', cls = [c.clip ? 'clip' : '', c.low ? 'low-' + c.low : '', c.label ? '' : 'acts', ph].filter(Boolean).join(' ');
        h += '<td data-col="' + c.key + '"' + (cls ? ' class="' + cls + '"' : '') + (ph && c.tell ? ' data-tell="' + esc(c.label) + '"' : '') + '>' + (c.html ? c.html(r) : (esc(val(c, r)) || '<span class="muted">—</span>')) + '</td>';
      });
      h += '</tr>';
    });
    h += '</tbody></table>' + (cfg.rows.length ? '<div class="table-foot"><span>' + range + '<span class="tight-note"> · less important columns are hidden while the window is this narrow</span></span>' + (pager ? '<span class="pager">' + pager + '</span>' : '') + '</div>' : '') + '</div>';
    if (selectable && selected) {
      h += '<div class="bulkbar" role="status"><span>' + selected + ' selected</span>' + cfg.bulk.map(function (b) {
        return '<button type="button" class="btn" data-act="t-bulk"' + T + ' data-key="' + b.act + '">' + esc(b.label) + '</button>';
      }).join('') + '<button type="button" class="btn btn--ghost" data-act="t-unsel"' + T + ' aria-label="Clear selection" style="color:inherit">' + icon('x', 'icon--sm') + '</button></div>';
    }
    return h;
  };
  App.selected = function (tableId) { var st = App.tstate(tableId); return Object.keys(st.sel).filter(function (k) { return st.sel[k]; }); };

  /* ---------- search ---------- */
  App.SCOPES = [['', 'All', 'grid'], ['company', 'Clients', 'store'], ['asset', 'Assets', 'c:asset-layouts'], ['password', 'Passwords', 'c:passwords'], ['article', 'Articles', 'c:knowledge-base'], ['process', 'Processes', 'c:processes'], ['website', 'Websites', 'c:websites'], ['network', 'Networks', 'c:networks'], ['rack', 'Racks', 'c:racks'], ['script', 'Scripts', 'c:scripts'], ['ai', 'AI library', 'c:ai']];
  /* Finds a text in the names first, then in everything a record says: fields, notes, addresses, serial numbers. What
     was found inside a record is shown with it (`found`). Secret fields and passwords are never searched. */
  var plain = {}; /* the words of an article, kept until it changes */
  function words(a) { var k = plain[a.id]; if (!k || k.html !== a.html) k = plain[a.id] = { html: a.html, text: String(a.html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') }; return k.text; }
  /* The kinds of records, the one with the best match first. */
  App.bestFirst = function (res) { var best = function (s) { return res[s[0]].length ? res[s[0]][0].rank : 9; }; return App.SCOPES.slice(1).sort(function (a, b) { return best(a) - best(b); }); };
  App.search = function (q, opts) {
    opts = opts || {}; q = String(q || '').trim().toLowerCase();
    var db = App.db, out = {}; App.SCOPES.slice(1).forEach(function (s) { out[s[0]] = []; });
    if (!q) return out;
    var low = function (s) { return String(s || '').toLowerCase(); }, terms = q.split(/\s+/), away = {};
    db.companies.forEach(function (c) { if (c.archived) away[c.id] = 1; });
    var part = function (label, text, t) { text = String(text); var i = low(text).indexOf(t); return label + ': ' + (i > 30 ? '…' : '') + text.slice(Math.max(0, i - 30), i + t.length + 40).trim() + (text.length > i + t.length + 40 ? '…' : ''); };
    /* Every word has to be somewhere: in the name, in the client's name, or inside. The client alone is not enough,
       or its name would bring up everything it has. */
    var look = function (type, list, names, inside) {
      if (opts.scope && opts.scope !== type) return;
      list.forEach(function (r) {
        if (away[type === 'company' ? r.id : r.company]) return;
        var c = type !== 'company' && r.company && App.company(r.company), name = low(names(r).join(' ')), client = c ? low(c.name + ' ' + (c.nickname || '')) : '', parts = null, found = '', own = false;
        for (var k = 0; k < terms.length; k++) {
          var t = terms[k]; if (name.indexOf(t) >= 0) { own = true; continue; }
          if (terms.length > 1 && client.indexOf(t) >= 0) continue;
          parts = parts || inside(r); var hit = parts.filter(function (x) { return x[1] && low(x[1]).indexOf(t) >= 0; })[0]; if (!hit) return;
          own = true; found = found || part(hit[0], hit[1], t);
        }
        if (!own) return;
        var i = App.info(type, r.id); if (!i) return; 
        /* What is called exactly that comes first, then the words together, then the words apart; names before contents. */
        i.rank = low(r.name) === q ? 0 : name.indexOf(q) >= 0 ? 1 : !found ? 2 : parts.some(function (x) { return x[1] && low(x[1]).indexOf(q) >= 0; }) ? 3 : 4;
        if (found) i.found = found; out[type].push(i);
      });
      out[type].sort(function (a, b) { return a.rank - b.rank; });
    };
    look('company', db.companies, function (c) { return [c.name, c.nickname]; }, function (c) { return [['City', c.city], ['ID', c.idNumber], ['Address', c.address], ['Phone', c.phone], ['Website', c.website], ['Notes', String(c.notes || '').replace(/<[^>]+>/g, ' ')]]; });
    look('asset', opts.layout ? db.assets.filter(function (a) { return a.layout === opts.layout; }) : db.assets, function (a) { return [a.name]; }, function (a) { return a.fields.filter(function (f) { return f.l && f.t !== 'secret' && f.t !== 'asset'; }).map(function (f) { return [f.l, f.v]; }); });
    look('password', db.passwords, function (p) { return [p.name, p.username]; }, function (p) { return [['Address', p.url], ['Folder', p.folder], ['Notes', p.notes]]; });
    look('article', db.articles, function (a) { return [a.name]; }, function (a) { return [['Folder', a.folder], ['Text', words(a)]]; });
    look('process', db.processes, function (p) { return [p.name]; }, function (p) { return [['Description', p.desc]].concat((p.tasks || []).reduce(function (n, t) { return n.concat([['Task', t.name]], (t.subs || []).map(function (s) { return ['Step', s]; })); }, [])); });
    look('website', db.websites, function (w) { return [w.name]; }, function (w) { var i = Object.assign({}, w.found, w.info); return [['Title', i.title], ['Purpose', i.purpose], ['Looked after by', i.managedBy], ['Contact', i.contact], ['Registrar', i.registrar], ['Hosting', i.hosting], ['Platform', i.platform], ['DNS provider', i.dnsProvider], ['Email provider', i.emailProvider], ['Notes', w.notes]]; });
    look('network', db.networks, function (n) { return [n.name, n.cidr]; }, function (n) { return [['VLAN', n.vlan], ['Description', n.description], ['Notes', n.notes]].concat((n.addresses || []).map(function (x) { return ['Address', x.address + (x.name ? ' ' + x.name : '')]; })); });
    look('rack', db.racks, function (k) { return [k.name]; }, function (k) { return [['Serial number', k.serial], ['Asset tag', k.assetTag], ['Description', k.description]]; });
    look('script', db.scripts || [], function (s) { return [s.name]; }, function (s) { return [['Category', s.category], ['Label', App.labelNames ? App.labelNames('script', s.id).join(', ') : ''], ['Description', s.description], ['Script', s.body]]; });
    look('ai', db.ai || [], function (s) { return [s.name]; }, function (s) { return [['Category', s.category], ['Label', App.labelNames ? App.labelNames('ai', s.id).join(', ') : ''], ['Description', s.description], ['Model', s.data.provider ? s.data.provider + ' ' + s.data.model : ''], ['Address', s.data.url], ['Text', s.body]]; });
    return out;
  };
})();
