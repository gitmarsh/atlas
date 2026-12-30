/* A panel that is docked on the right, floats where it is dropped, or lies as a bar at the bottom. Two springs, one
   frame loop, and nothing but the panel's transform changes while it moves. Distances are measured from the right edge
   and in the page's own pixels, which are --ui times larger than the pixels of the pointer. */
(function () {
  'use strict';
  var EDGE = 12, SIDE = 40, FOOT = 96, PULL = 48, GLIDE = 0.26, BOUNCE = 0.12, THROW = 0.16, STEP = 16, FAR = 64;
  function clamp(v, lo, hi) { return Math.min(Math.max(v, lo), Math.max(lo, hi)); }
  /* One exact step of a damped spring, stable at any frame time. */
  function step(a, dt) {
    var om = 2 * Math.PI / GLIDE, z = 1 - BOUNCE, from = a.v - a.to, wd = om * Math.sqrt(1 - z * z), e = Math.exp(-z * om * dt), b = (a.speed + z * om * from) / wd, c = Math.cos(wd * dt), s = Math.sin(wd * dt);
    a.v = a.to + e * (from * c + b * s); a.speed = e * ((b * wd - z * om * from) * c - (from * wd + z * om * b) * s);
  }
  function rests(a) { return Math.abs(a.v - a.to) < 0.1 && Math.abs(a.speed) < 2; }

  /* o: { width, height, mode, spot, handle, on(mode, spot) }. The modes are docked, floating and bar. */
  window.App.dock = function (shell, panel, o) {
    var mode = o.mode, spot = o.spot || { x: 40, y: 28 }, x = { v: 0, speed: 0, to: 0 }, y = { v: 0, speed: 0, to: 0 }, frame = 0, last = 0, end = null, calm = matchMedia('(prefers-reduced-motion: reduce)');
    function zoom() { return parseFloat(getComputedStyle(document.body).zoom) || 1; }
    function write() { panel.style.transform = mode === 'bar' ? '' : 'translate3d(' + (-x.v).toFixed(2) + 'px,' + y.v.toFixed(2) + 'px,0)'; }
    function still(a, to) { a.v = a.to = to; a.speed = 0; }
    function tick(now) {
      var dt = Math.min(Math.max(now - last, 0) / 1000, 1 / 30); last = now; step(x, dt); step(y, dt);
      var done = rests(x) && rests(y); if (done) { still(x, x.to); still(y, y.to); }
      write(); frame = done ? 0 : requestAnimationFrame(tick);
    }
    function jump(tx, ty) { cancelAnimationFrame(frame); frame = 0; still(x, tx); still(y, ty); write(); }
    function glide(tx, ty) { if (calm.matches) return jump(tx, ty); x.to = tx; y.to = ty; if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick); } }
    function room() { var w = shell.clientWidth, h = shell.clientHeight; return { x: w - Math.min(o.width, w - 2 * EDGE) - EDGE, y: h - Math.min(o.height, h - 2 * EDGE) - EDGE }; }
    function near(what) { if (what) shell.setAttribute('data-near', what); else shell.removeAttribute('data-near'); }
    function set(m) { mode = m; shell.setAttribute('data-mode', m); o.on(m, spot); }
    function dock() { var was = mode; near(); set('docked'); if (was === 'bar') jump(0, 0); else glide(0, 0); }
    function bar() { near(); set('bar'); jump(0, 0); }
    function float(tx, ty, at) { var r = room(), was = mode; spot = { x: clamp(tx, EDGE, r.x), y: clamp(ty, EDGE, r.y) }; near(); set('floating'); if (at || was === 'bar') jump(spot.x, spot.y); else glide(spot.x, spot.y); }
    /* The window changed, or the panel was just shown: back to its place, as far as there is room. */
    function fit(quick) { if (mode !== 'floating' || end || !shell.clientWidth) return; var r = room(); (quick ? jump : glide)(clamp(spot.x, EDGE, r.x), clamp(spot.y, EDGE, r.y)); }

    function down(e) {
      var t = e.target.closest(o.handle); if (end || e.button !== 0 || !t || (e.target.closest('button, a, input') && !e.target.closest('[data-grip]'))) return;
      e.preventDefault();
      var z = zoom(), r = room(), start = { x: e.clientX, y: e.clientY, t: e.timeStamp }, from = { x: x.v, y: y.v, mode: mode, spot: spot }, speed = { x: 0, y: 0 }, loose = mode === 'floating';
      function foot(ev) { return (shell.getBoundingClientRect().bottom - ev.clientY) / z < FOOT; }
      function move(ev) {
        if (ev.pointerId !== e.pointerId) return;
        var dx = (start.x - ev.clientX) / z, dy = (ev.clientY - start.y) / z;
        if (!loose && mode === 'bar') { /* lifted off the bottom: it comes along under the pointer */
          if (foot(ev)) return;
          var b = shell.getBoundingClientRect(); float((b.right - ev.clientX) / z - o.width / 2, (ev.clientY - b.top) / z - 20, true);
          loose = true; from.x = x.v; from.y = y.v; start = { x: ev.clientX, y: ev.clientY, t: ev.timeStamp }; return;
        }
        if (!loose) { if (dx <= PULL) return glide(Math.max(dx, 0) * 0.4, dy * 0.12); loose = true; set('floating'); }
        var dt = Math.max(ev.timeStamp - start.t, 1) / 1000, tx = clamp(from.x + dx, 0, r.x), ty = clamp(from.y + dy, EDGE, r.y);
        speed = { x: (tx - x.to) / dt, y: (ty - y.to) / dt }; start.t = ev.timeStamp;
        near(foot(ev) ? 'bar' : tx < SIDE ? 'side' : ''); glide(tx, ty);
      }
      function up(ev) {
        if (ev.pointerId !== e.pointerId) return; end();
        if (!loose) return mode === 'bar' ? near() : glide(0, 0);
        if (ev.type === 'pointerup' && foot(ev)) return bar();
        if (x.to < SIDE) return dock();
        /* A flick carries on, unless the pointer had come to rest first. */
        var on = ev.timeStamp - start.t < 80 ? THROW : 0; float(x.to + speed.x * on, y.to + speed.y * on);
      }
      function key(ev) { if (ev.key !== 'Escape') return; ev.preventDefault(); ev.stopPropagation(); end(); near(); spot = from.spot; if (from.mode === 'bar') return bar(); if (from.mode === 'docked') return dock(); float(from.x, from.y); }
      var l = [['pointermove', move], ['pointerup', up], ['pointercancel', up], ['keydown', key]];
      end = function () { l.forEach(function (p) { window.removeEventListener(p[0], p[1], true); }); shell.removeAttribute('data-dragging'); end = null; };
      l.forEach(function (p) { window.addEventListener(p[0], p[1], true); }); shell.setAttribute('data-dragging', '');
    }
    /* On the grip: Left takes it off the edge, the arrows move it, Right at the edge docks it, Down at the foot makes it a bar. */
    function keys(e) {
      var d = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!d || !e.target.closest('[data-grip]')) return;
      e.preventDefault(); var s = e.shiftKey ? FAR : STEP, r = room();
      if (mode === 'docked') { if (e.key === 'ArrowLeft') float(spot.x, spot.y); else if (e.key === 'ArrowDown') bar(); return; }
      if (mode === 'bar') { if (e.key === 'ArrowUp') float(spot.x, spot.y); else if (e.key === 'ArrowRight') dock(); return; }
      if (e.key === 'ArrowRight' && x.to <= EDGE) return dock();
      if (e.key === 'ArrowDown' && y.to >= Math.max(EDGE, r.y)) return bar();
      float(x.to + d[0] * s, y.to + d[1] * s);
    }
    panel.addEventListener('pointerdown', down); panel.addEventListener('keydown', keys);
    new ResizeObserver(function () { fit(); }).observe(shell);
    shell.setAttribute('data-mode', mode); fit(true);
    return { mode: function () { return mode; }, fit: fit, to: function (m) { if (m === 'floating') float(spot.x, spot.y); else if (m === 'bar') bar(); else dock(); } };
  };
})();
