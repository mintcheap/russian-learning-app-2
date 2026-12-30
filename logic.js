// Pure learning logic: no page, storage or sound in here, so it can be tested with Node.

export const GAPS = [1, 3, 7, 16, 35]; // days until a word returns
export const GOAL_MIN = 15;
export const CAP_MIN = 60;

// ---- dates (always the local calendar day)
export const dateKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function addDays(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  return dateKey(new Date(y, m - 1, d + n, 12)); // noon avoids clock-change surprises
}

// ---- review
// A card is {box, due, seen, miss}. box counts successful reviews in a row, up to 5.
export function grade(card, ok, today) {
  const c = card || { box: 0, seen: 0, miss: 0 };
  const box = ok ? Math.min(c.box + 1, GAPS.length) : Math.max(c.box - 2, 0);
  const gap = ok ? GAPS[box - 1] : 1; // a miss always comes back tomorrow
  return { box, due: addDays(today, gap), last: today, seen: c.seen + 1, miss: c.miss + (ok ? 0 : 1) };
}

export function dueIds(cards, today, limit = Infinity) {
  return Object.keys(cards)
    .filter(id => cards[id].due <= today)
    .sort((a, b) => cards[a].due.localeCompare(cards[b].due) || cards[a].box - cards[b].box || a.localeCompare(b))
    .slice(0, limit);
}

// ---- days
// Days in a row with a finished lesson. Today still being open does not break it.
export function streak(doneDays, today) {
  const set = new Set(doneDays);
  let day = set.has(today) ? today : addDays(today, -1), n = 0;
  while (set.has(day)) { n++; day = addDays(day, -1); }
  return n;
}

export const minutes = secs => Math.floor(secs / 60);
export const capReached = secs => secs >= CAP_MIN * 60;
export const nextLesson = (lessons, doneIds) => lessons.find(l => !doneIds.includes(l.id)) || null;

// Time between two taps, ignoring long breaks.
export const activeSecs = (from, to, idle = 60) => Math.min(Math.max((to - from) / 1000, 0), idle);

// ---- comparing answers
const DIGITS = { 0: 'ноль', 1: 'один', 2: 'два', 3: 'три', 4: 'четыре', 5: 'пять', 6: 'шесть', 7: 'семь', 8: 'восемь', 9: 'девять', 10: 'десять' };

export const plain = s => s.normalize('NFC').replace(/\u0301/g, ''); // without stress marks

export const norm = s => plain(s).toLowerCase().replace(/ё/g, 'е')
  .replace(/\d+/g, n => DIGITS[n] || n)
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export const sameText = (a, b) => norm(a) === norm(b);

export function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

// Speech recognition is rarely letter-perfect. Short words must match exactly.
export function understood(heard, target) {
  const t = norm(target);
  return heard.some(h => {
    const x = norm(h);
    if (x === t || (` ${x} `).includes(` ${t} `)) return true;
    return t.length > 4 && distance(x, t) / t.length <= 0.25;
  });
}

// ---- lessons
export const words = s => s.split(/\s+/).map(w => w.replace(/[.,!?…:;«»]/g, '')).filter(Boolean);

export function shuffle(list, rnd = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Picks wrong answers whose English and Russian both differ from the right one.
export function options(item, pool, n = 4, rnd = Math.random) {
  const seen = new Set([item.en]);
  const others = shuffle(pool, rnd).filter(x => !sameText(x.ru, item.ru) && !seen.has(x.en) && seen.add(x.en));
  return shuffle([item, ...others.slice(0, n - 1)], rnd);
}

export function tiles(sentence, rnd = Math.random) {
  const right = words(sentence);
  if (right.length < 2) return right;
  let t = shuffle(right, rnd);
  if (t.join() === right.join()) t = [...t.slice(1), t[0]];
  return t;
}

// The steps of a core lesson, in order. Steps only hold ids and indexes, so they can be saved and resumed.
export function lessonSteps(lesson, cards, today, rnd = Math.random) {
  const own = new Set(lesson.items.map(i => i.id));
  const ids = lesson.items.map(i => i.id);
  const warm = dueIds(cards, today).filter(id => !own.has(id)).slice(0, 10);
  const recap = lesson.recap ? shuffle(lesson.recap, rnd).slice(0, 8) : [];
  return [
    ...warm.map((id, i) => ({ part: 'Warm up', k: i % 2 ? 'recall' : 'pick', id, review: true })),
    ...(lesson.letters || []).map((_, i) => ({ part: 'Letters', k: 'letter', i })),
    ...ids.map(id => ({ part: 'Meet', k: 'meet', id })),
    ...shuffle([...ids, ...recap], rnd).map(id => ({ part: 'Listen', k: 'pick', id })),
    ...lesson.build.map((_, i) => ({ part: 'Listen', k: 'hear', i })),
    ...ids.map(id => ({ part: 'Say it', k: 'repeat', id })),
    ...shuffle([...ids, ...recap.slice(0, 4)], rnd).map(id => ({ part: 'Say it', k: 'recall', id })),
    { part: 'Build', k: 'note' },
    ...lesson.build.flatMap((_, i) => [{ part: 'Build', k: 'build', i }, { part: 'Build', k: 'sayline', i }]),
  ];
}

export function reviewSteps(ids) {
  return ids.map((id, i) => ({ part: 'Review', k: i % 2 ? 'recall' : 'pick', id, review: true }));
}

// Real talk: see the moment and the word, choose the right reaction, then act it out.
export function talkSteps(ids, rnd = Math.random) {
  return [
    ...ids.map(id => ({ part: 'The moment', k: 'feel', id })),
    ...shuffle(ids, rnd).map(id => ({ part: 'React', k: 'react', id })),
    ...shuffle(ids, rnd).map(id => ({ part: 'Act it out', k: 'act', id })),
  ];
}

// A missed step comes back a few steps later, but only twice, and within the same part.
export function requeue(steps, at) {
  const s = steps[at], again = (s.again || 0) + 1;
  if (again > 2) return steps;
  let to = at + 1;
  while (to < steps.length && to < at + 4 && steps[to].part === s.part) to++;
  return [...steps.slice(0, to), { ...s, again }, ...steps.slice(to)];
}

export const understoodAny = (heard, targets) => targets.some(t => understood(heard, t));

// ---- syncing
// Joins progress made before signing in with what is already saved online. Nothing is dropped:
// the more practised card, the longer time and the earlier finish win. Returns what must be written.
export function mergeList(list, mine, theirs) {
  const better = { cards: (a, b) => a.seen > b.seen, days: (a, b) => a.secs > b.secs, lessons: (a, b) => a.at < b.at }[list] || (() => false);
  return Object.entries(mine).filter(([id, v]) => !theirs[id] || better(v, theirs[id]));
}
