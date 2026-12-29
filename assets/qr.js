/* QR codes as SVG (ISO/IEC 18004): byte mode, error correction M, versions 1 to 20 (up to 666 bytes).
   Drawn here, so that a two-factor key never travels to a QR service. */
(function () {
  'use strict';
  var ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26]; /* check bytes per block */
  var BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16];
  /* GF(256) with the polynomial 0x11D */
  var EXP = [], LOG = [];
  for (var i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11D; }
  function mul(a, b) { return a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0; }
  function divisor(n) {
    var g = [1];
    for (var i = 0; i < n; i++) { var next = g.concat([0]); for (var j = 0; j < g.length; j++) next[j + 1] ^= mul(g[j], EXP[i]); g = next; }
    return g.slice(1);
  }
  function check(data, g) {
    var r = g.map(function () { return 0; });
    data.forEach(function (b) { var f = b ^ r.shift(); r.push(0); g.forEach(function (c, i) { r[i] ^= mul(c, f); }); });
    return r;
  }
  function modules(v) { /* cells left for data and check bits */
    var n = (16 * v + 128) * v + 64;
    if (v >= 2) { var a = Math.floor(v / 7) + 2; n -= (25 * a - 10) * a - 55; if (v >= 7) n -= 36; }
    return n;
  }
  function room(v) { return (modules(v) >> 3) - ECC[v] * BLOCKS[v]; }

  function codewords(bytes, v) {
    var bits = [], put = function (value, n) { for (var i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1); }, cap = room(v) * 8;
    put(4, 4); put(bytes.length, v < 10 ? 8 : 16); bytes.forEach(function (b) { put(b, 8); });
    put(0, Math.min(4, cap - bits.length)); while (bits.length % 8) bits.push(0);
    for (var pad = 0xEC; bits.length < cap; pad ^= 0xEC ^ 0x11) put(pad, 8);
    var data = []; for (var i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    /* Split into blocks, the short ones first, then take one byte of each in turn. */
    var total = modules(v) >> 3, n = BLOCKS[v], short = n - total % n, len = Math.floor(total / n) - ECC[v], g = divisor(ECC[v]), blocks = [], at = 0;
    for (var b = 0; b < n; b++) { var d = data.slice(at, at += len + (b < short ? 0 : 1)); blocks.push([d, check(d, g)]); }
    var out = [];
    for (var k = 0; k <= len; k++) blocks.forEach(function (bl) { if (k < bl[0].length) out.push(bl[0][k]); });
    for (k = 0; k < ECC[v]; k++) blocks.forEach(function (bl) { out.push(bl[1][k]); });
    return out;
  }

  var MASKS = [function (r, c) { return (r + c) % 2; }, function (r) { return r % 2; }, function (r, c) { return c % 3; }, function (r, c) { return (r + c) % 3; },
    function (r, c) { return (Math.floor(r / 2) + Math.floor(c / 3)) % 2; }, function (r, c) { return r * c % 2 + r * c % 3; },
    function (r, c) { return (r * c % 2 + r * c % 3) % 2; }, function (r, c) { return ((r + c) % 2 + r * c % 3) % 2; }];

  function penalty(m) {
    var n = m.length, score = 0, dark = 0;
    var line = function (get) {
      var run = 0, last = -1, s = '';
      for (var i = 0; i < n; i++) { var v = get(i); s += v; if (v === last) { run++; if (run === 5) score += 3; else if (run > 5) score++; } else { run = 1; last = v; } }
      for (var j = 0; j + 11 <= n; j++) { var p = s.substr(j, 11); if (p === '10111010000' || p === '00001011101') score += 40; }
    };
    for (var r = 0; r < n; r++) {
      (function (r) { line(function (i) { return m[r][i]; }); line(function (i) { return m[i][r]; }); })(r);
      for (var c = 0; c < n; c++) { dark += m[r][c]; if (r && c && m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) score += 3; }
    }
    return score + Math.floor(Math.abs(dark * 20 / (n * n) - 10)) * 10;
  }

  /* The code as rows of 0 and 1. */
  function make(text) {
    var bytes = Array.prototype.slice.call(new TextEncoder().encode(text)), v = 1;
    while (v <= 20 && room(v) * 8 < 4 + (v < 10 ? 8 : 16) + bytes.length * 8) v++;
    if (v > 20) throw new Error('Too long for a QR code');
    var n = 17 + 4 * v, m = [], fixed = [];
    for (var r = 0; r < n; r++) { m.push([]); fixed.push([]); for (var c = 0; c < n; c++) { m[r].push(0); fixed[r].push(false); } }
    var set = function (r, c, on) { if (r >= 0 && c >= 0 && r < n && c < n) { m[r][c] = on ? 1 : 0; fixed[r][c] = true; } };
    var square = function (r0, c0, reach, light) { for (var dr = -reach; dr <= reach; dr++) for (var dc = -reach; dc <= reach; dc++) set(r0 + dr, c0 + dc, light.indexOf(Math.max(Math.abs(dr), Math.abs(dc))) < 0); };
    for (var i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    square(3, 3, 4, [2, 4]); square(3, n - 4, 4, [2, 4]); square(n - 4, 3, 4, [2, 4]);
    if (v > 1) {
      var count = Math.floor(v / 7) + 2, step = Math.floor((v * 8 + count * 3 + 5) / (count * 4 - 4)) * 2, pos = [6];
      for (var p = n - 7; pos.length < count; p -= step) pos.splice(1, 0, p);
      pos.forEach(function (a, i) { pos.forEach(function (b, j) { if (!(i === 0 && j === 0 || i === 0 && j === count - 1 || i === count - 1 && j === 0)) square(a, b, 2, [1]); }); });
    }
    if (v >= 7) {
      var rem = v; for (i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
      var vb = v << 12 | rem;
      for (i = 0; i < 18; i++) { var a = n - 11 + i % 3, b = Math.floor(i / 3); set(a, b, vb >>> i & 1); set(b, a, vb >>> i & 1); }
    }
    var format = function (mask) {
      var rem = mask; for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537); /* level M is 00 */
      var f = (mask << 10 | rem) ^ 0x5412, bit = function (i) { return f >>> i & 1; };
      for (i = 0; i <= 5; i++) set(i, 8, bit(i));
      set(7, 8, bit(6)); set(8, 8, bit(7)); set(8, 7, bit(8));
      for (i = 9; i < 15; i++) set(8, 14 - i, bit(i));
      for (i = 0; i < 8; i++) set(8, n - 1 - i, bit(i));
      for (i = 8; i < 15; i++) set(n - 15 + i, 8, bit(i));
      set(n - 8, 8, 1);
    };
    format(0);
    var words = codewords(bytes, v), k = 0;
    for (var right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var y = 0; y < n; y++) for (var j = 0; j < 2; j++) {
        var col = right - j, row = (right + 1) & 2 ? y : n - 1 - y;
        if (!fixed[row][col] && k < words.length * 8) { m[row][col] = words[k >> 3] >>> (7 - (k & 7)) & 1; k++; }
      }
    }
    var flip = function (mask) { for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (!fixed[r][c] && !MASKS[mask](r, c)) m[r][c] ^= 1; };
    var best = 0, low = Infinity;
    for (i = 0; i < 8; i++) { flip(i); format(i); var s = penalty(m); if (s < low) { low = s; best = i; } flip(i); }
    flip(best); format(best);
    return m;
  }

  window.QR = {
    make: make,
    /* Always dark on white with a quiet border: a scanner needs that in dark mode too. */
    svg: function (text, size, label) {
      var m = make(text), n = m.length + 8, d = '';
      m.forEach(function (row, r) { row.forEach(function (on, c) { if (on) d += 'M' + (c + 4) + ' ' + (r + 4) + 'h1v1h-1z'; }); });
      return '<svg class="qr" xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 ' + n + ' ' + n + '" shape-rendering="crispEdges" role="img" aria-label="' + (label || 'QR code') + '"><path fill="#fff" d="M0 0h' + n + 'v' + n + 'H0z"/><path fill="#000" d="' + d + '"/></svg>';
    }
  };
})();
