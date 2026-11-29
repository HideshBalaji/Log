import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Journal, type NewEntry, computeStreaks, extractTags } from '../src/journal.ts';
import { dueReminders } from '../src/reminders.ts';
import { toMarkdown } from '../src/format.ts';

let journal: Journal;
beforeEach(() => {
  journal = new Journal(':memory:', { defaultTimeZone: 'UTC' });
});

const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const add = (content: string, day: string, extra: Partial<NewEntry> = {}) => journal.addEntry({ userId: 'me', content, day, ...extra });

test('extractTags finds hashtags but skips numbers, URLs and channel mentions', () => {
  assert.deepEqual(extractTags('#Work went well, #health too. #work again'), ['work', 'health']);
  assert.deepEqual(extractTags('entry #3 see https://x.com/#anchor and <#123456>'), []);
  assert.deepEqual(extractTags('#café #2026goals'), ['café', '2026goals']);
});

test('computeStreaks', () => {
  const today = '2026-11-29';
  assert.deepEqual(computeStreaks([], today), { current: 0, longest: 0 });
  assert.deepEqual(computeStreaks(['2026-11-29', '2026-11-28', '2026-11-27'], today), { current: 3, longest: 3 });
  // Yesterday still counts: today isn't over.
  assert.deepEqual(computeStreaks(['2026-11-28', '2026-11-27'], today), { current: 2, longest: 2 });
  assert.deepEqual(computeStreaks(['2026-11-26', '2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04'], today), {
    current: 0,
    longest: 4,
  });
});

test('add, read, edit and delete entries', () => {
  const entry = add('first entry #start', '2026-11-29', { mood: 'good' });
  assert.equal(entry.content, 'first entry #start');
  assert.equal(entry.mood, 'good');
  assert.deepEqual(journal.entriesForDay('me', '2026-11-29').map((e) => e.id), [entry.id]);
  assert.ok(journal.hasEntryOn('me', '2026-11-29'));

  const edited = journal.editEntry('me', entry.id, 'rewritten #changed');
  assert.ok(edited?.edited_at);
  assert.deepEqual(plain(journal.tags('me')), [{ tag: 'changed', count: 1 }]);

  assert.equal(journal.editEntry('someone-else', entry.id, 'nope'), null);
  assert.equal(journal.deleteEntry('someone-else', entry.id), false);
  assert.equal(journal.deleteEntry('me', entry.id), true);
  assert.equal(journal.getEntry('me', entry.id), null);
  assert.deepEqual(journal.tags('me'), []);
});

test('search by text and tag, scoped to the user', () => {
  add('Ran 5k in the rain #health', '2026-11-27');
  add('Shipped the release #work', '2026-11-28');
  add('Long walk #health', '2026-11-29');
  add('100% done_with it', '2026-11-29');
  journal.addEntry({ userId: 'other', content: 'their walk #health', day: '2026-11-29' });

  assert.equal(journal.search('me', { tag: '#Health' }).total, 2);
  assert.deepEqual(journal.search('me', { query: 'walk' }).entries.map((e) => e.content), ['Long walk #health']);
  assert.equal(journal.search('me', { query: 'RAIN', tag: 'health' }).total, 1);
  // % and _ are literal, not wildcards.
  assert.equal(journal.search('me', { query: '0% d' }).total, 1);
  assert.equal(journal.search('me', { query: 'h_alth' }).total, 0);

  const { entries, total } = journal.search('me', { tag: 'health', limit: 1 });
  assert.equal(total, 2);
  assert.equal(entries[0].day, '2026-11-29');
});

test('onThisDay returns earlier years only', () => {
  add('a year ago', '2025-11-29');
  add('two years ago', '2024-11-29');
  add('today', '2026-11-29');
  add('different day', '2025-11-28');
  assert.deepEqual(journal.onThisDay('me', '2026-11-29').map((e) => e.content), ['a year ago', 'two years ago']);
});

test('stats', () => {
  add('one two three #a', '2026-11-28', { mood: 'great' });
  add('four five', '2026-11-29', { mood: 'great' });
  add('six #a #b', '2026-11-29', { mood: 'low' });
  const s = journal.stats('me', '2026-11-29');
  assert.equal(s.entries, 3);
  assert.equal(s.days, 2);
  assert.equal(s.words, 9);
  assert.equal(s.current, 2);
  assert.equal(s.firstDay, '2026-11-28');
  assert.deepEqual(plain(s.moods), [
    { mood: 'great', count: 2 },
    { mood: 'low', count: 1 },
  ]);
  assert.deepEqual(plain(s.topTags[0]), { tag: 'a', count: 2 });
});

test('users get the default timezone until they set one', () => {
  assert.equal(journal.getUser('me').timezone, 'UTC');
  journal.setTimeZone('me', 'Asia/Tokyo');
  assert.equal(journal.getUser('me').timezone, 'Asia/Tokyo');
});

test('reminders fire once a day, after the set time, only if nothing was written', () => {
  journal.setReminder('me', '21:00');
  journal.setReminder('writer', '21:00');
  journal.addEntry({ userId: 'writer', content: 'done already', day: '2026-11-29' });
  add('yesterday', '2026-11-28');

  assert.deepEqual(dueReminders(journal, new Date('2026-11-29T20:59:00Z')), []);
  const due = dueReminders(journal, new Date('2026-11-29T21:00:00Z'));
  assert.deepEqual(due, [{ userId: 'me', today: '2026-11-29', streak: 1 }]);
  assert.deepEqual(dueReminders(journal, new Date('2026-11-29T22:00:00Z')), []);
  assert.equal(dueReminders(journal, new Date('2026-11-30T21:30:00Z')).length, 2);

  journal.setReminder('me', null);
  assert.equal(journal.usersWithReminders().length, 1);
});

test('setting a reminder after its time has passed skips today', () => {
  journal.setReminder('me', '09:00', { skipDay: '2026-11-29' });
  assert.deepEqual(dueReminders(journal, new Date('2026-11-29T12:00:00Z')), []);
  assert.equal(dueReminders(journal, new Date('2026-11-30T09:00:00Z')).length, 1);
});

test('toMarkdown groups entries by day', () => {
  add('morning', '2026-11-28', { createdAt: new Date('2026-11-28T08:00:00Z'), mood: 'good' });
  add('backfilled', '2026-11-28', { createdAt: new Date('2026-11-29T10:00:00Z') });
  add('evening', '2026-11-29', { createdAt: new Date('2026-11-29T21:15:00Z') });
  const md = toMarkdown(journal.allEntries('me'), 'UTC');
  assert.match(md, /## Saturday, 28 November 2026\n\n### 08:00 🙂 \(#1\)\n\nmorning/);
  assert.match(md, /### added later \(#2\)/);
  assert.match(md, /## Sunday, 29 November 2026\n\n### 21:15 \(#3\)\n\nevening/);
});
