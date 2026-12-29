/* The remaining record mutations against the backend: websites, networks (with subnets), VLANs, racks and
   their units, processes, asset comments, and copying a stored secret. Loaded after app-api-c.js. Every
   button that reaches this file is only drawn when a server answers (H.serverBtn). After a change the
   workspace is reloaded, because these records carry figures the server computes (utilization, first free
   address, completion). */
(function () {
  'use strict';
  var A = window.App, UI = A.ui, D = A.apiD = {};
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
      body: function (r) { return A.field('URL', 'name', r.name || 'https://', { required: true }) + area('Notes', 'notes', r.notes); },
      read: function (v) { return { name: v.name.trim(), notes: v.notes.trim() }; } },
    network: { label: 'Network', coll: 'networks', path: 'networks', section: 'networks',
      body: function (r) {
        return A.field('Name', 'name', r.name, { required: true }) + A.field('CIDR range, like 192.168.1.0/24', 'cidr', r.cidr, { required: true }) + A.field('Description', 'description', r.description) + A.field('VLAN', 'vlan', r.vlan) +
          A.field('Assigned addresses outside the subnets', 'assigned', r.tracked || 0) + area('Notes', 'notes', r.notes);
      },
      read: function (v) {
        var n = int(v.assigned || '0'); if (isNaN(n)) throw new Error('Assigned addresses must be a whole number');
        return { name: v.name.trim(), cidr: v.cidr.trim(), description: v.description.trim(), vlan: v.vlan.trim(), assigned: n, notes: v.notes.trim() };
      } },
    vlan: { label: 'VLAN', coll: 'vlans', path: 'vlans', section: 'networks',
      body: function (r) { return A.field('VLAN ID (1 to 4094)', 'tag', r.tag, { required: true }) + A.field('Name', 'name', r.name, { required: true }) + A.field('Description', 'description', r.description) + area('Notes', 'notes', r.notes); },
      read: function (v) {
        var tag = int(v.tag); if (isNaN(tag)) throw new Error('The VLAN ID must be a number from 1 to 4094');
        return { tag: tag, name: v.name.trim(), description: v.description.trim(), notes: v.notes.trim() };
      } },
    rack: { label: 'Rack', coll: 'racks', path: 'racks', section: 'racks',
      body: function (r) {
        return A.field('Name', 'name', r.name, { required: true }) + A.field('Height in units', 'height', r.height || 42, { required: true }) + A.field('Starting unit', 'start', r.start || 1, { required: true }) +
          (r.id ? note('Units that no longer fit after a resize are emptied.') : '');
      },
      read: function (v) {
        var h = int(v.height), s = int(v.start); if (isNaN(h) || isNaN(s)) throw new Error('Height and starting unit must be whole numbers');
        return { name: v.name.trim(), height: h, start: s };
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
  function find(kind, id) { return A.find(A.db[KINDS[kind].coll] || [], id); }
  function listHash(kind, r) { return '#/c/' + r.company + '/' + KINDS[kind].section; }

  D.form = function (kind, r, cid) {
    var k = KINDS[kind], n = !r; r = r || {};
    A.modal({ title: n ? 'New ' + k.label : 'Edit ' + r.name, submit: n ? 'Create' : 'Save', body: k.body(r),
      onSubmit: function (v) {
        var body; try { body = k.read(v); } catch (e) { A.toast(e.message); return false; }
        commit(n ? Api.post(kind === 'template' ? '/api/' + k.path : '/api/companies/' + enc(cid) + '/' + k.path, body) : Api.put('/api/' + k.path + '/' + enc(r.id), body), k.label + (n ? ' created' : ' saved'), function (row) {
          if (!n || kind === 'template') return;
          if (kind === 'vlan') UI.tabs.ipam = 'vlans'; else go('#/' + k.path + '/' + row.id);
        });
        return false;
      } });
  };
  function remove(kind, r) {
    var extra = { network: ' Its subnets go with it.', rack: ' The devices in it stay as assets.', process: ' Its runs go with it.' }[kind] || '';
    A.confirm('Delete ' + KINDS[kind].label.toLowerCase(), 'Delete “' + r.name + '”?' + extra + ' This cannot be undone.', 'Delete', function () {
      commit(Api.del('/api/' + KINDS[kind].path + '/' + enc(r.id)), 'Deleted ' + r.name, function () { if (location.hash.indexOf(r.id) >= 0) go(listHash(kind, r)); });
    });
  }

  /* ---------- subnets and rack units ---------- */
  function subnetForm(net) {
    A.modal({ title: 'New subnet of ' + net.cidr, submit: 'Create', body: A.field('CIDR range', 'cidr', '', { required: true }) + A.field('Name', 'name', '') + A.field('Description', 'description', '') + note('The range must lie inside ' + A.esc(net.cidr) + '.'),
      onSubmit: function (v) { commit(Api.post('/api/networks/' + enc(net.id) + '/subnets', { cidr: v.cidr.trim(), name: v.name.trim(), description: v.description.trim() }), 'Subnet created'); return false; } });
  }
  /* The API replaces the whole unit map, so an edit sends every other unit back unchanged. */
  function unitForm(rack, unit) {
    var cur = rack.units[unit] || {}, top = rack.start + rack.height - 1, span = 1;
    while (cur.a && (rack.units[unit + span] || {}).a === cur.a) span++;
    var mounted = {};
    A.db.racks.forEach(function (o) { if (o.id !== rack.id) Object.keys(o.units).forEach(function (u) { if (o.units[u].a) mounted[o.units[u].a] = 1; }); });
    var assets = A.db.assets.filter(function (a) { return a.company === rack.company && !mounted[a.id]; }).sort(function (a, b) { return a.name.localeCompare(b.name); }).map(function (a) { return [a.id, a.name]; });
    A.modal({ title: 'Unit ' + unit + ' of ' + rack.name, body: A.field('Device', 'asset', cur.a || '', { type: 'select', options: [['', 'No device']].concat(assets) }) + A.field('Or reserved for', 'label', cur.r || '') +
        A.field('Units, counting up from ' + unit, 'span', span, { required: true }) + note('Leave both empty to clear the unit. A device can be in one rack only.'),
      onSubmit: function (v) {
        var n = int(v.span), label = v.label.trim(), units = {};
        if (isNaN(n) || n < 1 || unit + n - 1 > top) { A.toast('Enter 1 to ' + (top - unit + 1) + ' units'); return false; }
        if (v.asset && label) { A.toast('Choose a device or a reservation, not both'); return false; }
        Object.keys(rack.units).forEach(function (u) { var x = rack.units[u]; units[u] = x.a ? { assetId: x.a } : { label: x.r }; });
        for (var i = unit; i < unit + Math.max(n, span); i++) {
          var other = rack.units[i] || {};
          if (i >= unit + n) { delete units[i]; continue; }
          if (i > unit && (other.a || other.r) && !(cur.a && other.a === cur.a)) { A.toast('Unit ' + i + ' is already in use'); return false; }
          if (v.asset) units[i] = { assetId: v.asset }; else if (label) units[i] = { label: label }; else delete units[i];
        }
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
      case 'subnet-del':
        var url = '/api/networks/' + enc(d('id')) + '/subnets/' + enc(d('key'));
        A.confirm('Delete subnet', 'Delete this subnet? Its addresses count as free again.', 'Delete', function () { commit(Api.del(url), 'Subnet deleted'); });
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
