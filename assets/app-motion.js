/* Motion that shows what just happened.
   The page is drawn anew after most clicks, so an effect tied to a new element would play every time. Here a part of the page says
   what it is and how it stands, for example data-live="gauge run:12" data-is="0.35", and after each drawing the effect of its kind
   (the first word) gets a call when it stands differently than before:
     A.live.gauge = function (el, is, was, o) { ... }      A.live.gear.gone = function (el, o) { ... }  (it is no longer there)
   was: how it stood, or undefined when it was not there. o.old: the element of then. o.before: all that stood on this page just
   before, by data-live. o.late: how long ago it happened, in ms; a page drawn anew halfway calls again, and the effect goes on
   from there. Nothing is called when somebody has just come to a page. A.calm() is true for people who turned motion off: each
   effect then only fades. */
(function () {
  'use strict';
  var A = window.App, live = A.live = {}, seen = null, page = '', GOES_ON = 2000, still = matchMedia('(prefers-reduced-motion: reduce)');
  A.calm = function () { return still.matches || !Element.prototype.animate; };
  /* element.animate, begun `late` ms ago. */
  A.play = function (el, frames, o, late) { var a = el.animate(frames, o); if (late) a.currentTime = late; return a; };

  var after0 = A.afterRender;
  A.afterRender = function () {
    if (after0) after0.apply(this, arguments);
    var here = location.hash.split('?')[0], before = page === here ? seen : null, now = {}, t = performance.now(), calls = [];
    [].forEach.call(document.querySelectorAll('#app [data-live]'), function (el) {
      var k = el.getAttribute('data-live'), is = el.getAttribute('data-is'), b = before && before[k], m = now[k] = { el: el, is: is, t: -Infinity };
      if (!before) return;
      if (b && b.is === is) { m.t = b.t; m.was = b.was; m.old = b.old; m.before = b.before; } else { m.t = t; m.was = b ? b.is : undefined; m.old = b && b.el; m.before = before; }
      if (t - m.t < GOES_ON) calls.push([k, m]); else m.old = m.before = null;
    });
    for (var k in before) if (!now[k]) { var gone = (live[k.split(' ')[0]] || {}).gone; if (gone) gone(before[k].el, { now: now }); }
    seen = now; page = here;
    calls.forEach(function (c) { var f = live[c[0].split(' ')[0]], m = c[1]; if (f) f(m.el, m.is, m.was, { key: c[0], old: m.old, before: m.before, late: t - m.t }); });
  };

  /* ================= the arch as a gauge ================= */
  /* The ball rolls to its place with the orange behind it. At 100 % of something that can be finished (data-lap) it runs on, once
     round the front and over the whole arch, and light crosses the metal behind it. */
  var rolls = {}, frame = 0, LAP = 1.9;
  function draw(el, d) {
    var p = Math.min(1, d), g = A.gaugeAt(p), light = el.querySelector('.gauge__light'), shine = 0;
    if (d > 1) {
      var a = (d - 1) / LAP * 2 * Math.PI;
      if (a < Math.PI) g = { x: 110 + 88 * Math.cos(a), y: 112 + 22 * Math.sin(a), s: 1 + 0.5 * Math.sin(a) };
      else { var q = Math.min(1, a / Math.PI - 1), tail = Math.min(26, q * 100); g = A.gaugeAt(q); shine = q < 1 ? 1 : 0; light.setAttribute('stroke-dasharray', tail.toFixed(1) + ' 200'); light.setAttribute('stroke-dashoffset', (tail - q * 100).toFixed(1)); }
    }
    el.querySelector('.gauge__fill').setAttribute('stroke-dasharray', (p * 100).toFixed(1) + ' 200');
    el.querySelector('.gauge__ball').setAttribute('transform', 'translate(' + g.x.toFixed(1) + ' ' + g.y.toFixed(1) + ') scale(' + (g.s || 1).toFixed(3) + ')');
    light.style.opacity = shine;
  }
  function tick(t) {
    frame = 0;
    Object.keys(rolls).forEach(function (k) {
      var r = rolls[k], x = Math.min(1, Math.max(0, (t - r.t) / r.ms)); if (!r.el.isConnected) { delete rolls[k]; return; }
      /* On the way it slows down; at the end of a normal roll the ball rocks back once, as on the sign-in page. */
      r.at = r.end > 1 ? r.from + (r.end - r.from) * (x < 0.5 ? 2 * x * x : 1 - Math.pow(2 - 2 * x, 2) / 2)
        : r.from + (r.end - r.from) * (x < 0.8 ? 1 - Math.pow(1 - x / 0.8, 3) : 1 - 0.05 * Math.sin(Math.PI * (x - 0.8) / 0.2));
      draw(r.el, r.at); if (x < 1) frame = 1; else { delete rolls[k]; draw(r.el, Math.min(1, r.end)); if (r.end > 1) glow(r.el); }
    });
    if (frame) frame = requestAnimationFrame(tick);
  }
  function glow(el) {
    var l = el.querySelector('.gauge__light'); l.setAttribute('stroke-dasharray', '100 200'); l.setAttribute('stroke-dashoffset', 0);
    l.animate([{ opacity: 0 }, { opacity: 0.85, offset: 0.25 }, { opacity: 0 }], { duration: 620, easing: 'ease-out' });
  }
  live.gauge = function (el, is, was, o) {
    var k = o.key, r = rolls[k], to = +is, done = to === 1 && el.hasAttribute('data-lap');
    if (was === undefined) return;
    if (A.calm()) { if (o.late) return; el.querySelector('.gauge__ball').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260 }); if (done) glow(el); return; }
    if (!o.late) { var from = r ? Math.min(1, r.at) : +was, end = done ? 1 + LAP : to; r = rolls[k] = { from: from, at: from, end: end, t: performance.now(), ms: done ? 1500 : 480 + 520 * Math.abs(to - from) }; }
    if (!r) return;
    r.el = el; draw(el, r.at); if (!frame) frame = requestAnimationFrame(tick);
  };

  /* ================= steps of a process ================= */
  /* A finished step turns its number over to orange, and light runs down the line to the next one. */
  live.step = function (el, is, was, o) {
    if (was === undefined) return;
    var n = el.querySelector('.flow__n'), css = getComputedStyle(document.documentElement), v = function (x) { return css.getPropertyValue(x).trim(); }, off = { backgroundColor: v('--chip'), color: '#fff' }, on = { backgroundColor: v('--accent'), color: v('--on-accent') };
    function turn(deg, look, at) { return { transform: 'perspective(220px) rotateY(' + deg + 'deg)', backgroundColor: look.backgroundColor, color: look.color, offset: at }; }
    if (is !== '1' || A.calm()) { A.play(n, is === '1' ? [off, on] : [on, off], { duration: 220 }, o.late); return; }
    A.play(n, [turn(0, off, 0), turn(90, off, 0.45), turn(-90, on, 0.45), turn(0, on, 1)], { duration: 420, easing: 'ease-in-out' }, o.late);
    var next = el.nextElementSibling; if (!next || !el.animate) return;
    var far = el.offsetHeight - 38, ms = Math.min(700, 320 + far * 0.9), run = document.createElement('i'); run.className = 'flow__light'; run.setAttribute('aria-hidden', 'true'); el.appendChild(run);
    A.play(el, [{ backgroundSize: '100% 0%' }, { backgroundSize: '100% 100%' }], { duration: ms, delay: 260, fill: 'backwards', easing: 'cubic-bezier(.5, 0, .5, 1)', pseudoElement: '::before' }, o.late);
    A.play(run, [{ transform: 'translateY(-20px)', opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.9 }, { transform: 'translateY(' + (far - 20) + 'px)', opacity: 0 }], { duration: ms, delay: 260, fill: 'both', easing: 'cubic-bezier(.5, 0, .5, 1)' }, o.late).finished.then(function () { run.remove(); }, function () {});
    A.play(next.querySelector('.flow__n'), [{ boxShadow: '0 0 0 0 ' + on.backgroundColor }, { boxShadow: '0 0 0 12px transparent' }], { duration: 520, delay: 200 + ms, easing: 'ease-out' }, o.late);
  };

  /* ================= light and dark ================= */
  /* The new look spreads from the button as a circle with an edge of bright metal. The page itself changes at once: this is a
     picture of before and after (a view transition), and where a browser has none, the look just changes. */
  A.spread = function (from, change) {
    if (!document.startViewTransition || document.hidden) return change();
    var root = document.documentElement, b = from.getBoundingClientRect(), x = b.width ? b.left + b.width / 2 : innerWidth, y = b.width ? b.top + b.height / 2 : 0, ring = null;
    if (A.calm()) { document.startViewTransition(change); return; }
    root.classList.add('is-spreading');
    var show = document.startViewTransition(function () {
      change();
      /* The picture behind the page is another one in the other look. A moment for it, or it would pop in afterwards. */
      var main = document.getElementById('main'), url = main && (/url\("([^"]+)"\)/.exec([getComputedStyle(main, '::before').backgroundImage, getComputedStyle(main).backgroundImage].join()) || [])[1], pic = new Image();
      if (!url) return; pic.src = url; return Promise.race([pic.decode().catch(function () {}), new Promise(function (ok) { setTimeout(ok, 250); })]);
    });
    show.ready.then(function () {
      /* Edge and circle grow by the same value, --far, drawn in the same frame. As a transform the edge would run ahead of the circle. */
      var far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + 60, how = { duration: 720, easing: 'cubic-bezier(.45, 0, .25, 1)', fill: 'both' }, grow = [{ '--far': '0px' }, { '--far': far + 'px' }];
      root.style.setProperty('--from', x + 'px ' + y + 'px'); ring = document.createElement('i'); ring.className = 'spread'; root.appendChild(ring);
      ring.animate(grow, how); root.animate(grow, Object.assign({ pseudoElement: '::view-transition-new(root)' }, how));
    }).catch(function () {});
    var end = function () { if (ring) ring.remove(); root.classList.remove('is-spreading'); root.style.removeProperty('--from'); };
    show.finished.then(end, end);
  };
})();
