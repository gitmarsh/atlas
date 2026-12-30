/* Two people changed the same text. Works on a list of parts (the paragraphs, lists and tables of an article). */
(function () {
  'use strict';
  /* Where `next` differs from `base`: [{from, to, by}], the parts from..to of the base became `by`. */
  function changes(base, next) {
    var a = 0, z = 0, n = base.length, m = next.length;
    while (a < n && a < m && base[a] === next[a]) a++;
    while (z < n - a && z < m - a && base[n - 1 - z] === next[m - 1 - z]) z++;
    var x = base.slice(a, n - z), y = next.slice(a, m - z), out = [];
    if (!x.length && !y.length) return out;
    if (x.length * y.length > 4e6) return [{ from: a, to: n - z, by: y }]; /* too long to look closer */
    var L = [], i, j;
    for (i = x.length; i >= 0; i--) { L[i] = []; for (j = y.length; j >= 0; j--) L[i][j] = i === x.length || j === y.length ? 0 : x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]); }
    i = j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { i++; j++; continue; }
      var c = { from: a + i, to: a + i, by: [] };
      while ((i < x.length || j < y.length) && !(i < x.length && j < y.length && x[i] === y[j])) {
        if (j >= y.length || (i < x.length && L[i + 1][j] >= L[i][j + 1])) { i++; c.to++; } else c.by.push(y[j++]);
      }
      out.push(c);
    }
    return out;
  }
  /* Both sets of changes together, or null when they touch the same place. With `both`, such a place keeps what
     either of them wrote, `mine` first. */
  function merge(base, mine, theirs, both) {
    var a = changes(base, mine), b = changes(base, theirs), out = [], at = 0, i = 0, j = 0;
    while (i < a.length || j < b.length) {
      /* A place: changes that overlap, or begin at the same point. */
      var A = [], B = [], first = j >= b.length || (i < a.length && (a[i].from < b[j].from || (a[i].from === b[j].from && a[i].to <= b[j].to))) ? a[i] : b[j], from = first.from, to = first.to;
      for (var more = true; more;) {
        more = false;
        while (i < a.length && (a[i].from < to || a[i].from === from)) { to = Math.max(to, a[i].to); A.push(a[i++]); more = true; }
        while (j < b.length && (b[j].from < to || b[j].from === from)) { to = Math.max(to, b[j].to); B.push(b[j++]); more = true; }
      }
      var x = side(base, from, to, A), y = side(base, from, to, B);
      out = out.concat(base.slice(at, from)); at = to;
      if (!B.length || x.join('\u0000') === y.join('\u0000')) out = out.concat(x);
      else if (!A.length) out = out.concat(y);
      else if (both) out = out.concat(x, y.filter(function (p) { return x.indexOf(p) < 0; }));
      else return null;
    }
    return out.concat(base.slice(at));
  }
  function side(base, from, to, list) {
    var out = [];
    list.forEach(function (c) { out = out.concat(base.slice(from, c.from), c.by); from = c.to; });
    return out.concat(base.slice(from, to));
  }
  window.Merge = { changes: changes, merge: merge };
})();
