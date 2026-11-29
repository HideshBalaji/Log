import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ButtonInteraction, ModalSubmitInteraction } from 'discord.js';
import { beforeEach, test } from 'node:test';
import { handleButton, handleModal } from '../src/components.ts';
import { Journal, type NewEntry } from '../src/journal.ts';
import { PROMPTS, randomPrompt } from '../src/prompts.ts';
import { recapRange, summarize } from '../src/recap.ts';
import { dueRecaps } from '../src/reminders.ts';
import { localDay, weekday } from '../src/time.ts';

let journal: Journal;
beforeEach(() => {
  journal = new Journal(':memory:', { defaultTimeZone: 'UTC' });
});

const add = (content: string, day: string, extra: Partial<NewEntry> = {}) => journal.addEntry({ userId: 'me', content, day, ...extra });

test('entries saved from messages can be found and removed by message id', () => {
  const entry = add('from a DM', '2026-11-29', { messageId: '111', source: 'dm' });
  assert.equal(journal.entryByMessage('111')?.id, entry.id);
  assert.equal(journal.entryByMessage('999'), null);
  assert.equal(journal.deleteByMessage('111'), true);
  assert.equal(journal.getEntry('me', entry.id), null);
  assert.equal(journal.deleteByMessage('111'), false);
});

test('older databases are upgraded in place without losing entries', () => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-'));
  const path = join(dir, 'old.db');
  try {
    const old = new DatabaseSync(path);
    old.exec(`
      CREATE TABLE users (user_id TEXT PRIMARY KEY, timezone TEXT NOT NULL, remind_at TEXT, last_reminded_day TEXT);
      CREATE TABLE entries (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, day TEXT NOT NULL,
        content TEXT NOT NULL, mood TEXT, source TEXT NOT NULL DEFAULT 'command', created_at TEXT NOT NULL, edited_at TEXT);
      INSERT INTO users VALUES ('me', 'Asia/Tokyo', '21:00', NULL);
      INSERT INTO entries (user_id, day, content, created_at) VALUES ('me', '2026-11-28', 'kept', '2026-11-28T10:00:00Z');
    `);
    old.close();

    const upgraded = new Journal(path);
    assert.equal(upgraded.entriesForDay('me', '2026-11-28')[0].content, 'kept');
    assert.equal(upgraded.getUser('me').weekly_recap, 0);
    upgraded.addEntry({ userId: 'me', content: 'new', day: '2026-11-29', messageId: '42' });
    assert.equal(upgraded.entryByMessage('42')?.content, 'new');
    upgraded.close();
    new Journal(path).close(); // running the upgrade twice is harmless
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('entriesBetween is inclusive and randomEntry skips today', () => {
  add('too early', '2026-11-22');
  add('start', '2026-11-23');
  add('end', '2026-11-29');
  assert.deepEqual(journal.entriesBetween('me', '2026-11-23', '2026-11-29').map((e) => e.content), ['start', 'end']);

  const fresh = new Journal(':memory:');
  fresh.addEntry({ userId: 'me', content: 'today only', day: '2026-11-29' });
  assert.equal(fresh.randomEntry('me', '2026-11-29'), null);
  assert.ok(['2026-11-22', '2026-11-23'].includes(journal.randomEntry('me', '2026-11-29')?.day ?? ''));
});

test('summarize totals a stretch of entries', () => {
  const entries = [
    add('short #run', '2026-11-27', { mood: 'good' }),
    add('the longest entry of the week #run #work', '2026-11-28', { mood: 'good' }),
    add('meh', '2026-11-28', { mood: 'low' }),
  ];
  const s = summarize(entries);
  assert.equal(s.entries, 3);
  assert.equal(s.days, 2);
  assert.equal(s.words, 11);
  assert.deepEqual(s.moods, [['good', 2], ['low', 1]]);
  assert.deepEqual(s.topTags, [['run', 2], ['work', 1]]);
  assert.equal(s.highlight?.content, 'the longest entry of the week #run #work');
  assert.deepEqual(recapRange('2026-11-29', 7), { from: '2026-11-23', to: '2026-11-29' });
});

test('weekly recaps go out on Sunday evening, once', () => {
  assert.equal(weekday('2026-11-29'), 0); // a Sunday
  journal.setWeeklyRecap('me', true);
  journal.setWeeklyRecap('early', true);
  journal.setReminder('early', '09:00');
  journal.setWeeklyRecap('off', false);

  assert.deepEqual(dueRecaps(journal, new Date('2026-11-28T21:00:00Z')).map((d) => d.userId), []); // Saturday
  assert.deepEqual(dueRecaps(journal, new Date('2026-11-29T10:00:00Z')).map((d) => d.userId), ['early']);
  assert.deepEqual(dueRecaps(journal, new Date('2026-11-29T20:00:00Z')).map((d) => d.userId), ['me']);
  assert.deepEqual(dueRecaps(journal, new Date('2026-11-29T23:00:00Z')), []);
  assert.equal(dueRecaps(journal, new Date('2026-12-06T21:00:00Z')).length, 2);
});

test('prompts fit in a Discord placeholder and "another" always changes', () => {
  assert.ok(PROMPTS.length >= 30);
  for (const p of PROMPTS) assert.ok(p.length <= 100, p);
  assert.equal(new Set(PROMPTS).size, PROMPTS.length);
  assert.equal(randomPrompt(0, () => 0).index, 1);
  assert.equal(randomPrompt(PROMPTS.length - 1, () => 0.9999).index, 0);
});

// ---- buttons and pop-ups, with a stand-in for Discord's interaction object ----

// What the handler asked Discord to do. Payloads stay loosely typed so tests can poke at them.
type Call = [kind: 'update' | 'reply' | 'showModal', payload: any];
type Recorded = { calls: Call[] };

function fakeInteraction<T = ButtonInteraction>(customId: string, fields: Record<string, string> = {}): T & Recorded {
  const calls: Call[] = [];
  const fake = {
    calls,
    customId,
    user: { id: 'me' },
    fields: { getTextInputValue: (name: string) => fields[name] },
    update: async (payload: unknown) => calls.push(['update', payload]),
    reply: async (payload: unknown) => calls.push(['reply', payload]),
    showModal: async (modal: { toJSON(): unknown }) => calls.push(['showModal', modal.toJSON()]),
  };
  return fake as unknown as T & Recorded;
}

const today = () => localDay(new Date(), 'UTC');

test('the Undo button removes the entry it was attached to', async () => {
  const entry = add('oops', today());
  const i = fakeInteraction(`undo:${entry.id}`);
  await handleButton(i, { journal });
  assert.equal(journal.getEntry('me', entry.id), null);
  assert.match(i.calls[0][1].content, /Removed #\d+/);
});

test('delete buttons only delete on "yes", and only your own entry', async () => {
  const mine = add('keep or not', today());
  const theirs = journal.addEntry({ userId: 'other', content: 'not yours', day: today() });

  await handleButton(fakeInteraction(`delete:no:${mine.id}`), { journal });
  assert.ok(journal.getEntry('me', mine.id));
  await handleButton(fakeInteraction(`delete:yes:${theirs.id}`), { journal });
  assert.ok(journal.getEntry('other', theirs.id));
  await handleButton(fakeInteraction(`delete:yes:${mine.id}`), { journal });
  assert.equal(journal.getEntry('me', mine.id), null);
});

test('day buttons step through days but never past today', async () => {
  add('hello', today());
  const i = fakeInteraction('day:2999-01-01');
  await handleButton(i, { journal });
  const [kind, view] = i.calls[0];
  assert.equal(kind, 'update');
  assert.match(view.embeds[0].data.description, /hello/);
  const next = view.components[0].components[2];
  assert.equal(next.data.disabled, true);
});

test('answering a prompt opens a pop-up, and submitting it saves the answer with the question', async () => {
  const open = fakeInteraction('prompt:answer:4');
  await handleButton(open, { journal });
  assert.equal(open.calls[0][0], 'showModal');
  assert.equal(open.calls[0][1].custom_id, 'write:prompt:4');

  const submit = fakeInteraction<ModalSubmitInteraction>('write:prompt:4', { text: '  my family\nand coffee  ' });
  await handleModal(submit, { journal });
  const [saved] = journal.entriesForDay('me', today());
  assert.equal(saved.content, `> ${PROMPTS[4]}\n\nmy family\nand coffee`);
  assert.equal(saved.source, 'prompt');
  assert.match(submit.calls[0][1].content, /Saved \*\*#\d+\*\*/);
  assert.equal(submit.calls[0][1].components[0].components[0].data.custom_id, `undo:${saved.id}`);
});

test('/write pop-up entries keep their line breaks', async () => {
  await handleModal(fakeInteraction<ModalSubmitInteraction>('write', { text: 'line one\nline two' }), { journal });
  assert.equal(journal.entriesForDay('me', today())[0].content, 'line one\nline two');
});
