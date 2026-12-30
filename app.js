import * as L from './logic.js';
import { openSync } from './sync.js';

const $ = id => document.getElementById(id);
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in e && k !== 'list' ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...kids.flat().filter(x => x != null && x !== false));
  return e;
};
const ru = (text, cls = 'ru', tag = 'p') => h(tag, { className: cls, lang: 'ru' }, text);
const app = $('app');
const local = {
  get(k) { try { return JSON.parse(localStorage.getItem('rus-' + k)); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem('rus-' + k) : localStorage.setItem('rus-' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const device = local.get('device') || Math.random().toString(36).slice(2, 8);
local.set('device', device);

let toastTimer;
function toast(text) {
  $('toast').textContent = text; $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 5000);
}

// ---------------------------------------------------------------- lessons
let data, scenes, talk, items = {};
const withMine = () => ({ ...items, ...Object.fromEntries(Object.entries(S.mine).map(([id, m]) => [id, { id, ru: m.ru, en: m.en, pic: '📝', mine: true }])) });
const item = id => withMine()[id];

// ---------------------------------------------------------------- progress
// Four private lists: cards (review state per word), days (seconds per day and device),
// lessons (finished lessons), mine (words you added). One document per item.
const LISTS = ['cards', 'days', 'lessons', 'mine'];
const S = { cards: {}, days: {}, lessons: {}, mine: {} };
let ready = false, view = 'home';
for (const l of LISTS) S[l] = local.get('data')?.[l] || {};

// Progress is always kept on the device. When signed in, every change also goes online.
// Changes made while the online part is missing wait in "pending".
let sync = null, uid = null, online = false, watching = [];
const pending = local.get('pending') || {};
function put(list, id, value) {
  if (value) S[list][id] = value; else delete S[list][id];
  local.set('data', S);
  if (online) send(list, id, value);
  else if (local.get('synced')) { pending[`${list}/${id}`] = 1; local.set('pending', pending); }
}
const send = (list, id, value) => sync.write(uid, list, id, value || null).catch(() => toast('Your last answer could not be synced. It is still saved on this device.'));

async function connect() {
  ready = true; home();
  try { sync = await openSync(); } catch { connect.note = 'Syncing is out of reach right now. Progress is saved on this device.'; }
  if (sync) sync.onUser(id => (id ? attach(id) : detach()).catch(e => { connect.note = `You are signed in, but syncing could not start. Progress is saved on this device. Reload to try again. (${e.code || e.message})`; refresh(); }));
  refresh();
}
const refresh = () => view === 'home' && home();
async function detach() { online = false; uid = null; watching.forEach(f => f()); watching = []; connect.note = ''; refresh(); }
async function attach(id) {
  await detach();
  connect.note = 'Syncing…'; refresh();
  const owner = local.get('synced');
  if (owner !== id) {
    // first sign-in here: join this device's progress with what is online
    const theirs = await Promise.all(LISTS.map(l => sync.fetch(id, l)));
    uid = id; online = true;
    LISTS.forEach((l, i) => {
      const mine = owner ? [] : L.mergeList(l, S[l], theirs[i]); // someone else's progress is never mixed in
      S[l] = { ...theirs[i], ...Object.fromEntries(mine) };
      mine.forEach(([k, v]) => send(l, k, v));
    });
    local.set('synced', id); local.set('data', S);
  } else {
    uid = id; online = true;
    for (const key of Object.keys(pending)) { const [l, k] = key.split('/'); send(l, k, S[l][k]); }
  }
  for (const k of Object.keys(pending)) delete pending[k];
  local.set('pending', null);
  watching = LISTS.map(l => sync.watch(id, l, all => { S[l] = all; local.set('data', S); refresh(); }, () => toast('Syncing stopped. Reload the page to reconnect.')));
  connect.note = ''; refresh();
}
const SIGNIN = {
  'auth/popup-blocked': 'Your browser blocked the sign-in window. Allow pop-ups for this page, then try again.',
  'auth/popup-closed-by-user': 'The sign-in window closed before it finished. If you did not close it, turn off your browser’s tracking protection for this page (the lion icon in Brave), then try again.',
  'auth/network-request-failed': 'Google could not be reached. Check your connection, or turn off your browser’s blocker for this page.',
};
async function signIn() {
  connect.note = 'Finish signing in in the Google window.'; refresh();
  try { await sync.signIn(); } catch (e) {
    if (e.code === 'auth/cancelled-popup-request') return; // a newer window took over
    connect.note = `${SIGNIN[e.code] || 'Sign-in did not work.'} (${e.code || e.message})`; refresh();
  }
}
async function signOut() {
  await sync.signOut();
  for (const k of ['data', 'synced', 'pending', 'session']) local.set(k, null); // the progress stays online
  for (const l of LISTS) S[l] = {};
  refresh(); toast('Signed out. Your progress is safe online.');
}
const syncBar = () => sync && h('div', { className: 'row', style: 'margin-bottom:12px' },
  h('span', { className: 'small' }, uid ? 'Your progress syncs between your devices.' : 'Sign in on each device to keep the same progress.'),
  h('button', { onclick: uid ? signOut : signIn }, uid ? 'Sign out' : 'Sign in with Google'));

const today = () => L.dateKey();
const secsToday = () => Object.entries(S.days).filter(([k]) => k.startsWith(today())).reduce((n, [, d]) => n + d.secs, 0) + clock.extra;
const doneIds = () => Object.keys(S.lessons);
const doneToday = () => Object.values(S.lessons).some(l => l.date === today());
const learned = () => Object.keys(S.cards).map(item).filter(Boolean);
// Your words, topped up from the first lessons while you know only a few.
const wordsToUse = n => { const own = learned(); return own.length >= n ? own : [...own, ...Object.values(items).filter(i => !S.cards[i.id]).slice(0, n - own.length)]; };
const dueNow = () => L.dueIds(S.cards, today()).filter(item);

// Counts active time only, and saves it every half minute.
const clock = {
  extra: 0, last: 0, on: false,
  start() { this.on = true; this.last = Date.now(); },
  tick() {
    if (!this.on) return;
    const now = Date.now(); this.extra += L.activeSecs(this.last, now); this.last = now;
    if (this.extra >= 30) this.save();
  },
  save() {
    if (this.extra < 1) return;
    const id = `${today()}_${device}`, secs = Math.round((S.days[id]?.secs || 0) + this.extra);
    this.extra = 0; put('days', id, { secs });
  },
  stop() { this.tick(); this.on = false; this.save(); },
};
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => clock.tick(), true);
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (clock.on) { clock.tick(); clock.save(); } } else clock.last = Date.now(); });

// ---------------------------------------------------------------- sound
let utterance; // kept, because some browsers drop a sentence that nothing refers to
const best = v => (/natural|enhanced|premium|siri/i.test(v.name) ? 2 : 0) + (/google|milena|katya/i.test(v.name) ? 1 : 0);
const voices = () => window.speechSynthesis?.getVoices() || [];
const russian = () => voices().filter(v => /^ru/i.test(v.lang)).sort((a, b) => best(b) - best(a))[0];
const audible = () => !!russian();
voices(); // some browsers only start loading voices when asked

// Resolves true when the words were played.
function say(text, slow = false, tapped = false) {
  const s = window.speechSynthesis, voice = russian();
  if (!s || (!voice && voices().length)) return Promise.resolve(false);
  return new Promise(done => {
    const u = utterance = new SpeechSynthesisUtterance(L.plain(text)); let started = false;
    const quiet = setTimeout(() => { if (!started && tapped && utterance === u) toast('No sound? Turn up the volume and check that silent mode is off, then tap Listen again.'); }, 3000);
    const end = ok => { clearTimeout(quiet); clearTimeout(limit); clock.tick(); done(ok); };
    const limit = setTimeout(() => end(started), 15000);
    if (voice) u.voice = voice;
    u.lang = 'ru-RU'; u.rate = slow ? 0.6 : 0.85;
    u.onstart = () => { started = true; };
    u.onend = () => end(true); u.onerror = () => end(false);
    if (s.speaking || s.pending) s.cancel();
    s.resume(); s.speak(u);
  });
}
const hush = () => window.speechSynthesis?.cancel();
function listen(text, slow = false) {
  if (!window.speechSynthesis) toast('This browser cannot speak. Try Chrome, Edge or Safari.');
  else if (!russian() && voices().length) toast('This browser has no Russian voice. Chrome and Edge have one, and so does Safari on iPhone.');
  return say(text, slow, true);
}
const listenButtons = text => [
  h('button', { onclick: () => listen(text) }, 'Listen'),
  h('button', { onclick: () => listen(text, true) }, 'Slowly'),
];

// ---------------------------------------------------------------- microphone
const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
let micOff = !Rec, rec = null, micWhy = '';
const MIC = {
  'service-not-allowed': 'This browser can’t check your voice. On iPhone, turn on Dictation in Settings, General, Keyboard, or mark yourself.',
  'not-allowed': 'The microphone isn’t allowed. Allow it for this page in your browser and reload, or mark yourself.',
  'audio-capture': 'No microphone was found. Say it aloud and mark yourself.',
};
// Always finishes, even where the browser never reports the end of listening.
function hear(onText) {
  return new Promise(done => {
    hush(); rec?.abort();
    const r = rec = new Rec(); let result = null, over = false, quiet;
    const end = () => {
      if (over) return; over = true;
      clearTimeout(limit); clearTimeout(quiet); if (rec === r) rec = null;
      try { r.abort(); } catch { /* already closed */ } // gives the speaker back to the page
      clock.tick(); done(result);
    };
    const stop = r.finish = () => { try { r.stop(); } catch { /* already closed */ } setTimeout(end, 1500); };
    const limit = setTimeout(stop, 9000);
    r.lang = 'ru-RU'; r.maxAlternatives = 5; r.interimResults = true;
    micWhy = '';
    r.onresult = e => {
      const all = [...e.results], last = all.at(-1); if (!last) return;
      const before = all.slice(0, -1).map(x => x[0].transcript).join(' ');
      const texts = [...last].map(a => `${before} ${a.transcript}`.trim()).filter(Boolean);
      if (!texts.length) return;
      result = texts; onText?.(texts[0]);
      clearTimeout(quiet); quiet = setTimeout(stop, 1500); // some phones never notice the silence
    };
    r.onerror = e => { if (!['no-speech', 'aborted', 'network'].includes(e.error)) { micOff = true; micWhy = e.error; } else if (e.error === 'network') micWhy = 'network'; };
    r.onend = end;
    try { r.start(); } catch { micOff = true; end(); }
  });
}
// A button that listens and reports (heard, texts). It removes itself where speech is unavailable.
function micButton(onHeard, fb) {
  if (micOff) return null;
  const b = h('button', { className: 'main' }, 'Speak'); let busy = false;
  b.onclick = async () => {
    if (busy) return rec?.finish?.();
    busy = true; b.textContent = 'Stop listening'; fb.textContent = 'Listening. Speak now.';
    const texts = await hear(t => { if (b.isConnected) fb.textContent = `Hearing “${t}”…`; });
    busy = false;
    if (!b.isConnected) return;
    b.textContent = 'Speak again';
    if (micOff) { b.remove(); fb.textContent = MIC[micWhy] || 'Voice checking isn’t available here. Say it aloud and mark yourself.'; return; }
    if (!texts) { fb.textContent = micWhy === 'network' ? 'Voice checking couldn’t connect. Try again in a moment.' : 'I didn’t hear anything. Try again, a little louder.'; return; }
    onHeard(texts);
  };
  return b;
}

// ---------------------------------------------------------------- home
const FEATHERS = ['#ffd23c', '#5fd0d8', '#ffffff', '#ff8a3c', '#ffd23c', '#5fd0d8', '#ffffff'];
function bird(done, next) {
  const f = i => {
    const on = i < done, c = on ? FEATHERS[i] : 'none', line = on ? 'none' : '#ffffff', op = on || i === next ? 1 : 0.45;
    return `<g transform="rotate(${-78 + i * 26} 200 250)" opacity="${op}"><path d="M200 250C150 170 158 40 200 28C242 40 250 170 200 250Z" fill="${c}" stroke="${line}" stroke-width="3" ${on ? '' : 'stroke-dasharray="7 7"'}/>
      ${on ? '<circle cx="200" cy="82" r="25" fill="#c4164a"/><circle cx="200" cy="82" r="15" fill="#fff"/><circle cx="200" cy="82" r="7" fill="#07727e"/><circle cx="200" cy="132" r="9" fill="#2d0b18"/><circle cx="200" cy="158" r="6" fill="#c4164a"/>' : ''}</g>`;
  };
  return `<svg viewBox="-26 14 452 336" role="img" aria-label="A painted bird. ${done} of 7 tail feathers are coloured, one for each lesson finished this week.">
  ${[0, 6, 1, 5, 2, 4, 3].map(f).join('')}
  <path d="M112 272C112 205 158 178 200 178C244 178 288 205 288 272C288 322 250 350 200 350C150 350 112 322 112 272Z" fill="#fff"/>
  <path d="M112 272C112 322 150 350 200 350C250 350 288 322 288 272C270 318 236 330 200 330C164 330 130 318 112 272Z" fill="#f3cfda"/>
  <path d="M172 210C164 160 168 122 200 118C232 122 236 160 228 210Z" fill="#fff"/>
  <circle cx="200" cy="124" r="33" fill="#fff"/>
  <path d="M182 96C176 78 188 74 192 86C194 68 208 68 209 86C214 74 226 80 218 97Z" fill="#ff8a3c"/>
  <path d="M190 130L200 150L210 130Z" fill="#ffd23c"/><path d="M194 148C190 166 210 166 206 148Z" fill="#ff8a3c"/>
  <circle cx="186" cy="120" r="5.5" fill="#2d0b18"/><circle cx="214" cy="120" r="5.5" fill="#2d0b18"/>
  <circle cx="172" cy="136" r="6" fill="#f59ab4"/><circle cx="228" cy="136" r="6" fill="#f59ab4"/>
  <circle cx="200" cy="252" r="34" fill="#c4164a"/><circle cx="200" cy="252" r="22" fill="#ffd23c"/><circle cx="200" cy="252" r="11" fill="#07727e"/>
  <circle cx="144" cy="262" r="15" fill="#07727e"/><circle cx="144" cy="262" r="7" fill="#fff"/><circle cx="256" cy="262" r="15" fill="#07727e"/><circle cx="256" cy="262" r="7" fill="#fff"/>
  ${[[165, 306], [200, 314], [235, 306], [170, 216], [230, 216]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="6" fill="#ff8a3c"/>`).join('')}</svg>`;
}

function show(name, ...kids) {
  view = name;
  $('leave').hidden = name === 'home'; $('mywords').hidden = name !== 'home';
  $('leave').textContent = ['core', 'review', 'talk'].includes(name) ? 'Save and leave' : 'Back to today';
  app.replaceChildren(...kids.flat().filter(Boolean));
}
const leave = () => { hush(); rec?.abort(); clock.stop(); home(); scrollTo(0, 0); };
$('leave').onclick = leave;
$('mywords').onclick = () => ready && myWords();

function home() {
  const open = savedSession();
  const done = doneIds(), next = L.nextLesson(data.lessons, done), finished = doneToday(), due = dueNow();
  const shown = finished ? data.lessons.filter(l => S.lessons[l.id]).sort((a, b) => S.lessons[a.id].at - S.lessons[b.id].at).at(-1) : next || data.lessons.at(-1);
  const at = data.lessons.indexOf(shown), week = Math.floor(at / 7), weekDone = data.lessons.slice(week * 7, week * 7 + 7).filter(l => done.includes(l.id)).length;
  const secs = secsToday(), min = L.minutes(secs), streak = L.streak(Object.values(S.lessons).map(l => l.date), today());

  let title, text, go = null, note = `Week ${week + 1}: ${data.weeks[week]}. A feather gets its colours with every lesson.`;
  if (open) {
    title = open.type === 'core' ? open.lesson.title : open.type === 'talk' ? talk.find(p => p.id === open.pack).title : 'Your review';
    text = `You stopped at step ${open.at + 1} of ${open.steps.length}.`;
    go = h('button', { className: 'go', onclick: () => play(open) }, 'Continue');
  } else if (finished) {
    title = 'Done for today';
    text = next ? `You finished “${shown.title}”. Next is “${next.title}”, today or tomorrow.` : 'You finished all 28 lessons. Keep your words alive with reviews.';
    go = next ? h('button', { className: 'go', onclick: () => startLesson(next) }, `Start lesson ${data.lessons.indexOf(next) + 1}`)
      : h('button', { className: 'go', onclick: () => startReview() }, 'Review words');
  } else if (next) {
    title = next.title; text = next.goal + '.';
    go = h('button', { className: 'go', onclick: () => startLesson(next) }, `Start lesson ${at + 1}`);
  } else {
    title = 'All 28 lessons done'; text = 'Reviews, stories and role-play keep your Russian growing.';
    go = h('button', { className: 'go', onclick: () => startReview() }, 'Review words');
  }
  const copy = h('div', { className: 'copy' }, h('h1', {}, title), h('p', {}, text), go, h('p', { className: 'small' }, note));
  const art = h('div'); art.innerHTML = bird(weekDone, finished ? -1 : weekDone);

  const extra = (pic, name, about, run) => h('button', { onclick: () => { run(); if (L.capReached(secsToday())) toast('That’s 60 minutes today. Rest whenever you like.'); } },
    h('span', {}, pic), h('b', {}, name), h('div', { className: 'small' }, about));

  show('home',
    h('div', { className: 'hero' }, h('div', { className: 'wrap' }, copy, art.firstElementChild)),
    h('section', { className: 'wrap stats' },
      h('div', {}, h('b', {}, `${min} min`), `today, of ${L.GOAL_MIN}. You can go up to ${L.CAP_MIN}.`,
        h('div', { className: 'bar', 'aria-hidden': 'true' }, h('i', { style: `width:${Math.min(secs / 36, 100)}%` }), h('u'))),
      h('div', {}, h('b', {}, String(streak)), streak === 1 ? 'day in a row' : 'days in a row'),
      h('div', {}, h('b', {}, String(due.length)), due.length === 1 ? 'word to review' : 'words to review')),
    h('section', { className: 'wrap' }, h('h2', {}, 'A little more'),
      syncBar(), connect.note && h('p', { className: 'small', style: 'margin-bottom:12px' }, connect.note),
      h('div', { className: 'extras' },
        extra('🗯️', 'Real talk', 'What Russians really say every day: чё, блин, щас…', talkList),
        extra('🔄', 'Review', due.length ? 'About 5 minutes with words due today' : 'Practise your weakest words', () => startReview()),
        extra('📖', 'Listening story', 'Eight tiny stories, easiest first', storyList),
        extra('💬', 'Role-play', 'Speak at a café, market or station', sceneList),
        extra('⌨️', 'Typing', 'Write words on a Russian keyboard', typing))),
    h('section', { className: 'path' }, h('div', { className: 'wrap' }, h('h2', {}, 'Your four weeks'),
      h('div', { className: 'weeks' }, data.weeks.map((w, i) => h('div', {}, h('h3', {}, w), h('ol', {},
        data.lessons.slice(i * 7, i * 7 + 7).map(l => { const again = done.includes(l.id);
          return h('li', { className: again ? 'done' : l === next ? 'next' : '' }, h('button', { onclick: () => startLesson(l, again), title: again ? 'Practise this lesson again' : 'Start this lesson' }, l.title)); }))))))));
}

// ---------------------------------------------------------------- lesson player
let run = null;
const saveSession = () => local.set('session', run && { type: run.type, lesson: run.lesson?.id, pack: run.pack, again: run.again, steps: run.steps, at: run.at, missed: run.missed, graded: run.graded, date: run.date });
function savedSession() {
  const s = local.get('session');
  if (!s || s.date !== today()) return null;
  const lesson = s.lesson && data.lessons.find(l => l.id === s.lesson);
  if (s.type === 'core' && (!lesson || (!s.again && doneIds().includes(s.lesson)))) return null; // finished on another device
  if (s.steps.some(x => x.id && !item(x.id)) || (s.type === 'talk' && !talk.some(p => p.id === s.pack))) return null;
  return { ...s, lesson };
}
function startLesson(lesson, again = false) {
  play({ type: 'core', lesson, again, steps: L.lessonSteps(lesson, again ? {} : S.cards, today()), at: 0, missed: {}, graded: {}, date: today() });
}
function startReview() {
  const due = dueNow().slice(0, 20);
  const ids = due.length ? due : L.shuffle(Object.keys(S.cards).filter(item)).sort((a, b) => S.cards[a].box - S.cards[b].box).slice(0, 12);
  if (!ids.length) return play({ type: 'review', steps: L.reviewSteps(data.lessons[0].items.map(i => i.id)).map(s => ({ ...s, review: false })), at: 0, missed: {}, graded: {}, date: today() });
  play({ type: 'review', steps: L.reviewSteps(ids), at: 0, missed: {}, graded: {}, date: today() });
}

function play(session) {
  run = session; clock.start(); scrollTo(0, 0);
  show(run.type, h('div', { id: 'prog' }, h('i')), h('div', { id: 'stage' }));
  step();
}
function answer(ok) {
  const s = run.steps[run.at];
  if (s.review && !run.graded[s.id]) {
    run.graded[s.id] = 1;
    const c = S.cards[s.id];
    if (!ok || c.due <= today()) put('cards', s.id, L.grade(c, ok, today())); // early practice never stretches a gap
  }
  if (!ok) { if (s.id) run.missed[s.id] = 1; run.steps = L.requeue(run.steps, run.at); }
}
function next() {
  hush(); rec?.abort(); run.at++; saveSession(); scrollTo(0, 0);
  run.at < run.steps.length ? step() : finish();
}
const nextButton = (label = 'Next') => h('button', { className: 'main', onclick: next }, label);

function step() {
  const s = run.steps[run.at], stage = $('stage');
  saveSession();
  app.querySelector('#prog i').style.width = `${(run.at / run.steps.length) * 100}%`;
  stage.replaceChildren(h('p', { className: 'part' }, s.part + (s.again ? ', once more' : '')));
  STEPS[s.k](s, stage, h('p', { className: 'fb', role: 'status' }));
  stage.querySelector('.main')?.focus({ preventScroll: true });
}
const here = stage => stage.isConnected && run && $('stage') === stage;

const STEPS = {
  letter(s, stage) {
    const [letter, how, word] = run.lesson.letters[s.i];
    stage.append(h('p', { className: 'letter', lang: 'ru' }, letter), h('p', { className: 'en' }, how), ru(word), h('div', { className: 'acts' }, listenButtons(word), nextButton()));
    say(word);
  },
  meet(s, stage) {
    const w = item(s.id), at = run.at, word = h('div', { hidden: true }, ru(w.ru), h('p', { className: 'en' }, w.en));
    const acts = h('div', { className: 'acts' }), open = () => {
      if (!word.hidden || !here(stage) || run.at !== at) return;
      word.hidden = false; const n = nextButton(); acts.lastChild.replaceWith(n); n.focus({ preventScroll: true });
    };
    acts.append(...listenButtons(w.ru), h('button', { className: 'main', onclick: open }, 'Show the word'));
    stage.append(h('div', { className: 'pic' }, w.pic), word, acts);
    if (audible()) say(w.ru).then(ok => setTimeout(open, ok ? 900 : 0)); else { open(); say(w.ru); }
  },
  pick(s, stage, fb) {
    const w = item(s.id), pool = [...learned(), ...(run.lesson?.items || []), ...data.lessons[0].items];
    choose(stage, fb, w.ru, L.options(w, pool).map(o => ({ ok: o.id === w.id, node: [h('span', {}, o.pic), o.en] })), w.en);
  },
  hear(s, stage, fb) {
    const [text, en] = run.lesson.build[s.i];
    const others = L.shuffle(run.lesson.build.filter(b => b[0] !== text)).slice(0, 2);
    choose(stage, fb, text, L.shuffle([[text, en], ...others]).map(o => ({ ok: o[0] === text, node: [o[1]] })), en, 'long');
  },
  repeat(s, stage, fb) {
    const w = item(s.id); aloud(stage, fb, w.ru, w.en, w.pic);
  },
  sayline(s, stage, fb) {
    const [text, en] = run.lesson.build[s.i]; aloud(stage, fb, text, en);
  },
  recall(s, stage, fb) {
    const w = item(s.id), acts = h('div', { className: 'acts' }), word = h('div', { hidden: true }, ru(w.ru));
    const reveal = () => { word.hidden = false; say(w.ru); };
    const mark = ok => { answer(ok); next(); };
    const mic = micButton(texts => {
      if (L.understoodAny(texts, [w.ru, ...(w.also || [])])) {
        reveal(); answer(true); fb.textContent = 'Understood. Well said!';
        const n = nextButton(); acts.replaceChildren(...listenButtons(w.ru), n); n.focus({ preventScroll: true });
      } else fb.textContent = `I heard “${texts[0]}”. Try once more, or check the answer.`;
    }, fb);
    acts.append(...[mic, h('button', { className: mic ? '' : 'main', onclick: () => {
      reveal(); fb.textContent = 'Did you say it right?';
      acts.replaceChildren(...listenButtons(w.ru), h('button', { onclick: () => mark(false) }, 'Not quite'), h('button', { className: 'main', onclick: () => mark(true) }, 'I got it'));
    } }, 'Check the answer')].filter(Boolean));
    stage.append(h('div', { className: 'pic' }, w.pic), h('p', { className: 'big' }, w.en), h('p', {}, 'Say it in Russian from memory.'), word, fb, acts);
  },
  note(s, stage) {
    stage.append(h('h2', {}, 'One thing to know'), h('p', { className: 'note' }, run.lesson.note), nextButton('Got it'));
  },
  build(s, stage, fb) {
    const [text, en] = run.lesson.build[s.i], line = h('div', { className: 'line', lang: 'ru' }), tray = h('div', { className: 'tiles', lang: 'ru' }), acts = h('div', { className: 'acts' });
    const want = L.words(text).join(' '); let missed = false, over = false;
    const solved = () => { over = true; fb.textContent = text; line.querySelectorAll('button').forEach(b => { b.disabled = true; b.style.opacity = 1; }); const n = nextButton(); acts.replaceChildren(...listenButtons(text), n); n.focus({ preventScroll: true }); say(text); };
    const check = () => {
      if (tray.children.length || over) return;
      if (L.sameText([...line.children].map(b => b.textContent).join(' '), want)) { if (!missed) answer(true); solved(); }
      else { fb.textContent = 'Not quite. Tap a word to take it back.'; if (!missed) { missed = true; answer(false); } }
    };
    for (const t of L.tiles(text)) {
      const b = h('button', {}, t);
      b.onclick = () => { if (over) return; (b.parentNode === tray ? line : tray).append(b); fb.textContent = ''; check(); };
      tray.append(b);
    }
    acts.append(h('button', { onclick: () => {
      if (!missed) { missed = true; answer(false); }
      const left = [...line.children, ...tray.children];
      for (const w of L.words(text)) { const i = left.findIndex(b => b.textContent === w); line.append(left.splice(i, 1)[0]); }
      solved();
    } }, 'Show me'));
    stage.append(h('p', { className: 'big' }, en), line, tray, fb, acts);
  },
};

// ---------------------------------------------------------------- real talk
// Everyday spoken words: first the moment, then the word people really say, then you act it out.
const TONES = ['Fine with anyone', 'With friends', 'Careful, can sound rude'];
const tone = w => h('p', { className: 'tone t' + w.tone }, TONES[w.tone]);
function talkList() {
  show('talks', h('div', { id: 'stage' }, h('h1', {}, 'Real talk'), h('p', {}, 'The short words Russians use all day and textbooks skip. See the moment, hear the word, then act it out.'),
    h('div', { className: 'opts' }, talk.map(p => { const known = p.items.filter(i => S.cards[i.id]).length;
      return h('button', { onclick: () => play({ type: 'talk', pack: p.id, steps: L.talkSteps(p.items.map(i => i.id)), at: 0, missed: {}, graded: {}, date: today() }) },
        h('span', {}, p.pic), p.title, h('div', { className: 'small' }, known ? `${known} of ${p.items.length} learned` : p.items.slice(0, 3).map(i => i.ru).join(', '))); }))));
  scrollTo(0, 0);
}
Object.assign(STEPS, {
  feel(s, stage) {
    const w = item(s.id), acts = h('div', { className: 'acts' }), word = h('div', { hidden: true, className: 'talk' },
      ru(w.ru), h('p', { className: 'small' }, `sounds like “${w.sound}”`), h('p', { className: 'en' }, w.en), tone(w),
      h('button', { className: 'line1', onclick: () => listen(w.line) }, ru(w.line, '', 'b'), h('span', { className: 'small' }, w.lineEn)),
      h('p', { className: 'small' }, w.tip));
    acts.append(h('button', { className: 'main', onclick: () => {
      word.hidden = false; const n = nextButton(); acts.replaceChildren(...listenButtons(w.ru), n); n.focus({ preventScroll: true }); listen(w.ru);
    } }, 'What do Russians say?'));
    stage.append(h('div', { className: 'pic' }, w.pic), h('p', { className: 'moment' }, w.moment), word, acts);
  },
  react(s, stage, fb) {
    const w = item(s.id), pack = talk.find(p => p.id === run.pack).items, opts = L.options(w, pack), box = h('div', { className: 'opts', lang: 'ru' }), acts = h('div', { className: 'acts' });
    for (const o of opts) box.append(h('button', { className: 'big', onclick: e => {
      const ok = o.id === w.id; e.currentTarget.classList.add(ok ? 'yes' : 'no'); box.children[opts.indexOf(w)].classList.add('yes');
      for (const x of box.children) x.disabled = true;
      fb.textContent = ok ? `Yes! “${w.en}”` : `“${o.ru}” is “${o.en}”. Here you say “${w.ru}”.`;
      answer(ok); say(w.ru);
      const n = nextButton(); acts.replaceChildren(...listenButtons(w.ru), n); n.focus({ preventScroll: true });
    } }, o.ru));
    stage.append(h('p', { className: 'moment' }, w.moment), h('p', {}, 'What do you say?'), box, fb, acts);
  },
  act(s, stage, fb) {
    const w = item(s.id), said = nextButton('I said it');
    const mic = micButton(texts => {
      const ok = L.understoodAny(texts, [w.ru, w.line, ...w.also]);
      fb.textContent = ok ? 'Understood. Very Russian!' : `I heard “${texts[0]}”. Slang is hard for the microphone: try the whole sentence, or move on.`;
      if (ok) { said.textContent = 'Next'; said.focus({ preventScroll: true }); }
    }, fb);
    if (mic) said.className = '';
    stage.append(h('div', { className: 'pic' }, w.pic), h('p', { className: 'moment' }, w.moment), ru(w.line, 'ru big'), h('p', { className: 'en' }, w.lineEn),
      h('p', {}, 'Say it with feeling: face, hands, everything.'), fb, h('div', { className: 'acts' }, ...[...listenButtons(w.line), mic, said].filter(Boolean)));
    say(w.line);
  },
});

function choose(stage, fb, text, opts, en, cls = '') {
  const box = h('div', { className: 'opts ' + cls }), acts = h('div', { className: 'acts' }), word = h('div', { hidden: audible() }, ru(text, cls ? 'big' : 'ru'));
  let over = false;
  for (const o of opts) {
    const b = h('button', { onclick: () => {
      if (over) return; over = true;
      b.classList.add(o.ok ? 'yes' : 'no'); box.children[opts.findIndex(x => x.ok)].classList.add('yes');
      for (const x of box.children) x.disabled = true;
      word.hidden = false; fb.textContent = o.ok ? 'Yes!' : `It means “${en}”.`;
      answer(o.ok); if (!o.ok) say(text);
      const n = nextButton(); acts.replaceChildren(...listenButtons(text), n); n.focus({ preventScroll: true });
    } }, o.node);
    box.append(b);
  }
  acts.append(...listenButtons(text), h('button', { onclick: e => { word.hidden = false; e.target.remove(); } }, 'Show the text'));
  if (!word.hidden) acts.lastChild.remove();
  stage.append(h('p', { className: 'big' }, 'What do you hear?'), word, box, fb, acts);
  say(text).then(ok => { if (!ok && here(stage) && !audible()) word.hidden = false; });
}

function aloud(stage, fb, text, en, pic) {
  const said = nextButton('I said it');
  const mic = micButton(texts => {
    const ok = L.understood(texts, text);
    fb.textContent = ok ? 'Understood. Well said!' : `I heard “${texts[0]}”. Listen again and try once more.`;
    if (ok) { said.textContent = 'Next'; said.focus({ preventScroll: true }); }
  }, fb);
  if (mic) said.className = '';
  stage.append(...[pic && h('div', { className: 'pic' }, pic), ru(text, pic ? 'ru' : 'ru big'), h('p', { className: 'en' }, en), h('p', {}, 'Listen, then say it aloud.'), fb,
    h('div', { className: 'acts' }, listenButtons(text), mic, said)].filter(Boolean));
  say(text);
}

function finish() {
  const { type, lesson, again, missed } = run, count = Object.keys(missed).length;
  if (type === 'core' && !again) {
    for (const i of lesson.items) if (!S.cards[i.id]) put('cards', i.id, L.grade(null, !missed[i.id], today()));
    put('lessons', lesson.id, { date: today(), at: Date.now() });
  }
  const pack = type === 'talk' && talk.find(p => p.id === run.pack);
  const fresh = pack ? pack.items.filter(i => !S.cards[i.id]).length : 0;
  if (pack) for (const i of pack.items) if (!S.cards[i.id]) put('cards', i.id, L.grade(null, !missed[i.id], today()));
  run = null; saveSession(); clock.stop();
  const min = L.minutes(secsToday());
  const pics = lesson || pack ? (lesson || pack).items.map(i => i.pic).join(' ') : '🎉';
  show('end', h('div', { id: 'stage' },
    h('div', { style: 'font-size:38px;line-height:1.5' }, pics),
    ru('Молоде́ц!'), h('p', { className: 'en' }, 'Well done!'),
    h('p', {}, type === 'core' ? (again ? `You practised “${lesson.title}” again.` : `You learned ${lesson.items.length} words and phrases. They come back for review tomorrow.`) : pack ? (fresh ? `You can now react like a Russian in ${fresh} new ways. They come back for review tomorrow.` : `You practised “${pack.title}” again.`) : 'Your review is finished.'),
    h('p', {}, count ? `${count} ${count === 1 ? 'word needs' : 'words need'} a little more practice.` : 'You remembered every word.'),
    h('p', { className: 'small' }, `${min} minutes today`),
    h('button', { className: 'main', onclick: leave }, 'Back to today')));
}

// ---------------------------------------------------------------- stories
function storyList() {
  show('stories', h('div', { id: 'stage' }, h('h1', {}, 'Pick a story'), h('div', { className: 'opts' },
    data.stories.map(s => h('button', { onclick: () => story(s) }, h('span', {}, s.pic), s.title)))));
  scrollTo(0, 0);
}
function story(s) {
  clock.start(); let text = !audible(), english = false;
  const list = h('div', { className: 'lines' }), fb = h('p', { className: 'fb', role: 'status' });
  const rows = s.lines.map(([r, e]) => h('button', { onclick: () => listen(r) }, ru(r, '', 'b'), h('span', { className: 'small' }, e)));
  list.append(...rows);
  const draw = () => { list.hidden = !text; rows.forEach(r => { r.lastChild.hidden = !english; }); a.textContent = text ? 'Hide the text' : 'Show the text'; b.hidden = !text; b.textContent = english ? 'Hide the English' : 'Show the English'; };
  const a = h('button', { onclick: () => { text = !text; draw(); } }), b = h('button', { onclick: () => { english = !english; draw(); } });
  const all = h('button', { className: 'main', onclick: async () => {
    const mark = i => rows.forEach((r, j) => r.classList.toggle('on', i === j));
    for (let i = 0; i < s.lines.length && list.isConnected; i++) { mark(i); if (!(await say(s.lines[i][0]))) break; }
    mark(-1);
  } }, 'Play the story');
  const [q, opts, right] = s.ask, box = h('div', { className: 'opts long' });
  opts.forEach((o, i) => box.append(h('button', { onclick: e => {
    e.target.classList.add(i === right ? 'yes' : 'no');
    fb.textContent = i === right ? 'Yes, that’s it!' : 'Not that one. Listen once more.';
  } }, o)));
  show('story', h('div', { id: 'stage' }, h('div', { className: 'pic' }, s.pic), h('h1', {}, s.title), h('p', {}, 'Listen first without reading. Then open the text and tap any line to hear it.'),
    h('div', { className: 'acts' }, all, a, b), list, h('p', { className: 'big' }, q), box, fb, h('button', { onclick: () => { hush(); storyList(); } }, 'Another story')));
  draw(); scrollTo(0, 0);
}

// ---------------------------------------------------------------- typing
const KEYS = ['йцукенгшщзхъ', 'фывапролджэ', 'ячсмитьбюё'];
function typing() {
  clock.start();
  const words = L.shuffle(wordsToUse(12).filter(w => /^[\p{L}\u0301 -]+$/u.test(w.ru) && w.ru.length < 16)).slice(0, 8);
  let at = 0;
  const one = () => {
    if (at >= words.length) {
      show('typing', h('div', { id: 'stage' }, h('div', { className: 'pic' }, '⌨️'), h('h1', {}, 'Typing done'), h('p', {}, `You wrote ${words.length} words in Russian.`), h('button', { className: 'main', onclick: leave }, 'Back to today')));
      return clock.stop();
    }
    const w = words[at], fb = h('p', { className: 'fb', role: 'status' });
    const box = h('input', { id: 'typed', lang: 'ru', inputMode: 'none', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, 'aria-label': 'Your word in Russian' });
    const put1 = c => { box.value += c; };
    const go = h('button', { className: 'main', type: 'submit' }, 'Check'); let right = false;
    const form = h('form', { onsubmit: e => {
      e.preventDefault();
      if (right) { at++; return one(); }
      if (L.sameText(box.value, w.ru)) { right = true; fb.textContent = 'Yes! ' + w.ru; go.textContent = 'Next'; say(w.ru); } else fb.textContent = box.value.trim() ? `Not quite. It’s ${w.ru}. Type it once more.` : 'Type the word first.';
    } }, box, h('div', { className: 'keys', lang: 'ru' }, KEYS.map(r => h('div', {}, [...r].map(c => h('button', { type: 'button', onclick: () => put1(c) }, c)))),
      h('div', {}, h('button', { type: 'button', className: 'wide', onclick: () => put1('-') }, '-'), h('button', { type: 'button', className: 'wide', style: 'flex:4', lang: 'en', onclick: () => put1(' ') }, 'Space'), h('button', { type: 'button', className: 'wide', style: 'flex:2', lang: 'en', onclick: () => { box.value = [...box.value].slice(0, -1).join(''); } }, 'Delete'))), go);
    show('typing', h('div', { id: 'stage' }, h('p', { className: 'part' }, `Word ${at + 1} of ${words.length}`), h('div', { style: 'font-size:64px;line-height:1.2' }, w.pic), h('p', { className: 'big' }, w.en), h('div', { className: 'acts' }, listenButtons(w.ru)), fb, form));
    box.focus({ preventScroll: true });
  };
  one(); scrollTo(0, 0);
}

// ---------------------------------------------------------------- role-play
function sceneList() {
  show('scenes', h('div', { id: 'stage' }, h('h1', {}, 'Where are you today?'), h('p', {}, 'Listen to the other person, then answer in Russian.'),
    h('div', { className: 'opts' }, scenes.map(s => h('button', { onclick: () => chat(s) }, h('span', {}, s.pic), s.name)))));
  scrollTo(0, 0);
}
function chat(scene) {
  clock.start(); let at = 0;
  const log = h('div', { className: 'chat', 'aria-live': 'polite' }), goal = h('p', { className: 'big' }), fb = h('p', { className: 'fb', role: 'status' }), acts = h('div', { className: 'acts' });
  const box = h('input', { id: 'reply', autocomplete: 'off', lang: 'ru', placeholder: 'Or type it in Russian', 'aria-label': 'Your answer in Russian' });
  const form = h('form', {}, box, h('button', { type: 'submit' }, 'Check'));
  show('chat', h('div', { id: 'stage' }, h('div', { style: 'font-size:64px;line-height:1.2' }, scene.pic), h('h1', {}, scene.name), log, goal, fb, acts, form));
  scrollTo(0, 0);
  const them = ([line, meaning]) => {
    const en = h('span', { hidden: true, className: 'small' }, meaning);
    log.append(h('div', { className: 'her' }, ru(line, '', 'b'), en, h('div', { className: 'row', style: 'margin-top:8px' },
      h('button', { onclick: () => listen(line) }, 'Listen'), h('button', { onclick: () => listen(line, true) }, 'Slowly'), h('button', { onclick: e => { en.hidden = false; e.target.remove(); } }, 'English'))));
    say(line);
  };
  const me = text => { log.append(h('p', { className: 'me', lang: 'ru' }, text)); at++; turn(); };
  const tryIt = texts => {
    if (L.understoodAny(texts, scene.turns[at][3])) return me(texts[0]);
    fb.textContent = `“${texts[0]}” isn’t what I expected. Try again, or see an answer.`;
  };
  function turn() {
    fb.textContent = ''; box.value = '';
    if (at >= scene.turns.length) {
      them(scene.end); goal.textContent = 'You did it! Молоде́ц!'; form.hidden = true; clock.stop();
      const again = h('button', { className: 'main', onclick: sceneList }, 'Another scene'); acts.replaceChildren(again); return again.focus();
    }
    const [line, en, task, answers] = scene.turns[at];
    them([line, en]); goal.textContent = task;
    const mic = micButton(tryIt, fb);
    acts.replaceChildren(...[mic, h('button', { onclick: e => {
      fb.textContent = answers[0]; listen(answers[0]);
      e.target.replaceWith(h('button', { onclick: () => listen(answers[0], true) }, 'Slowly'), h('button', { className: mic ? '' : 'main', onclick: () => me(answers[0]) }, 'I said it'));
    } }, 'Show an answer')].filter(Boolean));
    goal.scrollIntoView({ block: 'center' });
  }
  form.onsubmit = e => { e.preventDefault(); if (box.value.trim()) tryIt([box.value.trim()]); };
  turn();
}

// ---------------------------------------------------------------- my words
function myWords() {
  const list = h('ul', { className: 'words' }), find = h('input', { id: 'find', type: 'search', placeholder: 'Search in Russian or English', 'aria-label': 'Search your words' });
  const count = h('p', { className: 'small', role: 'status' });
  const draw = () => {
    const q = L.norm(find.value), all = learned().reverse(), hit = all.filter(w => !q || L.norm(w.ru).includes(q) || L.norm(w.en).includes(q));
    count.textContent = all.length ? `${hit.length} of ${all.length} words` : 'Words you meet in lessons appear here.';
    list.replaceChildren(...hit.map(w => {
      const c = S.cards[w.id], when = c.due <= today() ? 'review today' : c.due === L.addDays(today(), 1) ? 'review tomorrow' : 'review on ' + new Date(c.due + 'T12:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
      const del = w.mine && h('button', { onclick: () => { if (del.textContent === 'Remove') { del.textContent = 'Really remove?'; return; } put('cards', w.id, null); put('mine', w.id, null); draw(); } }, 'Remove');
      return h('li', {}, h('span', {}, w.pic), h('div', {}, ru(w.ru, '', 'b'), w.en, h('div', { className: 'small' }, when)), h('div', { className: 'row' }, h('button', { onclick: () => listen(w.ru), 'aria-label': 'Listen to ' + L.plain(w.ru) }, 'Listen'), del));
    }));
  };
  const r = h('input', { id: 'newru', lang: 'ru', autocomplete: 'off', placeholder: 'Russian word', 'aria-label': 'Russian word', maxLength: 80 }), e = h('input', { id: 'newen', autocomplete: 'off', placeholder: 'English meaning', 'aria-label': 'English meaning', maxLength: 80 });
  const add = h('form', { onsubmit: ev => {
    ev.preventDefault(); const a = r.value.trim(), b = e.value.trim();
    if (!/[а-яё]/i.test(a) || !b) return toast('Write the word in Russian letters and add its English meaning.');
    if (Object.values(withMine()).some(w => L.sameText(w.ru, a) && S.cards[w.id])) return toast('You already have that word.');
    const id = 'm-' + Date.now().toString(36);
    put('mine', id, { ru: a, en: b }); put('cards', id, L.grade(null, true, today()));
    r.value = e.value = ''; draw(); toast('Added. It joins your reviews tomorrow.'); r.focus();
  } }, h('h2', {}, 'Add your own word'), r, e, h('button', { type: 'submit', className: 'main' }, 'Add word'));
  find.oninput = draw;
  show('words', h('div', { id: 'stage' }, h('h1', {}, 'My words'), find, count, list, add));
  draw(); scrollTo(0, 0);
}

// Enter presses Next by focus; 1 to 4 pick an answer.
addEventListener('keydown', e => {
  if (e.target.matches('input') || e.ctrlKey || e.metaKey || e.altKey || !run) return;
  const b = /^[1-4]$/.test(e.key) && document.querySelectorAll('#stage .opts button')[e.key - 1];
  if (b) b.click();
});

// ---------------------------------------------------------------- start
try {
  [data, scenes, talk] = await Promise.all(['lessons.json', 'scenes.json', 'talk.json'].map(async f => { const r = await fetch(f); if (!r.ok) throw 0; return r.json(); }));
  for (const l of data.lessons) { l.items = l.items.map(([id, r, en, pic]) => ({ id, ru: r, en, pic })); for (const i of l.items) items[i.id] = i; }
  for (const p of talk) { p.items = p.items.map(([id, r, en, pic, sound, tone, moment, line, lineEn, tip, also]) => ({ id, ru: r, en, pic, sound, tone, moment, line, lineEn, tip, also })); for (const i of p.items) items[i.id] = i; }
  connect();
} catch { $('wait').textContent = 'The lessons could not be loaded. Reload the page to try again.'; }
