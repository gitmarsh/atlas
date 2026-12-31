/* Atlas sky: a background that follows the time of day.
 *
 *   const sky = AtlasSky.mount(document.querySelector('#sky'), {
 *     images: '/images/',              // folder holding the .webp files
 *     latitude: 51.5, longitude: 0 // optional: follow the real sunrise and sunset
 *   });
 *
 *   sky.setTime(18.5)  preview 6:30 pm     sky.setTime(null)  back to the clock
 *   sky.destroy()      remove it
 *
 * On every update the root element gets data-sky-phase and data-sky-theme ("light" or "dark"),
 * and the container fires an "atlas-sky" event with { phase, next, blend, theme }.
 */
(function (root) {
  'use strict';

  const DARK = { predawn: 1, sunset: 1, evening: 1, night: 1 };
  const DAY = 1440;
  const wrap = (m) => ((m % DAY) + DAY) % DAY;

  // Sunrise and sunset in local minutes after midnight (NOAA formula). Null if the sun never rises or sets.
  function sunTimes(date, lat, lng) {
    const rad = Math.PI / 180;
    const day = Math.floor((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(date.getFullYear(), 0, 0)) / 864e5);
    const g = (2 * Math.PI / 365) * (day - 1);
    const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const dec = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    const c = Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(dec)) - Math.tan(lat * rad) * Math.tan(dec);
    if (!(c > -1 && c < 1)) return null;
    const ha = Math.acos(c) / rad, tz = date.getTimezoneOffset();
    return { sunrise: wrap(720 - 4 * (lng + ha) - eq - tz), sunset: wrap(720 - 4 * (lng - ha) - eq - tz) };
  }

  // When each picture starts, in minutes after midnight.
  function schedule(sunrise, sunset) {
    const noon = (sunrise + sunset) / 2;
    return [
      ['predawn', sunrise - 60],
      ['dawn', sunrise - 10],
      ['morning', sunrise + 90],
      ['midday', noon - 90],
      ['golden', sunset - 90],
      ['sunset', sunset - 10],
      ['evening', sunset + 30],
      ['night', sunset + 90]
    ];
  }

  function stateAt(minutes, times, blendMinutes) {
    const n = times.length;
    for (let i = 0; i < n; i++) {
      const start = times[i][1], length = wrap(times[(i + 1) % n][1] - start), into = wrap(minutes - start);
      if (into < length) {
        const before = times[(i + n - 1) % n][0], now = times[i][0];
        const t = Math.min(1, into / Math.min(blendMinutes, length)), blend = t * t * (3 - 2 * t);
        return { phase: before, next: now, blend, theme: DARK[blend < 0.5 ? before : now] ? 'dark' : 'light' };
      }
    }
  }

  function mount(el, options) {
    const o = Object.assign({ images: 'images/', sunrise: 7, sunset: 19, blendMinutes: 25, position: 'left center' }, options);
    const layers = {};
    let preview = null;
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    el.style.overflow = 'hidden';
    el.setAttribute('aria-hidden', 'true');

    function layer(name) {
      if (layers[name]) return layers[name];
      const img = new Image();
      img.alt = '';
      img.decoding = 'async';
      img.sizes = '(max-width: 760px) 640px, 100vw';
      img.srcset = `${o.images}${name}-small.webp 1280w, ${o.images}${name}.webp 2560w`;
      img.src = `${o.images}${name}.webp`;
      img.style.cssText = `position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:${o.position};opacity:0`;
      el.appendChild(img);
      return (layers[name] = img);
    }

    function update() {
      const d = new Date();
      const real = o.latitude != null && o.longitude != null ? sunTimes(d, o.latitude, o.longitude) : null;
      const times = real ? schedule(real.sunrise, real.sunset) : schedule(o.sunrise * 60, o.sunset * 60);
      const now = preview == null ? d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60 : wrap(preview * 60);
      const s = stateAt(now, times, o.blendMinutes);
      if (s.blend < 1) layer(s.phase);
      if (s.blend > 0) layer(s.next);
      for (const name in layers) {
        layers[name].style.opacity = name === s.next ? s.blend : name === s.phase && s.blend < 1 ? 1 : 0;
        layers[name].style.zIndex = name === s.next ? 2 : 1;
      }
      const html = document.documentElement;
      html.dataset.skyPhase = s.blend < 0.5 ? s.phase : s.next;
      html.dataset.skyTheme = s.theme;
      el.dispatchEvent(new CustomEvent('atlas-sky', { detail: s, bubbles: true }));
      return s;
    }

    const timer = setInterval(update, 20000);
    const wake = () => { if (!document.hidden) update(); };
    document.addEventListener('visibilitychange', wake);
    update();

    return {
      update,
      setTime(hours) { preview = hours; return update(); },
      destroy() {
        clearInterval(timer);
        document.removeEventListener('visibilitychange', wake);
        for (const name in layers) layers[name].remove();
      }
    };
  }

  root.AtlasSky = { mount, schedule, stateAt, sunTimes };
})(typeof globalThis !== 'undefined' ? globalThis : window);
