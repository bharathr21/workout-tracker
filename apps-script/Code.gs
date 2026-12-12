/**
 * @OnlyCurrentDoc  Limits this script's access to the one spreadsheet it's attached to.
 */

/**
 * Workout log: a small web app that lets the iPhone app read your program
 * from this sheet and write logged sets back into it.
 *
 * Setup (step by step in README.md):
 *   1. In the sheet: Extensions > Apps Script. Replace the editor's code with this file and save.
 *   2. Pick setupToken in the function menu, press Run, approve the permissions,
 *      and copy the token it prints in the execution log.
 *   3. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
 *      Copy the web app URL. Paste the URL and the token into the iPhone app.
 *
 * How the sheet is read
 *   - Row 1 holds the column names. Everything left of the "Date" column is the
 *     prescription; "Date" and everything right of it is the log.
 *   - Column A holds "Week 1", "Day 1" and the exercise letters (A, B, C… or A1, A2).
 *   - Columns are found by name, so their order doesn't matter.
 *     Prescription: Exercise (required), Warm-up, Load / Kg / Weight, Sets, Reps, Rest, RPE, Instructions / Notes.
 *     Log: Date (required), Load / Kg / Weight, Sets, Reps (required), Exercise, Warm-up, Difficulty, Notes.
 *   - Each exercise's log rows sit under it. The app adds a new row only when the
 *     weight or reps change, and writes the date and exercise name only on the first row.
 */

var CONFIG = {
  SHEET_NAME: '',        // the tab with your program; '' means the first tab
  HEADER_ROW: 1,         // the row holding the column names
  DATE_FORMAT: 'd mmm',  // how the log's Date cells are shown
};

var NAMES_ = {
  name: ['exercise', 'exercises', 'exercise name'],
  warmup: ['warm-up', 'warmup', 'warm up', 'warm-ups', 'warmups'],
  load: ['load', 'kg', 'weight', 'load (kg)', 'weight (kg)'],
  sets: ['sets', 'set'],
  reps: ['reps', 'rep'],
  rest: ['rest'],
  rpe: ['rpe', 'intensity'],
  notes: ['instructions', 'instruction', 'notes', 'note', 'observation', 'observations', 'cues'],
  diff: ['difficulty'],
};
var WEEK_RE_ = /^week\s*(\d+)/i;
var DAY_RE_ = /^day\s*(\d+)/i;
var EX_RE_ = /^([A-Z]\d{0,2})\s*[.)]?$/i;

/** Run once from the editor. Creates the secret token the app must send. */
function setupToken() {
  var token = Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('TOKEN', token);
  Logger.log('Your token (paste it into the app): ' + token);
}

/**
 * Run from the editor to check how the sheet is read. Changes nothing.
 * Also a safe way to approve the script's permissions, since it doesn't touch the token.
 */
function checkSetup() {
  var S = sheet_(), R = read_(S.sh), weeks = parse_(R.vals, R.disp, R.C, S.tz);
  function cols(o) {
    return Object.keys(o).filter(function (k) { return o[k] >= 0; }).map(function (k) { return k + ' = ' + colName_(o[k]); }).join(', ');
  }
  var lines = [
    'Tab: ' + S.sh.getName(),
    'Token set: ' + (PropertiesService.getScriptProperties().getProperty('TOKEN') ? 'yes' : 'no, run setupToken'),
    'Prescription columns: ' + cols(R.C.rx),
    'Log columns: ' + cols(R.C.log),
  ];
  weeks.forEach(function (W) {
    W.days.forEach(function (D) {
      lines.push(W.label + ' / ' + D.label + ': ' + (D.ex.map(function (X) { return X.l + '. ' + X.name; }).join(', ') || 'no exercises'));
    });
  });
  if (!weeks.length) lines.push('No "Week 1" / "Day 1" rows found in column A.');
  Logger.log(lines.join('\n'));
  return lines;
}

function colName_(i) {
  var s = '';
  for (i = i + 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

function doGet() {
  return json_({ ok: true, message: 'Workout log is running. Open the app on your phone to use it.' });
}

function doPost(e) {
  var out;
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    checkToken_(body.token);
    if (body.action === 'read') {
      out = readAll_();
    } else if (body.action === 'save' || body.action === 'addExercise') {
      var lock = LockService.getScriptLock();
      lock.waitLock(20000);
      try {
        var added = body.action === 'save' ? (saveSets_(body), null) : addExercise_(body);
        SpreadsheetApp.flush();
        out = readAll_();
        if (added) out.added = added;
      } finally {
        lock.releaseLock();
      }
    } else {
      throw new Error('Unknown action: ' + body.action);
    }
    out.ok = true;
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return json_(out);
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function checkToken_(t) {
  var want = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!want) throw new Error('No token yet. Run setupToken in the Apps Script editor first.');
  if (t !== want) throw new Error('Wrong token. Check it in the app\'s Sheet connection screen.');
}

function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = CONFIG.SHEET_NAME ? ss.getSheetByName(CONFIG.SHEET_NAME) : ss.getSheets()[0];
  if (!sh) throw new Error('Tab not found: ' + CONFIG.SHEET_NAME);
  return { sh: sh, tz: ss.getSpreadsheetTimeZone() };
}

function read_(sh) {
  var lastRow = Math.max(sh.getLastRow(), CONFIG.HEADER_ROW), lastCol = Math.max(sh.getLastColumn(), 1);
  var rng = sh.getRange(1, 1, lastRow, lastCol);
  var vals = rng.getValues(), disp = rng.getDisplayValues();
  return { vals: vals, disp: disp, C: columns_(disp[CONFIG.HEADER_ROW - 1]) };
}

/** Finds each column by its name in the header row. Indexes are 0-based; -1 means absent. */
function columns_(header) {
  var h = header.map(function (s) { return String(s).trim().toLowerCase(); });
  var di = h.indexOf('date');
  if (di < 0) throw new Error('Row ' + CONFIG.HEADER_ROW + ' needs a "Date" column where the log section starts.');
  function pick(key, from, to) {
    for (var i = from; i < to; i++) if (NAMES_[key].indexOf(h[i]) >= 0) return i;
    return -1;
  }
  var rx = {}, log = { date: di };
  ['name', 'warmup', 'load', 'sets', 'reps', 'rest', 'rpe', 'notes'].forEach(function (k) { rx[k] = pick(k, 0, di); });
  ['name', 'warmup', 'load', 'sets', 'reps', 'diff', 'notes'].forEach(function (k) { log[k] = pick(k, di + 1, h.length); });
  var miss = [];
  if (rx.name < 0) miss.push('Exercise (before Date)');
  ['load', 'sets', 'reps'].forEach(function (k) { if (log[k] < 0) miss.push(k + ' (after Date)'); });
  if (miss.length) throw new Error('Missing columns in row ' + CONFIG.HEADER_ROW + ': ' + miss.join(', '));
  return { rx: rx, log: log };
}

function isDate_(v) {
  return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime());
}
function num_(v) {
  if (typeof v === 'number' && isFinite(v)) return v;
  var s = String(v == null ? '' : v).trim();
  return /^\d+(\.\d+)?$/.test(s) ? +s : null;
}
function load_(v) {
  if (typeof v === 'number' && isFinite(v)) return v;
  var s = String(v == null ? '' : v).trim().toLowerCase();
  if (/^(bw|body ?weight)$/.test(s)) return 0;
  var m = s.match(/^(\d+(?:\.\d+)?)\s*(kg)?$/);
  return m ? +m[1] : null;
}

function logEmpty_(row, C) {
  return Object.keys(C.log).every(function (k) { return C.log[k] < 0 || String(row[C.log[k]]).trim() === ''; });
}

function readLogRow_(v, d, C, tz) {
  var L = C.log;
  function txt(k) { return L[k] >= 0 ? String(d[L[k]]).trim() : ''; }
  var dv = v[L.date], date = '';
  if (isDate_(dv)) date = Utilities.formatDate(dv, tz, 'yyyy-MM-dd');
  else if (String(dv).trim()) {
    var p = new Date(String(dv));
    if (!isNaN(p.getTime())) date = Utilities.formatDate(p, tz, 'yyyy-MM-dd');
  }
  var diff = txt('diff');
  var warm = /^(w|y|yes|x|true|warm-?up)$/i.test(txt('warmup')) || /^warm-?up$/i.test(diff);
  var sets = num_(v[L.sets]);
  var reps = num_(v[L.reps]);
  return {
    date: date,
    warm: warm,
    kg: load_(v[L.load]),
    reps: reps === null ? txt('reps') : reps,
    n: sets === null ? 1 : Math.max(1, Math.min(50, Math.round(sets))),
    diffs: /^warm-?up$/i.test(diff) ? [] : diff.split(',').map(function (s) { return s.trim(); }).filter(function (s) { return s; }),
    note: txt('notes'),
  };
}

/** Reads the whole program: weeks > days > exercises, each with its log rows. */
function parse_(vals, disp, C, tz) {
  var weeks = [], W = null, D = null, X = null;
  for (var r = CONFIG.HEADER_ROW; r < vals.length; r++) {
    var a = String(disp[r][0]).trim(), name = String(disp[r][C.rx.name]).trim(), m;
    if ((m = a.match(WEEK_RE_))) {
      W = { w: +m[1], label: a, days: [] };
      weeks.push(W); D = null; X = null;
      continue;
    }
    if ((m = a.match(DAY_RE_))) {
      if (!W) { W = { w: 1, label: 'Week 1', days: [] }; weeks.push(W); }
      var drill = disp[r].slice(1, C.log.date).map(function (s) { return String(s).trim(); }).filter(function (s) { return s; }).join(' · ');
      D = { d: +m[1], label: a, drill: drill, row: r + 1, ex: [] };
      W.days.push(D); X = null;
      continue;
    }
    if (D && name && (m = a.match(EX_RE_))) {
      X = { l: m[1].toUpperCase(), name: name, row: r + 1, block: 1, rx: {}, rows: [] };
      ['warmup', 'load', 'sets', 'reps', 'rest', 'rpe', 'notes'].forEach(function (k) {
        X.rx[k] = C.rx[k] >= 0 ? String(disp[r][C.rx[k]]).trim() : '';
      });
      X.rows.push(logEmpty_(disp[r], C) ? null : readLogRow_(vals[r], disp[r], C, tz));
      D.ex.push(X);
      continue;
    }
    if (X && !a && !name && !logEmpty_(disp[r], C)) {
      X.block++;
      X.rows.push(readLogRow_(vals[r], disp[r], C, tz));
      continue;
    }
    X = null; // a blank row or anything else ends the exercise's log rows
  }
  return weeks;
}

function findEx_(weeks, w, d, l) {
  var D = findDay_(weeks, w, d);
  for (var i = 0; i < D.ex.length; i++) if (D.ex[i].l === String(l).toUpperCase()) return D.ex[i];
  throw new Error('Exercise ' + l + ' of Week ' + w + ' Day ' + d + ' is not in the sheet any more. Was it moved or renamed?');
}
function findDay_(weeks, w, d) {
  for (var i = 0; i < weeks.length; i++) {
    if (weeks[i].w !== +w) continue;
    for (var j = 0; j < weeks[i].days.length; j++) if (weeks[i].days[j].d === +d) return weeks[i].days[j];
  }
  throw new Error('Week ' + w + ' Day ' + d + ' is not in the sheet any more.');
}

/** What the app gets: the program plus every dated set, one entry per set. */
function readAll_() {
  var S = sheet_(), R = read_(S.sh);
  var weeks = parse_(R.vals, R.disp, R.C, S.tz).map(function (W) {
    return { w: W.w, label: W.label, days: W.days.map(function (D) {
      return { d: D.d, label: D.label, drill: D.drill, ex: D.ex.map(function (X) {
        var sets = [], notes = {}, carry = '';
        X.rows.forEach(function (r) {
          if (!r) return;
          if (r.date) carry = r.date;
          var date = r.date || carry;
          if (!date) return; // undated rows are kept in the sheet but not sent to the app
          if (r.note) notes[date] = notes[date] ? notes[date] + ' ' + r.note : r.note;
          for (var i = 0; i < r.n; i++) {
            var diff = r.diffs.length === 1 ? r.diffs[0] : (r.diffs[i] || '');
            sets.push({ date: date, warm: r.warm, kg: r.kg, reps: r.reps, diff: diff });
          }
        });
        return { l: X.l, name: X.name, rx: X.rx, sets: sets, notes: notes };
      }) };
    }) };
  });
  var columns = Object.keys(R.C.log).filter(function (k) { return R.C.log[k] >= 0; });
  return { title: SpreadsheetApp.getActiveSpreadsheet().getName(), weeks: weeks, columns: columns };
}

function group_(sets) {
  var rows = [];
  sets.forEach(function (s) {
    var r = rows[rows.length - 1];
    if (r && r.warm === s.warm && r.kg === s.kg && r.reps === s.reps) { r.n++; r.diffs.push(s.diff); }
    else rows.push({ warm: s.warm, kg: s.kg, reps: s.reps, n: 1, diffs: [s.diff] });
  });
  return rows;
}

function freshRows_(b, C, tz) {
  var sets = (b.sets || []).slice(0, 200).map(function (s) {
    return { warm: !!s.warm, kg: num_(s.kg), reps: num_(s.reps), diff: String(s.diff || '').slice(0, 20) };
  });
  var groups = group_(sets), note = String(b.note || '').slice(0, 2000);
  if (!groups.length && note) groups = [null];
  var date = Utilities.parseDate(b.date, tz, 'yyyy-MM-dd');
  return groups.map(function (g, i) {
    var cells = { date: i === 0 ? date : '', name: '', notes: i === 0 ? note : '' };
    if (g) {
      cells.warmup = g.warm ? 'W' : '';
      cells.load = g.kg === 0 ? 'BW' : (g.kg === null ? '' : g.kg);
      cells.sets = g.n;
      cells.reps = g.reps === null ? '' : g.reps;
      cells.diff = g.warm ? (C.log.warmup >= 0 ? '' : 'Warm-up') : g.diffs.filter(function (x) { return x; }).join(', ');
    }
    return { cells: cells };
  });
}

/**
 * Replaces one exercise's log rows for one date with the sets the app sent.
 * Rows for other dates, and rows without a date, are left exactly as they are.
 */
function saveSets_(b) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.date))) throw new Error('Bad date: ' + b.date);
  var S = sheet_(), sh = S.sh, R = read_(sh), C = R.C, L = C.log;
  var X = findEx_(parse_(R.vals, R.disp, C, S.tz), b.w, b.d, b.l);
  var filled = [], carry = '';
  for (var i = 0; i < X.block; i++) {
    var lr = X.rows[i];
    if (!lr) continue;
    if (lr.date) carry = lr.date;
    filled.push({ date: lr.date || carry, raw: R.vals[X.row - 1 + i] });
  }
  var keep = filled.filter(function (x) { return x.date !== b.date; });
  var first = -1;
  for (var j = 0; j < filled.length; j++) if (filled[j].date === b.date) { first = j; break; }
  var pos = first < 0 ? keep.length : filled.slice(0, first).filter(function (x) { return x.date !== b.date; }).length;
  var out = keep.slice(0, pos).concat(freshRows_(b, C, S.tz), keep.slice(pos));

  var need = Math.max(1, out.length);
  if (need > X.block) sh.insertRowsAfter(X.row + X.block - 1, need - X.block);
  else if (need < X.block) sh.deleteRows(X.row + need, X.block - need);

  Object.keys(L).forEach(function (k) {
    var c = L[k];
    if (c < 0) return;
    var colVals = [];
    for (var i = 0; i < need; i++) {
      var o = out[i], v = '';
      if (o && o.raw) v = o.raw[c];
      else if (o) v = o.cells[k] == null ? '' : o.cells[k];
      if (k === 'name') v = !o ? '' : i === 0 ? (v || X.name) : v;
      colVals.push([v]);
    }
    sh.getRange(X.row, c + 1, need, 1).setValues(colVals);
  });
  out.forEach(function (o, i) {
    if (o && !o.raw && o.cells.date) sh.getRange(X.row + i, L.date + 1).setNumberFormat(CONFIG.DATE_FORMAT);
  });
}

/** Adds an exercise row at the end of a day, with the next letter. */
function addExercise_(b) {
  var name = String(b.name || '').trim();
  if (!name) throw new Error('The exercise needs a name.');
  var S = sheet_(), sh = S.sh, R = read_(sh), C = R.C;
  var D = findDay_(parse_(R.vals, R.disp, C, S.tz), b.w, b.d);
  var last = D.ex[D.ex.length - 1];
  var after = last ? last.row + last.block - 1 : D.row;
  var code = 64;
  D.ex.forEach(function (x) { code = Math.max(code, x.l.charCodeAt(0)); });
  var l = String.fromCharCode(Math.min(code + 1, 90));
  sh.insertRowsAfter(after, 1);
  var r = after + 1;
  sh.getRange(r, 1).setValue(l);
  sh.getRange(r, C.rx.name + 1).setValue(name);
  [['load', b.load], ['sets', b.sets], ['reps', b.reps]].forEach(function (p) {
    var c = C.rx[p[0]], v = String(p[1] == null ? '' : p[1]).trim();
    if (c >= 0 && v) sh.getRange(r, c + 1).setValue(num_(v) !== null ? num_(v) : v);
  });
  return { w: +b.w, d: +b.d, l: l };
}
