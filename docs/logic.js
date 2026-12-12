/* Pure helpers used by the app, kept separate so the tests can run them in Node. */
(function (root) {
  'use strict';
  var LIST_RE = /^\d+(\s*,\s*\d+)+$/;

  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  /** "150" -> 150, "BW" -> 0, "20kg" -> 20, "" or other text -> null */
  function parseLoad(v) {
    if (isNum(v)) return v;
    var s = String(v == null ? '' : v).trim().toLowerCase();
    if (!s) return null;
    if (/^(bw|body ?weight)$/.test(s)) return 0;
    var m = s.match(/^(\d+(?:\.\d+)?)/);
    return m ? +m[1] : null;
  }

  /** Reps to start the wheel at for working set n (0-based): "10,8,6" -> 10, 8, 6; "6-8" -> 8 (top of the range); "fail" -> null */
  function rxReps(r, n) {
    r = String(r == null ? '' : r).trim();
    if (LIST_RE.test(r)) {
      var a = r.split(',').map(Number);
      return a[Math.min(n, a.length - 1)];
    }
    var m = r.match(/^(\d+)(?:\s*(?:-|–|—|to)\s*(\d+))?/i);
    return m ? +(m[2] || m[1]) : null;
  }

  /**
   * Where the wheels start for the next working set.
   * Weight: the set you just logged, else the prescription, else last session, else 20.
   * Reps: the set you just logged (unless reps are a per-set list like 10,8,6), else the prescription, else last session, else 5.
   */
  function defaults(rx, n, prev, lastWork) {
    rx = rx || {};
    var lw = lastWork || [], lp = lw.length ? lw[Math.min(n, lw.length - 1)] : null;
    var list = LIST_RE.test(String(rx.reps || '').trim());
    var rk = parseLoad(rx.load), rr = rxReps(rx.reps, n);
    var kg = prev && isNum(prev.kg) ? prev.kg : rk !== null ? rk : lp && isNum(lp.kg) ? lp.kg : 20;
    var reps = prev && !list && isNum(prev.reps) ? prev.reps : rr !== null ? rr : lp && isNum(lp.reps) ? lp.reps : 5;
    return { kg: kg, reps: reps };
  }

  /** Consecutive sets with the same date, warm-up flag, weight and reps share one row. */
  function group(sets) {
    var rows = [];
    (sets || []).forEach(function (s) {
      var r = rows[rows.length - 1], warm = !!s.warm;
      if (r && r.warm === warm && r.kg === s.kg && r.reps === s.reps && r.date === s.date) { r.n++; r.diffs.push(s.diff || ''); }
      else rows.push({ date: s.date, warm: warm, kg: s.kg, reps: s.reps, n: 1, diffs: [s.diff || ''] });
    });
    return rows;
  }

  /** Weight wheel values: every kg up to 50, then 2.5 kg steps to 300, plus the value it starts at. */
  function kgList(extra) {
    var seen = {};
    for (var i = 0; i <= 50; i++) seen[i] = 1;
    for (var j = 0; j <= 120; j++) seen[j * 2.5] = 1;
    if (isNum(extra) && extra >= 0 && extra <= 1000) seen[extra] = 1;
    return Object.keys(seen).map(Number).sort(function (a, b) { return a - b; });
  }

  function fmtKg(v) {
    if (v === 0) return 'BW';
    if (isNum(v)) return String(+v.toFixed(2));
    return String(v == null ? '' : v);
  }

  var count = 0;
  function uid() { return Date.now().toString(36) + (count++).toString(36) + Math.random().toString(36).slice(2, 6); }

  var api = { isNum: isNum, parseLoad: parseLoad, rxReps: rxReps, defaults: defaults, group: group, kgList: kgList, fmtKg: fmtKg, uid: uid };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.WT = api;
})(this);
