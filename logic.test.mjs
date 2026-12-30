import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as L from './logic.js';

const data = JSON.parse(readFileSync(new URL('./lessons.json', import.meta.url), 'utf8'));
const today = '2026-12-29';

test('review gaps grow 1, 3, 7, 16, 35 and stay at 35', () => {
  let c, day = today; const gaps = [];
  for (let i = 0; i < 6; i++) { c = L.grade(c, true, day); let n = 0; while (L.addDays(day, n) !== c.due) n++; gaps.push(n); day = c.due; }
  assert.deepEqual(gaps, [1, 3, 7, 16, 35, 35]);
});
test('a miss returns tomorrow and shortens later gaps', () => {
  const c = L.grade({ box: 4, due: today, seen: 4, miss: 0 }, false, today);
  assert.equal(c.due, '2026-12-30'); assert.equal(c.box, 2); assert.equal(c.miss, 1);
  assert.equal(L.grade(c, true, c.due).due, L.addDays(c.due, 7));
});
test('due words: oldest first, future ones left out', () => {
  const cards = { a: { box: 1, due: '2026-12-29' }, b: { box: 1, due: '2026-12-20' }, c: { box: 1, due: '2027-01-02' } };
  assert.deepEqual(L.dueIds(cards, today), ['b', 'a']);
  assert.deepEqual(L.dueIds(cards, today, 1), ['b']);
});
test('dates cross months, years and use the local day', () => {
  assert.equal(L.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(L.addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(L.dateKey(new Date(2026, 11, 29, 23, 59, 59)), '2026-12-29');
  assert.equal(L.dateKey(new Date(2026, 11, 30, 0, 0, 1)), '2026-12-30');
});
test('streak survives an open today and breaks on a missed day', () => {
  assert.equal(L.streak([], today), 0);
  assert.equal(L.streak(['2026-12-27', '2026-12-28'], today), 2);
  assert.equal(L.streak(['2026-12-28', '2026-12-29'], today), 2);
  assert.equal(L.streak(['2026-12-27'], today), 0);
});
test('60 minute cap and idle time', () => {
  assert.equal(L.capReached(3599), false); assert.equal(L.capReached(3600), true);
  assert.equal(L.activeSecs(0, 5000), 5); assert.equal(L.activeSecs(0, 9e6), 60); assert.equal(L.activeSecs(5000, 0), 0);
});
test('a missed day does not skip a lesson', () => {
  assert.equal(L.nextLesson(data.lessons, ['l01']).id, 'l02');
  assert.equal(L.nextLesson(data.lessons, data.lessons.map(l => l.id)), null);
});
test('answers ignore stress marks, ё, case and punctuation', () => {
  assert.ok(L.sameText('Чёрный кот!', 'че́рный  кот'));
  assert.ok(L.sameText('мой', 'мо\u0438\u0306')); // й typed as two characters
  assert.ok(!L.sameText('мой', 'мои'));
});
test('speech check is forgiving on long phrases, strict on short words', () => {
  assert.ok(L.understood(['5'], 'пять'));
  assert.ok(L.understood(['ну привет'], 'приве́т'));
  assert.ok(L.understood(['здраствуйте'], 'здра́вствуйте'));
  assert.ok(!L.understood(['нет'], 'да')); assert.ok(!L.understood(['год'], 'кот')); assert.ok(!L.understood([], 'кот'));
});
test('a missed step comes back at most twice, inside its part', () => {
  let s = [{ part: 'A', k: 'pick', id: 1 }, { part: 'A', k: 'pick', id: 2 }, { part: 'B', k: 'note' }];
  s = L.requeue(s, 0); assert.deepEqual(s.map(x => x.id), [1, 2, 1, undefined]);
  s = L.requeue(s, 2); assert.equal(s.length, 5);
  assert.equal(L.requeue(s, 3).length, 5);
});
test('tiles are never already in order', () => {
  for (let i = 0; i < 200; i++) assert.notEqual(L.tiles('Э́то мой дом.').join(' '), 'Э́то мой дом');
});

const all = data.lessons.flatMap(l => l.items);
test('28 lessons with every field, and unique ids', () => {
  assert.equal(data.lessons.length, 28);
  const ids = [...data.lessons, ...data.stories].map(x => x.id).concat(all.map(i => i[0]));
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(all.map(i => L.norm(i[1]) + '|' + i[2])).size, all.length);
  for (const l of data.lessons) {
    assert.ok(l.title && l.goal && l.note && l.build.length >= 4, l.id);
    for (const i of l.items) assert.ok(i.length === 4 && i.every(Boolean), i[0]);
  }
  for (const s of data.stories) assert.ok(s.ask[1][s.ask[2]] && data.lessons.some(l => l.id === s.after), s.id);
});
test('every longer Russian word carries exactly one stress mark', () => {
  const bad = [];
  const texts = [...data.lessons.flatMap(l => [...l.items.map(i => i[1]), ...(l.forms || []), ...l.build.map(b => b[0]), ...(l.letters || []).map(x => x[2]), ...(l.recapText || [])]), ...data.stories.flatMap(s => s.lines.map(x => x[0]))];
  for (const w of texts.flatMap(L.words)) {
    const vowels = (w.match(/[аеёиоуыэюя]/gi) || []).length, marks = (w.match(/[аеиоуыэюя]\u0301/gi) || []).length + (/ё/i.test(w) ? 1 : 0);
    if (vowels > 1 ? marks !== 1 : /\u0301/.test(w)) bad.push(w);
    if (/[a-z]/i.test(w)) bad.push('latin letter: ' + w);
  }
  assert.deepEqual(bad, []);
});
test('sentences and stories only use words already taught, stressed the same way', () => {
  const known = new Set(), low = s => s.toLowerCase(), bad = [];
  for (const l of data.lessons) {
    [...l.items.map(i => i[1]), ...(l.forms || [])].flatMap(L.words).forEach(w => known.add(low(w)));
    const st = data.stories.filter(s => s.after === l.id).flatMap(s => s.lines.map(x => x[0]));
    for (const t of [...l.build.map(b => b[0]), ...st]) for (const w of L.words(t)) if (!known.has(low(w))) bad.push(`${l.id}: ${w} in “${t}”`);
    for (const id of l.recap || []) if (!data.lessons.slice(0, data.lessons.indexOf(l)).some(p => p.items.some(i => i[0] === id))) bad.push(`${l.id}: recap ${id}`);
  }
  assert.deepEqual(bad, []);
});
test('a lesson session has every part, in order', () => {
  const l = { ...data.lessons[6], items: data.lessons[6].items.map(([id, ru, en, pic]) => ({ id, ru, en, pic })) };
  const steps = L.lessonSteps(l, { mama: { box: 1, due: today } }, today);
  assert.deepEqual([...new Set(steps.map(s => s.part))], ['Warm up', 'Meet', 'Listen', 'Say it', 'Build']);
});
console.log(all.length, 'words and phrases');

test('role-play scenes are complete and their own answers are accepted', async () => {
  const { readFile } = await import('node:fs/promises');
  const scenes = JSON.parse(await readFile(new URL('./scenes.json', import.meta.url), 'utf8'));
  assert.equal(scenes.length, 4);
  for (const s of scenes) {
    assert.ok(s.pic && s.name && s.end.length === 2);
    for (const [ru, en, goal, answers] of s.turns) {
      assert.ok(ru && en && goal && answers.length);
      for (const a of answers) assert.ok(L.understoodAny([L.plain(a)], answers), a);
      assert.ok(!L.understoodAny(['нет собака'], answers));
    }
  }
});

test('signing in keeps progress from both places', () => {
  const out = L.mergeList('cards', { a: { seen: 3 }, b: { seen: 1 }, c: { seen: 1 } }, { a: { seen: 2 }, b: { seen: 5 } });
  assert.deepEqual(out.map(x => x[0]), ['a', 'c']);
  assert.deepEqual(L.mergeList('mine', { x: { ru: 'я' } }, {}).length, 1);
});

test('real talk words are complete, unique and stress-marked', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = async f => JSON.parse(await readFile(new URL(f, import.meta.url), 'utf8'));
  const packs = await read('./talk.json'), lessons = await read('./lessons.json');
  const ids = new Set(lessons.lessons.flatMap(l => l.items.map(i => i[0])));
  const vowels = /[аеёиоуыэюя]/gi;
  for (const p of packs) {
    assert.equal(p.items.length, 6);
    assert.equal(new Set(p.items.map(i => i[2])).size, 6);
    for (const w of p.items) {
      assert.equal(w.length, 11, w[0]);
      assert.ok(!ids.has(w[0]), w[0]); ids.add(w[0]);
      assert.ok([0, 1, 2].includes(w[5]), w[0]); assert.ok(Array.isArray(w[10]));
      for (const text of [w[1], w[7]]) {
        assert.ok(!/[a-z]/i.test(text), text);
        for (const x of L.words(text)) if ((x.match(vowels) || []).length > 1) assert.ok(/\u0301|ё/.test(x), x);
      }
    }
    const steps = L.talkSteps(p.items.map(i => i[0]));
    assert.equal(steps.length, 18);
  }
  assert.equal(packs.length, 6);
});
