/* The remaining record mutations against the backend: websites, networks (with subnets), VLANs, racks and
   their units, processes, asset comments, and copying a stored secret. Loaded after app-api-c.js. Every
   button that reaches this file is only drawn when a server answers (H.serverBtn). After a change the
   workspace is reloaded, because these records carry figures the server computes (utilization, first free
   address, completion). */
(function () {
  'use strict';
  var W = window.App.words, A = window.App, UI = A.ui, D = A.apiD = {};
  var enc = encodeURIComponent;

  /* Runs a request, reloads the workspace and closes the dialog; an error keeps the dialog open. */
  function commit(request, okText, after) {
    return Api.try(request.then(function (r) { return A.loadRemote().then(function () { return { row: r }; }); }), okText).then(function (res) {
      if (!res) return;
      if (document.getElementById('modal-form')) A.closeModal();
      if (after) after(res.row);
      A.render();
    });
  }
  function go(hash) { if (location.hash !== hash) location.hash = hash; }
  function note(text) { return '<p class="note">' + text + '</p>'; }
  function int(v) { return /^\s*\d+\s*$/.test(v) ? parseInt(v, 10) : NaN; }
  function area(label, name, v) { return A.field(label, name, v, { type: 'textarea' }); }

  /* ---------- process tasks as text: a task per line, "- " for its subtasks, "> " for its description ---------- */
  D.tasksToText = function (tasks) {
    return (tasks || []).map(function (t) {
      return [t.name].concat(t.desc ? t.desc.split('\n').map(function (l) { return '> ' + l; }) : [], (t.subs || []).map(function (s) { return '- ' + s; })).join('\n');
    }).join('\n\n');
  };
  D.textToTasks = function (text) {
    var tasks = [], cur = null;
    String(text || '').split('\n').forEach(function (raw) {
      var line = raw.trim(), m = /^([->])\s*(.*)$/.exec(line);
      if (!line) return;
      if (!m) { cur = { name: line, desc: '', subs: [] }; tasks.push(cur); return; }
      if (!cur) throw new Error('Start with a task name before “' + line + '”');
      if (!m[2]) return;
      if (m[1] === '-') cur.subs.push(m[2]); else cur.desc += (cur.desc ? '\n' : '') + m[2];
    });
    return tasks;
  };

  /* ---------- record kinds ---------- */
  var KINDS = {
    website: { label: 'Website', coll: 'websites', path: 'websites', section: 'websites',
      body: function (r) { return A.field('URL', 'name', r.name || 'https://', { required: true }) + area('Notes', 'notes', r.notes) + '<label class="check"><input type="checkbox" name="monitor"' + (r.monitor || !r.id ? ' checked' : '') + '>Check every five minutes whether it answers</label>'; },
      read: function (v) { return { name: v.name.trim(), notes: v.notes.trim(), monitor: !!v.monitor }; } },
    network: { label: 'Network', coll: 'networks', path: 'networks', section: 'networks',
      body: function (r, cid) {
        var parents = A.db.networks.filter(function (n) { return n.company === cid && n.id !== r.id && !inside(n, r.id); }).map(function (n) { return [n.id, n.cidr + ' ' + n.name]; });
        var vlans = A.db.vlans.filter(function (v) { return v.company === cid; }).map(function (v) { return v.tag + ' ' + v.name; });
        return A.field('Name', 'name', r.name, { required: true }) + A.field('CIDR range, like 192.168.1.0/24', 'cidr', r.cidr, { required: true }) + A.field('Inside', 'parentId', r.parent || '', { type: 'select', options: [['', 'No other network']].concat(parents) }) +
          A.listField('Status', 'status', r.status, 'list-ipam-status') + A.listField('Role', 'role', r.role, 'list-ipam-role') + A.field('Description', 'description', r.description) +
          '<label class="field"><span>VLAN</span><input type="text" name="vlan" list="vlan-names" value="' + A.esc(r.vlan || '') + '"><datalist id="vlan-names">' + vlans.map(function (v) { return '<option value="' + A.esc(v) + '">'; }).join('') + '</datalist></label>' +
          A.field('Addresses in use that are not listed one by one', 'assigned', r.tracked || 0) + area('Notes', 'notes', r.notes);
      },
      read: function (v) {
        var n = int(v.assigned || '0'); if (isNaN(n)) throw new Error('The number of addresses in use must be a whole number');
        return { name: v.name.trim(), cidr: v.cidr.trim(), parentId: v.parentId || null, status: v.status, role: v.role, description: v.description.trim(), vlan: v.vlan.trim(), assigned: n, notes: v.notes.trim() };
      } },
    vlan: { label: 'VLAN', coll: 'vlans', path: 'vlans', section: 'networks', tab: 'vlans',
      body: function (r, cid) {
        var zones = A.db.vlanZones.filter(function (z) { return z.company === cid; }).map(function (z) { return [z.id, z.name + ' (' + z.first + ' to ' + z.last + ')']; });
        return A.field('VLAN ID (1 to 4094)', 'tag', r.tag, { required: true }) + A.field('Name', 'name', r.name, { required: true }) + (zones.length ? A.field('Zone', 'zoneId', r.zone || '', { type: 'select', options: [['', 'None']].concat(zones) }) : '') + A.field('Description', 'description', r.description) + area('Notes', 'notes', r.notes);
      },
      read: function (v) {
        var tag = int(v.tag); if (isNaN(tag)) throw new Error('The VLAN ID must be a number from 1 to 4094');
        return { tag: tag, name: v.name.trim(), zoneId: v.zoneId || null, description: v.description.trim(), notes: v.notes.trim() };
      } },
    zone: { label: 'VLAN zone', coll: 'vlanZones', path: 'vlan-zones', section: 'networks', tab: 'zones',
      body: function (r) { return A.field('Name', 'name', r.name, { required: true }) + A.field('First VLAN ID', 'first', r.first, { required: true }) + A.field('Last VLAN ID', 'last', r.last, { required: true }) + area('Description', 'description', r.description) + note(W('Zones divide the VLAN IDs of a client, for example 100 to 199 for one building. They cannot overlap.')); },
      read: function (v) {
        var first = int(v.first), last = int(v.last); if (isNaN(first) || isNaN(last)) throw new Error('VLAN IDs are numbers from 1 to 4094');
        return { name: v.name.trim(), first: first, last: last, description: v.description.trim() };
      } },
    rack: { label: 'Rack', coll: 'racks', path: 'racks', section: 'racks',
      body: function (r) {
        return A.field('Name', 'name', r.name, { required: true }) + A.listField('Role', 'role', r.role, 'list-rack-role') + A.field('Height in units', 'height', r.height || 42, { required: true }) + A.field('Starting unit', 'start', r.start || 1, { required: true }) +
          A.field('Units are numbered', 'descending', r.descending ? '1' : '', { type: 'select', options: [['', 'From bottom to top'], ['1', 'From top to bottom']] }) + A.field('Width', 'width', String(r.width || 19), { type: 'select', options: [['10', '10 inches'], ['19', '19 inches'], ['21', '21 inches'], ['23', '23 inches']] }) +
          A.field('Power available, in watts', 'maxWatts', r.maxWatts || '') + A.field('Serial number', 'serial', r.serial) + A.field('Asset tag', 'assetTag', r.assetTag) + area('Description', 'description', r.description) +
          (r.id ? note('Units that no longer fit after a resize are emptied.') : '');
      },
      read: function (v) {
        var h = int(v.height), s = int(v.start), w = int(v.maxWatts || '0'); if (isNaN(h) || isNaN(s) || isNaN(w)) throw new Error('Height, starting unit and power must be whole numbers');
        return { name: v.name.trim(), role: v.role, height: h, start: s, descending: !!v.descending, width: +v.width, maxWatts: w, serial: v.serial.trim(), assetTag: v.assetTag.trim(), description: v.description.trim() };
      } },
    template: { label: 'Process template', coll: 'templates', path: 'admin/process-templates',
      body: function (r) { return KINDS.process.body({ name: r.name, desc: r.desc, tasks: r.tasks, isTemplate: true }); }, read: function (v) { return KINDS.process.read(v); } },
    process: { label: 'Process', coll: 'processes', path: 'processes', section: 'processes',
      body: function (r) {
        var list = !r.id && !r.isTemplate ? A.db.templates || [] : [];
        return (list.length ? '<label class="field"><span>Start from</span><select data-act="tpl-pick"><option value="">An empty checklist</option>' + list.map(function (t) { return '<option value="' + A.esc(t.id) + '">' + A.esc(t.name) + '</option>'; }).join('') + '</select></label>' : '') +
          A.field('Name', 'name', r.name, { required: true }) + area('Description', 'desc', r.desc) + area('Tasks', 'tasks', D.tasksToText(r.tasks)) +
          note('One task per line. Start a line with “- ” for a subtask and “> ” for the task’s description.' + (r.runs ? ' Ticks in existing runs follow a subtask’s position, so add new ones at the end.' : ''));
      },
      read: function (v) { return { name: v.name.trim(), desc: v.desc.trim(), tasks: D.textToTasks(v.tasks) }; } }
  };
  /* Whether network `n` lies somewhere inside the network `id`. */
  function inside(n, id) { for (var i = 0; id && n && i < 40; i++) { if (n.parent === id) return true; n = A.find(A.db.networks, n.parent); } return false; }
  function find(kind, id) { return A.find(A.db[KINDS[kind].coll] || [], id); }
  function listHash(kind, r) { return '#/c/' + r.company + '/' + KINDS[kind].section; }

  D.form = function (kind, r, cid) {
    var k = KINDS[kind], n = !r; r = r || {};
    A.modal({ again: n, title: n ? 'New ' + k.label : 'Edit ' + r.name, submit: n ? 'Create' : 'Save', body: k.body(r, cid || r.company),
      onSubmit: function (v) {
        var body; try { body = k.read(v); } catch (e) { A.toast(e.message); return false; }
        commit(n ? Api.post(kind === 'template' ? '/api/' + k.path : '/api/companies/' + enc(cid) + '/' + k.path, body) : Api.put('/api/' + k.path + '/' + enc(r.id), body), k.label + (n ? ' created' : ' saved'), function (row) {
          if (n && A.oneMore(function () { D.form(kind, null, cid); })) return;
          if (!n || kind === 'template') return;
          if (k.tab) UI.tabs.ipam = k.tab; else go('#/' + k.path + '/' + row.id);
        });
        return false;
      } });
  };
  function remove(kind, r) {
    var extra = { network: ' Its subnets and addresses go with it.', zone: ' Its VLANs stay.', rack: ' The devices in it stay as assets.', process: ' Its runs go with it.' }[kind] || '';
    A.confirm('Delete ' + KINDS[kind].label.toLowerCase(), 'Delete “' + r.name + '”?' + extra + ' This cannot be undone.', 'Delete', function () {
      commit(Api.del('/api/' + KINDS[kind].path + '/' + enc(r.id)), 'Deleted ' + r.name, function () { if (location.hash.indexOf(r.id) >= 0) go(listHash(kind, r)); });
    });
  }

  /* ---------- subnets and rack units ---------- */
  function subnetForm(net) {
    A.modal({ title: 'New subnet of ' + net.cidr, submit: 'Create', body: A.field('CIDR range', 'cidr', '', { required: true }) + A.field('Name', 'name', '') + A.field('Description', 'description', '') + note('The range must lie inside ' + A.esc(net.cidr) + '.'),
      onSubmit: function (v) { commit(Api.post('/api/networks/' + enc(net.id) + '/subnets', { cidr: v.cidr.trim(), name: v.name.trim(), description: v.description.trim() }), 'Subnet created'); return false; } });
  }
  function addressForm(net, a) {
    var n = !a; a = a || { address: net.firstFree || '', status: 'Active' };
    A.modal({ title: n ? 'New address in ' + net.name : 'Edit ' + a.address, submit: n ? 'Add' : 'Save', body: A.field('IP address', 'address', a.address, { required: true }) + A.field('Name', 'name', a.name) + A.listField('Status', 'status', a.status, 'list-ipam-status') +
        A.field('Asset', 'assetId', a.asset || '', { type: 'select', options: A.assetOptions(net.company, 'No asset') }) + A.field('MAC address', 'mac', a.mac) + area('Notes', 'notes', a.notes) + (net.subnets ? note('An address inside one of the subnets is listed there.') : ''),
      onSubmit: function (v) {
        var body = { address: v.address.trim(), name: v.name.trim(), status: v.status, mac: v.mac.trim(), notes: v.notes.trim(), assetId: v.assetId || null };
        commit(n ? Api.post('/api/networks/' + enc(net.id) + '/addresses', body) : Api.put('/api/addresses/' + enc(a.id), body), n ? 'Address added' : 'Address saved'); return false;
      } });
  }
  /* The API replaces the whole unit map, so an edit sends every other unit back unchanged. */
  function unitForm(rack, unit) {
    var cur = rack.units[unit] || {}, top = rack.start + rack.height - 1, span = 1;
    while (cur.a && (rack.units[unit + span] || {}).a === cur.a) span++;
    var mounted = {};
    A.db.racks.forEach(function (o) { if (o.id !== rack.id) Object.keys(o.units).forEach(function (u) { if (o.units[u].a) mounted[o.units[u].a] = 1; }); });
    var assets = A.db.assets.filter(function (a) { return a.company === rack.company && !mounted[a.id]; }).sort(function (a, b) { return a.name.localeCompare(b.name); }).map(function (a) { return [a.id, a.name]; });
    A.modal({ title: 'Unit ' + unit + ' of ' + rack.name, body: A.field('Device', 'asset', cur.a || '', { type: 'select', options: [['', 'No device']].concat(assets) }) + A.field('Or reserved for', 'label', cur.r || '') +
        A.field('Units, counting up from ' + unit, 'span', span, { required: true }) + A.field('Power draw in watts', 'watts', cur.w || '') + note('Leave both empty to clear the unit. A device can be in one rack only.'),
      onSubmit: function (v) {
        var n = int(v.span), label = v.label.trim(), units = {};
        var watts = int(v.watts || '0'); if (isNaN(watts)) { A.toast('Power draw must be a whole number'); return false; }
        if (isNaN(n) || n < 1 || unit + n - 1 > top) { A.toast('Enter 1 to ' + (top - unit + 1) + ' units'); return false; }
        if (v.asset && label) { A.toast('Choose a device or a reservation, not both'); return false; }
        Object.keys(rack.units).forEach(function (u) { var x = rack.units[u]; units[u] = x.a ? { assetId: x.a } : { label: x.r }; if (x.w) units[u].watts = x.w; });
        for (var i = unit; i < unit + Math.max(n, span); i++) {
          var other = rack.units[i] || {};
          if (i >= unit + n) { delete units[i]; continue; }
          if (i > unit && (other.a || other.r) && !(cur.a && other.a === cur.a)) { A.toast('Unit ' + i + ' is already in use'); return false; }
          if (v.asset) units[i] = { assetId: v.asset }; else if (label) units[i] = { label: label }; else delete units[i];
        }
        if (units[unit] && watts) units[unit].watts = watts;
        commit(Api.put('/api/racks/' + enc(rack.id) + '/units', { units: units }), 'Rack updated');
        return false;
      } });
  }

  /* ---------- secrets ---------- */
  function copySecret(kind, id) {
    var r = A.find(kind === 'vault' ? A.db.vault : A.db.passwords, id); if (!r) return;
    if (!r.hasPassword) { A.toast('No password is stored for this record'); return; }
    if (!navigator.clipboard || !navigator.clipboard.writeText) { A.toast('Copying needs an https address; use the eye icon instead'); return; }
    Api.try(Api.get('/api/' + (kind === 'vault' ? 'vault' : 'passwords') + '/' + enc(id) + '/reveal'), null).then(function (x) {
      if (x) navigator.clipboard.writeText(x.password || '').then(function () { A.toast('Password copied'); }, function () { A.toast('Copy was blocked by the browser'); });
    });
  }

  var prevClick = A.extraClick;
  A.extraClick = function (act, el, e) {
    var d = function (k) { return el.getAttribute('data-' + k); }, kind = d('kind'), r;
    if (!A.remote) return prevClick && prevClick(act, el, e);
    switch (act) {
      case 'mut-new': D.form(kind, null, d('company')); break;
      case 'mut-edit':
        if (kind === 'vault') { r = A.find(A.db.vault, d('id')); if (r) A.vaultForm(r); break; }
        r = find(kind, d('id')); if (r) D.form(kind, r); break;
      case 'mut-del': r = find(kind, d('id')); if (r) remove(kind, r); break;
      case 'subnet-new': r = find('network', d('id')); if (r) subnetForm(r); break;
      case 'ip-new': r = find('network', d('id')); if (r) addressForm(r); break;
      case 'ip-edit': case 'ip-remove':
        r = find('network', d('id')); var ip = r && A.find(r.addresses, d('key')); if (!ip) break;
        if (act === 'ip-edit') addressForm(r, ip);
        else A.confirm('Remove address', 'Remove ' + ip.address + (ip.name ? ' (' + ip.name + ')' : '') + ' from the list? It counts as free again.', 'Remove', function () { commit(Api.del('/api/addresses/' + enc(ip.id)), 'Address removed'); });
        break;
      case 'rack-unit': r = find('rack', d('id')); if (r) unitForm(r, +d('key')); break;
      case 'comment-del':
        var path = '/api/assets/' + enc(d('id')) + '/comments/' + enc(d('key'));
        A.confirm('Delete comment', 'Delete this comment?', 'Delete', function () { commit(Api.del(path), 'Comment deleted'); });
        break;
      case 'copy-secret': copySecret(kind, d('id')); break;
      default: return prevClick && prevClick(act, el, e);
    }
  };

  var prevChange = A.extraChange;
  A.extraChange = function (act, el) {
    if (act !== 'tpl-pick') return prevChange && prevChange(act, el);
    var t = A.find(A.db.templates, el.value), f = document.getElementById('modal-form').elements;
    f.name.value = t ? t.name : ''; f.desc.value = t ? t.desc : ''; f.tasks.value = t ? D.tasksToText(t.tasks) : '';
  };

  /* Bulk delete of websites (app-main.js calls A.removeRecord once per selected row). */
  var removeRecord0 = A.removeRecord;
  A.removeRecord = function (type, id) {
    if (!A.remote || type !== 'website') return removeRecord0(type, id);
    removeRecord0(type, id);
    commit(Api.del('/api/websites/' + enc(id)), 'Deleted');
  };
})();
