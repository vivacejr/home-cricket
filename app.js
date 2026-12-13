'use strict';
/* Cricket Scorer — Avi v Aru.
   Each match: one innings each, enter the runs after each innings.
   Data lives in localStorage; optional backup/sync to a Google Sheet via Apps Script. */
(() => {
  const APP_VERSION = '2.2.0';
  const LS_KEY = 'cricket-scorer:v1';
  // The two players. Change the names here if you ever need to.
  const PLAYERS = ['Avi', 'Aru'];

  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : /(s|ch|sh|x)$/.test(w) ? 'es' : 's'}`;
  const isMatch = (m) => m && m.id && Array.isArray(m.scores) && (m.batFirst === 0 || m.batFirst === 1);

  /* ---------------- Storage ---------------- */
  function load() {
    let d = {};
    try { d = JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch (e) { d = {}; }
    return {
      matches: Array.isArray(d.matches) ? d.matches.filter(isMatch) : [],
      deleted: Array.isArray(d.deleted) ? d.deleted : [],
      sync: { url: '', last: 0, ...(d.sync || {}) },
    };
  }
  const S = load();
  function persist() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(S)); }
    catch (e) { toast('Could not save on this device (storage full?)'); }
  }
  const getMatch = (id) => S.matches.find((m) => m.id === id);
  const byNewest = (a, b) => b.createdAt - a.createdAt;
  const name = (side) => PLAYERS[side];

  /* ---------------- Match logic ---------------- */
  // scores[0] = runs of whoever batted first, scores[1] = runs of the chaser.
  const order = (m) => [m.batFirst, 1 - m.batFirst];
  const phase = (m) => (m.scores[0] == null ? 'inn1' : m.scores[1] == null ? 'inn2' : 'done');
  const scoreOf = (m, side) => m.scores[order(m).indexOf(side)];

  function resultOf(m) {
    const [a, b] = m.scores;
    const [first, second] = order(m);
    if (a > b) return { winner: first, margin: a - b, text: `${name(first)} won by ${plural(a - b, 'run')}` };
    if (b > a) return { winner: second, margin: b - a, text: `${name(second)} won the chase` };
    return { winner: null, margin: 0, text: 'Match tied!' };
  }

  function touch(m) {
    if (phase(m) === 'done') { m.status = 'done'; m.result = resultOf(m); }
    else { m.status = 'live'; delete m.result; }
    m.updatedAt = Date.now();
    persist();
    syncSoon(m.status === 'done' ? 1500 : 5000);
  }

  function createMatch(batFirst, toss) {
    const m = { id: uid(), createdAt: Date.now(), updatedAt: Date.now(), sides: [...PLAYERS], batFirst, scores: [null, null], status: 'live' };
    if (toss) m.toss = toss;
    S.matches.push(m);
    touch(m);
    return m;
  }

  function deleteMatch(id) {
    S.matches = S.matches.filter((m) => m.id !== id);
    if (!S.deleted.includes(id)) S.deleted.push(id);
    persist();
    syncSoon(1500);
  }

  /* ---------------- Google Sheets sync ---------------- */
  let syncTimer = null, syncing = false, syncErr = '';

  function sheetRow(m) {
    const [first, second] = order(m);
    const sc = (i) => (m.scores[i] == null ? '–' : m.scores[i]);
    return {
      date: new Date(m.createdAt).toLocaleString(),
      team1: name(first), team2: name(second),
      summary: `${name(first)} ${sc(0)} · ${name(second)} ${sc(1)}`,
      result: m.status === 'done' && m.result ? m.result.text : 'In progress',
    };
  }

  function mergeIn(matches, deleted) {
    const del = new Set([...(deleted || []), ...S.deleted]);
    const map = new Map(S.matches.map((m) => [m.id, m]));
    for (const raw of matches || []) {
      if (!isMatch(raw)) continue;
      const m = { ...raw }; delete m._row;
      const cur = map.get(m.id);
      if (!cur || (m.updatedAt || 0) > (cur.updatedAt || 0)) map.set(m.id, m);
    }
    S.matches = [...map.values()].filter((m) => !del.has(m.id));
  }

  function syncSoon(ms) {
    if (!S.sync.url) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => sync(true), ms);
  }

  async function sync(silent) {
    const url = S.sync.url;
    if (!url) { if (!silent) toast('Add your Google backup link in Settings first'); return; }
    if (syncing) { syncSoon(3000); return; }
    if (!navigator.onLine) { syncErr = 'Offline — will sync later'; updateSyncUI(); return; }
    clearTimeout(syncTimer);
    syncing = true; syncErr = ''; updateSyncUI();
    try {
      const sentDeleted = [...S.deleted];
      const payload = { action: 'sync', matches: S.matches.map((m) => ({ ...m, _row: sheetRow(m) })), deleted: sentDeleted };
      // text/plain body keeps this a "simple" request (no CORS preflight), which Apps Script needs.
      const res = await fetch(url, { method: 'POST', body: JSON.stringify(payload), redirect: 'follow' });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch (e) { throw new Error('Unexpected reply — check the link and that access is "Anyone"'); }
      if (!data.ok) throw new Error(data.error || 'Sync failed');
      mergeIn(data.matches, data.deleted);
      S.deleted = S.deleted.filter((id) => !sentDeleted.includes(id));
      S.sync.last = Date.now();
      persist();
      if (!silent) toast('Synced with Google Sheets ✓');
      refreshAfterSync();
    } catch (e) {
      syncErr = e.message || String(e);
      if (!silent) toast('Sync failed: ' + syncErr);
    } finally {
      syncing = false;
      updateSyncUI();
    }
  }

  function timeAgo(ts) {
    if (!ts) return 'never';
    const s = Math.round((Date.now() - ts) / 1000);
    if (s < 45) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return new Date(ts).toLocaleDateString();
  }
  function syncPill() {
    if (!S.sync.url) return `<a class="pill" href="#/settings"><span class="d"></span>Backup off</a>`;
    const cls = syncing ? 'busy' : syncErr ? 'err' : 'ok';
    const txt = syncing ? 'Syncing…' : syncErr ? 'Sync issue' : `Synced ${timeAgo(S.sync.last)}`;
    return `<button class="pill ${cls}" data-act="sync" data-sync-pill><span class="d"></span>${txt}</button>`;
  }
  function updateSyncUI() {
    document.querySelectorAll('[data-sync-pill]').forEach((el) => { el.outerHTML = syncPill(); });
    const st = $('#sync-status');
    if (st) st.innerHTML = syncStatusText();
  }
  function syncStatusText() {
    if (!S.sync.url) return 'Not set up yet.';
    if (syncing) return 'Syncing…';
    if (syncErr) return `<span style="color:var(--red)">⚠ ${esc(syncErr)}</span>`;
    return `✓ Connected · last synced ${timeAgo(S.sync.last)}`;
  }
  function refreshAfterSync() {
    const r = parseRoute();
    // Don't redraw a screen while someone is typing runs into it.
    if (r.name === 'match' && document.activeElement && document.activeElement.id === 'runs') return;
    if (['home', 'matches', 'stats', 'match'].includes(r.name)) render();
  }

  /* ---------------- UI helpers ---------------- */
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2000);
  }
  // In-page "Are you sure?" dialog (the browser's own confirm() pop-up is blocked in some app views).
  function askConfirm(message, okLabel) {
    return new Promise((resolve) => {
      document.querySelectorAll('.dlg-bg').forEach((x) => x.remove());
      const bg = document.createElement('div');
      bg.className = 'dlg-bg';
      bg.innerHTML = `<div class="dlg" role="alertdialog" aria-modal="true" aria-labelledby="dlg-msg">
        <p id="dlg-msg">${esc(message)}</p>
        <div class="btnrow"><button class="btn" data-ans="0">Cancel</button><button class="btn danger-fill" data-ans="1">${esc(okLabel)}</button></div>
      </div>`;
      const done = (v) => { bg.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
      const onKey = (e) => { if (e.key === 'Escape') done(false); };
      bg.addEventListener('click', (e) => {
        const b = e.target.closest('[data-ans]');
        if (b) done(b.dataset.ans === '1'); else if (e.target === bg) done(false);
      });
      document.addEventListener('keydown', onKey);
      document.body.appendChild(bg);
      bg.querySelector('[data-ans="0"]').focus();
    });
  }
  function buzz(p) { try { navigator.vibrate && navigator.vibrate(p); } catch (e) { /* ignore */ } }
  const fmtDate = (ts) => new Date(ts).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const fmtShort = (ts) => new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const fmtTime = (ts) => new Date(ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

  function matchCard(m) {
    const live = m.status !== 'done';
    const win = m.result ? m.result.winner : null;
    const line = (side) => {
      const sc = scoreOf(m, side);
      return `<div class="mline ${win === side ? 'win' : ''}"><span class="nm">${esc(name(side))}</span>
        <span class="sc">${sc == null ? '<span class="muted small">–</span>' : sc}</span></div>`;
    };
    return `<a class="card" href="#/match/${m.id}">
      ${order(m).map(line).join('')}
      <div class="mres"><span>${live ? '<span class="tag live">In progress</span>' : esc(m.result ? m.result.text : '')}</span>
      <span style="white-space:nowrap">${fmtShort(m.createdAt)}</span></div></a>`;
  }

  /* ---------------- Router ---------------- */
  function parseRoute() {
    const parts = (location.hash.replace(/^#\/?/, '') || '').split('/').filter(Boolean);
    return { name: parts[0] || 'home', id: parts[1] };
  }
  const views = {};
  let current = null;

  function render() {
    const r = parseRoute();
    const view = views[r.name] || views.home;
    if (current && current !== r.name && views[current] && views[current].leave) views[current].leave();
    const html = view.html(r);
    if (html == null) return; // view redirected
    $('#app').innerHTML = html;
    document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === (view.tab || r.name)));
    if (current !== r.name) window.scrollTo(0, 0);
    current = r.name;
    if (view.mount) view.mount(r);
  }
  const go = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };

  /* ---------------- Stats ---------------- */
  function aggregate() {
    const done = S.matches.filter((m) => m.status === 'done').sort((a, b) => a.createdAt - b.createdAt);
    const P = [0, 1].map(() => ({ m: 0, w: 0, l: 0, t: 0, runs: 0, hs: null, streak: 0, best: 0 }));
    const rec = { high: null, win: null, streak: null };
    let ties = 0, lastWinner = null, run = 0;
    for (const m of done) {
      const res = resultOf(m);
      if (res.winner == null) ties++;
      [0, 1].forEach((side) => {
        const p = P[side], sc = scoreOf(m, side);
        p.m++; p.runs += sc;
        if (res.winner == null) p.t++; else if (res.winner === side) p.w++; else p.l++;
        if (p.hs == null || sc > p.hs) p.hs = sc;
        if (!rec.high || sc > rec.high.v) rec.high = { v: sc, side, m };
      });
      if (res.winner != null && (!rec.win || res.margin > rec.win.v)) rec.win = { v: res.margin, side: res.winner, m };
      // winning streaks
      if (res.winner != null && res.winner === lastWinner) run++; else run = res.winner == null ? 0 : 1;
      lastWinner = res.winner;
      if (res.winner != null) {
        P[res.winner].best = Math.max(P[res.winner].best, run);
        if (!rec.streak || run > rec.streak.v) rec.streak = { v: run, side: res.winner };
      }
    }
    const streak = lastWinner != null && run >= 2 ? `${name(lastWinner)} has won the last ${run}` : '';
    return { P, rec, ties, played: done.length, streak };
  }

  function h2hCard(a) {
    const [A, B] = a.P;
    const total = a.played || 1;
    return `<div class="card">
      <div class="h2h">
        <div><div class="w">${A.w}</div><div class="n">${esc(name(0))}</div></div>
        <div class="dash">–</div>
        <div><div class="w">${B.w}</div><div class="n">${esc(name(1))}</div></div>
      </div>
      <div class="bar"><i style="width:${(A.w / total) * 100}%;background:var(--green)"></i><i style="width:${(a.ties / total) * 100}%;background:var(--line)"></i><i style="width:${(B.w / total) * 100}%;background:var(--amber)"></i></div>
      <div class="center small muted" style="margin-top:8px">${a.played ? plural(a.played, 'match') : 'No matches yet'}${a.ties ? ` · ${plural(a.ties, 'tie')}` : ''}${a.streak ? ` · ${esc(a.streak)}` : ''}</div>
    </div>`;
  }

  /* ---------------- Home ---------------- */
  views.home = {
    html() {
      const live = S.matches.filter((m) => m.status !== 'done').sort(byNewest);
      const done = S.matches.filter((m) => m.status === 'done').sort(byNewest);
      return `
        <div class="topbar"><h1>🏏 ${esc(name(0))} v ${esc(name(1))}</h1>${syncPill()}</div>
        ${h2hCard(aggregate())}
        ${live.map((m) => {
          const p = phase(m);
          const batting = order(m)[p === 'inn1' ? 0 : 1];
          return `<a class="card livecard" href="#/match/${m.id}">
            <div class="row between"><span class="tag live">In progress</span><span class="small muted">${fmtShort(m.createdAt)}</span></div>
            <div style="margin-top:8px;font-weight:700">${esc(name(batting))} is batting${p === 'inn2' ? ` · needs ${m.scores[0] + 1}` : ''}</div>
            <div class="small muted">Tap to enter runs →</div></a>`;
        }).join('')}
        <a class="btn primary block big" href="#/new" style="margin-top:12px">＋ New match</a>
        <h2 class="row between"><span>Recent matches</span>${done.length > 3 ? '<a href="#/matches" class="small">See all</a>' : ''}</h2>
        ${done.length ? `<div class="mlist">${done.slice(0, 3).map(matchCard).join('')}</div>`
          : `<div class="empty-state"><div class="e">🏟️</div><p>No finished matches yet.</p></div>`}
      `;
    },
  };

  /* ---------------- New match ---------------- */
  let draft = { mode: 'pick', toss: null };
  views.new = {
    tab: 'home',
    html() {
      const [n1, n2] = PLAYERS;
      let body;
      if (draft.mode === 'pick') {
        body = `
          <h2>Who bats first?</h2>
          <div class="stack">
            <button class="btn big block" data-act="start" data-v="0">🏏 ${esc(n1)} bats first</button>
            <button class="btn big block" data-act="start" data-v="1">🏏 ${esc(n2)} bats first</button>
          </div>`;
      } else {
        const t = draft.toss;
        body = `
          <div class="card center" style="margin-top:16px">
            <div class="coin" id="coin">🪙</div>
            <p id="toss-msg" style="margin:8px 0 14px">${t ? `${t.call}! <b>${esc(name(t.winner))}</b> won the toss.` : 'Flip the coin to see who wins the toss.'}</p>
            <button class="btn block ${t ? '' : 'primary big'}" data-act="toss">${t ? 'Flip again' : 'Flip coin'}</button>
          </div>
          ${t ? `<h2>${esc(name(t.winner))} chooses to…</h2>
            <div class="grid2">
              <button class="btn big primary" data-act="toss-choose" data-c="bat">🏏 Bat</button>
              <button class="btn big primary" data-act="toss-choose" data-c="bowl">🎯 Bowl</button>
            </div>` : ''}`;
      }
      return `
        <div class="topbar"><button class="iconbtn" data-act="back" aria-label="Back">←</button><h1>New match</h1></div>
        <div class="seg">
          <button type="button" data-act="mode" data-v="pick" class="${draft.mode === 'pick' ? 'on' : ''}">We'll choose</button>
          <button type="button" data-act="mode" data-v="toss" class="${draft.mode === 'toss' ? 'on' : ''}">Toss a coin</button>
        </div>
        ${body}`;
    },
    leave() { draft = { mode: 'pick', toss: null }; },
  };

  /* ---------------- Match (enter runs / result) ---------------- */
  let editing = null; // { id, i } while correcting a saved score

  /* ---------------- Cheeky commentary ----------------
     One line, shown once right after the 2nd innings score is saved.
     Kept only in memory: never saved on the device or sent to the backup. */
  let quip = null; // { id, text } for the match just finished
  let lastQuip = '';
  const QUIPS = {
    "duck": [
      "{D} scored a duck. Quack quack. 🦆",
      "Zero runs for {D}. The bat was purely decorative.",
      "Breaking news: {D} has been reported missing at the crease.",
      "{D} got nothing. Not a single run. Impressive, in a way.",
      "{D} has been awarded a golden duck. Please collect it from the pond. 🦆",
      "{D}'s scorecard is so clean you could eat off it.",
      "0 runs. {D} was saving them for a special occasion.",
      "{D} tried the 'don't score any runs' strategy. Bold. Didn't work.",
      "Somewhere, a duck is very proud of {D}. 🦆",
      "{D} made exactly as many runs as a garden gnome would.",
      "The scoreboard operator had the day off, thanks to {D}.",
      "{D}'s innings: zero runs, zero excuses, zero dignity.",
      "{D} is now an honorary member of the duck pond. 🦆",
      "Nought. Nada. Zilch. Thank you, {D}.",
      "{D} walked out, walked back. That was the whole innings.",
      "{D} has invented a new shot: the 'miss everything'.",
      "{D} scored zero. Even the ball felt bad.",
      "Quack! That's the sound of {D}'s innings. 🦆",
      "{D}'s bat is asking for a transfer.",
      "{D} kept the score nice and round. Very round. Zero round.",
      "A duck for {D}. Bring bread next time. 🦆",
      "{D} scored 0. On the bright side, it can only get better."
    ],
    "tie": [
      "A tie! Nobody wins, everybody is annoyed.",
      "Perfectly balanced, as all things should be. Play again.",
      "Same score. Did you two plan this?",
      "A tie. The cricket gods could not pick a favourite either.",
      "Tied! Somebody has to win the next one. Probably.",
      "{A} and {B} are exactly as good as each other. Or as bad.",
      "Dead heat. This calls for a dramatic rematch.",
      "Tie. Both of you lose. Congratulations.",
      "Even-stevens. The umpire is going for a lie down.",
      "A tie! {A} and {B} are now legally required to play again.",
      "Nobody won. Nobody lost. Nobody is happy.",
      "Equal scores. Some call it balance. Others call it boring.",
      "A tie: the hug-it-out of cricket results. Don't actually hug.",
      "Identical scores. Are you sure {A} and {B} aren't the same person?",
      "It's a tie. Both of you will claim a moral victory. Both of you are wrong.",
      "Scores level. The trophy has been sawn in half.",
      "A tie! History will remember this as... a tie.",
      "Draw-ish. Tie-ish. Annoying-ish.",
      "Same runs, different excuses. Tie!",
      "Level pegging. {A} blames {B}. {B} blames {A}. Classic."
    ],
    "close": [
      "Hearts were in mouths. Mostly {L}'s.",
      "{L} was THIS close. Unlucky. Or just not good enough?",
      "Won by a whisker. {W} is pretending that was the plan all along.",
      "That was closer than {L}'s excuses are about to be.",
      "Nail-biter! {L} will be thinking about this one at bedtime.",
      "{W} wins by a hair. {L} will be measuring that hair for weeks.",
      "So close! {L} can almost taste victory. It tastes like defeat.",
      "{W} squeaked home. Squeak squeak. 🐭",
      "A few runs in it. {L} is already replaying every single ball.",
      "{L} lost by the tiniest margin. The tiniest. Still a loss though.",
      "Phew! {W} nearly threw that away. Nearly.",
      "That was tighter than a new pair of school shoes.",
      "{W} wins! {L} is calling for a video review. There is no video.",
      "Edge-of-the-seat stuff. {L} has fallen off the seat.",
      "{W} won by a nose. {L} is blaming the nose.",
      "Close finish! {L} needed just a bit more. A bit more skill, mostly.",
      "{W} survives! The crowd (the garden fence) goes wild.",
      "That margin was smaller than {L}'s chances of hearing the end of it.",
      "Nerve-shredder! {W} held it together. Barely.",
      "{L} was one big hit away from glory. The big hit stayed home.",
      "A thriller! {W} wins and immediately acts like it was easy.",
      "{W} by a few runs. {L} will say the boundary was too short.",
      "Close, but no trophy, {L}.",
      "{W} wins the squeaker. {L} wants to check the maths.",
      "Tiny margin, huge bragging rights for {W}.",
      "{L} lost by so little it barely counts. It counts.",
      "Down to the wire! The wire has chosen {W}.",
      "That was a heart-attack match. {W} survived it better.",
      "{L} came within touching distance. Then didn't touch it.",
      "Photo finish! {W} is the one smiling in the photo. 📸"
    ],
    "thrashing": [
      "{L} has been sent to the shadow realm.",
      "That wasn't a match, that was a lesson. Class dismissed, {L}.",
      "{W} won so big the neighbours heard about it.",
      "{L}, maybe try a different sport? Just a thought.",
      "Someone call an ambulance. Not for {W}.",
      "{W} won by a mile. {L} is still walking it.",
      "That was a demolition. {L} has been flattened like a pancake. 🥞",
      "{W} didn't just win, {W} won with extra cheese.",
      "{L} got absolutely bulldozed. Beep beep. 🚜",
      "Thrashing alert! {L} is advised to stay indoors.",
      "That margin is visible from space.",
      "{W} won so easily it looked like practice.",
      "{L} should ask for a refund on that innings.",
      "{W} wiped the floor with {L}. The floor is very clean now.",
      "Mercy rule requested by {L}. Request denied.",
      "That wasn't a contest, that was a {W} highlights reel.",
      "{L} has been beaten so badly the ball feels sorry.",
      "{W} won by a LOT. Please write it down, {L} won't.",
      "Total domination. {W} for president.",
      "{L} brought a spoon to a bat fight. 🥄",
      "{W} 1, {L} 0, and it wasn't even close.",
      "{L} lost so badly the scoreboard needed a nap.",
      "{W} turned {L} into a cautionary tale.",
      "That margin has its own postcode.",
      "{L}, the good news: the next match can't be worse. Probably.",
      "Rout! {L} is now accepting sympathy cards.",
      "{W} was playing cricket. {L} was playing catch-up. Forever.",
      "{W} won by enough runs to fill a bus. 🚌",
      "{L} got outplayed, outscored and out-everythinged.",
      "Big win for {W}. Bigger sulk incoming from {L}."
    ],
    "lowScore": [
      "{L} batted like the ball was a total stranger.",
      "{L}'s innings was shorter than an ad break.",
      "Blink and you missed {L}'s innings.",
      "{L} came, {L} saw, {L} went straight back to the pavilion.",
      "{L}'s score fits on one hand. With fingers to spare.",
      "{L} batted like there was a train to catch. 🚂",
      "Single digits for {L}. Single digits!",
      "{L}'s innings was over before the snacks were open.",
      "{L} scored a few runs, then remembered they had homework.",
      "Was {L} batting or just visiting?",
      "{L}'s bat swung a lot. Mostly at air.",
      "{L} had a quick little innings. Very little. Very quick.",
      "That was {L}'s shortest innings since the last shortest innings.",
      "{L} got out faster than a cat leaves a bath. 🐈",
      "{L}'s runs could fit in a matchbox.",
      "Hello and goodbye from {L}'s innings. 👋",
      "{L} decided runs were overrated today.",
      "{L} scored like it was a library. Very quiet.",
      "{L}'s innings was a trailer. The movie never came out.",
      "{L} made a cameo appearance at the crease.",
      "{L} batted in a hurry. A big, unnecessary hurry.",
      "Low score for {L}. Very low. Limbo-champion low.",
      "{L} has just discovered how heavy a bat is.",
      "{L} gave the fielders the day off.",
      "{L} scored fewer runs than there are slices in a pizza. 🍕"
    ],
    "bigScore": [
      "{W} hit {S}. Somebody check that bat for springs.",
      "{S} runs from {W}! The ball has filed a complaint.",
      "{W} scored {S}. The ball needs a holiday. 🏖️",
      "{S}! {W} is officially too good for the back garden.",
      "{W} piled up {S}. The neighbours want their windows checked.",
      "{S} runs?! Has {W} been secretly training?",
      "{W} made {S}. That's a lot of running. Or hitting. Mostly hitting.",
      "{S} for {W}! Someone ring the cricket board.",
      "{W} scored {S} and didn't even break a sweat. Probably.",
      "{W}'s {S} will be talked about for generations. At least till Tuesday.",
      "{S} runs! {W}'s bat is on fire. 🔥 Please put it out.",
      "{W} hit {S}. The ball is now in witness protection.",
      "{S} from {W}. Bowlers everywhere are crying.",
      "{W} smashed {S}. {L} smashed nothing.",
      "{S} runs! {W} is now demanding a statue.",
      "{W} scored {S}. That's not batting, that's showing off.",
      "{S} for {W}! The garden fence has been hit more times than a piñata.",
      "{W} put up {S}. {L} put up a white flag. 🏳️",
      "{S}! {W} has entered beast mode. 🦁",
      "{W} with {S}. Even the birds stopped to watch. 🐦"
    ],
    "chase": [
      "{W} chased it down like it owed them money.",
      "Target? What target? {W} strolled home.",
      "{L} set a target. {W} treated it like a suggestion.",
      "{W} chased that like a dog chasing a tennis ball. 🎾",
      "Chase complete! {W} didn't even look at the scoreboard.",
      "{L} defended that total like a paper umbrella in a storm. ☂️",
      "{W} saw the target and said 'is that all?'",
      "Successful chase! {L}'s total just wasn't enough.",
      "{W} hunted down those runs like a hungry cheetah. 🐆",
      "{L} thought that score was safe. {L} thought wrong.",
      "{W} chased it with time to spare for a snack.",
      "The chase is on! The chase is... over. {W} wins.",
      "{W} ran down that target like it was the ice cream van. 🍦",
      "{W} made that chase look easy. {L} made the target look small.",
      "Chase master {W} does it again.",
      "{W} knocked off the runs like ticking a to-do list. ✅",
      "{L} gave {W} a target. {W} gave it back with interest.",
      "Cool, calm and chasing: {W} brings it home.",
      "{W} made that chase look like a walk in the park. It probably was in the park.",
      "{L}'s score has been chased, caught and tidied away.",
      "{W} chased it down. {L} is now chasing an excuse.",
      "That target lasted as long as a sandcastle at high tide.",
      "{W} chased like a pro. {L} defended like a sleepy goalkeeper.",
      "Run chase done and dusted. {W} takes a bow.",
      "{L} set the bar. {W} jumped right over it."
    ],
    "win": [
      "{W} wins. {L} will be demanding a rematch in 3… 2… 1…",
      "Another day, another {W} victory speech incoming.",
      "{W}: 1, {L}'s ego: 0.",
      "The umpire (also known as nobody) declares {W} the winner.",
      "{L} is already blaming the pitch.",
      "{W} is now unbearable. Good luck, everyone.",
      "{L} played well. Just not as well as {W}.",
      "{W} wins! Please send all complaints to {L}.",
      "{W} is the champion. For today. Enjoy it.",
      "{L} lost, but looked great doing it. Not really.",
      "{W} takes the win. {L} takes the blame.",
      "{W} victorious! {L} suspicious.",
      "{L} says the sun was in their eyes. Suspicious. ☀️",
      "{W} won. {L} is checking if 'best of three' is allowed.",
      "{W} wins and will mention this at dinner. Many times.",
      "{L} is calling it a warm-up match now.",
      "Victory for {W}! {L} is updating the excuses list.",
      "{W} is doing a victory dance. Nobody asked for the dance. 💃",
      "{L} had a plan. The plan did not work.",
      "{W} wins! Bragging rights unlocked. 🔓",
      "{L} would like everyone to know it was a practice match.",
      "{W} played like a legend. {L} played like the legend's little helper.",
      "{W} wins! The trophy is imaginary but the smugness is real.",
      "{L} has demanded a recount. There's nothing to recount.",
      "{W} won fair and square. {L} disagrees about the square.",
      "And the winner is... {W}! {L} has left the chat.",
      "{L} was robbed! (By {W}. Of runs.)",
      "{W} wins! {L} will now go and practise in secret.",
      "Today's winner: {W}. Today's runner-up: also known as {L}.",
      "{W} came to play. {L} came to... also play. Less well.",
      "{L} lost, but it builds character. Lots of character.",
      "{W} claims victory and the last biscuit. 🍪",
      "{L} is blaming the bat. The bat is blaming {L}.",
      "{W} wins! {L} is still looking for the ball.",
      "{W}'s victory speech will now last 20 minutes.",
      "{L} will be back. Probably to lose again. Kidding. Mostly.",
      "{W} was simply better today. Ouch.",
      "{L}, there's always next time. And the time after that.",
      "{W} wins! Someone stop {W} from wearing a crown. 👑",
      "Game over for {L}. Insert coin to try again. 🪙",
      "{W} wins. {L} has gone very quiet.",
      "The scoreboard doesn't lie: {W} wins. {L} wishes it did."
    ]
  };

  function pickQuip(m) {
    const res = resultOf(m);
    const [a, b] = m.scores;
    const [first, second] = order(m);
    const W = res.winner != null ? name(res.winner) : '';
    const L = res.winner != null ? name(1 - res.winner) : '';
    const wScore = res.winner === first ? a : b;
    const lScore = res.winner === first ? b : a;
    let D = '';
    let pool;
    if (a === 0 || b === 0) { pool = QUIPS.duck; D = name(a === 0 ? first : second); }
    else if (res.winner == null) pool = QUIPS.tie;
    else {
      // Every situation that fits this result gets a chance, so more lines get used.
      const fits = [];
      if (res.margin <= 5) fits.push(QUIPS.close);
      if (res.margin >= 30) fits.push(QUIPS.thrashing);
      if (lScore < 10) fits.push(QUIPS.lowScore);
      if (wScore >= 50) fits.push(QUIPS.bigScore);
      if (res.winner === second) fits.push(QUIPS.chase);
      fits.push(QUIPS.win);
      pool = fits[Math.floor(Math.random() * fits.length)];
    }
    const options = pool.length > 1 ? pool.filter((q) => q !== lastQuip) : pool;
    const line = options[Math.floor(Math.random() * options.length)];
    lastQuip = line;
    return line.replace(/\{W\}/g, W).replace(/\{L\}/g, L).replace(/\{D\}/g, D)
      .replace(/\{A\}/g, name(0)).replace(/\{B\}/g, name(1)).replace(/\{S\}/g, String(wScore));
  }
  views.match = {
    tab: 'matches',
    html(r) {
      const m = getMatch(r.id);
      if (!m) { go('#/'); return null; }
      const p = phase(m);
      const [first, second] = order(m);
      const edit = editing && editing.id === m.id ? editing.i : null;
      const entryIdx = edit != null ? edit : p === 'inn1' ? 0 : p === 'inn2' ? 1 : null;

      const inningsRow = (i) => {
        const side = order(m)[i];
        const sc = m.scores[i];
        const status = sc != null ? `<b class="big-sc">${sc}</b>` : entryIdx === i ? '<span class="muted">batting…</span>' : '<span class="muted">yet to bat</span>';
        return `<div class="inn ${entryIdx === i ? 'now' : ''}">
          <div><div class="small muted">${i ? '2nd' : '1st'} innings</div><div class="inn-name">${esc(name(side))}</div></div>
          <div class="row">${status}${sc != null && entryIdx == null ? `<button class="iconbtn small-ic" data-act="edit" data-i="${i}" aria-label="Edit ${esc(name(side))}'s runs">✎</button>` : ''}</div>
        </div>`;
      };

      let chase = '';
      if (m.scores[0] != null && p !== 'done') chase = `<div class="chase-line">${esc(name(second))} needs <b>${m.scores[0] + 1}</b> to win</div>`;

      let entry = '';
      if (entryIdx != null) {
        const who = name(order(m)[entryIdx]);
        const val = edit != null ? m.scores[edit] : '';
        entry = `<form class="card entry" data-form="runs">
          <label for="runs" class="entry-q">How many runs did <b>${esc(who)}</b> score?</label>
          <input id="runs" class="runs-input" type="number" inputmode="numeric" pattern="[0-9]*" min="0" max="999" value="${val}" placeholder="0" autocomplete="off">
          <button class="btn primary block big" type="submit">Save ${esc(who)}'s runs</button>
          ${edit != null ? '<button class="btn block" type="button" data-act="cancel-edit" style="margin-top:8px">Cancel</button>' : ''}
        </form>`;
      }

      const result = p === 'done' && edit == null
        ? `<div class="banner result"><div class="big">${esc(m.result.text)}</div><div style="font-size:2rem;margin-top:6px">${m.result.winner != null ? '🏆' : '🤝'}</div></div>
           ${quip && quip.id === m.id ? `<div class="quip"><span class="quip-mic" aria-hidden="true">🎙️</span><span>${esc(quip.text)}</span></div>` : ''}
           <div class="btnrow" style="margin-top:10px"><a class="btn primary" href="#/new">＋ New match</a><a class="btn" href="#/">Home</a></div>`
        : '';

      const toss = m.toss ? `<div class="small muted" style="margin-top:10px">${esc(name(m.toss.winner))} won the toss and chose to ${m.toss.choice}.</div>` : '';

      return `
        <div class="topbar">
          <a class="iconbtn" href="#/" aria-label="Home">←</a>
          <h1>${esc(name(0))} v ${esc(name(1))}</h1>
          ${syncPill()}
        </div>
        <div class="small muted" style="margin:-6px 0 10px">${fmtDate(m.createdAt)} · ${fmtTime(m.createdAt)}</div>
        <div class="board">
          ${inningsRow(0)}
          ${inningsRow(1)}
          ${chase}
        </div>
        ${entry}
        ${result}
        ${toss}
        <div class="btnrow" style="margin-top:22px"><button class="btn danger" data-act="delete" data-id="${m.id}">Delete match</button></div>`;
    },
    mount() {
      const inp = $('#runs');
      if (inp && !matchMedia('(pointer: coarse)').matches) inp.focus();
    },
    leave() { editing = null; quip = null; },
  };

  function saveRuns(form) {
    const m = getMatch(parseRoute().id);
    if (!m) return;
    const raw = $('#runs', form).value.trim();
    const v = Number(raw);
    if (raw === '' || !Number.isInteger(v) || v < 0 || v > 999) { toast('Enter the runs as a whole number'); $('#runs', form).focus(); return; }
    const wasEditing = !!(editing && editing.id === m.id);
    const i = wasEditing ? editing.i : phase(m) === 'inn1' ? 0 : 1;
    m.scores[i] = v;
    editing = null;
    touch(m);
    document.activeElement && document.activeElement.blur();
    quip = null;
    if (phase(m) === 'done' && !wasEditing && i === 1) quip = { id: m.id, text: pickQuip(m) };
    if (phase(m) === 'done') { buzz([40, 40, 80]); toast(m.result.text); }
    else { buzz(15); toast(`${name(order(m)[1])} needs ${m.scores[0] + 1} to win`); }
    render();
  }

  /* ---------------- Matches list ---------------- */
  views.matches = {
    html() {
      const all = S.matches.slice().sort(byNewest);
      if (!all.length) return `<div class="topbar"><h1>Matches</h1>${syncPill()}</div>
        <div class="empty-state"><div class="e">📋</div><p>No matches yet.</p><a class="btn primary" href="#/new">Start a match</a></div>`;
      return `<div class="topbar"><h1>Matches</h1>${syncPill()}</div><div class="mlist">${all.map(matchCard).join('')}</div>`;
    },
  };

  /* ---------------- Stats ---------------- */
  views.stats = {
    html() {
      const a = aggregate();
      if (!a.played) return `<div class="topbar"><h1>Stats</h1>${syncPill()}</div>
        <div class="empty-state"><div class="e">📊</div><p>Finish a match to see stats here.</p></div>`;
      const cell = (v, l) => `<div><b>${v}</b><span>${l}</span></div>`;
      const pcard = (side) => {
        const p = a.P[side];
        return `<div class="card"><div class="row between"><h3 style="margin:0">${esc(name(side))}</h3><span class="small muted">${plural(p.m, 'match')}</span></div>
          <div class="stats">
            ${cell(p.w, 'Won')}${cell(p.l, 'Lost')}${cell(p.m ? Math.round((p.w / p.m) * 100) + '%' : '–', 'Win rate')}
            ${cell(p.hs ?? '–', 'Highest')}${cell(p.m ? (p.runs / p.m).toFixed(1) : '–', 'Average')}${cell(p.runs, 'Total runs')}
          </div>
          <div class="small muted" style="margin-top:8px">Longest winning streak: <b style="color:var(--ink)">${p.best}</b></div></div>`;
      };
      const recLine = (label, val, r) => (r ? `<div class="mline" style="padding:6px 0"><span class="muted">${label}</span><span><b>${val}</b> <span class="small muted">${esc(name(r.side))}${r.m ? ` · <a href="#/match/${r.m.id}">${fmtShort(r.m.createdAt)}</a>` : ''}</span></span></div>` : '');
      return `<div class="topbar"><h1>Stats</h1>${syncPill()}</div>
        ${h2hCard(a)}
        <h2>Records</h2>
        <div class="card">
          ${recLine('Highest score', a.rec.high && a.rec.high.v, a.rec.high)}
          ${recLine('Biggest win', a.rec.win && plural(a.rec.win.v, 'run'), a.rec.win)}
          ${recLine('Longest streak', a.rec.streak && plural(a.rec.streak.v, 'win'), a.rec.streak)}
        </div>
        <h2>Players</h2>
        <div class="stack">${pcard(0)}${pcard(1)}</div>
        <p class="small muted">Stats count finished matches only.</p>`;
    },
  };

  /* ---------------- Settings ---------------- */
  let scriptCode = null;
  views.settings = {
    html() {
      return `<div class="topbar"><h1>Settings</h1></div>
        <h2>☁️ Google backup</h2>
        <div class="card">
          <p class="small" style="margin-top:0">Back up every match to a Google Sheet you own. Use the same link on every phone and laptop and they will all share the same scores.</p>
          <label class="field"><span>Backup link (Apps Script web app URL)</span>
            <input type="url" id="sync-url" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(S.sync.url)}" autocomplete="off" spellcheck="false"></label>
          <div class="small muted" id="sync-status" style="margin-bottom:12px">${syncStatusText()}</div>
          <div class="btnrow"><button class="btn primary" data-act="save-url">Save &amp; sync</button><button class="btn" data-act="sync" ${S.sync.url ? '' : 'disabled'}>Sync now</button></div>
        </div>
        <details class="card" style="margin-top:10px" id="howto">
          <summary>How to set up Google backup (5 minutes, one time)</summary>
          <ol class="steps small">
            <li>Open <a href="https://sheets.new" target="_blank" rel="noopener">sheets.new</a> to create a new Google Sheet. Name it <b>Cricket Scores</b>.</li>
            <li>In the sheet, click <b>Extensions → Apps Script</b>.</li>
            <li>Delete what's there, then paste the code below (tap <b>Copy code</b>). Click 💾 <b>Save</b>.</li>
            <li>Click <b>Deploy → New deployment</b>. Click the ⚙️ gear → <b>Web app</b>. Set <b>Execute as: Me</b> and <b>Who has access: Anyone</b>. Click <b>Deploy</b> and allow access when Google asks (choose <i>Advanced → Go to project</i> if you see a warning — it's your own script).</li>
            <li>Copy the <b>Web app URL</b> (ends in <code>/exec</code>), paste it in the box above and tap <b>Save &amp; sync</b>. Do the same on your other devices.</li>
          </ol>
          <button class="btn block" data-act="copy-code">📋 Copy code</button>
          <pre class="code" id="code">Loading…</pre>
          <p class="small muted">Keep the link private — anyone who has it can read and change your scores. Scores show up in the <b>Matches</b> tab of the sheet.</p>
        </details>

        <h2>💾 Backup file</h2>
        <div class="card">
          <p class="small" style="margin-top:0">Save all matches to a file, or load them from one (merges with what's here).</p>
          <div class="btnrow"><button class="btn" data-act="export">⬇ Export</button><label class="btn" style="margin:0">⬆ Import<input type="file" accept="application/json,.json" id="import" hidden></label></div>
        </div>

        <h2>📱 Install on your phone</h2>
        <div class="card small">
          <p style="margin-top:0"><b>iPhone (Safari):</b> tap Share → <i>Add to Home Screen</i>.</p>
          <p style="margin-bottom:0"><b>Android (Chrome):</b> tap ⋮ → <i>Add to Home screen</i> / <i>Install app</i>. It works offline too.</p>
        </div>

        <h2>Danger zone</h2>
        <div class="card">
          <button class="btn danger block" data-act="wipe">Delete all matches on this device</button>
          <p class="small muted" style="margin-bottom:0">Matches already in your Google Sheet stay there and will come back on next sync.</p>
        </div>
        <p class="small muted center" style="margin-top:20px">Cricket Scorer v${APP_VERSION} · ${plural(S.matches.length, 'match')} stored</p>`;
    },
    mount() {
      const code = $('#code');
      const show = (t) => { scriptCode = t; code.textContent = t; };
      if (scriptCode) show(scriptCode);
      else fetch('google-apps-script.js').then((r) => r.text()).then(show).catch(() => { code.textContent = 'Could not load — open google-apps-script.js from the project.'; });
      $('#import').addEventListener('change', importFile);
    },
  };

  function exportData() {
    const data = JSON.stringify({ app: 'cricket-scorer', version: 2, exportedAt: new Date().toISOString(), matches: S.matches, deleted: S.deleted }, null, 1);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    a.download = `cricket-scores-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function importFile(e) {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      const before = S.matches.length;
      mergeIn(d.matches || [], d.deleted || []);
      persist();
      syncSoon(1000);
      toast(`Imported — ${plural(S.matches.length - before, 'new match')}`);
      render();
    } catch (err) { toast('That file could not be read'); }
  }

  /* ---------------- Actions ---------------- */
  const actions = {
    back() { if (history.length > 1) history.back(); else go('#/'); },
    sync() { sync(false); },
    mode(el) { draft.mode = el.dataset.v; render(); },
    start(el) {
      const m = createMatch(+el.dataset.v, null);
      location.replace(`#/match/${m.id}`);
    },
    toss() {
      const coin = $('#coin');
      coin.classList.remove('flip'); void coin.offsetWidth; coin.classList.add('flip');
      $('#toss-msg').textContent = '…';
      const t = { winner: Math.random() < 0.5 ? 0 : 1, call: Math.random() < 0.5 ? 'Heads' : 'Tails' };
      setTimeout(() => { draft.toss = t; buzz(20); render(); }, 900);
    },
    'toss-choose'(el) {
      const t = draft.toss; if (!t) return;
      const choice = el.dataset.c;
      const batFirst = choice === 'bat' ? t.winner : 1 - t.winner;
      const m = createMatch(batFirst, { winner: t.winner, choice });
      location.replace(`#/match/${m.id}`);
    },
    edit(el) { editing = { id: parseRoute().id, i: +el.dataset.i }; render(); },
    'cancel-edit'() { editing = null; render(); },
    async delete(el) {
      if (!(await askConfirm('Delete this match? This cannot be undone.', 'Delete'))) return;
      deleteMatch(el.dataset.id); toast('Match deleted'); go('#/');
    },
    'save-url'() {
      const v = $('#sync-url').value.trim();
      if (v && !/^https:\/\/script\.google(usercontent)?\.com\//.test(v)) { toast('That doesn\'t look like an Apps Script link'); return; }
      S.sync.url = v; syncErr = ''; persist();
      if (v) sync(false); else { toast('Google backup turned off'); render(); }
    },
    async 'copy-code'() {
      try { await navigator.clipboard.writeText(scriptCode || $('#code').textContent); toast('Code copied'); }
      catch (e) { const rg = document.createRange(); rg.selectNodeContents($('#code')); getSelection().removeAllRanges(); getSelection().addRange(rg); toast('Selected — now copy it'); }
    },
    export: exportData,
    async wipe() {
      if (!(await askConfirm('Delete ALL matches on this device? This cannot be undone (except from your Google Sheet or a backup file).', 'Delete all'))) return;
      S.matches = []; persist(); toast('All matches deleted on this device'); render();
    },
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const fn = actions[el.dataset.act];
    if (fn) { e.preventDefault(); fn(el, e); }
  });
  document.addEventListener('submit', (e) => {
    if (e.target.dataset.form === 'runs') { e.preventDefault(); saveRuns(e.target); }
  });

  window.addEventListener('hashchange', render);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && S.sync.url && Date.now() - S.sync.last > 30000) sync(true);
  });
  window.addEventListener('online', () => syncSoon(500));
  setInterval(updateSyncUI, 60000); // keep "synced x min ago" fresh
  window.addEventListener('storage', (e) => { // another tab changed the data
    if (e.key !== LS_KEY) return;
    Object.assign(S, load());
    refreshAfterSync();
  });

  render();
  if (S.sync.url) setTimeout(() => sync(true), 600);
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
