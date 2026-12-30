/* The Atlas orb: the assistant's face on every page. It rests at the left or right edge, at any height, and is dragged
   there or moved with the arrow keys. The conversation opens beside it. Distances are in the page's own pixels, which
   are --ui times larger than the pixels of the pointer. */
(function () {
  'use strict';
  var EDGE = 16, GAP = 10, TALL = 560, MAX = 640, GLIDE = 0.3, BOUNCE = 0.12, THROW = 0.16, SLACK = 6, STEP = 0.12, AWAKE = 4500, HERE = document.currentScript.src;
  function clamp(v, lo, hi) { return Math.min(Math.max(v, lo), Math.max(lo, hi)); }
  /* One exact step of a damped spring, stable at any frame time. */
  function step(a, dt) {
    var om = 2 * Math.PI / GLIDE, z = 1 - BOUNCE, from = a.v - a.to, wd = om * Math.sqrt(1 - z * z), e = Math.exp(-z * om * dt), b = (a.speed + z * om * from) / wd, c = Math.cos(wd * dt), s = Math.sin(wd * dt);
    a.v = a.to + e * (from * c + b * s); a.speed = e * ((b * wd - z * om * from) * c - (from * wd + z * om * b) * s);
  }
  function rests(a) { return Math.abs(a.v - a.to) < 0.1 && Math.abs(a.speed) < 2; }

  /* o: { side: 'right' | 'left', at: 0 (top) to 1 (bottom), moved(side, at) }. */
  window.App.orb = function (shell, orb, card, o) {
    var side = o.side === 'left' ? 'left' : 'right', at = o.at >= 0 && o.at <= 1 ? o.at : 1, x = { v: 0, speed: 0, to: 0 }, y = { v: 0, speed: 0, to: 0 }, frame = 0, last = 0, dragged = false, end = null, calm = matchMedia('(prefers-reduced-motion: reduce)'), phone = matchMedia('(max-width: 760px)');
    function zoom() { return parseFloat(getComputedStyle(document.body).zoom) || 1; }
    function room() { return { x: shell.clientWidth - orb.offsetWidth - EDGE, y: shell.clientHeight - orb.offsetHeight - EDGE }; }
    function write() { orb.style.transform = 'translate3d(' + x.v.toFixed(2) + 'px,' + y.v.toFixed(2) + 'px,0)'; }
    function tick(now) {
      var dt = Math.min(Math.max(now - last, 0) / 1000, 1 / 30); last = now; step(x, dt); step(y, dt);
      var done = rests(x) && rests(y); if (done) { x.v = x.to; y.v = y.to; x.speed = y.speed = 0; }
      write(); frame = done ? 0 : requestAnimationFrame(tick);
    }
    function go(tx, ty, quick) {
      x.to = tx; y.to = ty;
      if (quick || calm.matches) { cancelAnimationFrame(frame); frame = 0; x.v = tx; y.v = ty; x.speed = y.speed = 0; return write(); }
      if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick); }
    }
    /* To its place at the edge, and the conversation beside it: level with the orb as far as there is room for it. */
    function settle(quick) {
      if (end || !shell.clientHeight) return;
      EDGE = phone.matches ? 6 : 16; /* the margin the page keeps for it: app.css */
      var r = room(), h = shell.clientHeight, ty = EDGE + at * Math.max(0, r.y - EDGE), least = Math.min(TALL, h - 2 * EDGE), low = at >= 0.5;
      var gap = clamp(low ? h - ty - orb.offsetHeight : ty, EDGE, h - EDGE - least);
      go(side === 'right' ? r.x : EDGE, ty, quick);
      shell.setAttribute('data-side', side); shell.setAttribute('data-at', low ? 'low' : 'high');
      card.style.setProperty('--gap', gap + 'px'); card.style.maxHeight = Math.min(MAX, h - gap - EDGE) + 'px';
      card.style.setProperty('--beside', orb.offsetWidth + EDGE + GAP + 'px');
    }
    function down(e) {
      if (end || e.button !== 0) return; dragged = false;
      var z = zoom(), start = { x: e.clientX, y: e.clientY }, from = { x: x.v, y: y.v }, prev = { x: e.clientX, y: e.clientY, t: e.timeStamp }, speed = { x: 0, y: 0 };
      function move(ev) {
        if (ev.pointerId !== e.pointerId) return;
        if (!dragged) { if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < SLACK) return; dragged = true; shell.setAttribute('data-dragging', ''); orb.setPointerCapture(e.pointerId); }
        var r = room(), dt = Math.max(ev.timeStamp - prev.t, 1) / 1000; speed = { x: (ev.clientX - prev.x) / z / dt, y: (ev.clientY - prev.y) / z / dt }; prev = { x: ev.clientX, y: ev.clientY, t: ev.timeStamp };
        go(clamp(from.x + (ev.clientX - start.x) / z, 0, r.x + EDGE), clamp(from.y + (ev.clientY - start.y) / z, 0, r.y + EDGE), true);
      }
      function up(ev) {
        if (ev.pointerId !== e.pointerId) return; end(); if (!dragged) return;
        if (ev.type === 'pointerup') {
          /* A flick carries on, unless the pointer had come to rest first. */
          var on = ev.timeStamp - prev.t < 80 ? THROW : 0, r = room(); x.speed = on ? speed.x : 0; y.speed = on ? speed.y : 0;
          side = x.v + speed.x * on < r.x / 2 ? 'left' : 'right'; at = clamp((y.v + speed.y * on - EDGE) / Math.max(1, r.y - EDGE), 0, 1); o.moved(side, at);
        }
        settle();
      }
      function key(ev) { if (ev.key !== 'Escape' || !dragged) return; ev.preventDefault(); ev.stopPropagation(); end(); settle(); }
      var l = [['pointermove', move], ['pointerup', up], ['pointercancel', up], ['keydown', key]];
      end = function () { l.forEach(function (p) { window.removeEventListener(p[0], p[1], true); }); shell.removeAttribute('data-dragging'); end = null; };
      l.forEach(function (p) { window.addEventListener(p[0], p[1], true); });
    }
    orb.addEventListener('pointerdown', down);
    /* Letting go of it after a drag is not a press. */
    shell.addEventListener('click', function (e) { if (dragged && e.detail && orb.contains(e.target)) { e.stopPropagation(); e.preventDefault(); } dragged = false; }, true);
    orb.addEventListener('keydown', function (e) {
      if (!/^Arrow/.test(e.key) || e.ctrlKey || e.metaKey || e.altKey) return; e.preventDefault();
      if (e.key === 'ArrowLeft') side = 'left'; else if (e.key === 'ArrowRight') side = 'right'; else at = clamp(at + (e.key === 'ArrowUp' ? -STEP : STEP), 0, 1);
      o.moved(side, at); settle();
    });
    new ResizeObserver(function () { settle(true); }).observe(shell);
    settle(true);

    /* ---------- its picture: loaded when it is first needed, and still while nothing happens ---------- */
    var figure = null, state = 'idle', timer = 0, canvas = orb.querySelector('canvas');
    function draw(rest) { if (figure) figure.set({ state: state, rest: rest }); }
    function wake() { clearTimeout(timer); draw(false); if (state !== 'thinking' && state !== 'speaking') timer = setTimeout(function () { draw(true); }, AWAKE); }
    import(new URL('orb/atlas-motion.js', HERE).href).then(function (m) { figure = m.runMascot(canvas); wake(); orb.classList.add('is-drawn'); }).catch(function (e) { console.warn('The orb stays a plain picture.', e); });
    orb.addEventListener('pointerenter', wake); orb.addEventListener('focus', wake);
    return { settle: settle, wake: wake, mood: function (s) { if (s === state && s !== 'listening') return; state = s; wake(); }, side: function () { return side; }, low: function () { return at >= 0.5; } };
  };
})();
