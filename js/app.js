// FORGE — Main Application Logic
// ================================

(function() {
  'use strict';

  // ===== STATE =====
  const state = {
    currentTab: 'home',
    cycleIndex: 0,          // DERIVED from completedDays, never stored. See deriveCycleIndex().
    workoutActive: false,
    workoutPhase: 'overview', // overview | warmup | exercise | complete
    currentExerciseIndex: 0,
    currentSetIndex: 0,
    editingSetIndex: null,
    savedAt: null,           // when a set was last saved (performance.now), for the double-tap guard
    skippedExercises: [],
    activeWorkoutLog: null,
    timerInterval: null,
    timerRemaining: 0,
    timerEndAt: 0,
    timerRunning: false,
    timerTotal: 0,           // full length of the current rest, for the progress bar
    bodyWeight: 180,         // default, configurable in settings
    workoutSize: 'normal',   // light | normal | extended -> which tiers load
    pickedDayId: null,       // an alternate chosen from the picker; null = scheduled
    countsAsSlot: null,      // true/false override for "counts toward the cycle"
    weightUnit: 'lbs',      // 'lbs' or 'kg': how weights show (storage is always lb), v0.45
    distUnit: 'mi',         // 'mi' or 'km': how cardio distance shows (v0.45; rower too from v0.46)
    inputDraft: null,       // typed values kept across a tab switch, v0.46
    carried: {},            // exact stored values behind converted boxes, v0.47
    workoutStartTime: null,
    calendarMonth: new Date().getMonth(),
    calendarYear: new Date().getFullYear(),
    stopwatchRunning: false,
    stopwatchStart: 0,
    stopwatchInterval: null,
    stopwatchElapsed: 0,
    plateCalc: { bar: 45, plates: [], target: null }
  };

  // ===== SANDBOX =====
  // A throwaway copy of your data for showing the app off. While it's on, every
  // read and write goes to the copy, held in sessionStorage: it survives a reload
  // but dies when the app is closed. Real localStorage is never touched.
  // On or off is decided once, at boot.
  const Sandbox = {
    on: false,
    data: null,      // { key: JSON string }, mirrors how localStorage holds it
    frozen: false,   // set just before a reload so nothing writes on the way out
    load() {
      try {
        const raw = sessionStorage.getItem('forge_sandbox');
        if (raw) { this.data = JSON.parse(raw); this.on = true; }
      } catch (e) {}
      this.fromLink();
    },
    // Front door (v0.42): opening index.html?sandbox (the home screen shortcut)
    // starts the sandbox with no confirm. Nothing has run yet, so localStorage
    // already holds the real state, a live workout included. The address is
    // cleaned straight away so a reload or a shared link doesn't re-trigger it.
    fromLink() {
      let asked = false;
      try { asked = new URLSearchParams(location.search).has('sandbox'); } catch (e) {}
      if (!asked) return;
      try { history.replaceState(history.state, '', location.pathname + location.hash); } catch (e) {}
      if (this.on) return;   // already in: keep the copy you were playing with
      const copy = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf('forge_') === 0) copy[k.slice(6)] = localStorage.getItem(k);
      }
      try { sessionStorage.setItem('forge_sandbox', JSON.stringify(copy)); }
      catch (e) { return; }   // no session storage: open normally, real data untouched
      this.data = copy;
      this.on = true;
    },
    save() {
      try { sessionStorage.setItem('forge_sandbox', JSON.stringify(this.data)); } catch (e) {}
    }
  };
  Sandbox.load();

  // ===== STORAGE =====
  // v0.52: a key that can't be read is never mistaken for an empty one. Its
  // raw text is copied aside (forge_<key>_unreadable_<time>) before anything
  // can write over it; if even that copy fails, the key is locked and every
  // write to it is refused, so the next save can't replace a whole history
  // with one workout. set() says whether the write landed (a full phone
  // throws), so callers can keep what they were saving.
  const Store = {
    locked: {},
    unsaved: new Set(),   // v0.61.3: keys whose last write didn't land; showFull() says so
    moved: [],   // keys copied aside this launch: the app says so once
    get(key) {
      let raw;
      try { raw = Sandbox.on ? Sandbox.data[key] : localStorage.getItem('forge_' + key); }
      catch (e) { this.locked[key] = true; return null; }
      if (raw == null) return null;
      try { return JSON.parse(raw); }
      catch (e) { this.quarantine(key, raw); return null; }
    },
    quarantine(key, raw) {
      if (this.locked[key] === 'moved') return;
      const aside = key + '_unreadable_' + Date.now();
      try {
        if (Sandbox.on) { Sandbox.data[aside] = raw; Sandbox.save(); }
        else localStorage.setItem('forge_' + aside, raw);
        this.locked[key] = 'moved';   // the original text is safe; writes may go ahead
        this.moved.push(aside);
      } catch (e) { this.locked[key] = true; }
    },
    set(key, val) {
      if (Sandbox.frozen) return false;
      const ok = this.write(key, val);
      // preRestore has its own message and nothing on the phone hangs on it.
      if (key !== 'preRestore') { if (ok) this.unsaved.delete(key); else this.unsaved.add(key); showFull(); }
      return ok;
    },
    write(key, val) {
      if (this.locked[key] === true) return false;
      try {
        const json = JSON.stringify(val);
        if (Sandbox.on) { Sandbox.data[key] = json; Sandbox.save(); return true; }
        localStorage.setItem('forge_' + key, json);
        if (this.locked[key] === 'moved') delete this.locked[key];   // readable again
        return true;
      } catch (e) { return false; }
    },
    remove(key) {
      if (Sandbox.frozen) return;
      if (this.unsaved.delete(key)) showFull();
      if (Sandbox.on) { delete Sandbox.data[key]; Sandbox.save(); return; }
      localStorage.removeItem('forge_' + key);
    },
    clearAll() {
      if (Sandbox.frozen) return;
      this.unsaved.clear();
      showFull();
      if (Sandbox.on) { Sandbox.data = {}; Sandbox.save(); return; }
      // Only FORGE's own keys: every copy on this account shares one web address,
      // and localStorage.clear() would empty the whole address.
      Object.keys(localStorage).filter(k => k.indexOf('forge_') === 0).forEach(k => localStorage.removeItem(k));
    },
    getLogs() { return this.get('logs') || {}; },
    saveLogs(logs) { return this.set('logs', logs); },
    getPRs() { return this.get('prs') || {}; },
    savePRs(prs) { return this.set('prs', prs); },
    getSettings() {
      return this.get('settings') || {
        bodyWeight: 180,
        workoutSize: 'normal',
        weightUnit: 'lbs',
        sizeShift: 33,  // a phone with no saved settings never had the old sizes
        restPreset: 'recommended'   // v0.59: a new lifter's default; stampRestPreset() keeps older phones on Short
      };
    },
    saveSettings(s) { return this.set('settings', s); },
    getCompletedDays() { return this.get('completedDays') || []; },
    getActiveWorkout() { return this.get('activeWorkout'); },
    saveActiveWorkout(data) {
      if (data) this.set('activeWorkout', data);
      else this.remove('activeWorkout');
    }
  };

  // v0.61.3 (ledger 66): a full phone used to drop sets without a word until
  // the workout was finished. The line stays on every screen until what didn't
  // save has saved.
  function showFull() {
    const bar = document.getElementById('full-warning');
    if (!Store.unsaved.size) { if (bar) bar.remove(); return; }
    const page = document.querySelector('.main-wrap');
    if (bar || !page) return;
    const el = document.createElement('div');
    el.id = 'full-warning';
    el.className = 'full-warning';
    el.setAttribute('role', 'alert');
    el.innerHTML = `<span><b>Not saved.</b> This phone\u2019s storage is full, so FORGE can\u2019t keep what you just did. Keep the app open, free up some space, then tap Try again.</span>
      <button class="action-btn" id="full-retry" onclick="FORGE.retryFull()">Try again</button>`;
    page.parentNode.insertBefore(el, page);
  }
  // Only the workout in progress is held in memory; anything else that failed
  // is saved again by doing it again.
  function retryFull() {
    const live = Store.unsaved.has('activeWorkout');
    Store.unsaved.clear();
    if (live) persistWorkoutState();
    showFull();
  }

  function todayLocal() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  }

  // Converts any stored ISO timestamp (UTC) to the LOCAL calendar date it happened on.
  // Fixes the family of bugs where evening workouts got stamped with tomorrow's date.
  function localDateOf(isoString) {
    const d = new Date(isoString);
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  }

  // ===== CYCLE DERIVATION =====
  // Cycle position is no longer a stored counter. It is recomputed from what
  // you actually logged, so it self-heals after a cache clear, a
  // restore, or a manual calendar edit. Nothing to count, nothing to drift.


  function cycleLen() { return FORGE_DATA.cycleDays.length; }

  // ===== WORKOUT SIZE =====
  // Every exercise carries tier 1, 2 or 3 and the sizes are cumulative:
  // light = tier 1, normal = 1+2, extended = everything (v0.33: on the six cycle days
  // tier 1 is the old 1+2, tier 2 the old 3, tier 3 the new moves). One list per day,
  // three views of it, so nothing is authored twice.
  const SIZE_TIERS = { light: 1, normal: 2, extended: 3 };
  const SIZE_ORDER = ['light', 'normal', 'extended'];

  function exercisesFor(workout, size) {
    if (!workout || !workout.exercises) return [];
    const max = SIZE_TIERS[size] || 2;
    const filtered = workout.exercises.filter(ex => (ex.tier || 1) <= max);
    return filtered.length ? filtered : workout.exercises;   // never serve an empty day
  }

  // rest: a rest preset other than the one in Settings (a past workout's).
  function minutesFor(workout, size, rest) {
    const base = (workout && workout.minutesBySize && workout.minutesBySize[size]) || 0;
    return base ? base + restExtraMinutes(exercisesFor(workout, size), rest || restPreset()) : 0;
  }

  // The exercise list the ACTIVE session is running. Locked in at start, so
  // changing size mid-workout can't renumber the exercises under you.
  function activeExercises() {
    const day = activeDay();
    const workout = FORGE_DATA.workouts[day.id];
    const size = (state.activeWorkoutLog && state.activeWorkoutLog.size) || state.workoutSize;
    // v0.32: moves added mid-session ride at the end of the plan, in the
    // order they were added, so every index still lines up with the log.
    const plan = exercisesFor(workout, size).concat(addedExercises());
    // v0.53: the log is positional. If an update changed this day's list
    // while a workout was in progress (moves moved between days), the log is
    // the record: run its moves, in its order, so no set lands on another move.
    const logged = state.activeWorkoutLog && state.activeWorkoutLog.exercises;
    if (Array.isArray(logged) && (logged.length !== plan.length || logged.some((e, i) => !e || !plan[i] || e.id !== plan[i].id))) {
      return logged.map(x => {
        const e = x || {};
        return plan.find(p => p.id === e.id) || exDef(e.id) || {
          id: e.id, name: e.name || e.id || 'Exercise', sets: 1, reps: e.target || '-', rpe: '-', rest: 60, restLabel: '60 sec', weightMode: 'free', tip: '', video: ''
        };
      });
    }
    return plan;
  }

  // ===== ADDED EXERCISES AND CARDIO (v0.32) =====
  // activeWorkoutLog.extras holds the ids added to this session from the
  // workout list. An id the app no longer knows still gets a row, built from
  // the log, so the list can never fall out of step with the logged sets.
  function addedExercises() {
    const log = state.activeWorkoutLog;
    const ids = (log && log.extras) || [];
    return ids.map(id => exDef(id) || {
      id: id, name: ((log.exercises.find(e => e.id === id) || {}).name) || id,
      sets: 1, reps: '-', rpe: '-', rest: 60, restLabel: '60 sec', weightMode: 'free', tip: '', video: ''
    });
  }

  function isCardio(ex) { return !!ex && ex.trackMode === 'cardio'; }

  // Every exercise object the app knows: each day's list in turn, then the
  // library (moves on no day, v0.38). A move on several days appears once
  // per day; the first one found is the one exDef() hands back.
  function allMoveDefs() {
    const out = [];
    Object.keys(FORGE_DATA.workouts).forEach(wid => {
      (FORGE_DATA.workouts[wid].exercises || []).forEach(ex => out.push(ex));
    });
    return out.concat(FORGE_DATA.library || []);
  }

  // Every move the app knows, once each: cardio first, then grouped under
  // the first workout that uses it, then the library as "More moves".
  function addCatalog() {
    const seen = {};
    const groups = [];
    const cardio = FORGE_DATA.cardio || [];
    if (cardio.length) groups.push({ label: 'Cardio', items: cardio });
    cardio.forEach(e => { seen[e.id] = true; });
    FORGE_DATA.cycleDays.concat(Object.values(FORGE_DATA.alternates || {})).forEach(d => {
      const w = FORGE_DATA.workouts[d.id];
      if (!w) return;
      const items = (w.exercises || []).filter(e => {
        if (seen[e.id]) return false;
        seen[e.id] = true;
        return true;
      });
      if (items.length) groups.push({ label: d.name, items: items });
    });
    const more = (FORGE_DATA.library || []).filter(e => !seen[e.id]);
    if (more.length) groups.push({ label: 'More moves', items: more });
    return groups;
  }

  // ===== ADD EXERCISE SHEET: search, muscle group and workout filters (v0.40) =====
  // Muscle groups come from `cats` on each move in data.js (a move can carry
  // two, so dips turn up under Chest and Arms). Cardio is its own group, made
  // here. A move with no tag falls into "Other", so it can't hide.
  const CAT_LABELS = [
    ['chest', 'Chest'], ['back', 'Back'], ['shoulders', 'Shoulders'], ['arms', 'Arms'],
    ['quads', 'Quads'], ['glutes', 'Hips, glutes & hams'], ['calves', 'Calves & shins'],
    ['core', 'Core'], ['neck', 'Neck'], ['fullbody', 'Full body'], ['cardio', 'Cardio'],
    ['other', 'Other']
  ];
  const LIBRARY_DAY = 'more-moves';
  let addFilter = { cat: '', day: '', q: '' };

  function catsOf(ex) {
    return isCardio(ex) ? ['cardio'] : (ex.cats && ex.cats.length ? ex.cats : ['other']);
  }

  // Every move once, as exDef() gives it (so the numbers shown are the numbers
  // an added copy starts with): cardio, then every day's list, then the library.
  function allAddMoves() {
    const seen = {};
    const out = [];
    const take = e => { if (e && !seen[e.id]) { seen[e.id] = true; out.push(e); } };
    (FORGE_DATA.cardio || []).forEach(take);
    allMoveDefs().forEach(e => take(exDef(e.id)));
    return out;
  }

  // One entry per workout, with every move on it at every size, then the
  // library as "More moves". A move on several days is on each of them.
  function addDays() {
    const uniq = ids => ids.filter((id, i) => ids.indexOf(id) === i);
    const days = FORGE_DATA.cycleDays.concat(Object.values(FORGE_DATA.alternates || {})).map(d => {
      const w = FORGE_DATA.workouts[d.id];
      return { id: d.id, name: d.name, ids: w ? uniq(w.exercises.map(e => e.id)) : [] };
    }).filter(d => d.ids.length);
    const lib = uniq((FORGE_DATA.library || []).map(e => e.id));
    if (lib.length) days.push({ id: LIBRARY_DAY, name: 'More moves', ids: lib });
    return days;
  }

  const addEsc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

  function addRowHtml(ex, inPlan) {
    const taken = inPlan[ex.id];
    const sub = isCardio(ex) ? 'Time · distance · level' : `${ex.sets} × ${shortReps(ex.reps)}`;
    return `
        <button class="pick-row add-row${taken ? ' taken' : ''}"
                ${taken ? 'disabled' : `onclick="FORGE.addExercise('${ex.id}')"`}>
          <span class="pick-body">
            <span class="pick-name">${ex.name}</span>
            <span class="pick-sub">${taken ? 'Already in today’s list' : sub}</span>
          </span>
          <i class="ti ti-${taken ? 'check' : 'plus'}"></i>
        </button>`;
  }

  // Redraws only the list, so the search box keeps its focus and the keyboard
  // stays up while typing.
  function renderAddList() {
    const box = document.getElementById('add-list');
    if (!box) return;
    const f = addFilter;
    const needle = f.q.trim().toLowerCase();
    const inPlan = {};
    activeExercises().forEach(e => { inPlan[e.id] = true; });
    const hit = ex => !needle || ex.name.toLowerCase().indexOf(needle) !== -1;
    let html = '';
    let any = false;
    if (f.cat || f.day) {
      // A filtered list is flat. By workout it keeps the workout's order; by
      // muscle group alone it is A to Z.
      let list;
      const day = f.day ? addDays().find(d => d.id === f.day) : null;
      if (day) list = day.ids.map(exDef).filter(Boolean);
      else list = allAddMoves().slice().sort((a, b) => a.name.localeCompare(b.name));
      list = list.filter(ex => (!f.cat || catsOf(ex).indexOf(f.cat) !== -1) && hit(ex));
      const catName = (CAT_LABELS.find(c => c[0] === f.cat) || [])[1];
      const label = [day && day.name, catName].filter(Boolean).join(' · ');
      if (list.length) {
        any = true;
        html = `<div class="add-group"><div class="sheet-section-label">${label}</div>${list.map(ex => addRowHtml(ex, inPlan)).join('')}</div>`;
      }
    } else {
      addCatalog().forEach(g => {
        const items = g.items.filter(hit);
        if (!items.length) return;
        any = true;
        html += `<div class="add-group"><div class="sheet-section-label">${g.label}</div>${items.map(ex => addRowHtml(ex, inPlan)).join('')}</div>`;
      });
    }
    box.innerHTML = html;
    const empty = document.getElementById('add-empty');
    if (empty) empty.hidden = any;
  }

  function openAddSheet() {
    if (!state.activeWorkoutLog) return;
    addFilter = { cat: '', day: '', q: '' };
    const moves = allAddMoves();
    const catOpts = CAT_LABELS.map(([key, label]) => {
      const n = moves.filter(e => catsOf(e).indexOf(key) !== -1).length;
      return n ? `<option value="${key}">${label} (${n})</option>` : '';
    }).join('');
    const dayOpts = addDays().map(d => `<option value="${d.id}">${addEsc(d.name)} (${d.ids.length})</option>`).join('');
    document.getElementById('info-panel-content').innerHTML = `
      <div class="info-panel-title">Add to today</div>
      <div class="add-head">
        <input type="search" class="add-search" id="add-search" placeholder="Search moves" autocomplete="off"
               enterkeyhint="search" oninput="FORGE.filterAdd(this.value)" aria-label="Search moves">
        <div class="add-filters">
          <select class="add-select" id="add-cat" onchange="FORGE.setAddFilter()" aria-label="Filter by muscle group">
            <option value="">All muscle groups</option>${catOpts}
          </select>
          <select class="add-select" id="add-day" onchange="FORGE.setAddFilter()" aria-label="Filter by workout">
            <option value="">All workouts</option>${dayOpts}
          </select>
        </div>
      </div>
      <div id="add-list"></div>
      <div class="sheet-note" id="add-empty" hidden>Nothing matches.</div>
    `;
    renderAddList();
    showPanel('info-panel');
  }

  function filterAdd(q) {
    addFilter.q = String(q || '');
    renderAddList();
  }

  function setAddFilter() {
    const cat = document.getElementById('add-cat');
    const day = document.getElementById('add-day');
    addFilter.cat = cat ? cat.value : '';
    addFilter.day = day ? day.value : '';
    renderAddList();
    const panel = document.getElementById('info-panel');
    if (panel) panel.scrollTop = 0;
  }

  function addExercise(id) {
    const log = state.activeWorkoutLog;
    const ex = exDef(id);
    if (!log || !ex || activeExercises().some(e => e.id === id)) return;
    if (!log.extras) log.extras = [];
    log.extras.push(id);
    log.exercises.push({ id: ex.id, name: ex.name, target: ex.reps, sets: [], completed: false, added: true });
    persistWorkoutState();
    dismissPanel();
    state.workoutPhase = 'overview';
    renderWorkoutView();
  }

  // Take back an added move, only while it has no sets. Later rows move up
  // one, so the skipped list (which goes by position) moves with them.
  function removeAdded(index) {
    const log = state.activeWorkoutLog;
    if (!log || !log.extras) return;
    const k = index - (log.exercises.length - log.extras.length);
    const entry = log.exercises[index];
    if (k < 0 || !entry || entry.sets.length) return;
    log.extras.splice(k, 1);
    log.exercises.splice(index, 1);
    state.skippedExercises = state.skippedExercises
      .filter(i => i !== index).map(i => (i > index ? i - 1 : i));
    state.currentExerciseIndex = 0;
    state.currentSetIndex = 0;
    persistWorkoutState();
    renderWorkoutView();
  }

  // The second and third cardio boxes are named per machine in data.js.
  function cardioNum(n) { return Math.round((Number(n) || 0) * 100) / 100; }
  // shown = in the current units; otherwise the stored text (machine units).
  function cardioDisplay(ex, c, shown) {
    const parts = [];
    const d = shown ? distOf(ex) : { unit: (ex && ex.dist && ex.dist.unit) || 'mi', f: 1 };
    if (c.min) parts.push(cardioNum(c.min) + ' min');
    if (c.dist) parts.push(distNum(c.dist * d.f, d.unit) + ' ' + d.unit);
    if (c.level) parts.push(ex.level && ex.level.unit === '%' ? cardioNum(c.level) + '%' : 'L' + cardioNum(c.level));
    return parts.join(' \u00b7 ');
  }

  function renderCardio(el, ex, log, day, typeClass, plan) {
    const editing = state.editingSetIndex !== null ? log.sets[state.editingSetIndex] : null;
    const done = log.sets.length >= ex.sets && !editing;
    const lastLog = lastExLog(ex.id, day.id);
    const lastSet = lastLog ? lastLog.sets[lastLog.sets.length - 1] : null;
    const draft = takeDraft();
    const pre = (draft && draft.cardio) || (editing && editing.cardio) || (lastSet && lastSet.cardio) || {};
    const dist = distOf(ex);
    state.carried = draft && draft.cardio && draft.cardio.dist
      ? { 'cardio-dist': { shown: distNum(draft.cardio.dist * dist.f, dist.unit), v: draft.cardio.dist } } : {};
    const level = ex.level || { label: 'Resistance', unit: 'level' };
    const ticks = plan.map((p, i) => {
      const d = state.activeWorkoutLog.exercises[i] && state.activeWorkoutLog.exercises[i].completed;
      return `<span class="${d ? 'done' : i === state.currentExerciseIndex ? 'current' : ''}"></span>`;
    }).join('');
    const box = (id, label, unit, val, mode) => `
            <div class="cardio-row">
              <label class="load-label" for="${id}">${label}</label>
              <input type="number" class="reps-input cardio-input" id="${id}" value="${val || ''}" inputmode="${mode}" enterkeyhint="done" placeholder="0" min="0" step="any">
              <span class="cardio-unit">${unit}</span>
            </div>`;

    el.innerHTML = `
      <div class="${typeClass}">
        <div class="exercise-header">
          <button class="back-btn" onclick="FORGE.backToOverview()" aria-label="Back to overview"><i class="ti ti-chevron-left"></i></button>
          <div class="exercise-header-mid">
            <div class="exercise-day-label">${day.name} \u00b7 ${day.label}</div>
            <div class="exercise-position">Exercise ${state.currentExerciseIndex + 1} of ${plan.length}</div>
          </div>
          <button class="skip-btn" onclick="FORGE.skipExercise()">Skip <i class="ti ti-arrow-right"></i></button>
        </div>
        <div class="ex-progress">${ticks}</div>
      </div>

      <div class="${typeClass}">
        <h1 class="exercise-name">${ex.name}</h1>
        <div class="exercise-params">Cardio \u00b7 log what the machine shows</div>
      </div>

      ${ex.tip ? `<div class="cardio-tip">${ex.tip}</div>` : ''}

      <div class="cardio-last">
        <span class="stat-label">Last time</span>
        <span class="cardio-last-v">${lastSet ? showSet(lastSet, ex) : '\u2014'}</span>
      </div>

      ${done ? `
        <div class="set-indicators ${typeClass}">
          ${log.sets.map((s, i) => `
          <div class="set-indicator done" onclick="FORGE.editSet(${i})" style="cursor:pointer;">
            <div class="si-label">Logged \u2713 \u00b7 tap to edit</div>
            <div class="si-data">${showSet(s, ex)}</div>
          </div>`).join('')}
        </div>
        <button class="save-set-btn ${typeClass}" onclick="FORGE.finishExercise()">
          ${findNextExercise() !== -1 && findNextExercise() !== state.currentExerciseIndex ? 'Next exercise' : 'Back to the list'} <i class="ti ti-arrow-right"></i>
        </button>
      ` : `
        <div class="load-block cardio-block ${typeClass}">
          ${box('cardio-min', 'Time', 'min', pre.min, 'decimal')}
          ${box('cardio-dist', dist.label, dist.unit, pre.dist ? distNum(pre.dist * dist.f, dist.unit) : pre.dist, 'decimal')}
          ${box('cardio-level', level.label, level.unit, pre.level, 'decimal')}
        </div>
        <button class="save-set-btn ${typeClass}" onclick="${editing ? 'FORGE.updateSet()' : 'FORGE.saveSet()'}">
          ${editing ? 'Update' : 'Save'} ${ex.name.toLowerCase()}
        </button>
        ${editing ? `<div class="edit-row"><button class="skip-btn" onclick="FORGE.cancelEdit()">Cancel edit</button><button class="skip-btn delete-set-btn" id="delete-set" onclick="FORGE.deleteSet()"><i class="ti ti-trash"></i> Delete</button></div>` : ''}
      `}
    `;
  }

  // One cardio entry: time, distance, level. No reps and no load, so it stays
  // out of records and out of the rep totals. idx null = new, else the edit.
  function saveCardio(ex, log, idx) {
    const read = id => {
      const el = document.getElementById(id);
      const v = el ? parseFloat(el.value) : NaN;
      return isFinite(v) && v > 0 ? cardioNum(v) : 0;
    };
    const c = { min: read('cardio-min'), dist: read('cardio-dist'), level: read('cardio-level') };
    // Typed in km or yards: store the machine's unit, unrounded, so it reads
    // back as typed.
    const df = distOf(ex).f;
    if (df !== 1 && c.dist) {
      const el = document.getElementById('cardio-dist');
      c.dist = (parseFloat(el.value) || 0) / df;
    }
    const exact = carriedValue('cardio-dist');
    if (exact !== null && c.dist) c.dist = exact;
    if (!c.min && !c.dist) {
      const first = document.getElementById('cardio-min');
      if (first) first.focus();
      return;
    }
    const set = { weight: 0, entered: null, reps: 0, repsDisplay: '', display: cardioDisplay(ex, c), timestamp: Date.now(), cardio: c };
    if (idx === null) { log.sets.push(set); state.currentSetIndex++; }
    else { log.sets[idx] = set; state.editingSetIndex = null; }
    renderExercise(document.getElementById('main-content'));
    persistWorkoutState();
  }

  function setWorkoutSize(size) {
    if (!SIZE_TIERS[size]) return;
    state.workoutSize = size;
    const settings = Store.getSettings();
    settings.workoutSize = size;
    Store.saveSettings(settings);
    renderHome(document.getElementById('main-content'));
  }

  // v0.43: then the days of every other program (allDays), so the calendar,
  // recaps and history keep reading a program you switched away from.
  function dayById(id) {
    return FORGE_DATA.cycleDays.find(d => d.id === id)
        || (FORGE_DATA.alternates && FORGE_DATA.alternates[id])
        || (FORGE_DATA.allDays && FORGE_DATA.allDays[id])
        || null;
  }

  // The day the ACTIVE workout belongs to. Every render used to look this up
  // via cycleDays[cycleIndex], which silently renders the wrong exercises the
  // moment the cycle moves mid-session or an alternate is chosen.
  function activeDay() {
    if (state.activeWorkoutLog) {
      const d = dayById(state.activeWorkoutLog.dayId);
      if (d) return d;
    }
    return FORGE_DATA.cycleDays[state.cycleIndex] || FORGE_DATA.cycleDays[0];
  }

  function nextDay() {
    return FORGE_DATA.cycleDays[state.cycleIndex] || FORGE_DATA.cycleDays[0];
  }

  // What the START button will actually run: the scheduled day, unless an
  // alternate has been picked. The scheduled slot is unchanged either way.
  function selectedDay() {
    if (state.pickedDayId) {
      const d = dayById(state.pickedDayId);
      if (d) return d;
    }
    return nextDay();
  }

  // Does finishing this count as the scheduled slot? The alternate's own
  // default unless the toggle has overridden it this session.
  function selectedAdvances() {
    if (state.countsAsSlot !== null) return state.countsAsSlot;
    if (!state.pickedDayId) return true;                 // the scheduled day always does
    const d = dayById(state.pickedDayId);
    return d && d.advancesByDefault !== false;
  }

  function pickDay(dayId) {
    state.pickedDayId = (dayId === 'scheduled') ? null : dayId;
    state.countsAsSlot = null;                           // reset to the new day's default
    closeInfoPanel();
    renderHome(document.getElementById('main-content'));
  }

  function toggleCountsAs() {
    state.countsAsSlot = !selectedAdvances();
    renderHome(document.getElementById('main-content'));
  }

  // Calisthenics days get their own colour so they read apart from the
  // amber/cyan power-vs-hypertrophy split at a glance.
  const COLOR_TONE = { green: 'cal', violet: 'core', rose: 'kb', cyan: 'hyp', amber: 'pwr', gray: 'rest' };

  function toneOf(typeOrEntry) {
    if (typeOrEntry && typeof typeOrEntry === 'object') {
      // A calendar entry stores only dayId and type, so look the day up to
      // recover its colour. Back & Core is type "power" but reads violet.
      const d = typeOrEntry.color ? typeOrEntry : (typeOrEntry.dayId ? dayById(typeOrEntry.dayId) : null);
      if (d && d.color && COLOR_TONE[d.color]) return COLOR_TONE[d.color];
    }
    const t = typeof typeOrEntry === 'string' ? typeOrEntry : (typeOrEntry && typeOrEntry.type);
    if (t === 'rest') return 'rest';
    if (t === 'calisthenics') return 'cal';
    if (t === 'kettlebell') return 'kb';
    if (t === 'hypertrophy') return 'hyp';
    return 'pwr';
  }

  // The calendar's one marker (v0.48): a check in the day's colour for a day
  // worked out. Rest marks aren't shown (Jonny, December 17); any stored ones
  // stay in the data, untouched. The cycle codes stay off the calendar.
  function workEntries(entries) { return entries.filter(c => c.type !== 'rest'); }
  function dayMark(entries) {
    const work = workEntries(entries);
    if (work.length) return { cls: ' worked', html: `<span class="day-mark ${toneOf(work[0])}" aria-label="Worked out"><i class="ti ti-check"></i></span>` };
    return { cls: '', html: '' };
  }
  function entryName(c) {
    if (c.type === 'rest') return 'Rest day';
    const d = dayById(c.dayId);
    return d ? d.name : c.dayId;
  }


  // Sortable timestamp. Manual calendar entries get noon on their date so they
  // order sanely against real workouts logged the same day.
  function sortKey(c) {
    return c.completedAt || (c.date + 'T12:00:00.000Z');
  }

  function entryUid(c) {
    return (c.dayId || 'x') + '|' + sortKey(c);
  }

  // Walks forward through the cycle slots you have done (v0.52; it used to
  // read only the newest one). Rest days and bonus workouts carry
  // slotId === null and are stepped over, and so is anything from before the
  // current program was picked: a program you switch to, even one you ran
  // before, starts at its first day.
  //
  // A swap: doing day B in day A's slot leaves A due next, and once A is done
  // B is stepped over, since it's already done. So swapping Day 1 for Day 2
  // runs Day 2, Day 1, Day 3. A pulled-forward day that isn't reached within
  // one cycle is forgotten.
  function deriveCycleIndex() {
    const len = cycleLen();
    if (!len) return 0;
    const prog = Store.getSettings().program;
    const since = prog && prog.startedAt ? Date.parse(prog.startedAt) : -Infinity;
    const idxOf = id => FORGE_DATA.cycleDays.findIndex(d => d.id === id);
    const entries = Store.getCompletedDays()
      .filter(c => c.type !== 'rest' && c.slotId !== null)
      .filter(c => !(Date.parse(sortKey(c)) < since))
      .sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1));

    let pos = 0;
    const pulled = {};   // cycle index -> slot entries left before it's forgotten
    entries.forEach(c => {
      const slot = idxOf(c.slotId || c.dayId);   // legacy entries have no slotId
      if (slot === -1) return;
      Object.keys(pulled).forEach(k => { if (--pulled[k] < 0) delete pulled[k]; });
      const did = idxOf(c.dayId);
      if (did !== -1 && did !== slot) {   // a swap: the slot's own day is still due
        pulled[did] = len;
        delete pulled[slot];
        pos = slot;
        return;
      }
      delete pulled[slot];
      pos = (slot + 1) % len;
      let guard = len;
      while (pulled[pos] !== undefined && guard-- > 0) { delete pulled[pos]; pos = (pos + 1) % len; }
    });
    return pos;
  }

  function refreshCycle() {
    state.cycleIndex = deriveCycleIndex();
  }

  // Rebuilds the calendar from logs on every launch. Two changes from the old
  // version: entries are no longer collapsed one-per-date (so two workouts in
  // one day both survive), and anything flagged manual:true is preserved
  // because no log backs it.
  function migrateCompletedDays() {
    const logs = Store.getLogs();
    // v0.52: unreadable workouts are not "no workouts". Leave the calendar be.
    if (Store.locked.logs) return;
    const existing = Store.getCompletedDays();
    const todayStr = todayLocal();
    const byUid = {};

    // 1. Rebuild workout entries from logs, one entry per logged session
    Object.keys(logs).forEach(dayId => {
      const dayInfo = dayById(dayId);
      if (!dayInfo) return;
      logs[dayId].forEach(log => {
        if (!log.completedAt) return;
        const entry = {
          date: localDateOf(log.completedAt),
          type: dayInfo.type,
          dayId: dayId,
          size: log.size || 'normal',
          completedAt: log.completedAt
        };
        if (log.slotId !== undefined) entry.slotId = log.slotId;
        byUid[entryUid(entry)] = entry;
      });
    });

    // 2. Preserve manual entries and legacy rest marks. Nothing in logs backs
    //    these, so without this they would vanish on next launch.
    existing.forEach(c => {
      if (c.manual || c.dayId === 'rest' || c.type === 'rest') {
        const entry = {
          date: c.date,
          type: c.type === 'rest' ? 'rest' : c.type,
          dayId: c.dayId || 'rest',
          size: c.size || 'normal',
          completedAt: sortKey(c),
          manual: true
        };
        if (c.slotId !== undefined) entry.slotId = c.slotId;
        else if (entry.type === 'rest') entry.slotId = null;
        const uid = entryUid(entry);
        if (!byUid[uid]) byUid[uid] = entry;
      }
    });

    // 3. Drop future-dated ghosts and save, ordered by time
    const rebuilt = Object.values(byUid)
      .filter(c => c.date <= todayStr)
      .sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1));

    Store.set('completedDays', rebuilt);
  }

  // ===== SIZE SHIFT (v0.33) =====
  // On the six cycle days the old Normal became Light and the old Extended became
  // Normal, with a new, bigger Extended on top. Run once per phone: move the saved
  // default down one step so the daily workout stays the same list of moves, and do
  // the same for a workout that was in progress when the update landed (its log is
  // positional, and the old Extended list is exactly the new Normal list).
  // Alternates kept their sizes, so a workout in progress on one is left alone.
  function migrateSizeShift() {
    var s = Store.getSettings();
    if (s.sizeShift) return;
    var down = { extended: 'normal', normal: 'light' };
    // Only a phone with saved settings has a size to move. A fresh install has
    // none (getSettings() hands back defaults) and keeps the default, Normal.
    var had = !!Store.get('settings');
    var cur = s.workoutSize || 'normal';   // saved settings with no size were running on Normal
    if (had && down[cur]) s.workoutSize = down[cur];
    s.sizeShift = 33;
    Store.saveSettings(s);
    var saved = Store.getActiveWorkout();
    var log = saved && saved.activeWorkoutLog;
    if (log && down[log.size] && FORGE_DATA.cycleDays.some(function(d) { return d.id === log.dayId; })) {
      log.size = down[log.size];
      Store.saveActiveWorkout(saved);
    }
  }

  // ===== EMPTY SETS (v0.61.1) =====
  // Before v0.61.1, Skip during an edit could save an empty set into the next
  // move, and Tracker, PRs and the recap then failed to open. Takes them out of
  // the log and of a workout in progress, on every launch and after a restore,
  // before anything else reads the sets. Real sets are never changed, and
  // nothing is written when there is nothing to fix. Returns the ids of the
  // moves it fixed: their broken set may have missed its record.
  function dropEmptySets() {
    const ids = [];
    const real = x => !!x && typeof x === 'object';
    const clean = exercises => (exercises || []).forEach(x => {
      if (!x || !Array.isArray(x.sets) || x.sets.every(real)) return;
      x.sets = x.sets.filter(real);
      ids.push(x.id);
    });
    const logs = Store.getLogs();
    Object.keys(logs).forEach(d => [].concat(logs[d] || []).forEach(e => { if (e) clean(e.exercises); }));
    if (ids.length) Store.saveLogs(logs);
    const inLogs = ids.length;
    const saved = Store.getActiveWorkout();
    const live = saved && saved.activeWorkoutLog;
    if (live) clean(live.exercises);
    if (ids.length > inLogs) {
      const cur = live.exercises[saved.currentExerciseIndex || 0];
      saved.currentSetIndex = cur && cur.sets ? cur.sets.length : 0;
      Store.saveActiveWorkout(saved);
    }
    return ids;
  }

  // ===== INIT =====
  function init() {
    playSplash();   // start the logo strike right away
    // v0.43: a phone with history and no program choice ran PH-PPL: say so,
    // so nothing about it ever changes. A phone with nothing gets the quiz.
    state.needsQuiz = isFreshPhone();
    stampRestPreset();
    stampLegacyProgram();
    migrateSizeShift();
    var healed = dropEmptySets();   // v0.61.1: before anything reads the sets
    var settings = Store.getSettings();
    state.bodyWeight = settings.bodyWeight || 180;
    state.workoutSize = settings.workoutSize || 'normal';
    state.weightUnit = settings.weightUnit || 'lbs';
    state.distUnit = settings.distUnit === 'km' ? 'km' : 'mi';
    applyTheme();
    setupSandboxChrome();
    requestPersist();

    // Rebuild calendar data from logs, then derive cycle position from it
    migrateCompletedDays();
    applyBwModes();
    migratePRs();
    rebuildBwPRs();
    restoreSecondRecords();
    migratePerHand();
    refreshCycle();

    setupNavigation();
    restoreActiveWorkout();
    if (healed.length) rebuildRecords(healed, true);
    renderTab('home');
    hideSplash();
    registerSW();
  }

  // v0.22: ask the browser to keep FORGE's storage when the phone runs low on
  // space. Without this the data sits in the "best effort" bin, which Chrome
  // may clear on its own. Installed apps are usually granted it silently.
  function requestPersist() {
    try {
      if (!navigator.storage || !navigator.storage.persist) return;
      navigator.storage.persisted().then(function(p) {
        if (!p) navigator.storage.persist();
      }).catch(function() {});
    } catch (e) {}
  }

  // Safety net: persist the active workout the instant the app is backgrounded
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistWorkoutState();
    else {
      if (Store.unsaved.has('activeWorkout')) persistWorkoutState();   // v0.61.3: back from making room?
      // v0.55: an app left open in the background still says welcome back.
      if (!document.getElementById('splash')) maybeShowWelcome();
    }
  });

  function restoreActiveWorkout() {
    const saved = Store.getActiveWorkout();
    if (!saved || !saved.activeWorkoutLog) return;
    // Verify the saved workout still points at a day that exists. Comparing
    // against cycle position was wrong: an alternate or a bonus workout is
    // legitimately not the scheduled day.
    if (!dayById(saved.activeWorkoutLog.dayId)) {
      Store.saveActiveWorkout(null);
      return;
    }
    state.workoutActive = true;
    state.workoutPhase = saved.workoutPhase || 'overview';
    state.currentExerciseIndex = saved.currentExerciseIndex || 0;
    state.currentSetIndex = saved.currentSetIndex || 0;
    state.skippedExercises = saved.skippedExercises || [];
    state.activeWorkoutLog = saved.activeWorkoutLog;
    state.workoutStartTime = saved.workoutStartTime || null;
  }

  function persistWorkoutState() {
    // A finished workout (the FORGED screen) is already saved to the log, so it
    // is no longer in progress even before Done is tapped.
    if (!state.workoutActive || state.workoutPhase === 'complete') {
      Store.saveActiveWorkout(null);
      return;
    }
Store.saveActiveWorkout({
      dayId: state.activeWorkoutLog ? state.activeWorkoutLog.dayId : null,
      workoutPhase: state.workoutPhase,
      currentExerciseIndex: state.currentExerciseIndex,
      currentSetIndex: state.currentSetIndex,
      skippedExercises: state.skippedExercises,
      activeWorkoutLog: state.activeWorkoutLog,
      workoutStartTime: state.workoutStartTime
    });
  }

  function hideSplash() {
    setTimeout(() => {
      const splash = document.getElementById('splash');
      if (splash) { splash.classList.add('hidden'); setTimeout(() => { splash.remove(); applyTheme(); }, 600); }
      // v0.52: never let unreadable history look like no history.
      // v0.61.8: the message comes first, and the rest waits until it's read.
      const open = () => {
        if (state.needsQuiz) { Store.set('seenRelease', RELEASE.id); showQuiz(); }
        else { maybeShowRelease(); maybeShowWelcome(); }   // v0.55: welcome waits for What's new, and so does a workout left open (v0.61.3)
      };
      if (Store.moved.length) tell('FORGE couldn\u2019t read some of your saved data', 'It kept a copy and set it aside. Back up data under Settings > Advanced now: the backup includes that copy. If you have an earlier backup, Restore from backup brings your history back.', open);
      else open();
    }, 2000);
  }

  // ===== PROGRAMS: QUIZ AND SWITCHING (v0.43) =====
  // The programs, the goals and applyProgram() live in programs.js. The choice
  // is settings.program = { id, goal, days, experience }; settings.figure is
  // 'male' or 'female' (the form figures; only the male one is drawn so far).

  // Nothing on this phone at all: no choice, no history, no calendar marks,
  // no workout in progress.
  function isFreshPhone() {
    const s = Store.get('settings');
    if (s && s.program) return false;
    return Object.keys(Store.getLogs()).length === 0
        && Store.getCompletedDays().length === 0
        && !Store.getActiveWorkout();
  }

  // Phones from before v0.43 ran PH-PPL with no choice saved. Write it down.
  function stampLegacyProgram() {
    const s = Store.get('settings');
    if (s && s.program) return;
    if (isFreshPhone()) return;
    const settings = Store.getSettings();
    settings.program = { id: 'ph-ppl' };
    Store.saveSettings(settings);
  }

  // ===== REST PRESET (v0.59) =====
  // 'short' | 'recommended' | 'long'. A set-and-forget preference, separate from
  // the session length (Jonny, Dec 21). The numbers are in programs.js. No
  // choice saved reads as Short: those are the timers FORGE always had.
  function restPreset() {
    const p = Store.getSettings().restPreset;
    return REST_PRESETS.indexOf(p) >= 0 ? p : 'short';
  }
  // First boot on v0.59: a phone in use stays on Short, a new one starts on Recommended.
  function stampRestPreset() {
    const s = Store.get('settings');
    if (s && s.restPreset) return;
    // Nothing saved yet: getSettings() already hands back Recommended, and
    // saving here would make the 180 lb default look typed in the quiz.
    if (!s && isFreshPhone()) return;
    const settings = Store.getSettings();
    settings.restPreset = isFreshPhone() ? 'recommended' : 'short';
    Store.saveSettings(settings);
  }
  function setRestPreset(p) {
    if (REST_PRESETS.indexOf(p) < 0 || p === restPreset()) return;
    const settings = Store.getSettings();
    settings.restPreset = p;
    Store.saveSettings(settings);
    // A workout that ran on two presets matches neither when stalls are read.
    if (state.workoutActive && state.activeWorkoutLog) {
      state.activeWorkoutLog.rest = state.activeWorkoutLog.exercises.some(e => e && e.sets && e.sets.length) ? 'mixed' : p;
      persistWorkoutState();
    }
    if (state.currentTab === 'settings') redrawSettingsInPlace();
  }
  function restOf(ex) { return restSeconds(ex, restPreset()); }
  function restLabelOf(ex) {
    const s = restOf(ex);
    return s === (ex.rest || 0) ? ex.restLabel : s >= 120 && s % 60 === 0 ? s / 60 + ' min' : s + ' sec';
  }
  const REST_HELP = {
    short: 'Quick timers, 30 to 70 seconds. The shortest workouts, but expect fewer reps on your later sets.',
    recommended: 'The low end of what research recommends: 2 minutes on heavy lifts (6 reps or fewer), 90 seconds on other big lifts, 60 seconds on small ones.',
    long: 'The top of what research recommends: 5 minutes on heavy lifts (6 reps or fewer), 3 minutes on other big lifts, 2 minutes on small ones. Workouts run a lot longer.'
  };
  function renderRestPreset() {
    const now = restPreset();
    const btn = (val, label) => `<button class="action-btn vol-test vib-toggle${now === val ? ' on' : ''}" onclick="FORGE.setRestPreset('${val}')" aria-pressed="${now === val}">${label}</button>`;
    return `
          <span class="settings-k">Rest between sets</span>
          <span class="fig-pick theme-pick" id="rest-pick">${btn('short', 'Short')}${btn('recommended', 'Recommended')}${btn('long', 'Long')}</span>
          <div class="settings-help" id="rest-pick-help">${REST_HELP[now]}</div>`;
  }

  // Days a week and experience pick the split; the goal picks the rep ranges.
  function quizProgram(days, exp) {
    if (days <= 2) return 'fb-restart';
    // v0.52: at 3 days a new lifter starts on the machine restart and a
    // returning one on Full Body 3 (it was the other way round).
    if (days === 3) return exp === 'experienced' ? 'ulf' : exp === 'new' ? 'fb-restart' : 'fb3';
    if (days === 4) return 'ul4';
    return exp === 'new' ? 'ul4' : 'rppl';
  }

  const QUIZ_STEPS = [
    { key: 'figure', title: 'Who\u2019s training?', sub: 'Picks the figure that demonstrates each move. You can change it in Settings.',
      opts: [['male', 'Male', ''], ['female', 'Female', '']] },
    // v0.55 (Jonny, Dec 19: "imperative to learning what kind of goals and
    // coaching someone needs"): age and body weight, typed, not tapped.
    // Stored for later coaching; no rule reads age yet.
    { key: 'about', about: true, title: 'About you', sub: 'Your age and body weight help FORGE learn what kind of coaching fits you. Body weight also counts on dips and pull-ups. Both stay on this phone, and you can change them in Settings.' },
    { key: 'days', title: 'Days a week?', sub: 'How many days you can usually get to the gym.',
      opts: [[2, '2', ''], [3, '3', ''], [4, '4', ''], [5, '5', ''], [6, '6', '']] },
    { key: 'experience', title: 'Lifting experience?', sub: '',
      opts: [['new', 'New to it', 'Never followed a program'], ['returning', 'Coming back', 'Lifted before, time off since'], ['experienced', 'Experienced', 'A year or more, at home with the barbell lifts']] },
    { key: 'goal', title: 'Main goal?', sub: '',
      opts: QUIZ_GOALS.map(g => [g.id, g.label, g.sub]) }
  ];

  function showQuiz() {
    if (document.getElementById('quiz-overlay')) return;
    // v0.55: a retake starts from the age and body weight already saved.
    const saved = Store.get('settings') || {};   // not getSettings(): its 180 lb default would prefill a fresh phone
    state.quiz = { step: 0, retake: !!saved.program, answers: { unit: saved.weightUnit === 'kg' ? 'kg' : 'lb', age: saved.age > 0 ? saved.age : undefined, bodyWeight: saved.bodyWeight > 0 ? saved.bodyWeight : undefined } };
    const el = document.createElement('div');
    el.className = 'release-overlay quiz-overlay';
    el.id = 'quiz-overlay';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'quiz-title');
    document.body.appendChild(el);
    renderQuiz();
  }

  function renderQuiz() {
    const el = document.getElementById('quiz-overlay');
    if (!el || !state.quiz) return;
    const q = state.quiz;
    const total = QUIZ_STEPS.length + 1;
    // v0.61.1: with a program already running, the way out changes nothing.
    // Skip (Full Body 3) is only for a phone that has none.
    const leave = q.retake ? '<button class="quiz-skip" onclick="FORGE.quizCancel()">Cancel</button>'
      : '<button class="quiz-skip" onclick="FORGE.quizSkip()">Skip</button>';
    const dots = Array.from({ length: total }, (_, i) => `<span class="quiz-dot${i <= q.step ? ' on' : ''}"></span>`).join('');
    let body;
    if (q.picking) {
      // v0.44: the whole list, for anyone who'd rather choose. The goal from
      // the quiz still sets the reps.
      const suggested = quizProgram(q.answers.days, q.answers.experience);
      body = `
        <div class="release-tag">Pick your own</div>
        <h2 class="release-title" id="quiz-title">Programs</h2>
        <p class="quiz-sub">${goalLabel(q.answers.goal)} sets the reps, except on ${ownRepsNames()}.</p>
        <div class="quiz-opts">
          ${Object.values(PROGRAMS).map(p => `
          <button class="quiz-opt" onclick="FORGE.quizPick('${p.id}')">
            <span class="quiz-opt-label">${p.title || p.name}${p.id === suggested ? ' <span class="quiz-suggested">Suggested</span>' : ''}</span>
            <span class="quiz-opt-sub">${p.perWeek}${p.note ? ' \u00b7 ' + p.note : ''}</span>${thinLine(p, q.answers.days) ? `
            <span class="quiz-opt-sub">${thinLine(p, q.answers.days)}</span>` : ''}
          </button>`).join('')}
        </div>
        <div class="quiz-foot">
          <button class="quiz-back" onclick="FORGE.quizBack()"><i class="ti ti-chevron-left"></i> Back</button>
          <span class="quiz-note">Change it any time in Settings.</span>
        </div>`;
    } else if (q.step < QUIZ_STEPS.length && QUIZ_STEPS[q.step].about) {
      const st = QUIZ_STEPS[q.step];
      const a = q.answers;
      const u = a.unit === 'kg' ? 'kg' : 'lb';
      const ub = (k, label) => `<button class="action-btn vol-test vib-toggle${u === k ? ' on' : ''}" onclick="FORGE.quizUnit('${k}')" aria-pressed="${u === k}">${label}</button>`;
      const bwShown = a.bwTyped !== undefined ? a.bwTyped : a.bodyWeight ? quizBwShown(a.bodyWeight, u) : '';
      body = `
        <h2 class="release-title" id="quiz-title">${st.title}</h2>
        <p class="quiz-sub">${st.sub}</p>
        <div class="quiz-about-fields">
          <label class="quiz-field-k" for="quiz-age">Age</label>
          <input type="number" class="weight-input quiz-field" id="quiz-age" inputmode="numeric" enterkeyhint="next" min="${AGE_MIN}" max="${AGE_MAX}" value="${a.ageTyped !== undefined ? a.ageTyped : a.age || ''}">
          <div class="settings-row quiz-field-row">
            <label class="quiz-field-k" for="quiz-bw">Body weight</label>
            <span class="fig-pick" id="quiz-unit">${ub('lb', 'lb')}${ub('kg', 'kg')}</span>
          </div>
          <input type="number" class="weight-input quiz-field" id="quiz-bw" inputmode="decimal" enterkeyhint="done" value="${bwShown}">
          <div class="quiz-reason" id="quiz-about-err" aria-live="polite">${q.aboutErr || ''}</div>
        </div>
        <button class="release-btn" id="quiz-about-go" onclick="FORGE.quizAbout()">Next <i class="ti ti-arrow-right"></i></button>
        <div class="quiz-foot">
          <button class="quiz-back" onclick="FORGE.quizBack()"><i class="ti ti-chevron-left"></i> Back</button>
          ${leave}
        </div>`;
    } else if (q.step < QUIZ_STEPS.length) {
      const st = QUIZ_STEPS[q.step];
      body = `
        <h2 class="release-title" id="quiz-title">${st.title}</h2>
        ${st.sub ? `<p class="quiz-sub">${st.sub}</p>` : ''}
        <div class="quiz-opts${st.key === 'days' ? ' quiz-row' : ''}">
          ${st.opts.map((o, i) => `
          <button class="quiz-opt" onclick="FORGE.quizAnswer(${i})">
            <span class="quiz-opt-label">${o[1]}</span>${o[2] ? `<span class="quiz-opt-sub">${o[2]}</span>` : ''}
          </button>`).join('')}
        </div>
        <div class="quiz-foot">
          ${q.step > 0 ? `<button class="quiz-back" onclick="FORGE.quizBack()"><i class="ti ti-chevron-left"></i> Back</button>` : '<span></span>'}
          ${leave}
        </div>`;
    } else {
      const a = q.answers;
      const p = PROGRAMS[quizProgram(a.days, a.experience)];
      body = `
        <div class="release-tag">Your program</div>
        <h2 class="release-title" id="quiz-title">${p.name}</h2>
        <p class="quiz-sub">${p.perWeek} \u00b7 ${goalLabel(a.goal)}</p>
        ${quizReason(a.days, a.experience) ? `<p class="quiz-reason" id="quiz-reason">${quizReason(a.days, a.experience)}</p>` : ''}
        <p class="quiz-about">${p.about}</p>
        <p class="quiz-about">${p.cycle.map(d => p.days[d].name).join(' \u2192 ')}, then round again.</p>
        <button class="release-btn" id="quiz-go" onclick="FORGE.quizFinish()">Start ${p.name} <i class="ti ti-check"></i></button>
        <button class="action-btn quiz-own" id="quiz-own" onclick="FORGE.quizPickOwn()">Pick my own</button>
        <div class="quiz-foot">
          <button class="quiz-back" onclick="FORGE.quizBack()"><i class="ti ti-chevron-left"></i> Back</button>
          <span class="quiz-note">Change it any time in Settings.</span>
        </div>`;
    }
    el.innerHTML = `<div class="release-card quiz-card"><div class="quiz-dots">${dots}</div>${body}</div>`;
  }

  function quizAnswer(i) {
    const q = state.quiz;
    if (!q || q.step >= QUIZ_STEPS.length) return;
    const st = QUIZ_STEPS[q.step];
    q.answers[st.key] = st.opts[i][0];
    q.step++;
    renderQuiz();
  }

  // v0.55: the About you step. Ages AGE_MIN to AGE_MAX; body weight in the
  // unit picked here, which also becomes the app's weight unit.
  const AGE_MIN = 13, AGE_MAX = 100;
  function quizBwShown(lb, unit) { return fmtLoad(unit === 'kg' ? lb / LB_PER_KG : lb); }
  function quizKeepTyped() {
    const q = state.quiz;
    const age = document.getElementById('quiz-age'), bw = document.getElementById('quiz-bw');
    if (!q || !age || !bw) return;
    q.answers.ageTyped = age.value;
    q.answers.bwTyped = bw.value;
  }
  function quizUnit(u) {
    const q = state.quiz;
    if (!q) return;
    quizKeepTyped();
    const to = u === 'kg' ? 'kg' : 'lb', from = q.answers.unit === 'kg' ? 'kg' : 'lb';
    const n = parseFloat(q.answers.bwTyped);
    // A number already typed keeps its weight: 190 lb reads 86.2 kg. The saved
    // weight, untouched, shows again from its exact number.
    if (to !== from && q.answers.bodyWeight > 0 && q.answers.bwTyped === quizBwShown(q.answers.bodyWeight, from)) delete q.answers.bwTyped;
    else if (to !== from && isFinite(n)) q.answers.bwTyped = fmtLoad(to === 'kg' ? n / LB_PER_KG : n * LB_PER_KG);
    q.answers.unit = to;
    renderQuiz();
  }
  function quizAbout() {
    const q = state.quiz;
    if (!q) return;
    quizKeepTyped();
    const a = q.answers;
    const age = parseInt(a.ageTyped, 10);
    const bw = parseFloat(a.bwTyped);
    const kg = a.unit === 'kg';
    // The saved weight, untouched, still reads as it was shown: keep it exact (no kg drift).
    const lb = a.bodyWeight > 0 && a.bwTyped === quizBwShown(a.bodyWeight, a.unit) ? a.bodyWeight : kg ? bw * LB_PER_KG : bw;
    let err = '';
    if (!(age >= AGE_MIN && age <= AGE_MAX)) err = `Enter your age, ${AGE_MIN} to ${AGE_MAX}.`;
    else if (!isFinite(lb) || lb < BW_MIN_LB - 0.5 || lb > BW_MAX_LB + 0.5) err = kg
      ? `Enter your body weight in kg, between ${fmtLoad(BW_MIN_LB / LB_PER_KG)} and ${fmtLoad(BW_MAX_LB / LB_PER_KG)}.`
      : `Enter your body weight in lb, between ${BW_MIN_LB} and ${BW_MAX_LB}.`;
    q.aboutErr = err;
    if (err) { renderQuiz(); return; }
    a.age = age;
    a.bodyWeight = lb;
    q.step++;
    renderQuiz();
  }
  // Saves the About you answers, if given, before the program is set.
  function quizSaveAbout(a) {
    if (!a || !(a.age > 0) || !(a.bodyWeight > 0)) return;
    const settings = Store.getSettings();
    settings.age = a.age;
    settings.bodyWeight = a.bodyWeight;
    settings.bwSet = true;   // v0.57: given, not the default
    settings.weightUnit = a.unit === 'kg' ? 'kg' : 'lbs';
    Store.saveSettings(settings);
    state.bodyWeight = a.bodyWeight;
    state.weightUnit = settings.weightUnit;
  }

  function quizBack() {
    const q = state.quiz;
    if (!q) return;
    if (QUIZ_STEPS[q.step] && QUIZ_STEPS[q.step].about) quizKeepTyped();
    if (q.picking) q.picking = false;          // back from the list to the suggestion
    else if (q.step > 0) q.step--;
    renderQuiz();
  }

  // The two answers that get fewer days than were offered (v0.44).
  function quizReason(days, exp) {
    if (days === 3 && exp === 'new') return 'Starting at 2 days on machines while you learn.';
    if (days >= 5 && exp === 'new') return 'Starting at 4 days while you learn the lifts.';
    return '';
  }

  function quizPickOwn() {
    if (!state.quiz) return;
    state.quiz.picking = true;
    renderQuiz();
  }

  function quizPick(id) {
    if (!state.quiz || !PROGRAMS[id]) return;
    const a = state.quiz.answers;
    closeQuiz();
    quizSaveAbout(a);
    setProgram(id === 'ph-ppl' ? { id: id } : { id: id, goal: a.goal, days: a.days, experience: a.experience }, a.figure);
  }

  function closeQuiz() {
    state.quiz = null;
    state.needsQuiz = false;
    const el = document.getElementById('quiz-overlay');
    if (el) el.remove();
  }

  function quizFinish() {
    const a = state.quiz.answers;
    closeQuiz();
    quizSaveAbout(a);
    setProgram({ id: quizProgram(a.days, a.experience), goal: a.goal, days: a.days, experience: a.experience }, a.figure);
  }

  // Cancel on a retake (v0.61.1): the program, the age and the body weight stay.
  function quizCancel() { closeQuiz(); }

  // Skip: Full Body 3, general fitness. A figure already picked is kept.
  function quizSkip() {
    const a = (state.quiz && state.quiz.answers) || {};
    closeQuiz();
    quizSaveAbout(a);
    setProgram(Object.assign({}, SKIP_PROGRAM), a.figure || Store.getSettings().figure || 'male');
  }

  // Saves a choice and rebuilds the program in place. History is untouched:
  // logs are keyed by day and move, and every program's days stay known.
  function setProgram(choice, figure) {
    const settings = Store.getSettings();
    // v0.52: a different program starts at its first day, also one run before.
    // A new goal on the same program keeps its place.
    const was = settings.program;
    if (was && was.id === choice.id && was.startedAt) choice.startedAt = was.startedAt;
    else if (!was || was.id !== choice.id) choice.startedAt = new Date().toISOString();
    settings.program = choice;
    if (figure) settings.figure = figure;
    Store.saveSettings(settings);
    applyProgram(choice);
    applyBwModes();   // v0.61.3: the rebuilt program forgot which moves run weighted
    state.pickedDayId = null;
    state.countsAsSlot = null;
    migrateCompletedDays();
    refreshCycle();
    renderTab(state.currentTab === 'settings' ? 'settings' : 'home');
  }

  function programChoice() {
    return Store.getSettings().program || { id: 'ph-ppl' };
  }

  function goalLabel(id) {
    const g = QUIZ_GOALS.find(x => x.id === id);
    return g ? g.label : '';
  }

  // What a program's reps run on: the goal picked, or its own (Bro Split).
  function repsLabel(p, goal) { return ownReps(p) ? goalLabel(p.days[p.cycle[0]].goal) : goalLabel(goal); }
  function ownRepsNames() { return Object.values(PROGRAMS).filter(ownReps).map(p => p.title || p.name).join(' and '); }
  // v0.61: a body-part split at few days a week leaves each muscle waiting.
  function thinLine(p, days) {
    if (!p.thinDays || !days || days > p.thinDays) return '';
    return `At ${days} days a week, each muscle comes round about every ${daysBetween(p, days)} days.`;
  }

  function renderProgramCard(settings) {
    const c = programChoice();
    const p = PROGRAMS[c.id] || PROGRAMS['ph-ppl'];
    const preset = p.id !== 'ph-ppl';
    const fig = settings.figure === 'female' ? 'female' : 'male';
    return `
        <div class="warmup-card settings-field">
          <span class="settings-k">Program</span>
          <div class="settings-next">${p.title || p.name}</div>
          <div class="settings-help">${p.askDays && c.days ? c.days + ' days a week' : p.perWeek}${preset ? ' \u00b7 ' + repsLabel(p, c.goal) : ''}</div>
          <button class="action-btn" onclick="FORGE.openProgramSheet()"><i class="ti ti-barbell"></i> Change program</button>
        </div>
        <div class="warmup-card settings-field">
          <div class="settings-row">
            <span class="settings-k">Form figures</span>
            <span class="fig-pick">
              <button class="action-btn vol-test vib-toggle${fig === 'male' ? ' on' : ''}" onclick="FORGE.setFigure('male')" aria-pressed="${fig === 'male'}">Male</button>
              <button class="action-btn vol-test vib-toggle${fig === 'female' ? ' on' : ''}" onclick="FORGE.setFigure('female')" aria-pressed="${fig === 'female'}">Female</button>
            </span>
          </div>
          <div class="settings-help">The female figures aren\u2019t drawn yet. Until they are, both show the same figure.</div>
        </div>`;
  }

  // ===== APPEARANCE (v0.56) =====
  // Dark (the default), Light, or Match phone. Saves at once and repaints in place.
  function themeSetting() {
    const t = Store.getSettings().theme;
    return t === 'light' || t === 'system' ? t : 'dark';
  }
  const LIGHT_QUERY = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
  function applyTheme() {
    const t = themeSetting();
    const light = t === 'light' || (t === 'system' && !!LIGHT_QUERY && LIGHT_QUERY.matches);
    const root = document.documentElement;
    if (light) root.setAttribute('data-theme', 'light'); else root.removeAttribute('data-theme');
    // The splash and the PR celebration are dark in both themes: so is the bar.
    const darkOver = document.getElementById('splash') || document.querySelector('#pr-overlay.active');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', light && !darkOver ? '#D6DADF' : '#0E0F11');
  }
  if (LIGHT_QUERY) {
    const follow = () => { if (themeSetting() === 'system') applyTheme(); };
    if (LIGHT_QUERY.addEventListener) LIGHT_QUERY.addEventListener('change', follow);
    else if (LIGHT_QUERY.addListener) LIGHT_QUERY.addListener(follow);
  }
  function renderAppearanceCard() {
    const t = themeSetting();
    const btn = (val, label) => `<button class="action-btn vol-test vib-toggle${t === val ? ' on' : ''}" onclick="FORGE.setTheme('${val}')" aria-pressed="${t === val}">${label}</button>`;
    return `
        <div class="warmup-card settings-field">
          <span class="settings-k">Appearance</span>
          <span class="fig-pick theme-pick" id="theme-pick">${btn('dark', 'Dark')}${btn('light', 'Light')}${btn('system', 'Match phone')}</span>
          <div class="settings-help">Dark is the default. Match phone follows your phone\u2019s own light or dark setting.</div>
        </div>`;
  }
  function setTheme(t) {
    const settings = Store.getSettings();
    settings.theme = t === 'light' || t === 'system' ? t : 'dark';
    Store.saveSettings(settings);
    applyTheme();
    if (state.currentTab === 'settings') redrawSettingsInPlace();
  }

  // ===== UNITS SETTING (v0.45) =====
  // Two switches, because plenty of people lift in kg and run in miles. Each
  // saves at once and changes only what the screens show.
  function renderUnitsCard() {
    const btn = (on, call, label) => `<button class="action-btn vol-test vib-toggle${on ? ' on' : ''}" onclick="${call}" aria-pressed="${on}">${label}</button>`;
    return `
        <div class="warmup-card settings-field">
          <div class="settings-row">
            <span class="settings-k">Weight</span>
            <span class="fig-pick" id="units-weight">
              ${btn(!isKg(), "FORGE.setUnits('weight','lbs')", 'lb')}
              ${btn(isKg(), "FORGE.setUnits('weight','kg')", 'kg')}
            </span>
          </div>
          <div class="settings-row">
            <span class="settings-k">Distance</span>
            <span class="fig-pick" id="units-dist">
              ${btn(state.distUnit !== 'km', "FORGE.setUnits('dist','mi')", 'mi')}
              ${btn(state.distUnit === 'km', "FORGE.setUnits('dist','km')", 'km')}
            </span>
          </div>
          <div class="settings-help">
            Switch any time, even mid-workout: your history and records are stored once and shown in whichever you pick. Distance covers the rower too (yards or meters). The stair stepper stays in floors.
          </div>
          <div class="settings-row plate-sizes">
            <span class="settings-k">${COACH_TEXT.plates.label}</span>
            <span class="fig-pick" id="units-plate">
              ${SMALL_PLATES[wUnit()].map(v => btn(smallestPlate() === v, `FORGE.setSmallestPlate(${v})`, `${v} ${wUnit()}`)).join('')}
            </span>
          </div>
          <div class="settings-help" id="units-plate-help">${COACH_TEXT.plates.help(fmtLoad(2 * smallestPlate()), wUnit())}</div>
        </div>`;
  }

  function setUnits(kind, val) {
    const settings = Store.getSettings();
    if (kind === 'weight') {
      // Body weight typed but not saved yet would be read in the wrong unit.
      // v0.52: only a number that differs from what the box showed counts as
      // typed, so 180 lb shown as 81.6 kg stays 180, not 179.897.
      const box = document.getElementById('settings-bw');
      const typed = box ? bodyWeightTyped(box.value, settings.bodyWeight || 180) : null;
      if (typed !== null && typed !== 'bad') {
        settings.bodyWeight = typed;
        state.bodyWeight = typed;
      }
      state.weightUnit = val === 'kg' ? 'kg' : 'lbs';
      settings.weightUnit = state.weightUnit;
    } else {
      state.distUnit = val === 'km' ? 'km' : 'mi';
      settings.distUnit = state.distUnit;
    }
    Store.saveSettings(settings);
    if (state.currentTab === 'settings') redrawSettingsInPlace();
  }

  function setFigure(f) {
    const settings = Store.getSettings();
    settings.figure = f === 'female' ? 'female' : 'male';
    Store.saveSettings(settings);
    if (state.currentTab === 'settings') redrawSettingsInPlace();
  }

  // v0.55.1: redraw Settings where you are, keeping a typed but unsaved age
  // (renderTab() scrolls to the top, which made a tap look like a jump).
  function redrawSettingsInPlace() {
    const main = document.getElementById('main-content');
    const top = main ? main.scrollTop : 0, wy = window.scrollY;
    const age = document.getElementById('settings-age');
    const typedAge = age ? age.value : null;
    renderTab('settings');
    const again = document.getElementById('settings-age');
    if (again && typedAge !== null) again.value = typedAge;
    if (main) main.scrollTop = top;
    window.scrollTo(0, wy);
  }

  function openProgramSheet(keepGoal) {
    const c = programChoice();
    if (keepGoal !== true || !state.programSheetGoal) state.programSheetGoal = c.goal || 'general';
    const rows = Object.values(PROGRAMS).map(p => `
        <button class="pick-row ${p.id === c.id ? 'selected' : ''}" onclick="FORGE.pickProgram('${p.id}')">
          <span class="pick-body">
            <span class="pick-name">${p.title || p.name}</span>
            <span class="pick-sub">${p.perWeek} \u00b7 ${p.note || p.cycle.length + ' days in the cycle'}</span>
          </span>
          ${p.id === c.id ? '<i class="ti ti-check"></i>' : ''}
        </button>`).join('');
    document.getElementById('info-panel-content').innerHTML = `
      <div class="info-panel-title">Program</div>
      <div class="sheet-section-label">Goal</div>
      <div class="program-goals" id="program-goal-row">${programGoalButtons(state.programSheetGoal)}</div>
      <div class="sheet-note">Sets the reps on every program except ${ownRepsNames()}.</div>
      <div class="sheet-section-label">Programs</div>
      ${rows}
      <button class="action-btn" onclick="FORGE.retakeQuiz()"><i class="ti ti-rotate-2"></i> Retake the quiz</button>
      <div class="sheet-note">Switching keeps all your history and records. The new program starts at its first day.</div>`;
    showPanel('info-panel');
  }

  function programGoalButtons(goal) {
    return QUIZ_GOALS.map(g => `<button class="action-btn vol-test vib-toggle${g.id === goal ? ' on' : ''}" onclick="FORGE.pickProgramGoal('${g.id}')">${g.label}</button>`).join('');
  }

  function pickProgramGoal(g) {
    state.programSheetGoal = g;
    const row = document.getElementById('program-goal-row');
    if (row) row.innerHTML = programGoalButtons(g);
  }

  function pickProgram(id) {
    if (state.workoutActive) { tell('Workout in progress', 'Finish or end it first, then try again.'); return; }
    const c = programChoice();
    const goal = state.programSheetGoal || 'general';
    const p = PROGRAMS[id];
    if (!p) return;
    if (p.askDays) { openProgramDays(id); return; }
    if (id === c.id && (id === 'ph-ppl' || goal === c.goal)) { closeInfoPanel(); return; }
    const what = (p.title || p.name) + (id === 'ph-ppl' ? '' : ' (' + goalLabel(goal) + ')');
    askFirst({
      title: 'Switch to ' + what + '?', body: 'Your history and records stay as they are.', ok: 'Switch',
      yes: () => {
        closeInfoPanel();
        setProgram(id === 'ph-ppl' ? { id: id } : { id: id, goal: goal, days: c.days, experience: c.experience });
      }
    });
  }

  // v0.61: the body-part splits ask how many days a week before they start. The
  // last answer is filled in; a phone with none (quiz skipped, or PH-PPL, which
  // saves only its id) has to pick.
  function openProgramDays(id) {
    const days = programChoice().days;
    state.programDays = { id: id, days: days >= 2 && days <= 6 ? days : null };
    renderProgramDays();
  }

  function renderProgramDays() {
    const pd = state.programDays;
    const c = programChoice();
    const p = PROGRAMS[pd.id];
    const thin = thinLine(p, pd.days);
    const better = thin ? PROGRAMS[quizProgram(pd.days, c.experience)] : null;
    const same = c.id === p.id;
    document.getElementById('info-panel-content').innerHTML = `
      <div class="info-panel-title">${p.name}</div>
      <div class="sheet-note">${p.about}</div>
      <div class="sheet-note">${p.cycle.map(d => p.days[d].name).join(' \u2192 ')}, then round again. Reps: ${repsLabel(p, state.programSheetGoal || 'general')}${ownReps(p) ? ', whatever goal you pick' : ''}.</div>
      <div class="sheet-section-label">How many days a week?</div>
      <div class="program-goals" id="program-days-row">${[2, 3, 4, 5, 6].map(n => `<button class="action-btn vol-test vib-toggle${n === pd.days ? ' on' : ''}" onclick="FORGE.pickProgramDays(${n})" aria-pressed="${n === pd.days}">${n}</button>`).join('')}</div>
      <div class="sheet-note" id="program-days-line" aria-live="polite">${thin ? `${thin} ${better.title || better.name} fits ${pd.days} days better.` : pd.days ? 'Miss a day and it waits for you. Nothing gets skipped.' : 'Pick the number you can usually make.'}</div>
      <button class="release-btn" id="program-days-go" onclick="FORGE.startProgramDays()" ${pd.days ? '' : 'disabled'}>${same ? 'Save' : 'Start ' + p.name} <i class="ti ti-check"></i></button>
      <button class="action-btn" onclick="FORGE.openProgramSheet(true)"><i class="ti ti-chevron-left"></i> All programs</button>
      <div class="sheet-note">Your history and records stay as they are.${same ? '' : ' The new program starts at its first day.'}</div>`;
  }

  function pickProgramDays(n) {
    if (!state.programDays) return;
    state.programDays.days = n;
    renderProgramDays();
  }

  function startProgramDays() {
    const pd = state.programDays;
    if (!pd || !pd.days) return;
    if (state.workoutActive) { tell('Workout in progress', 'Finish or end it first, then try again.'); return; }
    const c = programChoice();
    state.programDays = null;
    closeInfoPanel();
    setProgram({ id: pd.id, goal: state.programSheetGoal || 'general', days: pd.days, experience: c.experience });
  }

  function retakeQuiz() {
    if (state.workoutActive) { tell('Workout in progress', 'Finish or end it first, then try again.'); return; }
    closeInfoPanel();
    showQuiz();
  }

  // ===== WHAT'S NEW (v0.26, history since v0.29) =====
  // Shown once per release, as the splash fades, to anyone who already has
  // data. Only its button closes it (no backdrop tap), so a stray thumb can't
  // skip it. A fresh install stamps the release silently: nothing is "new" to
  // someone who never saw the old version.
  // RELEASES is newest first. A phone that skipped updates sees every release
  // since the one it last acknowledged (up to RELEASE_SHOW_MAX), so a note that
  // changes how you log, like v0.28's one-dumbbell rule, can't be lost by
  // jumping a version. Add a new entry at the top for every release that has
  // notes; a release without notes adds nothing and shows nothing.
  // v0.61.4 and v0.61.5 are about web testing only, so a copy with the feedback button off
  // doesn't get a note about something it doesn't have.
  const RELEASES = [
    { id: 'v0.61.10', items: [
      ['New demo videos', 'Nearly every move has a new demo video. They come from the same few channels now, and most run a minute or less.'],
    ] },
    { id: 'v0.61.9', items: [
      ['The button says where it goes', 'After your last set, the button says Next exercise only when there\u2019s a move left to do, even one earlier in the list. When there isn\u2019t, it says Finish last exercise.'],
    ] },
    { id: 'v0.61.8', items: [
      ['Messages always show', 'Inside another app, like from a link in an email, FORGE\u2019s messages could be blocked, even \u201ccouldn\u2019t save this workout\u201d. They\u2019re FORGE\u2019s own pop-ups now.'],
      ['Every record counts', 'The recap now counts a new push-up record without weight on a move you\u2019ve also done with weight.'],
      ['Up next is right', 'It names the move you really go to next, not one you skipped or finished.'],
      ['Smaller fixes', 'Assisted Pistol Squats on Calisthenics Legs open on 8 reps, not 0. The finish banner on the recap moves on every phone.'],
    ] },
    { id: 'v0.61.7', items: [
      ['Easier to read', 'Small print is bigger on every screen, in dark and light. The greys in dark mode are brighter too.'],
      ['Start is always there', 'Start workout stays above the bottom tabs, however long the list is. So does Resume.'],
      ['Sizes on top', 'Light, Normal and Extended moved above the list on Home.'],
      ['More below', 'A slim bar on the right of Home shows how far down you are, whenever there\u2019s more to see.'],
    ] },
    { id: 'v0.61.6', items: [
      ['End works everywhere', 'End did nothing when FORGE was opened inside another app, like from a link in an email. FORGE now asks with its own pop-up, there and for every other button that asks first.'],
    ] },
    ...(feedbackTo() ? [{ id: 'v0.61.5', items: [
      ['Clearer phone question', 'The feedback email now tells you which phone FORGE detected and asks if that\u2019s correct.'],
    ] }, { id: 'v0.61.4', items: [
      ['Send feedback from the recap', 'Finish a workout and there\u2019s an Email feedback button above Done. It opens an email with the questions already in it. Answer what you can and send it.'],
    ] }] : []),
    { id: 'v0.61.3', items: [
      ['Skip a move, still finish', 'Skip the moves you don\u2019t want and Complete workout still shows up. It counts as a finished workout, and the recap lists what you skipped.'],
      ['Forgot to finish?', 'Come back hours after your last set and FORGE asks: finish the workout at that set\u2019s time and date, or keep going. The time away isn\u2019t counted.'],
      ['Both your records', 'Push-ups and other body weight moves keep two records, one with weight and one without. If a plain set wiped your weighted one, it\u2019s back.'],
      ['Delete a set', 'Logged one by mistake? Tap it, then Delete set. Blank reps and weights below 0 can\u2019t be saved any more.'],
      ['Smaller fixes', 'You can pinch to zoom. Long records fit on the Best set card. Clear today\u2019s workout lists what it deletes. If the phone runs out of space, FORGE tells you right away.'],
    ] },
    { id: 'v0.61.2', items: [
      ['Everything moves', 'The demo figures, the opening logo and the PR hammer strike now play on every phone. On some iPhones they stood still.'],
      ['Swipe to close', 'Swipe down on Tips, the plate calculator or any sheet to close it. Tapping above it and Back still work.'],
      ['Fast taps', 'Tapping + or \u2212 quickly no longer zooms the page on iPhone.'],
      ['Easier to read', 'Bigger small print during a workout, and the camera angles on a figure are now real buttons.'],
      ['Demo videos', 'Six moves had a video that was gone, Explosive Push-Ups among them. They have new ones.'],
    ] },
    { id: 'v0.61.1', items: [
      ['Opens on a weak signal', 'FORGE now opens straight from the copy on your phone, so one bar at the gym can\u2019t hold it up. A new version downloads in the background and shows the next time you open FORGE.'],
      ['Skip during an edit', 'Tapping Skip while you were changing a set could break the next move, Tracker and PRs. That\u2019s fixed, and a phone it already happened to repairs itself.'],
      ['Old programs, current weights', 'Go back to a program you ran before and each move opens on the last weight you used for those reps, whichever program that was in.'],
      ['Your No sticks', 'Turn down a new weight and FORGE won\u2019t ask again for your next 3 workouts of that move.'],
      ['Smaller fixes', 'Two quick taps on Save set log one set. An empty weight box asks for a number. Retaking the quiz has a Cancel. Leaving a finished workout by the bottom tabs ends it.'],
    ] },
    { id: 'v0.61', items: [
      ['Arnold Split', 'Chest and back, shoulders and arms, legs, then round again. Find it in Settings under Change program.'],
      ['Bro Split', 'One muscle group a day over five days. It always runs muscle-building reps, whatever goal you pick.'],
      ['You set the pace', 'Both ask how many days a week you train. The workouts stay the same and come round faster or slower. A missed day waits for you.'],
    ] },
    { id: 'v0.60', items: [
      ['Set 1 opens on your top set', 'If you open heavy and back off, set 1 now opens on the heaviest weight you hit for your target reps in at least 2 of your last 3 sessions. One rough day or one lucky set doesn\u2019t change it. Straight sets work as before.'],
      ['Your top set can move up', 'Hit the top of the rep range at that weight two sessions in a row and you get the offer to go up, even if your other sets are lighter.'],
      ['Back off when you need it', 'Set 2 stays at your top weight. If you miss your target reps, you get the option to drop to your usual back-off weight.'],
    ] },
    { id: 'v0.59', items: [
      ['Pick your rest', 'Settings has Short, Recommended and Long rest, above the rest alert volume. You\u2019re on Short: the same timers as before, so nothing changes unless you tap another.'],
      ['Matched to the lift', 'Recommended and Long follow the research for each kind of lift: heavy lifts rest longest, small ones least. The workout time on Home adjusts too.'],
      ['Short rest isn\u2019t a stall', 'On Short, tired later sets no longer count against you: if your first set still hits the top of the range, FORGE won\u2019t suggest a lighter rebuild. Switching rest starts that count over.'],
    ] },
    { id: 'v0.57.3', items: [
      ['Planks in, dead bugs out', 'Plank replaces Dead Bug on Heavy Pull and Back & Core. Side Plank replaces it on Calisthenics Push. Both are timed.'],
      ['Dead Bug is still here', 'Find it in Add exercise, under More moves. Your past dead bug sets and records are kept.'],
    ] },
    { id: 'v0.57.2', items: [
      ['Volume Push, Extended', 'Extended now adds Machine Chest Press and Diamond Push-Ups. Before, it showed the same moves as Normal.'],
      ['Incline and decline push-ups', 'Every push-up has Standard, Incline and Decline when you log a set. Incline (hands up on a bench or box) is easier, Decline (feet up on a bench) is harder. Each set is saved and shown with its angle, and only standard sets count toward records.'],
      ['Push-up tips', 'Every push-up\u2019s Tips now say how to make it easier or harder. The Pike Push-Ups tip had it backwards: feet up makes them harder, hands up makes them easier.'],
    ] },
    { id: 'v0.57.1', items: [
      ['Cancel puts it back', 'Tapping Cancel on the Save settings pop-up now also puts your body weight and age back to what was saved, so nothing you typed is left showing.'],
    ] },
    { id: 'v0.57', items: [
      ['Finish banner', 'Every finished workout opens with a banner: FORGED stamps in with the one number worth knowing, like the weight you moved or how many lifts went up.'],
      ['PR days', 'Set a record and the banner plays the hammer strike, with sound, and names each record and what it beat.'],
      ['Calories burned', 'The recap shows about how many calories the workout burned, from the research tables for lifting, your body weight and the time. It\u2019s an estimate, so it says about.'],
      ['PR sounds switch', 'Settings, under the vibration switch: turn the record sounds off. On iPhone the silent switch mutes them too.'],
      ['See FORGE as a new user', 'At the bottom of Settings: one tap opens a practice copy from the very first screen, the way someone new sees it. Your workouts are not touched. Exit from the header.'],
      ['Save asks first', 'Tapping Save settings now asks before it saves. Cancel on that pop-up closes it and saves nothing, so a stray tap does no harm.'],
    ] },
    { id: 'v0.56.1', items: [
      ['Softer light mode', 'Light mode is now a soft grey instead of bright white, with darker, slightly thicker lines, so it\u2019s easier on the eyes and stays readable with your screen turned down. Dark mode hasn\u2019t changed.'],
      ['Cancel in Settings', 'Settings has a Cancel button under Save settings. It leaves without saving a body weight or age you typed. Everything else in Settings still saves as you tap it.'],
    ] },
    { id: 'v0.56', items: [
      ['Light mode', 'New in Settings, under Appearance: Dark, Light or Match phone. Dark stays the default, and the exercise figures get a light background in Light.'],
      ['Easier to read', 'Small grey labels in dark mode are a little brighter, so they read clearly in a dim gym.'],
      ['See FORGE as a new user', 'In the sandbox, Settings has Start as a new user: it opens FORGE from the very first screen, the way someone new sees it. Only the sandbox copy is cleared.'],
    ] },
    { id: 'v0.55.1', items: [
      ['Warm-up sets', 'Lighter sets before your planned weight count as warm-ups. FORGE only asks whether you want to ease in when your first set at the planned weight falls short.'],
      ['Settings stays put', 'Picking a smallest plate, a unit or a figure in Settings no longer jumps the page back to the top.'],
    ] },
    { id: 'v0.55', items: [
      ['Welcome back', 'Opening FORGE after ten days or more away starts with a welcome back. Your weights stay right where you left them: FORGE no longer takes weight off for time away.'],
      ['You choose when to go up', 'Each exercise opens on last time\u2019s working weight and reps. Hit the top of the range on every set two sessions in a row and FORGE asks whether you want to go up. A stall of three sessions gets the same kind of question about a lighter week. Nothing changes unless you tap it.'],
      ['A tough first set', 'If your first set comes in short of the plan, FORGE asks whether you want to go lighter, do fewer reps or drop a set today. Keep the plan if you\u2019d rather.'],
      ['Weights you can load', 'Barbell suggestions now stay on weights you can make with real plates, like 135 to 145 on lb. Set your smallest plate in Settings: 5 lb (2.5 kg) unless you have smaller.'],
      ['Dips and pull-ups', 'Added weight and assist now get the same suggestions as everything else.'],
      ['Your age', 'Setting up FORGE now asks your age and body weight. Already set up? Add your age in Settings, under body weight. It stays on this phone and goes in your backups.'],
    ] },
    { id: 'v0.54', items: [
      ['Disclaimer and privacy', 'New at the bottom of Settings: what FORGE is and isn\u2019t, when to stop and see a doctor, and where your data lives. Nothing about your workouts changed.'],
    ] },
    { id: 'v0.53', items: [
      ['Wider rep ranges on small lifts', 'Curls, raises, flyes, face pulls and tricep work now run 12 to 15 reps, and dumbbell presses and rows 8 to 12. The weight still goes up 5 lb (2.5 kg) at a time, but only once every set reaches the top of the range, so you earn each jump with reps first.'],
      ['Deload after a stall', 'If you do the same weight three sessions in a row and none of them beats the one before it on reps, FORGE takes about 10% off, rounded to a weight you can load, and you build back up from there. Lifts with a set rep count, like 5, now do this too instead of holding forever.'],
      ['Your own numbers', 'Type any weight you actually use, like 17.5 lb dumbbells. FORGE starts from what you typed: the same weight stays exact, and a jump goes to the next 5 lb (2.5 kg) mark.'],
      ['Arm work on the right days', 'On Power/Hypertrophy PPL, curls are now on pull days and tricep work on push days: Skull Crushers moved to Heavy Push, Incline Dumbbell Curls to Heavy Pull, and the cable and reverse curls to Volume Pull, in place of a second set of Pushdowns. Your history for each move is kept.'],
    ] },
    { id: 'v0.52.1', items: [
      ['Restoring an older backup', 'A backup from before programs existed now picks up the cycle where its workouts left off, instead of starting again at Day 1.'],
      ['Last time card', 'When last time\u2019s sets had different reps, the card lists them (5, 3) instead of reading like 2 sets of 3.'],
    ] },
    { id: 'v0.52', items: [
      ['Weights picked for you', 'Each exercise now starts at a suggested weight. Hit the top of the rep range on every set and FORGE adds 5 lb (2.5 kg) next time. Otherwise it keeps the weight and asks you to beat your reps. After two weeks away it takes 10% off, after four weeks 20%.'],
      ['Safer saving', 'If the phone is too full to save a workout, FORGE now says so and keeps the workout open instead of losing it. Tapping Complete twice no longer saves the workout twice.'],
      ['Safer restore', 'A damaged backup file is turned away before anything changes. After a restore, Undo last restore under Advanced puts back what was on the phone.'],
      ['Swapping days', 'Doing a different day than the one scheduled no longer skips the scheduled day. It comes next.'],
      ['Switching programs', 'Switching to a program you used before starts it at Day 1.'],
      ['Carries in history', 'Exercise history now shows carries by time instead of empty rows.'],
      ['Smaller fixes', 'New lifters who pick 3 days start on the 2 day machine plan. Body weight only changes when you type a new number. Exercise history says kg moved when you use kg.'],
    ] },
    { id: 'v0.51', items: [
      ['Back up moved', 'Back up data and Restore from backup are now under Advanced, at the bottom of Settings. Tap Advanced to open it. A backup still holds everything: workouts, records, calendar and settings, including your body weight and units.'],
      ['Version number', 'The bottom of Settings shows which version of FORGE you have, e.g. FORGE v0.51.'],
    ] },
    { id: 'v0.50', items: [
      ['New look for the demo figures', 'Every exercise demo has a new figure: shading that shows the shape of each muscle, closed fists, proper trainers, and a plain head. The moves are the same.'],
      ['Carries count time', 'The farmer and suitcase carry demos now say Walk for time and count seconds, to match how carries are logged.'],
    ] },
    { id: 'v0.49', items: [
      ['Bodyweight moves: one number', 'Pull-ups, dips, push-ups and the other bodyweight moves no longer have the BW, BW+, BW\u2212 and Free buttons. The weight box starts at 0, which means body weight. Tap + to add weight or \u2212 for assistance (a band or the assist machine). If you type a number instead, tap + Added or \u2212 Assist to say which before you save. Sets you already logged stay as they were.'],
    ] },
    { id: 'v0.48', items: [
      ['A simpler calendar', 'A day you worked out now shows a check in that day\u2019s colour, and nothing else goes on the calendar. Tap a checked day to see what you did. The list under the calendar still has every detail.'],
      ['Clearer day names', 'Days have names instead of letters and codes. Push A (P1) is now Heavy Push and Push B (P2) is Volume Push, and the same for Pull and Legs. Your history is untouched.'],
      ['No Rest button', 'The Rest button next to Start Workout is gone. Just skip the day; the next workout waits for you.'],
      ['Carries are timed', 'Farmer and suitcase carries now log the weight and how long you walked, not reps. Tap the stopwatch when you pick the weights up and again when you set them down, wherever your route goes. Aim for 30 to 60 seconds a set. Carries you already logged stay exactly as they were.'],
    ] },
    { id: 'v0.46', items: [
      ['Rowing machine in yards', 'The rower now follows the Distance setting too: yards on miles, meters on km. Your rows are still saved in meters, so switching changes nothing in your history. Most rowers count in meters, so if yours does, set Distance to km.'],
      ['Units switch at once', 'Change units in Settings in the middle of an exercise and it shows in the new units when you go back. Anything you had typed carries over, converted.'],
    ] },
    { id: 'v0.45', items: [
      ['Units, in Settings', 'Weight in lb or kg, distance in miles or km. Yours stay lb and miles unless you change them. Switching only changes how numbers are shown: your history and records stay exactly as they are.'],
    ] },
    { id: 'v0.43', items: [
      ['Your workouts stay the same', 'Nothing about your program, your history or your records has changed.'],
      ['Program, in Settings', 'Settings now shows which program you run: Power/Hypertrophy PPL. The app has five more for new people, and a short quiz that picks one. There is no need to change anything.'],
      ['Form figures', 'Also in Settings: male or female figures for the exercise demos. Only the male figure exists so far, so both show the same one for now.'],
    ] },
    { id: 'v0.41', items: [
      ['20 new moves', 'Common gym moves that were missing, all in Add exercise under More moves, each with an animated demo: Conventional Deadlift, Front Squat, Hack Squat, Dumbbell Bench Press, Machine Chest Press, Pec Deck, Seated Dumbbell Shoulder Press, Machine Shoulder Press, Reverse Pec Deck, Neutral-Grip Lat Pulldown, T-Bar / Machine Row, Single-Arm Dumbbell Row, Straight-Arm Pulldown, Dumbbell Curls, Cable Curl, Dumbbell Reverse Lunge, Cable Glute Kickback, Leg Press Calf Raise, Plank and Side Plank. Planks log time, like dead hangs.'],
      ['Rowing machine', 'A new cardio option. Log distance in meters and the damper setting.'],
      ['One rename', 'The bodyweight Walking Lunges are now Bodyweight Walking Lunges, so they don\u2019t share a name with the dumbbell version. History and records are untouched.'],
    ] },
    { id: 'v0.40', items: [
      ['Find a move by muscle group or workout', 'Add exercise has two dropdowns under the search box. One picks a muscle group (Chest, Back, Arms, Quads and so on), the other a workout (Push A, Legs A and so on), each with a count. Pick one to see just those moves. Search still works on top of either.'],
    ] },
    { id: 'v0.39', items: [
      ['Add a set', 'Done every planned set of a move and want one more? Tap Add a set under Next exercise. It starts your rest timer, and the extra set is logged like any other. Add as many as you like. Cancel extra set backs out if you change your mind. Once a move has more than four sets, the row shows the latest four.'],
    ] },
    { id: 'v0.38', items: [
      ['Neck work is out', 'No pre-made workout has neck moves now. Each slot got a move that fits its day: lateral raises on Push A (Overhead Tricep Extension takes their old Extended spot), cable lateral raises on Push B, dead bugs on Pull A, Pallof press on Pull B, tibialis raises on Legs A, reverse crunches on Legs B, core work on the calisthenics days, and rear delt flyes and hip thrusts on Back & Core.'],
      ['Neck moves still there', 'All four neck moves are in Add exercise under More moves. Your history and records for them are untouched.'],
      ['Two new moves', 'Cable Lateral Raise and Tibialis Raise, each with an animated demo.'],
    ] },
    { id: 'v0.37', items: [
      ['Kettlebell day', 'A new full-body day in the workout picker, under Extra: swings, goblet squats, presses, rows, cleans, lunges, carries and, on Extended, the Turkish get-up and windmill. It\u2019s a bonus like Back & Core, so it leaves the cycle where it is unless you flip the toggle.'],
      ['Eight new moves', 'Goblet Squat, Single-Arm KB Press, Single-Arm KB Row, Single-Arm KB Floor Press, Kettlebell Clean, Front-Rack Reverse Lunge, Turkish Get-Up and Kettlebell Windmill, each with an animated demo. All eight are also in Add exercise. Log the weight of one bell.'],
    ] },
    { id: 'v0.36', items: [
      ['Plates match your weight', 'The plate calculator opens already loaded for the weight in the box, heaviest plates first. If the plates can\u2019t make it exactly, it shows the closest weights either side.'],
      ['Reps reset each set', 'Every new set starts back on the rep target, so a short set doesn\u2019t make you forget what you were aiming for.'],
    ] },
    { id: 'v0.35', items: [
      ['Workout recap', 'The finish screen now shows how each move went against the last time you did that day: up, level or down, plus your PRs, moves and sets. Power days compare your best set; the other days compare volume, so trading weight for reps still counts, and show the total weight moved.'],
      ['End shows it too', 'Ending a workout early takes you to the recap as well, with the moves you didn\u2019t get to listed at the bottom.'],
      ['Recaps on the calendar', 'Tap a day on the calendar, then Recap beside any workout you logged, to see that session again.'],
    ] },
    { id: 'v0.34', items: [
      ['Records fix themselves', 'Edit a set or clear today\u2019s workout and that move\u2019s record is worked out again from what you logged. A typo no longer leaves a record you can\u2019t beat.'],
      ['No more e1RM', 'Records, history and the PR screen show the set you actually did. The estimated one-rep max is gone.'],
      ['Works with no signal', 'Fonts and icons are saved with the app now, so it looks the same in a dead zone.'],
    ] },
    { id: 'v0.33', items: [
      ['Sizes moved up', 'On the six main days, Light is now the old Normal and Normal is the old Extended. Your saved size was moved down one step, so your usual workout is the same moves as before. Earlier days on the calendar keep the mark they were logged with.'],
      ['New Extended', 'Extended adds two more moves to each main day (three on Legs B): extra arm and forearm work on the push and pull days, hamstrings, inner thigh and glutes on the leg days.'],
      ['Eight new moves', 'Incline Dumbbell Curl, EZ-Bar Skull Crusher, Behind-the-Body Cable Curl, EZ-Bar Reverse Curl, Wrist Curl, Seated Leg Curl, Hip Adduction Machine and Hip Thrust Machine, each with an animated demo. The skull crusher and the reverse curl have a second camera angle. All eight are also in Add exercise.'],
    ] },
    { id: 'v0.32', items: [
      ['Add an exercise', 'On the workout list, tap Add exercise to put any move in the app on today\u2019s session. It counts toward that move\u2019s history and records like any other set.'],
      ['Cardio', 'Treadmill, Stair Stepper, Bike and Elliptical are at the top of that list. Log the time, the distance and the level.'],
      ['Vibration switch', 'Settings, under the rest alert volume: turn the rest-end buzz off or back on.'],
    ] },
    { id: 'v0.31', items: [
      ['Neck work with weight', 'The hand-press isometrics are off the six main days. Neck Flexion is on both push days, Neck Extension on both pull days and a new Side Neck Raise on both leg days. Start at bodyweight, then a 5 lb plate in a towel.'],
      ['New demos', 'Reverse Crunch, Decline Plate Crunch and Side Neck Raise each have an animated demo.'],
    ] },
    { id: 'v0.30.2', items: [
      ['Cable crunch replaced', 'Three moves take its place: Reverse Crunch on Push A, Pallof Press on Legs A and Decline Plate Crunch on Back & Core.'],
    ] },
    { id: 'v0.30.1', items: [
      ['Chest-supported row', 'Now counted as a dumbbell move: enter one dumbbell and the total for both hands shows under it.'],
    ] },
    { id: 'v0.30', items: [
      ['Second camera angle', 'Some demos now have a second view. Tap SIDE, FRONT, ABOVE, BEHIND or SPOTTER in the corner of the figure: push-ups, the bench presses, overhead press, squats, pull-ups, pulldowns, face pulls, leg press and more.'],
      ['Cable attachments', 'Cable moves now say which attachment to clip on, and why, right under the demo.'],
    ] },
    { id: 'v0.29', items: [
      ['Exercise history', 'Tap any record on the PRs tab to see that move over time: top set or volume, the last 3 months, 6 months or all of it. Tap a point for that day’s sets.'],
      ['Trend box', 'During a workout, Trend now shows the change in pounds, reps or seconds over your last three sessions of that move, from any workout day. Tap it for the full history.'],
    ] },
    { id: 'v0.28', items: [
      ['Dumbbells: one hand', 'On dumbbell moves, enter the weight of one dumbbell. The total for both hands shows right under it.'],
      ['10 lb bar', 'The plate calculator has a 10 lb bar option.'],
    ] },
    { id: 'v0.27', items: [
      ['Rest alert volume', 'The alert is a little quieter now. Set it to suit you in Settings, from off to full, and tap Test to hear it.'],
    ] },
    { id: 'v0.26', items: [
      ['Warm-up demos', 'Tap any warm-up move to see it done. Lines that name two moves show both.'],
      ['Dips and Pull-Ups', 'No more "Weighted" in the names. You can still add weight with BW+. The calisthenics version is now BW Pull-Ups.'],
      ['Louder rest alert', 'Higher and louder, so it cuts through gym music, with three quick beeps on zero.'],
    ] },
  ];
  const RELEASE = RELEASES[0];
  // Shown at the bottom of Settings (v0.51). Bump with CACHE_VERSION in sw.js.
  const APP_VERSION = 'v0.61.10';
  const RELEASE_SHOW_MAX = 5;
  // Shown only on a copy whose earlier dumbbell entries were totals and just got
  // halved. It sits under v0.28, the release that explains one-dumbbell entry.
  const PAIR_FIX_NOTE = ['Your dumbbell history', 'Your earlier dumbbell entries were both hands combined, so they have been halved to one dumbbell. Records and last-time numbers now match what you enter.'];
  const PAIR_FIX_RELEASE = 'v0.28';

  // 'v0.28' -> 28, 'v1.2' -> 1002. Anything else -> -1 (unknown stamp).
  function releaseNum(id) {
    // v0.30 and v0.30.1 both parse; the patch number orders within a release.
    const m = /^v(\d+)\.(\d+)(?:\.(\d+))?$/.exec(String(id || ''));
    return m ? (Number(m[1]) * 1000 + Number(m[2])) * 1000 + Number(m[3] || 0) : -1;
  }

  // The releases this phone hasn't acknowledged, newest first. No stamp, or one
  // we can't read, means the phone predates the card: show only the newest.
  function unseenReleases(seen) {
    const n = releaseNum(seen);
    if (n < 0) return [RELEASE];
    return RELEASES.filter(r => releaseNum(r.id) > n).slice(0, RELEASE_SHOW_MAX);
  }

  function maybeShowRelease() {
    if (Store.get('seenRelease') === RELEASE.id) return;
    const hasData = Object.keys(Store.getLogs()).length > 0 || Store.get('settings') !== null;
    if (!hasData) { Store.set('seenRelease', RELEASE.id); return; }
    if (document.getElementById('release-overlay')) return;
    const groups = unseenReleases(Store.get('seenRelease'));
    if (!groups.length) return;   // stamped with a newer release than this code knows
    const fixAt = groups.some(g => g.id === PAIR_FIX_RELEASE) ? PAIR_FIX_RELEASE : groups[0].id;
    const listFor = g => `
        <ul class="release-list">
          ${g.items.concat(state.pairFixed && g.id === fixAt ? [PAIR_FIX_NOTE] : []).map(([h, t]) => `<li><b>${h}</b><span>${t}</span></li>`).join('')}
        </ul>`;
    const el = document.createElement('div');
    el.className = 'release-overlay';
    el.id = 'release-overlay';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'release-title');
    el.innerHTML = `
      <div class="release-card">
        <div class="release-tag">Updated · ${RELEASE.id}</div>
        <h2 class="release-title" id="release-title">What's new</h2>
        ${groups.length === 1 ? listFor(groups[0]) : groups.map(g => `
        <div class="release-ver">${g.id}</div>${listFor(g)}`).join('')}
        <button class="release-btn" id="release-ack" onclick="FORGE.ackRelease()">Got it <i class="ti ti-check"></i></button>
      </div>`;
    document.body.appendChild(el);
  }

  function ackRelease() {
    Store.set('seenRelease', RELEASE.id);
    const el = document.getElementById('release-overlay');
    if (el) { el.classList.add('closing'); setTimeout(() => { el.remove(); maybeShowWelcome(); }, REDUCE_MOTION ? 0 : 180); }
    else maybeShowWelcome();
  }

  function registerSW() {
    if ('serviceWorker' in navigator) {
      // v0.61.1: the saved copy opens first, and a new release downloads behind
      // it. Every file of this page has loaded by now, so the new release may
      // take over: the next open is all new. See sw.js.
      navigator.serviceWorker.register('sw.js').then(reg => {
        const takeOver = w => { if (w && w.state === 'installed') w.postMessage({ type: 'SKIP_WAITING' }); };
        const watch = w => { if (w) w.addEventListener('statechange', () => takeOver(w)); };
        takeOver(reg.waiting);
        watch(reg.installing);
        reg.addEventListener('updatefound', () => watch(reg.installing));
        reg.update().catch(() => {});
      }).catch(() => {});
    }
  }

  // ===== SANDBOX: ENTER, EXIT, CHROME =====
  // Hidden door: tap the FORGE logo in the header five times, quickly.
  let brandTaps = [];
  function onBrandTap() {
    const now = Date.now();
    brandTaps = brandTaps.filter(t => now - t < 1500);
    brandTaps.push(now);
    if (brandTaps.length < 5) return;
    brandTaps = [];
    if (Sandbox.on) return;   // already in; the header pill is the way out
    askFirst({
      title: 'Enter sandbox?', body: 'A copy of your data to play with. Nothing you log is saved or synced. Exit from the header.', ok: 'Enter sandbox',
      yes: enterSandbox
    });
  }

  function enterSandbox() {
    persistWorkoutState();   // capture a live workout in the real store first
    const copy = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf('forge_') === 0) copy[k.slice(6)] = localStorage.getItem(k);
    }
    try { sessionStorage.setItem('forge_sandbox', JSON.stringify(copy)); }
    catch (e) { tell('Could not start the sandbox on this device'); return; }
    Sandbox.frozen = true;   // the reload below must not write anything
    location.reload();
  }

  function exitSandbox() {
    Sandbox.frozen = true;   // freeze first: the unload handler tries to persist
    try { sessionStorage.removeItem('forge_sandbox'); } catch (e) {}
    location.reload();       // boots clean from real data, onto Home
  }

  // v0.56: empty the sandbox copy and start over, as a new person would see
  // FORGE. Real localStorage is never read or written here.
  function sandboxNewUser() {
    if (!Sandbox.on) return;
    askFirst({
      title: 'Start as a new user?', body: 'This clears the sandbox copy and opens FORGE as a first-time user. Your real workouts are not touched.', ok: 'Start over',
      yes: () => {
        Sandbox.frozen = true;   // the reload below must not write anything
        try { sessionStorage.setItem('forge_sandbox', '{}'); }
        catch (e) { Sandbox.frozen = false; tell('Could not reset the sandbox on this device'); return; }
        location.reload();
      }
    });
  }

  // v0.57 (Jonny): the same new-user view in one tap from
  // normal Settings. Opens an empty sandbox, so the first-run screens show
  // and real localStorage is never read or written by it. Exit from the header.
  function seeAsNewUser() {
    if (Sandbox.on) return;
    askFirst({
      title: 'See FORGE as a new user?', body: 'Opens a practice copy of FORGE from the very first screen, the way someone new sees it. Your real workouts are not touched. Exit from the header to come back.', ok: 'Open it',
      yes: () => {
        persistWorkoutState();   // a live workout is safe in the real store first
        try { sessionStorage.setItem('forge_sandbox', '{}'); }
        catch (e) { tell('Could not open the practice copy on this device'); return; }
        Sandbox.frozen = true;   // the reload below must not write anything
        location.reload();
      }
    });
  }

  function setupSandboxChrome() {
    const brand = document.querySelector('.header-brand');
    if (brand) brand.addEventListener('click', onBrandTap);
    if (!Sandbox.on) return;
    document.body.classList.add('sandbox');
    const header = document.querySelector('.header');
    if (!header || document.getElementById('sandbox-pill')) return;
    const pill = document.createElement('button');
    pill.id = 'sandbox-pill';
    pill.className = 'sandbox-pill';
    pill.innerHTML = '<i class="ti ti-flask"></i> Sandbox <span class="sandbox-x"><i class="ti ti-x"></i> Exit</span>';
    pill.addEventListener('click', exitSandbox);
    header.appendChild(pill);
  }

  // ===== NAVIGATION =====
  // ===== PANELS & THE BACK GESTURE =====
  // Installed as a PWA there is no browser chrome, so a back-swipe with nothing
  // on the history stack closes the app outright. Opening a panel pushes one
  // history entry; the gesture pops that instead and simply dismisses the sheet.
  // Every close routes through history.back() so the two paths cannot disagree.
  let panelPushed = false;

  function showPanel(panelId) {
    document.getElementById(panelId).classList.add('open');
    document.getElementById('info-backdrop').classList.add('open');
    if (!panelPushed) {
      panelPushed = true;
      try { history.pushState({ forgePanel: true }, ''); } catch (e) {}
    }
  }

  function hidePanels() {
    const info = document.getElementById('info-panel');
    const plate = document.getElementById('plate-panel');
    [info, plate].forEach(p => {
      if (!p) return;
      p.classList.remove('open');
      settleSheet(p);          // from where a swipe left it, it slides the rest of the way out
    });
    const bd = document.getElementById('info-backdrop');
    if (bd) bd.classList.remove('open');
    if (window.ForgeFigures) window.ForgeFigures.stopAll();
    state._sheetDate = null;
  }

  // ----- Swipe a sheet down to close it (v0.61.2) -----
  // Works from anywhere on a sheet that is scrolled to its top. It stays out of
  // the way of a scrolled sheet, a sideways or upward drag, sliders, and the
  // boxes and list under an open keyboard (there, only the strip with the
  // handle closes it). It ends in dismissPanel(), the same as Back or a tap
  // above the sheet.
  const SWIPE = { slop: 6, strip: 40, far: 110, part: 0.3, flick: 0.5, flickMin: 24 };
  function settleSheet(panel) {
    panel.style.transition = '';
    panel.style.transform = '';
  }
  function swipeMayStart(panel, e) {
    if (e.touches.length !== 1 || !panel.classList.contains('open') || panel.scrollTop > 0) return false;
    if (window.visualViewport && window.visualViewport.scale > 1.01) return false;   // v0.61.3: zoomed in, a drag looks around
    const el = e.target;
    if (el.closest('input[type="range"]')) return false;
    for (let n = el; n && n !== panel; n = n.parentElement) if (n.scrollTop > 0) return false;
    if (e.touches[0].clientY - panel.getBoundingClientRect().top < SWIPE.strip) return true;
    if (el.closest('input, textarea, select')) return false;
    const typing = document.activeElement && panel.contains(document.activeElement)
      && document.activeElement.matches('input, textarea')
      && (!window.visualViewport || parseFloat(document.documentElement.style.getPropertyValue('--kb')) > 0);
    return !typing;
  }
  function setupSheetSwipe(panel) {
    let g = null;
    const drop = () => { if (g && g.on) settleSheet(panel); g = null; };
    panel.addEventListener('touchstart', e => {
      drop();
      if (!swipeMayStart(panel, e)) return;
      const t = e.touches[0];
      g = { x: t.clientX, y: t.clientY, dy: 0, v: 0, at: e.timeStamp, on: false };
    }, { passive: true });
    // Not passive: once it is a swipe, the browser must not scroll or bounce too.
    panel.addEventListener('touchmove', e => {
      if (!g) return;
      if (e.touches.length !== 1) { drop(); return; }
      const t = e.touches[0];
      if (!g.on) {
        const dx = Math.abs(t.clientX - g.x), dy = t.clientY - g.y;
        if (dx < SWIPE.slop && Math.abs(dy) < SWIPE.slop) return;   // still a tap
        if (dy <= dx || !e.cancelable) { g = null; return; }        // up, sideways, or already scrolling
        g.on = true;
        g.y = t.clientY;
        panel.style.transition = 'none';
      }
      if (e.cancelable) e.preventDefault();
      const dy = Math.max(0, t.clientY - g.y), dt = e.timeStamp - g.at;
      if (dt > 0) g.v = (dy - g.dy) / dt;
      g.dy = dy;
      g.at = e.timeStamp;
      panel.style.transform = 'translateY(' + dy + 'px)';
    }, { passive: false });
    panel.addEventListener('touchend', e => {
      if (!g || !g.on) { g = null; return; }
      const far = g.dy > Math.min(SWIPE.far, (panel.offsetHeight || 400) * SWIPE.part);
      const flick = g.v > SWIPE.flick && g.dy > SWIPE.flickMin && e.timeStamp - g.at < 80;
      if (!far && !flick) { drop(); return; }
      g = null;
      panel.style.transition = '';
      if (document.activeElement && panel.contains(document.activeElement)) document.activeElement.blur();
      dismissPanel();
    });
    panel.addEventListener('touchcancel', drop);
  }

  function dismissPanel() {
    if (panelPushed) {
      history.back();          // popstate below does the hiding
    } else {
      hidePanels();
    }
  }

  window.addEventListener('popstate', function() {
    askAnswer(false);          // a question over the sheet goes with it, as a No
    if (panelPushed) {
      panelPushed = false;
      hidePanels();
    }
  });

  function setupNavigation() {
    document.querySelectorAll('.nav-item').forEach(btn => {
      btn.addEventListener('click', () => {
        renderTab(btn.dataset.tab);
      });
    });
    document.getElementById('info-backdrop').addEventListener('click', () => {
      dismissPanel();
    });

    // Enter on any number input closes the phone keyboard instead of forcing a
    // swipe-back. Attached to #main-content rather than the inputs themselves
    // because every render destroys and rebuilds them.
    document.getElementById('main-content').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
        e.preventDefault();
        e.target.blur();
      }
    });
    document.getElementById('main-content').addEventListener('input', (e) => {
      state.savedAt = null;
      if (['weight-input', 'reps-input', 'seconds-input'].includes(e.target.id)) numberGiven(e.target.id);
    });

    document.getElementById('main-content').addEventListener('scroll', updateScrollCue, { passive: true });

    trackKeyboard();
    document.querySelectorAll('.info-panel').forEach(setupSheetSwipe);
  }

  // Android's keyboard slides over the page without shrinking it, so a sheet
  // pinned to the bottom ends up under the keys (Add exercise search, v0.38.2).
  // visualViewport is the part of the screen still showing; whatever it lost at
  // the bottom is keyboard. --kb holds that height and lifts open sheets by it.
  function trackKeyboard() {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      // v0.61.3: pinch zoom also shrinks the part showing. Taken back to its
      // unzoomed height, what's missing is keyboard again.
      const zoomed = vv.scale > 1.01;
      let covered = Math.round(window.innerHeight - vv.height * (zoomed ? vv.scale : 1) - (zoomed ? 0 : vv.offsetTop));
      if (covered < 80) covered = 0;   // toolbar wobble, not a keyboard
      document.documentElement.style.setProperty('--kb', covered + 'px');
    };
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    update();
  }

  function renderTab(tab) {
    // v0.61.1: a finished workout is over once its recap is left, by Done or by
    // a bottom tab. It used to stay "in progress" until Done was found.
    if (state.workoutActive && state.workoutPhase === 'complete') leaveRecap();
    state.currentTab = tab;
    document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
    const activeBtn = document.querySelector(`.nav-item[data-tab="${tab}"]`);
    if (activeBtn) activeBtn.classList.add('active');
    updateHeaderDate();

    const main = document.getElementById('main-content');
    captureDraft();
    leaveHome();
    main.scrollTop = 0;
    switch(tab) {
      case 'home': renderHome(main); break;
      case 'tracker': renderTracker(main); break;
      case 'prs': renderPRs(main); break;
      case 'settings': renderSettings(main); break;
    }
  }

  // Header readout: 2026.09.29 · TUE
  function updateHeaderDate() {
    const el = document.getElementById('header-date');
    if (!el) return;
    const d = new Date();
    const dow = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][d.getDay()];
    el.textContent = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} · ${dow}`;
  }

  // ===== HOME SCREEN =====
  function renderHome(el) {
    refreshCycle();
    const scheduled = nextDay();
    // While a session runs, Home describes that session, not the next pick.
    const day = state.workoutActive ? activeDay() : selectedDay();
    const workout = FORGE_DATA.workouts[day.id];
    const typeClass = toneClass(day);
    setAppTone(typeClass);
    const isAlt = !state.workoutActive && !!state.pickedDayId;
    const exs = state.workoutActive ? activeExercises() : exercisesFor(workout, state.workoutSize);

    // Anything already logged today, so a second session shows context
    const todayStr = todayLocal();
    const todayEntries = Store.getCompletedDays().filter(c => c.date === todayStr);
    const doneLine = todayEntries.length
      ? `<div class="today-done-line">Already logged today: ${todayEntries.map(entryName).join(', ')}</div>`
      : '';
    const label = state.workoutActive ? 'In progress' : isAlt ? 'Swapped in' : todayEntries.length ? 'Next up' : 'Today';
    const pad2 = n => String(n).padStart(2, '0');

    el.innerHTML = `
      <section class="home-readout ${typeClass}">
        <div class="ro-label"><span class="ro-accent">${label}</span> · Cycle ${pad2(state.cycleIndex + 1)} / ${pad2(cycleLen())}</div>
        <div class="ro-row">
          <h1 class="ro-name${day.name.length > 12 ? ' long' : ''}">${day.name}</h1>
        </div>
        <div class="ro-meta">${day.label} · ${exs.length} movements · ~${minutesFor(workout, (state.activeWorkoutLog && state.activeWorkoutLog.size) || state.workoutSize)} min</div>
        ${doneLine}
      </section>
      ${renderBackupNudge()}
      ${renderWeekStrip(typeClass)}
      ${renderDayPicker(scheduled, day, typeClass)}
      ${renderSizePicker(workout, typeClass)}
      ${renderMoveTable(exs, typeClass)}
    `;
    const dock = document.getElementById('home-dock');
    dock.innerHTML = buildActionArea(typeClass);
    dock.hidden = false;
    watchHomeScroll(el);
  }

  // ===== HOME'S SCROLL BAR AND PINNED BUTTON (v0.61.7) =====
  // Start workout sits in #home-dock above the tabs, outside the page that
  // scrolls. #scroll-cue shows how far down Home is, for as long as Home is
  // taller than the screen. Both belong to Home only: every other screen is
  // drawn through renderTab() or renderWorkoutView(), which put them away here.
  let homeSizes = null;
  function leaveHome() {
    const dock = document.getElementById('home-dock');
    if (dock.hidden) return;
    if (homeSizes) homeSizes.disconnect();
    dock.innerHTML = '';   // no second Start or Resume button behind other screens
    dock.hidden = document.getElementById('scroll-cue').hidden = true;
    document.getElementById('main-content').scrollTop = 0;   // Start works from anywhere on Home; the workout opens at its top
  }

  function watchHomeScroll(main) {
    if (window.ResizeObserver) {
      if (!homeSizes) homeSizes = new ResizeObserver(updateScrollCue);
      homeSizes.disconnect();
      [main, ...main.children].forEach(n => homeSizes.observe(n));   // a font arriving late or a turned phone changes the length
    }
    updateScrollCue();
  }

  const CUE_THUMB_MIN = 32;
  function updateScrollCue() {
    const main = document.getElementById('main-content'), cue = document.getElementById('scroll-cue');
    if (document.getElementById('home-dock').hidden) return;   // not on Home
    const more = main.scrollHeight - main.clientHeight;
    cue.hidden = more < 2;
    if (cue.hidden) return;
    const track = cue.clientHeight;
    const thumb = Math.max(CUE_THUMB_MIN, Math.round(track * main.clientHeight / main.scrollHeight));
    const at = Math.min(1, Math.max(0, main.scrollTop / more));   // iPhones scroll past both ends and bounce back
    cue.firstElementChild.style.height = thumb + 'px';
    cue.firstElementChild.style.transform = `translateY(${Math.round((track - thumb) * at)}px)`;
  }

  // ===== v0.16 HOME HELPERS =====
  // One tone name per day: power (amber), hypertrophy (cyan), calisthenics
  // (green), core (violet) or kettlebell (rose). The CSS turns it into the accent colour.
  function toneClass(day) {
    const t = toneOf(day);
    return t === 'hyp' ? 'hypertrophy' : t === 'cal' ? 'calisthenics' : t === 'core' ? 'core' : t === 'kb' ? 'kettlebell' : 'power';
  }

  // Tints the whole app (nav underline, header) with the day in front of you.
  function setAppTone(tone) {
    const app = document.getElementById('app');
    if (!app) return;
    app.classList.remove('power', 'hypertrophy', 'calisthenics', 'core', 'kettlebell');
    app.classList.add(tone);
  }

  // Which cycle slot lands on a day this many days from today. If today
  // already has a workout or a rest logged, tomorrow is the next slot;
  // if not, today is still the scheduled slot and tomorrow is the one after.
  function projectedIndex(daysAhead) {
    const len = cycleLen();
    const todayStr = todayLocal();
    const todayUsed = Store.getCompletedDays().some(c =>
      c.date === todayStr && (c.type === 'rest' || c.slotId !== null));
    const step = todayUsed ? daysAhead - 1 : daysAhead;
    return ((state.cycleIndex + step) % len + len) % len;
  }

  function entriesByDate() {
    const byDate = {};
    Store.getCompletedDays().forEach(c => {
      if (!byDate[c.date]) byDate[c.date] = [];
      byDate[c.date].push(c);
    });
    Object.keys(byDate).forEach(d => byDate[d].sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1)));
    return byDate;
  }

  function dateStrOf(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // Rolling week: two days back, today, four ahead. Past days and today open
  // the day sheet (same as the calendar) when worked out; anything else is
  // blank and does nothing (v0.48: the projected codes went with the rest of
  // the codes; Home says what's next).
  function renderWeekStrip(typeClass) {
    const byDate = entriesByDate();
    const now = new Date();
    const DOW = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    let cells = '';
    for (let off = -2; off <= 4; off++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + off);
      const ds = dateStrOf(d);
      const entries = byDate[ds] || [];
      const mark = dayMark(entries);
      const codes = mark.html;
      const cls = (off === 0 ? 'wk-day today' : off > 0 ? 'wk-day future' : 'wk-day') + mark.cls;
      const inner = `<span class="wk-dow">${DOW[d.getDay()]}</span><span class="wk-date">${String(d.getDate()).padStart(2, '0')}</span><span class="wk-codes">${codes}</span>`;
      cells += mark.html
        ? `<button class="${cls}" onclick="FORGE.openDaySheet('${ds}')" aria-label="${ds}">${inner}</button>`
        : `<div class="${cls}" aria-label="${ds}">${inner}</div>`;
    }
    return `
      <section class="week ${typeClass}">
        <div class="week-head">
          <span class="week-head-label">This week</span>
          <span class="week-head-links">
            <button class="link-btn" onclick="FORGE.openKeySheet()"><i class="ti ti-help-circle"></i>Key</button>
            <button class="link-btn acc" onclick="FORGE.openTracker()">Month <i class="ti ti-chevron-right"></i></button>
          </span>
        </div>
        <div class="week-strip">${cells}</div>
      </section>
    `;
  }

  function shortReps(r) {
    const s = String(r);
    if (/fail/i.test(s)) return 'F';
    if (/max/i.test(s)) return 'MAX';
    // v0.61.3: "30-60s ea", not "30-60sea".
    return s.replace(/\s*reps?/i, '').replace(/ dir x /i, 'D×').replace(/\s+/g, '').replace(/(\d)s(ea|each)$/, '$1s $2');
  }
  function shortRest(label) {
    return String(label || '').replace(/\s*sec(onds)?/i, 's').replace(/\s*min/i, 'm');
  }
  // "10-12" reads "10-12 reps", "12-15 ea" reads "12-15 reps each",
  // anything else as written ("to failure", "30-60s each", "30s").
  function repsText(r) {
    const s = String(r);
    const m = /^(\d+(?:-\d+)?)(\s*(?:ea|each))?$/.exec(s);
    if (m) return m[1] + ' reps' + (m[2] ? ' each' : '');
    return s.replace(/\bea\b/, 'each');
  }

  // Today's movements as a spec table. During a session, finished rows grey out.
  function renderMoveTable(exs, typeClass) {
    const log = state.workoutActive && state.activeWorkoutLog ? state.activeWorkoutLog.exercises : null;
    const rows = exs.map((ex, i) => {
      const done = log && log[i] && log[i].completed;
      const tag = ex.isPrimer ? '<span class="primer-tag">Primer</span>' : ex.isFinisher ? '<span class="finisher-tag">Finisher</span>' : '';
      return `
        <div class="mt-row${done ? ' done' : ''}">
          <span class="mt-n">${String(i + 1).padStart(2, '0')}</span>
          <span class="mt-name"><span class="mt-name-text">${ex.name}</span>${tag}</span>
          <span class="mt-sr">${isCardio(ex) ? 'Cardio' : ex.sets + '×' + shortReps(ex.reps)}</span>
          <span class="mt-rest">${isCardio(ex) ? '\u2014' : shortRest(restLabelOf(ex))}</span>
        </div>`;
    }).join('');
    return `
      <section class="move-table ${typeClass}">
        <div class="mt-head"><span>#</span><span>Movement</span><span>S×R</span><span>Rest</span></div>
        ${rows}
      </section>
    `;
  }

  // Row under the today card: which workout, and whether it counts.
  function renderDayPicker(scheduled, day, typeClass) {
    if (state.workoutActive) return '';
    const advances = selectedAdvances();
    const isAlt = !!state.pickedDayId;
    return `
      <div class="day-picker-row ${typeClass}">
        <button class="day-picker-btn" onclick="FORGE.openPickerSheet()">
          <span class="dp-name">${day.name}</span>
          <span class="dp-swap">SWAP</span>
          <i class="ti ti-chevron-down"></i>
        </button>
        ${isAlt ? `
        <button class="counts-toggle ${advances ? 'on' : ''}" onclick="FORGE.toggleCountsAs()">
          <i class="ti ti-${advances ? 'square-check' : 'square'}"></i>
          ${advances ? (FORGE_DATA.cycleDays.some(d => d.id === state.pickedDayId) ? `Swap · ${scheduled.name} comes next` : `Counts as ${scheduled.name}`) : `Bonus · cycle stays on ${scheduled.name}`}
        </button>` : ''}
      </div>
    `;
  }

  function openPickerSheet() {
    const scheduled = nextDay();
    const alts = FORGE_DATA.alternates || {};
    const current = selectedDay().id;

    const row = (d, sub) => {
      const w = FORGE_DATA.workouts[d.id];
      const n = w ? exercisesFor(w, state.workoutSize).length : 0;
      const m = w ? minutesFor(w, state.workoutSize) : 0;
      return `
        <button class="pick-row ${toneOf(d)} ${d.id === current ? 'selected' : ''}"
                onclick="FORGE.pickDay('${d.id === scheduled.id && !state.pickedDayId ? 'scheduled' : d.id}')">
          <span class="pick-tone ${toneOf(d)}"></span>
          <span class="pick-body">
            <span class="pick-name">${d.name}</span>
            <span class="pick-sub">${sub} \u00b7 ${n} ex \u00b7 ~${m}m</span>
          </span>
          ${d.id === current ? '<i class="ti ti-check"></i>' : ''}
        </button>`;
    };

    const calis = Object.values(alts).filter(a => a.type === 'calisthenics');
    const other = Object.values(alts).filter(a => a.type !== 'calisthenics');

    document.getElementById('info-panel-content').innerHTML = `
      <div class="info-panel-title">Today's workout</div>

      <div class="sheet-section-label">Scheduled</div>
      ${row(scheduled, 'On the cycle')}

      ${calis.length ? `<div class="sheet-section-label">No gym</div>
      ${calis.map(a => row(a, 'Bodyweight')).join('')}` : ''}

      ${other.length ? `<div class="sheet-section-label">Extra</div>
      ${other.map(a => row(a, a.advancesByDefault === false ? 'Bonus, does not advance' : 'Counts as the slot')).join('')}` : ''}

      <div class="sheet-section-label">Other cycle days</div>
      ${FORGE_DATA.cycleDays.filter(d => d.id !== scheduled.id).map(d => row(d, 'Out of order')).join('')}

      ${calis.length || other.length ? `<div class="sheet-note">
        Picking a bodyweight day still counts as <strong>${scheduled.name}</strong> by default,
        so tomorrow serves the next workout in the cycle. Picking another cycle day is a swap:
        <strong>${scheduled.name}</strong> comes next. Back &amp; Core and Kettlebell are bonuses and leave the cycle where it is.
        Either way the toggle beside the picker overrides it before you start.
      </div>` : `<div class="sheet-note">
        Picking another cycle day is a swap: <strong>${scheduled.name}</strong> comes next.
        The toggle beside the picker overrides it before you start.
      </div>`}
    `;
    showPanel('info-panel');
  }

  const SIZE_META = {
    light:    { mark: '\u2212', label: 'Light' },
    normal:   { mark: '\u2731', label: 'Normal' },
    extended: { mark: '+',      label: 'Extended' }
  };

  function renderSizePicker(workout, typeClass, handler) {
    if (state.workoutActive) return '';   // size is locked once you start
    const fn = handler || 'FORGE.setWorkoutSize';
    return `
      <div class="size-picker">
        ${SIZE_ORDER.map(sz => {
          const m = SIZE_META[sz];
          const on = state.workoutSize === sz;
          return `
            <button class="size-btn ${on ? 'active ' + typeClass : ''}" onclick="${fn}('${sz}')">
              <span class="size-mark">${m.mark}</span>
              <span class="size-label">${m.label}</span>
              <span class="size-detail">${exercisesFor(workout, sz).length} ex \u00b7 ~${minutesFor(workout, sz)}m</span>
            </button>`;
        }).join('')}
      </div>
    `;
  }

  // What sits in the pinned strip above the tabs on Home: a resume card if a
  // workout is in progress, otherwise the START button.
  function buildActionArea(typeClass) {
    if (state.workoutActive && state.activeWorkoutLog) {
      const wLog = state.activeWorkoutLog;
      const wDay = dayById(wLog.dayId);
      const wTone = wDay ? toneClass(wDay) : 'power';
      const doneEx = wLog.exercises.filter(e => e.completed).length;
      const setsLogged = wLog.exercises.reduce((s, e) => s + e.sets.length, 0);
      return `
        <div class="resume-card ${wTone}" onclick="FORGE.resumeWorkout()">
          <div>
            <div class="resume-label">Workout in progress</div>
            <div class="resume-name">${wDay ? wDay.name : wLog.dayId}</div>
            <div class="resume-detail">${doneEx}/${wLog.exercises.length} exercises · ${setsLogged} set${setsLogged === 1 ? '' : 's'} logged</div>
          </div>
          <div class="resume-btn">RESUME</div>
        </div>
      `;
    }
    return `
      <div class="action-row ${typeClass}">
        <button class="start-btn" onclick="FORGE.openStartSheet()">
          START WORKOUT <i class="ti ti-arrow-right"></i>
        </button>
      </div>
    `;
  }

  // Jumps back into the active workout exactly where you left off
  // (phase and exercise index live in state, restored on boot if needed)
  function resumeWorkout() {
    if (!state.workoutActive) { renderTab('home'); return; }
    renderWorkoutView();
    askStale();
  }

  function renderCalendar() {
    const today = new Date();
    const year = state.calendarYear;
    const month = state.calendarMonth;
    const monthName = new Date(year, month).toLocaleString('default', { month: 'short', year: 'numeric' });
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const isCurrentMonth = (year === today.getFullYear() && month === today.getMonth());
    const todayDate = today.getDate();
    const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());

    // A date can hold several entries (a workout plus a bonus core session, say).
    const byDate = entriesByDate();

    let grid = '<div class="calendar-grid">';
    ['S','M','T','W','T','F','S'].forEach(d => { grid += `<div class="cal-day-header">${d}</div>`; });
    for (let i = 0; i < firstDay; i++) grid += '<div class="cal-day empty"></div>';

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(month+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
      const entries = byDate[dateStr] || [];
      const thisDate = new Date(year, month, d);
      const isToday = isCurrentMonth && d === todayDate;
      const isPast = thisDate < todayMidnight;
      const isFuture = !isPast && !isToday;

      let cls = 'cal-day';
      if (isToday) cls += ' today-ring';
      if (isFuture) cls += ' future';

      const mark = dayMark(entries);
      cls += mark.cls;
      const body = `<div class="cal-date">${d}</div>${mark.html}`;

      grid += mark.html
        ? `<div class="${cls}" onclick="FORGE.openDaySheet('${dateStr}')" role="button" data-date="${dateStr}">${body}</div>`
        : `<div class="${cls}" data-date="${dateStr}">${body}</div>`;
    }
    grid += '</div>';

    return `
      <div class="calendar-section">
        <div class="calendar-header">
          <button class="calendar-nav-btn" onclick="FORGE.calendarPrev()" aria-label="Previous month"><i class="ti ti-chevron-left"></i></button>
          <div class="calendar-month">${monthName}</div>
          <button class="calendar-nav-btn" onclick="FORGE.calendarNext()" aria-label="Next month"><i class="ti ti-chevron-right"></i></button>
        </div>
        ${grid}
        <div class="calendar-legend">
          <div><span class="legend-dot" style="background:var(--amber)"></span>Pwr</div>
          <div><span class="legend-dot" style="background:var(--cyan)"></span>Hyp</div>
          <div><span class="legend-dot" style="background:var(--green)"></span>Cal</div>
          <div><span class="legend-dot" style="background:var(--violet)"></span>Core</div>
          <div><span class="legend-dot" style="background:var(--rose)"></span>KB</div>
          <button class="legend-key-btn" onclick="FORGE.openKeySheet()">
            <i class="ti ti-help-circle"></i> Key
          </button>
        </div>
      </div>
    `;
  }

  // Full code key. Lives behind a button rather than on the home screen,
  // because a permanent nine-row legend costs more space than it earns.
  function openKeySheet() {
    document.getElementById('info-panel-content').innerHTML = `
      <div class="info-panel-title">Calendar key</div>
      <div class="key-grid">
        <div class="key-row"><span class="key-cell"><span class="day-mark pwr"><i class="ti ti-check"></i></span></span><span>Worked out</span></div>
      </div>

      <div class="sheet-section-label">Colour</div>
      <div class="key-grid">
        <div class="key-row"><span class="key-swatch" style="background:var(--amber)"></span><span>Power</span></div>
        <div class="key-row"><span class="key-swatch" style="background:var(--cyan)"></span><span>Hypertrophy</span></div>
        <div class="key-row"><span class="key-swatch" style="background:var(--green, #10B981)"></span><span>Calisthenics</span></div>
        <div class="key-row"><span class="key-swatch" style="background:var(--violet, #8B5CF6)"></span><span>Back &amp; Core</span></div>
        <div class="key-row"><span class="key-swatch" style="background:var(--rose)"></span><span>Kettlebell</span></div>
      </div>

      <div class="sheet-note">
        Tap a marked day to see what you did.
      </div>
    `;
    showPanel('info-panel');
  }

  // ===== CALENDAR DAY SHEET =====
  // v0.48: only a day worked out opens, and shows what was done, read only.
  // Empty days do nothing; there is no adding or deleting from the calendar.
  function openDaySheet(dateStr) {
    const todayStr = todayLocal();
    if (dateStr > todayStr) return;   // nothing to record in the future

    state._sheetDate = dateStr;
    const entries = workEntries(Store.getCompletedDays().filter(c => c.date === dateStr))
      .sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1));
    if (!entries.length) return;

    const pretty = new Date(dateStr + 'T12:00:00').toLocaleDateString('default',
      { weekday: 'long', month: 'short', day: 'numeric' });

    const SIZE_WORD = { light: 'Light', normal: 'Normal', extended: 'Extended' };
    const rows = entries.map(c => {
      const uid = entryUid(c).replace(/'/g, "\\'");
      const log = logForEntry(c);
      const sets = log ? log.exercises.reduce((n, e) => n + e.sets.length, 0) : 0;
      const meta = [SIZE_WORD[c.size] || 'Normal'];
      if (log && log.durationMin > 0) meta.push(`${log.durationMin} min`);
      if (log) meta.push(`${sets} set${sets === 1 ? '' : 's'}`);
      if (c.manual) meta.push('added by hand');
      const lines = log ? log.exercises.filter(e => e.sets.length).map(e => `
            <div class="day-stat-ex">
              <span class="day-stat-ex-name">${e.name}</span>
              <span class="day-stat-ex-sets">${e.sets.map(x => showSet(x, exDef(e.id))).join(', ')}</span>
            </div>`).join('') : '';
      return `
          <div class="day-stat">
            <div class="day-stat-head">${dayMark([c]).html}<span class="day-stat-name">${entryName(c)}</span></div>
            <div class="day-stat-meta">${meta.join(' \u00b7 ')}</div>
            ${lines}
            ${log ? `<button class="skip-btn day-stat-recap" onclick="FORGE.openRecap('${uid}')">Full recap <i class="ti ti-chevron-right"></i></button>` : ''}
          </div>`;
    }).join('');

    document.getElementById('info-panel-content').innerHTML = `
      <div class="info-panel-title">${pretty}</div>
      ${rows}
    `;
    showPanel('info-panel');
  }


  function calendarPrev() {
    state.calendarMonth--;
    if (state.calendarMonth < 0) { state.calendarMonth = 11; state.calendarYear--; }
    state._calendarNavActive = true;
    renderTab('tracker');
  }

  function calendarNext() {
    state.calendarMonth++;
    if (state.calendarMonth > 11) { state.calendarMonth = 0; state.calendarYear++; }
    state._calendarNavActive = true;
    renderTab('tracker');
  }

  // ===== WORKOUT FLOW =====
  // START opens this sheet instead of starting cold. The size on Home is
  // remembered from last time, so an untouched default is exactly how a
  // session starts at the wrong size. The confirm button names the size,
  // so even a tap-through reads it.
  function openStartSheet() {
    const day = selectedDay();
    const workout = FORGE_DATA.workouts[day.id];
    if (!workout) return;
    const tone = toneClass(day);
    const m = SIZE_META[state.workoutSize];
    document.getElementById('info-panel-content').innerHTML = `
      <div class="info-panel-title">Start ${day.name}?</div>
      <div class="start-sheet-note">Check the size. It locks once you start.</div>
      ${renderSizePicker(workout, tone, 'FORGE.pickStartSize')}
      <button class="save-set-btn start-confirm ${tone}" onclick="FORGE.confirmStart()">
        <span>Start ${m.label} ${m.mark}</span> <i class="ti ti-arrow-right"></i>
      </button>
      <button class="start-cancel" onclick="FORGE.dismissPanel()">Cancel</button>
    `;
    showPanel('info-panel');
  }

  // Changing size inside the sheet saves it like the Home picker does,
  // then redraws the sheet so the button text follows.
  function pickStartSize(size) {
    setWorkoutSize(size);
    openStartSheet();
  }

  function confirmStart() {
    dismissPanel();
    startWorkout();
  }

  function startWorkout() {
    const day = selectedDay();
    const scheduled = nextDay();
    const advances = selectedAdvances();
    const workout = FORGE_DATA.workouts[day.id];
    if (!workout) return;

    state.workoutActive = true;
    state.workoutPhase = 'overview';
    state.currentExerciseIndex = 0;
    state.currentSetIndex = 0;
    state.skippedExercises = [];
    state.workoutStartTime = Date.now(); // start the duration clock
    const plan = exercisesFor(workout, state.workoutSize);
    state.activeWorkoutLog = {
      dayId: day.id,
      slotId: advances ? scheduled.id : null,   // cycle slot this counts as; null = bonus
      size: state.workoutSize,   // locked in here; the calendar code reads it
      rest: restPreset(),        // v0.59: the rest preset it ran on ('mixed' after a mid-workout switch)
      date: new Date().toISOString(),
      exercises: plan.map(ex => ({
        id: ex.id,
        name: ex.name,
        target: ex.reps,   // the rep range this session ran (v0.52), for next time's prefill
        sets: [],
        completed: false
      }))
    };
    renderWorkoutView();
    persistWorkoutState();
  }

  function renderWorkoutView() {
    const main = document.getElementById('main-content');
    leaveHome();
    setAppTone(toneClass(activeDay()));
    switch(state.workoutPhase) {
      case 'overview': renderWorkoutOverview(main); break;
      case 'warmup': renderWarmup(main); break;
      case 'exercise': renderExercise(main); break;
      case 'complete': renderComplete(main); break;
    }
  }

  function renderWorkoutOverview(el) {
    const day = activeDay();
    const workout = FORGE_DATA.workouts[day.id];
    const typeClass = toneClass(day);

    let items = `
      <div class="wo-item" onclick="FORGE.goToWarmup()">
        <div class="wo-num warmup"><i class="ti ti-flame" style="font-size:14px"></i></div>
        <div class="wo-item-info">
          <div class="wo-item-name">Warm-Up</div>
          <div class="wo-item-detail">${workout.warmup.duration} · Dynamic stretches</div>
        </div>
        <div class="wo-item-status"><i class="ti ti-chevron-right"></i></div>
      </div>
    `;

    const plan = activeExercises();
    const firstAdded = plan.length - ((state.activeWorkoutLog.extras || []).length);
    plan.forEach((ex, i) => {
      const log = state.activeWorkoutLog.exercises[i];
      const done = log.completed;
      const added = i >= firstAdded;
      const removable = added && log.sets.length === 0;
      const skipped = state.skippedExercises.includes(i);
      let numCls = done ? 'wo-num done' : 'wo-num';
      let itemCls = done ? 'wo-item completed' : skipped ? 'wo-item skipped' : 'wo-item';

      items += `
        <div class="${itemCls}" onclick="FORGE.goToExercise(${i})">
          <div class="${numCls}">${done ? '<i class="ti ti-check" style="font-size:14px"></i>' : String(i + 1).padStart(2, '0')}</div>
          <div class="wo-item-info">
            <div class="wo-item-name">${ex.name}${added ? `<span class="primer-tag added-tag">Added</span>` : ex.isFinisher ? `<span class="finisher-tag">Finisher</span>` : ex.isPrimer ? `<span class="primer-tag">Primer</span>` : ''}</div>
            <div class="wo-item-detail">${isCardio(ex) ? (log.sets.length ? showSet(log.sets[log.sets.length - 1], ex) : 'Time · distance · level') : `${ex.sets} × ${shortReps(ex.reps)} · rest ${shortRest(restLabelOf(ex))}`}</div>
          </div>
          ${removable ? `<button class="wo-remove" onclick="event.stopPropagation();FORGE.removeAdded(${i})" aria-label="Remove ${ex.name}"><i class="ti ti-x"></i></button>` : ''}
          <div class="wo-item-status"><i class="ti ti-chevron-right"></i></div>
        </div>
      `;
    });

    const allDone = readyToComplete();

    el.innerHTML = `
      <div class="ov-head ${typeClass}">
        <div>
          <div class="exercise-day-label">${day.name} · ${day.label}</div>
          <div class="ov-goal">${workout.goal}</div>
        </div>
        <button class="skip-btn" onclick="FORGE.endWorkout()">End</button>
      </div>
      <div class="workout-overview-list ${typeClass}">${items}</div>
      <button class="add-ex-btn" onclick="FORGE.openAddSheet()"><i class="ti ti-plus"></i> Add exercise</button>
      ${allDone ? `<button class="save-set-btn ${typeClass}" onclick="FORGE.completeWorkout()">Complete workout <i class="ti ti-check"></i></button>` : ''}
    `;
  }

  function renderWarmup(el) {
    const day = activeDay();
    const workout = FORGE_DATA.workouts[day.id];
    const typeClass = toneClass(day);

    el.innerHTML = `
      <div class="exercise-header ${typeClass}">
        <button class="back-btn" onclick="FORGE.backToOverview()" aria-label="Back to overview"><i class="ti ti-chevron-left"></i></button>
        <div class="exercise-header-mid">
          <div class="exercise-day-label">${day.name} · ${day.label}</div>
          <div class="exercise-position">Warm-up</div>
        </div>
        <span style="width:44px"></span>
      </div>
      <div class="warmup-card ${typeClass}">
        <div class="warmup-title">${workout.warmup.name}</div>
        <div class="warmup-duration">${workout.warmup.duration}${workout.warmup.movements.some(m => typeof m === 'object') ? ' · tap a move to see it' : ''}</div>
        ${workout.warmup.movements.map((m, i) => typeof m === 'object'
          ? `<button class="warmup-movement tappable" onclick="FORGE.showWarmupInfo(${i})" aria-label="Show how: ${m.name}"><span class="wm-text">${m.text}</span><i class="ti ti-info-circle"></i></button>`
          : `<div class="warmup-movement">${m}</div>`).join('')}
      </div>
      <button class="warmup-done-btn ${typeClass}" onclick="FORGE.warmupDone()">
        Warm-up complete <i class="ti ti-arrow-right"></i>
      </button>
    `;
  }

  // ===== PER-HAND DUMBBELLS (v0.28) =====
  // Moves flagged pair: true in data.js use two dumbbells. You enter the
  // weight of ONE dumbbell (the number printed on it); the screen shows the
  // total for both hands beside it. Stored weight stays per hand, so records,
  // trends and prefill all read the number you typed.
  const PAIRED_IDS = (() => {
    const ids = new Set();
    allMoveDefs().forEach(e => { if (e.pair) ids.add(e.id); });
    return ids;
  })();

  function isPaired(ex) {
    return !!(ex && ex.pair && ex.weightMode === 'free');
  }

  function fmtLoad(n) {
    return String(Math.round(n * 10) / 10);
  }

  // ===== UNITS (v0.45) =====
  // Storage never changes: weights are lb, cardio distance is the machine's
  // own unit (mi on treadmill, bike and elliptical; m on the rower; floors on
  // the stair stepper). Settings pick how numbers are SHOWN and TYPED, and
  // everything converts at the screen. Switching back and forth can't touch a
  // single stored number. On lb, every helper hands back exactly what the app
  // showed before v0.45 (stored display text, raw typed numbers).
  const LB_PER_KG = 2.20462262185;
  const KM_PER_MI = 1.609344;
  const M_PER_YD = 0.9144;
  function isKg() { return state.weightUnit === 'kg'; }
  function wUnit() { return isKg() ? 'kg' : 'lb'; }
  // lb in, the number to show out (kg to 0.1). lb passes through untouched.
  function shownW(lb) {
    if (!isKg() || typeof lb !== 'number') return lb;
    return Math.round(lb / LB_PER_KG * 10) / 10;
  }
  // A typed number in, lb to store. Kept unrounded, so 100 kg reads 100 again.
  function storedW(v) { return isKg() ? v * LB_PER_KG : v; }
  // The text a new set is stored with: lb, as before. A kg-typed number is
  // rounded to 0.1 lb for the text only; the number itself keeps full precision.
  // A long fraction (a carried-over kg value saved on lb, v0.47) rounds too;
  // a number typed in lb keeps its text exactly as before.
  function lbText(lb) {
    const long = Math.abs(lb * 100 - Math.round(lb * 100)) > 1e-6;
    return isKg() || long ? fmtLoad(lb) : String(lb);
  }
  // The +/- buttons: 5 lb, or 2.5 kg (the smallest pair of plates).
  function wStep() { return isKg() ? 2.5 : 5; }
  // Cardio distance follows the Distance switch (v0.46): miles or km for the
  // treadmill, bike and elliptical; yards or meters for the rower. Floors are
  // floors either way. Stored numbers stay in the machine's own unit.
  function distOf(ex) {
    const d = (ex && ex.dist) || { label: 'Distance', unit: 'mi' };
    if (d.unit === 'mi' && state.distUnit === 'km') return { label: d.label, unit: 'km', f: KM_PER_MI };
    if (d.unit === 'm' && state.distUnit !== 'km') return { label: d.label, unit: 'yd', f: 1 / M_PER_YD };
    return { label: d.label, unit: d.unit, f: 1 };
  }
  // What's typed on an open exercise, kept in stored units when you leave
  // for another tab, so it comes back (in the new units, if you switched
  // them in Settings) instead of being wiped. Used once, by the next render
  // of the same exercise and set. v0.46.
  function captureDraft() {
    if (!state.workoutActive || state.workoutPhase !== 'exercise') return;
    const num = id => {
      const el = document.getElementById(id);
      if (!el || el.value.trim() === '') return null;
      const v = parseFloat(el.value);
      return isFinite(v) ? v : null;
    };
    const ex = activeExercises()[state.currentExerciseIndex];
    if (!ex) return;
    const d = { ex: state.currentExerciseIndex, set: state.currentSetIndex, edit: state.editingSetIndex };
    if (isCardio(ex)) {
      if (!document.getElementById('cardio-min')) return;
      const dist = num('cardio-dist');
      const exact = carriedValue('cardio-dist');
      d.cardio = { min: num('cardio-min') || 0, dist: exact !== null ? exact : dist ? dist / distOf(ex).f : 0, level: num('cardio-level') || 0 };
    } else {
      const w = num('weight-input');
      d.w = w === null ? null : typedW();
      d.reps = num('reps-input');
      d.secs = num('seconds-input');
      if (isBwMove(ex) && state.bw) { d.bw = Object.assign({}, state.bw); if (d.w !== null) d.w = Math.abs(d.w); }
      if (d.w === null && d.reps === null && d.secs === null) return;
    }
    state.inputDraft = d;
  }
  function takeDraft() {
    const d = state.inputDraft;
    state.inputDraft = null;
    if (!d || d.ex !== state.currentExerciseIndex || d.set !== state.currentSetIndex || d.edit !== state.editingSetIndex) return null;
    return d;
  }
  // A carried-over number shows rounded in the new units (135 lb as 61.2 kg).
  // If the box still holds exactly that, the exact stored value is the one
  // meant, so a round trip saves 135, not 134.9. Edit it and what you typed
  // counts. v0.47.
  function carriedValue(id) {
    const el = document.getElementById(id);
    const c = state.carried[id];
    return el && c && el.value.trim() === String(c.shown) ? c.v : null;
  }
  // The weight box as lb to store.
  function typedW() {
    const exact = carriedValue('weight-input');
    if (exact !== null) return exact;
    const el = document.getElementById('weight-input');
    return storedW(parseFloat(el && el.value) || 0);
  }
  // Meters and yards read as whole numbers; miles and km to 0.01.
  function distNum(v, unit) { return unit === 'm' || unit === 'yd' ? Math.round(v) : cardioNum(v); }
  // A logged set as text in the current units. On lb (and miles) this is the
  // text it was stored with, unchanged.
  function showSet(set, ex) {
    if (!set) return '';
    if (set.cardio) {
      if (distOf(ex).f === 1) return set.display;
      return cardioDisplay(ex, set.cardio, true);
    }
    return isKg() || angleOf(set) ? readSet(set).label : set.display;
  }

  function pairDisplay(entered, reps) {
    return `2\u00d7${fmtLoad(entered)} \u00d7 ${reps}`;
  }

  function updatePairTotal() {
    numberGiven('weight-input');
    const out = document.getElementById('load-total');
    const input = document.getElementById('weight-input');
    if (!out || !input) return;
    const v = parseFloat(input.value) || 0;
    const unit = wUnit();
    out.innerHTML = `\u00d7 2 = <b>${fmtLoad(v * 2)}</b> ${unit} total`;
  }

  // One pass over stored data for the paired moves, run at boot and after a
  // restore or import. Every paired set and record gets perHand: true and the
  // "2x45 x 10" display. Unmarked data is per hand already (the app always
  // asked for one hand), except on a copy whose config.js lists the moves
  // its owner logged as both hands combined (halveDumbbellHistory). There,
  // unmarked values are halved once. The marker makes it run once per set,
  // so an old backup imported later gets fixed the same way and nothing is
  // ever halved twice.
  function migratePerHand() {
    const cfg = (typeof FORGE_CONFIG !== 'undefined' && FORGE_CONFIG.halveDumbbellHistory) || null;
    const halves = id => cfg === true || (Array.isArray(cfg) && cfg.indexOf(id) !== -1);
    const half = v => Math.round(v * 5) / 10;
    let halved = 0;

    const fixSets = (exLog) => {
      if (!exLog || !PAIRED_IDS.has(exLog.id) || !Array.isArray(exLog.sets)) return false;
      let changed = false;
      exLog.sets.forEach(set => {
        if (!set || set.perHand) return;
        if (halves(exLog.id)) {
          if (typeof set.weight === 'number') set.weight = half(set.weight);
          if (typeof set.entered === 'number') set.entered = half(set.entered);
          halved++;
        }
        const shown = typeof set.entered === 'number' ? set.entered : set.weight;
        set.display = pairDisplay(shown || 0, set.repsDisplay !== undefined ? set.repsDisplay : set.reps);
        set.perHand = true;
        changed = true;
      });
      return changed;
    };

    const logs = Store.getLogs();
    let logsChanged = false;
    Object.values(logs).forEach(list => (list || []).forEach(entry => {
      (entry.exercises || []).forEach(exLog => { if (fixSets(exLog)) logsChanged = true; });
    }));
    if (logsChanged) Store.saveLogs(logs);

    const active = Store.getActiveWorkout();
    if (active && active.activeWorkoutLog && Array.isArray(active.activeWorkoutLog.exercises)) {
      let activeChanged = false;
      active.activeWorkoutLog.exercises.forEach(exLog => { if (fixSets(exLog)) activeChanged = true; });
      if (activeChanged) Store.saveActiveWorkout(active);
    }

    const prs = Store.getPRs();
    let prsChanged = false;
    Object.keys(prs).forEach(id => {
      const pr = prs[id];
      if (!PAIRED_IDS.has(id) || !pr || pr.perHand || pr.weight === undefined) return;
      if (halves(id)) {
        pr.weight = half(pr.weight);
        if (typeof pr.entered === 'number') pr.entered = half(pr.entered);
        pr.e1rm = e1rmOf(pr.weight, pr.reps || 0);
        halved++;
      }
      pr.perHand = true;
      prsChanged = true;
    });
    if (prsChanged) Store.savePRs(prs);

    if (halved) state.pairFixed = (state.pairFixed || 0) + halved;
    return halved;
  }

  // Converts a stored set back into the number you actually typed.
  // BW+/BW- sets store TOTAL load (bodyweight +/- the added amount), but the
  // input box expects only the added amount. Without this, set 2 prefills with
  // the total and the number snowballs on every set after it.
  function enteredOf(set, ex) {
    if (!set || set.weight === undefined || set.weight === null) return '';
    if (typeof set.entered === 'number') return set.entered;
    if (ex.weightMode === 'bw-plus') return Math.max(0, set.weight - state.bodyWeight);
    if (ex.weightMode === 'bw-minus') return Math.max(0, state.bodyWeight - set.weight);
    return set.weight;
  }

  // Sets in play for a move today: the program's number plus any added with
  // Add a set (v0.39). The extra count lives on the move's entry in the active
  // log as `moreSets`; the sets themselves are saved in `sets` like any other.
  // Only the latest MAX_SET_TILES show, so a long run of extras never squeezes
  // the row.
  const MAX_SET_TILES = 4;
  // v0.55: "One less set today" on the suggest-down pop-up sets fewerSets.
  function slotCount(ex, log) { return Math.max(1, ex.sets + ((log && log.moreSets) || 0) - ((log && log.fewerSets) || 0)); }

  function renderExercise(el) {
    const day = activeDay();
    const workout = FORGE_DATA.workouts[day.id];
    const plan = activeExercises();
    const ex = plan[state.currentExerciseIndex];
    const log = state.activeWorkoutLog.exercises[state.currentExerciseIndex];
    const typeClass = toneClass(day);
    const totalExercises = plan.length;
    if (isCardio(ex)) { renderCardio(el, ex, log, day, typeClass, plan); return; }

    // Get previous data for this exercise
    const prevData = getPreviousExerciseData(ex.id, day.id);
    const prData = getPR(ex.id, prModeOf(ex));
    // One history across every workout day (v0.29), the same one the history sheet reads.
    const trendData = historyTrend(ex.id);

    // Determine number of sets (for 'to failure' exercises, use the defined sets count)
    const numSets = slotCount(ex, log);
    const currentSet = state.currentSetIndex;
    // An extra slot that is open and empty can be cancelled (v0.39)
    const openExtra = (log.moreSets || 0) > 0 && log.sets.length >= numSets - log.moreSets && log.sets.length < numSets;

    // Build set indicators (the latest MAX_SET_TILES, v0.39)
    let setIndicators = '';
    for (let s = Math.max(0, numSets - MAX_SET_TILES); s < numSets; s++) {
      const loggedSet = log.sets[s];
      let cls = 'set-indicator';
      if (loggedSet) cls += ' done';
      else if (s === currentSet) cls += ' current';
      else cls += ' upcoming';

      const isEditing = state.editingSetIndex === s;
      setIndicators += `
        <div class="${cls}${isEditing ? ' editing' : ''}" ${loggedSet ? `onclick="FORGE.editSet(${s})" style="cursor:pointer;"` : ''}>
          <div class="si-label">${loggedSet ? (isEditing ? `Set ${s+1} ✎` : `Set ${s+1} ✓`) : s === currentSet ? `Set ${s+1} · now` : `Set ${s+1}`}</div>
          <div class="si-data">${loggedSet ? `${showSet(loggedSet, ex)}` : '—'}</div>
        </div>
      `;
    }

    // Progress ticks, one per exercise in today's plan
    const ticks = plan.map((p, i) => {
      const done = state.activeWorkoutLog.exercises[i] && state.activeWorkoutLog.exercises[i].completed;
      return `<span class="${done ? 'done' : i === state.currentExerciseIndex ? 'current' : ''}"></span>`;
    }).join('');

    // Weight input based on mode
    const isBW = ex.weightMode === 'bw';
    const isBWPlus = ex.weightMode === 'bw-plus';
    const isBWMinus = ex.weightMode === 'bw-minus';
    // First set's prefill from last session: the number typed then (assist or
    // added), not total load minus today's bodyweight, so a lighter you still
    // opens on BW-60. Falls back to the old math when the toggle has changed.
    const prevEnteredOf = (p) => (p.add !== null && ((isBWMinus && p.add < 0) || (isBWPlus && p.add >= 0)))
      ? Math.abs(p.add) : enteredOf({ weight: p.weight }, ex);
    const editingSet = state.editingSetIndex !== null ? log.sets[state.editingSetIndex] : null;
    // v0.52: today's plan for this move (progressionPlan), shown on the first set.
    const prog = progressionPlan(ex, day.id);
    const firstSet = !editingSet && log.sets.length === 0;
    // v0.55: what the lifter chose on a coaching pop-up. taken = the step up
    // or deload they accepted for the first set; eased = the suggest-down
    // choice after it (lighter for set 2, or fewer reps on every set left).
    const taken = prog && log.coach && log.coach.take ? log.coach : null;
    const eased = log.coachDown && log.coachDown.take ? log.coachDown : null;
    const easedW = eased && eased.w !== null && eased.w !== undefined && log.sets.length === (eased.at || 1) && !editingSet;
    const addedMove = isAddedMove(ex);
    const lastWeight = editingSet
      ? enteredOf(editingSet, ex)
      : easedW && !addedMove ? eased.w
      : (log.sets.length > 0
          ? enteredOf(log.sets[log.sets.length - 1], ex)
          : taken && !addedMove ? taken.w
          : (prog && prog.weight !== null ? prog.weight : prevData ? prevEnteredOf(prevData) : ''));
    const unit = wUnit();
    const draft = takeDraft();
    let lastShown = draft && draft.w !== null ? Math.round(shownW(draft.w) * 10) / 10
      : typeof lastWeight === 'number' ? shownW(lastWeight) : lastWeight;
    state.carried = draft && draft.w !== null ? { 'weight-input': { shown: lastShown, v: draft.w } } : {};
    // Every prefilled weight (the plan, the set before, the set being edited)
    // keeps its exact stored number behind a rounded kg box, as v0.47 does for
    // drafts, so set 2 saves 185, not 184.97.
    if (!(draft && draft.w !== null) && typeof lastWeight === 'number' && typeof lastShown === 'number') {
      lastShown = Math.round(lastShown * 10) / 10;
      state.carried = { 'weight-input': { shown: lastShown, v: lastWeight } };
    }
    const paired = isPaired(ex);
    // Bodyweight moves (v0.49): one signed number, not the BW/BW+/BW-/Free toggle.
    const bwMove = isBwMove(ex);
    let bwT = null;
    if (bwMove) {
      if (draft && draft.bw) {
        state.bw = Object.assign({}, draft.bw);
      } else {
        // v0.55: dips and pull-ups open on last time's working weight, or the
        // weight a coaching pop-up's accepted choice names.
        const signedStart = v => ({ mag: Math.abs(v), sign: Math.sign(v), pending: false });
        const start = editingSet ? bwStartOf(editingSet)
          : easedW && addedMove ? signedStart(eased.w)
          : log.sets.length > 0 ? bwStartOf(log.sets[log.sets.length - 1])
          : taken && addedMove ? signedStart(taken.w)
          : prog && prog.signed !== null ? signedStart(prog.signed)
          : prevData && prevData.add !== null ? signedStart(prevData.add)
          : { mag: 0, sign: 0, pending: false };
        state.bw = { sign: start.sign, pending: start.pending };
        lastShown = start.mag > 0 ? Math.round(shownW(start.mag) * 10) / 10 : 0;
        // The exact stored number behind a rounded kg box (as v0.47 does for drafts).
        state.carried = start.mag > 0 ? { 'weight-input': { shown: lastShown, v: start.mag } } : {};
      }
      if (!(parseFloat(lastShown) > 0)) { state.bw.sign = 0; state.bw.pending = false; }
      bwT = bwTexts(state.bw, lastShown);
    }
    // v0.57.2: the Incline switch opens on the set being edited, else this
    // session's last set, else how last time went (an incline-only session).
    let ang = '';
    if (inclineOk(ex)) {
      const key = inclineKey(ex, log);
      if (!state.angle || state.angle.at !== key) {
        state.angle = { at: key, v: editingSet ? angleOf(editingSet)
          : log.sets.length ? angleOf(log.sets[log.sets.length - 1])
          : (prog && prog.angle) || (prevData && prevData.angle) || '' };
      }
      ang = state.angle.v;
    }
    const loadLabel = isBWPlus ? `Added · ${unit}` : isBWMinus ? `Assist · ${unit}` : paired ? `Per hand · ${unit}` : `Load · ${unit}`;

    // Build rep options (or seconds for time-tracked exercises)
    const isTimeMode = ex.trackMode === 'time';
    // A carry (v0.48) logs weight and time: the weight box plus the stopwatch.
    const isCarry = !!ex.timed && !isTimeMode;
    // Every new set opens on the program's rep target (v0.36), so a short set
    // doesn't hide what you were aiming for. "To failure" and "max" moves have
    // no target, so they carry the last set's count instead.
    const hasRepTarget = /\d/.test(String(ex.reps));
    const lastReps = log.sets.length > 0 ? parseInt(log.sets[log.sets.length - 1].reps) : 0;
    const repsValue = isTimeMode ? 0
      : draft && draft.reps !== null ? draft.reps
      : editingSet ? (parseInt(editingSet.reps) || 0)
      : (!hasRepTarget && lastReps) ? lastReps
      : eased && eased.reps ? eased.reps
      : taken ? taken.reps
      : prog ? prog.reps
      : getDefaultReps(ex.reps);
    const holdSeconds = isTimeMode ? (draft && draft.secs !== null ? draft.secs : editingSet ? editingSet.reps : (log.sets.length > 0 ? log.sets[log.sets.length - 1].reps : 30)) : 0;
    const lastSeconds = isCarry ? carrySeconds(ex, log, editingSet, draft, prevSecs(ex.id, day.id)) : holdSeconds;
    const allSetsDone = currentSet >= numSets;
    // Stopwatch and seconds box: dead hangs and planks alone, carries under the weight.
    const timeRows = `
            <div class="stopwatch-widget ${state.stopwatchRunning ? 'running' : ''}" onclick="FORGE.toggleStopwatch()" id="stopwatch-widget" role="button" aria-label="Start or stop the stopwatch">
              <i class="ti ti-${state.stopwatchRunning ? 'player-stop' : 'player-play'} stopwatch-icon"></i>
              <span class="stopwatch-time" id="stopwatch-display">${state.stopwatchRunning ? formatTime(state.stopwatchElapsed) : 'Tap to time'}</span>
            </div>
            <div class="reps-row">
              <button class="reps-adj" onclick="FORGE.adjSeconds(-5)" aria-label="Minus 5 seconds">−5</button>
              <label class="load-label" for="seconds-input">Seconds</label>
              <input type="number" class="reps-input" id="seconds-input" value="${lastSeconds}" inputmode="numeric" enterkeyhint="done" placeholder="0">
              <button class="reps-adj" onclick="FORGE.adjSeconds(5)" aria-label="Plus 5 seconds">+5</button>
            </div>
            <div class="load-need reps-need" id="reps-need" aria-live="polite" hidden></div>
`;

    // Trend reads the shared history; once a move has any logged session the
    // card is a button that opens its history sheet (v0.29).
    const trendCell = (tr) => {
      const t = tr.t;
      const inner = `
          <div class="stat-label">Trend${tr.has ? ' <i class="ti ti-chevron-right"></i>' : ''}</div>
          <div class="stat-value ${t ? (t.direction === 'up' ? 'trend-up' : t.direction === 'down' ? 'trend-down' : '') : ''}">${t ? t.value : '—'}</div>
          <div class="stat-detail">${t ? t.detail : (tr.has ? 'Need 2+ sessions' : 'No data')}</div>`;
      return tr.has
        ? `<button class="stat-card stat-tap" onclick="FORGE.openHistory('${ex.id}')" aria-label="Trend. Open ${ex.name} history">${inner}</button>`
        : `<div class="stat-card">${inner}</div>`;
    };

    // v0.61.8: the move Finish and Skip really go to, so never a skipped or finished one.
    // Up next and the Finish button's label (v0.61.9) both read it.
    const nextIdx = findNextExercise();
    const nextEx = nextIdx !== -1 && nextIdx !== state.currentExerciseIndex ? plan[nextIdx] : null;
    const running = state.timerRunning;
    const restPct = running && state.timerTotal ? Math.round(100 * state.timerRemaining / state.timerTotal) : 0;

    el.innerHTML = `
      <div class="${typeClass}">
        <div class="exercise-header">
          <button class="back-btn" onclick="FORGE.backToOverview()" aria-label="Back to overview"><i class="ti ti-chevron-left"></i></button>
          <div class="exercise-header-mid">
            <div class="exercise-day-label">${day.name} · ${day.label}</div>
            <div class="exercise-position">Exercise ${state.currentExerciseIndex + 1} of ${totalExercises}</div>
          </div>
          <button class="skip-btn" onclick="FORGE.skipExercise()">Skip <i class="ti ti-arrow-right"></i></button>
        </div>
        <div class="ex-progress">${ticks}</div>
      </div>

      <div class="${typeClass}">
        <h1 class="exercise-name">${ex.name}</h1>
        <div class="exercise-params">${ex.sets} sets · ${repsText(ex.reps)}${ex.rpe !== '-' ? ` · RPE ${ex.rpe}` : ''} · Rest ${restLabelOf(ex)}</div>
      </div>

      <div class="exercise-actions">
        <button class="action-btn" onclick="FORGE.showInfo()">
          <i class="ti ti-info-circle"></i> Tips
        </button>
        <button class="action-btn" onclick="window.open('${ex.video}', '_blank')">
          <i class="ti ti-player-play"></i> Demo
        </button>
        ${!isBW && !bwMove && !isTimeMode && !ex.kb ? `
        <button class="action-btn" onclick="FORGE.openPlateCalc()">
          <i class="ti ti-barbell"></i> Plates
        </button>` : ''}
      </div>

      <div class="stats-row ${typeClass}">
        ${isTimeMode ? `
        <div class="stat-card">
          <div class="stat-label">Last time</div>
          <div class="stat-value">${(() => { const td = getTimePreviousData(ex.id, day.id); return td ? td.display : '—'; })()}</div>
          <div class="stat-detail">${(() => { const td = getTimePreviousData(ex.id, day.id); return td ? td.detail : 'No data'; })()}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Best time</div>
          <div class="stat-value pr">${(() => { const tp = getTimePR(ex.id); return tp ? tp.display : '—'; })()}</div>
          <div class="stat-detail">${(() => { const tp = getTimePR(ex.id); return tp ? tp.detail : 'No data'; })()}</div>
        </div>
        ${trendCell(trendData)}
        ` : `
        <div class="stat-card">
          <div class="stat-label">Last time</div>
          <div class="stat-value">${prevData ? (prevData.label || (paired ? '2\u00d7' + fmtLoad(shownW(prevData.weight)) : shownW(prevData.weight)) + ' ' + unit) : '—'}</div>
          <div class="stat-detail">${prevData ? prevData.detail : 'No data'}</div>
          ${prevData && prevData.drop ? `<div class="stat-detail stat-drop" id="last-drop">${prevData.drop}</div>` : ''}
          ${prevData && prevData.inclineNote ? `<div class="stat-detail stat-drop" id="last-incline">${prevData.inclineNote}</div>` : ''}
        </div>
        <div class="stat-card">
          <div class="stat-label">Best set</div>
          <div class="stat-value pr">${prData ? bestSetHtml(prData.display) : '—'}</div>
          <div class="stat-detail">${prData ? prData.detail : 'No data'}</div>
        </div>
        ${trendCell(trendData)}
        `}
      </div>

      ${allSetsDone && state.editingSetIndex === null ? `
        <div class="set-indicators ${typeClass}">${setIndicators}</div>
        <button class="save-set-btn ${typeClass}" onclick="FORGE.finishExercise()">
          ${nextEx ? 'Next exercise' : 'Finish last exercise'} <i class="ti ti-arrow-right"></i>
        </button>
        <button class="skip-btn add-set-btn" onclick="FORGE.addSet()"><i class="ti ti-plus"></i> Add a set</button>
      ` : `
        <div class="load-block ${typeClass}">
          ${prog && prog.note && firstSet ? `<div class="prog-note" id="prog-note">${taken ? (taken.bwReps ? COACH_TEXT.note.repTaken(taken.reps) : taken.kind === 'up' ? COACH_TEXT.note.upTaken(coachW(ex, taken.w), taken.reps, taken.hi) : COACH_TEXT.note.deloadTaken(coachW(ex, taken.w))) : prog.note}</div>` : ''}
          ${isTimeMode ? timeRows : `
            <div class="load-row">
              ${bwMove ? `
                <button class="load-adj" onclick="FORGE.adjWeight(-1)" aria-label="Minus ${wStep()}: less added weight or more assistance">−${wStep()}</button>
                <div class="load-center">
                  <label class="load-label" for="weight-input" id="bw-label">${bwT.label}</label>
                  <input type="number" class="load-input" id="weight-input" value="${lastShown}" inputmode="decimal" enterkeyhint="done" placeholder="0" min="0" oninput="FORGE.bwTyped()">
                  <div class="bw-readout${bwT.need ? ' need' : ''}" id="bw-readout" aria-live="polite">${bwT.readout}</div>
                </div>
                <button class="load-adj" onclick="FORGE.adjWeight(1)" aria-label="Plus ${wStep()}: more added weight or less assistance">+${wStep()}</button>
              ` : isBW ? `
                <span style="width:56px"></span>
                <div class="load-center"><span class="load-label">Bodyweight</span><span class="load-bw">BW</span></div>
                <span style="width:56px"></span>
              ` : `
                <button class="load-adj" onclick="FORGE.adjWeight(-1)" aria-label="Minus ${wStep()}">−${wStep()}</button>
                <div class="load-center">
                  <label class="load-label" for="weight-input">${loadLabel}</label>
                  <input type="number" class="load-input" id="weight-input" value="${lastShown}" inputmode="decimal" enterkeyhint="done" placeholder="0"${paired ? ' oninput="FORGE.updatePairTotal()"' : ''}>
                  ${paired ? `<div class="load-total" id="load-total">\u00d7 2 = <b>${fmtLoad((parseFloat(lastShown) || 0) * 2)}</b> ${unit} total</div>` : ''}
                  <div class="load-need" id="load-need" aria-live="polite" hidden>Enter the weight. No weight? Type 0.</div>
                </div>
                <button class="load-adj" onclick="FORGE.adjWeight(1)" aria-label="Plus ${wStep()}">+${wStep()}</button>
              `}
            </div>
            ${bwMove ? `
            <div class="bw-sign${bwT.need ? ' need' : ''}" id="bw-sign"${bwT.need ? '' : ' hidden'}>
              <button type="button" class="bw-sign-btn" data-s="1" onpointerdown="event.preventDefault(); FORGE.bwPickSign(1)" onclick="FORGE.bwPickSign(1)" aria-label="Added weight">+ Added</button>
              <button type="button" class="bw-sign-btn" data-s="-1" onpointerdown="event.preventDefault(); FORGE.bwPickSign(-1)" onclick="FORGE.bwPickSign(-1)" aria-label="Assistance">\u2212 Assist</button>
            </div>` : ''}
            ${inclineOk(ex) ? `
            <div class="angle-row">
              <div class="angle-pick" id="angle-pick" role="group" aria-label="Push-up angle">${angleButtons(ang)}</div>
              <div class="angle-help" id="angle-help">${angleHelp(ang)}</div>
            </div>` : ''}
            ${isCarry ? timeRows : `
            <div class="reps-row">
              <button class="reps-adj" onclick="FORGE.adjReps(-1)" aria-label="Minus 1 rep">−1</button>
              <label class="load-label" for="reps-input">Reps</label>
              <input type="number" class="reps-input" id="reps-input" value="${repsValue}" inputmode="numeric" enterkeyhint="done" placeholder="0">
              <button class="reps-adj" onclick="FORGE.adjReps(1)" aria-label="Plus 1 rep">+1</button>
            </div>
            <div class="load-need reps-need" id="reps-need" aria-live="polite" hidden></div>
            `}
          `}
        </div>

        <div class="set-indicators ${typeClass}">${setIndicators}</div>

        <div class="rest-timer ${running ? 'active' : ''} ${typeClass}" id="rest-timer">
          <div class="rest-timer-top">
            <span class="rest-timer-label" id="timer-label">${running ? 'Resting' : 'Rest'}</span>
            <span class="rest-timer-display" id="timer-display">${formatTime(running ? state.timerRemaining : restOf(ex))}</span>
            <span class="rest-spacer"></span>
            <button class="rest-extend" id="timer-extend" onclick="FORGE.extendTimer(15)" ${running ? '' : 'hidden'}>+15s</button>
            <button class="rest-timer-badge" id="timer-badge" data-label="Start ${restLabelOf(ex)}" onclick="FORGE.toggleTimer(${restOf(ex)})">${running ? 'Stop' : 'Start ' + restLabelOf(ex)}</button>
          </div>
          <div class="rest-bar"><div class="rest-bar-fill" id="timer-bar" style="width:${restPct}%"></div></div>
        </div>

        ${nextEx && state.editingSetIndex === null ? `
          <div class="up-next-preview">
            <span class="up-next-label">Up next ›</span>
            <span class="up-next-name">${nextEx.name}${nextEx.isFinisher ? ' 🔥' : ''}</span>
            <span class="up-next-detail">${isCardio(nextEx) ? 'Cardio' : `${nextEx.sets}×${shortReps(nextEx.reps)} · ${shortRest(restLabelOf(nextEx))}`}</span>
          </div>
        ` : ''}

        <button class="save-set-btn ${typeClass}" onclick="${state.editingSetIndex !== null ? 'FORGE.updateSet()' : 'FORGE.saveSet()'}">
          ${state.editingSetIndex !== null ? 'Update set' : 'Save set'}
          <span class="save-sub">${state.editingSetIndex !== null ? `SET ${state.editingSetIndex + 1}` : `${currentSet + 1} / ${numSets}`}</span>
        </button>
        ${state.editingSetIndex !== null ? `<div class="edit-row"><button class="skip-btn" onclick="FORGE.cancelEdit()">Cancel edit</button><button class="skip-btn delete-set-btn" id="delete-set" onclick="FORGE.deleteSet()"><i class="ti ti-trash"></i> Delete set</button></div>` : ''}
        ${openExtra && state.editingSetIndex === null ? `<button class="skip-btn add-set-btn" onclick="FORGE.cancelExtraSet()">Cancel extra set</button>` : ''}
      `}
    `;
    // v0.55: a step up or a deload to offer, once per move per workout, before the first set.
    if (firstSet && prog && !log.coach && (prog.up || prog.deload) && !allSetsDone && !saidNo(ex, prog)) showCoach(ex, prog);
  }

  // ===== COACHING POP-UPS (v0.55) =====
  // FORGE suggests and the lifter chooses (Jonny, Dec 19). Nothing changes a
  // number unless its button is tapped. Each pop-up shows once per move per
  // workout: the choice is kept on the move's entry in the active log (coach
  // for the first-set offer, coachDown for the one after set 1) and dropped
  // when the workout is saved. The words are in js/coach-text.js.
  function coachOverlay(id, html) {
    if (document.getElementById(id)) return null;   // already up
    const el = document.createElement('div');
    el.className = 'release-overlay coach-overlay';
    el.id = id;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', id + '-title');
    el.innerHTML = `<div class="release-card coach-card">${html}</div>`;
    document.body.appendChild(el);
    return el;
  }
  function closeCoach(id) {
    const el = document.getElementById(id);
    if (el) el.remove();
  }

  // ===== FORGE'S OWN QUESTION (v0.61.6) =====
  // Never the browser's confirm(). The browser inside another app (a mail app,
  // say) can block it, and a blocked confirm() answers No at once: End did
  // nothing at all for a tester who opened FORGE from an email.
  // askFirst() returns right away and yes() runs only when its button is tapped.
  // Cancel, Escape, Android's Back and a question that is replaced all mean No.
  // q: { title, body, ok, cancel, yes, no }. The words are put in as plain text,
  // since a day or set name can come out of a backup file.
  const ASK_WAIT_MS = 350;   // the second half of a double tap answers nothing
  let asking = null;
  // v0.61.8: a message with one button, in place of the browser's alert(), which
  // the same browsers block: "couldn't save this workout" showed nothing at all.
  // Unlike alert() it doesn't hold up the code after it, so whatever has to wait
  // until it's read goes in then. A message is never dropped: one that comes
  // while something else is up shows once that is answered.
  const toTell = [];
  function tell(title, body, then) {
    if (asking) { toTell.push([title, body, then]); return; }
    const done = then || (() => {});
    askFirst({ title: title, body: body, ok: 'OK', only: true, yes: done, no: done });
  }
  function askFirst(q) {
    if (asking && document.getElementById('ask-overlay')) return;
    const from = document.activeElement;
    const el = coachOverlay('ask-overlay', `
      <h2 class="release-title" id="ask-overlay-title"></h2>
      <p class="ask-body" id="ask-body"></p>
      <button class="release-btn" id="ask-yes" onclick="FORGE.askAnswer(true)" disabled><span></span> <i class="ti ti-check"></i></button>
      <button class="action-btn quiz-own" id="ask-no" onclick="FORGE.askAnswer(false)" disabled></button>`);
    if (!el) return;
    const part = sel => el.querySelector(sel);
    part('#ask-overlay-title').textContent = q.title;
    part('#ask-body').textContent = q.body || '';
    part('#ask-body').hidden = !q.body;
    part('#ask-yes span').textContent = q.ok;
    if (q.only) { part('#ask-no').remove(); el.setAttribute('role', 'alertdialog'); }
    else part('#ask-no').textContent = q.cancel || 'Cancel';
    el.setAttribute('aria-describedby', 'ask-body');
    asking = { q: q, from: from, watch: null, stale: false };
    setTimeout(() => el.querySelectorAll('button').forEach(b => { b.disabled = false; }), ASK_WAIT_MS);
    el.addEventListener('keydown', e => { if (e.key === 'Escape') askAnswer(false); });
    el.tabIndex = -1;
    el.focus({ preventScroll: true });   // read out, and the phone keyboard goes away
    try {
      if (window.CloseWatcher) {
        asking.watch = new CloseWatcher();   // Back on Android means No, as it did on the browser's own
        asking.watch.onclose = () => askAnswer(false);
      }
    } catch (e) {}
  }
  function askAnswer(yes) {
    if (!asking) return;
    const { q, from, watch, stale } = asking;
    asking = null;
    closeCoach('ask-overlay');   // first, so nothing below can leave it stuck on screen
    try { if (watch) { watch.onclose = null; watch.destroy(); } } catch (e) {}
    if (from && from.isConnected && from.matches('button')) from.focus({ preventScroll: true });
    try {
      if (yes === true) q.yes();
      else if (q.no) q.no();
    } finally {
      if (!asking && toTell.length) tell(...toTell.shift());
      if (stale) maybeShowWelcome();   // a workout left open asks now (askStale)
    }
  }

  // The boxed "why" line every pop-up carries.
  function coachWhy(text) {
    return `<div class="coach-why"><span class="coach-why-k">Why</span>${text}</div>`;
  }

  // Before the first set: a 2-for-2 step up, or a stall deload.
  function showCoach(ex, prog) {
    const kind = prog.up ? 'up' : 'deload';
    const s = prog.up || prog.deload;
    const from = coachW(ex, prog.work), to = coachW(ex, s.to);
    state.coachOffer = { kind: kind, ex: state.currentExerciseIndex, id: ex.id, w: s.to, reps: s.reps, hi: s.hi, bwReps: !!s.bwReps };
    let body;
    if (kind === 'up') {
      const T = COACH_TEXT.up;
      let note = '';
      if (isBarbell(ex)) {
        const per = (Math.round(shownW(s.to) * 100) / 100 - PLATE_SETS[wUnit()].bar) / 2;
        if (per > 0) note = T.barNote(to, String(Math.round(per * 100) / 100), wUnit());
      }
      body = s.bwStrength ? `
      <div class="release-tag">${T.tag}</div>
      <h2 class="release-title" id="coach-overlay-title">${T.title}</h2>
      <p class="quiz-sub coach-body">${s.topSet ? T.bodyTopStrength(s.hi) : T.bodyStrength(s.hi)}</p>
      ${coachWhy(T.why)}
      <p class="coach-note" id="coach-note">${T.noteStrength}</p>
      <button class="release-btn" id="coach-yes" onclick="FORGE.coachAnswer(true)">${T.yesStrength(`${fmtLoad(shownW(s.to))} ${wUnit()}`)} <i class="ti ti-check"></i></button>
      <button class="action-btn quiz-own" id="coach-no" onclick="FORGE.coachAnswer(false)">${T.noStrength}</button>` : s.bwReps ? `
      <div class="release-tag">${T.tag}</div>
      <h2 class="release-title" id="coach-overlay-title">${T.titleBw}</h2>
      <p class="quiz-sub coach-body">${s.topSet ? T.bodyTop(s.hi, from) : T.bodyBw(s.hi)}</p>
      ${coachWhy(T.why)}
      <button class="release-btn" id="coach-yes" onclick="FORGE.coachAnswer(true)">${T.yesBw(s.reps)} <i class="ti ti-check"></i></button>
      <button class="action-btn quiz-own" id="coach-no" onclick="FORGE.coachAnswer(false)">${T.noBw(s.hi)}</button>` : `
      <div class="release-tag">${T.tag}</div>
      <h2 class="release-title" id="coach-overlay-title">${T.title}</h2>
      <p class="quiz-sub coach-body">${s.topSet ? T.bodyTop(s.hi, from) : s.hi > s.lo ? T.bodyRange(s.hi, from) : T.body(s.hi, from)}</p>
      ${coachWhy(T.why)}
      ${note ? `<p class="coach-note" id="coach-note">${note}</p>` : ''}
      <button class="release-btn" id="coach-yes" onclick="FORGE.coachAnswer(true)">${T.yes(to)} <i class="ti ti-check"></i></button>
      <button class="action-btn quiz-own" id="coach-no" onclick="FORGE.coachAnswer(false)">${T.no(from)}</button>`;
    } else {
      const T = COACH_TEXT.deload;
      body = `
      <div class="release-tag">${T.tag}</div>
      <h2 class="release-title" id="coach-overlay-title">${T.title}</h2>
      <p class="quiz-sub coach-body">${T.body(from)}</p>
      ${coachWhy(T.why(from))}
      <p class="coach-note" id="coach-note">${T.note}</p>
      <button class="release-btn" id="coach-yes" onclick="FORGE.coachAnswer(true)">${T.yes(to)} <i class="ti ti-check"></i></button>
      <button class="action-btn quiz-own" id="coach-no" onclick="FORGE.coachAnswer(false)">${T.no(from)}</button>`;
    }
    coachOverlay('coach-overlay', body);
  }

  // v0.61.1: a No sticks. It is kept per move with the weight that was offered
  // (forge_coachNo), and the same offer stays away for the next
  // PROGRESSION.noSessions workouts of that move. Another weight is a new offer.
  function saidNo(ex, prog) {
    const kind = prog.up ? 'up' : 'deload', s = prog.up || prog.deload;
    const no = (Store.get('coachNo') || {})[ex.id];
    if (!no || no.kind !== kind || Math.abs(no.w - s.to) >= 0.25 || (s.bwReps && no.reps !== s.reps)) return false;
    // The workout the No was given in is the first one logged after it.
    return moveSessions(ex.id).filter(x => x.at > no.at).length <= PROGRESSION.noSessions;
  }
  function keepNo(o, take) {
    const all = Store.get('coachNo') || {};
    if (take) delete all[o.id];
    else all[o.id] = { kind: o.kind, w: o.w, reps: o.reps, at: Date.now() };
    Store.set('coachNo', all);
  }

  function coachAnswer(take) {
    const o = state.coachOffer;
    closeCoach('coach-overlay');
    state.coachOffer = null;
    if (!o || !state.workoutActive || !state.activeWorkoutLog) return;
    const log = state.activeWorkoutLog.exercises[o.ex];
    if (!log || log.id !== o.id) return;
    keepNo(o, take);
    log.coach = { kind: o.kind, take: !!take, w: o.w, reps: o.reps, hi: o.hi, bwReps: o.bwReps };
    if (state.workoutPhase === 'exercise' && state.currentExerciseIndex === o.ex) renderExercise(document.getElementById('main-content'));
    persistWorkoutState();
  }

  // After the first set (rule 5): its reps came in under the plan, at the
  // planned weight or lighter. A heavier set that missed is the lifter's call,
  // so it gets nothing. Offers (approved copy): one loadable step lighter at
  // the same reps (not below body weight on dips and pull-ups; none on other
  // bodyweight moves), one more rep than that set got (at least the bottom of
  // the range, and only when that is under the plan), one less set (only from
  // 3 sets up), or keep the plan.
  function coachAfterFirstSet(ex, log, dayId) {
    if (!log || !log.sets.length || log.coachDown) return;
    const prog = progressionPlan(ex, dayId);
    if (!prog) return;
    const taken = log.coach && log.coach.take ? log.coach : null;
    const added = isAddedMove(ex);
    const bwOnly = !added && (ex.weightMode === 'bw' || isBwMove(ex));
    let wantReps = taken ? taken.reps : prog.reps;
    const wantW = bwOnly ? null : taken ? taken.w : added ? prog.signed : prog.weight;
    // v0.55.1: the check is on the first working set. Warm-ups before it
    // (warmUpLighter) don't count, so a light set then a short set at the
    // planned weight still asks; once a working set has passed, nothing does.
    const loadOf = x => bwOnly ? 0 : added ? signedLoadOf(x) : (Number(enteredOf(x, ex)) || 0);
    // v0.60: with a usual back-off weight, later sets that stay at the top
    // weight are checked too, and every set against the bottom of the range:
    // the back-off is offered only once the target reps are missed.
    const later = wantW !== null && log.sets.slice(0, -1).some(x => !warmUpLighter(ex, loadOf(x), wantW, added));
    if (later && prog.backOff === null) return;
    if (wantW === null && log.sets.length !== 1) return;
    const set = log.sets[log.sets.length - 1];
    // v0.57.2: an incline or decline set is only weighed against a plan on the same angle.
    if (angleOf(set) !== (prog.angle || '')) return;
    const got = parseInt(set.reps) || 0;
    if (prog.backOff !== null) wantReps = Math.min(wantReps, (repRange(ex.reps) || { lo: 1 }).lo);
    if (!(got > 0) || !(wantReps > 0) || got >= wantReps) return;
    const gotW = loadOf(set);
    if (wantW !== null && gotW > wantW + 0.25) return;
    // v0.55.1 (Jonny, Dec 20): a first set a full loadable step or more under
    // the plan is a warm-up, or the lifter already eased in. Only a set at the
    // planned weight that falls short asks.
    if (wantW !== null && warmUpLighter(ex, gotW, wantW, added)) return;
    const total = slotCount(ex, log);
    if (total - log.sets.length < 1) return;
    const range = repRange(ex.reps) || { lo: 1, hi: wantReps };
    const shownGot = Math.round(shownW(gotW) * 10) / 10;
    let lighter = null;
    if (added) { if (gotW > 0.01) lighter = Math.max(0, signedDown(shownGot)); }
    else if (!bwOnly && gotW > 0) lighter = loadDown(ex, shownGot);
    // v0.60: their own back-off weight beats one step down, assist included.
    let toW = lighter !== null ? storedW(lighter) : null;
    if (prog.backOff !== null && warmUpLighter(ex, prog.backOff, gotW, added)) toW = prog.backOff;
    const aim = Math.max(got + 1, range.lo);
    if (toW === null && !(aim < wantReps) && total < 3) return;   // nothing to offer (v0.55, Neon review)
    const T = COACH_TEXT.down;
    const showW = !bwOnly && !(added && Math.abs(gotW) < 0.01) ? coachW(ex, gotW) : null;
    const kind = isBarbell(ex) ? 'bar' : isPaired(ex) || ((MOVES[ex.id] || {}).equip || []).indexOf('dumbbell') >= 0 ? 'dumbbells' : added ? (toW !== null && toW < -0.01 ? 'assist' : 'added') : 'other';
    state.coachDownOffer = { ex: state.currentExerciseIndex, id: ex.id, w: toW, reps: aim, at: log.sets.length };
    const opt = (choice, label, sub) => `<button class="quiz-opt" id="coach-down-${choice}" onclick="FORGE.coachDownAnswer('${choice}')"><span class="quiz-opt-label">${label}</span><span class="quiz-opt-sub">${sub}</span></button>`;
    coachOverlay('coach-down-overlay', `
      <div class="release-tag">${later ? T.tagLater(log.sets.length) : T.tag}</div>
      <h2 class="release-title" id="coach-down-overlay-title">${T.title}</h2>
      <p class="quiz-sub coach-body">${showW ? T.body(got, wantReps, showW) : T.bodyBw(got, wantReps)}</p>
      <div class="quiz-opts">
        ${toW !== null ? opt('lighter', T.lighter(coachW(ex, toW)), T.lighterSub(wantReps, kind)) : ''}
        ${aim < wantReps ? opt('reps', T.fewerReps(aim), T.fewerRepsSub(showW)) : ''}
        ${total >= 3 ? opt('sets', T.fewerSets(total - 1, total), T.fewerSetsSub) : ''}
      </div>
      ${coachWhy(T.why)}
      <button class="action-btn quiz-own" id="coach-down-keep" onclick="FORGE.coachDownAnswer('keep')">${T.keep(showW, wantReps)}</button>`);
  }

  // Lighter than planned by at least one loadable step (10 lb on a barbell
  // with 5 lb plates, 5 lb on dumbbells and added weight), in lb.
  function warmUpLighter(ex, gotLb, wantLb, added) {
    const step = added ? addStep() : loadGrid(ex).step;
    return shownW(wantLb) - shownW(gotLb) >= step - 0.05;
  }

  function coachDownAnswer(choice) {
    const o = state.coachDownOffer;
    closeCoach('coach-down-overlay');
    state.coachDownOffer = null;
    if (!o || !state.workoutActive || !state.activeWorkoutLog) return;
    const log = state.activeWorkoutLog.exercises[o.ex];
    if (!log || log.id !== o.id) return;
    const ok = ['lighter', 'reps', 'sets', 'keep'].indexOf(choice) >= 0 ? choice : 'keep';
    log.coachDown = { choice: ok, take: ok !== 'keep', w: ok === 'lighter' ? o.w : null, reps: ok === 'reps' ? o.reps : null, at: o.at || 1 };
    if (ok === 'sets') log.fewerSets = (log.fewerSets || 0) + 1;
    const ex = activeExercises()[o.ex];
    if (ex && state.currentExerciseIndex === o.ex && state.currentSetIndex >= slotCount(ex, log)) stopTimer();
    if (state.workoutPhase === 'exercise' && state.currentExerciseIndex === o.ex) renderExercise(document.getElementById('main-content'));
    persistWorkoutState();
  }

  // ===== WELCOME BACK (v0.55) =====
  // On opening the app after time away (Jonny, Dec 19: "the welcome back
  // needs to be at the beginning of opening the app"), never inside an
  // exercise. Away means WELCOME_DAYS or more since the last logged workout of
  // any kind (calendar rest marks don't count). Once per gap: the card is
  // keyed to that workout's time. It waits for What's new and the quiz.
  const WELCOME_DAYS = 10;
  function lastWorkoutAt() {
    let best = -Infinity;
    const logs = Store.getLogs();
    Object.keys(logs).forEach(d => [].concat(logs[d] || []).forEach(entry => {
      if (!entry || entry.type === 'rest') return;
      const t = Date.parse(entry.completedAt || entry.date || '');
      if (isFinite(t) && t > best) best = t;
    }));
    return best;
  }
  function maybeShowWelcome() {
    if (state.workoutActive && !document.getElementById('release-overlay')) { askStale(); return; }
    if (state.needsQuiz || state.workoutActive || ['quiz-overlay', 'release-overlay', 'welcome-overlay', 'coach-overlay', 'coach-down-overlay', 'ask-overlay'].some(id => document.getElementById(id))) return;
    const last = lastWorkoutAt();
    if (!isFinite(last) || Date.now() - last < WELCOME_DAYS * 864e5) return;
    const key = new Date(last).toISOString();
    if (Store.get('welcomedFor') === key) return;
    const T = COACH_TEXT.welcome;
    let next = '';
    try {
      const d = nextDay();
      if (d && !state.workoutActive) next = T.next(d.name, minutesFor(FORGE_DATA.workouts[d.id], state.workoutSize));
    } catch (e) { next = ''; }
    const el = coachOverlay('welcome-overlay', `
      <div class="release-tag">${T.tag}</div>
      <h2 class="release-title" id="welcome-overlay-title">${T.title}</h2>
      <p class="quiz-about coach-body">${T.body1}</p>
      <p class="quiz-sub coach-body2">${T.body2}</p>
      ${next ? `<div class="coach-next" id="welcome-next">${next}</div>` : ''}
      <button class="release-btn" id="welcome-go" onclick="FORGE.ackWelcome()">${T.go} <i class="ti ti-arrow-right"></i></button>`);
    if (el) el.dataset.key = key;
  }
  function ackWelcome() {
    const el = document.getElementById('welcome-overlay');
    if (el && el.dataset.key) Store.set('welcomedFor', el.dataset.key);
    if (el) { el.classList.add('closing'); setTimeout(() => el.remove(), REDUCE_MOTION ? 0 : 180); }
  }

  // ===== ADD A SET (v0.39) =====
  // From the "Next exercise" screen: opens one more slot for this move, today
  // only, and starts the rest timer (the last planned set never started one).
  // Any number can be added, one tap each.
  function addSet() {
    const ex = activeExercises()[state.currentExerciseIndex];
    const log = state.activeWorkoutLog && state.activeWorkoutLog.exercises[state.currentExerciseIndex];
    if (!ex || !log || isCardio(ex)) return;
    log.moreSets = (log.moreSets || 0) + 1;
    state.editingSetIndex = null;
    state.currentSetIndex = log.sets.length;
    renderExercise(document.getElementById('main-content'));
    startTimer(restOf(ex));   // after the render, so the timer box exists to update
    persistWorkoutState();
  }

  // Back out of an extra slot that has no set in it yet.
  function cancelExtraSet() {
    const ex = activeExercises()[state.currentExerciseIndex];
    const log = state.activeWorkoutLog && state.activeWorkoutLog.exercises[state.currentExerciseIndex];
    if (!ex || !log || !(log.moreSets > 0) || log.sets.length >= slotCount(ex, log)) return;
    log.moreSets--;
    if (!log.moreSets) delete log.moreSets;
    stopTimer();
    renderExercise(document.getElementById('main-content'));
    persistWorkoutState();
  }

  // ===== SET LOGGING =====
  // v0.61.1: a second tap this soon after a set was saved is the same tap, not
  // another set. Typing or stepping a number in between makes it a new one.
  const SAVE_TAP_MS = 500;
  function sameTap() { return state.savedAt !== null && performance.now() - state.savedAt < SAVE_TAP_MS; }

  // v0.61.1: an empty weight box on a loaded move asks for the weight instead
  // of logging 0. A typed 0 saves, and bodyweight moves never ask.
  // v0.61.3: nor is a weight below 0, or a set with no reps (or no seconds, on
  // holds and carries). Typed 0s still save.
  function needsNumber() {
    const ask = (boxId, askId, bad, text) => {
      const input = document.getElementById(boxId), line = document.getElementById(askId);
      if (!input || !line || !bad(input.value.trim())) return false;
      line.textContent = text(input.value.trim());
      line.hidden = false;
      input.focus();
      return true;
    };
    const none = v => v === '' || !(parseFloat(v) >= 0);
    return ask('weight-input', 'load-need', none, v => v === '' ? 'Enter the weight. No weight? Type 0.' : 'The weight can\u2019t be below 0.')
        || ask('reps-input', 'reps-need', none, () => 'Enter your reps.')
        || ask('seconds-input', 'reps-need', none, () => 'Enter the seconds.');
  }
  function numberGiven(boxId) {
    const line = document.getElementById(boxId === 'weight-input' ? 'load-need' : 'reps-need');
    if (line) line.hidden = true;
  }

  function saveSet() {
    const day = activeDay();
    const ex = activeExercises()[state.currentExerciseIndex];
    const log = state.activeWorkoutLog.exercises[state.currentExerciseIndex];
    if (sameTap()) return;
    if (isCardio(ex)) { saveCardio(ex, log, null); return; }
    if (isBwMove(ex) && !bwCommit(ex)) return;   // a typed number needs + or − first
    if (needsNumber()) return;
    const isBW = ex.weightMode === 'bw';

   let weight, reps, display, entered = null, secs = null;

    if (ex.trackMode === 'time') {
      weight = state.bodyWeight;
      const seconds = parseInt(document.getElementById('seconds-input').value) || 0;
      reps = String(seconds);
      display = `BW · ${seconds}s`;
    } else if (ex.timed) {
      // A carry (v0.48): the weight and how long you walked, no reps.
      entered = typedW();
      weight = entered;
      secs = parseInt(document.getElementById('seconds-input').value) || 0;
      reps = `${secs}s`;
      display = `${isPaired(ex) ? '2\u00d7' : ''}${lbText(entered)} \u00b7 ${secs}s`;
    } else if (isBW) {
      weight = state.bodyWeight;
      reps = document.getElementById('reps-input').value;
      display = `BW × ${reps}`;
    } else {
      entered = typedW();
      reps = document.getElementById('reps-input').value;
      weight = entered;

      if (ex.weightMode === 'bw-plus') {
        display = `BW+${lbText(entered)} × ${reps}`;
        weight = state.bodyWeight + entered;
      } else if (ex.weightMode === 'bw-minus') {
        display = `BW-${lbText(entered)} × ${reps}`;
        weight = Math.max(0, state.bodyWeight - entered);
      } else if (isPaired(ex)) {
        display = pairDisplay(entered, reps);
      } else {
        display = `${lbText(entered)} × ${reps}`;
      }
    }

    const repsNum = secs !== null || reps === 'F' ? 0 : parseInt(reps) || 0;
    const angle = angleNow(ex, log);

    log.sets.push({
      weight: weight,
      entered: entered,
      reps: repsNum,
      repsDisplay: reps,
      display: display,
      timestamp: Date.now(),
      ...(secs !== null ? { secs: secs } : {}),
      ...(isPaired(ex) ? { perHand: true } : {}),
      ...(angle ? { [angle]: true } : {})
    });

    state.savedAt = performance.now();
    state.currentSetIndex++;
    stopTimer();
    stopStopwatch();

    // Auto-start rest timer after saving a set (if not the last set)
    if (state.currentSetIndex < slotCount(ex, log)) {
      startTimer(restOf(ex));
    }

    // Check for PR
    let celebrated = false;
    if (ex.trackMode === 'time') {
      const seconds = parseInt(reps) || 0;
      if (seconds > 0) {
        const isPR = checkAndUpdateTimePR(ex.id, ex.name, seconds);
        if (isPR) { celebrated = true; showPRCelebration(ex, isPR); }
      }
    } else if (secs !== null) {
      if (secs > 0 && weight > 0) {
        const isPR = checkAndUpdatePR(ex.id, ex.name, weight, 0, entered, ex, secs);
        if (isPR) { celebrated = true; showPRCelebration(ex, isPR); }
      }
    } else if (repsNum > 0 && (weight > 0 || ex.weightMode === 'bw') && !angle) {
      const isPR = checkAndUpdatePR(ex.id, ex.name, weight, repsNum, entered, ex);
      if (isPR) { celebrated = true; showPRCelebration(ex, isPR); }
    }

    renderExercise(document.getElementById('main-content'));
    persistWorkoutState();
    // v0.55: suggest-down, after the render. Not over a PR celebration: a
    // record set is no time to suggest easing off (Neon review).
    if (!celebrated) coachAfterFirstSet(ex, log, day.id);
  }

  function editSet(setIndex) {
    const log = state.activeWorkoutLog.exercises[state.currentExerciseIndex];
    if (!log.sets[setIndex]) return;
    state.editingSetIndex = setIndex;
    renderExercise(document.getElementById('main-content'));
  }

  function updateSet() {
    const day = activeDay();
    const ex = activeExercises()[state.currentExerciseIndex];
    const log = state.activeWorkoutLog.exercises[state.currentExerciseIndex];
    const idx = state.editingSetIndex;
    if (idx === null || !log.sets[idx]) { cancelEdit(); return; }   // v0.61.1: never write past the sets that are there
    if (isCardio(ex)) { saveCardio(ex, log, idx); return; }
    if (isBwMove(ex) && !bwCommit(ex)) return;
    if (needsNumber()) return;
    const isBW = ex.weightMode === 'bw';

    let weight, reps, display, entered = null, secs = null;

    if (ex.trackMode === 'time') {
      weight = state.bodyWeight;
      const seconds = parseInt(document.getElementById('seconds-input').value) || 0;
      reps = String(seconds);
      display = `BW · ${seconds}s`;
    } else if (ex.timed) {
      // A carry (v0.48): the weight and how long you walked, no reps.
      entered = typedW();
      weight = entered;
      secs = parseInt(document.getElementById('seconds-input').value) || 0;
      reps = `${secs}s`;
      display = `${isPaired(ex) ? '2\u00d7' : ''}${lbText(entered)} \u00b7 ${secs}s`;
    } else if (isBW) {
      weight = state.bodyWeight;
      reps = document.getElementById('reps-input').value;
      display = `BW × ${reps}`;
    } else {
      entered = typedW();
      reps = document.getElementById('reps-input').value;
      weight = entered;
      if (ex.weightMode === 'bw-plus') {
        display = `BW+${lbText(entered)} × ${reps}`;
        weight = state.bodyWeight + entered;
      } else if (ex.weightMode === 'bw-minus') {
        display = `BW-${lbText(entered)} × ${reps}`;
        weight = Math.max(0, state.bodyWeight - entered);
      } else if (isPaired(ex)) {
        display = pairDisplay(entered, reps);
      } else {
        display = `${lbText(entered)} × ${reps}`;
      }
    }

    const repsNum = secs !== null || reps === 'F' ? 0 : parseInt(reps) || 0;

    const angle = angleNow(ex, log);
    log.sets[idx] = {
      weight: weight,
      entered: entered,
      reps: repsNum,
      repsDisplay: reps,
      display: display,
      timestamp: Date.now(),
      ...(secs !== null ? { secs: secs } : {}),
      ...(isPaired(ex) ? { perHand: true } : {}),
      ...(angle ? { [angle]: true } : {})
    };

    // The record is worked out again from every logged set (v0.34), so fixing
    // a typo takes back the record it set. An edit that beats the old record
    // still gets the celebration.
    const mode = prModeOf(ex);
    const before = recIn(Store.getPRs()[ex.id], mode);
    rebuildRecords([ex.id]);
    const after = recIn(Store.getPRs()[ex.id], mode);
    if (before && after && recBetter(after, before)) showPRCelebration(ex, before);

    state.savedAt = performance.now();   // the button is Save set again under the same finger
    state.editingSetIndex = null;
    renderExercise(document.getElementById('main-content'));
    persistWorkoutState(); // without this, an edited set reverts if the tab is killed
  }

  // v0.61.3: a set logged by mistake, taken out during the workout. Tap the
  // set, then Delete set. The records are worked out again without it, and a
  // finished move that is now short of sets is open again.
  function deleteSet() {
    const ex = activeExercises()[state.currentExerciseIndex];
    const log = state.activeWorkoutLog && state.activeWorkoutLog.exercises[state.currentExerciseIndex];
    const idx = state.editingSetIndex;
    if (!ex || !log || idx === null || !log.sets[idx]) { cancelEdit(); return; }
    const what = isCardio(ex) ? 'this entry' : `set ${idx + 1}`;
    askFirst({
      title: `Delete ${what} (${showSet(log.sets[idx], ex)})?`, ok: 'Delete',
      yes: () => {
        log.sets.splice(idx, 1);
        if (log.sets.length < slotCount(ex, log)) log.completed = false;
        if (!log.sets.length) { delete log.coachDown; delete log.fewerSets; }   // set 1 starts over
        state.editingSetIndex = null;
        state.currentSetIndex = log.sets.length;
        rebuildRecords([ex.id]);
        renderExercise(document.getElementById('main-content'));
        persistWorkoutState();
      }
    });
  }

  function cancelEdit() {
    state.editingSetIndex = null;
    renderExercise(document.getElementById('main-content'));
  }
  
  function finishExercise() {
    const log = state.activeWorkoutLog.exercises[state.currentExerciseIndex];
    log.completed = true;
    stopTimer();
    state.editingSetIndex = null;

    // Move to next incomplete exercise or back to overview
    const nextIndex = findNextExercise();
    if (nextIndex !== -1) {
      state.currentExerciseIndex = nextIndex;
      state.currentSetIndex = state.activeWorkoutLog.exercises[nextIndex].sets.length;
      renderExercise(document.getElementById('main-content'));
    } else {
      state.workoutPhase = 'overview';
      renderWorkoutView();
    }
    persistWorkoutState();
  }

  // The next move still to do: after this one first, then any before it. A
  // skipped move isn't offered again by itself (v0.61.3: two skipped moves used
  // to send you back and forth between them). It stays on the list, open to tap.
  function findNextExercise() {
    const exercises = state.activeWorkoutLog.exercises;
    const open = i => !exercises[i].completed && !state.skippedExercises.includes(i);
    for (let i = state.currentExerciseIndex + 1; i < exercises.length; i++) if (open(i)) return i;
    for (let i = 0; i < exercises.length; i++) if (open(i)) return i;
    return -1;
  }

  // v0.61.3: Complete is offered once every move is finished or skipped, as
  // long as something was logged. One skipped move used to hide it for good.
  function readyToComplete() {
    const exercises = state.activeWorkoutLog.exercises;
    return exercises.some(e => e.sets.length > 0) &&
           exercises.every((e, i) => e.completed || state.skippedExercises.includes(i));
  }

  function skipExercise() {
    if (!state.skippedExercises.includes(state.currentExerciseIndex)) {
      state.skippedExercises.push(state.currentExerciseIndex);
    }
    stopTimer();
    state.editingSetIndex = null;   // v0.61.1: an open edit belongs to this move, never the next
    const nextIndex = findNextExercise();
    if (nextIndex !== -1 && nextIndex !== state.currentExerciseIndex) {
      state.currentExerciseIndex = nextIndex;
      state.currentSetIndex = state.activeWorkoutLog.exercises[nextIndex].sets.length;
      state.workoutPhase = 'exercise';
      renderWorkoutView();
    } else {
      state.workoutPhase = 'overview';
      renderWorkoutView();
    }
    persistWorkoutState();
  }

  function goToExercise(index) {
    state.editingSetIndex = null;
    state.currentExerciseIndex = index;
    state.currentSetIndex = state.activeWorkoutLog.exercises[index].sets.length;
    state.workoutPhase = 'exercise';
    renderWorkoutView();
    persistWorkoutState();
  }

  function goToWarmup() {
    state.editingSetIndex = null;
    state.workoutPhase = 'warmup';
    renderWorkoutView();
    persistWorkoutState();
  }

  function warmupDone() {
    state.editingSetIndex = null;
    state.workoutPhase = 'exercise';
    state.currentExerciseIndex = 0;
    state.currentSetIndex = state.activeWorkoutLog.exercises[0].sets.length;
    renderWorkoutView();
    persistWorkoutState();
  }

  function backToOverview() {
    stopTimer();
    stopStopwatch();
    state.editingSetIndex = null;
    state.workoutPhase = 'overview';
    renderWorkoutView();
    persistWorkoutState();
  }

  // v0.52: save first, and only a save that landed ends the session. Until
  // then the workout stays in progress (and in forge_activeWorkout), so a
  // failed save can't leave the recap holding the only copy. A second tap
  // while the first is being handled, or after it, does nothing.
  // at (v0.61.3): finish it as of then, the last set of a workout left open.
  function completeWorkout(at) {
    if (state.saving || state.workoutPhase === 'complete' || !state.activeWorkoutLog) return;
    if (!at && askStale()) return;
    state.saving = true;
    stopTimer();
    stopStopwatch();
    state.editingSetIndex = null;
    let saved = false;
    try { saved = saveWorkoutToStorage(at); } catch (e) { saved = false; }
    state.saving = false;
    if (!saved) {
      persistWorkoutState();
      tell('FORGE couldn\u2019t save this workout', 'Everything you logged is still here. Free up some space on the phone, then finish the workout again.');
      renderWorkoutView();
      return;
    }
    state.workoutPhase = 'complete';
    persistWorkoutState();
    refreshCycle();
    renderWorkoutView();
  }

  // End goes to the recap too (v0.35), as long as something was logged.
  function endWorkout() {
    if (askStale()) return;
    askFirst({
      title: 'End workout?', body: 'Logged sets will be saved.', ok: 'End workout', cancel: 'Keep going',
      yes: () => {
        if (state.activeWorkoutLog.exercises.some(e => e.sets.length > 0)) {
          completeWorkout();
        } else {
          resetWorkoutState();
          renderTab('home');
        }
      }
    });
  }

  // ===== A WORKOUT LEFT OPEN (v0.61.3) =====
  // Nobody taps Complete every time. One left open overnight used to log about
  // 1,200 minutes, on the day it was found. Coming back STALE_MS or more after
  // the last set asks: finish it at that set's time and date, or keep going.
  // It is never finished without asking. The hours away are kept on the live
  // log as away: [[from, to]] (dropped when it's saved) and don't count as
  // workout time.
  const STALE_MS = 3 * 3600000;
  // When the last set was logged, or 0. A time from before the workout started
  // can't be one of its sets, so it's ignored.
  function lastSetAt() {
    const times = [];
    state.activeWorkoutLog.exercises.forEach(e => e.sets.forEach(x => { if (x && x.timestamp >= Math.max(1, state.workoutStartTime || 0)) times.push(x.timestamp); }));
    return times.length ? Math.max(...times) : 0;
  }
  // Milliseconds from start to end without the hours away.
  function workoutMs(start, end, away) {
    const out = (away || []).reduce((n, [a, b]) => n + Math.max(0, Math.min(b, end) - Math.max(a, start)), 0);
    return Math.max(0, end - start - out);
  }
  // True when the question is up, so whatever was tapped waits for the answer.
  function askStale() {
    const log = state.activeWorkoutLog;
    if (!state.workoutActive || state.workoutPhase === 'complete' || !log) return false;
    if (document.getElementById('stale-overlay')) return true;
    const last = lastSetAt();
    const back = (log.away || []).reduce((n, g) => Math.max(n, g[1]), 0);
    const from = Math.max(last, back, last ? 0 : state.workoutStartTime || 0);
    if (!from || Date.now() - from < STALE_MS) return false;
    if (!last) { cameBack(from); return false; }   // nothing logged yet, so nothing to ask
    if (asking && asking.q.only) { asking.stale = true; return true; }   // v0.61.8: a message is read first, then this asks
    askAnswer(false);   // End left open since then: this question takes its place
    const T = COACH_TEXT.stale;
    const day = dayById(log.dayId);
    const when = new Date(last);
    const time = when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    const days = daysSince(when.toISOString());
    const date = days === 0 ? 'today' : days === 1 ? 'yesterday' : when.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
    coachOverlay('stale-overlay', `
      <div class="release-tag">${T.tag}</div>
      <h2 class="release-title" id="stale-overlay-title">${T.title}</h2>
      <p class="quiz-sub coach-body">${T.body(day ? day.name : 'this workout', date, time)}</p>
      <div class="quiz-opts">
        <button class="quiz-opt" id="stale-finish" onclick="FORGE.finishStale()"><span class="quiz-opt-label">${T.finish(time)}</span><span class="quiz-opt-sub">${T.finishSub(date)}</span></button>
        <button class="quiz-opt" id="stale-keep" onclick="FORGE.keepStale()"><span class="quiz-opt-label">${T.keep}</span><span class="quiz-opt-sub">${T.keepSub}</span></button>
      </div>`);
    return true;
  }
  function cameBack(from) {
    const log = state.activeWorkoutLog;
    log.away = (log.away || []).concat([[from, Date.now()]]);
    persistWorkoutState();
  }
  function finishStale() {
    closeCoach('stale-overlay');
    if (state.workoutActive && state.activeWorkoutLog) completeWorkout(lastSetAt());
  }
  function keepStale() {
    closeCoach('stale-overlay');
    if (!state.workoutActive || !state.activeWorkoutLog) return;
    const back = (state.activeWorkoutLog.away || []).reduce((n, g) => Math.max(n, g[1]), 0);
    cameBack(Math.max(lastSetAt(), back));
  }

  // ===== RECAP (v0.35) =====
  // The FORGED screen is a recap: every move against the last time this same
  // day was run (or the move's last session anywhere, if this day never had
  // it). Power days compare the best set; every other day compares volume, so
  // dropping the weight for more reps doesn't read as going backwards. It is
  // all worked out from the log, so nothing new is stored.
  function recapData(entry) {
    const day = dayById(entry.dayId) || nextDay();
    const curT = Date.parse(entry.completedAt);
    const metric = day.type === 'power' ? 'top' : 'volume';
    const prevSame = [].concat(Store.getLogs()[entry.dayId] || [])
      .filter(e => e && e.completedAt && Date.parse(e.completedAt) < curT)
      .sort((a, b) => Date.parse(a.completedAt) - Date.parse(b.completedAt))
      .pop() || null;

    const rows = [], notDone = [], prRows = [];
    let missed = 0;   // v0.61.3: moves with no sets that weren't skipped on purpose
    let up = 0, level = 0, down = 0, prs = 0, sets = 0;
    let loadNow = 0, loadCmpNow = 0, loadCmpThen = 0;

    (entry.exercises || []).forEach(exLog => {
      const n = (exLog.sets || []).length;
      sets += n;
      if (!n) { if (!exLog.added) { notDone.push(exLog.name); if (!exLog.skipped) missed++; } return; }
      const ex = exDef(exLog.id);
      const row = { name: exLog.name, added: !!exLog.added, now: '', last: '', dir: '', delta: '', pr: false };
      rows.push(row);
      if (isCardio(ex)) { row.now = String(showSet(exLog.sets[0], ex) || ''); return; }

      const h = exerciseHistory(exLog.id);
      const cur = h.sessions.find(x => x.t === curT);
      if (!cur) { row.now = String(showSet(exLog.sets[0], ex) || ''); return; }
      row.now = histTopLabel(h.kind, cur);
      // A 0 lb set can't be a record (v0.34), so it can't be a PR here either.
      row.pr = cur.isPR && !(h.kind === 'load' && cur.top.score <= 0);
      if (row.pr) prs++;
      const weighted = h.kind === 'load' || h.kind === 'added';
      if (weighted) loadNow += cur.vol;

      const before = h.sessions.filter(x => x.t < curT);
      // v0.57: the banner names each PR against the record it beat.
      // Only a clear step up makes the banner (Neon, v0.57): not a 0 lb or
      // empty-carry record, not a timed carry against an old rep-logged one.
      if (row.pr) {
        const best = before.reduce((b, x) => (!b || histBetter(x.top, b.top) ? x : b), null);
        const g = best ? histDelta(h, 'top', best, cur) : null;
        const realBest = best && ((h.kind !== 'load' && h.kind !== 'carry') || best.top.score > 0);
        if (g && g.dir === 'up' && realBest) {
          const was = histTopLabel(h.kind, best);
          // Assisted and added-weight moves say it in words: "10 lb less assist".
          const gain = h.kind === 'added'
            ? `${g.long.replace(/^\u2191 /, '').replace(/ since .*$/, '')}, was ${was}`
            : `${g.short.replace(/^\u2191 /, '+')} over ${was}`;
          prRows.push({ name: exLog.name, now: row.now, gain: gain });
        }
      }
      // v0.61.8: the plain half of a move that keeps two records.
      const plain = plainRecord(ex, h, cur);
      if (plain && !(row.pr && isPlainSet(cur.top.x))) {   // unless it's the record just named
        prs++;
        row.pr = true;
        if (!isPlainSet(cur.top.x)) row.now += ', ' + plain.now;
        prRows.push({ name: exLog.name, now: plain.now, gain: plain.gain });
      }
      const prev = before.filter(x => x.dayId === entry.dayId).pop() || before[before.length - 1];
      if (!prev) { row.last = 'first log'; return; }
      row.last = 'last ' + histTopLabel(h.kind, prev);
      const d = histDelta(h, metric, prev, cur);
      row.dir = d.dir;
      row.delta = d.short + (metric === 'volume' && d.dir !== 'flat' ? ' vol' : '');
      if (d.dir === 'up') up++; else if (d.dir === 'down') down++; else level++;
      if (weighted) { loadCmpNow += cur.vol; loadCmpThen += prev.vol; }
    });

    const loadPct = loadCmpThen > 0 ? Math.round((loadCmpNow - loadCmpThen) / loadCmpThen * 100) : null;
    const planned = (entry.exercises || []).filter(e => !e.added || e.sets.length).length;
    return { day, metric, prevSame, rows, notDone, prRows, up, level, down, prs, sets,
             moves: rows.length, planned, early: missed > 0, loadNow, loadPct };
  }

  // v0.61.8: push-ups and the like keep two records (v0.61.3). Once one has been
  // logged with weight, its history ranks on added weight, where a plain set is
  // 0 and never the best, so a new plain record is looked for on its own. The
  // first plain set ever isn't one, as on the workout screen.
  function isPlainSet(x) { return !x.angle && (x.form === 'bw' || (x.form === 'signed' && !x.add)); }
  function plainRecord(ex, h, cur) {
    if (h.kind !== 'added' || !twoRecords(ex)) return null;
    const most = s => s.sets.reduce((n, x) => (isPlainSet(x) ? Math.max(n, x.reps) : n), 0);
    const now = most(cur);
    const was = h.sessions.reduce((n, s) => (s.t < cur.t ? Math.max(n, most(s)) : n), 0);
    if (!was || now <= was) return null;
    return { now: `BW \u00d7 ${now}`, gain: `+${now - was} ${now - was === 1 ? 'rep' : 'reps'} over BW \u00d7 ${was}` };
  }

  // v0.57: the banner's one stat, first that fits. A drop is never celebrated.
  function recapStat(r, entry) {
    const vs = r.prevSame ? 'last ' + r.day.name : 'last time';
    const compared = r.up + r.level + r.down;
    // First time on this day: say so before comparing moves done elsewhere.
    if (!r.prevSame && !r.early) return { v: `First ${r.day.name} logged`, d: `${r.sets} ${r.sets === 1 ? 'set' : 'sets'} \u00b7 ${r.moves} ${r.moves === 1 ? 'move' : 'moves'}` };
    // The load line needs a whole workout to set against the last one.
    if (r.metric === 'volume' && r.prevSame && !r.notDone.length && r.loadNow > 0 && r.loadPct > 0) {
      return { v: `${r.loadNow.toLocaleString('en-US')} ${wUnit()} moved`, d: `\u2191 ${r.loadPct}% more than ${vs}` };
    }
    if (r.up > 0) {
      return { v: `${r.up} of ${compared} ${r.metric === 'top' ? 'lifts' : 'moves'} up`,
               d: `${r.metric === 'top' ? 'On best set' : 'By volume'} vs ${vs}` };
    }
    return { v: `${r.sets} ${r.sets === 1 ? 'set' : 'sets'} done`,
             d: `${r.moves} ${r.moves === 1 ? 'move' : 'moves'}${entry.durationMin > 0 ? ` \u00b7 ${entry.durationMin} min` : ''}` };
  }

  // v0.57: calories burned, an estimate. Active calories (what the workout
  // added on top of sitting still): (MET - 1) x kg x hours. METs are the 2024
  // Adult Compendium of Physical Activities codes for each kind of day:
  // 02052 heavy lifting 5.0, 02054 multiple exercises 8-15 reps 3.5, 02022
  // calisthenics 3.8, 02035 circuit (closest to a kettlebell day) 5.0, 02024
  // light calisthenics 2.8. Minutes are capped at the planned length plus 30,
  // so a phone left open on the bench doesn't add any. The body weight saved
  // with the workout is used, so the number doesn't move when weight changes.
  const RECAP_MET = { power: 5.0, hypertrophy: 3.5, calisthenics: 3.8, kettlebell: 5.0, core: 2.8 };
  // A body weight the person gave (quiz or Settings), never the 180 default a
  // skipped quiz leaves behind. Before v0.57 there was no mark, so a saved age
  // (the quiz saves both together) or a weight other than 180 counts too.
  function givenBodyWeight() {
    const st = Store.get('settings') || {};
    const bw = st.bodyWeight;
    if (!(bw > 0)) return 0;
    return st.bwSet || st.age > 0 || bw !== 180 ? bw : 0;
  }
  function recapCalories(entry, day) {
    const lb = entry.bw > 0 ? entry.bw : givenBodyWeight();
    let min = entry.durationMin;
    if (!(lb > 0) || !(min > 0)) return 0;
    // On the rest it was done with, so switching presets never rewrites an old recap.
    const planned = minutesFor(FORGE_DATA.workouts[entry.dayId], entry.size || 'normal', entry.rest === 'mixed' ? 'long' : entry.rest || 'short');
    min = Math.min(min, planned > 0 ? planned + 30 : 150);
    const met = RECAP_MET[toneClass(day)] || 3.5;
    return Math.round((met - 1) * (lb / LB_PER_KG) * (min / 60) / 10) * 10;
  }

  // v0.57: the finish banner at the top of every recap. Every finish: the
  // day-colour bar fills, FORGED stamps in, one stat rises. PR days: the
  // hammer strike from the PR screen, inside the banner, naming each record.
  // Past recaps (the calendar) show the finished banner, no motion, no sound.
  // The markup is the finished look; recapFx animates into it.
  function recapBanner(r, entry, sub, past) {
    const live = !past;
    const pr = r.prRows.length > 0;
    const id = live ? 'rc-clip-live' : 'rc-clip-past';
    const mark = `
          <div class="fx-mark rc-mark"${live ? ' id="rc-mark"' : ''}>
            <div class="fx-glow"></div>
            <svg viewBox="0 0 100 100" role="img" aria-label="FORGE">
              <defs><clipPath id="${id}"><rect width="100" height="100"></rect></clipPath></defs>
              <g class="fx-shake"><g clip-path="url(#${id})">
                <polygon points="0,0 100,0 100,48 0,72" fill="#F5A524"></polygon>
                <polygon class="fx-cold" points="0,0 100,0 100,48 0,72" fill="#0E0F11"></polygon>
                <polygon points="0,76 100,52 100,100 0,100" fill="#22C3E6"></polygon>
                <polygon class="fx-seam" points="0,72 100,48 100,52 0,76" fill="#FFF6E0"></polygon>
                <g class="fx-swing"><g transform="rotate(-43.5 38 66.88)" fill="#0E0F11">
                  <path d="M46.5 40.38 L156.5 39.38 L156.5 48.38 L46.5 47.38 Z"></path>
                  <path d="M39.5 66.88 L53.5 66.88 L55 65.38 L55 35.88 L48 20.88 L45 20.88 L38 35.88 L38 65.38 Z"></path>
                </g></g>
              </g></g>
            </svg>
          </div>`;
    let body;
    if (pr) {
      const shown = r.prRows.slice(0, 3), more = r.prRows.length - shown.length;
      body = `
        <div class="rc-prlist">
          <div class="rc-label rc-prhead">${r.prRows.length} new personal ${r.prRows.length === 1 ? 'record' : 'records'}</div>
          ${shown.map(p => `
          <div class="rc-prrow">
            <div class="rc-move"><div class="rc-prrow-name">${p.name}</div><div class="rc-prrow-gain">${p.gain}</div></div>
            <div class="rc-prrow-v">${p.now}</div>
          </div>`).join('')}
          ${more > 0 ? `<div class="rc-prmore">+${more} more below</div>` : ''}
        </div>`;
    } else {
      const st = recapStat(r, entry);
      body = `
        <div class="rc-stat">
          <div class="rc-stat-v">${st.v}</div>
          <div class="rc-stat-d">${st.d}</div>
        </div>
        ${r.early ? '' : '<div class="rc-fill" aria-hidden="true"></div>'}`;
    }
    return `
        <div class="rc-banner${pr ? ' pr' : ''}"${live ? ' id="rc-banner"' : ''}>
          <div class="rc-head">
            ${mark}
            <div class="rc-title-wrap">
              <div class="rc-title">${r.early ? 'Logged' : 'Forged'}</div>
              <div class="rc-sub">${sub}</div>
            </div>
          </div>
          ${body}
          ${live && pr ? '<canvas class="fx-sparks" id="rc-sparks"></canvas>' : ''}
        </div>`;
  }

  // Plays the banner once per finished workout, with Reduce Motion on too
  // (v0.61.8, like the logo and the PR celebration). The PR sound follows the
  // Sound switch.
  function recapFx() {
    const bn = document.getElementById('rc-banner');
    const mark = document.getElementById('rc-mark');
    if (!bn || !mark) return;
    const q = s => bn.querySelector(s);
    const pr = bn.classList.contains('pr');
    const snd = celebrationSoundOn();
    fxTimers.forEach(clearTimeout); fxTimers = [];
    // Leaving the recap (Done or a tab) stops what hasn't happened yet.
    const at = (ms, fn) => fxLater(ms, () => { if (bn.isConnected) fn(); });
    if (!pr) {   // silent on normal days
      const fill = q('.rc-fill');
      const t = fill ? 620 : 0;    // no fill bar on an early end: no wait for it
      if (fill) fxAnim(fill, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], 0, 650, 'cubic-bezier(.3,0,.2,1)');
      fxFlash(fxParts(mark).seam, t + 30, 900);
      fxAnim(q('.rc-title'), [{ opacity: 0, transform: 'scale(1.18)', filter: 'blur(3px)' }, { opacity: 1, transform: 'scale(1)', filter: 'blur(0px)' }], t, 330, 'cubic-bezier(.2,.9,.3,1.15)');
      fxAnim(q('.rc-stat'), [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], t + 180, 300, 'ease-out');
      return;
    }
    if (snd) {
      at(200, soundTap); at(380, soundTap);
      at(700, () => { soundClang(1.35); soundBoom(); });
      at(1050, () => soundHiss(1.3, 1));
    }
    const p = fxParts(mark);
    fxAnim(p.cold, [{ opacity: 0.5 }, { opacity: 0.5, offset: 700 / 980 }, { opacity: 0 }], 0, 980);
    // Blacksmith rhythm, as on the PR screen: tap, tap, wind up, strike.
    fxAnim(p.swing, [
      { transform: 'rotate(26deg)', easing: 'cubic-bezier(.55,0,1,.45)' },
      { transform: 'rotate(0deg)', offset: 200 / 980, easing: 'cubic-bezier(.2,.7,.4,1)' },
      { transform: 'rotate(14deg)', offset: 290 / 980, easing: 'cubic-bezier(.55,0,1,.45)' },
      { transform: 'rotate(0deg)', offset: 380 / 980, easing: 'cubic-bezier(.2,.7,.3,1)' },
      { transform: 'rotate(66deg)', offset: 560 / 980, easing: 'cubic-bezier(.6,0,1,.3)' },
      { transform: 'rotate(0deg)', offset: 700 / 980, easing: 'cubic-bezier(.2,.7,.3,1)' },
      { transform: 'rotate(8deg)', offset: 830 / 980, easing: 'cubic-bezier(.5,0,.8,.4)' },
      { transform: 'rotate(0deg)' }], 0, 980);
    fxAnim(p.seam, [{ opacity: 0 }, { opacity: 0.55, offset: 0.02 }, { opacity: 0, offset: 0.2 }, { opacity: 0 }], 200, 1000);
    fxAnim(p.seam, [{ opacity: 0 }, { opacity: 0.55, offset: 0.02 }, { opacity: 0, offset: 0.2 }, { opacity: 0 }], 380, 1000);
    fxFlash(p.seam, 700, 1200);
    fxJolt(p.shake, 700, 3.4);
    fxAnim(p.glow, [{ opacity: 0 }, { opacity: 1, offset: 0.06 }, { opacity: 0 }], 700, 1300, 'ease-out');
    fxAnim(q('.rc-title'), [{ opacity: 0, transform: 'scale(1.4)', filter: 'blur(4px)' }, { opacity: 1, transform: 'scale(1)', filter: 'blur(0px)' }], 720, 380, 'cubic-bezier(.2,.9,.3,1.15)');
    fxAnim(q('.rc-prhead'), [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], 880, 300, 'ease-out');
    bn.querySelectorAll('.rc-prrow, .rc-prmore').forEach((el, i) =>
      fxAnim(el, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], 900 + 150 * i, 300, 'cubic-bezier(.2,.8,.2,1)'));
    const sparks = document.getElementById('rc-sparks');
    at(200, () => fxBurst(sparks, mark, 4, 0.45));
    at(380, () => fxBurst(sparks, mark, 5, 0.5));
    at(700, () => fxBurst(sparks, mark, 30, 1));
  }

  function renderComplete(el) {
    const entry = state.recapEntry;
    if (!entry) { finishAndGoHome(); return; }
    el.innerHTML = recapHtml(entry, false);
    // Once per finished workout: going back to this screen doesn't replay it.
    if (state.recapFxFor !== entry.completedAt) {
      state.recapFxFor = entry.completedAt;
      recapFx();
    }
  }

  // ===== WEB TESTING: FEEDBACK (v0.61.4) =====
  // A reminder over Done on the workout just finished, with a mailto link that
  // opens the tester's own mail app. FORGE sends nothing itself: everything it
  // fills in is in the email, where the tester can read, change or delete it.
  // On only while config.js has an address. All the words are COACH_TEXT.feedback.
  function feedbackTo() {
    return (typeof FORGE_CONFIG !== 'undefined' && FORGE_CONFIG.feedbackEmail) || '';
  }
  // Only what a web page can really tell. No model and no system version: iPhone
  // never gives the model, and both now report a made-up version.
  function phoneKind() {
    const ua = navigator.userAgent || '';
    if (/iPhone|iPod/.test(ua)) return 'iPhone';
    // An iPad says it is a Mac; only the touch screen gives it away.
    if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
    return /Android/.test(ua) ? 'Android' : '';
  }
  function feedbackMail(r, entry) {
    const T = COACH_TEXT.feedback;
    const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
    const moves = r.notDone.length ? `${r.moves} of ${r.planned} moves` : n(r.moves, 'move', 'moves');
    const lines = [T.intro, ''];
    // Two empty lines after each question: one to type on, one as a gap.
    T.questions(phoneKind()).forEach((q, i) => lines.push(`${i + 1}. ${q}`, '', ''));
    lines.push(T.outro, '', T.filled, T.facts(APP_VERSION, r.day.name, moves, n(r.sets, 'set', 'sets'), entry.durationMin));
    // Line breaks in a mailto link are CR LF (RFC 6068). Apple's Mail was reported
    // showing them as a typed <BR> on iOS 14.6 to 15; the numbered questions
    // still read in order if a phone does that.
    return `mailto:${feedbackTo()}?subject=${encodeURIComponent(T.subject(r.day.name, APP_VERSION))}&body=${encodeURIComponent(lines.join('\r\n'))}`;
  }
  // A plain link, not a script: installed web apps on iPhone hand a tapped
  // mailto link to the mail app, and nothing here can get in its way.
  function feedbackHtml(r, entry) {
    if (!feedbackTo()) return '';
    const T = COACH_TEXT.feedback;
    return `
        <div class="rc-feedback" id="rc-feedback">
          <div class="rc-label">${T.tag}</div>
          <p class="rc-fb-remind">${T.remind}</p>
          <a class="rc-fb-btn" id="rc-fb-mail" href="${feedbackMail(r, entry)}">${T.button} <i class="ti ti-chevron-right"></i></a>
          <p class="rc-fb-small">${T.how}</p>
          <p class="rc-fb-small">${T.backup}</p>
          <div class="rc-fb-addr">
            <span id="rc-fb-to">${feedbackTo()}</span>
            <button id="rc-fb-copy" onclick="FORGE.copyFeedbackAddress()" aria-live="polite">${T.copy}</button>
          </div>
        </div>`;
  }
  function copyFeedbackAddress() {
    const T = COACH_TEXT.feedback;
    const btn = document.getElementById('rc-fb-copy');
    const say = t => {
      if (!btn) return;
      btn.textContent = t;
      clearTimeout(copyFeedbackAddress.t);
      copyFeedbackAddress.t = setTimeout(() => { btn.textContent = T.copy; }, 2500);
    };
    // No clipboard, or the phone refused: leave the address selected.
    const byHand = () => {
      const el = document.getElementById('rc-fb-to');
      if (!el) return;
      const sel = window.getSelection(), range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges(); sel.addRange(range);
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) {}
      say(ok ? T.copied : T.copyFailed);
    };
    try { navigator.clipboard.writeText(feedbackTo()).then(() => say(T.copied), byHand); }
    catch (e) { byHand(); }
  }

  // past = opened from the calendar: no Next up, no Done (the sheet closes it),
  // and the date goes in the subtitle since the workout wasn't today.
  function recapHtml(entry, past) {
    const r = recapData(entry);
    const typeClass = toneClass(r.day);
    const size = entry.size ? entry.size.charAt(0).toUpperCase() + entry.size.slice(1) : '';
    const when = past || localDateOf(entry.completedAt) !== todayLocal() ? `${histDate(Date.parse(entry.completedAt))} · ` : '';
    const sub = `${when}${r.day.name} · ${r.day.label} · ${r.early ? 'Ended early' : size}`;
    const mins = entry.durationMin > 0 ? entry.durationMin : '—';
    const compared = r.up + r.level + r.down;
    const arrow = { up: '↑', flat: '→', down: '↓' };

    const rows = r.rows.map(row => `
      <div class="rc-row">
        <div class="rc-move">
          <div class="rc-name">${row.name}</div>
          <div class="rc-sets"><span class="rc-now">${row.now}</span>${row.last ? ` · ${row.last}` : ''}</div>
        </div>
        <div class="rc-right">
          ${row.pr ? '<span class="rc-pr">PR</span>' : ''}
          ${row.dir ? `<span class="rc-delta ${row.dir}">${row.delta}</span>` : ''}
          ${row.added && !row.dir ? '<span class="rc-added">Added</span>' : ''}
        </div>
      </div>`).join('');

    let timeLine = '';
    if (!r.notDone.length && r.prevSame && r.prevSame.durationMin > 0 && entry.durationMin > 0) {
      const diff = r.prevSame.durationMin - entry.durationMin;
      timeLine = diff > 0 ? `${diff} faster` : diff < 0 ? `${-diff} slower` : 'same as last';
    }
    const next = nextDay();
    const kcal = recapCalories(entry, r.day);

    return `
      <div class="recap ${typeClass}${past ? ' past' : ''}">
        ${recapBanner(r, entry, sub, past)}

        <div class="rc-stats">
          <div><span class="cs-v">${mins}</span><span class="cs-l">Min</span></div>
          <div><span class="cs-v">${r.moves}${r.notDone.length ? `<span class="rc-of">/${r.planned}</span>` : ''}</span><span class="cs-l">Moves</span></div>
          <div><span class="cs-v">${r.sets}</span><span class="cs-l">Sets</span></div>
          <div class="rc-prs${r.prs ? ' on' : ''}"><span class="cs-v">${r.prs}</span><span class="cs-l">${r.prs === 1 ? 'PR' : 'PRs'}</span></div>
        </div>

        ${compared ? `
        <div class="rc-score">
          <div class="rc-label">Vs ${r.prevSame ? `last ${r.day.name} · ${histDate(Date.parse(r.prevSame.completedAt))}` : 'last time'}${r.metric === 'volume' ? ' · by volume' : ' · by best set'}</div>
          <div class="rc-bar">
            ${r.up ? `<div class="up" style="flex-grow:${r.up}"></div>` : ''}
            ${r.level ? `<div class="flat" style="flex-grow:${r.level}"></div>` : ''}
            ${r.down ? `<div class="down" style="flex-grow:${r.down}"></div>` : ''}
          </div>
          <div class="rc-counts">
            <span class="up">↑ ${r.up} up</span><span class="flat">→ ${r.level} level</span><span class="down">↓ ${r.down} down</span>
          </div>
        </div>` : ''}

        <div class="rc-list">${rows}</div>

        ${r.notDone.length ? `
        <div class="rc-notdone">
          <div class="rc-label">${r.early ? 'Not done' : 'Skipped'} · ${r.notDone.length}</div>
          <div class="rc-notdone-list">${r.notDone.join(', ')}</div>
        </div>` : ''}

        <div class="rc-foot">
          ${r.loadNow > 0 && r.metric === 'volume' ? `<div><span>Load moved</span><span class="rc-fv">${r.loadNow.toLocaleString('en-US')} ${wUnit()}${r.loadPct ? ` <b class="${r.loadPct > 0 ? 'up' : 'down'}">${r.loadPct > 0 ? '↑' : '↓'} ${Math.abs(r.loadPct)}%</b>` : ''}</span></div>` : ''}
          ${kcal > 0 ? `<div class="rc-kcal"><span>Calories burned</span><span class="rc-fv">about ${kcal} cal <i class="rc-dim">· estimate</i></span></div>` : ''}
          <div><span>Time</span><span class="rc-fv">${mins} min${timeLine ? ` <i class="rc-dim">${timeLine}</i>` : ''}</span></div>
          ${past ? '' : `<div><span>Next up</span><span class="rc-fv">${next.name} · ${next.label}</span></div>`}
        </div>

        ${past ? '' : feedbackHtml(r, entry)}
        ${past ? '' : '<button class="complete-btn" onclick="FORGE.finishAndGoHome()">Done <i class="ti ti-check"></i></button>'}
      </div>
    `;
  }

  // The log entry behind a calendar entry, or null (manual marks and rest
  // days have none).
  function logForEntry(c) {
    if (!c || c.manual || !c.dayId || c.dayId === 'rest') return null;
    return [].concat(Store.getLogs()[c.dayId] || []).find(l => l.completedAt === c.completedAt) || null;
  }

  // Calendar → day sheet → a logged workout → its recap (v0.35).
  function openRecap(uid) {
    const c = Store.getCompletedDays().find(x => entryUid(x) === uid);
    const entry = logForEntry(c);
    if (!entry) return;
    const back = state._sheetDate;
    const panel = document.getElementById('info-panel');
    document.getElementById('info-panel-content').innerHTML = `
      ${back ? `<button class="rc-back" onclick="FORGE.openDaySheet('${back}')"><i class="ti ti-chevron-left"></i> Back</button>` : ''}
      ${recapHtml(entry, true)}
    `;
    if (panel) panel.scrollTop = 0;
    showPanel('info-panel');
  }

  function finishAndGoHome() {
    leaveRecap();
    renderTab('home');
  }
  function leaveRecap() {
    if (!document.getElementById('pr-overlay') || !document.getElementById('pr-overlay').classList.contains('active')) {
      fxTimers.forEach(clearTimeout); fxTimers = [];   // v0.57: no hiss after Done
    }
    resetWorkoutState();
  }

  function resetWorkoutState() {
    state.pickedDayId = null;      // the swap applies to one session, not forever
    state.countsAsSlot = null;
    state.workoutActive = false;
    state.workoutPhase = 'overview';
    state.currentExerciseIndex = 0;
    state.currentSetIndex = 0;
    state.skippedExercises = [];
    state.activeWorkoutLog = null;
    state.workoutStartTime = null;
    state.recapEntry = null;
    state.angle = null;
    stopTimer();
    stopStopwatch();
    persistWorkoutState();
  }

  // ===== STORAGE =====
  // Returns true only when the workout is in the log. The calendar mark
  // follows; the log is the record that counts.
  // at (v0.61.3): when it was finished, for a workout left open. Otherwise now.
  function saveWorkoutToStorage(at) {
    const logs = Store.getLogs();
    if (Store.locked.logs === true) return false;   // unreadable and couldn't be copied aside
    const end = at || Date.now();
    const completedAt = new Date(end).toISOString();
    const dateKey = localDateOf(completedAt);
    const { away, ...live } = state.activeWorkoutLog;
    const durationMin = state.workoutStartTime ? Math.round(workoutMs(state.workoutStartTime, end, away) / 60000) : 0;
    // moreSets (Add a set, v0.39) only steers the screen during the session;
    // the sets that were done are in `sets`, so it isn't saved.
    const logEntry = {
      ...live,
      // v0.55: the coaching choices (coach, coachDown, fewerSets) are session-only too.
      exercises: live.exercises.map(({ moreSets, fewerSets, coach, coachDown, ...rest }, i) =>
        // v0.60: only an accepted new weight is kept, so the next opening weight can follow it.
        (coach && coach.take && !coach.bwReps && rest.sets && rest.sets.length ? { ...rest, coached: { kind: coach.kind, w: coach.w } }
          // v0.61.3: skipped on purpose, so the recap doesn't call the workout ended early.
          : !rest.sets.length && state.skippedExercises.includes(i) ? { ...rest, skipped: true } : rest)),
      completedAt: completedAt,
      durationMin: durationMin
    };
    // v0.57: the body weight on the day, for the calories estimate.
    const bwNow = givenBodyWeight();
    if (bwNow > 0) logEntry.bw = bwNow;

    // The session's start time is its identity (v0.52): a workout already in
    // the log is never added twice, whatever tapped Complete.
    if (state.workoutStartTime) logEntry.startedAt = state.workoutStartTime;
    const list = logs[state.activeWorkoutLog.dayId] || [];
    const dup = logEntry.startedAt ? list.find(l => l && l.startedAt === logEntry.startedAt) : null;
    if (dup) { state.recapEntry = dup; return true; }
    logs[state.activeWorkoutLog.dayId] = list.concat([logEntry]);
    if (!Store.saveLogs(logs)) return false;
    state.recapEntry = logEntry;   // the recap reads this (v0.35)

    // Save completed day for calendar. Keyed by timestamp, not date, so a
    // second session the same day sits alongside the first instead of over it.
    const completed = Store.getCompletedDays();
    const day = dayById(state.activeWorkoutLog.dayId) || nextDay();
    completed.push({
      date: dateKey,
      type: day.type,
      dayId: day.id,
      size: state.activeWorkoutLog.size || 'normal',
      completedAt: completedAt,
      slotId: state.activeWorkoutLog.slotId !== undefined ? state.activeWorkoutLog.slotId : day.id
    });
    completed.sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1));
    Store.set('completedDays', completed);
    return true;
  }

  // ===== PR TRACKING =====
  // ===== PERSONAL RECORDS =====
  // The record is the heaviest set you actually performed. e1RM rides along as
  // a secondary number, and only where the formula holds. Epley is reliable to
  // about 10 reps; past 12 it inflates badly enough that a high-rep accessory
  // set could outrank a heavy single, so above that we do not print it.
  const E1RM_REP_LIMIT = 12;

  function e1rmOf(weight, reps) {
    if (!weight || !reps || reps > E1RM_REP_LIMIT) return null;
    return FORGE_DATA.calculateE1RM(weight, reps);
  }

  // Bodyweight exercises have no external load, so ranking them by weight
  // produced a phantom "252 lb" pike push-up. They are scored on reps instead.
  function prModeOf(ex) {
    if (!ex) return 'weight';
    if (ex.trackMode === 'time') return 'time';
    if (ex.weightMode === 'bw') return 'reps';
    return 'weight';
  }

  // One-time reshape of records written by the old scheme, using the exercise
  // definitions to spot the bodyweight ones whose stored weight was never real.
  function migratePRs() {
    const prs = Store.getPRs();
    const byId = {};
    allMoveDefs().forEach(ex => { byId[ex.id] = ex; });

    let changed = false;
    Object.keys(prs).forEach(id => {
      const pr = prs[id];
      if (pr.prVersion >= 2) return;
      const mode = pr.isTime ? 'time' : prModeOf(byId[id]);
      const next = { name: pr.name, mode: mode, date: pr.date, prVersion: 2 };

      if (mode === 'time') {
        next.bestTime = pr.bestTime || 0;
        next.isTime = true;
      } else if (mode === 'reps') {
        // The old weight field was bodyweight, not load. Only the reps survive.
        next.bestReps = pr.reps || 0;
      } else {
        const ex = byId[id];
        next.weight = pr.weight || 0;
        next.reps = pr.reps || 0;
        next.weightMode = ex ? ex.weightMode : 'free';
        // Old records stored total load with no memory of what was typed.
        // Recover it so weighted dips read BW+25, not 205.
        if (next.weightMode === 'bw-plus') {
          next.entered = Math.max(0, next.weight - state.bodyWeight);
        } else if (next.weightMode === 'bw-minus') {
          next.entered = Math.max(0, state.bodyWeight - next.weight);
        } else {
          next.entered = next.weight;
        }
        next.e1rm = e1rmOf(next.weight, next.reps);
      }
      prs[id] = next;
      changed = true;
    });
    if (changed) Store.savePRs(prs);
  }

  // v0.61.3: a move that starts on plain body weight (push-ups and the like)
  // holds two records: the most reps with nothing added, and the best set with
  // weight added or assist. They were kept in one place, so either kind wiped
  // the other. The one set last is prs[id], as before; the other kind rides
  // inside it as prs[id].other. Dips and pull-ups rank everything on one scale
  // (body weight is BW+0), so they have one record, like every other move.
  function twoRecords(ex) { return isBwMove(ex) && bwZeroMode(ex) === 'bw'; }
  function recIn(pr, mode) {
    return !pr ? null : pr.mode === mode ? pr : pr.other && pr.other.mode === mode ? pr.other : null;
  }
  function recsOf(pr) { return !pr ? [] : pr.other ? [pr, pr.other] : [pr]; }
  // rec becomes the move's record of its kind; one of the other kind is kept.
  function putRec(prs, ex, rec) {
    const cur = prs[ex.id];
    const other = twoRecords(ex) ? recIn(cur, rec.mode === 'reps' ? 'weight' : 'reps') : null;
    prs[ex.id] = other ? Object.assign({}, rec, { other: bare(other) }) : bare(rec);
  }
  function bare(rec) { const { other, ...r } = rec; return r; }
  // The wiped half is still in the logged sets of most phones: put it back.
  // Runs on every launch and after a restore, writes only when one is missing.
  function restoreSecondRecords() {
    const logs = Store.getLogs(), prs = Store.getPRs();
    const two = {}, seen = {};
    let changed = false;
    Object.keys(prs).forEach(id => {
      const ex = exDef(id);
      if (!ex || !twoRecords(ex)) return;
      two[id] = ex;
      // "BW+0 x 12" is a plain record written the old way.
      const w = recIn(prs[id], 'weight'), r = recIn(prs[id], 'reps');
      if (!w || addedLoad(w) !== 0) return;
      const plain = { name: w.name, mode: 'reps', bestReps: w.reps || 0, date: w.date, prVersion: 3 };
      prs[id] = bare(r && !recBetter(plain, r) ? r : plain);
      changed = true;
    });
    if (changed) Store.savePRs(prs);
    Object.keys(logs).forEach(d => [].concat(logs[d] || []).forEach(e => ((e && e.exercises) || []).forEach(x => {
      const ex = x && Array.isArray(x.sets) ? two[x.id] : null;
      if (!ex) return;
      ['reps', 'weight'].forEach(m => { if (!recIn(prs[x.id], m) && x.sets.some(set => recordOfSet(set, ex, m))) seen[x.id] = true; });
    })));
    const ids = Object.keys(seen);
    if (ids.length) rebuildRecords(ids, true);
  }

  // Where a set sits on one bodyweight scale: BW-80 is -80, BW+0 is 0, BW+25
  // is 25. Ranking BW+/BW- moves by total load broke when bodyweight changed:
  // BW-100 at 222 lb (122 total) outranked BW-80 at 185 lb (105 total).
  function addedLoad(rec) {
    if (!rec) return 0;
    if (rec.weightMode === 'bw-plus') return rec.entered || 0;
    if (rec.weightMode === 'bw-minus') return -(rec.entered || 0);
    return rec.weight || 0;
  }

  // The BW+ / BW- toggle used to reset to the data.js default every session.
  // The pick is now saved per exercise and applied everywhere that id appears.
  // v0.49: bodyweight moves log one signed number (0 = body weight, above
  // is added weight, below is assistance), and the sign picks BW / BW+ /
  // BW- when the set is saved. The Free option is gone from those moves: a
  // saved Free pick (the toggle never came back after tapping it) goes back
  // to the signed number. Sets already logged as Free stay as typed.
  function applyBwModes() {
    const settings = Store.getSettings();
    const modes = settings.bwModes || {};
    const freed = [];
    allMoveDefs().forEach(ex => {
      if (ex.baseMode === undefined) ex.baseMode = ex.weightMode;
      const pick = modes[ex.id];
      if (!pick) { ex.weightMode = ex.baseMode; return; }   // v0.61.3: Clear all data took the pick with it
      if (isBwBase(ex) && !/^bw/.test(pick)) { freed.push(ex.id); return; }
      ex.weightMode = pick;
    });
    if (freed.length) {
      freed.forEach(id => { delete modes[id]; });
      settings.bwModes = modes;
      Store.saveSettings(settings);
      // A record set in Free mode ranked as added weight ("100 lb" beat
      // BW+25 for good). Rebuilt from the logged sets on the BW scale.
      rebuildRecords(freed);
    }
  }
  function isBwBase(ex) { return !!ex && /^bw/.test(ex.baseMode || ex.weightMode); }
  // A bodyweight move that logs reps against a load (not a timed hold).
  function isBwMove(ex) { return isBwBase(ex) && ex.trackMode !== 'time' && !ex.timed; }
  // v0.57.2 (Jonny, Dec 20): push-ups can be logged Standard, Incline (hands
  // up on a bench or box, easier) or Decline (feet up on a bench, harder). An
  // incline or decline set is its own scale: it never sets a record, never
  // counts toward the standard step-up or stall checks, and never sits on the
  // history chart beside standard push-ups. It is saved, shown and labeled.
  function inclineOk(ex) { return !!ex && !!(MOVES[ex.id] || {}).incline && isBwMove(ex); }
  function angleOf(set) { return set && set.incline ? 'incline' : set && set.decline ? 'decline' : ''; }
  const ANGLES = [['', 'Standard'], ['incline', 'Incline'], ['decline', 'Decline']];
  function inclineKey(ex, log) { return ex.id + ':' + state.currentExerciseIndex + ':' + (log ? log.sets.length : 0) + ':' + state.editingSetIndex; }
  // The angle picked for the set being logged now ('' = standard).
  function angleNow(ex, log) { return inclineOk(ex) && state.angle && state.angle.at === inclineKey(ex, log) ? state.angle.v : ''; }
  function angleHelp(v) {
    return v === 'incline' ? 'Hands up on a bench or box: easier. Tracked on its own, not a record.'
      : v === 'decline' ? 'Feet up on a bench: harder. Tracked on its own, not a record.'
      : 'Incline is easier, Decline is harder.';
  }
  function angleButtons(v) {
    return ANGLES.map(([k, l]) => `<button type="button" class="angle-btn${k === v ? ' on' : ''}" data-a="${k}" aria-pressed="${k === v}" onpointerdown="event.preventDefault()" onclick="FORGE.pickAngle('${k}')">${l}</button>`).join('');
  }
  function pickAngle(v) {
    const ex = activeExercises()[state.currentExerciseIndex];
    const log = state.activeWorkoutLog && state.activeWorkoutLog.exercises[state.currentExerciseIndex];
    if (!inclineOk(ex) || !log) return;
    v = v === 'incline' || v === 'decline' ? v : '';
    state.angle = { at: inclineKey(ex, log), v: v };
    // Repaint in place, so the reps box keeps what was typed.
    const pick = document.getElementById('angle-pick');
    if (pick) pick.innerHTML = angleButtons(v);
    const help = document.getElementById('angle-help');
    if (help) help.textContent = angleHelp(v);
  }
  // What 0 saves as: plain BW on moves that start there, BW+0 on the ones
  // the program starts on BW+ (dips, pull-ups), as before.
  function bwZeroMode(ex) { return (ex.baseMode || ex.weightMode) === 'bw' ? 'bw' : 'bw-plus'; }
  // A logged set as the signed number. A Free set (old data) has no sign:
  // its number comes back and a sign must be picked before it saves again.
  function bwStartOf(set) {
    const x = readSetLb(set);
    if (x.form === 'signed') return { mag: Math.abs(x.add), sign: Math.sign(x.add), pending: false };
    if (x.form === 'free' || x.form === 'pair') return { mag: x.load || 0, sign: 0, pending: (x.load || 0) > 0 };
    return { mag: 0, sign: 0, pending: false };
  }
  function bwTexts(b, shown) {
    const unit = wUnit();
    const n = Math.abs(parseFloat(shown) || 0);   // a typed -20 is 20 of assist (v0.61.3)
    if (n <= 0) return { label: 'Load · ' + unit, readout: 'Body Weight', need: false };
    if (b.pending || !b.sign) return { label: 'Load · ' + unit, readout: 'Added or assist?', need: true };
    return b.sign > 0
      ? { label: 'Added · ' + unit, readout: `BW + ${fmtLoad(n)} ${unit}`, need: false }
      : { label: 'Assist · ' + unit, readout: `BW \u2212 ${fmtLoad(n)} ${unit}`, need: false };
  }
  // Repaint the label, readout and sign buttons in place (no re-render, so
  // the reps box keeps what was typed).
  function bwRefresh(flash) {
    const input = document.getElementById('weight-input');
    const b = state.bw;
    if (!input || !b) return;
    const t = bwTexts(b, input.value);
    const lab = document.getElementById('bw-label');
    const out = document.getElementById('bw-readout');
    const signs = document.getElementById('bw-sign');
    if (lab) lab.textContent = t.label;
    if (out) { out.textContent = t.readout; out.classList.toggle('need', t.need); out.classList.toggle('flash', !!flash && t.need); }
    if (signs) {
      const was = signs.hidden;
      // v0.49.1: once picked, the row stays (the pick lit) until the number
      // goes back to 0 or is typed again. Hiding it moved the reps row up
      // under the finger, and the same tap hit +1.
      signs.hidden = !(t.need || (b.picked && (parseFloat(input.value) || 0) > 0));
      signs.classList.toggle('need', t.need);
      signs.querySelectorAll('.bw-sign-btn').forEach(btn =>
        btn.classList.toggle('on', !t.need && Number(btn.dataset.s) === b.sign));
      // With the keyboard up the buttons could sit under it. Bring them into
      // view the moment they appear.
      if (was && !signs.hidden && signs.scrollIntoView) signs.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }
  function bwTyped() {
    const input = document.getElementById('weight-input');
    if (!input || !state.bw) return;
    const n = parseFloat(input.value) || 0;
    state.bw.sign = n < 0 ? -1 : 0;   // v0.61.3: the minus says it's assist
    state.bw.pending = n > 0;
    state.bw.picked = false;
    bwRefresh();
  }
  function bwPickSign(sign) {
    const input = document.getElementById('weight-input');
    if (!input || !state.bw || !((parseFloat(input.value) || 0) > 0)) return;
    state.bw.sign = sign > 0 ? 1 : -1;
    state.bw.pending = false;
    state.bw.picked = true;
    bwRefresh();
    // The buttons act on touch-down (v0.49.1), before the keyboard closes and
    // the page jumps under the finger. Close it now that the number is done.
    if (document.activeElement === input) input.blur();
  }
  // At save: refuse a typed number with no sign, else set the move's mode
  // from the sign (kept per move, as the old toggle was). false = not saved.
  function bwCommit(ex) {
    const input = document.getElementById('weight-input');
    const b = state.bw;
    if (!input || !b) return true;
    let n = parseFloat(input.value) || 0;
    if (n < 0) { n = -n; input.value = n; b.sign = -1; b.pending = false; }   // it would have saved as "BW+-20"
    if (n > 0 && (b.pending || !b.sign)) { bwRefresh(true); return false; }
    const mode = n > 0 ? (b.sign > 0 ? 'bw-plus' : 'bw-minus') : bwZeroMode(ex);
    if (ex.weightMode !== mode) {
      ex.weightMode = mode;
      const s = Store.getSettings();
      s.bwModes = Object.assign({}, s.bwModes, { [ex.id]: mode });
      Store.saveSettings(s);
      applyBwModes();
      ex.weightMode = mode;   // also when a full phone couldn't keep the pick
    }
    return true;
  }

  // Records migrated from v1 never knew a set was assisted, so every assisted
  // pull-up and dip came out as BW+0. Rebuild those records from the logged
  // sets, whose display text ("BW-60 x 5") still says what was typed.
  // Runs once per record: rebuilt and newly set records carry prVersion 3.
  function rebuildBwPRs() {
    const prs = Store.getPRs();
    const logs = Store.getLogs();
    const best = {}, signed = {};
    Object.keys(logs).forEach(dayId => {
      [].concat(logs[dayId] || []).forEach(entry => {
        (entry.exercises || []).forEach(exLog => {
          const cur = prs[exLog.id];
          if (cur && cur.prVersion >= 3) return;
          (exLog.sets || []).forEach(set => {
            if (angleOf(set)) return;
            const d = String(set.display || '');
            const m = /^BW([+-])(\d+(?:\.\d+)?)\s/.exec(d);
            const plain = /^BW \u00d7/.test(d);
            const reps = parseInt(set.reps) || 0;
            if ((!m && !plain) || reps <= 0) return;
            if (m) signed[exLog.id] = true;
            const rec = {
              name: exLog.name, mode: 'weight',
              weightMode: m && m[1] === '-' ? 'bw-minus' : 'bw-plus',
              entered: m ? parseFloat(m[2]) : 0,
              weight: set.weight || 0, reps: reps,
              date: set.timestamp ? new Date(set.timestamp).toISOString() : entry.date
            };
            const b = best[exLog.id];
            if (!b || addedLoad(rec) > addedLoad(b) ||
                (addedLoad(rec) === addedLoad(b) && reps > b.reps)) best[exLog.id] = rec;
          });
        });
      });
    });
    // Only moves logged with BW+ or BW- at least once. Plain "BW x 8" sets on
    // pike push-ups and the like stay reps records.
    const ids = Object.keys(best).filter(id => signed[id]);
    // Seed the saved toggle from the record, so the first session after this
    // fix opens on BW- instead of BW+ (a missed tap there logs BW+60 as a PR).
    const settings = Store.getSettings();
    settings.bwModes = settings.bwModes || {};
    ids.forEach(id => {
      const r = best[id];
      r.e1rm = e1rmOf(r.weight, r.reps);
      r.prVersion = 3;
      const ex = exDef(id);
      if (ex) putRec(prs, ex, r); else prs[id] = r;
      if (!settings.bwModes[id]) settings.bwModes[id] = r.weightMode;
    });
    if (ids.length) {
      Store.savePRs(prs);
      Store.saveSettings(settings);
      applyBwModes();
    }
  }

  // ===== RECORDS WORKED OUT AGAIN FROM THE LOG (v0.34) =====
  // Records used to only go up, so a typo (315 for 135) stayed the record even
  // after the set was fixed. When a set is edited or a workout is deleted, the
  // record for each move it touched is worked out again from every logged set,
  // the session in progress included. Moves that weren't touched are left alone.
  function recBetter(a, b) {
    if (!a) return false;
    if (!b) return true;
    if (a.mode === 'time') return (a.bestTime || 0) > (b.bestTime || 0);
    if (a.mode === 'reps') return (a.bestReps || 0) > (b.bestReps || 0);
    const da = addedLoad(a), db = addedLoad(b);
    if (da !== db) return da > db;
    if (typeof a.secs === 'number') return typeof b.secs === 'number' && a.secs > b.secs;
    return (a.reps || 0) > (b.reps || 0);
  }

  // One logged set as a record, by the same rules checkAndUpdatePR uses when
  // the set is saved. null = this set can't be a record for this move.
  function recordOfSet(set, ex, mode) {
    if (!set || set.cardio || angleOf(set)) return null;   // v0.57.2: incline and decline are never a record
    // Stored lb whatever the units setting (v0.48; readSet gave a record kg
    // numbers when rebuilt on kg).
    const x = readSetLb(set);
    const timed = typeof set.secs === 'number';
    const reps = timed ? 0 : parseInt(set.reps) || 0;
    if (timed ? set.secs <= 0 : reps <= 0) return null;
    const date = set.timestamp ? new Date(set.timestamp).toISOString() : new Date().toISOString();
    if (mode === 'time') return x.form === 'time' ? { name: ex.name, mode: 'time', bestTime: x.secs, isTime: true, date: date, prVersion: 2 } : null;
    const two = twoRecords(ex);
    const plain = x.form === 'bw' || (two && x.form === 'signed' && !x.add);
    if (mode === 'reps') return plain ? { name: ex.name, mode: 'reps', bestReps: reps, date: date, prVersion: 3 } : null;
    const weight = Number(set.weight) || 0;
    if (weight <= 0) return null;   // no load, no record (a 0 lb back extension)
    if (two && plain) return null;   // v0.61.3: that one is a reps record
    const onBwScale = two || ex.weightMode === 'bw-plus' || ex.weightMode === 'bw-minus';
    let weightMode = 'free', entered;
    if (onBwScale) {
      if (x.form === 'signed') { weightMode = x.add < 0 ? 'bw-minus' : 'bw-plus'; entered = Math.abs(x.add); }
      else if (x.form === 'bw') { weightMode = 'bw-plus'; entered = 0; }   // unassisted counts as BW+0
      else return null;
    } else {
      if (x.form !== 'free' && x.form !== 'pair') return null;
      entered = x.load;
    }
    const rec = { name: ex.name, mode: 'weight', weight: weight, entered: entered, weightMode: weightMode,
                  reps: reps, e1rm: timed ? null : e1rmOf(weight, reps), date: date, prVersion: 3 };
    if (timed) rec.secs = set.secs;
    if (x.form === 'pair') rec.perHand = true;
    return rec;
  }

  // raiseOnly (v0.61.1): keep the record there is unless a logged set beats it.
  function rebuildRecords(ids, raiseOnly) {
    const logs = Store.getLogs();
    const sessions = [];
    Object.keys(logs).forEach(d => [].concat(logs[d] || []).forEach(e => sessions.push(e)));
    if (state.activeWorkoutLog) sessions.push(state.activeWorkoutLog);
    const prs = Store.getPRs();
    let changed = false;
    Array.from(new Set(ids)).forEach(id => {
      const ex = exDef(id);
      if (!ex || isCardio(ex)) return;
      // v0.61.3: both kinds on a move that holds two, whatever the move is set
      // to now. The kind it is set to goes on top.
      const mode = prModeOf(ex);
      const modes = twoRecords(ex) ? [mode === 'reps' ? 'weight' : 'reps', mode] : [mode];
      const was = prs[id];
      delete prs[id];
      modes.forEach(m => {
        let best = !raiseOnly ? null : twoRecords(ex) ? recIn(was, m) : was || null;
        sessions.forEach(entry => (entry.exercises || []).forEach(exLog => {
          if (!exLog || exLog.id !== id || !Array.isArray(exLog.sets)) return;
          exLog.sets.forEach(set => {
            const rec = recordOfSet(set, ex, m);
            if (rec && recBetter(rec, best)) best = rec;
          });
        }));
        if (best) putRec(prs, ex, best);
      });
      changed = true;
    });
    if (changed) Store.savePRs(prs);
  }

  // secs: a timed carry set (v0.48). Heavier wins; at the same load, longer
  // wins, but only against another timed set (an old rep-logged record holds).
  function checkAndUpdatePR(exerciseId, exerciseName, weight, reps, entered, ex, secs) {
    const timed = typeof secs === 'number';
    const prs = Store.getPRs();
    const mode = prModeOf(ex);
    const now = new Date().toISOString();

    if (mode === 'reps') {
      const prev = recIn(prs[exerciseId], 'reps');
      const isFirst = !prev || prev.bestReps === undefined;
      if (isFirst || reps > prev.bestReps) {
        putRec(prs, ex, {
          name: exerciseName, mode: 'reps', bestReps: reps,
          date: now, prVersion: 3
        });
        Store.savePRs(prs);
        return isFirst ? false : prev;   // first entry records silently; a beaten record is handed back
      }
      return false;
    }

    const prev = ex && twoRecords(ex) ? recIn(prs[exerciseId], 'weight') : prs[exerciseId];
    const isFirst = !prev || prev.weight === undefined;
    const now_ = addedLoad({ weightMode: ex ? ex.weightMode : 'free', entered: entered, weight: weight });
    const was_ = isFirst ? 0 : addedLoad(prev);
    const beaten = !isFirst && (
      now_ > was_ ||
      (now_ === was_ && (timed ? typeof prev.secs === 'number' && secs > prev.secs : reps > prev.reps))
    );

    if (isFirst || beaten) {
      const rec = {
        name: exerciseName, mode: 'weight',
        weight: weight,
        entered: (entered === null || entered === undefined) ? weight : entered,
        weightMode: ex ? ex.weightMode : 'free',
        reps: reps,
        e1rm: timed ? null : e1rmOf(weight, reps),
        date: now, prVersion: 3,
        ...(timed ? { secs: secs } : {}),
        ...(isPaired(ex) ? { perHand: true } : {})
      };
      if (ex) putRec(prs, ex, rec); else prs[exerciseId] = rec;
      Store.savePRs(prs);
      return isFirst ? false : prev;   // first entry records silently; a beaten record is handed back
    }
    return false;
  }

  // How a record reads on screen. BW+45 x 6 rather than 225 x 6, because the
  // second one says you dipped two plates of external load.
  function prSetDisplay(pr) {
    if (!pr) return '';
    if (pr.mode === 'reps') return `BW \u00d7 ${pr.bestReps}`;
    const raw = (pr.entered !== undefined && pr.entered !== null) ? pr.entered : pr.weight;
    const shown = isKg() && typeof raw === 'number' ? fmtLoad(shownW(raw)) : raw;
    if (typeof pr.secs === 'number') return `${pr.perHand ? '2\u00d7' : ''}${shown} \u00b7 ${pr.secs}s`;
    if (pr.weightMode === 'bw-plus') return `BW+${shown} \u00d7 ${pr.reps}`;
    if (pr.weightMode === 'bw-minus') return `BW-${shown} \u00d7 ${pr.reps}`;
    if (pr.perHand) return pairDisplay(shown, pr.reps);
    return `${shown} \u00d7 ${pr.reps}`;
  }

  // v0.61.3: the workout screen's Best set card is about ten characters wide.
  // A longer record goes to two lines, split before the reps, never cut off.
  function bestSetHtml(text) {
    return String(text).split(/ (?=[\u00d7\u00b7] )/).map(t => `<span class="nowrap">${t}</span>`).join(' ');
  }

  // mode (v0.61.3): the kind to show first, where the move has two.
  function getPR(exerciseId, mode) {
    const all = Store.getPRs()[exerciseId];
    const pr = recIn(all, mode) || all;
    if (!pr) return null;
    if (pr.mode === 'time' || pr.isTime) return null;
    return {
      display: prSetDisplay(pr),
      e1rm: pr.e1rm || null,
      detail: new Date(pr.date).toLocaleDateString()
    };
  }

  // ===== PROGRESSION (v0.52; suggest-only since v0.55) =====
  // What a move's first set opens on, and what FORGE offers to change.
  // v0.55 (Jonny, Dec 19): FORGE never changes a number on its own. It opens
  // on last time and suggests; nothing moves unless the lifter taps to accept.
  //   1. Same range as last time: last time's working weight (the weight most
  //      sets used, the heavier on a tie, so a tired drop set at the end can't
  //      start you lighter), and the reps the first set at that weight got
  //      (kept inside today's range). Beat it.
  //   2. Suggest up (ACSM 2009 "2-for-2"): the last two sessions of the move,
  //      anywhere, ran today's range at that same working weight, each with
  //      at least the sets the program asks for, every one at the top of the
  //      range. A pop-up offers one loadable step up, reps back to the bottom.
  //   3. A different rep range (a goal switch, or a move done on another day
  //      with other reps): the weight is worked out from last time with the
  //      Epley estimate, rounded down to a loadable weight, reps at the bottom.
  //      Nothing is suggested that session.
  //   4. Suggest a deload: the v0.53 stall (3 sessions at the same working
  //      weight, no gain in reps per set from one to the next, twice). A
  //      pop-up offers about 10% off, loadable, at least one step down.
  //   5. Suggest down, after the first set (coachAfterFirstSet): its reps came
  //      in under the plan. A pop-up offers lighter, fewer reps or one less set.
  // Gone in v0.55: the time-off cut (-10% after 2 weeks, -20% after 4), the
  // automatic +5 after one good session, and the automatic stall deload. A
  // lifter coming back opens on their own numbers and is welcomed instead.
  // Loadable (v0.55): a barbell is the bar plus pairs of the smallest plate
  // (Settings, 5 lb or 2.5 kg by default), so 45, 55, 65 on lb; everything
  // else moves 5 lb (2.5 kg). A typed weight stays exactly as typed; only a
  // suggested change rounds.
  // Dips and pull-ups (moves that start on BW+) get the same rules on the
  // added weight, assist counting as negative. No deload, and no lighter
  // suggestion below body weight. Other bodyweight moves get reps only.
  // v0.60, the top set (Jonny, Dec 21): someone who opens heavy and backs off
  // (one pull-up set at 40 assist, three at 60) opens on the 40, not on the
  // weight most sets used. See topSetPlan(). Straight sets read as before.
  // Every number the rule uses is in PROGRESSION, so it can change in one place.
  const PROGRESSION = {
    topWindow: 3, topHits: 2,        // v0.60: the heaviest weight hit in 2 of the last 3 sessions
    stepLb: 5, stepKg: 2.5,          // dumbbells, machines, cables, added weight
    inferSlack: 2,                   // old logs have no range: reps this far outside it mean it changed
    epleyCap: 12,
    upSessions: 2,                   // v0.55: ACSM 2009, two sessions in a row
    bwAddMaxReps: 8,                 // v0.55: dips and pull-ups at body weight on a power day add weight when the range tops out here or lower, else one more rep
    stallSessions: 3, deload: 0.9,   // v0.53
    noSessions: 3                    // v0.61.1: a No to a step up or a deload holds this many workouts of the move
  };

  // ----- Loadable weights (v0.55) -----
  // The smallest plate, per unit: the lightest plate owned in pairs.
  const SMALL_PLATES = { lb: [2.5, 5, 10], kg: [1.25, 2.5, 5] };
  const SMALL_PLATE_DEFAULT = { lb: 5, kg: 2.5 };
  function smallestPlate() {
    const u = wUnit();
    const s = Number((Store.getSettings().smallestPlate || {})[u]);
    return SMALL_PLATES[u].indexOf(s) >= 0 ? s : SMALL_PLATE_DEFAULT[u];
  }
  function setSmallestPlate(v) {
    const u = wUnit();
    if (SMALL_PLATES[u].indexOf(Number(v)) < 0) return;
    const settings = Store.getSettings();
    settings.smallestPlate = Object.assign({}, settings.smallestPlate, { [u]: Number(v) });
    Store.saveSettings(settings);
    // v0.55.1 (Jonny's phone check): change the row in place. A full redraw
    // jumped Settings to the top and lost anything typed but not saved.
    const row = document.getElementById('units-plate');
    if (row) {
      row.querySelectorAll('button').forEach((b, i) => {
        const on = SMALL_PLATES[u][i] === Number(v);
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      });
      const help = document.getElementById('units-plate-help');
      if (help) help.textContent = COACH_TEXT.plates.help(fmtLoad(2 * smallestPlate()), u);
    } else if (state.currentTab === 'settings') renderTab('settings');
  }
  // A barbell move loaded with plates: equip says barbell (not the EZ bar,
  // whose weight varies), logged as one load.
  function isBarbell(ex) {
    const m = ex && typeof MOVES !== 'undefined' ? MOVES[ex.id] : null;
    return !!(m && Array.isArray(m.equip) && m.equip.indexOf('barbell') >= 0 && ex.weightMode === 'free' && !isPaired(ex));
  }
  // The grid a move loads on, in the shown unit: base + k * step.
  function loadGrid(ex) {
    if (isBarbell(ex)) return { base: PLATE_SETS[wUnit()].bar, step: 2 * smallestPlate() };
    return { base: 0, step: isKg() ? PROGRESSION.stepKg : PROGRESSION.stepLb };
  }
  const r2 = v => Math.round(v * 100) / 100;
  // The first loadable weight above v (shown unit).
  function loadUp(ex, v) {
    const g = loadGrid(ex);
    if (v < g.base - 1e-9) return g.base;
    return r2(g.base + (Math.floor((v - g.base) / g.step + 1e-9) + 1) * g.step);
  }
  // The last loadable weight below v, or null (the empty bar, or nothing above 0).
  function loadDown(ex, v) {
    const g = loadGrid(ex);
    const k = Math.ceil((v - g.base) / g.step - 1e-9) - 1;
    const to = r2(g.base + k * g.step);
    return k >= 0 && to > 0 && to < v - 1e-9 ? to : null;
  }
  // The loadable weight at or below v, for a worked-out start (never under the bar).
  function loadFloor(ex, v) {
    const g = loadGrid(ex);
    const k = Math.floor((v - g.base) / g.step + 1e-9);
    if (k < 0) return Math.round(v * 2) / 2;   // under the bar: never rounds up (v0.55, Neon review)
    const to = r2(g.base + k * g.step);
    return to > 0 ? to : Math.round(v * 2) / 2;
  }
  // The loadable weight nearest v, for a deload.
  function loadNearest(ex, v) {
    const g = loadGrid(ex);
    const k = Math.max(0, Math.round((v - g.base) / g.step));
    return r2(g.base + k * g.step);
  }
  // Added weight on dips and pull-ups moves in plain steps, through 0 into assist.
  function addStep() { return isKg() ? PROGRESSION.stepKg : PROGRESSION.stepLb; }
  function signedUp(v) { const s = addStep(); return r2((Math.floor(v / s + 1e-9) + 1) * s); }
  function signedDown(v) { const s = addStep(); return r2((Math.ceil(v / s - 1e-9) - 1) * s); }

  // Dips and pull-ups: bodyweight moves that start on BW+ and take added weight.
  function isAddedMove(ex) { return isBwMove(ex) && bwZeroMode(ex) === 'bw-plus'; }
  // A set's added weight in lb: + added, - assist, 0 body weight.
  // An old Free-mode set (v0.49 dropped Free on these moves) is on another
  // scale: NaN, so readSession() leaves it out.
  function signedLoadOf(set) {
    const x = readSetLb(set);
    return x.form === 'signed' || x.form === 'bw' ? x.add : NaN;
  }
  // How to read a set's load for coaching: 0 on bodyweight moves, the signed
  // added weight on dips and pull-ups, else the number typed.
  function loadReader(ex) {
    if (isAddedMove(ex)) return signedLoadOf;
    return ex.weightMode === 'bw' || isBwMove(ex) ? () => 0 : x => Number(enteredOf(x, ex)) || 0;
  }
  // How a coaching weight reads: "195 lb", "BW+25 lb", "Body weight".
  function coachW(ex, lb) {
    const unit = wUnit();
    const n = fmtLoad(shownW(Math.abs(lb)));
    if (isAddedMove(ex)) return lb > 0.01 ? `BW+${n} ${unit}` : lb < -0.01 ? `BW\u2212${n} ${unit}` : 'body weight';
    return `${fmtLoad(shownW(lb))} ${unit}`;
  }

  // "8-12" -> { lo: 8, hi: 12 }; "5" or "10 each side" -> { lo: 5, hi: 5 }.
  // Seconds, "to failure" and "max" have no range: null.
  function repRange(reps) {
    const t = String(reps == null ? '' : reps);
    if (/fail|max|\ds\b|sec/i.test(t)) return null;
    let m = /(\d+)\s*[-\u2013]\s*(\d+)/.exec(t);
    if (m) return { lo: +m[1], hi: Math.max(+m[1], +m[2]) };
    m = /(\d+)/.exec(t);
    return m ? { lo: +m[1], hi: +m[1] } : null;
  }

  // Every logged session of a move, on any day, oldest first: { at, exLog }.
  function moveSessions(exerciseId) {
    const out = [];
    const logs = Store.getLogs();
    Object.keys(logs).forEach(d => [].concat(logs[d] || []).forEach(entry => {
      const e = ((entry && entry.exercises) || []).find(x => x && x.id === exerciseId);
      if (!e || !Array.isArray(e.sets) || !e.sets.length) return;
      const t = Date.parse((entry && (entry.completedAt || entry.date)) || '');
      if (isFinite(t)) out.push({ at: t, exLog: e, rest: entry.rest || 'short' });   // v0.59: no mark = the timers before presets
    }));
    return out.sort((a, b) => a.at - b.at);
  }

  // The weight most of a session's sets used, the heavier on a tie (v0.55).
  // 15, 15, 15 then a tired 10 is 15; warm-ups at 95 and 135 before three
  // sets of 185 are 185.
  function workingLoad(sets, load) {
    const counts = [];
    sets.forEach(x => {
      const w = load(x);
      const c = counts.find(k => Math.abs(k.w - w) < 0.25);   // 184.97 is 185 (a kg round trip)
      if (c) c.n++; else counts.push({ w: w, n: 1 });
    });
    counts.sort((a, b) => b.n - a.n || b.w - a.w);
    return counts.length ? counts[0].w : 0;
  }

  // One logged session of a move, read for coaching. null = no rep sets in it.
  //   w        the working weight (lb; signed added weight on dips and pull-ups)
  //   work     reps of each set at it, in order
  //   changed  it ran another range than today's: the logged target, or on
  //            logs from before v0.52, the best set's reps fall outside it
  //   inRange  for the 2-for-2 and stall checks: the logged target matches, or
  //            on old logs every set at the working weight fits the range
  // angle: read only the incline or decline sets (v0.57.2). By default they
  // are left out, so they never count toward a standard step up or a stall.
  function readSession(exLog, range, load, angle) {
    const sets = ((exLog && exLog.sets) || []).filter(x => x && !x.cardio && angleOf(x) === (angle || '') && (parseInt(x.reps) || 0) > 0 && isFinite(load(x)));
    if (!sets.length) return null;
    const w = workingLoad(sets, load);
    const work = sets.filter(x => Math.abs(load(x) - w) < 0.25).map(x => parseInt(x.reps) || 0);
    const best = Math.max(...work);
    const out = r => r < range.lo - PROGRESSION.inferSlack || r > range.hi + PROGRESSION.inferSlack;
    const was = repRange(exLog.target);
    const same = was ? (was.lo === range.lo && was.hi === range.hi) : null;
    return { w: w, work: work, best: best,
             changed: same !== null ? !same : out(best),
             inRange: same !== null ? same : !work.some(out) };
  }

  // ----- The top set (v0.60) -----
  // One session's standard sets with their loads (lb, signed on dips and
  // pull-ups), read for the opening weight. null = none, or it ran another
  // rep range (the logged target; on logs from before v0.52, no set near it).
  //   top     the heaviest weight that got the target reps (the bottom of the
  //           range or more), or null
  //   varied  not straight sets: it backed off after its heaviest set, or most
  //           sets were lighter than the heaviest
  function readTopSet(ex, exLog, range, load, added) {
    const sets = ((exLog && exLog.sets) || [])
      .filter(x => x && !x.cardio && !angleOf(x) && (parseInt(x.reps) || 0) > 0 && isFinite(load(x)))
      .map(x => ({ w: load(x), reps: parseInt(x.reps) || 0 }));
    if (!sets.length) return null;
    const was = repRange(exLog.target);
    if (was && (was.lo !== range.lo || was.hi !== range.hi)) return null;
    const near = r => !!was || r <= range.hi + PROGRESSION.inferSlack;
    if (!sets.some(x => x.reps >= range.lo - PROGRESSION.inferSlack && near(x.reps))) return null;
    const hits = sets.filter(x => x.reps >= range.lo && near(x.reps)).map(x => x.w);
    const max = Math.max(...sets.map(x => x.w));
    return { sets: sets, top: hits.length ? Math.max(...hits) : null, coached: exLog.coached || null,
             varied: backOffSets(ex, sets, max, added).length > 0 || workingLoad(sets, x => x.w) < max - 0.25 };
  }
  // The sets after the first one at `top` that were a loadable step or more
  // lighter. Lighter sets before it are warm-ups and never count.
  function backOffSets(ex, sets, top, added) {
    const first = sets.findIndex(x => x.w >= top - 0.25);
    return first < 0 ? [] : sets.slice(first + 1).filter(x => warmUpLighter(ex, x.w, top, added));
  }
  // The sets at `top`. A heavier try that came up short isn't one of them; only
  // a session with nothing at `top` itself is read by its heavier sets.
  function atTop(sets, top) {
    const at = sets.filter(x => Math.abs(x.w - top) < 0.25);
    return at.length ? at : sets.filter(x => x.w > top);
  }

  // Where set 1 opens for a lifter whose sets vary, or null for straight sets
  // (and with too little history), where last time's working weight stands.
  //   w        the heaviest weight that got the target reps in at least 2 of
  //            the last 3 sessions, so one bad day or one lucky set changes
  //            nothing. A new weight accepted last time and hit counts at once.
  //            Never lighter than what most of last time's sets held for reps.
  //   reps     the first set at w, the last time it was used
  //   backOff  the weight they drop to after it, when at least 2 of those
  //            sessions put as many sets there as at the top; else null
  function topSetPlan(ex, range, load, added) {
    let win = moveSessions(ex.id).map(x => readTopSet(ex, x.exLog, range, load, added)).filter(Boolean).slice(-PROGRESSION.topWindow);
    // An accepted rebuild starts the count again, so it isn't undone next time.
    const reb = win.map(x => !!x.coached && x.coached.kind === 'deload').lastIndexOf(true);
    if (reb > 0) win = win.slice(reb);
    if (!win.some(x => x.varied)) return null;
    const hits = win.map(x => x.top).filter(w => w !== null).sort((a, b) => b - a);
    const last = win[win.length - 1];
    let w = hits.length >= PROGRESSION.topHits ? hits[PROGRESSION.topHits - 1] : null;
    if (last.coached && last.top !== null && last.top >= last.coached.w - 0.25) w = w === null ? last.coached.w : Math.max(w, last.coached.w);
    if (w === null) return null;
    const most = workingLoad(last.sets, x => x.w), held = atTop(last.sets, most);
    if (most > w && held.length * 2 > last.sets.length && held.filter(x => x.reps >= range.lo).length >= 2) w = most;
    const used = win.filter(x => atTop(x.sets, w).length);
    // Read from each session's own top, so a step up keeps the back-off weight.
    const backs = win.filter(x => x.top !== null).map(x => ({ n: atTop(x.sets, x.top).length, off: backOffSets(ex, x.sets, x.top, added) })).filter(b => b.off.length >= b.n);
    return { w: w, reps: used.length ? atTop(used[used.length - 1].sets, w)[0].reps : range.lo,
             backOff: backs.length >= PROGRESSION.topHits ? workingLoad(backs[backs.length - 1].off, x => x.w) : null };
  }

  // null = no plan (no history, no range, cardio, holds, carries): the old
  // prefill stands. Otherwise:
  //   weight   lb for the weight box, or null to leave it alone
  //   signed   lb of added weight on dips and pull-ups, or null
  //   reps, note
  //   up       { to, reps } a 2-for-2 step up to offer, or null
  //   deload   { to, reps } a stall deload to offer, or null
  //   work     the weight set 1 opens on (lb, signed on dips and pull-ups):
  //            last time's working weight, or the top set's (v0.60)
  //   backOff  the usual back-off weight after a top set, or null (v0.60)
  function progressionPlan(ex, dayId) {
    if (!ex || isCardio(ex) || ex.trackMode === 'time' || ex.timed) return null;
    const range = repRange(ex.reps);
    if (!range) return null;
    const exLog = lastExLog(ex.id, dayId);
    if (!exLog) return null;
    const added = isAddedMove(ex);
    const bwLoad = !added && (ex.weightMode === 'bw' || isBwMove(ex));
    const load = loadReader(ex);
    // v0.57.2: last time all incline (or all decline) is read on that scale.
    const angle = !inclineOk(ex) || readSession(exLog, range, load) ? ''
      : readSession(exLog, range, load, 'incline') ? 'incline' : readSession(exLog, range, load, 'decline') ? 'decline' : '';
    const on = angle === 'incline' ? ' on an incline' : angle === 'decline' ? ' on a decline' : '';
    const s = readSession(exLog, range, load, angle);
    if (!s) return null;
    const varied = bwLoad || angle ? null : topSetPlan(ex, range, load, added);
    const top = varied ? varied.w : s.w;
    const firstReps = varied ? varied.reps : s.work[0];
    const clamp = r => Math.min(range.hi, Math.max(range.lo, r));
    const unit = wUnit();
    const shown = lb => Math.round(shownW(lb) * 10) / 10;
    const plan = { weight: null, signed: added ? top : null, reps: range.lo, note: '', up: null, deload: null, work: top, backOff: varied ? varied.backOff : null };
    if (angle) plan.angle = angle;

    // A logged target decides. On older logs a top set in range does too.
    if (s.changed && !(varied && !repRange(exLog.target))) {
      const top = s.w;   // worked out from last time, as before
      if (added) plan.signed = top;
      plan.work = top; plan.backOff = null;
      // Epley, capped at 12 reps either side: past that it overstates badly (see E1RM_REP_LIMIT).
      const e = r => 1 + Math.min(r, PROGRESSION.epleyCap) / 30;
      if (!bwLoad && !added && top > 0) plan.weight = storedW(loadFloor(ex, shown(top) * e(s.best) / e(range.lo)));
      plan.note = bwLoad || added ? `New rep range: starting at ${range.lo}`
        : `New rep range: worked out from ${fmtLoad(shown(top))} ${unit} \u00d7 ${s.best} last time`;
      return plan;
    }
    const atBw = added && Math.abs(top) < 0.01;
    const day = dayById(dayId);
    // Jonny, Dec 19: dips and pull-ups at body weight add a rep, "unless it's
    // on a split day where added weight makes more sense": a power-goal day
    // with a low rep target.
    const strength = !!day && day.type === 'power' && range.hi <= PROGRESSION.bwAddMaxReps;
    const repClimb = atBw && !strength;
    // Climbing reps past the range (accepted "one more rep") isn't clamped back down.
    plan.reps = repClimb ? Math.max(range.lo, firstReps) : clamp(firstReps);
    // The same weight keeps last time's exact stored number, so kg rounding can't drift it.
    if (!bwLoad && !added && top > 0) plan.weight = top;
    // Opening on another weight than the Last time card shows says why (v0.60).
    plan.note = varied && Math.abs(top - s.w) >= 0.25 ? COACH_TEXT.note.topSet(coachW(ex, top), firstReps)
      : bwLoad ? `Last time ${s.work[0]} reps${on}. Beat it`
      : `Last time ${added ? coachW(ex, top) : fmtLoad(shown(top)) + ' ' + unit} \u00d7 ${firstReps}${on}. Beat it`;
    if (bwLoad || angle || (!added && !(top > 0))) return plan;

    const need = repClimb ? Math.max(range.hi, plan.reps) : range.hi;
    const up = upReady(ex, range, load, top, need, added);
    if (up) {
      if (repClimb) {
        // Dips and pull-ups at body weight: one more rep, not added weight (approved copy).
        plan.up = { to: 0, reps: need + 1, hi: need, lo: range.lo, bwReps: true };
      } else if (atBw) {
        plan.up = { to: storedW(signedUp(0)), reps: range.lo, hi: range.hi, lo: range.lo, bwStrength: true };
      } else {
        const to = added ? signedUp(shown(top)) : loadUp(ex, shown(top));
        plan.up = { to: storedW(to), reps: range.lo, hi: range.hi, lo: range.lo };
      }
      if (up === 'top') plan.up.topSet = true;
    } else if (!added) {
      const d = stallDeload(ex, range, load, top, shown, !!varied);
      if (d) plan.deload = { to: storedW(d.to), reps: range.lo, hi: range.hi, lo: range.lo };
    }
    return plan;
  }

  // v0.55, rule 2: the last two sessions of the move, anywhere, each at this
  // working weight and range, with at least today's sets, all at the top.
  // v0.60: a session that opens on this weight and backs off counts on its top
  // sets alone: all of them at the top of the range, or any one of them when
  // it did as many back-off sets. Returns false, 'all' (every set) or 'top'.
  function upReady(ex, range, load, top, need, added) {
    const n = PROGRESSION.upSessions;
    const last = moveSessions(ex.id).slice(-n);
    if (last.length < n) return false;
    let how = 'all';
    const ok = last.every(x => {
      const s = readSession(x.exLog, range, load);
      if (s && s.inRange && Math.abs(s.w - top) < 0.25 && s.work.length >= ex.sets && s.work.every(r => r >= need)) return true;
      const t = readTopSet(ex, x.exLog, range, load, added);
      if (!t) return false;
      const at = atTop(t.sets, top), off = backOffSets(ex, t.sets, top, added);
      how = 'top';
      return at.length > 0 && off.length > 0 && (at.every(y => y.reps >= need) || (at.length <= off.length && at.some(y => y.reps >= need)));
    });
    return ok && how;
  }

  // v0.53, rule 4: a stall, and where it would drop to. null = no stall (or no
  // lighter weight to drop to). top is last time's working weight in lb; to
  // is the new weight in the shown unit.
  // Reps are counted on the sets at the working weight only (warm-ups and
  // drop sets don't count) and per set, so a 3-set day and a 4-set day of the
  // same move compare fairly. A stall is no gain from one session to the next,
  // twice running: a bad day that you bounce back from is not a stall.
  // v0.60: for a lifter who opens heavy and backs off, the reps counted are all
  // those at the top weight, so adding a second set there is a gain.
  // v0.59, rest presets: short rest costs reps on the later sets, which isn't
  // the weight being too heavy. So all three sessions must have run on the
  // preset in use now (switching starts the count again), and on Short the
  // first working set, the one rest doesn't touch, can clear it: a better
  // first set is a gain, and a first set at the top of the range is no stall.
  function stallDeload(ex, range, load, top, shown, varied) {
    const n = PROGRESSION.stallSessions;
    const last = moveSessions(ex.id).slice(-n);
    if (last.length < n) return null;
    const rest = restPreset();
    if (last.some(x => x.rest !== rest)) return null;
    const perSet = [], firsts = [];
    for (const x of last) {
      if (varied) {
        const t = readTopSet(ex, x.exLog, range, load, false);
        const at = t ? atTop(t.sets, top) : [];
        if (!at.length || at.some(y => y.w > top + 0.25)) return null;   // the weight or the range moved
        perSet.push(at.reduce((a, y) => a + y.reps, 0));
        firsts.push(at[0].reps);
        continue;
      }
      const s = readSession(x.exLog, range, load);
      if (!s || !s.inRange || Math.abs(s.w - top) >= 0.25) return null;   // the weight or the range moved
      perSet.push(s.work.reduce((a, r) => a + r, 0) / s.work.length);
      firsts.push(s.work[0]);
    }
    for (let i = 1; i < perSet.length; i++) if (perSet[i] > perSet[i - 1] + 1e-9) return null;   // a gain: keep going
    if (rest === 'short' && (firsts[n - 1] >= range.hi || firsts[n - 1] > firsts[0])) return null;
    // Every set at the top of the range last time is no plateau, even short of
    // the program's sets (v0.55, Neon review).
    const lastAt = varied ? atTop(readTopSet(ex, last[last.length - 1].exLog, range, load, false).sets, top).map(y => y.reps)
      : (readSession(last[last.length - 1].exLog, range, load) || { work: [0] }).work;
    if (lastAt.every(r => r >= range.hi)) return null;
    const now = shown(top);
    let to = loadNearest(ex, now * PROGRESSION.deload);
    if (to >= now - 1e-9) to = loadDown(ex, now);   // the loadable weight just below
    return to && to > 0 ? { to: to } : null;
  }

  // The last time this move was logged at the reps it has today: the newest
  // such session, on any workout day. v0.61.1: it used to be this day's own
  // last session however old it was, so going back to an old program opened on
  // the weight from back then. With none at these reps, this day's own last
  // session, then the newest anywhere, so a move added from the list still
  // opens on what you did last (v0.32).
  function lastExLog(exerciseId, dayId) {
    const all = moveSessions(exerciseId);
    const onDay = FORGE_DATA.workouts[dayId];
    const ex = ((onDay && onDay.exercises) || []).find(x => x.id === exerciseId) || exDef(exerciseId);
    for (let i = all.length - 1; ex && i >= 0; i--) if (ranSameReps(ex, all[i].exLog)) return all[i].exLog;
    const dayLogs = Store.getLogs()[dayId] || [];
    const own = ((dayLogs.length && dayLogs[dayLogs.length - 1].exercises) || []).find(x => x && x.id === exerciseId);
    if (own && Array.isArray(own.sets) && own.sets.length) return own;
    return all.length ? all[all.length - 1].exLog : null;
  }
  // Did this session run the rep range the move has today? The logged target
  // says; logs from before v0.52 have none, so their reps do (readSession).
  // Holds, carries and "to failure" moves have no range: the same target, or none.
  function ranSameReps(ex, exLog) {
    const range = repRange(ex.reps);
    if (!range) return !exLog.target || exLog.target === ex.reps;
    const was = repRange(exLog.target);
    if (was) return was.lo === range.lo && was.hi === range.hi;
    return ['', 'incline', 'decline'].some(a => {
      const s = readSession(exLog, range, loadReader(ex), a);
      return !!s && !s.changed;
    });
  }

  // v0.55 (backlog 17): the card reads the working weight, the weight most
  // sets used (the heavier on a tie), and counts only the sets at it. Lighter
  // sets after the first working set are drop sets, shown on a line of their
  // own, so a tired last set can't read as the weight you lifted.
  function getPreviousExerciseData(exerciseId, dayId) {
    const exLog = lastExLog(exerciseId, dayId);
    if (!exLog) return null;
    const loadOf = set => { const r = readSetLb(set); return r.form === 'signed' || r.form === 'bw' ? r.add : (Number(r.load) || 0); };
    let rep = exLog.sets.filter(x => x && !x.cardio && (parseInt(x.reps) || 0) > 0);
    // v0.57.2: standard push-ups first; incline or decline sets show only when
    // that was all (the last set's angle), otherwise as counts on their own line.
    const angled = rep.filter(x => angleOf(x));
    const angledOnly = angled.length > 0 && angled.length === rep.length;
    const ang = angledOnly ? angleOf(rep[rep.length - 1]) : '';
    rep = rep.filter(x => angleOf(x) === ang);
    const count = a => angled.filter(x => angleOf(x) === a).length;
    // A bodyweight move's old Free sets are on another scale: read the BW ones (v0.49).
    const bwScale = rep.filter(x => { const f = readSetLb(x).form; return f === 'signed' || f === 'bw'; });
    if (bwScale.length) rep = bwScale;
    const pool = rep.length ? rep : exLog.sets;
    const w = workingLoad(pool, loadOf);
    const work = pool.filter(x => Math.abs(loadOf(x) - w) < 0.25);
    // On BW+ / BW- moves, weight is total load (bodyweight plus or minus the
    // number typed), so a BW-60 set at 185 used to read "125 lb". Read the
    // working set as it was logged instead (v0.29.1).
    const top = work[0] || pool[0];
    const x = top ? readSetLb(top) : null;
    const add = x && x.form === 'signed' ? x.add : null;   // lb, like weight
    const firstWork = pool.indexOf(top);
    const drops = pool.filter((d, i) => i > firstWork && loadOf(d) < w - 0.25);
    const dropW = d => { const r = readSetLb(d); return r.form === 'signed' ? (r.add < 0 ? 'BW-' + fmtLoad(shownW(-r.add)) : 'BW+' + fmtLoad(shownW(r.add))) : r.form === 'bw' ? 'BW' : (r.form === 'pair' ? '2\u00d7' : '') + fmtLoad(shownW(Number(r.load) || 0)); };
    return {
      weight: top ? top.weight : 0,
      add: add,
      // Plain bodyweight sets store bodyweight as weight; they read "BW", not "185 lb".
      label: (add !== null ? (add < 0 ? 'BW-' + fmtLoad(shownW(-add)) : 'BW+' + fmtLoad(shownW(add))) + (ang ? ' ' + ang : '')
        : x && x.form === 'bw' ? (ang === 'incline' ? 'Incline' : ang === 'decline' ? 'Decline' : 'BW') : null),
      angle: ang,
      inclineNote: angledOnly || !angled.length ? null
        : [count('incline') ? `+ ${count('incline')} on an incline` : '', count('decline') ? `+ ${count('decline')} on a decline` : ''].filter(Boolean).join(', '),
      // v0.52.1: "4×5" only when every set hit the same reps; otherwise the reps
      // themselves ("5, 3"), so the card can't disagree with the plan line.
      detail: (() => {
        const r = work.map(s => String(s.repsDisplay || s.reps));
        return r.every(v => v === r[0]) ? `${r.length}×${r[0]}` : r.join(', ');
      })(),
      drop: !drops.length ? null : drops.length === 1 ? COACH_TEXT.lastTime.drop(dropW(drops[0]), drops[0].repsDisplay || drops[0].reps) : COACH_TEXT.lastTime.drops(drops.length)
    };
  }

  // ===== TIME-BASED EXERCISE HELPERS =====
  // A carry's seconds box (v0.48): what's typed, the set being edited, this
  // session's last walk, last session's, else 45 (the middle of 30-60s).
  // Old rep-logged carries have no seconds, so they never seed it.
  const CARRY_DEFAULT_SECS = 45;
  function prevSecs(exerciseId, dayId) {
    const exLog = lastExLog(exerciseId, dayId);
    const timed = exLog ? exLog.sets.filter(x => typeof x.secs === 'number') : [];
    return timed.length ? timed[timed.length - 1].secs : null;
  }
  function carrySeconds(ex, log, editingSet, draft, prev) {
    if (draft && draft.secs !== null) return draft.secs;
    if (editingSet) return typeof editingSet.secs === 'number' ? editingSet.secs : CARRY_DEFAULT_SECS;
    const here = log.sets.filter(x => typeof x.secs === 'number');
    if (here.length) return here[here.length - 1].secs;
    return prev !== null ? prev : CARRY_DEFAULT_SECS;
  }
  function getTimePreviousData(exerciseId, dayId) {
    const exLog = lastExLog(exerciseId, dayId);
    if (!exLog) return null;
    const bestTime = Math.max(...exLog.sets.map(s => parseInt(s.reps) || 0));
    return {
      display: bestTime + 's',
      detail: `${exLog.sets.length} sets`
    };
  }

  function getTimePR(exerciseId) {
    const prs = Store.getPRs();
    if (!prs[exerciseId]) return null;
    const pr = prs[exerciseId];
    if (pr.bestTime) {
      return { display: pr.bestTime + 's', detail: new Date(pr.date).toLocaleDateString() };
    }
    return null;
  }

  // ===== EXERCISE HISTORY (v0.29) =====
  // One history per exercise id, swept across every workout day's logs, so a
  // move that lives on several days (back extension sits on four) reads as one
  // line. The history sheet, the PR-row sparklines and the Trend card all read
  // exerciseHistory(), so they can never disagree with each other.
  //
  // What gets plotted follows what the record measures, not e1RM: most of the
  // program is prescribed above 12 reps, where e1rmOf() returns nothing.
  //   load   free weight and paired dumbbells: top set load (per hand on pairs)
  //   added  BW+ / BW- moves: the bodyweight scale from v0.19 (BW-60 is -60)
  //   reps   pure bodyweight moves: best reps
  //   time   timed holds: best seconds

  // v0.56: the -line shades, so chart dots stay visible in light mode (same colours in dark)
  const HIST_TONE = { power: 'var(--amber-line)', hypertrophy: 'var(--cyan-line)', calisthenics: 'var(--green-line)', core: 'var(--violet-line)', kettlebell: 'var(--rose-line)' };
  const HIST_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const HIST_MIN_POINTS = 3;

  function exDef(id) {
    return allMoveDefs().find(e => e.id === id) || (FORGE_DATA.cardio || []).find(e => e.id === id) || null;
  }

  // One logged set, read the way it was shown when it was logged. On sets from
  // before v0.15 the display text is the only record of the mode.
  function readSet(set) {
    const r = readSetLb(set);
    if (!isKg() || r.form === 'time') return r;
    // kg (v0.45): the same set, every load converted and the text rebuilt.
    // The reps part of the text is kept exactly as it was logged.
    let i = r.label.indexOf(' × ', r.form === 'pair' ? 2 : 0);
    if (i < 0) i = r.label.indexOf(' \u00b7 ');   // a timed carry: "50 · 45s"
    const tail = i >= 0 ? r.label.slice(i) : '';
    const out = Object.assign({}, r, { w: shownW(r.w) });
    if (r.form === 'signed') {
      out.add = shownW(r.add);
      out.label = `BW${out.add < 0 ? '-' : '+'}${fmtLoad(Math.abs(out.add))}${tail}`;
    } else if (r.form === 'pair') {
      out.load = shownW(r.load);
      out.label = `2×${fmtLoad(out.load)}${tail}`;
    } else if (r.form === 'free') {
      out.load = shownW(r.load);
      out.label = `${fmtLoad(out.load)}${tail}`;
    }
    return out;
  }

  // As stored: lb.
  function readSetLb(set) {
    const r = readSetLbRaw(set);
    const a = angleOf(set);
    if (!a) return r;
    // v0.57.2: "Incline × 12" / "Decline × 8", or "BW+10 × 8 decline" with added weight.
    r.angle = a;
    r.label = r.form === 'bw' ? r.label.replace(/^BW/, a === 'incline' ? 'Incline' : 'Decline') : r.label + ' ' + a;
    return r;
  }
  function readSetLbRaw(set) {
    const d = String(set.display || '');
    const reps = parseInt(set.reps) || 0;
    const w = Number(set.weight) || 0;
    const label = d || `${fmtLoad(w)} × ${reps}`;
    let m;
    if ((m = /^BW · (\d+)s$/.exec(d))) return { form: 'time', secs: parseInt(m[1]) || reps, reps: reps, w: 0, label: label };
    if ((m = /^BW([+-])(\d+(?:\.\d+)?)\s/.exec(d))) return { form: 'signed', add: (m[1] === '-' ? -1 : 1) * parseFloat(m[2]), reps: reps, w: w, label: label };
    if (/^BW ×/.test(d)) return { form: 'bw', add: 0, reps: reps, w: w, label: label };
    // A timed carry (v0.48) stores 0 reps and its seconds in secs; v0.52
    // tags it so history, trends and recaps can read it.
    const secs = typeof set.secs === 'number' ? { timed: true, secs: set.secs } : {};
    if ((m = /^2×(\d+(?:\.\d+)?)\s/.exec(d))) return Object.assign({ form: 'pair', load: parseFloat(m[1]), reps: reps, w: w, label: label }, secs);
    return Object.assign({ form: 'free', load: typeof set.entered === 'number' ? set.entered : w, reps: reps, w: w, label: label }, secs);
  }

  function historyKind(ex, raw) {
    const any = form => raw.some(s => s.sets.some(x => x.form === form));
    if ((ex && ex.trackMode === 'time') || (!ex && any('time'))) return 'time';
    if (raw.some(s => s.sets.some(x => x.timed))) return 'carry';   // v0.52: timed sets; old rep-logged carries read as before
    if (any('signed') || (ex && (ex.weightMode === 'bw-plus' || ex.weightMode === 'bw-minus'))) return 'added';
    if ((ex && ex.weightMode === 'bw') || (!ex && any('bw') && !any('free') && !any('pair'))) return 'reps';
    return 'load';
  }

  // The number a set ranks by, or null when the set doesn't belong on this
  // scale (a Free-mode set inside a BW- history, say).
  function histScore(kind, x) {
    if (kind === 'time') return x.form === 'time' ? x.secs : null;
    if (kind === 'reps') return x.reps;
    if (kind === 'added') return (x.form === 'signed' || x.form === 'bw') ? x.add : null;
    if (kind === 'carry') return (x.form === 'free' || x.form === 'pair') ? x.load : null;
    if (x.form === 'free' || x.form === 'pair') return x.load;
    return x.form === 'bw' ? 0 : null;
  }

  // Volume: load moved for weighted work (both hands on pairs; bodyweight minus
  // assist on BW- moves, which is why it sags when bodyweight drops), total
  // reps for bodyweight moves, total seconds for holds.
  function histVolume(kind, sets) {
    return sets.reduce((sum, x) => {
      if (kind === 'time') return sum + (x.secs || 0);
      if (kind === 'carry') return sum + (x.timed ? x.secs : 0);   // total time under load
      if (kind === 'reps') return sum + x.reps;
      if (kind === 'added') return sum + x.w * x.reps;
      return sum + (x.form === 'pair' ? 2 * x.load : (x.load || 0)) * x.reps;
    }, 0);
  }

  function histBetter(a, b) {
    return a.score > b.score || (a.score === b.score && a.reps > b.reps);
  }

  function exerciseHistory(id) {
    const ex = exDef(id);
    const logs = Store.getLogs();
    const raw = [];
    let name = ex ? ex.name : id;
    Object.keys(logs).forEach(dayId => {
      [].concat(logs[dayId] || []).forEach(entry => {
        const exLog = (entry.exercises || []).find(e => e && e.id === id);
        if (!exLog || !Array.isArray(exLog.sets)) return;
        const sets = exLog.sets.map(readSet).filter(x => x.reps > 0 || (x.timed && x.secs > 0));
        if (!sets.length) return;
        const iso = entry.completedAt || entry.date;
        const t = Date.parse(iso);
        if (!isFinite(t)) return;
        if (!ex && exLog.name) name = exLog.name;
        raw.push({ t: t, iso: iso, dayId: entry.dayId || dayId, sets: sets });
      });
    });
    raw.sort((a, b) => a.t - b.t);

    const kind = historyKind(ex, raw);
    let best = null;
    const sessions = [], inclineSessions = [];
    // v0.57.2: incline and decline sets are their own scale. A session is scored
    // on its standard sets; one with none is listed apart (inclineSessions),
    // never on the chart, the trend, the recap's compare or the records.
    const scoreTop = sets => {
      let top = null;
      sets.forEach(x => {
        const score = histScore(kind, x);
        if (score === null) return;
        const cand = { score: score, reps: x.timed ? x.secs : x.reps, x: x };
        if (!top || histBetter(cand, top)) top = cand;
      });
      return top;
    };
    raw.forEach(s => {
      const full = s.sets.filter(x => !x.angle);
      if (!full.length) {
        const top = scoreTop(s.sets);
        if (!top) return;
        const day = dayById(s.dayId);
        inclineSessions.push(Object.assign(s, {
          top: top, isPR: false, incline: true, vol: Math.round(histVolume(kind, s.sets)),
          tone: HIST_TONE[toneClass(day || { type: 'power' })],
          dayName: day ? day.name : s.dayId
        }));
        return;
      }
      let top = null;
      full.forEach(x => {
        const score = histScore(kind, x);
        if (score === null) return;
        // A carry at the same load ranks by time (v0.52).
        const cand = { score: score, reps: x.timed ? x.secs : x.reps, x: x };
        if (!top || histBetter(cand, top)) top = cand;
      });
      if (!top) return;
      const isPR = best !== null && histBetter(top, best);
      if (best === null || histBetter(top, best)) best = top;
      const day = dayById(s.dayId);
      sessions.push(Object.assign(s, {
        top: top, isPR: isPR, vol: Math.round(histVolume(kind, full)),
        tone: HIST_TONE[toneClass(day || { type: 'power' })],
        dayName: day ? day.name : s.dayId
      }));
    });
    const paired = !!(ex && ex.pair) || sessions.some(s => s.sets.some(x => x.form === 'pair'));
    return { id: id, ex: ex, name: name, kind: kind, paired: paired, sessions: sessions, inclineSessions: inclineSessions };
  }

  function histTopLabel(kind, s) {
    return kind === 'time' ? s.top.x.secs + 's' : s.top.x.label;
  }

  function histDate(t) {
    const d = new Date(t);
    return `${HIST_MON[d.getMonth()]} ${d.getDate()}`;
  }

  function histVolLabel(kind, v) {
    if (kind === 'time' || kind === 'carry') return v + 's';
    if (kind === 'reps') return String(v);
    return v.toLocaleString('en-US');
  }

  // Change from session a to session b. long reads in the sheet, short fits
  // the Trend card. dir is up / down / flat.
  function histDelta(h, metric, a, b) {
    const since = ' since ' + histDate(a.t);
    const out = (dir, long, short) => ({ dir: dir, long: long, short: short });
    if (metric === 'volume') {
      if (!a.vol) return out('flat', 'Volume' + since, '→ level');
      const pct = Math.round((b.vol - a.vol) / a.vol * 100);
      if (!pct) return out('flat', 'Volume level' + since, '→ level');
      return out(pct > 0 ? 'up' : 'down', `${pct > 0 ? '↑ +' : '↓ −'}${Math.abs(pct)}% volume${since}`, `${pct > 0 ? '↑' : '↓'} ${Math.abs(pct)}%`);
    }
    const diff = Math.round((b.top.score - a.top.score) * 10) / 10;
    const dr = b.top.reps - a.top.reps;
    const rp = n => (Number(n) === 1 ? 'rep' : 'reps');   // "1 rep", not "1 reps" (v0.35)
    const up = diff > 0 ? '↑' : '↓';
    const amt = fmtLoad(Math.abs(diff));
    if (h.kind === 'time') {
      if (!diff) return out('flat', 'Level' + since, '→ level');
      return out(diff > 0 ? 'up' : 'down', `${up} ${diff > 0 ? '+' : '−'}${amt}s longest hold${since}`, `${up} ${amt}s`);
    }
    if (h.kind === 'reps') {
      if (!diff) return out('flat', 'Level' + since, '→ level');
      return out(diff > 0 ? 'up' : 'down', `${up} ${diff > 0 ? '+' : '−'}${amt} ${rp(amt)} best set${since}`, `${up} ${amt} ${rp(amt)}`);
    }
    if (diff) {
      let long;
      if (h.kind === 'added') {
        const s0 = a.top.score, s1 = b.top.score;
        if (s0 < 0 && s1 <= 0) long = `${amt} ${wUnit()} ${diff > 0 ? 'less' : 'more'} assist`;
        else if (s0 >= 0 && s1 >= 0) long = `${amt} ${wUnit()} ${diff > 0 ? 'more' : 'less'} added`;
        else long = `${amt} ${wUnit()}, ${diff > 0 ? 'past' : 'back under'} bodyweight`;
        long = `${up} ${long}${since}`;
      } else {
        long = `${up} ${diff > 0 ? '+' : '−'}${amt} ${wUnit()} top set${h.paired ? ' per hand' : ''}${since}`;
      }
      return out(diff > 0 ? 'up' : 'down', long, `${up} ${amt} ${wUnit()}`);
    }
    if (!dr) return out('flat', 'Level' + since, '→ level');
    const ru = dr > 0 ? '↑' : '↓';
    // An old carry logged as reps against a timed one: no honest number to give.
    if (h.kind === 'carry' && !!a.top.x.timed !== !!b.top.x.timed) return out('flat', 'Same load' + since, '→ same load');
    if (h.kind === 'carry') return out(dr > 0 ? 'up' : 'down', `${ru} ${dr > 0 ? '+' : '−'}${Math.abs(dr)}s at the same load${since}`, `${ru} ${Math.abs(dr)}s`);
    return out(dr > 0 ? 'up' : 'down', `${ru} ${dr > 0 ? '+' : '−'}${Math.abs(dr)} ${rp(Math.abs(dr))} at the same load${since}`, `${ru} ${Math.abs(dr)} ${rp(Math.abs(dr))}`);
  }

  // The Trend card: change over the last three sessions of this move, from any
  // workout day. Replaces the old per-day e1RM percentage (v0.29).
  function historyTrend(exerciseId) {
    const h = exerciseHistory(exerciseId);
    const recent = h.sessions.slice(-3);
    if (recent.length < 2) return { has: h.sessions.length > 0 || h.inclineSessions.length > 0, t: null };
    const d = histDelta(h, 'load', recent[0], recent[recent.length - 1]);
    return { has: true, t: { direction: d.dir, value: d.short, detail: `${recent.length} sessions` } };
  }

  // Tiny trend line for a PR row: the last 8 sessions' top values.
  function histSparkline(h) {
    const vals = h.sessions.slice(-8).map(s => s.top.score);
    if (vals.length < 2) return '<span class="pr-spark" aria-hidden="true"></span>';
    const lo = Math.min(...vals), hi = Math.max(...vals), span = (hi - lo) || 1, n = vals.length;
    const pts = vals.map((v, i) => [Math.round((2 + i * 44 / (n - 1)) * 10) / 10, Math.round((17 - (v - lo) / span * 14) * 10) / 10]);
    const last = pts[n - 1];
    return `<svg class="pr-spark" width="48" height="20" viewBox="0 0 48 20" aria-hidden="true">
      <polyline points="${pts.map(p => p.join(',')).join(' ')}" fill="none" stroke="var(--text-faint)" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${last[0]}" cy="${last[1]}" r="2" fill="var(--text-secondary)"/></svg>`;
  }

  function histScale(lo, hi) {
    const raw = (hi - lo) / 5;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw - 1e-9);
    return { lo: Math.floor(lo / step + 1e-9) * step, hi: Math.ceil(hi / step - 1e-9) * step, step: step };
  }

  // The chart, hand-drawn in SVG: no library, so it works offline in the gym.
  // x is by date, not session number, so a two-week layoff looks like one.
  function histChart(h, vis, metric, x0, sel, W) {
    const H = 196, PL = 40, PR = W - 12, PT = 20, PB = H - 28;
    const valOf = s => metric === 'volume' ? s.vol : s.top.score;
    const vals = vis.map(valOf);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const fromZero = metric === 'volume';
    if (fromZero) lo = 0;
    else if (h.kind === 'added') { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    else { const pad = (hi - lo) || Math.max(Math.abs(hi) * 0.2, 4); lo = Math.max(0, lo - pad * 0.25); hi = hi + pad * 0.15; }
    if (hi === lo) { if (fromZero || lo === 0) hi = lo + 10; else { const p = Math.abs(lo) * 0.1 || 5; lo -= p; hi += p; } }
    const sc = histScale(lo, hi);
    const x1 = Date.now();
    const xOf = t => Math.round((PL + 10 + (t - x0) / Math.max(1, x1 - x0) * (PR - PL - 20)) * 10) / 10;
    const yOf = v => Math.round((PB - (v - sc.lo) / (sc.hi - sc.lo) * (PB - PT)) * 10) / 10;

    let grid = '';
    for (let v = sc.lo; v <= sc.hi + 1e-9; v += sc.step) {
      const r = Math.round(v * 100) / 100;
      const bw = h.kind === 'added' && metric !== 'volume' && r === 0;
      const label = metric === 'volume'
        ? (r >= 1000 ? fmtLoad(r / 1000) + 'k' : String(r))
        : (bw ? 'BW' : fmtLoad(r));
      const y = yOf(r);
      grid += `<line class="hist-grid${bw ? ' bw' : ''}" x1="${PL - 2}" x2="${W}" y1="${y}" y2="${y}"/>` +
              `<text class="hist-tick${bw ? ' bw' : ''}" x="${PL - 8}" y="${y + 3}" text-anchor="end">${label}</text>`;
    }

    let months = '';
    const m0 = new Date(x0);
    for (let d = new Date(m0.getFullYear(), m0.getMonth() + 1, 1); d.getTime() <= x1; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      months += `<text class="hist-month" x="${xOf(d.getTime())}" y="${H - 8}" text-anchor="middle">${HIST_MON[d.getMonth()].toUpperCase()}</text>`;
    }

    const pts = vis.map(s => ({ s: s, cx: xOf(s.t), cy: yOf(valOf(s)) }));
    const path = pts.map((p, i) => `${i ? 'L' : 'M'} ${p.cx} ${p.cy}`).join(' ');
    const selPt = pts.find(p => p.s === sel);
    const guide = selPt ? `<line class="hist-guide" x1="${selPt.cx}" x2="${selPt.cx}" y1="${PT - 8}" y2="${PB}"/>` : '';

    // Rep labels on sessions a day or two apart would print on top of each
    // other. Walk newest to oldest and keep a label only with room around it.
    const showLab = new Set();
    let lx = Infinity, ly = 0;
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      if (lx - p.cx >= 24 || Math.abs(ly - p.cy) >= 14) { showLab.add(p); lx = p.cx; ly = p.cy; }
    }
    const dots = pts.map(p => {
      const on = p.s === sel;
      const ring = on ? `<circle cx="${p.cx}" cy="${p.cy}" r="8.5" fill="none" stroke="var(--text-primary)" stroke-width="1.5"/>`
        : (metric !== 'volume' && p.s.isPR ? `<circle cx="${p.cx}" cy="${p.cy}" r="7.5" fill="none" stroke="${p.s.tone}" stroke-width="1.5"/>` : '');
      const lab = metric !== 'volume' && (h.kind === 'load' || h.kind === 'added') && showLab.has(p)
        ? `<text class="hist-rep" x="${p.cx}" y="${p.cy - 12}" text-anchor="middle">×${p.s.top.reps}</text>` : '';
      return `<g class="hist-pt" onclick="FORGE.histPick(${p.s.t})">
        <circle cx="${p.cx}" cy="${p.cy}" r="18" fill="transparent"/>${ring}
        <circle cx="${p.cx}" cy="${p.cy}" r="${on ? 5.5 : 4.5}" fill="${p.s.tone}"/>${lab}</g>`;
    }).join('');

    const aria = `${h.name}, ${metric === 'volume' ? 'volume' : 'best set'} per session, ${vis.length} sessions`;
    return `<svg class="hist-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${aria}">
      ${grid}${months}${guide}<path class="hist-line" d="${path}"/>${dots}</svg>`;
  }

  function renderHistory() {
    const hs = state.hist;
    if (!hs) return;
    const content = document.getElementById('info-panel-content');
    const panel = document.getElementById('info-panel');
    if (!content || !panel) return;
    const h = exerciseHistory(hs.id);
    const metric = state.histMetric || 'load';
    const range = state.histRange || 'all';

    let cut = null;
    if (range !== 'all') {
      const d = new Date();
      d.setMonth(d.getMonth() - (range === '3m' ? 3 : 6));
      d.setHours(0, 0, 0, 0);
      cut = d.getTime();
    }
    const vis = cut === null ? h.sessions : h.sessions.filter(s => s.t >= cut);
    // v0.57.2: incline-only sessions are listed and can be picked, but stay off the chart.
    const incVis = (h.inclineSessions || []).filter(s => cut === null || s.t >= cut);
    const listed = vis.concat(incVis).sort((a, b) => a.t - b.t);
    const sel = listed.find(s => s.t === hs.sel) || vis[vis.length - 1] || listed[listed.length - 1] || null;

    // The record line uses the stored record, the same one the PRs tab shows.
    const pr = Store.getPRs()[hs.id];
    let recTxt = '';
    if (pr) {
      const txt = r => (r.mode === 'time' || r.isTime) ? `${r.bestTime}s` : r.mode === 'reps' ? `${r.bestReps} reps` : prSetDisplay(r);
      // v0.61.3: the weighted and the plain one, each with its own date.
      recTxt = recsOf(pr).map(r => `Record <b>${txt(r)}</b>${r.date ? ' \u00b7 ' + histDate(Date.parse(r.date)) : ''}`).join('<br>');
    }

    const seg = (items, cur, fn) => items.map(([id, label]) =>
      `<button class="hist-seg-btn${id === cur ? ' active' : ''}" aria-pressed="${id === cur}" onclick="FORGE.${fn}('${id}')">${label}</button>`).join('');

    const loadUnit = h.kind === 'time' ? 'longest hold' : h.kind === 'reps' ? 'best set' : h.paired ? 'top set · per hand' : 'top set';
    const volUnit = h.kind === 'time' || h.kind === 'carry' ? 'total time' : h.kind === 'reps' ? 'total reps' : h.paired ? `${wUnit()} moved · both hands` : `${wUnit()} moved`;

    let readout = '';
    if (sel) {
      const delta = vis.length >= 2 ? histDelta(h, metric, vis[0], vis[vis.length - 1]) : null;
      readout = `
        <div class="hist-readout">
          <div class="hist-big"><span>${metric === 'volume' ? histVolLabel(h.kind, sel.vol) : histTopLabel(h.kind, sel)}</span><small>${metric === 'volume' ? volUnit : loadUnit}</small></div>
          <div class="hist-meta">${histDate(sel.t)} · ${sel.dayName} · ${sel.sets.length} set${sel.sets.length === 1 ? '' : 's'}</div>
          <div class="hist-delta ${sel.incline ? '' : delta ? delta.dir : ''}">${sel.incline ? `On ${sel.top.x.angle === 'decline' ? 'a decline' : 'an incline'}: not on the chart or in records` : delta ? delta.long : 'One session in this range'}</div>
        </div>`;
    }

    const W = Math.max(280, Math.min(panel.clientWidth || window.innerWidth, 480) - 40);
    let chart;
    if (vis.length >= HIST_MIN_POINTS) {
      chart = histChart(h, vis, metric, cut === null ? h.sessions[0].t - 6 * 864e5 : cut, sel, W);
    } else {
      chart = `<div class="hist-empty">
        <div>Chart starts at ${HIST_MIN_POINTS} sessions</div>
        <span>${vis.length ? `${vis.length} logged in this range` : h.sessions.length ? 'None logged in this range' : 'Nothing logged for this move yet'}</span>
      </div>`;
    }

    let note = '';
    if (metric === 'volume' && h.kind === 'added') {
      note = 'Volume here is your bodyweight minus the assist, times reps, so it drops when you lose weight even as the assist comes off.';
    } else if (metric === 'volume' && h.kind === 'load' && vis.some(s => s.sets.some(x => !x.load))) {
      note = 'Bodyweight sets count as zero load, so volume only sees the added weight.';
    }

    const pills = sel ? sel.sets.map(x =>
      `<span class="hist-pill${x === sel.top.x ? ' top' : ''}">${h.kind === 'time' ? x.secs + 's' : x.label}</span>`).join('') : '';

    const rows = listed.slice().reverse().map(s => `
      <button class="hist-row${s === sel ? ' active' : ''}${s.incline ? ' incline' : ''}" aria-pressed="${s === sel}" onclick="FORGE.histPick(${s.t})">
        <span class="hist-row-date">${histDate(s.t)}</span>
        <span class="hist-row-code" style="color:${s.tone.replace('-line', '-ink')}">${s.dayName}</span>
        <span class="hist-row-top">${histTopLabel(h.kind, s)}</span>
        <span class="hist-row-vol">${histVolLabel(h.kind, s.vol)}</span>
      </button>`).join('');

    panel.classList.remove('power', 'hypertrophy', 'calisthenics', 'core', 'kettlebell');
    content.innerHTML = `
      <div class="hist">
        <div class="hist-head">
          <div class="info-panel-title">${h.name}</div>
          ${recTxt ? `<div class="hist-record">${recTxt}</div>` : ''}
        </div>
        <div class="hist-controls">
          <div class="hist-seg" role="group" aria-label="Measure">${seg([['load', h.kind === 'time' ? 'Best' : h.kind === 'reps' ? 'Reps' : 'Load'], ['volume', 'Volume']], metric, 'histMetric')}</div>
          <div class="hist-seg hist-range" role="group" aria-label="Range">${seg([['3m', '3M'], ['6m', '6M'], ['all', 'All']], range, 'histRange')}</div>
        </div>
        ${readout}
        ${chart}
        ${note ? `<div class="hist-note">${note}</div>` : ''}
        ${sel ? `<div class="hist-sets"><div class="hist-label">Sets · ${histDate(sel.t)}</div><div class="hist-pills">${pills}</div></div>` : ''}
        ${rows ? `<div class="hist-list">
          <div class="sheet-section-label hist-list-head"><span>Sessions</span><span>${h.kind === 'time' || h.kind === 'reps' ? 'Best · total' : h.kind === 'carry' ? 'Top set · time' : 'Top set · vol'}</span></div>
          ${rows}
        </div>` : ''}
      </div>`;
  }

  function openHistory(exerciseId) {
    if (!exerciseId) return;
    state.hist = { id: exerciseId, sel: null };
    if (window.ForgeFigures) window.ForgeFigures.stopAll();
    renderHistory();
    showPanel('info-panel');
    const panel = document.getElementById('info-panel');
    if (panel) panel.scrollTop = 0;
  }

  function histMetric(m) { state.histMetric = m === 'volume' ? 'volume' : 'load'; renderHistory(); }
  function histRange(r) { state.histRange = (r === '3m' || r === '6m') ? r : 'all'; if (state.hist) state.hist.sel = null; renderHistory(); }
  function histPick(t) { if (state.hist) { state.hist.sel = Number(t); renderHistory(); } }

  function checkAndUpdateTimePR(exerciseId, exerciseName, seconds) {
    const prs = Store.getPRs();
    const prev = prs[exerciseId];
    const isFirst = !prev || !prev.bestTime;
    if (isFirst || seconds > prev.bestTime) {
      prs[exerciseId] = {
        name: exerciseName,
        mode: 'time',
        bestTime: seconds,
        date: new Date().toISOString(),
        isTime: true,
        prVersion: 2
      };
      Store.savePRs(prs);
      return isFirst ? false : prev;   // first entry records silently; a beaten record is handed back
    }
    return false;
  }

  // ===== REST TIMER =====
  // Counts down from a fixed end TIMESTAMP instead of subtracting 1 per tick.
  // Phones throttle background timers, so the old way silently paused when the
  // screen locked. Clock math can't drift: remaining = endAt minus now.
  function startTimer(duration) {
    stopTimer();
    state.timerRemaining = duration;
    state.timerTotal = duration;
    state.timerEndAt = Date.now() + duration * 1000;
    state.timerRunning = true;
    scheduleRestSounds();
    syncTimerUI();
    state.timerInterval = setInterval(() => {
      const msLeft = state.timerEndAt - Date.now();
      state.timerRemaining = Math.max(0, Math.round(msLeft / 1000));
      syncTimerUI();
      // Buzz once, just before the first pip, so it lines up with the sound.
      if (!restBuzzed && msLeft <= 3600) {
        restBuzzed = true;
        buzzCountdown(msLeft);
      }
      if (msLeft <= 0) {
        stopTimer(true);   // true = let the final tone and buzz finish
        const display2 = document.getElementById('timer-display');
        if (display2) display2.textContent = 'Done!';
      }
    }, 500);
  }

  // Updates the rest timer on screen without re-rendering the page, so
  // numbers you have typed but not saved yet are left alone.
  function syncTimerUI() {
    const running = state.timerRunning;
    const box = document.getElementById('rest-timer');
    if (!box) return;
    box.classList.toggle('active', running);
    const display = document.getElementById('timer-display');
    if (display && running) display.textContent = formatTime(state.timerRemaining);
    const label = document.getElementById('timer-label');
    if (label) label.textContent = running ? 'Resting' : 'Rest';
    const badge = document.getElementById('timer-badge');
    if (badge) badge.textContent = running ? 'Stop' : (badge.dataset.label || 'Start');
    const ext = document.getElementById('timer-extend');
    if (ext) ext.hidden = !running;
    const bar = document.getElementById('timer-bar');
    if (bar) bar.style.width = (running && state.timerTotal ? Math.round(100 * state.timerRemaining / state.timerTotal) : 0) + '%';
  }

  // +15s: pushes the end time out. Works because the timer is clock-based.
  // The countdown is booked against the old end time, so rebook it.
  function extendTimer(sec) {
    if (!state.timerRunning) return;
    state.timerEndAt += sec * 1000;
    state.timerTotal = (state.timerTotal || 0) + sec;
    state.timerRemaining = Math.max(0, Math.round((state.timerEndAt - Date.now()) / 1000));
    scheduleRestSounds();
    syncTimerUI();
  }

  // finished = true only when the rest ran out on its own. Then the final
  // tone, booked for exactly zero, is allowed to play. Every other stop
  // (Stop button, saving a set, leaving the exercise) silences it.
  function stopTimer(finished) {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
    if (finished === true) { restSounds = []; restBuzzed = false; }
    else cancelRestSounds();
    state.timerRunning = false;
    syncTimerUI();
  }

  function toggleTimer(duration) {
    if (state.timerRunning) {
      stopTimer();
      const display = document.getElementById('timer-display');
      if (display) display.textContent = formatTime(duration);
    } else {
      startTimer(duration);
    }
  }

  // ===== REST COUNTDOWN (v0.26) =====
  // Pips at 3, 2 and 1 seconds left, then three quick high beeps on zero.
  // All of it is booked on the audio clock the moment the rest starts, so
  // it lands on the exact second even if the phone slows the page down.
  // The vibration can't be booked that far ahead (browsers cap a pattern
  // at 10 s per step), so it goes out once, 3.6 s before the end.
  // v0.26: about 10 dB louder and pitched up into the 2 to 3 kHz band,
  // where ears are sharpest and music is thinnest. It has its own path to
  // the speaker with a limiter, because the shared effects compressor
  // would squash any boost straight back down.
  let restSounds = [];     // booked tones, kept so they can be cancelled
  let restBuzzed = false;  // has this rest's vibration gone out yet
  let restBus = null;      // the alert's own path to the speaker
  let restOut = null;      // its level control, so a volume change applies at once
  // v0.27: the level is a setting (Settings > Rest alert volume), 0 to 10.
  // 10 is the v0.26 level, which peaks just under full scale after the
  // limiter. Each step down is 2.5 dB; 0 is silent (the vibration stays).
  // The default, 8, is 5 dB under v0.26 and still about 5 dB over v0.21.
  const REST_MAX = 0.5, REST_STEP_DB = 2.5, REST_VOL_DEFAULT = 8;
  function restVolume() {
    const v = Store.getSettings().restVolume;
    return typeof v === 'number' ? clampVol(v) : REST_VOL_DEFAULT;
  }
  function clampVol(v) { return Math.max(0, Math.min(10, Math.round(v))); }
  function restGain(v) { return v <= 0 ? 0 : REST_MAX * Math.pow(10, -(10 - v) * REST_STEP_DB / 20); }

  function cancelRestSounds() {
    restSounds.forEach(o => { try { o.stop(); } catch (e) {} });
    restSounds = [];
    // Only cancel a vibration that actually went out.
    if (restBuzzed) { try { navigator.vibrate(0); } catch (e) {} }
    restBuzzed = false;
  }

  // Built once: low-pass, level, limiter, speaker.
  function getRestBus(ctx) {
    if (restBus) return restBus;
    const lp = ctx.createBiquadFilter();   // takes the fizz off the square wave
    lp.type = 'lowpass';
    lp.frequency.value = 6000;
    const out = ctx.createGain();
    out.gain.value = restGain(restVolume());
    restOut = out;
    const lim = ctx.createDynamicsCompressor();  // safety net against clipping
    lim.threshold.value = -3;
    lim.knee.value = 0;
    lim.ratio.value = 20;
    lim.attack.value = 0.001;
    lim.release.value = 0.05;
    lp.connect(out); out.connect(lim); lim.connect(ctx.destination);
    restBus = lp;
    return restBus;
  }

  // One square-wave beep: sharp start, flat top, quick fade.
  function restBeep(ctx, bus, t, freq, len) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'square';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(1, t + 0.005);
    g.gain.setValueAtTime(1, t + len - 0.01);
    g.gain.linearRampToValueAtTime(0.0001, t + len);
    o.connect(g); g.connect(bus);
    o.start(t); o.stop(t + len + 0.02);
    restSounds.push(o);
  }

  function scheduleRestSounds() {
    cancelRestSounds();
    try {
      const ctx = getAudio();   // the one shared audio context
      if (!ctx) return;
      const bus = getRestBus(ctx);
      if (restVolume() === 0) return;   // silent: the vibration still goes out
      const now = ctx.currentTime;
      const secLeft = (state.timerEndAt - Date.now()) / 1000;
      // Pips: 2000 Hz, short.
      [3, 2, 1].forEach(k => {
        const t = now + secLeft - k;
        if (t >= now) restBeep(ctx, bus, t, 2000, 0.1);
      });
      // Zero: 3000 Hz, beep-beep-beep. A pulse cuts through music
      // better than one held tone.
      const t = now + Math.max(0, secLeft);
      [0, 0.2, 0.4].forEach(d => restBeep(ctx, bus, t + d, 3000, 0.14));
    } catch (e) {}
  }

  // One vibration pattern covering the whole countdown: short buzzes on the
  // pips, a long one on zero. Patterns alternate buzz, pause, buzz, so it
  // starts with a 0 ms buzz to open on a pause. Screen-on only: browsers
  // refuse to vibrate a page that isn't showing.
  function buzzCountdown(msLeft) {
    try {
      if (!navigator.vibrate || !restVibrateOn()) return;
      const marks = [3000, 2000, 1000, 0].map(k => msLeft - k).filter(a => a >= 0);
      const pattern = [0];
      let cursor = 0;
      marks.forEach((a, i) => {
        const len = i === marks.length - 1 ? 500 : 100;
        pattern.push(Math.max(0, Math.round(a - cursor)), len);
        cursor = a + len;
      });
      navigator.vibrate(pattern);
    } catch (e) {}
  }

  function formatTime(seconds) {
    if (seconds <= 0) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  // ===== WEIGHT INPUT HELPERS =====
  function adjWeight(amount) {
    state.savedAt = null;   // a changed number is a new set, not a double tap
    const input = document.getElementById('weight-input');
    if (!input) return;
    const current = parseFloat(input.value) || 0;
    const ex = activeExercises()[state.currentExerciseIndex];
    if (isBwMove(ex) && state.bw) {
      // One scale through zero: + steps toward added weight, − toward
      // assistance. A typed number with no sign yet only changes size.
      const b = state.bw;
      const current = Math.abs(parseFloat(input.value) || 0);   // the sign is kept in b
      const step = Math.sign(amount) * wStep();
      if (b.pending) {
        const n = Math.max(0, Math.round((current + step) * 100) / 100);
        input.value = n;
        if (n === 0) b.pending = false;
      } else {
        const v = Math.round(((b.sign || 0) * current + step) * 100) / 100;
        b.sign = Math.sign(v);
        input.value = Math.abs(v);
      }
      bwRefresh();
      return;
    }
    // amount carries the direction; the step is 5 lb or 2.5 kg (v0.45).
    input.value = Math.max(0, Math.round((current + Math.sign(amount) * wStep()) * 100) / 100);
    updatePairTotal();
  }

  function adjSeconds(amount) {
    state.savedAt = null;   // a changed number is a new set, not a double tap
    const input = document.getElementById('seconds-input');
    if (!input) return;
    const current = parseInt(input.value) || 0;
    input.value = Math.max(0, current + amount);
    numberGiven(input.id);
  }

  // ===== STOPWATCH =====
  function toggleStopwatch() {
    if (state.stopwatchRunning) {
      stopStopwatch();
      // Fill the seconds input with elapsed time — NO re-render, just update DOM directly
      const input = document.getElementById('seconds-input');
      if (input) input.value = state.stopwatchElapsed;
      numberGiven('seconds-input');
      // Reset widget appearance without rebuilding the page
      const display = document.getElementById('stopwatch-display');
      if (display) display.textContent = formatTime(state.stopwatchElapsed);
      const widget = document.getElementById('stopwatch-widget');
      if (widget) {
        widget.classList.remove('running');
        const icon = widget.querySelector('.stopwatch-icon');
        if (icon) { icon.classList.remove('ti-player-stop'); icon.classList.add('ti-player-play'); }
      }
    } else {
      startStopwatch();
    }
  }

  function startStopwatch() {
    state.stopwatchRunning = true;
    state.stopwatchStart = Date.now();
    state.stopwatchElapsed = 0;
    state.stopwatchInterval = setInterval(() => {
      state.stopwatchElapsed = Math.round((Date.now() - state.stopwatchStart) / 1000);
      const display = document.getElementById('stopwatch-display');
      if (display) display.textContent = formatTime(state.stopwatchElapsed);
      // Pulse the widget
      const widget = document.getElementById('stopwatch-widget');
      if (widget && !widget.classList.contains('running')) widget.classList.add('running');
    }, 250);
    // Update UI immediately
    const display = document.getElementById('stopwatch-display');
    if (display) display.textContent = '0:00';
    const widget = document.getElementById('stopwatch-widget');
    if (widget) widget.classList.add('running');
    const icon = widget ? widget.querySelector('.stopwatch-icon') : null;
    if (icon) { icon.classList.remove('ti-player-play'); icon.classList.add('ti-player-stop'); }
  }

  function stopStopwatch() {
    if (state.stopwatchInterval) {
      clearInterval(state.stopwatchInterval);
      state.stopwatchInterval = null;
    }
    if (state.stopwatchRunning) {
      state.stopwatchElapsed = Math.round((Date.now() - state.stopwatchStart) / 1000);
    }
    state.stopwatchRunning = false;
  }

  function getDefaultReps(repsStr) {
    if (/fail|max/i.test(repsStr)) return 8;   // v0.61.8: "max ea" too, which opened on 0
    const match = repsStr.match(/(\d+)/);
    return match ? parseInt(match[1]) : 0;
  }

  function adjReps(amount) {
    state.savedAt = null;   // a changed number is a new set, not a double tap
    const input = document.getElementById('reps-input');
    if (!input) return;
    const current = parseInt(input.value) || 0;
    input.value = Math.max(0, current + amount);
    numberGiven(input.id);
  }


  // ===== FORGE FX: shared audio, splash strike, PR celebration =====
  // One AudioContext for the whole app. Browsers cap how many can exist, and
  // the old code made a new one for every sound, so a long session could go
  // silent. Everything below (and the rest timer alert) shares this one.
  let audioCtx = null, fxMaster = null, fxNoiseBuf = null;
  function getAudio() {
    try {
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        audioCtx = new AC();
        fxMaster = audioCtx.createGain();
        fxMaster.gain.value = 0.9;
        const comp = audioCtx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.ratio.value = 4;
        fxMaster.connect(comp);
        comp.connect(audioCtx.destination);
        fxNoiseBuf = audioCtx.createBuffer(1, audioCtx.sampleRate * 2, audioCtx.sampleRate);
        const d = fxNoiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
      return audioCtx;
    } catch (e) { return null; }
  }
  // Browsers only allow sound after a tap. The first tap anywhere unlocks it,
  // so the rest timer alert can still sound when it fires on its own later.
  document.addEventListener('pointerdown', getAudio, { once: true });

  function fxEnv(g, t, peak, decay) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  }
  function fxTone(freq, peak, decay, t) {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = freq;
    fxEnv(g, t, peak, decay);
    o.connect(g); g.connect(fxMaster);
    o.start(t); o.stop(t + decay + 0.05);
  }
  function fxNoise(t, dur, freq, q, peak, decay) {
    const s = audioCtx.createBufferSource(), f = audioCtx.createBiquadFilter(), g = audioCtx.createGain();
    s.buffer = fxNoiseBuf; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    fxEnv(g, t, peak, decay);
    s.connect(f); f.connect(g); g.connect(fxMaster);
    s.start(t, Math.random()); s.stop(t + dur);
  }
  // Struck steel: a pitch-dropping thud, a noise crack, then ringing partials
  // at mismatched frequencies. The 1318 / 1322.5 pair beats about 4.5 times a
  // second, which is the shimmer that makes it sound like metal.
  function soundClang(k) {
    if (!getAudio()) return;
    const t = audioCtx.currentTime + 0.004;
    const th = audioCtx.createOscillator(), tg = audioCtx.createGain();
    th.frequency.setValueAtTime(150, t);
    th.frequency.exponentialRampToValueAtTime(46, t + 0.16);
    fxEnv(tg, t, 0.5 * k, 0.24);
    th.connect(tg); tg.connect(fxMaster); th.start(t); th.stop(t + 0.3);
    fxNoise(t, 0.08, 3800, 0.7, 0.7 * k, 0.05);
    [[612, .07, .9], [1318, .13, 1.7], [1322.5, .10, 1.7], [3641, .07, .55], [5210, .035, .3], [7120, .02, .18]]
      .forEach(p => fxTone(p[0], p[1] * k, p[2] * (0.8 + 0.3 * k), t));
  }
  function soundTap() {
    if (!getAudio()) return;
    const t = audioCtx.currentTime + 0.004;
    fxNoise(t, 0.05, 4200, 0.9, 0.25, 0.03);
    [[1560, .07, .32], [1566, .05, .32], [4310, .03, .14]].forEach(p => fxTone(p[0], p[1], p[2], t));
  }
  function soundBoom() {
    if (!getAudio()) return;
    const t = audioCtx.currentTime + 0.004;
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.setValueAtTime(72, t);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.5);
    fxEnv(g, t, 0.55, 0.6);
    o.connect(g); g.connect(fxMaster); o.start(t); o.stop(t + 0.7);
  }
  // Quench: the seam cooling. Filtered noise whose cutoff falls as it fades.
  function soundHiss(dur, k) {
    if (!getAudio()) return;
    const t = audioCtx.currentTime + 0.004;
    const s = audioCtx.createBufferSource(), f = audioCtx.createBiquadFilter(), g = audioCtx.createGain();
    s.buffer = fxNoiseBuf; f.type = 'highpass';
    f.frequency.setValueAtTime(7000, t);
    f.frequency.exponentialRampToValueAtTime(2400, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.05 * k, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(fxMaster);
    s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }

  // --- animation helpers
  // v0.61.2: the opening logo, the PR celebration and the demo figures play even
  // with Reduce Motion on (each is short, and without them the app looked
  // broken). v0.61.8: so does the recap banner. The setting still calms the
  // What's new card.
  const REDUCE_MOTION = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  let fxTimers = [];
  function fxLater(ms, fn) { fxTimers.push(setTimeout(fn, ms)); }
  function fxAnim(el, frames, delay, dur, easing) {
    if (!el || !el.animate) return null;
    return el.animate(frames, { delay: delay, duration: dur, easing: easing || 'linear', fill: 'both' });
  }
  function fxParts(mark) {
    const q = s => mark.querySelector(s);
    return { cold: q('.fx-cold'), seam: q('.fx-seam'), swing: q('.fx-swing'), shake: q('.fx-shake'), glow: q('.fx-glow') };
  }
  // The seam at the strike: white-hot, then cooling through amber to dark.
  // v0.57: forwards only, so the seam isn't lit white during the delay
  // (fxAnim's 'both' held the first, hottest frame from the start).
  function fxFlash(el, delay, dur) {
    if (!el || !el.animate) return null;
    return el.animate([
      { opacity: 1, fill: '#FFF8E6' }, { opacity: 0.95, fill: '#FFC266', offset: 0.25 },
      { opacity: 0.6, fill: '#FF7A1F', offset: 0.55 }, { opacity: 0, fill: '#FF5A1F' }],
      { delay: delay, duration: dur, easing: 'linear', fill: 'forwards' });
  }
  function fxJolt(el, delay, amp) {
    fxAnim(el, [
      { transform: 'translate(0,0)' }, { transform: 'translate(0,' + amp + 'px)', offset: 0.18 },
      { transform: 'translate(0,' + (-amp * 0.45) + 'px)', offset: 0.45 },
      { transform: 'translate(0,' + (amp * 0.2) + 'px)', offset: 0.7 }, { transform: 'translate(0,0)' }],
      delay, 240, 'ease-out');
  }

  // --- sparks: short streaks thrown from the strike point, with gravity.
  // The frame loop only runs while sparks are alive, so it costs nothing idle.
  const fxSystems = [];
  let fxRaf = null, fxLast = 0;
  function fxBurst(canvas, mark, n, power) {
    if (!canvas || !mark) return;
    const host = canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(host.width * dpr), h = Math.round(host.height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    let sys = fxSystems.find(s => s.canvas === canvas);
    if (!sys) { sys = { canvas: canvas, c2: canvas.getContext('2d'), parts: [] }; fxSystems.push(sys); }
    sys.dpr = dpr;
    const r = mark.getBoundingClientRect();
    const x = r.left - host.left + 0.442 * r.width, y = r.top - host.top + 0.61 * r.height;
    for (let i = 0; i < n; i++) {
      const a = (-172 + Math.random() * 150) * Math.PI / 180;
      const v = (160 + Math.random() * 380) * power;
      sys.parts.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0,
        max: 0.35 + Math.random() * 0.45, w: 1 + Math.random() * 1.4 });
    }
    if (!fxRaf) { fxLast = performance.now(); fxRaf = requestAnimationFrame(fxLoop); }
  }
  function fxLoop(now) {
    const dt = Math.min(0.05, (now - fxLast) / 1000);
    fxLast = now;
    let alive = false;
    fxSystems.forEach(s => {
      const c2 = s.c2;
      c2.setTransform(1, 0, 0, 1, 0, 0);
      c2.clearRect(0, 0, s.canvas.width, s.canvas.height);
      c2.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
      s.parts = s.parts.filter(p => (p.life += dt) < p.max);
      s.parts.forEach(p => {
        p.vy += 900 * dt; p.vx *= (1 - 0.8 * dt);
        p.x += p.vx * dt; p.y += p.vy * dt;
        const k = p.life / p.max;
        const col = k < 0.25 ? '255,246,224' : k < 0.6 ? '255,190,90' : '255,110,30';
        c2.strokeStyle = 'rgba(' + col + ',' + (1 - k).toFixed(3) + ')';
        c2.lineWidth = p.w; c2.lineCap = 'round';
        c2.beginPath(); c2.moveTo(p.x, p.y); c2.lineTo(p.x - p.vx * 0.022, p.y - p.vy * 0.022); c2.stroke();
      });
      if (s.parts.length) alive = true;
    });
    fxRaf = alive ? requestAnimationFrame(fxLoop) : null;
  }

  // ===== SPLASH =====
  // Silent on purpose: a cold launch from the home screen has no tap yet, so
  // the browser would block the sound anyway.
  function playSplash() {
    const mark = document.getElementById('splash-mark');
    if (!mark) return;
    const p = fxParts(mark);
    const T = 740;   // the strike, in ms from launch
    // Open Android's launch circle into the full square, growing to full size.
    const open = 420, ease = 'cubic-bezier(.3,0,.15,1)';
    const svg = mark.querySelector('svg');
    fxAnim(mark, [{ transform: 'scale(.9375)' }, { transform: 'scale(1)' }], 0, open, ease);
    const morph = fxAnim(svg, [{ clipPath: 'inset(13.22% round 50%)' }, { clipPath: 'inset(0% round 0%)' }], 0, open, ease);
    // Then drop the clip, so the strike's jolt never shaves an edge.
    fxLater(open + 20, () => { if (svg) svg.style.clipPath = 'none'; if (morph) morph.cancel(); });
    // Wind up while it grows: hammer lifts out of frame, the metal cools to half heat.
    fxAnim(p.cold, [{ opacity: 0 }, { opacity: 0.45, offset: 360 / 1020 }, { opacity: 0.45, offset: T / 1020 }, { opacity: 0 }], 0, 1020);
    fxAnim(p.swing, [
      { transform: 'rotate(0deg)', easing: 'cubic-bezier(.45,0,.35,1)' },
      { transform: 'rotate(58deg)', offset: 360 / 1120 },
      { transform: 'rotate(58deg)', offset: 420 / 1120, easing: 'cubic-bezier(.55,0,.95,.35)' },
      { transform: 'rotate(0deg)', offset: T / 1120, easing: 'cubic-bezier(.2,.7,.3,1)' },
      { transform: 'rotate(7deg)', offset: 870 / 1120, easing: 'cubic-bezier(.5,0,.8,.4)' },
      { transform: 'rotate(0deg)' }], 0, 1120);
    // The seam stays dark until the hammer lands, then flashes white-hot and cools.
    const o = T / (T + 900);
    fxAnim(p.seam, [{ opacity: 0, fill: '#FFF8E6' }, { opacity: 0, fill: '#FFF8E6', offset: o },
      { opacity: 1, fill: '#FFF8E6', offset: o }, { opacity: 0.95, fill: '#FFC266', offset: o + 0.25 * (1 - o) },
      { opacity: 0.6, fill: '#FF7A1F', offset: o + 0.55 * (1 - o) }, { opacity: 0, fill: '#FF5A1F' }], 0, T + 900);
    fxJolt(p.shake, T, 2.2);
    fxAnim(p.glow, [{ opacity: 0 }, { opacity: 0.9, offset: 0.08 }, { opacity: 0 }], T, 1000, 'ease-out');
    fxAnim(document.getElementById('splash-word'), [
      { opacity: 0, letterSpacing: '40px', paddingLeft: '40px', filter: 'blur(6px)' },
      { opacity: 1, letterSpacing: '16px', paddingLeft: '16px', filter: 'blur(0px)' }],
      900, 520, 'cubic-bezier(.2,.8,.2,1)');
    fxAnim(document.getElementById('splash-tag'), [{ opacity: 0 }, { opacity: 1 }], 1370, 400, 'ease-out');
    fxLater(T, () => fxBurst(document.getElementById('splash-sparks'), mark, 18, 1));
  }

  // ===== PR CELEBRATION =====
  // prev is the record that just got beaten (the PR checks hand it back).
  // Reads the new record from storage and says what changed.
  function prInfo(ex, prev) {
    prev = prev || {};
    const cur = recIn(Store.getPRs()[ex.id], prev.mode) || Store.getPRs()[ex.id] || {};
    const unit = wUnit();
    if (cur.mode === 'time') {
      return { num: cur.bestTime + 's',
        delta: '<b>+' + (cur.bestTime - (prev.bestTime || 0)) + 's</b> over ' + (prev.bestTime || 0) + 's' };
    }
    if (cur.mode === 'reps') {
      const d = cur.bestReps - (prev.bestReps || 0);
      return { num: prSetDisplay(cur),
        delta: '<b>+' + d + ' rep' + (d === 1 ? '' : 's') + '</b> over BW × ' + (prev.bestReps || 0) };
    }
    const dW = isKg() ? shownW(addedLoad(cur) - addedLoad(prev)) : Math.round((addedLoad(cur) - addedLoad(prev)) * 10) / 10;
    const dR = cur.reps - (prev.reps || 0);
    const gain = dW > 0 ? '+' + dW + ' ' + unit : '+' + dR + ' rep' + (dR === 1 ? '' : 's');
    return { num: prSetDisplay(cur),
      delta: '<b>' + gain + '</b> over ' + prSetDisplay(prev) };
  }

  let prTimer = null;
  function showPRCelebration(ex, prev) {
    const ov = document.getElementById('pr-overlay');
    const mark = document.getElementById('pr-mark');
    if (!ov || !mark || !ex) return;
    const info = prInfo(ex, prev);
    document.getElementById('pr-lift').textContent = ex.name;
    document.getElementById('pr-num').textContent = info.num;
    document.getElementById('pr-delta').innerHTML = info.delta;

    clearTimeout(prTimer);
    fxTimers.forEach(clearTimeout); fxTimers = [];
    if (ov.getAnimations) ov.getAnimations({ subtree: true }).forEach(a => a.cancel());
    ov.classList.add('active');
    applyTheme();   // v0.56: dark status bar over the dark celebration
    ov.onclick = dismissPR;

    const p = fxParts(mark);
    fxAnim(ov, [{ opacity: 0 }, { opacity: 1 }], 0, 160, 'ease-out');
    fxAnim(mark, [{ opacity: 0, transform: 'scale(.94)' }, { opacity: 1, transform: 'scale(1)' }], 40, 200, 'ease-out');
    fxAnim(p.cold, [{ opacity: 0.5 }, { opacity: 0.5, offset: 700 / 980 }, { opacity: 0 }], 0, 980);
    // Blacksmith rhythm: tap, tap, wind up, strike.
    fxAnim(p.swing, [
      { transform: 'rotate(26deg)', easing: 'cubic-bezier(.55,0,1,.45)' },
      { transform: 'rotate(0deg)', offset: 200 / 980, easing: 'cubic-bezier(.2,.7,.4,1)' },
      { transform: 'rotate(14deg)', offset: 290 / 980, easing: 'cubic-bezier(.55,0,1,.45)' },
      { transform: 'rotate(0deg)', offset: 380 / 980, easing: 'cubic-bezier(.2,.7,.3,1)' },
      { transform: 'rotate(66deg)', offset: 560 / 980, easing: 'cubic-bezier(.6,0,1,.3)' },
      { transform: 'rotate(0deg)', offset: 700 / 980, easing: 'cubic-bezier(.2,.7,.3,1)' },
      { transform: 'rotate(8deg)', offset: 830 / 980, easing: 'cubic-bezier(.5,0,.8,.4)' },
      { transform: 'rotate(0deg)' }], 0, 980);
    fxAnim(p.seam, [{ opacity: 0 }, { opacity: 0.55, offset: 0.02 }, { opacity: 0, offset: 0.2 }, { opacity: 0 }], 200, 1000);
    fxAnim(p.seam, [{ opacity: 0 }, { opacity: 0.55, offset: 0.02 }, { opacity: 0, offset: 0.2 }, { opacity: 0 }], 380, 1000);
    fxFlash(p.seam, 700, 1200);
    fxJolt(p.shake, 700, 3.4);
    fxAnim(p.glow, [{ opacity: 0 }, { opacity: 1, offset: 0.06 }, { opacity: 0 }], 700, 1300, 'ease-out');
    fxAnim(document.getElementById('pr-title'),
      [{ opacity: 0, transform: 'scale(1.4)', filter: 'blur(4px)' }, { opacity: 1, transform: 'scale(1)', filter: 'blur(0px)' }],
      720, 380, 'cubic-bezier(.2,.9,.3,1.15)');
    fxAnim(document.getElementById('pr-lift'), [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], 880, 300, 'ease-out');
    fxAnim(document.getElementById('pr-num'), [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], 920, 360, 'cubic-bezier(.2,.8,.2,1)');
    fxAnim(document.getElementById('pr-delta'), [{ opacity: 0 }, { opacity: 1 }], 1050, 300, 'ease-out');
    fxAnim(document.getElementById('pr-cont'), [{ opacity: 0 }, { opacity: 1 }], 1700, 400, 'ease-out');

    const sparks = document.getElementById('pr-sparks');
    const snd = celebrationSoundOn();   // v0.57: the PR sounds switch
    fxLater(200, () => { if (snd) soundTap(); fxBurst(sparks, mark, 4, 0.5); });
    fxLater(380, () => { if (snd) soundTap(); fxBurst(sparks, mark, 5, 0.55); });
    fxLater(700, () => { if (snd) { soundClang(1.35); soundBoom(); } fxBurst(sparks, mark, 34, 1.25); });
    fxLater(1050, () => { if (snd) soundHiss(1.3, 1); });
    prTimer = setTimeout(dismissPR, 3400);
  }

  // Tap anywhere, or wait 3.4 seconds. Pending sounds are cancelled too, so an
  // early tap does not leave a clang ringing after the screen is gone.
  function dismissPR() {
    const ov = document.getElementById('pr-overlay');
    if (!ov || !ov.classList.contains('active')) return;
    clearTimeout(prTimer);
    fxTimers.forEach(clearTimeout); fxTimers = [];
    ov.onclick = null;
    const out = ov.animate([{ opacity: getComputedStyle(ov).opacity }, { opacity: 0 }], { duration: 220, fill: 'forwards' });
    out.onfinish = () => {
      ov.classList.remove('active');
      if (ov.getAnimations) ov.getAnimations({ subtree: true }).forEach(a => a.cancel());
      applyTheme();
    };
  }

  // ===== PLATE CALCULATOR =====
  // Slide-up panel. Tap a plate weight to load one on EACH side (symmetric),
  // tap a plate on the bar graphic to pull that pair back off.
  // v0.45: a kg set too. kg gyms carry 2.5s and often 1.25s; lb keeps its
  // set with no 2.5s, as before. css draws plates by size class, so kg plates
  // borrow the lb class of the same rank.
  // v0.55: the plates on offer stop at the smallest plate in Settings (5 lb
  // or 2.5 kg unless changed), so the calculator and the suggested weights
  // agree. 2.5 lb plates show only when that's picked.
  const PLATE_SETS = {
    lb: { sizes: [45, 35, 25, 15, 10, 5, 2.5], bars: [45, 35, 10], bar: 45, cls: { 45: 'p45', 35: 'p35', 25: 'p25', 15: 'p15', 10: 'p10', 5: 'p5', 2.5: 'p5' } },
    kg: { sizes: [25, 20, 15, 10, 5, 2.5, 1.25], bars: [20, 15, 10], bar: 20, cls: { 25: 'p45', 20: 'p35', 15: 'p25', 10: 'p15', 5: 'p10', 2.5: 'p5', 1.25: 'p5' } }
  };
  function plateSet() {
    const all = PLATE_SETS[wUnit()];
    const min = smallestPlate();
    return Object.assign({}, all, { sizes: all.sizes.filter(p => p >= min - 1e-9) });
  }

  // Opens loaded to the number in the weight box (v0.36), which is last time's
  // weight on the first set. Plates go heaviest first. With no 2.5s, a weight
  // the plates can't make exactly loads the closest below and says so.
  function openPlateCalc() {
    const input = document.getElementById('weight-input');
    const target = input ? parseFloat(input.value) : NaN;
    const ps = plateSet();
    // A bar from the other unit (the units were switched) starts over.
    if (state.plateCalc.bar !== 0 && ps.bars.indexOf(state.plateCalc.bar) === -1) {
      state.plateCalc.bar = ps.bar;
      state.plateCalc.plates = [];
    }
    if (state.plateCalc.plates.some(p => ps.sizes.indexOf(p) === -1)) state.plateCalc.plates = [];
    state.plateCalc.target = target > 0 ? target : null;
    if (state.plateCalc.target) solvePlates();
    renderPlateCalc();
    showPanel('plate-panel');
  }

  // v0.55 (Neon review): an exact load first, fewest plates, heaviest
  // first. Greedy alone missed some once small plates could be left out
  // (30 a side with no 5s is 15 + 15, not 25 + nothing). Otherwise the
  // closest load below, as before.
  function solvePlates() {
    const pc = state.plateCalc;
    const sizes = plateSet().sizes;
    const left = (pc.target - pc.bar) / 2;
    const exact = exactPlates(left, sizes);
    if (exact) { pc.plates = exact; return; }
    let rest = left;
    const plates = [];
    for (const p of sizes) {
      while (rest >= p - 1e-9) { plates.push(p); rest -= p; }
    }
    pc.plates = plates;
  }
  // Plates (heaviest first) that make exactly perSide, fewest of them; null if none.
  function exactPlates(perSide, sizes) {
    const n = Math.round(perSide * 100);
    if (!(n > 0) || Math.abs(n - perSide * 100) > 1e-6 || n > 100000) return null;
    const units = sizes.map(p => Math.round(p * 100));
    const best = new Array(n + 1).fill(Infinity), pick = new Array(n + 1).fill(-1);
    best[0] = 0;
    for (let a = 1; a <= n; a++) {
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (u <= a && best[a - u] + 1 < best[a]) { best[a] = best[a - u] + 1; pick[a] = i; }
      }
    }
    if (!isFinite(best[n])) return null;
    const out = [];
    for (let a = n; a > 0; a -= units[pick[a]]) out.push(sizes[pick[a]]);
    return out.sort((x, y) => y - x);
  }

  // The line under the bar when the plates can't hit the weight box exactly.
  function plateMissNote(pc, total, unit) {
    if (!pc.target || Math.abs(total - pc.target) < 1e-9) return '';
    const t = fmtLoad(pc.target);
    if (pc.target < pc.bar) return `${t} ${unit} is lighter than the bar`;
    const sizes = plateSet().sizes;
    const step = sizes[sizes.length - 1] * 2;
    return `No exact match for ${t} ${unit}. Closest: ${fmtLoad(total)} or ${fmtLoad(total + step)}`;
  }

  function closePlateCalc() {
    dismissPanel();
  }

  function renderPlateCalc() {
    const pc = state.plateCalc;
    const perSide = Math.round(pc.plates.reduce((s, p) => s + p, 0) * 100) / 100;
    const total = Math.round((pc.bar + perSide * 2) * 100) / 100;
    const day = activeDay();
    const typeClass = toneClass(day);
    const miss = plateMissNote(pc, total, state.weightUnit);

    const content = document.getElementById('plate-panel-content');
    if (!content) return;
    content.className = typeClass;   // plate calculator takes the day's accent
    content.innerHTML = `
      <div class="info-panel-title">Plate Calculator</div>
      <div class="plate-total font-mono">${total} <span class="plate-total-unit">${state.weightUnit}</span></div>
      <div class="plate-per-side">${perSide} ${state.weightUnit} per side · ${pc.bar} ${state.weightUnit} bar</div>
      <div class="plate-viz">
        <div class="plate-viz-bar"></div>
        ${pc.plates.map((p, i) => `<div class="plate-viz-plate ${plateSet().cls[p] || 'p5'}" onclick="FORGE.plateRemoveAt(${i})">${p}</div>`).join('')}
        <div class="plate-viz-sleeve"></div>
      </div>
      ${miss ? `<div class="plate-hint plate-miss">${miss}</div>` : `<div class="plate-hint">${pc.plates.length > 0 ? 'Tap a plate to remove it from both sides' : 'Tap a weight below to load the bar'}</div>`}
      <div class="plate-btn-row${plateSet().sizes.length > 6 ? ' kg7' : ''}">
        ${plateSet().sizes.map(p => `<button class="plate-btn ${typeClass}" onclick="FORGE.plateAdd(${p})">${p}</button>`).join('')}
      </div>
      <div class="plate-bar-row">
        <span class="plate-bar-label">Bar</span>
        ${plateSet().bars.map(b => `<button class="bw-btn ${pc.bar === b ? 'active' : ''} ${typeClass}" onclick="FORGE.plateBar(${b})">${b} ${wUnit()}</button>`).join('')}
        <button class="bw-btn ${pc.bar === 0 ? 'active' : ''} ${typeClass}" onclick="FORGE.plateBar(0)">No bar</button>
        <button class="bw-btn" style="color:var(--red-ink);" onclick="FORGE.plateClear()">Clear</button>
      </div>
      <button class="save-set-btn ${typeClass}" style="margin-top:14px;" onclick="FORGE.plateApply()">USE ${total} ${state.weightUnit.toUpperCase()}</button>
    `;
  }

  // Loading or pulling plates by hand drops the target: the bar is yours now.
  function plateAdd(w) {
    state.plateCalc.target = null;
    state.plateCalc.plates.push(w);
    state.plateCalc.plates.sort((a, b) => b - a); // heaviest closest to the bar
    renderPlateCalc();
  }

  function plateRemoveAt(i) {
    state.plateCalc.target = null;
    state.plateCalc.plates.splice(i, 1);
    renderPlateCalc();
  }

  // Switching bars re-solves for the same weight while it's still the target.
  function plateBar(w) {
    state.plateCalc.bar = w;
    if (state.plateCalc.target) solvePlates();
    renderPlateCalc();
  }

  function plateClear() {
    state.plateCalc.target = null;
    state.plateCalc.plates = [];
    renderPlateCalc();
  }

  function plateApply() {
    const pc = state.plateCalc;
    const total = pc.bar + pc.plates.reduce((s, p) => s + p, 0) * 2;
    const input = document.getElementById('weight-input');
    if (input) input.value = total;
    updatePairTotal();
    closePlateCalc();
  }

  // ===== INFO PANEL =====
  // Cable attachments (v0.30): line-art icon, name and why, under the figure on the Tips sheet.
  // Picks live in FORGE_DATA.attachments by exercise id; the drawings live here.
  const ATT_RING = '<circle cx="32" cy="5" r="3"/>';
  const ATTACHMENTS = {
    'rope': { name: 'Rope', svg: ATT_RING + '<path d="M32 8V12"/><rect x="29.5" y="12" width="5" height="4" rx="1" class="f"/><path d="M30.5 16L16 25M33.5 16L48 25" class="thick"/><circle cx="14" cy="26.5" r="3.4" class="f"/><circle cx="50" cy="26.5" r="3.4" class="f"/>' },
    'short-bar': { name: 'Short straight bar', svg: ATT_RING + '<path d="M32 8V15"/><rect x="14" y="15" width="36" height="4" rx="1.5" class="f"/>' },
    'lat-bar': { name: 'Wide lat bar', svg: ATT_RING + '<path d="M32 8V13"/><path d="M2 22L8 13H56L62 22" class="thick"/><path d="M12 13V16M52 13V16" class="grip"/>' },
    'neutral-bar': { name: 'Neutral-grip bar', svg: ATT_RING + '<path d="M32 8V11"/><rect x="14" y="11" width="36" height="3.4" rx="1" class="f"/><rect x="19" y="14.4" width="4" height="14" rx="1.5" class="f"/><rect x="41" y="14.4" width="4" height="14" rx="1.5" class="f"/>' },
    'v-handle': { name: 'V-handle', svg: ATT_RING + '<path d="M32 8V12M32 12L24 26M32 12L40 26" class="thick"/><rect x="20" y="25" width="24" height="4" rx="1.5" class="f"/>' },
    'd-handle': { name: 'Single handle', svg: ATT_RING + '<path d="M32 8L21 22M32 8L43 22" class="thick"/><rect x="19" y="22" width="26" height="5" rx="2" class="f"/>' },
  };
  function attachmentHTML(id) {
    const a = FORGE_DATA.attachments && FORGE_DATA.attachments[id];
    const k = a && ATTACHMENTS[a.kind];
    if (!k) return '';
    return `<div class="info-attach">
        <svg class="info-attach-icon" viewBox="0 0 64 32" aria-hidden="true">${k.svg}</svg>
        <div class="info-attach-text">
          <div class="info-attach-label">Attachment</div>
          <div class="info-attach-name">${k.name}${a.count > 1 ? ` <span class="x">× ${a.count}</span>` : ''}</div>
          <div class="info-attach-why">${a.why}</div>
        </div>
      </div>`;
  }

  function showInfo() {
    const day = activeDay();
    const ex = activeExercises()[state.currentExerciseIndex];

    const panel = document.getElementById('info-panel');
    const content = document.getElementById('info-panel-content');
    const backdrop = document.getElementById('info-backdrop');

    content.innerHTML = `
      <div class="info-panel-title">${ex.fullName || ex.name}</div>
      <div id="info-figure"></div>
      ${attachmentHTML(ex.id)}
      <div class="info-panel-tip">${ex.tip}</div>
      ${(ex.isFinisher || ex.isPrimer) && ex.finisherProgression ? `<div style="font-size:14px;color:var(--amber-ink);margin-bottom:12px;">${ex.isPrimer ? '\u26a1' : '\ud83d\udd25'} ${ex.finisherProgression}</div>` : ''}
      <button class="info-panel-video-btn" onclick="window.open('${ex.video}', '_blank')">
        <i class="ti ti-player-play"></i> Watch demo video
      </button>
    `;

    // Animated figure in the day's colour. If there is no figure for this
    // exercise, or it fails to draw, the old image goes in its place.
    panel.classList.remove('power', 'hypertrophy', 'calisthenics', 'core', 'kettlebell');
    panel.classList.add(toneClass(day));
    const slot = document.getElementById('info-figure');
    const Figs = window.ForgeFigures;
    if (Figs) Figs.stopAll();
    const fig = Figs && Figs.has(ex.id) ? Figs.mount(slot, ex.id, { name: ex.fullName || ex.name }) : null;
    if (!fig && slot) slot.remove();   // no figure: the tip stands alone

    showPanel('info-panel');
  }

  // Warm-up tips (v0.26): the same sheet as an exercise's Tips, for a warm-up line.
  // A line can point at more than one figure ("arm circles and leg swings").
  function showWarmupInfo(i) {
    const day = activeDay();
    const workout = FORGE_DATA.workouts[day.id];
    const m = workout.warmup.movements[i];
    if (!m || typeof m !== 'object') return;

    const panel = document.getElementById('info-panel');
    const content = document.getElementById('info-panel-content');
    const figs = [].concat(m.fig || []);
    content.innerHTML = `
      <div class="info-panel-title">${m.name}</div>
      ${figs.map((f, k) => `<div id="info-figure-${k}"></div>`).join('')}
      <div class="info-panel-tip">${m.text}</div>
    `;

    panel.classList.remove('power', 'hypertrophy', 'calisthenics', 'core', 'kettlebell');
    panel.classList.add(toneClass(day));
    const Figs = window.ForgeFigures;
    if (Figs) Figs.stopAll();
    figs.forEach((f, k) => {
      const slot = document.getElementById('info-figure-' + k);
      const fig = Figs && Figs.has(f) ? Figs.mount(slot, f, { name: m.name }) : null;
      if (!fig && slot) slot.remove();
    });

    showPanel('info-panel');
  }

  function closeInfoPanel() {
    dismissPanel();
  }

  // ===== DISCLAIMER AND PRIVACY (v0.54) =====
  // A working draft; an attorney reviews it before the store launch. The
  // privacy half must say only what the code does, with no promise about
  // later releases either way (Jonny, Dec 20: the "No tracking" line came out
  // in v0.55, as analytics may come later). If you add anything that
  // talks to the network (analytics, a font or script from another site, a
  // sync), this text has to change in the same release. So does the move to
  // a store app (Capacitor): the hosting and storage lines describe the PWA.
  const LEGAL_UPDATED = 'December 20, 2026';
  function openLegal() {
    const item = (h, t) => `<li><b>${h}</b><span>${t}</span></li>`;
    document.getElementById('info-panel-content').innerHTML = `
      <div class="legal" id="legal-sheet">
        <div class="info-panel-title">Disclaimer and privacy</div>
        <div class="sheet-section-label">Disclaimer</div>
        <ul class="release-list legal-list">
          ${item('Not medical advice', 'FORGE gives general fitness information. It does not replace a doctor, physical therapist or qualified coach, and it knows nothing about your health beyond the numbers you type in.')}
          ${item('See your doctor first', 'Check with your doctor before you start a strength program, especially if you are over 40, haven\u2019t trained in a while, are pregnant, or have a heart condition, high blood pressure, diabetes, a joint problem or an injury.')}
          ${item('Stop if something feels wrong', 'Stop at once if you feel dizzy, unusually short of breath, or a sharp pain. For chest pain or pressure, or if you faint or nearly faint, stop and call emergency services right away.')}
          ${item('The weights are suggestions', 'The weights FORGE suggests are worked out from your own log, and the app can have mistakes. Check that a weight makes sense before you lift it, use one you can control with good form, and use a spotter or safety bars on heavy barbell lifts.')}
          ${item('Your call', 'FORGE is meant for adults. It is provided as is, and you use it at your own risk.')}
        </ul>
        <div class="sheet-section-label">Privacy</div>
        <ul class="release-list legal-list">
          ${item('Your data stays on your device', 'Your workouts, records, calendar and settings, including your age and body weight if you enter them, are saved in your browser\u2019s storage on this device. FORGE has no accounts and no server of its own that keeps them.')}
          ${item('Loading the app', 'FORGE\u2019s own files come from GitHub Pages, run by GitHub, which hosts the app. When you\u2019re online, FORGE loads its latest files from there each time it opens. Like any website host, GitHub can see basic details of those requests, such as your IP address. Your workout data is never part of them.')}
          ${item('Demo videos', 'Watch demo video opens YouTube, outside FORGE. YouTube\u2019s own privacy rules apply there.')}
          ${item('Backups', 'Back up data makes a file of your data, and you choose where it goes, for example your files or a message to yourself. FORGE never sends it anywhere by itself. Restore reads only the file you pick.')}
          ${item('Deleting your data', 'Clear all data in Settings deletes it from this device. So does clearing your browser\u2019s data for the FORGE site, so back up first if you want to keep it. Removing FORGE from your home screen may leave the data in the browser.')}
        </ul>
        <div class="sheet-note" id="legal-draft">Last updated ${LEGAL_UPDATED}. This is a working draft. An attorney will review it before FORGE goes into the app stores.</div>
      </div>`;
    showPanel('info-panel');
  }

  // ===== TRACKER TAB =====
  function renderTracker(el) {
    // Opening Tracker from the nav snaps the calendar to this month; paging
    // with the arrows or editing a day keeps you where you were.
    if (!state._calendarNavActive) {
      const today = new Date();
      state.calendarMonth = today.getMonth();
      state.calendarYear = today.getFullYear();
    }
    state._calendarNavActive = false;

    el.innerHTML = `
      <h1 class="page-title">Tracker</h1>
      ${renderCalendar()}
      ${renderRecentWorkouts()}
    `;
  }

  function openTracker() {
    renderTab('tracker');
  }

  function renderRecentWorkouts() {
    const logs = Store.getLogs();
    const allLogs = [];
    Object.values(logs).forEach(dayLogs => {
      dayLogs.forEach(log => allLogs.push(log));
    });
    allLogs.sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));
    const recent = allLogs.slice(0, 10);

    if (recent.length === 0) return '<div class="empty-state"><div class="empty-state-icon"><i class="ti ti-chart-bar"></i></div><div class="empty-state-text">Complete a workout to see history here.</div></div>';

    let html = '<section class="history-list"><div class="section-header">Recent workouts</div>';
    recent.forEach((log, idx) => {
      const date = new Date(log.completedAt).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
      const dayInfo = dayById(log.dayId);
      const tone = dayInfo ? toneClass(dayInfo) : 'power';
      const totalSets = log.exercises.reduce((s, e) => s + e.sets.length, 0);
      const totalReps = log.exercises.reduce((s, e) =>
        s + e.sets.reduce((r, set) => r + (set.reps || 0), 0), 0);
      const durStr = log.durationMin > 0 ? ` · ${log.durationMin} min` : '';
      const chip = `<span class="day-mark ${toneOf(dayInfo || { type: 'power' })}"><i class="ti ti-check"></i></span>`;

      let detail = '';
      log.exercises.forEach(ex => {
        if (ex.sets.length === 0) return;

        detail += `
          <div class="detail-exercise">
            <div class="detail-exercise-header">
              <span class="detail-exercise-name">${ex.name}</span>
            </div>
            <div class="detail-sets">
              ${ex.sets.map((set, si) => `
                <div class="detail-set">
                  <span class="detail-set-num">S${si + 1}</span>
                  <span class="detail-set-data">${showSet(set, exDef(ex.id))}</span>
                </div>
              `).join('')}
            </div>
          </div>
        `;
      });

      html += `
        <div class="workout-history-entry ${tone}">
          <button class="hist-row" onclick="FORGE.toggleWorkoutDetail(${idx})">
            <span class="hist-top">
              ${chip}
              <span class="hist-name">${dayInfo ? dayInfo.name : log.dayId}</span>
              <span class="hist-date">${date.toUpperCase()}</span>
              <i class="ti ti-chevron-down" id="workout-chevron-${idx}"></i>
            </span>
            <span class="hist-meta">${totalSets} set${totalSets === 1 ? '' : 's'} · ${totalReps} rep${totalReps === 1 ? '' : 's'}${durStr}</span>
          </button>
          <div class="workout-detail" id="workout-detail-${idx}">${detail}</div>
        </div>
      `;
    });
    return html + '</section>';
  }

  function toggleWorkoutDetail(idx) {
    const detail = document.getElementById('workout-detail-' + idx);
    const chevron = document.getElementById('workout-chevron-' + idx);
    if (!detail) return;
    const isOpen = detail.classList.toggle('open');
    if (chevron) chevron.style.transform = isOpen ? 'rotate(180deg)' : 'rotate(0)';
  }
  
  // ===== PR TAB =====
  function renderPRs(el) {
    const prs = Store.getPRs();
    // Show each record under the exercise's current name from data.js, so a
    // rename reaches old records too. Falls back to the stored name.
    const names = {};
    allMoveDefs().forEach(ex => { if (!names[ex.id]) names[ex.id] = ex.name; });
    // v0.61.3: a move with a weighted and a plain record is on both lists.
    const all = [];
    Object.keys(prs).forEach(id => recsOf(prs[id]).forEach(r => all.push(Object.assign({ id: id }, r, names[id] ? { name: names[id] } : {}))));

    if (all.length === 0) {
      el.innerHTML = `
        <h1 class="page-title">Personal records</h1>
        <div class="empty-state">
          <div class="empty-state-icon"><i class="ti ti-trophy"></i></div>
          <div class="empty-state-text">Complete your first workout to start tracking PRs.</div>
        </div>
      `;
      return;
    }

    // Three kinds of record that no single sort order can rank honestly, so
    // they get their own sections instead of pretending to be comparable.
    const weighted = all.filter(p => p.mode === 'weight' || (!p.mode && !p.isTime))
                        .sort((x, y) => (y.weight || 0) - (x.weight || 0));
    const byReps   = all.filter(p => p.mode === 'reps')
                        .sort((x, y) => (y.bestReps || 0) - (x.bestReps || 0));
    const byTime   = all.filter(p => p.mode === 'time' || p.isTime)
                        .sort((x, y) => (y.bestTime || 0) - (x.bestTime || 0));

    // Every row opens that move's history sheet (v0.29), with a small trend
    // line of its recent sessions beside the record.
    const row = (pr, value, sub) => `
      <button class="pr-item pr-tap" onclick="FORGE.openHistory('${pr.id}')" aria-label="${pr.name}, ${value}. Open history">
        <span class="pr-item-text">
          <span class="pr-item-name">${pr.name}</span>
          <span class="pr-item-detail">${sub}</span>
        </span>
        ${histSparkline(exerciseHistory(pr.id))}
        <span class="pr-item-value">${value}</span>
        <i class="ti ti-chevron-right pr-item-go" aria-hidden="true"></i>
      </button>`;

    const section = (title, items, render) => items.length ? `
      <section class="section-block">
        <div class="section-header">${title}</div>
        <div class="pr-list">${items.map(render).join('')}</div>
      </section>` : '';

    el.innerHTML = `
      <h1 class="page-title">Personal records</h1>

      ${section('Weighted', weighted, pr => row(
        pr,
        prSetDisplay(pr),
        new Date(pr.date).toLocaleDateString()
      ))}

      ${section('Bodyweight', byReps, pr => row(
        pr,
        `${pr.bestReps} reps`,
        new Date(pr.date).toLocaleDateString()
      ))}

      ${section('Time', byTime, pr => row(
        pr,
        `${pr.bestTime}s`,
        new Date(pr.date).toLocaleDateString()
      ))}

      <div class="sheet-note">
        Each record is the best set you actually did: heaviest first, then most
        reps. Edit a set or clear today's workout and the record is worked out again
        from what's logged. Tap any record for its history.
      </div>
    `;
  }

  // ===== SETTINGS TAB =====
  function renderSettings(el) {
    const settings = Store.getSettings();
    el.innerHTML = `
      <h1 class="page-title">Settings</h1>
      <div class="settings-list">
        ${Sandbox.on ? `
        <div class="warmup-card sandbox-card">
          <span class="settings-k"><i class="ti ti-flask"></i> Sandbox</span>
          <div class="settings-help">
            You're working on a copy. Everything here, clearing data included, touches only the copy and vanishes when you exit or close the app.
          </div>
          <button class="action-btn" id="sandbox-new-user" onclick="FORGE.sandboxNewUser()">
            <i class="ti ti-rotate-2"></i> Start as a new user
          </button>
          <div class="settings-help">Shows FORGE the way a new person sees it, from the first screen. Only the sandbox copy is cleared; your real workouts stay as they are.</div>
          <button class="action-btn" onclick="FORGE.exitSandbox()">
            <i class="ti ti-x"></i> Exit sandbox
          </button>
        </div>` : ''}
        <div class="warmup-card settings-field">
          <label for="settings-bw">Body weight (${state.weightUnit})</label>
          <input type="number" class="weight-input" id="settings-bw" value="${shownW(settings.bodyWeight)}" inputmode="decimal">
          <label for="settings-age">Age</label>
          <input type="number" class="weight-input" id="settings-age" value="${settings.age > 0 ? settings.age : ''}" inputmode="numeric" placeholder="Not set">
        </div>
        ${renderProgramCard(settings)}
        ${renderAppearanceCard()}
        ${renderUnitsCard()}
        <div class="warmup-card settings-field">
          <span class="settings-k">Next up</span>
          <div class="settings-next">${nextDay().name}</div>
          <div class="settings-help">
            Worked out from your log. To do a different day today, use Swap on Home.
          </div>
        </div>
        <div class="warmup-card settings-field">
          ${renderRestPreset()}
          <div class="settings-row">
            <label for="settings-restvol">Rest alert volume</label>
            <span class="settings-val" id="settings-restvol-val">${volLabel(restVolume())}</span>
          </div>
          <div class="settings-row">
            <input type="range" class="vol-range" id="settings-restvol" min="0" max="10" step="1" value="${restVolume()}"
              oninput="FORGE.setRestVolume(this.value)" onchange="FORGE.testRestAlert()" aria-describedby="settings-restvol-help">
            <button class="action-btn vol-test" onclick="FORGE.testRestAlert()" aria-label="Play the rest alert"><i class="ti ti-volume"></i> Test</button>
          </div>
          <div class="settings-row">
            <span class="settings-k">Vibrate when rest ends</span>
            <button class="action-btn vol-test vib-toggle${restVibrateOn() ? ' on' : ''}" id="settings-vib" onclick="FORGE.toggleRestVibrate()"
              aria-pressed="${restVibrateOn()}" aria-label="Vibrate when rest ends"><i class="ti ti-device-mobile-vibration"></i> <span id="settings-vib-val">${restVibrateOn() ? 'On' : 'Off'}</span></button>
          </div>
          <div class="settings-row">
            <span class="settings-k">PR sounds</span>
            <button class="action-btn vol-test vib-toggle${celebrationSoundOn() ? ' on' : ''}" id="settings-prsnd" onclick="FORGE.toggleCelebrationSound()"
              aria-pressed="${celebrationSoundOn()}" aria-label="PR sounds"><i class="ti ti-volume"></i> <span id="settings-prsnd-val">${celebrationSoundOn() ? 'On' : 'Off'}</span></button>
          </div>
          <div class="settings-help" id="settings-restvol-help">
            Everything here saves as you change it. 0 turns the rest sound off. Vibration is its own switch, and only buzzes while the screen is on. PR sounds are the hammer on a new record and on a PR day's finish banner; on iPhone the silent switch mutes them too.
          </div>
        </div>
        <button class="start-btn" onclick="FORGE.saveSettings()">Save settings</button>
        <button class="action-btn settings-cancel" id="settings-cancel" onclick="FORGE.cancelSettings()">Cancel</button>
        <div class="section-header" style="margin-top:10px;">Data</div>
        <button class="action-btn warn" onclick="FORGE.clearToday()">
          <i class="ti ti-rotate-2"></i> Clear today's workout
        </button>
        <button class="action-btn danger" onclick="FORGE.clearData()">
          <i class="ti ti-trash"></i> Clear all data
        </button>
        <!-- v0.51: Back up and Restore live under Advanced, closed by default
             (Jonny: export "should be hidden behind advance settings"). -->
        <details class="settings-advanced" id="settings-advanced">
          <summary class="section-header">Advanced <i class="ti ti-chevron-down"></i></summary>
          <div class="settings-help">For moving your data to another phone, or keeping a copy off this one.</div>
          <button class="action-btn" onclick="FORGE.exportData()">
            <i class="ti ti-share"></i> Back up data
          </button>
          ${renderBackupStatus()}
          <input type="file" id="import-file" accept=".json,.txt,application/json,text/plain" style="display:none;" onchange="FORGE.importData(this)">
          <button class="action-btn" onclick="document.getElementById('import-file').click()">
            <i class="ti ti-upload"></i> Restore from backup
          </button>
          ${Store.get('preRestore') ? `<button class="action-btn" id="undo-restore" onclick="FORGE.undoRestore()">
            <i class="ti ti-arrow-back-up"></i> Undo last restore
          </button>
          <div class="settings-help">Puts back what was on the phone before you restored on ${histDate(Date.parse(Store.get('preRestore').takenAt))}.</div>` : ''}
        </details>
        <!-- v0.54: the one link to the disclaimer and privacy sheet. -->
        ${Sandbox.on ? '' : `<button class="action-btn" id="see-new-user" onclick="FORGE.seeAsNewUser()">
          <i class="ti ti-flask"></i> See FORGE as a new user
        </button>
        <div class="settings-help">Opens a practice copy from the very first screen, the way someone new sees it. Your real workouts aren't touched. Exit from the header.</div>`}
        <button class="action-btn legal-link" id="legal-link" onclick="FORGE.openLegal()">
          <i class="ti ti-info-circle"></i> Disclaimer and privacy
        </button>
        <div class="app-version" id="app-version">FORGE ${APP_VERSION}</div>
      </div>
    `;
  }

  // v0.27: rest alert volume. Saved straight away (no Save button needed),
  // and applied to the live alert path so a rest already counting down uses it.
  function volLabel(v) { return v <= 0 ? 'Off' : v + ' / 10'; }
  function setRestVolume(raw) {
    const v = clampVol(parseFloat(raw));
    const settings = Store.getSettings();
    settings.restVolume = v;
    Store.saveSettings(settings);
    const lab = document.getElementById('settings-restvol-val');
    if (lab) lab.textContent = volLabel(v);
    if (restOut) restOut.gain.value = restGain(v);
  }
  // v0.32: the rest-end vibration has its own switch. Absent = on, so
  // nobody's phone goes quiet just by updating.
  function restVibrateOn() { return Store.getSettings().restVibrate !== false; }
  function toggleRestVibrate() {
    const settings = Store.getSettings();
    const on = settings.restVibrate === false;
    settings.restVibrate = on;
    Store.saveSettings(settings);
    try { if (navigator.vibrate) navigator.vibrate(on ? 120 : 0); } catch (e) {}
    const btn = document.getElementById('settings-vib');
    const val = document.getElementById('settings-vib-val');
    if (btn) { btn.classList.toggle('on', on); btn.setAttribute('aria-pressed', String(on)); }
    if (val) val.textContent = on ? 'On' : 'Off';
  }
  // v0.57: the hammer sounds on PRs have their own switch. Absent = on.
  function celebrationSoundOn() { return Store.getSettings().celebrationSound !== false; }
  function toggleCelebrationSound() {
    const settings = Store.getSettings();
    const on = settings.celebrationSound === false;
    settings.celebrationSound = on;
    Store.saveSettings(settings);
    if (on) soundTap();   // a sample, so you hear it's back
    const btn = document.getElementById('settings-prsnd');
    const val = document.getElementById('settings-prsnd-val');
    if (btn) { btn.classList.toggle('on', on); btn.setAttribute('aria-pressed', String(on)); }
    if (val) val.textContent = on ? 'On' : 'Off';
  }

  // The zero beeps at the current level, so the slider can be set by ear.
  function testRestAlert() {
    try {
      const ctx = getAudio();
      if (!ctx || restVolume() === 0) return;
      if (ctx.state === 'suspended') ctx.resume();
      const bus = getRestBus(ctx), t = ctx.currentTime + 0.05;
      [0, 0.2, 0.4].forEach(d => restBeep(ctx, bus, t + d, 3000, 0.14));
    } catch (e) {}
  }

  // The body weight box read back (v0.52). null: unchanged from what it
  // showed, so the stored number stands (no kg rounding drift). 'bad': not a
  // body weight. Otherwise the new weight in lb.
  const BW_MIN_LB = 50, BW_MAX_LB = 800;
  function bodyWeightTyped(text, current) {
    const v = parseFloat(text);
    if (!isFinite(v)) return 'bad';
    if (Math.abs(v - shownW(current)) < 1e-9) return null;
    const lb = storedW(v);
    return lb >= BW_MIN_LB - 0.5 && lb <= BW_MAX_LB + 0.5 ? lb : 'bad';   // the kg ends of the range round
  }

  // v0.56.1 (Jonny): Cancel leaves Settings without saving. Only body weight
  // and age wait for Save; everything else on the page saves as you tap it.
  function cancelSettings() {
    renderTab('home');
  }

  function saveSettings() {
    const cur = Store.getSettings().bodyWeight || 180;
    const typed = bodyWeightTyped(document.getElementById('settings-bw').value, cur);
    if (typed === 'bad') {
      tell('Check your body weight', `Enter it in ${wUnit()}, between ${fmtLoad(shownW(BW_MIN_LB))} and ${fmtLoad(shownW(BW_MAX_LB))}.`);
      return;
    }
    const bw = typed === null ? cur : typed;
    // v0.55: age, blank to leave it unset.
    const ageBox = document.getElementById('settings-age');
    const ageText = ageBox ? ageBox.value.trim() : '';
    const age = ageText === '' ? null : parseInt(ageText, 10);
    if (ageText !== '' && !(age >= AGE_MIN && age <= AGE_MAX && String(age) === ageText)) {
      tell('Check your age', `Enter ${AGE_MIN} to ${AGE_MAX}, or leave it blank.`);
      return;
    }
    // v0.57: ask first, so a stray tap on Save settings changes nothing.
    // Cancel closes the pop-up and leaves you on Settings, nothing saved.
    askFirst({
      title: 'Save your settings?', ok: 'Save',
      no: () => {
        // v0.57.1 (Jonny's phone check): Cancel also puts the boxes back to
        // what's saved, so nothing typed lingers looking as if it was kept.
        const saved = Store.getSettings();
        const bwBox = document.getElementById('settings-bw');
        if (bwBox) bwBox.value = shownW(saved.bodyWeight);
        if (ageBox) ageBox.value = saved.age > 0 ? saved.age : '';
      },
      yes: () => {
        state.bodyWeight = bw;

        // Merge into the saved settings. The old version wrote only these two
        // fields, which silently wiped the saved workout size.
        const settings = Store.getSettings();
        settings.bodyWeight = bw;
        settings.bwSet = true;   // v0.57: saved from the box, so it's theirs
        settings.weightUnit = state.weightUnit;
        if (age === null) delete settings.age; else settings.age = age;
        Store.saveSettings(settings);
        renderTab('home');
      }
    });
  }

  // ===== BACKUP (v0.22) =====
  // Export opens the phone's share menu, so the backup leaves the phone
  // (Drive, Gmail, a text). Android refuses to share .json files, so the
  // shared copy is a .txt holding the same JSON; Import reads either.
  // Where sharing isn't available (most desktops) it downloads a .json.
  function exportData() {
    const data = {
      logs: Store.getLogs(),
      prs: Store.getPRs(),
      settings: Store.getSettings(),
      completedDays: Store.getCompletedDays()
    };
    // v0.52: anything FORGE couldn't read and set aside goes along, untouched.
    const aside = {};
    try {
      const keys = Sandbox.on ? Object.keys(Sandbox.data).map(k => 'forge_' + k) : Object.keys(localStorage);
      keys.filter(k => /^forge_\w+_unreadable_\d+$/.test(k)).forEach(k => {
        aside[k] = Sandbox.on ? Sandbox.data[k.slice(6)] : localStorage.getItem(k);
      });
    } catch (e) {}
    if (Object.keys(aside).length) data.unreadable = aside;
    const json = JSON.stringify(data, null, 2);
    const stamp = todayLocal();

    let file = null;
    try { file = new File([json], `forge-backup-${stamp}.txt`, { type: 'text/plain' }); } catch (e) {}

    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: 'FORGE backup ' + stamp })
        .then(function() { markBackedUp(); })
        .catch(function(err) {
          // Cancelled from the share menu: not a backup. Anything else: download instead.
          if (err && err.name === 'AbortError') return;
          downloadBackup(json, stamp);
        });
      return;
    }
    downloadBackup(json, stamp);
  }

  function downloadBackup(json, stamp) {
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `forge-backup-${stamp}.json`;
    a.click();
    setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
    markBackedUp();
  }

  function markBackedUp() {
    Store.set('lastBackup', new Date().toISOString());
    if (state.currentTab === 'settings' || state.currentTab === 'home') renderTab(state.currentTab);
  }

  // Whole days since an ISO time, by local calendar date.
  function daysSince(iso) {
    const then = new Date(localDateOf(iso) + 'T00:00:00');
    const now = new Date(todayLocal() + 'T00:00:00');
    return Math.round((now - then) / 86400000);
  }

  // Overdue: something to lose and no backup in 14 days. A first backup gets
  // a week of grace from the first logged workout.
  const BACKUP_DUE_DAYS = 14;
  const FIRST_BACKUP_GRACE = 7;
  function backupInfo() {
    const last = Store.get('lastBackup');
    const firsts = [];
    Object.values(Store.getLogs()).forEach(list => (list || []).forEach(l => { if (l && l.completedAt) firsts.push(l.completedAt); }));
    const hasData = firsts.length > 0;
    if (last) {
      const d = daysSince(last);
      return { hasData, last, days: d, overdue: hasData && d >= BACKUP_DUE_DAYS };
    }
    const firstLog = firsts.sort()[0];
    return { hasData, last: null, days: null,
             overdue: hasData && daysSince(firstLog) >= FIRST_BACKUP_GRACE };
  }

  function agoText(days) {
    return days === 0 ? 'today' : days === 1 ? 'yesterday' : days + ' days ago';
  }

  function renderBackupStatus() {
    const b = backupInfo();
    const text = b.last ? 'Last backup: ' + agoText(b.days) : 'Never backed up';
    return `<div class="settings-help backup-status${b.overdue ? ' overdue' : ''}">
      ${text}. Sends a copy to Drive, email or a text, so a lost phone doesn't take your history with it.
    </div>
    <div class="settings-help backup-includes">A backup holds your workouts and sets, records, calendar, and settings, including age, body weight and units.</div>`;
  }

  // Home nudge: never in the sandbox or during a workout, and only when overdue.
  function renderBackupNudge() {
    if (Sandbox.on || state.workoutActive) return '';
    const b = backupInfo();
    if (!b.overdue) return '';
    const text = b.last ? 'No backup in ' + b.days + ' days' : 'Not backed up yet';
    return `<button class="backup-nudge" onclick="FORGE.exportData()">
      <i class="ti ti-alert-triangle"></i><span>${text}</span><span class="backup-nudge-go">Back up now</span>
    </button>`;
  }

  function importData(input) {
    const file = input.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function(e) {
      try {
        const data = JSON.parse(e.target.result);

        // Validate structure (v0.52: every part is checked before anything
        // is written, so a bad file can't half-replace what's on the phone)
        const bad = backupProblem(data);
        if (bad) {
          tell('FORGE can\u2019t restore that file', 'It isn\u2019t a FORGE backup it can use (' + bad + '). Nothing was changed.');
          input.value = '';
          return;
        }

        const parts = [];
        if (data.logs) parts.push('workout logs');
        if (data.prs) parts.push('PRs');
        if (data.settings) parts.push('settings');
        if (data.completedDays) parts.push('calendar history');

        askFirst({
          title: 'Restore from backup?', ok: 'Restore',
          body: `This will replace your current: ${parts.join(', ')}.\n\nWhat's on the phone now is kept, and Undo last restore in Settings brings it back.`,
          yes: () => {
            try { restoreFrom(data); }
            catch (err) { tell('Could not read that file', 'Pick a FORGE backup (.txt or .json).'); }
          }
        });
      } catch (err) {
        tell('Could not read that file', 'Pick a FORGE backup (.txt or .json).');
      }
      input.value = '';
    };
    reader.readAsText(file);
  }

  // The restore itself, once the file is checked and the question answered.
  function restoreFrom(data) {
    // The phone's own data, kept whole before the first write.
    const before = snapshotData();
    if (!Store.set('preRestore', before)) {
      tell('Nothing was restored', 'FORGE couldn\u2019t keep a copy of what\u2019s on the phone first. Free up some space and try again.');
      return;
    }
    try {
    const ok = [];
    if (data.logs) ok.push(Store.saveLogs(data.logs));
    if (data.prs) ok.push(Store.savePRs(data.prs));
    if (data.completedDays) ok.push(Store.set('completedDays', data.completedDays));
    if (data.settings) {
      // A backup from before v0.43 has no program or figure: keep this phone's.
      const mine = Store.getSettings();
      // v0.52.1: the borrowed choice drops its start date, or the backup's
      // older workouts would sit before it and not count toward the cycle.
      if (!data.settings.program && mine.program) {
        data.settings.program = Object.assign({}, mine.program);
        delete data.settings.program.startedAt;
      }
      if (!data.settings.figure && mine.figure) data.settings.figure = mine.figure;
      // v0.51: one without body weight or units keeps this phone's, rather
      // than falling back to 180 lb.
      ['bodyWeight', 'weightUnit', 'distUnit', 'age', 'smallestPlate', 'restPreset'].forEach(k => {   // v0.55: age and smallest plate too; v0.59: rest preset
        if (data.settings[k] === undefined && mine[k] !== undefined) data.settings[k] = mine[k];
      });
      ok.push(Store.saveSettings(data.settings));
      state.bodyWeight = data.settings.bodyWeight || 180;
      state.weightUnit = data.settings.weightUnit || 'lbs';
      state.distUnit = data.settings.distUnit === 'km' ? 'km' : 'mi';
    }
    if (ok.some(x => !x)) throw new Error('write failed');   // before anything reads the half-written mix

    migrateSizeShift();   // a backup from before v0.33 carries the old size names
    state.workoutSize = Store.getSettings().workoutSize || 'normal';
    stampLegacyProgram();
    applyProgram(Store.getSettings().program);
    state.pickedDayId = null;
    const healed = dropEmptySets();   // v0.61.1: a damaged phone's backup carries the damage
    migrateCompletedDays(); // imported backups may contain old poisoned entries
    applyBwModes();
    migratePRs();
    rebuildBwPRs();
    restoreSecondRecords();
    migratePerHand();
    if (healed.length) rebuildRecords(healed, true);
    refreshCycle();
    } catch (err) {
      Store.remove('preRestore');   // frees the room the put-back needs; before is still in memory
      const back = putBack(before);
      if (!back) Store.set('preRestore', before);
      tell('The restore didn\u2019t finish', back ? 'FORGE put back what was on the phone.'
        : 'The phone is too full to put everything back. Free up some space, then tap Undo last restore under Advanced.');
      renderTab('settings');
      return;
    }
    tell('Data restored', 'What was in the backup is on this phone now.');
    renderTab('home');
  }

  // ===== RESTORE SAFETY (v0.52) =====
  // What a restore would write, checked part by part. Returns a short reason,
  // or '' when the file is fine.
  function backupProblem(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return 'not a backup';
    const keys = ['logs', 'prs', 'settings', 'completedDays'];
    if (!keys.some(k => data[k] !== undefined && data[k] !== null)) return 'no workouts, records, settings or calendar in it';
    const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
    if (data.logs != null) {
      if (!isObj(data.logs)) return 'the workouts are damaged';
      for (const day of Object.keys(data.logs)) {
        const list = data.logs[day];
        if (!Array.isArray(list)) return 'the workouts are damaged';
        for (const e of list) {
          if (!isObj(e) || !Array.isArray(e.exercises)) return 'the workouts are damaged';
          if (e.exercises.some(x => !isObj(x) || !Array.isArray(x.sets))) return 'the workouts are damaged';
        }
      }
    }
    if (data.prs != null && !isObj(data.prs)) return 'the records are damaged';
    if (data.settings != null && !isObj(data.settings)) return 'the settings are damaged';
    if (data.completedDays != null) {
      if (!Array.isArray(data.completedDays) || data.completedDays.some(c => !isObj(c) || typeof c.date !== 'string')) return 'the calendar is damaged';
    }
    return '';
  }

  const RESTORE_KEYS = ['logs', 'prs', 'settings', 'completedDays'];
  // The four parts exactly as stored (null where the phone has none).
  function snapshotData() {
    const out = { takenAt: new Date().toISOString() };
    RESTORE_KEYS.forEach(k => { out[k] = Store.get(k); });
    return out;
  }
  function putBack(snap) {
    let all = true;
    RESTORE_KEYS.forEach(k => {
      if (snap[k] === null || snap[k] === undefined) Store.remove(k);
      else if (!Store.set(k, snap[k])) all = false;
    });
    const s = Store.getSettings();
    state.bodyWeight = s.bodyWeight || 180;
    state.weightUnit = s.weightUnit || 'lbs';
    state.distUnit = s.distUnit === 'km' ? 'km' : 'mi';
    state.workoutSize = s.workoutSize || 'normal';
    applyProgram(s.program);
    state.pickedDayId = null;
    applyBwModes();
    refreshCycle();
    return all;
  }

  // Settings > Advanced: put back what was on the phone before the last restore.
  function undoRestore() {
    const snap = Store.get('preRestore');
    if (!snap) return;
    askFirst({
      title: 'Undo last restore?', body: 'This puts back what was on the phone before the last restore. What the restore brought in goes.', ok: 'Put it back',
      yes: () => {
        if (!putBack(snap)) { tell('The phone is too full to put everything back', 'Free up some space and try again.'); renderTab('settings'); return; }
        Store.remove('preRestore');
        tell('Done', 'FORGE is back to how it was before the restore.');
        renderTab('home');
      }
    });
  }
  
  function clearToday() {
    const today = todayLocal();
    const completed = Store.getCompletedDays();
    const todayEntries = completed.filter(c => c.date === today);

    // Active session with nothing saved yet: just kill the session
    // Records set in a session that gets thrown away go with it.
    const activeIds = () => (state.activeWorkoutLog ? state.activeWorkoutLog.exercises.map(e => e.id) : []);

    // v0.61.3: say what goes, by name, the workout in progress included.
    const count = n => `${n} ${n === 1 ? 'set' : 'sets'}`;
    const setsIn = e => ((e && e.exercises) || []).reduce((n, x) => n + ((x && x.sets) || []).length, 0);
    const live = state.workoutActive && state.workoutPhase !== 'complete' && state.activeWorkoutLog;
    const liveLine = live ? `\u2022 ${(dayById(live.dayId) || { name: 'Workout' }).name}, still in progress: ${count(setsIn(live))}` : '';
    const ask = (lines, yes) => askFirst({
      title: 'Clear today\u2019s workout?', ok: 'Delete', yes: yes,
      body: `This deletes:\n${lines.filter(Boolean).join('\n')}\n\nRecords set in ${lines.filter(Boolean).length === 1 ? 'it' : 'them'} go too. This can\u2019t be undone.`
    });

    if (!todayEntries.length && state.workoutActive) {
      ask([liveLine], () => {
        const ids = activeIds();
        resetWorkoutState();
        rebuildRecords(ids);
        renderTab('home');
      });
      return;
    }

    if (!todayEntries.length) {
      tell('Nothing logged today');
      return;
    }

    const lines = todayEntries.map(c => { const e = logForEntry(c); return `\u2022 ${entryName(c)}${e ? ': ' + count(setsIn(e)) : ''}`; });
    ask(lines.concat([liveLine]), () => {
      const logs = Store.getLogs();
      const touched = activeIds();
      todayEntries.forEach(c => {
        if (c.dayId && c.dayId !== 'rest' && logs[c.dayId]) {
          logs[c.dayId].filter(log => log.completedAt && localDateOf(log.completedAt) === today)
            .forEach(log => (log.exercises || []).forEach(e => touched.push(e.id)));
          // Compare LOCAL dates. completedAt is UTC, so an evening workout's
          // raw string starts with tomorrow's date and never matched.
          logs[c.dayId] = logs[c.dayId].filter(
            log => !log.completedAt || localDateOf(log.completedAt) !== today
          );
          if (!logs[c.dayId].length) delete logs[c.dayId];
        }
      });
      Store.saveLogs(logs);
      Store.set('completedDays', completed.filter(c => c.date !== today));

      refreshCycle();          // no manual rollback; it recomputes
      resetWorkoutState();
      rebuildRecords(touched);
      renderTab('home');
    });
  }

  function clearData() {
    // Two questions, one after the other, each with its own tap.
    askFirst({
      title: 'Clear all data?', body: 'This will delete ALL workout data, PRs, and settings. Are you sure?', ok: 'Delete everything',
      yes: () => askFirst({ title: 'Really?', body: 'This cannot be undone.', ok: 'Yes, delete it all', yes: () => {
        Store.clearAll();   // in the sandbox, this wipes only the copy
        Store.set('seenRelease', RELEASE.id);   // a fresh start has nothing "new" to read
        // v0.61.3 (ledger 44): what's on screen goes back too, not after a restart.
        const fresh = Store.getSettings();
        state.bodyWeight = fresh.bodyWeight;
        state.weightUnit = fresh.weightUnit;
        state.distUnit = 'mi';
        state.workoutSize = fresh.workoutSize;
        applyProgram(null);
        applyBwModes();
        applyTheme();
        state.pickedDayId = null;
        refreshCycle();
        resetWorkoutState();
        renderTab('home');
        showQuiz();   // a cleared phone is a fresh phone (v0.43)
      } })
    });
  }

  // ===== PUBLIC API =====
  window.FORGE = {
    startWorkout,
    openStartSheet,
    pickStartSize,
    confirmStart,
    dismissPanel,
    openDaySheet,
    openKeySheet,
    setWorkoutSize,
    openPickerSheet,
    pickDay,
    toggleCountsAs,
    calendarPrev,
    calendarNext,
    goToWarmup,
    goToExercise,
    warmupDone,
    backToOverview,
    skipExercise,
    saveSet,
    addSet,
    cancelExtraSet,
    editSet,
    updateSet,
    cancelEdit,
    finishExercise,
    completeWorkout: () => completeWorkout(),
    finishStale, keepStale,
    deleteSet,
    retryFull,
    endWorkout,
    finishAndGoHome, copyFeedbackAddress,
    showInfo,
    showWarmupInfo,
    ackRelease,
    quizAbout,
    quizUnit,
    ackWelcome,
    coachAnswer,
    coachDownAnswer,
    setSmallestPlate,
    openHistory,
    openRecap,
    histMetric,
    histRange,
    histPick,
    toggleTimer: toggleTimer,
    extendTimer,
    openTracker,
    adjWeight,
    adjReps,
    adjSeconds,
    toggleStopwatch,
    bwTyped,
    bwPickSign,
    saveSettings,
    setRestVolume,
    testRestAlert,
    toggleRestVibrate,
    toggleCelebrationSound,
    openAddSheet,
    filterAdd,
    setAddFilter,
    addExercise,
    removeAdded,
    exportData,
    openLegal,
    clearData,
    clearToday,
    askAnswer,
    toggleWorkoutDetail,
    importData,
    undoRestore,
    resumeWorkout,
    openPlateCalc,
    closePlateCalc,
    plateAdd,
    plateRemoveAt,
    plateBar,
    plateClear,
    plateApply,
    updatePairTotal,
    exitSandbox, sandboxNewUser, seeAsNewUser, setTheme, setRestPreset, cancelSettings, pickAngle,
    quizAnswer, quizBack, quizFinish, quizSkip, quizCancel, quizPickOwn, quizPick, openProgramSheet, pickProgram, pickProgramGoal, pickProgramDays, startProgramDays, retakeQuiz, setFigure, setUnits
  };

  // ===== BOOT =====
  document.addEventListener('DOMContentLoaded', init);

})();
