/* The sky behind every step of signing in. atlas-sky.js picks the picture for the time of day and fades to the next one;
   this file puts it on the page, lets light and dark follow the picture instead of the person's own choice, and rolls the
   glass ball over the arch when the page first comes up. All of it is gone once somebody is signed in. */
(function () {
  'use strict';
  var A = window.App, PICS = 'assets/brand/img/sky/';
  var box = null, state = null, begun = false, rolled = false;

  /* Where the middle of the ball is along the top of the arch, in pixels of the 2560 x 1440 pictures. The last is its place. */
  var ROLL = [[-184, 523], [-34, 426], [67, 360], [180, 291], [274, 244], [376, 201], [478, 156], [586, 123], [693, 103], [780, 98], [859, 104], [916, 116], [967, 134], [1026.5, 152.5]];
  function rolling() {
    var last = ROLL[ROLL.length - 1], far = [0], out = [], all, n = 40;
    for (var i = 1; i < ROLL.length; i++) far.push(far[i - 1] + Math.hypot(ROLL[i][0] - ROLL[i - 1][0], ROLL[i][1] - ROLL[i - 1][1]));
    all = far[far.length - 1];
    function at(d) { var k = 1; while (k < far.length - 1 && far[k] < d) k++; var t = (d - far[k - 1]) / (far[k] - far[k - 1]), a = ROLL[k - 1], b = ROLL[k]; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
    for (var j = 0; j <= n; j++) {
      /* Slower the higher it gets, over the top, and one small rock back when it meets the arch in front. */
      var t = j / n, d = t < 0.82 ? 1 - Math.pow(1 - t / 0.82, 2.2) * (1 - 0.12 * t) : 1 - 0.016 * Math.sin(Math.PI * (t - 0.82) / 0.18), p = at(all * d);
      out.push({ transform: 'translate(' + ((p[0] - last[0]) / 25.6).toFixed(3) + '%,' + ((p[1] - last[1]) / 14.4).toFixed(3) + '%)' });
    }
    return out;
  }

  /* The orb in it orbits, inside the picture itself. The plain one is the same logo at rest. */
  function logo() { return PICS + 'logo-' + (A.dark() ? 'dark' : 'light') + (matchMedia('(prefers-reduced-motion: reduce)').matches ? '' : '-orbit') + '.svg'; }
  A.skyLogo = function () { return '<img src="' + logo() + '" alt="Atlas by Ariat Systems" width="240" height="90" data-sky-logo>'; };

  /* The time went on. The page is not drawn anew for it: that would empty a password somebody is typing. */
  function follow(e) {
    var s = e.detail, html = document.documentElement, turned = A.skyTheme && A.skyTheme !== s.theme;
    if (state && (state.phase !== s.phase || state.next !== s.next)) stop();
    state = s; A.skyTheme = s.theme;
    /* Halfway between a light and a dark picture neither ink reads well, so the picture calms down behind the form. */
    var turning = s.phase === 'predawn' || s.phase === 'golden';
    html.style.setProperty('--haze', turning ? Math.min(1, 2.5 * Math.min(s.blend, 1 - s.blend)).toFixed(3) : '0');
    if (!turned || !document.querySelector('main.auth')) return;
    html.setAttribute('data-theme', s.theme); A.applyAccent();
    var img = document.querySelector('[data-sky-logo]'); if (img) img.src = logo();
  }

  /* Before each drawing of the page: there on the sign-in steps, gone everywhere else. */
  A.openSky = function (on) {
    if (on === !!box) return;
    var html = document.documentElement;
    if (!on) {
      A.sky.destroy(); box.remove(); A.sky = box = state = A.skyTheme = null; begun = false;
      delete html.dataset.skyPhase; delete html.dataset.skyTheme; html.style.removeProperty('--haze'); return;
    }
    box = document.createElement('div'); box.className = 'sky'; box.setAttribute('aria-hidden', 'true');
    box.innerHTML = '<div class="sky__fit"><div class="sky__pics"></div></div>';
    var pics = box.querySelector('.sky__pics'); pics.addEventListener('atlas-sky', follow);
    A.sky = AtlasSky.mount(pics, { images: PICS });
  };

  function stop() { if (box) [].forEach.call(box.querySelectorAll('.sky__stage, .sky__shade'), function (x) { x.remove(); }); }

  /* After each drawing: the same sky moves along, so a next step does not start it again. The form can be used all the while. */
  A.arrive = function () {
    var page = document.querySelector('main.auth'); if (!page || !box) return;
    page.insertBefore(box, page.firstChild);
    if (begun) return; begun = true;
    var mine = box, first = !rolled; rolled = true;
    var pictures = Promise.all([].map.call(box.querySelectorAll('.sky__pics img'), function (i) { return i.decode(); }));
    var plain = function () { var show = function () { mine.classList.add('is-in'); }; pictures.then(show, function () { /* no picture: its tone stays */ }); };
    if (!first || !Element.prototype.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return plain();
    /* During a fade two pictures lie on each other, and so do their balls and what is behind them. */
    var both = [[state.phase, 1], [state.next, state.blend]].filter(function (x) { return x[1] > 0; });
    if (state.blend === 1) both.shift();
    var behind = Promise.all(both.map(function (x) { var i = new Image(); i.src = PICS + x[0] + '-behind.webp'; return i.decode(); }));
    /* Slow line or a piece missing: the picture fades in as soon as it is there, without the show. */
    Promise.race([Promise.all([pictures, behind]), new Promise(function (_, no) { setTimeout(no, 2500); })]).then(function () {
      if (mine !== box) return;
      var stage = document.createElement('div'), roll = document.createElement('i'), shade = document.createElement('div');
      stage.className = 'sky__stage'; roll.className = 'sky__roll'; shade.className = 'sky__shade';
      var piece = function (name, src, strength) { var x = document.createElement('b'); x.className = name; x.style.backgroundImage = 'url("' + src + '")'; x.style.opacity = strength; return x; };
      both.forEach(function (x) {
        stage.appendChild(piece('sky__behind', PICS + x[0] + '-behind.webp', x[1]));
        roll.appendChild(piece('sky__ball', mine.querySelector('img[src$="/' + x[0] + '.webp"]').currentSrc, x[1]));
      });
      stage.appendChild(roll); mine.firstChild.appendChild(stage); mine.appendChild(shade);
      mine.classList.add('is-in', 'is-lit');
      shade.animate([{ transform: 'translateX(-38%)' }, { transform: 'translateX(60%)' }], { duration: 1100, easing: 'cubic-bezier(.3, 0, .2, 1)', fill: 'both' });
      roll.animate(rolling(), { duration: 1500, fill: 'both' }).finished.then(function () { return stage.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: 'forwards' }).finished; }).then(stop, stop);
    }, plain);
  };
})();
