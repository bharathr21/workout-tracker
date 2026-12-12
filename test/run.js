/* Tests for the Apps Script (run against an in-memory sheet) and the app's logic.
   Run from the project folder:  node test/run.js */
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const WT = require('../docs/logic.js');

const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const isDate = v => Object.prototype.toString.call(v) === '[object Date]';
const dateAt = (sheet, r) => isDate(sheet.get(r, COL.date)) ? ymd(sheet.get(r, COL.date)) : '';

/* ---------- a fake Google Sheet ---------- */
class Sheet {
  constructor(grid) { this.g = grid.map(r => r.slice()); }
  getLastRow() { for (let r = this.g.length - 1; r >= 0; r--) if (this.g[r].some(v => v !== '' && v != null)) return r + 1; return 0; }
  getLastColumn() { let m = 0; this.g.forEach(r => r.forEach((v, c) => { if (v !== '' && v != null) m = Math.max(m, c + 1); })); return m; }
  getRange(r, c, nr = 1, nc = 1) { return new Range(this, r, c, nr, nc); }
  insertRowsAfter(r, n) { this.g.splice(r, 0, ...Array.from({ length: n }, () => [])); }
  deleteRows(r, n) { this.g.splice(r - 1, n); }
  get(r, c) { return (this.g[r - 1] || [])[c - 1] ?? ''; }
  put(r, c, v) { while (this.g.length < r) this.g.push([]); const row = this.g[r - 1]; while (row.length < c) row.push(''); row[c - 1] = v; }
  formats = {};
  getName() { return 'Sheet1'; }
}
class Range {
  constructor(s, r, c, nr, nc) { Object.assign(this, { s, r, c, nr, nc }); }
  map(f) { return Array.from({ length: this.nr }, (_, i) => Array.from({ length: this.nc }, (_, j) => f(this.s.get(this.r + i, this.c + j)))); }
  getValues() { return this.map(v => v); }
  getDisplayValues() { return this.map(v => isDate(v) ? `${v.getDate()}/${v.getMonth() + 1}/${v.getFullYear()}` : String(v ?? '')); }
  setValues(a) { a.forEach((row, i) => row.forEach((v, j) => this.s.put(this.r + i, this.c + j, v))); return this; }
  setValue(v) { this.s.put(this.r, this.c, v); return this; }
  setNumberFormat(f) { this.s.formats[`${this.r},${this.c}`] = f; return this; }
}

function gas(grid, props = { TOKEN: 'secret' }) {
  const sheet = new Sheet(grid);
  const ctx = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getName: () => 'Test program', getSpreadsheetTimeZone: () => 'UTC', getSheets: () => [sheet], getSheetByName: () => sheet }), flush() {} },
    Utilities: { formatDate: d => ymd(d), parseDate: s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }, getUuid: () => 'aaaa-bbbb' },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ content: s, setMimeType() { return this; } }) },
    Logger: { log() {} },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8'), ctx);
  const post = body => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ token: 'secret', ...body }) } }).content);
  return { sheet, post, props, ctx };
}

/* Same layout as the real sheet: prescription, then the log from Date onwards. */
const HDR = ['', 'Exercise', 'Warm-up', 'Load', 'Sets', 'Reps', 'Rest', 'Instructions', 'Date', 'Load', 'Reps', 'Sets', 'Difficulty', 'Notes'];
const COL = Object.fromEntries(['date', 'load', 'reps', 'sets', 'diff', 'notes'].map((k, i) => [k, 9 + i])); // 1-based log columns
function fixture(hdr = HDR) {
  return [hdr, [], ['Week 1 '], [], [], ['Day 1 '],
    ['A', 'Mid calf pushups', '', 'BW', 4, 6],
    ['B', 'Machine press', '', '', 4, 10],
    ['C', 'Shoulder press', '', 5, 3, 10, '90s', 'Slow on the way down'],
    ['D', 'Triceps pressdowns', '', '', 4, 12],
    ['E', 'Planks', '', 'BW', 1, 'one minute'],
    [], ['Day 2', 'Box jumps, 10-15 https://youtube.com/shorts/x'],
    ['A', 'Deadlift', '2 light sets', 150, 5, 5],
    ['B', 'Bench', '', 62.5, 9, 3],
  ];
}
const logRow = (s, r) => Object.fromEntries(Object.entries(COL).map(([k, c]) => [k, s.get(r, c)]));
const D1 = '2026-12-11', D2 = '2026-12-12';
const deadlift = [
  { warm: true, kg: 100, reps: 5 },
  { kg: 150, reps: 5, diff: 'Medium' },
  { kg: 140, reps: 5, diff: 'Easy' }, { kg: 140, reps: 5, diff: 'Medium' }, { kg: 140, reps: 5, diff: 'Hard' },
];

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ', name); }
  catch (e) { console.log('  FAIL', name); console.log(e); process.exitCode = 1; }
}

console.log('Apps Script');
test('reads weeks, days, exercises and prescriptions', () => {
  const { post } = gas(fixture());
  const r = post({ action: 'read' });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.title, 'Test program', 'sends the spreadsheet name for the sheet switcher');
  assert.deepStrictEqual(r.columns.sort(), ['date', 'diff', 'load', 'notes', 'reps', 'sets'].sort());
  const W = r.weeks[0];
  assert.strictEqual(W.label, 'Week 1');
  assert.deepStrictEqual(W.days.map(d => [d.d, d.ex.length]), [[1, 5], [2, 2]]);
  assert.deepStrictEqual(W.days[0].ex[0].rx, { warmup: '', load: 'BW', sets: '4', reps: '6', rest: '', rpe: '', notes: '' });
  assert.strictEqual(W.days[0].ex[2].rx.notes, 'Slow on the way down');
  assert.strictEqual(W.days[1].ex[0].rx.warmup, '2 light sets');
  assert.match(W.days[1].drill, /Box jumps/);
});
test('wrong token is refused, GET needs no token and shows nothing', () => {
  const { post, ctx } = gas(fixture());
  const r = post({ action: 'read', token: 'nope' });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /Wrong token/);
  assert.ok(!('weeks' in JSON.parse(ctx.doGet().content)));
});
test('saving groups sets into rows under the exercise (your deadlift example)', () => {
  const { post, sheet } = gas(fixture());
  const r = post({ action: 'save', w: 1, d: 2, l: 'A', date: D1, sets: deadlift });
  assert.ok(r.ok, r.error);
  const a = logRow(sheet, 14), b = logRow(sheet, 15), c = logRow(sheet, 16);
  assert.ok(isDate(a.date) && ymd(a.date) === D1, 'date on first row');
  assert.deepStrictEqual([a.load, a.sets, a.reps, a.diff], [100, 1, 5, 'Warm-up']);
  assert.deepStrictEqual([b.date, b.load, b.sets, b.reps, b.diff], ['', 150, 1, 5, 'Medium']);
  assert.deepStrictEqual([c.date, c.load, c.sets, c.reps, c.diff], ['', 140, 3, 5, 'Easy, Medium, Hard']);
  assert.strictEqual(sheet.get(14, 4), 150, 'prescription untouched');
  assert.strictEqual(sheet.get(17, 2), 'Bench', 'next exercise pushed down');
  assert.strictEqual(sheet.formats[`14,${COL.date}`], 'd mmm');
  const back = r.weeks[0].days[1].ex[0].sets;
  assert.strictEqual(back.length, 5);
  assert.deepStrictEqual(back.map(s => s.diff), ['', 'Medium', 'Easy', 'Medium', 'Hard']);
});
test('a repeat set bumps the row count; fewer sets remove rows', () => {
  const { post, sheet } = gas(fixture());
  post({ action: 'save', w: 1, d: 2, l: 'A', date: D1, sets: deadlift });
  post({ action: 'save', w: 1, d: 2, l: 'A', date: D1, sets: [...deadlift, { kg: 140, reps: 5, diff: 'Hard' }] });
  assert.strictEqual(logRow(sheet, 16).sets, 4);
  assert.strictEqual(sheet.get(17, 2), 'Bench');
  post({ action: 'save', w: 1, d: 2, l: 'A', date: D1, sets: [{ kg: 150, reps: 5, diff: 'Hard' }] });
  assert.strictEqual(logRow(sheet, 14).load, 150);
  assert.strictEqual(sheet.get(15, 2), 'Bench', 'extra rows deleted');
  post({ action: 'save', w: 1, d: 2, l: 'A', date: D1, sets: [] });
  assert.deepStrictEqual(Object.values(logRow(sheet, 14)), ['', '', '', '', '', ''], 'cleared');
  assert.strictEqual(sheet.get(14, 2), 'Deadlift');
  assert.strictEqual(sheet.get(15, 2), 'Bench');
});
test('two dates keep their own rows; the date is written once per date', () => {
  const { post, sheet } = gas(fixture());
  post({ action: 'save', w: 1, d: 2, l: 'A', date: D1, sets: [{ kg: 150, reps: 5, diff: 'Easy' }] });
  post({ action: 'save', w: 1, d: 2, l: 'A', date: D2, sets: [{ kg: 145, reps: 5 }, { kg: 145, reps: 4 }] });
  assert.deepStrictEqual([14, 15, 16].map(r => dateAt(sheet, r)), [D1, D2, '']);
  post({ action: 'save', w: 1, d: 2, l: 'A', date: D1, sets: [{ kg: 150, reps: 5 }, { kg: 152.5, reps: 3 }] });
  assert.deepStrictEqual([14, 15, 16, 17].map(r => [dateAt(sheet, r), sheet.get(r, COL.load)]),
    [[D1, 150], ['', 152.5], [D2, 145], ['', 145]]);
  assert.strictEqual(sheet.get(18, 2), 'Bench');
  post({ action: 'save', w: 1, d: 2, l: 'A', date: D1, sets: [] });
  assert.ok(dateAt(sheet, 14) === D2 && sheet.get(16, 2) === 'Bench');
});
test('rows without a date (typed by hand) are kept untouched', () => {
  const g = fixture();
  g[6][COL.load - 1] = 1; g[6][COL.reps - 1] = 110; // like the test values in your copy
  const { post, sheet } = gas(g);
  const before = post({ action: 'read' });
  assert.strictEqual(before.weeks[0].days[0].ex[0].sets.length, 0, 'undated rows are not sent to the app');
  post({ action: 'save', w: 1, d: 1, l: 'A', date: D1, sets: [{ kg: 0, reps: 6, diff: 'Medium' }, { kg: 0, reps: 6, diff: 'Hard' }] });
  assert.deepStrictEqual([sheet.get(7, COL.load), sheet.get(7, COL.reps)], [1, 110]);
  assert.deepStrictEqual([sheet.get(8, COL.load), sheet.get(8, COL.sets), sheet.get(8, COL.diff)], ['BW', 2, 'Medium, Hard']);
  assert.strictEqual(sheet.get(9, 2), 'Machine press');
});
test('a note with no sets still gets a dated row', () => {
  const { post, sheet } = gas(fixture());
  post({ action: 'save', w: 1, d: 1, l: 'B', date: D1, sets: [], note: 'Seat on 4' });
  assert.strictEqual(ymd(sheet.get(8, COL.date)), D1);
  assert.strictEqual(sheet.get(8, COL.notes), 'Seat on 4');
  const r = post({ action: 'read' });
  assert.strictEqual(r.weeks[0].days[0].ex[1].notes[D1], 'Seat on 4');
});
test('a sheet with Exercise and Warm-up log columns, in any order', () => {
  const hdr = ['', 'Exercise', 'Load', 'Sets', 'Reps', 'Date', 'Exercise', 'Warm-up', 'Load', 'Sets', 'Reps', 'Difficulty'];
  const g = [hdr, ['Week 2'], ['Day 1'], ['A', 'Deadlift', 150, 5, 5], ['B', 'Bench', 60, 3, 8]];
  const { post, sheet } = gas(g);
  const r = post({ action: 'save', w: 2, d: 1, l: 'A', date: D1, sets: deadlift });
  assert.ok(r.ok, r.error);
  const rows = [4, 5, 6].map(i => sheet.g[i - 1].slice(5, 12).map(v => isDate(v) ? ymd(v) : v));
  assert.deepStrictEqual(rows, [
    [D1, 'Deadlift', 'W', 100, 1, 5, ''],
    ['', '', '', 150, 1, 5, 'Medium'],
    ['', '', '', 140, 3, 5, 'Easy, Medium, Hard'],
  ]);
  assert.strictEqual(r.weeks[0].days[0].ex[0].sets[0].warm, true);
});
test('adding an exercise puts it after the day\'s last one, with the next letter', () => {
  const { post, sheet } = gas(fixture());
  post({ action: 'save', w: 1, d: 2, l: 'B', date: D1, sets: [{ kg: 60, reps: 3 }, { kg: 62.5, reps: 3 }] });
  const r = post({ action: 'addExercise', w: 1, d: 2, name: 'Rows', load: '40', sets: '3', reps: '10' });
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual(r.added, { w: 1, d: 2, l: 'C' });
  assert.deepStrictEqual(sheet.g[16].slice(0, 6), ['C', 'Rows', '', 40, 3, 10]);
  assert.strictEqual(r.weeks[0].days[1].ex[2].name, 'Rows');
});
test('a missing exercise gives a clear error', () => {
  const { post } = gas(fixture());
  const r = post({ action: 'save', w: 1, d: 2, l: 'Q', date: D1, sets: [] });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /not in the sheet/);
});
test('missing required columns are named', () => {
  const { post } = gas([['', 'Exercise', 'Date', 'Load']]);
  const r = post({ action: 'read' });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /sets \(after Date\), reps \(after Date\)/);
});
test('checkSetup reports the columns and program without changing anything', () => {
  const { ctx, sheet } = gas(fixture());
  const before = JSON.stringify(sheet.g);
  const lines = ctx.checkSetup();
  assert.ok(lines.includes('Token set: yes'));
  assert.ok(lines.includes('Log columns: date = I, load = J, sets = L, reps = K, diff = M, notes = N'), lines.join('\n'));
  assert.ok(lines.some(l => l.startsWith('Week 1 / Day 2: A. Deadlift, B. Bench')));
  assert.strictEqual(JSON.stringify(sheet.g), before);
});
test('setupToken stores a token', () => {
  const { ctx, props } = gas(fixture(), {});
  ctx.setupToken();
  assert.strictEqual(props.TOKEN, 'aaaabbbb');
});

console.log('App logic');
test('grouping: a new row only when weight or reps change', () => {
  const rows = WT.group(deadlift.map(s => ({ ...s, date: D1 })));
  assert.deepStrictEqual(rows.map(r => [r.warm, r.kg, r.n, r.reps]), [[true, 100, 1, 5], [false, 150, 1, 5], [false, 140, 3, 5]]);
  assert.deepStrictEqual(rows[2].diffs, ['Easy', 'Medium', 'Hard']);
});
test('rep defaults from the prescription', () => {
  assert.deepStrictEqual([0, 1, 2, 3].map(n => WT.rxReps('10,8,6', n)), [10, 8, 6, 6]);
  assert.strictEqual(WT.rxReps('6-8', 0), 8, 'a range starts at its top');
  assert.strictEqual(WT.rxReps('6-8 / side', 0), 8);
  assert.strictEqual(WT.rxReps('5 – 6', 2), 6);
  assert.strictEqual(WT.rxReps('6 to 8', 0), 8);
  assert.strictEqual(WT.rxReps('12', 0), 12);
  assert.strictEqual(WT.rxReps('one minute', 0), null);
  assert.strictEqual(WT.rxReps('fail', 0), null);
});
test('wheel defaults: prescription first, then the set you just logged', () => {
  assert.deepStrictEqual(WT.defaults({ load: '150', reps: '5' }, 0, null, []), { kg: 150, reps: 5 });
  assert.deepStrictEqual(WT.defaults({ load: '150', reps: '5' }, 1, { kg: 140, reps: 4 }, []), { kg: 140, reps: 4 });
  assert.deepStrictEqual(WT.defaults({ load: 'BW', reps: '6' }, 0, null, []), { kg: 0, reps: 6 });
  assert.deepStrictEqual(WT.defaults({ load: '', reps: '10,8,6' }, 1, { kg: 30, reps: 10 }, []), { kg: 30, reps: 8 });
  assert.deepStrictEqual(WT.defaults({ load: '', reps: 'fail' }, 0, null, [{ kg: 25, reps: 12 }]), { kg: 25, reps: 12 });
  assert.deepStrictEqual(WT.defaults({}, 0, null, []), { kg: 20, reps: 5 });
});
test('weight wheel has every kg to 50, 2.5 steps after, and odd values', () => {
  const l = WT.kgList(23.75);
  assert.ok([0, 1, 22, 24, 47.5, 50, 52.5, 300, 23.75].every(v => l.includes(v)));
  assert.ok(!l.includes(51));
  assert.strictEqual(WT.fmtKg(0), 'BW');
  assert.strictEqual(WT.fmtKg(62.5), '62.5');
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
