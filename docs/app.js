/* Workout log app: reads the program from the Google Sheet (through the Apps Script
   web app), logs sets on the phone first, and syncs them to the sheet in the background. */
{
const L = window.WT;
const $ = s => document.querySelector(s);
const view = $('#view'), app = $('#app');
const PL = [['#d7262e', '#ffffff'], ['#1d5fd1', '#ffffff'], ['#f2b705', '#121212'], ['#12935a', '#ffffff'], ['#6b6b6b', '#ffffff']];
const ORD = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'];
const REPS = Array.from({ length: 60 }, (_, i) => i + 1), H = 40;
const RANGE = /^\d+(\s*-\s*\d+)?$/;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const linkify = s => esc(s).replace(/https?:\/\/[^\s<]+/g, u => `<a href="${u}" target="_blank" rel="noopener">${/youtu/.test(u) ? 'Watch video' : 'Open link'}</a>`);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; /* private mode or full */ } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
};

/* Several sheets can be connected. Each keeps its own program copy, sync queue and week choice,
   under storage keys ending in the sheet's id. */
let conns = store.get('wt-conns', null);   // [{ id, name, url, token, auto }]; auto: name still to come from the spreadsheet
let active = store.get('wt-active', null); // id of the sheet on screen
const key = (name, id = active) => `wt-${name}:${id}`;
migrate();
const cur = () => conns.find(c => c.id === active) || null;
let prog = null;  // the active sheet's last copy: { weeks, columns, fetched }
let pend = {};    // its edits not yet in the sheet, by exercise and date
let prefs = {};
loadActive();
const sync = { busy: false, again: false, state: '', msg: '', timer: 0, retry: 0, errs: {} };
const ui = { view: cur() ? 'home' : 'setup', w: 0, d: 0, l: '', kg: 20, reps: 5, diff: '', open: false, edit: null, adding: false, err: '', cid: null, rmArm: false };

/* Moves a single connection saved by the first version of the app into the list, keeping its data. */
function migrate() {
  if (Array.isArray(conns)) return;
  conns = [];
  const old = store.get('wt-settings', null);
  if (old && old.url) {
    const id = 'c1';
    conns.push({ id, name: 'My sheet', url: old.url, token: old.token, auto: true });
    ['program', 'pending', 'prefs'].forEach(n => { const v = store.get(`wt-${n}`, null); if (v != null) store.set(key(n, id), v); });
    active = id;
  }
  if (store.set('wt-conns', conns) && store.set('wt-active', active)) ['settings', 'program', 'pending', 'prefs'].forEach(n => store.del(`wt-${n}`));
}
function loadActive() {
  prog = active ? store.get(key('program'), null) : null;
  pend = active ? store.get(key('pending'), {}) : {};
  prefs = active ? store.get(key('prefs'), {}) : {};
}
function saveConns() { store.set('wt-conns', conns); store.set('wt-active', active); }
let toastTimer = 0;

const pad = n => String(n).padStart(2, '0');
const ds = t => `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
const today = () => ds(new Date());
const pd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fd = s => pd(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const fdl = s => pd(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const kgt = v => v === 0 ? 'Bodyweight' : L.isNum(v) ? `${L.fmtKg(v)} kg` : '—';
const since = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const savePend = () => store.set(key('pending'), pend);
const pendCount = () => Object.keys(pend).length;

/* ---------- program data ---------- */
const weeks = () => (prog && prog.weeks) || [];
const week = w => weeks().find(x => x.w === w);
const day = (w, d) => { const W = week(w); return W && W.days.find(x => x.d === d); };
const exf = (w, d, l) => { const D = day(w, d); return D && D.ex.find(x => x.l === l); };
const col = d => PL[(Math.max(1, d || 1) - 1) % PL.length];
const pkey = (w, d, l, date) => `${w}|${d}|${l}|${date}`;
const hasCol = k => !!(prog && prog.columns && prog.columns.includes(k));
const wLabel = w => (week(w) && week(w).label) || `Week ${w}`;
const dLabel = (w, d) => (day(w, d) && day(w, d).label) || `Day ${d}`;

/** Every set of one exercise, the sheet's copy overlaid with edits still waiting to sync. */
function exSets(w, d, X) {
  const own = Object.values(pend).filter(p => p.w === w && p.d === d && p.l === X.l);
  const over = new Set(own.map(p => p.date));
  return X.sets.filter(s => !over.has(s.date))
    .concat(own.flatMap(p => p.sets.map(s => ({ ...s, date: p.date }))))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
function todayList(w, d, X) {
  const t = today(), p = pend[pkey(w, d, X.l, t)];
  return p ? p.sets : X.sets.filter(s => s.date === t).map((s, i) => ({ ...s, id: `srv${i}` }));
}
function noteFor(w, d, X, date) {
  const p = pend[pkey(w, d, X.l, date)];
  return p ? p.note || '' : (X.notes || {})[date] || '';
}
/** Today's sets for an exercise as an editable entry in the sync queue. */
function editable(w, d, X) {
  const t = today(), k = pkey(w, d, X.l, t);
  if (!pend[k]) pend[k] = { w, d, l: X.l, date: t, note: (X.notes || {})[t] || '', sets: todayList(w, d, X).map(s => ({ ...s })), ts: 0 };
  return pend[k];
}
function touch(p) { p.ts = Date.now(); savePend(); queueSync(); }

/** The latest earlier date this exercise (matched by name, across the program) was logged. */
function lastTime(name) {
  const k = name.trim().toLowerCase(), t = today();
  let best = '', sets = [];
  for (const W of weeks()) for (const D of W.days) for (const X of D.ex) {
    if (X.name.trim().toLowerCase() !== k) continue;
    for (const s of exSets(W.w, D.d, X)) {
      if (s.date >= t) continue;
      if (s.date > best) { best = s.date; sets = []; }
      if (s.date === best) sets.push(s);
    }
  }
  return best ? { date: best, sets } : null;
}
function setDefaults(X, list) {
  const work = list.filter(s => !s.warm), lt = lastTime(X.name);
  const r = L.defaults(X.rx, work.length, work[work.length - 1], lt ? lt.sets.filter(s => !s.warm) : []);
  ui.kg = r.kg; ui.reps = r.reps;
}
function defaultWeek() {
  let best = '', bw = weeks()[0].w;
  for (const W of weeks()) for (const D of W.days) for (const X of D.ex) for (const s of exSets(W.w, D.d, X)) if (s.date >= best) { best = s.date; bw = W.w; }
  return bw;
}
function rxMain(rx) {
  const kg = L.parseLoad(rx.load);
  const load = !rx.load ? '' : kg === 0 ? 'BW' : /^\d+(\.\d+)?$/.test(rx.load) ? `${rx.load} kg` : rx.load;
  const sr = RANGE.test(rx.sets) ? `${rx.sets} × ${rx.reps || '?'}` : [rx.sets, rx.reps].filter(Boolean).join(' · ');
  return [load, sr].filter(Boolean).join(' · ') || 'No prescription';
}
const rxSub = rx => [rx.rpe && (/^\d/.test(rx.rpe) ? `RPE ${rx.rpe}` : rx.rpe), rx.rest && `Rest ${rx.rest}`].filter(Boolean).join(' · ');

/* ---------- talking to the sheet ---------- */
async function api(c, body) {
  let r, j;
  try {
    r = await fetch(c.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...body, token: c.token }) });
  } catch (e) {
    throw new Error(navigator.onLine ? 'could not reach the sheet' : 'offline');
  }
  try { j = await r.json(); } catch (e) {
    throw new Error('the sheet sent back something unexpected. Check the web app URL, and that access is set to Anyone');
  }
  if (!j.ok) throw new Error(j.error || 'the sheet returned an error');
  return j;
}
const progFrom = res => ({ weeks: res.weeks || [], columns: res.columns || [], fetched: Date.now() });
/* A sheet added without a name takes the spreadsheet's own name the first time it's read. */
function nameFrom(c, res) { if (c && c.auto && res.title) { c.name = res.title; c.auto = false; saveConns(); } }
function setProgram(res) {
  prog = progFrom(res);
  store.set(key('program'), prog);
  nameFrom(cur(), res);
}
const pendOf = id => (id === active ? pend : store.get(key('pending', id), {}));
function putPendOf(id, q) { if (id === active) { pend = q; savePend(); } else store.set(key('pending', id), q); }
const waiting = id => Object.keys(pendOf(id)).length;
const anyWaiting = () => conns.some(c => waiting(c.id));
function queueSync() {
  clearTimeout(sync.timer);
  sync.timer = setTimeout(syncAll, 400);
  updateStatus();
}
/* Sends every sheet's waiting edits, not just the one on screen. */
async function syncAll() {
  if (sync.busy) return;
  const todo = conns.filter(c => waiting(c.id));
  if (!todo.length) return;
  sync.busy = true; updateStatus();
  let failed = false;
  for (const c of todo) {
    for (const k of Object.keys(pendOf(c.id))) {
      const p = pendOf(c.id)[k];
      if (!p) continue;
      const ts = p.ts;
      try {
        const res = await api(c, { action: 'save', w: p.w, d: p.d, l: p.l, date: p.date, note: p.note || '',
          sets: p.sets.map(s => ({ warm: !!s.warm, kg: s.kg, reps: s.reps, diff: s.diff || '' })) });
        if (c.id === active) setProgram(res); else { store.set(key('program', c.id), progFrom(res)); nameFrom(c, res); }
        const q = pendOf(c.id);
        if (q[k] && q[k].ts === ts) { delete q[k]; putPendOf(c.id, q); }
        delete sync.errs[c.id];
        if (c.id === active) { sync.state = 'ok'; sync.msg = ''; }
      } catch (e) {
        failed = true; sync.errs[c.id] = e.message;
        if (c.id === active) { sync.state = navigator.onLine ? 'error' : 'offline'; sync.msg = e.message; }
        break; // retry this sheet later, carry on with the others
      }
    }
  }
  sync.busy = false;
  clearTimeout(sync.retry);
  if (failed) sync.retry = setTimeout(syncAll, 30000);
  else if (anyWaiting()) queueSync();
  afterData();
}
async function refresh() {
  const c = cur();
  if (!c) return;
  if (sync.busy) { sync.again = true; return; } // e.g. switched sheet mid-sync: read it when that's done
  if (pendCount()) return syncAll();
  sync.busy = true; updateStatus();
  try {
    const res = await api(c, { action: 'read' });
    if (c.id === active) { setProgram(res); sync.state = 'ok'; sync.msg = ''; }
    else { store.set(key('program', c.id), progFrom(res)); nameFrom(c, res); }
  } catch (e) { if (c.id === active) { sync.state = navigator.onLine ? 'error' : 'offline'; sync.msg = e.message; } }
  sync.busy = false;
  if (anyWaiting()) queueSync();
  afterData();
}
/* New data arrived: redraw, unless that would reset the wheels or a form being typed in. */
function afterData() {
  if (ui.view === 'ex' || ui.view === 'setup' || ui.adding) updateStatus(); else render();
  if (sync.busy) return;
  if (sync.again) { sync.again = false; refresh(); }
  else if (!prog && cur() && sync.state !== 'error' && sync.state !== 'offline') refresh();
}
function statusText() {
  const n = pendCount();
  if (!cur()) return '';
  if (sync.busy) return 'Syncing with your sheet…';
  if (n) {
    const what = n === 1 ? '1 exercise' : `${n} exercises`;
    if (sync.state === 'offline' || !navigator.onLine) return `${what} waiting to sync · offline, saved on this phone`;
    if (sync.state === 'error') return `${what} not synced: ${sync.msg}. Tap to retry`;
    return `${what} waiting to sync`;
  }
  if (sync.state === 'offline') return 'Offline · showing your last copy of the sheet';
  if (sync.state === 'error') return `Couldn't refresh: ${sync.msg}. Tap to retry`;
  return prog && prog.fetched ? `All saved to your sheet · checked ${since(prog.fetched)}` : 'Connecting to your sheet…';
}
function updateStatus() {
  const warn = pendCount() > 0 || sync.state === 'error';
  document.querySelectorAll('.sync').forEach(el => { el.textContent = statusText(); el.classList.toggle('warn', warn); });
}

/* ---------- screens ---------- */
const syncBtn = () => `<button class="sync" data-sync></button>`;
const homeBar = () => `<header class="bar"><button class="pill" data-go="today">Today's log</button><button class="pill" data-go="past">Past logs</button></header>
  <button class="who" data-go="sheets"><b>${esc(cur() ? cur().name : '')}</b><span>${conns.length > 1 ? 'Switch sheet' : 'Sheets'}</span></button>`;

function setupV() {
  const c = conns.find(x => x.id === ui.cid) || {}, first = !conns.length, n = c.id ? waiting(c.id) : 0;
  return `<header class="bar"><span class="bt">Workout log</span>${first ? '' : '<button class="back" data-go="sheets">Cancel</button>'}</header>
  <h1>${c.id ? 'Edit sheet' : first ? 'Connect your sheet' : 'Add a sheet'}</h1>
  <p class="lead">Paste the web app URL and the token from that sheet's Apps Script setup. They're saved on this phone only.</p>
  <form class="addf" id="setupf">
    <label for="sn">Name<input id="sn" name="n" autocomplete="off" placeholder="Leave empty to use the spreadsheet's name" value="${esc(c.id && !c.auto ? c.name : '')}"></label>
    <label for="su">Web app URL<input id="su" name="u" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(c.url || '')}" required></label>
    <label for="sk">Token<input id="sk" name="t" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(c.token || '')}" required></label>
    <button class="btn" id="sgo">${c.id ? 'Save' : 'Connect'}</button>
    ${ui.err ? `<p class="err">${esc(ui.err)}</p>` : ''}
  </form>
  ${c.id ? `<button class="del rm" data-rmc="${esc(c.id)}">${!ui.rmArm ? 'Remove this sheet from the app' : n ? `Tap again to remove. ${n === 1 ? '1 exercise' : `${n} exercises`} not yet synced will be lost` : 'Tap again to remove'}</button>
  <p class="hint">Removing it here doesn't change the spreadsheet.</p>` : ''}`;
}
function sheetsV() {
  const rows = conns.map(c => {
    const n = waiting(c.id), err = sync.errs[c.id];
    const st = n ? `${n === 1 ? '1 exercise' : `${n} exercises`} waiting to sync${err ? ` · ${err}` : ''}` : c.id === active ? 'Open now' : 'All synced';
    return `<li class="${c.id === active ? 'on' : ''}"><button class="use" data-use="${esc(c.id)}"><b>${esc(c.name)}</b><small>${esc(st)}</small></button><button class="lnk" data-editc="${esc(c.id)}">Edit</button></li>`;
  }).join('');
  return `<header class="bar"><button class="back" data-go="home">‹ Home</button><span class="bt">Sheets</span></header>
  <h1>Your sheets</h1>
  <ul class="cl">${rows}</ul>
  <button class="add" data-newc>+ Add a sheet</button>
  <p class="hint">Each spreadsheet needs its own copy of the script, with its own web app URL and token.</p>`;
}
function home() {
  if (!prog) return `${homeBar()}<h1>Loading your program…</h1>${syncBtn()}`;
  const ws = weeks();
  if (!ws.length) return `${homeBar()}<h1>No weeks found</h1><p class="lead">The app looks for "Week 1" and "Day 1" in column A, with exercise letters (A, B, C…) under each day and the name in the Exercise column.</p>${syncBtn()}`;
  if (!week(prefs.wk)) prefs.wk = defaultWeek();
  const W = week(prefs.wk), wi = ws.indexOf(W), t = today();
  const plates = W.days.map(D => {
    const started = D.ex.filter(X => exSets(W.w, D.d, X).length);
    const dates = started.flatMap(X => exSets(W.w, D.d, X).map(s => s.date)).sort(), last = dates[dates.length - 1];
    const status = !D.ex.length ? 'No exercises yet' : !started.length ? 'Not started'
      : dates.includes(t) ? `In progress today · ${started.length} of ${D.ex.length} exercises`
      : started.length >= D.ex.length ? `Done · ${fd(last)}` : `${started.length} of ${D.ex.length} exercises · ${fd(last)}`;
    const [c, on] = col(D.d);
    return `<button class="plate" style="--c:${c};--on:${on}" data-day="${D.d}"><span class="pn">${esc(D.label)}</span><span class="ps">${esc(D.ex.map(x => x.name).join(' · '))}</span><span class="pst">${esc(status)}</span></button>`;
  }).join('');
  return `${homeBar()}
  <div class="wk"><h1>${esc(W.label)}</h1><span class="arr"><button data-wk="-1" aria-label="Previous week" ${wi <= 0 ? 'disabled' : ''}>‹</button><button data-wk="1" aria-label="Next week" ${wi >= ws.length - 1 ? 'disabled' : ''}>›</button></span></div>
  ${syncBtn()}
  <div class="plates">${plates || '<p class="empty">No days in this week yet.</p>'}</div>`;
}
function addForm() {
  return `<form class="addf" id="addf">
    <label for="an">Exercise<input id="an" name="n" required autocomplete="off"></label>
    <div class="g3"><label for="ak">Kg<input id="ak" name="k" inputmode="decimal"></label><label for="as">Sets<input id="as" name="s" inputmode="numeric"></label><label for="ar">Reps<input id="ar" name="r"></label></div>
    <div class="g2"><button type="button" class="btn ghost" data-cancel>Cancel</button><button class="btn" id="addgo">Add and open</button></div>
    <p class="hint">Adds a row to your sheet under this day, so it needs a connection.</p>
  </form>`;
}
function dayV() {
  const D = day(ui.w, ui.d);
  if (!D) { ui.view = 'home'; return home(); }
  const items = D.ex.map(X => {
    const work = exSets(ui.w, ui.d, X).filter(s => !s.warm);
    const pr = !work.length ? '' : RANGE.test(X.rx.sets) ? `${work.length} of ${X.rx.sets} sets` : `${work.length} ${work.length === 1 ? 'set' : 'sets'}`;
    return `<li><button class="${work.length ? 'done' : ''}" data-ex="${esc(X.l)}"><span class="lt">${esc(X.l)}</span><span class="en">${esc(X.name)}<small>${esc(rxMain(X.rx))}</small></span><span class="pr">${esc(pr)}</span></button></li>`;
  }).join('');
  return `<header class="bar"><button class="back" data-go="home">‹ ${esc(wLabel(ui.w))}</button></header>
  <div class="dh"><span class="dot"></span><h1>${esc(D.label)}</h1></div>
  ${D.drill ? `<div class="drill"><small>Primer</small>${linkify(D.drill)}</div>` : ''}
  <ol class="exl">${items || '<li class="empty">No exercises under this day yet.</li>'}</ol>
  ${ui.adding ? addForm() : '<button class="add" data-add>+ Add exercise</button>'}`;
}
function editor(s) {
  return `<div class="ed">
  <div class="stp"><span>Kg</span><button data-adj="kg" data-by="-1" aria-label="Less weight">−</button><b>${esc(L.fmtKg(s.kg))}</b><button data-adj="kg" data-by="1" aria-label="More weight">+</button></div>
  <div class="stp"><span>Reps</span><button data-adj="reps" data-by="-1" aria-label="Fewer reps">−</button><b>${esc(s.reps)}</b><button data-adj="reps" data-by="1" aria-label="More reps">+</button></div>
  ${s.warm ? '' : `<div class="chips">${['Easy', 'Medium', 'Hard'].map(d => `<button data-diff="${d}" class="${s.diff === d ? 'sel' : ''}">${d}</button>`).join('')}</div>`}
  <div class="edb"><button class="del" data-del>Delete set</button><button class="btn" data-edit="${esc(s.id)}">Done</button></div></div>`;
}
function exV() {
  const X = exf(ui.w, ui.d, ui.l);
  if (!X) { ui.view = 'day'; return dayV(); }
  const t = today(), ts = todayList(ui.w, ui.d, X), n = ts.filter(s => !s.warm).length, lt = lastTime(X.name);
  let k = 0;
  const list = ts.map(s => {
    const lab = s.warm ? 'W' : String(++k), on = ui.edit === s.id;
    return `<li><button class="row" data-edit="${esc(s.id)}" aria-expanded="${on}"><span class="sn">${lab}</span><span>${esc(kgt(s.kg))} × ${esc(s.reps)}</span><span class="df">${esc(s.warm ? 'Warm-up' : s.diff || 'Not rated')}</span><span class="chev">${on ? 'Close' : 'Edit'}</span></button>${on ? editor(s) : ''}</li>`;
  }).join('');
  const ltw = lt ? L.group(lt.sets).filter(r => !r.warm).map(r => `${kgt(r.kg)} ${r.n}×${r.reps}`).join(' · ') : '';
  return `<header class="bar"><button class="back" data-go="day">‹ ${esc(dLabel(ui.w, ui.d))}</button><span class="bt">${esc(wLabel(ui.w))}</span></header>
  <h1 class="exh">${esc(X.l)}. ${esc(X.name)}</h1>
  <div class="rxm">${esc(rxMain(X.rx))}</div>${rxSub(X.rx) ? `<div class="rxs">${esc(rxSub(X.rx))}</div>` : ''}
  ${X.rx.warmup ? `<p class="rxn"><b>Warm-up:</b> ${linkify(X.rx.warmup)}</p>` : ''}
  ${X.rx.notes ? `<p class="rxn">${linkify(X.rx.notes)}</p>` : ''}
  <p class="last">${lt ? `Last time, ${fd(lt.date)}: <b>${esc(ltw || 'warm-ups only')}</b>` : 'No earlier log of this exercise'}</p>
  <div class="wheels">
    <div class="wcol"><span id="lkg">Weight (kg)</span><div class="ww"><div class="wheel" id="wkg" tabindex="0" role="group" aria-labelledby="lkg"></div></div></div>
    <div class="wcol"><span id="lrp">Reps</span><div class="ww"><div class="wheel" id="wrp" tabindex="0" role="group" aria-labelledby="lrp"></div></div></div>
  </div>
  <div class="rate"><span id="lrate">How did it feel?</span><div class="chips" role="group" aria-labelledby="lrate">${['Easy', 'Medium', 'Hard'].map(d => `<button data-rate="${d}" aria-pressed="${ui.diff === d}" class="${ui.diff === d ? 'sel' : ''}">${d}</button>`).join('')}</div></div>
  <button class="logb" data-log="set"><b>${ORD[n] ? `Log ${ORD[n]} set` : `Log set ${n + 1}`}</b><span id="lval"></span></button>
  <button class="wu" data-log="warm">+ Log as a warm-up set</button>
  ${syncBtn()}
  <button class="tog" data-tog aria-expanded="${ui.open}">Today's sets (${ts.length})<span>${ui.open ? 'Hide' : 'Show and edit'}</span></button>
  ${ui.open ? (ts.length ? `<ul class="sets">${list}</ul>` : '<p class="empty">No sets yet today. Each one you log shows up here.</p>') : ''}
  ${hasCol('notes') ? `<label class="notes" for="nt">Notes for today<input id="nt" value="${esc(noteFor(ui.w, ui.d, X, t))}" placeholder="Optional, goes in the Notes column" autocomplete="off"></label>` : ''}`;
}
function tbl(rows) {
  return `<div class="scroll"><table><thead><tr><th>Warm-up</th><th>Kg</th><th>Sets</th><th>Reps</th><th>Difficulty</th></tr></thead><tbody>${rows.map(r => `<tr><td>${r.warm ? 'W' : ''}</td><td class="n">${esc(L.fmtKg(r.kg))}</td><td class="n">${r.n}</td><td class="n">${esc(r.reps)}</td><td>${esc(r.diffs.filter(Boolean).join(', '))}</td></tr>`).join('')}</tbody></table></div>`;
}
function logged() {
  const out = [];
  for (const W of weeks()) for (const D of W.days) for (const X of D.ex) { const s = exSets(W.w, D.d, X); if (s.length) out.push({ W, D, X, s }); }
  return out;
}
function card(o, date) {
  const sets = o.s.filter(s => s.date === date), note = noteFor(o.W.w, o.D.d, o.X, date);
  return `<div class="card"><button class="ch" data-open="${o.W.w}|${o.D.d}|${esc(o.X.l)}"><b>${esc(o.X.l)}. ${esc(o.X.name)}</b><small>${esc(o.W.label)} · ${esc(o.D.label)}</small></button>${tbl(L.group(sets))}${note ? `<p class="cn">${esc(note)}</p>` : ''}</div>`;
}
function todayV() {
  const t = today(), es = logged().filter(o => o.s.some(s => s.date === t));
  return `<header class="bar"><button class="back" data-go="home">‹ Home</button><span class="bt">Today's log</span></header>
  <h1>${fdl(t)}</h1>${es.length ? es.map(o => card(o, t)).join('') : '<p class="empty">Nothing logged yet today. Pick a day on the home screen to start.</p>'}`;
}
function pastV() {
  const t = today(), all = logged(), dates = [...new Set(all.flatMap(o => o.s.map(s => s.date)))].filter(d => d < t).sort().reverse();
  return `<header class="bar"><button class="back" data-go="home">‹ Home</button><span class="bt">Past logs</span></header><h1>Past logs</h1>` + (dates.map((dt, i) => {
    const es = all.filter(o => o.s.some(s => s.date === dt));
    const days = [...new Set(es.map(o => `${o.W.label} ${o.D.label}`))];
    return `<details class="pl" ${i === 0 ? 'open' : ''}><summary><b>${fdl(dt)}</b><span>${esc(days.join(', '))} · ${es.length} ${es.length === 1 ? 'exercise' : 'exercises'}</span></summary>${es.map(o => card(o, dt)).join('')}</details>`;
  }).join('') || '<p class="empty">No past sessions yet.</p>');
}

/* ---------- wheels ---------- */
function wheel(el, vals, fmt, val, set) {
  let i0 = 0, bd = Infinity;
  vals.forEach((v, i) => { const dd = Math.abs(v - val); if (dd < bd) { bd = dd; i0 = i; } });
  el.innerHTML = '<div class="pad"></div>' + vals.map((v, i) => `<div class="wi" data-i="${i}">${fmt(v)}</div>`).join('') + '<div class="pad"></div>';
  const items = el.querySelectorAll('.wi');
  let cur = -1;
  const pick = i => { if (i !== cur) { if (items[cur]) items[cur].classList.remove('on'); items[i].classList.add('on'); cur = i; set(vals[i]); updVal(); } };
  el.scrollTop = i0 * H; pick(i0);
  el.addEventListener('scroll', () => pick(Math.max(0, Math.min(vals.length - 1, Math.round(el.scrollTop / H)))), { passive: true });
  el.addEventListener('click', ev => { const it = ev.target.closest('.wi'); if (it) el.scrollTo({ top: it.dataset.i * H, behavior: 'smooth' }); });
  el.addEventListener('keydown', ev => {
    const d = ev.key === 'ArrowDown' ? 1 : ev.key === 'ArrowUp' ? -1 : 0;
    if (d) { ev.preventDefault(); el.scrollTo({ top: Math.max(0, Math.min(vals.length - 1, cur + d)) * H }); }
  });
}
function updVal() { const el = $('#lval'); if (el) el.textContent = `${kgt(ui.kg)} × ${ui.reps}`; }

function render(top) {
  const v = ui.view, [c, on] = col(ui.d);
  app.style.cssText = v === 'day' || v === 'ex' ? `--c:${c};--on:${on}` : '';
  view.innerHTML = (v === 'setup' ? setupV : v === 'sheets' ? sheetsV : v === 'day' ? dayV : v === 'ex' ? exV : v === 'today' ? todayV : v === 'past' ? pastV : home)();
  if (ui.view === 'ex') {
    wheel($('#wkg'), L.kgList(ui.kg), L.fmtKg, ui.kg, x => { ui.kg = x; });
    wheel($('#wrp'), REPS, String, ui.reps, x => { ui.reps = x; });
  }
  updateStatus();
  if (top) window.scrollTo(0, 0);
}
function toast(msg, undo) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button id="undo">Undo</button>' : ''}`;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 5000);
  if (undo) $('#undo').onclick = () => { undo(); el.classList.remove('show'); };
}

/* ---------- actions ---------- */
function openEx(l) {
  ui.view = 'ex'; ui.l = l; ui.edit = null; ui.open = false; ui.diff = '';
  const X = exf(ui.w, ui.d, l);
  if (X) setDefaults(X, todayList(ui.w, ui.d, X));
  render(true);
}
function logSet(warm) {
  const X = exf(ui.w, ui.d, ui.l);
  if (!X) return;
  const p = editable(ui.w, ui.d, X);
  const s = { id: L.uid(), warm, kg: ui.kg, reps: ui.reps, diff: warm ? '' : ui.diff };
  p.sets.push(s); touch(p);
  const n = p.sets.filter(z => !z.warm).length;
  if (!warm) { setDefaults(X, p.sets); ui.diff = ''; }
  render();
  toast(`${warm ? 'Warm-up' : `Set ${n}`} logged · ${kgt(s.kg)} × ${s.reps}${warm ? '' : ` · ${s.diff || 'not rated'}`}`, () => {
    const q = editable(ui.w, ui.d, X);
    let i = q.sets.findIndex(z => z.id === s.id);
    if (i < 0) for (let j = q.sets.length - 1; j >= 0; j--) { const z = q.sets[j]; if (!!z.warm === warm && z.kg === s.kg && z.reps === s.reps) { i = j; break; } }
    if (i >= 0) q.sets.splice(i, 1);
    ui.kg = s.kg; ui.reps = s.reps; if (!warm) ui.diff = s.diff;
    touch(q);
    if (ui.view === 'ex') render();
  });
}
function mutateSet(fn) {
  const X = exf(ui.w, ui.d, ui.l);
  if (!X) return;
  const p = editable(ui.w, ui.d, X), i = p.sets.findIndex(s => s.id === ui.edit);
  if (i < 0) return;
  fn(p, i); touch(p); render();
}
async function connect(form) {
  const f = new FormData(form), name = String(f.get('n') || '').trim(), url = String(f.get('u') || '').trim(), token = String(f.get('t') || '').trim();
  if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(url)) { ui.err = 'The URL should start with https://script.google.com/ and end with /exec.'; render(); return; }
  const dup = conns.find(x => x.url === url && x.id !== ui.cid);
  if (dup) { ui.err = `That sheet is already in the app as "${dup.name}".`; render(); return; }
  const old = conns.find(x => x.id === ui.cid);
  const c = { id: old ? old.id : L.uid(), url, token,
    name: name || (old ? old.name : `Sheet ${conns.length + 1}`), auto: !name && (!old || !!old.auto) };
  const btn = $('#sgo');
  btn.disabled = true; btn.textContent = 'Connecting…';
  try {
    const res = await api(c, { action: 'read' });
    if (old) Object.assign(old, c); else conns.push(c);
    active = c.id; saveConns(); loadActive(); setProgram(res);
    sync.state = 'ok'; sync.msg = ''; ui.err = ''; ui.cid = null; ui.view = 'home';
    render(true); syncAll();
  } catch (e) {
    ui.err = `Couldn't connect: ${e.message}.`; render();
  }
}
function switchTo(id) {
  if (!conns.some(c => c.id === id)) return;
  active = id; saveConns(); loadActive();
  sync.state = sync.errs[id] ? 'error' : ''; sync.msg = sync.errs[id] || '';
  ui.view = 'home'; ui.edit = null; ui.adding = false;
  render(true);
  refresh();
}
function removeConn(id) {
  conns = conns.filter(c => c.id !== id);
  ['program', 'pending', 'prefs'].forEach(n => store.del(key(n, id)));
  delete sync.errs[id];
  ui.rmArm = false; ui.cid = null;
  if (active === id) { active = conns.length ? conns[0].id : null; loadActive(); sync.state = ''; sync.msg = ''; }
  saveConns();
  ui.view = conns.length ? 'sheets' : 'setup';
  render(true);
  refresh();
}
async function addExercise(form) {
  const f = new FormData(form), name = String(f.get('n') || '').trim();
  if (!name) return;
  const btn = $('#addgo');
  btn.disabled = true; btn.textContent = 'Adding…';
  try {
    const res = await api(cur(), { action: 'addExercise', w: ui.w, d: ui.d, name, load: f.get('k'), sets: f.get('s'), reps: f.get('r') });
    setProgram(res); ui.adding = false; openEx(res.added.l);
  } catch (e) {
    btn.disabled = false; btn.textContent = 'Add and open';
    toast(`Couldn't add it: ${e.message}`);
  }
}

document.addEventListener('click', ev => {
  const b = ev.target.closest('button');
  if (!b || b.id === 'undo') return;
  const q = b.dataset;
  if (q.go) { ui.edit = null; ui.adding = false; ui.err = ''; ui.rmArm = false; ui.view = q.go; render(true); }
  else if (q.use) switchTo(q.use);
  else if ('newc' in q) { ui.cid = null; ui.err = ''; ui.rmArm = false; ui.view = 'setup'; render(true); }
  else if (q.editc) { ui.cid = q.editc; ui.err = ''; ui.rmArm = false; ui.view = 'setup'; render(true); }
  else if (q.rmc) { if (!ui.rmArm) { ui.rmArm = true; render(); } else removeConn(q.rmc); }
  else if ('sync' in q) { clearTimeout(sync.retry); if (anyWaiting()) syncAll(); else refresh(); }
  else if (q.wk) { const ws = weeks(), W = ws[ws.indexOf(week(prefs.wk)) + Number(q.wk)]; if (W) { prefs.wk = W.w; store.set(key('prefs'), prefs); render(); } }
  else if (q.day) { ui.w = prefs.wk; ui.d = +q.day; ui.view = 'day'; ui.adding = false; render(true); }
  else if (q.ex) openEx(q.ex);
  else if (q.open) { const [w, d, l] = q.open.split('|'); ui.w = +w; ui.d = +d; openEx(l); }
  else if (q.log) logSet(q.log === 'warm');
  else if (q.rate) {
    ui.diff = ui.diff === q.rate ? '' : q.rate;
    document.querySelectorAll('[data-rate]').forEach(x => { const on = x.dataset.rate === ui.diff; x.classList.toggle('sel', on); x.setAttribute('aria-pressed', on); });
  }
  else if ('tog' in q) { ui.open = !ui.open; render(); }
  else if (q.edit) { ui.edit = ui.edit === q.edit ? null : q.edit; render(); }
  else if (q.adj) mutateSet((p, i) => {
    const s = p.sets[i], by = Number(q.by);
    if (q.adj === 'kg') { const v = Number(s.kg) || 0, step = (by > 0 ? v < 50 : v <= 50) ? 1 : 2.5; s.kg = Math.max(0, +(v + by * step).toFixed(2)); }
    else s.reps = Math.max(1, (Number(s.reps) || 0) + by);
  });
  else if (q.diff) mutateSet((p, i) => { p.sets[i].diff = p.sets[i].diff === q.diff ? '' : q.diff; });
  else if ('del' in q) {
    let gone = null, at = -1;
    mutateSet((p, i) => { gone = p.sets.splice(i, 1)[0]; at = i; });
    ui.edit = null; render();
    if (gone) toast('Set deleted', () => { const X = exf(ui.w, ui.d, ui.l); if (!X) return; const p = editable(ui.w, ui.d, X); p.sets.splice(Math.min(at, p.sets.length), 0, gone); touch(p); render(); });
  }
  else if ('add' in q) { ui.adding = true; render(); const el = $('#an'); if (el) el.focus(); }
  else if ('cancel' in q) { ui.adding = false; render(); }
});
document.addEventListener('submit', ev => {
  ev.preventDefault();
  if (ev.target.id === 'setupf') connect(ev.target);
  else if (ev.target.id === 'addf') addExercise(ev.target);
});
document.addEventListener('input', ev => {
  if (ev.target.id !== 'nt') return;
  const X = exf(ui.w, ui.d, ui.l);
  if (!X) return;
  const p = editable(ui.w, ui.d, X);
  p.note = ev.target.value; p.ts = Date.now(); savePend();
  clearTimeout(sync.timer); sync.timer = setTimeout(syncAll, 1500);
  updateStatus();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !cur()) return;
  if (anyWaiting()) syncAll();
  else if (!prog || Date.now() - prog.fetched > 60000) refresh();
});
window.addEventListener('online', () => { if (anyWaiting()) syncAll(); else refresh(); });
window.addEventListener('offline', updateStatus);

render(true);
if (cur()) refresh();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
