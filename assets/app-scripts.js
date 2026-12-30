/* Scripts: the library, those of each client, new ones and imported ones. The editor is in app-code.js, parameters and
   filling in are in app-fill.js. Server only. */
(function () {
  'use strict';
  var A = window.App, C = A.code, V = A.views, UI = A.ui, H = A.h, W = A.words, esc = A.esc, icon = A.icon, btn = H.btn, enc = encodeURIComponent, D = document, many = C.many, R = C.R, lang = C.lang;
  function all() { return A.db.scripts || []; }
  var sad = {}; /* scripts whose text could not be loaded, and why */

  /* ================= the page of a script ================= */
  V.script = function (id) {
    var s = A.find(all(), id); if (!s) return H.notFound('Script');
    var c = s.company ? A.company(s.company) : null, crumbs = c ? [[W('Clients'), '#/c'], [c.name, '#/c/' + c.id], ['Scripts', '#/c/' + c.id + '/scripts'], [s.name]] : [['Global', '#/global'], ['Scripts', '#/global/scripts'], [s.name]];
    var page = function (html) { return { nav: c ? 'c' : 'global', title: s.name, html: H.shell(c ? H.clientSidebar(c, 'scripts') : H.globalSidebar('scripts'), H.crumbs(crumbs) + html), cur: { type: 'script', id: id } }; }, name = '<div class="titlebar"><div class="titlebar__name"><span class="icon-tile">' + icon('glo:scripts') + '</span><h1>' + esc(s.name) + '</h1></div>', lib = s.from && A.find(all(), s.from);
    if (C.lacks(s) || lib && C.lacks(lib)) {
      if (sad[id]) { var why = sad[id]; delete sad[id]; return page(name + '</div><div class="card"><div class="empty" role="alert"><p>' + esc(why) + '</p><button type="button" class="btn" data-act="scr-again">Try again</button></div></div>'); }
      Promise.all([C.need(id), lib ? C.need(lib.id) : true]).then(function (ok) { if (ok[0]) A.render(); }, function (e) { if (e.ended) return; sad[id] = Api.words(e); A.render(); });
      return page(name + '</div><p class="muted" role="status">Loading the script…</p>');
    }
    var main = name + '<div class="btn-group">' +
      C.bar(s) + btn(c || !s.params.length ? 'Fill in' : W('Fill in for a client'), 'fill-in', R(s) + (s.params.length ? '' : ' hidden'), 'sync') + btn('Details', 'scr-edit', R(s), 'edit') + btn('History' + (s.versions ? ' (' + s.versions + ')' : ''), 'scr-past', R(s), 'clock') +
      '<a class="btn" href="/api/scripts/' + enc(id) + '/download" download>' + icon('download', 'icon--sm') + 'Download</a>' + (c ? '' : btn(W('Give to a client'), 'scr-give', R(s), 'copy')) + H.recordButtons('script', id, { edit: false }) + '</div></div>' +
      '<p class="tagline"><span class="pill">' + lang(s.language) + '</span>' + (s.category ? '<span class="pill">' + icon('folder', 'icon--sm') + esc(s.category) + '</span>' : '') + '</p>' +
      (s.description ? '<p class="page-desc">' + esc(s.description) + '</p>' : '') + H.flagBanners('script', id) + C.notices(s) + A.paramStrip(s) + C.ide(s) + '<div class="measure" style="margin-top:16px">' + A.filesGroup('script', id) + '</div>';
    return page(main);
  };

  /* ================= lists ================= */
  function add(cid, first) { var N = 'data-company="' + esc(cid) + '"'; return btn('Import', 'scr-import', N, 'upload') + btn('New Script', 'scr-new', N, 'plus', first ? 'btn--primary' : ''); }
  function table(id, rows, global, more) {
    return A.table({ id: id, rows: rows, rowId: function (s) { return s.id; }, empty: 'PowerShell, Bash and other scripts, with their history. Write one here, or import the ones you have.', add: more, bulk: [{ label: 'Set category', act: 'scr-cat' }, { label: 'Archive', act: 'archive:script' }, { label: 'Delete', act: 'del:script' }],
      filters: [{ key: 'category', label: 'Category', get: function (s) { return s.category || 'None'; } }, { key: 'language', label: 'Language', get: function (s) { return lang(s.language); } }].concat(H.labelFilter('script'), rows.some(function (s) { return s.synced; }) ? [{ key: 'synced', label: 'NinjaOne', get: C.fromState }] : [], global ? [{ key: 'client', label: W('Client'), get: C.client }] : []),
      columns: [{ key: 'name', label: 'Name', html: function (s) { return H.link('#/scripts/' + s.id, s.name) + C.marks(s); } }].concat(
        global ? [{ key: 'client', label: W('Client'), get: C.client, html: function (s) { var c = A.company(s.company); return c ? H.link('#/c/' + c.id + '/scripts', c.name) : ''; } }] : [],
        [{ key: 'category', label: 'Category' }, { key: 'language', label: 'Language', get: function (s) { return lang(s.language); } }, { key: 'description', label: 'Description', clip: true, low: 1 }, H.flagCol('script'),
          { key: 'updated', label: 'Last Updated', low: 2, html: function (s) { return A.date(s.updated, true); } }, { key: 'updatedBy', label: 'By', low: 2 }]) });
  }
  function library() { return all().filter(function (s) { return !s.company; }); }
  function stored() { return (A.db.museum || []).filter(function (m) { return m.type === 'script' && !m.company; }); }
  A.scriptsOf = function (c) {
    var g = 'scripts-' + c.id, t = H.tabState(g, 'own'), own = all().filter(function (s) { return s.company === c.id; }), lib = library(), N = 'data-company="' + esc(c.id) + '"';
    var head = H.listHead([[W('Clients'), '#/c'], [c.name, '#/c/' + c.id], ['Scripts']], 'glo:scripts', 'Scripts', '', add(c.id, true)) + '<div class="tabs" role="group">' + H.tab(g, 'own', c.name, own.length) + H.tab(g, 'library', 'Library', lib.length) + '</div>';
    if (t === 'own') return head + table('scr-' + c.id, own, false, add(c.id));
    return head + '<p class="muted" style="margin-bottom:12px">' + W('Scripts for every client. Add one, and this client gets a copy that can be changed on its own.') + '</p>' + A.table({ id: 'scr-lib-' + c.id, rows: lib, rowId: function (s) { return s.id; }, empty: 'The library is empty.', filters: [{ key: 'category', label: 'Category', get: function (s) { return s.category || 'None'; } }].concat(H.labelFilter('script')),
      columns: [{ key: 'name', label: 'Name', html: function (s) { return H.link('#/scripts/' + s.id, s.name); } }, { key: 'category', label: 'Category' }, { key: 'language', label: 'Language', get: function (s) { return lang(s.language); } }, { key: 'description', label: 'Description', clip: true, low: 1 }, H.flagCol('script'),
        { key: 'add', label: '', sort: false, hide: false, html: function (s) { return own.some(function (o) { return o.from === s.id; }) ? '<span class="muted">' + icon('check', 'icon--sm') + ' Added</span>' : btn('Add', 'scr-add', R(s) + ' ' + N, 'plus'); } }] });
  };
  /* What was archived out of a library. */
  A.storedTable = function (type, id, old) {
    return A.table({ id: id, rows: old, rowId: function (m) { return type + '|' + m.id; }, bulk: [{ label: 'Restore', act: 'museum-back' }, { label: 'Delete for good', act: 'museum-gone' }],
      columns: [{ key: 'name', label: 'Name' }, { key: 'at', label: 'Archived', html: function (m) { return A.date(m.at, true); } }, { key: 'act', label: '', sort: false, hide: false, html: function (m) { return btn('Restore', 'museum-one', 'data-type="' + type + '" data-id="' + esc(m.id) + '"', 'redo'); } }] });
  };
  function globalPage() {
    var t = H.tabState('scripts', 'library'), theirs = all().filter(function (s) { var c = s.company && A.company(s.company); return c && !c.archived; }), old = stored();
    var main = H.listHead([['Global', '#/global'], ['Scripts']], 'glo:scripts', 'Scripts', W('A library for every client, and the scripts each client has of its own.'), add('', true)) +
      '<div class="tabs" role="group">' + H.tab('scripts', 'library', 'Library', library().length) + H.tab('scripts', 'clients', W('Client scripts'), theirs.length) + (old.length ? H.tab('scripts', 'archived', 'Archived', old.length) : '') + '</div>';
    main += t === 'archived' && old.length ? A.storedTable('script', 'scr-old', old) : t === 'clients' ? table('scr-all', theirs, true, '') : table('scr-lib', library(), false, add(''));
    return { nav: 'global', title: 'Scripts', html: H.shell(H.globalSidebar('scripts'), main) };
  }
  var global0 = V.global; V.global = function (key, sub) { return A.remote && key === 'scripts' ? globalPage() : global0(key, sub); };

  /* ================= new, details ================= */
  var FRAME = {
    powershell: ['<#', '.SYNOPSIS', '    ', '.EXAMPLE', '    .\\script.ps1 -WhatIf', '#>', '[CmdletBinding(SupportsShouldProcess)]', 'param(', '    [string]$ComputerName = $env:COMPUTERNAME', ')', '', "$ErrorActionPreference = 'Stop'", '', 'try {', '    ', '}', 'catch {', '    Write-Error $_', '    exit 1', '}', ''],
    bash: ['#!/usr/bin/env bash', '#', '# Usage: script.sh', '#', 'set -euo pipefail', '', 'main() {', '  ', '}', '', 'main "$@"', ''],
    python: ['"""', '"""', 'import argparse', '', '', 'def main():', '    parser = argparse.ArgumentParser(description=__doc__)', '    args = parser.parse_args()', '', '', 'if __name__ == "__main__":', '    main()', ''],
    batch: ['@echo off', 'setlocal', '', '', 'endlocal', ''], text: []
  };
  function details(s, cid) {
    var n = !s; s = s || { language: UI.scriptLang || 'powershell' }; cid = n ? cid : s.company;
    A.modal({ title: n ? 'New Script' : 'Details of ' + s.name, submit: n ? 'Create' : 'Save',
      body: A.field('Name', 'name', s.name, { required: true }) + A.field('Language', 'language', s.language, { type: 'select', options: C.LANGS }) + C.categoryField(s.category, 'list-script-category', all()) +
        A.field(n && A.db.assistant ? 'What should it do? The assistant writes a first version' : 'Description', 'description', s.description, { type: 'textarea' }) + C.labelsField('script', s.id) +
        (n ? '<label class="check"><input type="checkbox" name="frame"' + (A.db.assistant ? '' : ' checked') + '>I write it myself: start from a template with parameters and error handling</label>' : ''),
      onSubmit: function (v) {
        if (!v.name.trim()) return false;
        var body = { name: v.name.trim(), language: v.language, category: v.category.trim(), description: v.description.trim() }; UI.scriptLang = v.language;
        if (n) body.body = v.frame ? FRAME[v.language].join('\n') : '';
        Api.try((n ? Api.post(cid ? '/api/companies/' + enc(cid) + '/scripts' : '/api/scripts', body) : Api.put('/api/scripts/' + enc(s.id), body)).then(function (r) { C.put(r); return C.saveLabels('script', [r.id], v).then(function () { return r; }); }), n ? 'Script created' : 'Saved').then(function (r) {
          if (!r) return;
          if (C.work(r.id)) C.work(r.id).was = r.updated; A.closeModal();
          if (!n) { A.render(); return; }
          A.go('#/scripts/' + r.id);
          if (A.db.assistant && r.description && !v.frame) { UI.scriptHelp = true; setTimeout(function () { C.ask(r.id, r.description); }, 50); }
        });
        return false;
      } });
  }

  /* ================= import ================= */
  var EXT = { ps1: 'powershell', psm1: 'powershell', sh: 'bash', bash: 'bash', zsh: 'bash', py: 'python', cmd: 'batch', bat: 'batch' }, SKIP = /\.(exe|dll|zip|msi|png|jpe?g|gif|ico|pdf|docx?|xlsx?|pyc|cat|nupkg)$/i;
  /* The text, whichever way Windows saved it: the PowerShell ISE writes UTF-16, old editors the system code page. */
  function decode(buf) {
    var b = new Uint8Array(buf), as = function (enc_, fatal) { return new TextDecoder(enc_, { fatal: !!fatal }).decode(b); };
    if (b[0] === 0xFF && b[1] === 0xFE) return as('utf-16le'); if (b[0] === 0xFE && b[1] === 0xFF) return as('utf-16be');
    if (b.indexOf(0) >= 0) return null;
    try { return as('utf-8', true); } catch (e) { return as('windows-1252'); }
  }
  A.decodeText = decode;
  function guess(name, text) {
    var e = (/\.(\w+)$/.exec(name) || [])[1], first = text.split('\n')[0]; if (e && EXT[e.toLowerCase()]) return EXT[e.toLowerCase()];
    if (/^#!.*\bpwsh/.test(first)) return 'powershell'; if (/^#!.*python/.test(first)) return 'python'; if (/^#!/.test(first)) return 'bash'; if (/^@echo off/i.test(first)) return 'batch';
    if (/^\s*(?:param\s*\(|\[CmdletBinding|<#)/im.test(text) || /\b(?:Get|Set|New|Remove|Import|Write)-[A-Z]\w+/.test(text) || /^\s*\$\w+\s*=/m.test(text)) return 'powershell';
    if (/^\s*(?:import|from) \w+|^\s*def \w+\(/m.test(text)) return 'python'; if (/^\s*(?:fi|done|esac)\s*$|\bapt(?:-get)? |\bsudo /m.test(text)) return 'bash'; return 'text';
  }
  /* What the script says about itself. */
  function about(text, l) {
    var m = l === 'powershell' ? /\.SYNOPSIS\s*\n([\s\S]*?)(?=\n\s*(?:\.[A-Z]+|#>)|\n\s*\n)/i.exec(text) || /\.DESCRIPTION\s*\n([\s\S]*?)(?=\n\s*(?:\.[A-Z]+|#>)|\n\s*\n)/i.exec(text) : l === 'python' ? /^(?:#.*\n|\s*\n)*[rRuU]?(?:"""|''')\s*([\s\S]*?)(?:\n\s*\n|"""|''')/.exec(text) : null;
    if (m) return m[1].replace(/\s+/g, ' ').trim().slice(0, 500);
    var out = [], lines = text.split('\n').slice(0, 25), c = l === 'batch' ? /^\s*(?:rem|::)\s?(.*)$/i : /^\s*#(?!!|requires|region)\s?(.*)$/i;
    for (var i = 0; i < lines.length; i++) { var x = c.exec(lines[i]); if (x) { var t = x[1].replace(/^[#=*\-\s]+|[#=*\-\s]+$/g, ''); if (t) out.push(t); else if (out.length) break; } else if (out.length || (lines[i].trim() && !/^(#!|@echo|<#)/i.test(lines[i]))) break; }
    return out.join(' ').slice(0, 300);
  }
  var bag = [];
  function item(name, text) {
    text = text.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, ''); var l = guess(name, text), params = A.detectParams(text, l);
    return { name: name.replace(/^.*\//, '').replace(/\.(ps1|psm1|sh|bash|zsh|py|cmd|bat|txt)$/i, '') || 'Script', language: l, body: text, description: about(text, l), params: params, on: true };
  }
  function drawBag() {
    var ul = D.getElementById('scr-bag'); if (!ul) return;
    ul.innerHTML = bag.map(function (x, i) {
      return '<li class="found"><input type="checkbox" data-act="bag-on" data-key="' + i + '" aria-label="Import ' + esc(x.name) + '"' + (x.on ? ' checked' : '') + '><div class="grow"><div class="found__row"><input class="input" data-act="bag-name" data-key="' + i + '" aria-label="Name" value="' + esc(x.name) + '"><select class="input" data-act="bag-lang" data-key="' + i + '" aria-label="Language">' + C.LANGS.map(function (l) { return '<option value="' + l[0] + '"' + (l[0] === x.language ? ' selected' : '') + '>' + l[1] + '</option>'; }).join('') + '</select></div>' +
        '<p class="small muted">' + many(x.body.split('\n').length, 'line', 'lines') + (x.params.length ? ' · ' + many(x.params.length, 'parameter', 'parameters') : '') + (x.description ? ' · ' + esc(x.description) : '') + (all().some(function (s) { return s.body === x.body; }) ? ' · <strong>already in Atlas</strong>' : '') + '</p></div></li>';
    }).join('');
    var n = bag.filter(function (x) { return x.on; }).length, go = D.querySelector('#modal-form .modal__foot [type=submit]'); if (go) { go.disabled = !n; go.textContent = n ? 'Import ' + many(n, 'script', 'scripts') : 'Import'; }
  }
  function taken(list) {
    var bad = [], big = [];
    C.need().catch(function () {}).then(function () { return Promise.all(list.slice(0, 300).map(function (f) { if (SKIP.test(f.path)) { bad.push(f.path); return null; } if (f.file.size > 400000) { big.push(f.path); return null; } return f.file.arrayBuffer().then(function (b) { var t = decode(b); if (t === null) bad.push(f.path); return t === null ? null : item(f.path, t); }); })); }).then(function (l) {
      l = l.filter(function (x) { return x && x.body.trim(); }); l.forEach(function (x) { if (all().some(function (s) { return s.body === x.body; })) x.on = false; }); bag = bag.concat(l); drawBag();
      if (bad.length || big.length) A.toast((bad.length ? many(bad.length, 'file is no script', 'files are no scripts') : '') + (bad.length && big.length ? ', ' : '') + (big.length ? many(big.length, 'file is too large', 'files are too large') : ''));
    });
  }
  function importForm(cid) {
    bag = [];
    A.modal({ title: 'Import scripts', wide: true, submit: 'Import', body: A.dropBox('scr-drop', 'Drop scripts or a folder here: .ps1, .sh, .py, .cmd, .bat', taken, true) + '<details class="peek card"><summary>Or paste one</summary><textarea class="input mono" id="scr-paste" rows="6" aria-label="Script" placeholder="Paste the script here" style="width:100%;margin-top:8px"></textarea>' + btn('Add it', 'bag-paste', '', 'plus') + '</details><ul class="finds" id="scr-bag" aria-label="Found"></ul>' +
      '<div class="found__row" style="margin-top:16px"><label class="field"><span>Put them in</span><select name="to"><option value="">' + W('The library (every client)') + '</option>' + A.db.companies.filter(function (c) { return !c.archived; }).map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === cid ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select></label>' + C.categoryField('', 'list-script-category', all()) + '</div>' + C.labelsField('script', null),
      onSubmit: function (v) {
        var some = bag.filter(function (x) { return x.on; }), made = []; if (!some.length) return false;
        Api.try(some.reduce(function (p, x) { return p.then(function () { return Api.post(v.to ? '/api/companies/' + enc(v.to) + '/scripts' : '/api/scripts', { name: x.name.trim() || 'Script', language: x.language, category: v.category.trim(), description: x.description, body: x.body, params: x.params }); }).then(function (r) { x.on = false; C.put(r); made.push(r); }); }, Promise.resolve()).then(function () { return C.saveLabels('script', made.map(function (r) { return r.id; }), v); }).then(function () { return true; }), null).then(function (ok) {
          if (!ok) { drawBag(); return; }
          var risky = made.filter(function (r) { return r.secrets.length; }).length; A.closeModal();
          A.toast(many(made.length, 'script', 'scripts') + ' imported' + (risky ? '. ' + (risky === 1 ? 'One seems' : risky + ' seem') + ' to hold a password: look for the warning sign' : ''));
          if (made.length === 1) A.go('#/scripts/' + made[0].id); else { UI.tabs.scripts = 'library'; A.go(v.to ? '#/c/' + v.to + '/scripts' : '#/global/scripts'); }
        });
        return false;
      } });
    drawBag();
  }

  /* ================= hooks ================= */
  var click0 = A.extraClick;
  A.extraClick = function (act, el, e) {
    var cid = el.getAttribute('data-company') || '';
    if (A.remote) switch (act) {
      case 'scr-new': e.preventDefault(); details(null, cid); return;
      case 'scr-import': importForm(cid); return;
      case 'scr-again': A.render(); return;
      case 'scr-edit': details(A.find(all(), el.getAttribute('data-id'))); return;
      case 'bag-paste': var t = D.getElementById('scr-paste'); if (!t.value.trim()) return; bag.push(item('Pasted script', t.value)); t.value = ''; drawBag(); return;
    }
    return click0 && click0(act, el, e);
  };
  var change0 = A.extraChange;
  A.extraChange = function (act, el) {
    if (act.indexOf('bag-')) return change0 && change0(act, el);
    var x = bag[el.getAttribute('data-key')]; if (!x) return;
    if (act === 'bag-on') { x.on = el.checked; drawBag(); } else if (act === 'bag-lang') { x.language = el.value; x.params = A.detectParams(x.body, x.language); x.description = about(x.body, x.language); drawBag(); } else x.name = el.value;
  };
  var bulk0 = A.extraBulk;
  A.extraBulk = function (act, ids) {
    var m = /^(scr|ai)-cat$/.exec(act); if (!m) return bulk0 && bulk0(act, ids);
    var ai = m[1] === 'ai', rows = ai ? A.db.ai : all();
    A.modal({ title: 'Category of ' + ids.length, body: C.categoryField('', ai ? 'list-ai-category' : 'list-script-category', rows), onSubmit: function (v) {
      Api.try(ids.reduce(function (p, id) { return p.then(function () { return Api.put(C.url(C.find(id)), { category: v.category.trim() }); }).then(function (r) { C.put(r); if (C.work(r.id)) C.work(r.id).was = r.updated; }); }, Promise.resolve()).then(function () { return true; }), 'Category set').then(function (ok) { if (ok) { Object.keys(A.tableState).forEach(function (t) { A.tableState[t].sel = {}; }); A.closeModal(); } A.render(); });
      return false;
    } });
  };
})();
