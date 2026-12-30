/* The warranty tracker: every device with a serial number, how long it is covered, and what nobody knows yet. The dates
   are fields of the assets, filled by NinjaOne, Datto and Slide or by hand. Server only. */
(function () {
  'use strict';
  var A = window.App, V = A.views, H = A.h, W = A.words, esc = A.esc, icon = A.icon, btn = H.btn, T = {}, ID = 'warranties', SOON = 90;
  /* The server looks for the same names (warranties.routes.ts). */
  var END = /^warranty (end|expir|until)/i, START = /^warranty (start|begin|from)/i, SERIAL = /^(service tag|serial( number)?)$/i, MODEL = /^(model|make ?\/ ?model)$/i, BRAND = /^(brand|manufacturer|make)$/i;
  var STATE = { over: 'Expired', soon: 'Ends within ' + SOON + ' days', ok: 'Covered', none: 'No date yet' }, PILL = { over: 'pill--bad', soon: 'pill--soon', ok: 'pill--ok', none: '' };
  /* Where the maker answers by serial number. {s} is put in where the page takes it; elsewhere it is on the clipboard. */
  var MAKERS = [['Dell', /\bdell\b/i, 'https://www.dell.com/support/home/en-us/product-support/servicetag/{s}/overview'], ['Lenovo', /lenovo|thinkpad/i, 'https://pcsupport.lenovo.com/us/en/warrantylookup'], ['HP', /\bhp\b|hewlett/i, 'https://support.hp.com/us-en/check-warranty'],
    ['Apple', /apple|macbook|\bimac|iphone|ipad/i, 'https://checkcoverage.apple.com/?sn={s}'], ['Microsoft', /microsoft|surface/i, 'https://mybusinessservice.surface.com/en-US/CheckWarranty/CheckWarranty'], ['Samsung', /samsung/i, 'https://www.samsung.com/us/support/warranty/'], ['ASUS', /asus/i, 'https://www.asus.com/us/support/warranty-status-inquiry/'], ['Acer', /\bacer\b/i, 'https://www.acer.com/us-en/support/warranty']];

  function cell(a, re, date) { for (var i = 0; i < a.fields.length; i++) { var f = a.fields[i]; if (f.l && (date ? f.t === 'date' : f.t !== 'secret') && f.v && re.test(f.l)) return f.v; } return ''; }
  /* What the tracker knows about one asset, or null for what has no warranty, like a virtual machine. */
  T.of = function (a) {
    var l = A.layout(a.layout), end = A.isoDate(cell(a, END, true)) || '', serial = cell(a, SERIAL), model = cell(a, MODEL);
    if (!l || a.layout === 'virtual-machines' || /virtual|vmware|\bkvm\b|qemu/i.test(model) || !(serial || end || model && l.fields.some(function (f) { return SERIAL.test(f.label) || f.type === 'date' && END.test(f.label); }))) return null;
    var words = cell(a, BRAND) + ' ' + model, m = MAKERS.filter(function (x) { return x[1].test(words); })[0], days = end ? A.daysUntil(end) : null;
    return { id: a.id, name: a.name, company: a.company, kind: l.name, model: model, serial: serial, maker: m ? m[0] : cell(a, BRAND), url: m && serial ? m[2].replace('{s}', encodeURIComponent(serial)) : '', start: A.isoDate(cell(a, START, true)) || '', end: end, state: !end ? 'none' : days < 0 ? 'over' : days <= SOON ? 'soon' : 'ok', by: a.synced || '' };
  };
  function pill(r) { return '<span class="pill ' + PILL[r.state] + '">' + STATE[r.state] + '</span>'; }
  function client(r) { var c = A.company(r.company); return c ? c.name : ''; }
  function check(r, words) { return r.url ? '<a class="btn btn--ghost" href="' + esc(r.url) + '" target="_blank" rel="noopener noreferrer" data-serial="' + esc(r.serial) + '" title="Opens ' + esc(r.maker) + '. The serial number is copied">' + icon('external', 'icon--sm') + (words || esc(r.maker)) + '</a>' : ''; }
  var RANK = { over: 1, soon: 0, ok: 2, none: 3 };
  function all() { return A.db.assets.map(T.of).filter(Boolean).sort(function (a, b) { return RANK[a.state] - RANK[b.state] || (a.state === 'over' ? (a.end < b.end ? 1 : -1) : a.end < b.end ? -1 : a.end > b.end ? 1 : a.name.localeCompare(b.name)); }); }
  var FILTERS = [{ key: 'client', label: W('Client'), get: client }, { key: 'maker', label: 'Maker', get: function (r) { return r.maker; } }, { key: 'kind', label: 'Kind', get: function (r) { return r.kind; } }, { key: 'state', label: 'Warranty', get: function (r) { return STATE[r.state]; } }];
  function chosen(rows, but) { var f = A.tstate(ID).filters; return rows.filter(function (r) { return FILTERS.every(function (x) { return x.key === but || !f[x.key] || x.get(r) === f[x.key]; }); }); }

  function list(rows) {
    return { id: ID, phone: ['client', 'serial', 'state', 'end'], below: true, rows: rows, rowId: function (r) { return r.id; }, filters: FILTERS, bulk: [{ label: 'Set the warranty', act: 'war-set' }], empty: 'Devices with a serial number or a warranty date appear here by themselves.', columns: [
      { key: 'name', label: 'Device', html: function (r) { return H.link('#/a/' + r.id, r.name) + (r.model ? '<p class="small muted">' + esc(r.model) + '</p>' : ''); }, get: function (r) { return r.name + ' ' + r.model; } },
      { key: 'client', label: W('Client'), get: client }, { key: 'kind', label: 'Kind', low: 1 },
      { key: 'serial', label: 'Serial number', low: 2, html: function (r) { return r.serial ? '<span class="mono">' + esc(r.serial) + '</span>' : '<span class="muted">—</span>'; } },
      { key: 'state', label: 'Warranty', get: function (r) { return RANK[r.state]; }, html: pill },
      { key: 'end', label: 'Ends', get: function (r) { return r.end || '9999'; }, html: function (r) { return r.end ? A.date(r.end) + '<p class="small">' + A.daysHtml(r.end) + '</p>' : '<span class="muted">—</span>'; } },
      { key: 'acts', label: '', sort: false, hide: false, html: function (r) { return '<span class="btn-group">' + check(r) + btn('Set', 'war-one', 'data-id="' + esc(r.id) + '" aria-label="Set the warranty of ' + esc(r.name) + '"', '', 'btn--ghost') + '</span>'; } }
    ] };
  }

  function page() {
    var rows = all(), st = A.tstate(ID), base = chosen(rows, 'state'), n = { over: 0, soon: 0, ok: 0, none: 0 }; base.forEach(function (r) { n[r.state]++; });
    var ninja = (A.db.integrations || []).some(function (i) { return i.provider === 'ninjaone'; }), dated = rows.some(function (r) { return r.end; });
    var tile = function (k) { var on = st.filters.state === STATE[k]; return '<button type="button" class="card wtile wtile--' + k + '" data-act="war-state" data-key="' + k + '" aria-pressed="' + on + '"><span class="n">' + n[k].toLocaleString() + '</span><span class="l">' + STATE[k] + '</span></button>'; };
    var main = H.listHead([['Global', '#/global'], ['Warranties']], 'c:warranties', 'Warranties', W('Which devices are covered, until when, and for which client'), (A.isAdmin() ? '<a class="btn" href="#/admin/alerts">' + icon('clock', 'icon--sm') + 'Be told in time</a>' : '') + btn('Download CSV', 'war-csv', '', 'download')) +
      '<div class="statrow" role="group" aria-label="Show only">' + ['soon', 'over', 'ok', 'none'].map(tile).join('') + '</div>' +
      (!dated && rows.length ? '<div class="banner">' + icon('alert') + '<div class="grow"><strong>No warranty date is known yet</strong><p class="small muted">' + (ninja ? 'NinjaOne can look them up at Dell, HP, Lenovo, Microsoft and others. Turn on “Warranty Tracking” there, under Administration › Apps. The dates come with the sync after that.' : 'Mark devices below and set the date, or connect NinjaOne, which looks warranties up.') + '</p></div></div>' : '') +
      A.table(list(rows));
    return { nav: 'global', title: 'Warranties', html: H.shell('', main) };
  }
  var global0 = V.global; V.global = function (key, sub) { return A.remote && key === ID ? page() : global0(key, sub); };

  /* On the page of an asset. */
  T.group = function (a) {
    var r = T.of(a); if (!r) return '';
    return H.group('warranty', 'Warranty', null, '<p>' + pill(r) + (r.end ? ' ' + A.date(r.end) + ' <span class="small">· ' + A.daysHtml(r.end) + '</span>' : '') + '</p>' + (r.start ? '<p class="small muted">Began ' + A.date(r.start) + '</p>' : '') + '<p class="btn-group" style="margin-top:8px">' + check(r, 'Check at ' + esc(r.maker)) + '<a class="btn btn--ghost" href="#/global/' + ID + '">All warranties</a></p>', btn(r.end ? 'Change' : 'Set', 'war-one', 'data-id="' + esc(a.id) + '" aria-label="Set the warranty"', '', 'btn--ghost'));
  };

  function form(ids) {
    var one = ids.length === 1 && A.asset(ids[0]), r = one && T.of(one) || { start: '', end: '' };
    A.modal({ title: one ? 'Warranty of ' + one.name : 'Warranty of ' + ids.length + ' devices', submit: 'Save', body: '<div class="setup__two"><label class="field"><span>Began</span><input type="date" name="start" value="' + esc(r.start) + '"></label><label class="field"><span>Ends</span><input type="date" name="end" value="' + esc(r.end) + '"></label></div>' +
        '<p class="btn-group">' + [1, 3, 5].map(function (y) { return btn(y + (y === 1 ? ' year' : ' years'), 'war-years', 'data-key="' + y + '"', '', 'btn--sm'); }).join('') + '</p><p class="note">' + (one ? 'Leave the end empty to take the date away.' : 'The same dates for all of them. A beginning left empty is not changed.') + ' A date you enter stays, also when NinjaOne reports another one.</p>',
      onSubmit: function (v) {
        if (!v.end && !one) { A.showErrors({ details: { end: 'Enter when it ends' } }); return false; }
        var body = { ids: ids, end: v.end }; if (v.start || one && r.start) body.start = v.start;
        Api.try(Api.post('/api/warranties', body), v.end ? 'Warranty set' : 'Date taken away').then(function (x) { if (x) { A.closeModal(); A.tstate(ID).sel = {}; A.loadRemote().then(function () { A.render(); }); } });
        return false;
      } });
  }
  function csv() {
    var rows = A.tableRows(list(all()));
    A.download('warranties.csv', A.csv.write([[W('Client'), 'Device', 'Kind', 'Maker', 'Model', 'Serial number', 'Warranty', 'Began', 'Ends', 'Days left']].concat(rows.map(function (r) { return [client(r), r.name, r.kind, r.maker, r.model, r.serial, STATE[r.state], r.start, r.end, r.end ? A.daysUntil(r.end) : '']; }))));
  }
  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    var key = el.getAttribute('data-key'), st = A.tstate(ID);
    switch (act) {
      case 'war-one': form([el.getAttribute('data-id')]); return;
      case 'war-csv': csv(); return;
      case 'war-state': st.filters.state = st.filters.state === STATE[key] ? '' : STATE[key]; st.page = 0; A.render(); return;
      case 'war-years':
        var f = document.getElementById('modal-form').elements; if (!f.start.value) f.start.value = A.now().slice(0, 10);
        var d = f.start.value.split('-'), end = new Date(Date.UTC(+d[0] + +key, d[1] - 1, +d[2] - 1)); f.end.value = end.toISOString().slice(0, 10); f.end.removeAttribute('aria-invalid'); [].forEach.call(document.querySelectorAll('#modal-form .field__error'), function (x) { x.remove(); }); return;
    }
    return click0 && click0(act, el, e);
  };
  var bulk0 = A.extraBulk; A.extraBulk = function (act, ids) { if (act !== 'war-set') return bulk0 && bulk0(act, ids); form(ids); };
  document.addEventListener('click', function (e) { var a = e.target.closest && e.target.closest('a[data-serial]'); if (a && navigator.clipboard) navigator.clipboard.writeText(a.getAttribute('data-serial')).then(function () { A.toast('Serial number copied'); }, function () {}); });
  A.warranty = T;
})();
