import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Mood } from './format.ts';
import { shiftDay } from './time.ts';
import type { Clock, Day, Entry, EntrySource, MoodCount, Stats, Streaks, TagCount, UserSettings } from './types.ts';

const SCHEMA = `
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    user_id           TEXT PRIMARY KEY,
    timezone          TEXT NOT NULL,
    remind_at         TEXT,            -- "HH:MM" in the user's timezone, or NULL
    last_reminded_day TEXT,            -- YYYY-MM-DD of the last reminder sent
    weekly_recap      INTEGER NOT NULL DEFAULT 0,
    last_recap_day    TEXT
  );

  CREATE TABLE IF NOT EXISTS entries (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    TEXT NOT NULL,
    day        TEXT NOT NULL,          -- YYYY-MM-DD in the user's timezone
    content    TEXT NOT NULL,
    mood       TEXT,
    source     TEXT NOT NULL DEFAULT 'command',
    created_at TEXT NOT NULL,          -- ISO timestamp (UTC)
    edited_at  TEXT,
    message_id TEXT                    -- the Discord message it came from, for DM and channel entries
  );
  CREATE INDEX IF NOT EXISTS entries_user_day ON entries (user_id, day);

  CREATE TABLE IF NOT EXISTS entry_tags (
    entry_id INTEGER NOT NULL REFERENCES entries (id) ON DELETE CASCADE,
    tag      TEXT NOT NULL,
    PRIMARY KEY (entry_id, tag)
  );
  CREATE INDEX IF NOT EXISTS entry_tags_tag ON entry_tags (tag);
`;

const TAG_PATTERN = /(?:^|\s)#([\p{L}\p{N}_-]{1,50})/gu;

/** Pull #tags out of text. Tags are lowercased and need at least one letter, so "#3" is not a tag. */
export function extractTags(text: string): string[] {
  const tags = new Set<string>();
  for (const [, tag] of text.matchAll(TAG_PATTERN)) {
    if (tag && /\p{L}/u.test(tag)) tags.add(tag.toLowerCase());
  }
  return [...tags];
}

export function normalizeTag(tag: string | null | undefined): string {
  return (tag ?? '').trim().replace(/^#/, '').toLowerCase();
}

/**
 * Current and longest run of consecutive days with at least one entry.
 * The current streak still counts if the last entry was yesterday, since today isn't over yet.
 */
export function computeStreaks(days: Iterable<Day>, today: Day): Streaks {
  const set = new Set(days);
  let current = 0;
  let cursor = set.has(today) ? today : shiftDay(today, -1);
  while (set.has(cursor)) {
    current += 1;
    cursor = shiftDay(cursor, -1);
  }

  let longest = 0;
  let run = 0;
  let prev: Day | null = null;
  for (const day of [...set].sort()) {
    run = prev && shiftDay(prev, 1) === day ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = day;
  }
  return { current, longest };
}

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}

export interface NewEntry {
  userId: string;
  content: string;
  day: Day;
  mood?: Mood | null;
  source?: EntrySource;
  createdAt?: Date;
  messageId?: string | null;
}

export interface SearchOptions {
  query?: string;
  tag?: string;
  limit?: number;
}

export class Journal {
  readonly db: DatabaseSync;
  readonly defaultTimeZone: string;

  constructor(path: string, { defaultTimeZone = 'UTC' }: { defaultTimeZone?: string } = {}) {
    this.db = new DatabaseSync(path);
    this.db.exec(SCHEMA);
    this.#migrate();
    this.defaultTimeZone = defaultTimeZone;
  }

  close(): void {
    this.db.close();
  }

  // node:sqlite returns loosely typed rows; these helpers give them the shape of our tables.
  #get<T>(sql: string, ...params: SQLInputValue[]): T | null {
    return (this.db.prepare(sql).get(...params) as unknown as T | undefined) ?? null;
  }

  #all<T>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.db.prepare(sql).all(...params) as unknown as T[];
  }

  #run(sql: string, ...params: SQLInputValue[]) {
    return this.db.prepare(sql).run(...params);
  }

  // Bring databases created by older versions up to the current schema.
  #migrate(): void {
    const columns = (table: string) => new Set(this.#all<{ name: string }>(`PRAGMA table_info(${table})`).map((c) => c.name));
    const entryColumns = columns('entries');
    if (!entryColumns.has('message_id')) this.db.exec('ALTER TABLE entries ADD COLUMN message_id TEXT');
    this.db.exec('CREATE INDEX IF NOT EXISTS entries_message ON entries (message_id)');
    const userColumns = columns('users');
    if (!userColumns.has('weekly_recap')) this.db.exec('ALTER TABLE users ADD COLUMN weekly_recap INTEGER NOT NULL DEFAULT 0');
    if (!userColumns.has('last_recap_day')) this.db.exec('ALTER TABLE users ADD COLUMN last_recap_day TEXT');
  }

  // ---- users -------------------------------------------------------------

  getUser(userId: string): UserSettings {
    return (
      this.#get<UserSettings>('SELECT * FROM users WHERE user_id = ?', userId) ?? {
        user_id: userId,
        timezone: this.defaultTimeZone,
        remind_at: null,
        last_reminded_day: null,
        weekly_recap: 0,
        last_recap_day: null,
      }
    );
  }

  #ensureUser(userId: string): void {
    this.#run('INSERT OR IGNORE INTO users (user_id, timezone) VALUES (?, ?)', userId, this.defaultTimeZone);
  }

  setTimeZone(userId: string, timeZone: string): void {
    this.#ensureUser(userId);
    this.#run('UPDATE users SET timezone = ? WHERE user_id = ?', timeZone, userId);
  }

  /** `remindAt` is "HH:MM" or null to turn reminders off. `skipDay` marks that day as already reminded. */
  setReminder(userId: string, remindAt: Clock | null, { skipDay = null }: { skipDay?: Day | null } = {}): void {
    this.#ensureUser(userId);
    this.#run(
      'UPDATE users SET remind_at = ?, last_reminded_day = coalesce(?, last_reminded_day) WHERE user_id = ?',
      remindAt,
      skipDay,
      userId,
    );
  }

  markReminded(userId: string, day: Day): void {
    this.#run('UPDATE users SET last_reminded_day = ? WHERE user_id = ?', day, userId);
  }

  usersWithReminders(): UserSettings[] {
    return this.#all<UserSettings>('SELECT * FROM users WHERE remind_at IS NOT NULL');
  }

  setWeeklyRecap(userId: string, on: boolean): void {
    this.#ensureUser(userId);
    this.#run('UPDATE users SET weekly_recap = ? WHERE user_id = ?', on ? 1 : 0, userId);
  }

  markRecapped(userId: string, day: Day): void {
    this.#run('UPDATE users SET last_recap_day = ? WHERE user_id = ?', day, userId);
  }

  usersWithWeeklyRecap(): UserSettings[] {
    return this.#all<UserSettings>('SELECT * FROM users WHERE weekly_recap = 1');
  }

  // ---- entries -----------------------------------------------------------

  addEntry({ userId, content, day, mood = null, source = 'command', createdAt = new Date(), messageId = null }: NewEntry): Entry {
    this.#ensureUser(userId);
    const { lastInsertRowid } = this.#run(
      'INSERT INTO entries (user_id, day, content, mood, source, created_at, message_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      userId,
      day,
      content,
      mood,
      source,
      createdAt.toISOString(),
      messageId,
    );
    const id = Number(lastInsertRowid);
    this.#setTags(id, content);
    return this.getEntry(userId, id)!;
  }

  #setTags(entryId: number, content: string): void {
    this.#run('DELETE FROM entry_tags WHERE entry_id = ?', entryId);
    const insert = this.db.prepare('INSERT INTO entry_tags (entry_id, tag) VALUES (?, ?)');
    for (const tag of extractTags(content)) insert.run(entryId, tag);
  }

  getEntry(userId: string, id: number): Entry | null {
    return this.#get<Entry>('SELECT * FROM entries WHERE id = ? AND user_id = ?', id, userId);
  }

  editEntry(userId: string, id: number, content: string): Entry | null {
    const { changes } = this.#run(
      'UPDATE entries SET content = ?, edited_at = ? WHERE id = ? AND user_id = ?',
      content,
      new Date().toISOString(),
      id,
      userId,
    );
    if (!changes) return null;
    this.#setTags(id, content);
    return this.getEntry(userId, id);
  }

  deleteEntry(userId: string, id: number): boolean {
    return Number(this.#run('DELETE FROM entries WHERE id = ? AND user_id = ?', id, userId).changes) > 0;
  }

  /** The entry saved from a Discord message, if any. */
  entryByMessage(messageId: string): Entry | null {
    return this.#get<Entry>('SELECT * FROM entries WHERE message_id = ?', messageId);
  }

  deleteByMessage(messageId: string): boolean {
    return Number(this.#run('DELETE FROM entries WHERE message_id = ?', messageId).changes) > 0;
  }

  entriesForDay(userId: string, day: Day): Entry[] {
    return this.#all<Entry>('SELECT * FROM entries WHERE user_id = ? AND day = ? ORDER BY created_at, id', userId, day);
  }

  /** Entries from `from` to `to`, both inclusive, oldest first. */
  entriesBetween(userId: string, from: Day, to: Day): Entry[] {
    return this.#all<Entry>(
      'SELECT * FROM entries WHERE user_id = ? AND day BETWEEN ? AND ? ORDER BY day, created_at, id',
      userId,
      from,
      to,
    );
  }

  /** A random entry from before `beforeDay`, or null if there are none. */
  randomEntry(userId: string, beforeDay: Day): Entry | null {
    return this.#get<Entry>('SELECT * FROM entries WHERE user_id = ? AND day < ? ORDER BY random() LIMIT 1', userId, beforeDay);
  }

  hasEntryOn(userId: string, day: Day): boolean {
    return this.#get('SELECT 1 FROM entries WHERE user_id = ? AND day = ? LIMIT 1', userId, day) !== null;
  }

  recent(userId: string, limit = 10): Entry[] {
    return this.#all<Entry>(
      'SELECT * FROM entries WHERE user_id = ? ORDER BY day DESC, created_at DESC, id DESC LIMIT ?',
      userId,
      limit,
    );
  }

  /** Newest-first entries matching a text query and/or a tag. */
  search(userId: string, { query = '', tag = '', limit = 15 }: SearchOptions = {}): { entries: Entry[]; total: number } {
    const where = ['e.user_id = ?'];
    const params: SQLInputValue[] = [userId];
    let join = '';
    if (query.trim()) {
      where.push("e.content LIKE ? ESCAPE '\\'");
      params.push(`%${escapeLike(query.trim())}%`);
    }
    const t = normalizeTag(tag);
    if (t) {
      join = 'JOIN entry_tags t ON t.entry_id = e.id';
      where.push('t.tag = ?');
      params.push(t);
    }
    const base = `FROM entries e ${join} WHERE ${where.join(' AND ')}`;
    const total = this.#get<{ total: number }>(`SELECT count(*) AS total ${base}`, ...params)?.total ?? 0;
    const entries = this.#all<Entry>(
      `SELECT e.* ${base} ORDER BY e.day DESC, e.created_at DESC, e.id DESC LIMIT ?`,
      ...params,
      limit,
    );
    return { entries, total };
  }

  /** Entries written on today's month and day in earlier years, newest year first. */
  onThisDay(userId: string, today: Day): Entry[] {
    return this.#all<Entry>(
      'SELECT * FROM entries WHERE user_id = ? AND substr(day, 6) = ? AND day < ? ORDER BY day DESC, created_at',
      userId,
      today.slice(5),
      today,
    );
  }

  tags(userId: string, limit = 50): TagCount[] {
    return this.#all<TagCount>(
      `SELECT t.tag, count(*) AS count FROM entry_tags t JOIN entries e ON e.id = t.entry_id
       WHERE e.user_id = ? GROUP BY t.tag ORDER BY count DESC, t.tag LIMIT ?`,
      userId,
      limit,
    );
  }

  allEntries(userId: string): Entry[] {
    return this.#all<Entry>('SELECT * FROM entries WHERE user_id = ? ORDER BY day, created_at, id', userId);
  }

  days(userId: string): Day[] {
    return this.#all<{ day: Day }>('SELECT DISTINCT day FROM entries WHERE user_id = ?', userId).map((r) => r.day);
  }

  streaks(userId: string, today: Day): Streaks {
    return computeStreaks(this.days(userId), today);
  }

  stats(userId: string, today: Day): Stats {
    const totals = this.#get<{ entries: number; days: number; first: Day | null }>(
      'SELECT count(*) AS entries, count(DISTINCT day) AS days, min(day) AS first FROM entries WHERE user_id = ?',
      userId,
    )!;
    const words = this.#all<{ content: string }>('SELECT content FROM entries WHERE user_id = ?', userId).reduce(
      (sum, { content }) => sum + (content.match(/\S+/g)?.length ?? 0),
      0,
    );
    const moods = this.#all<MoodCount>(
      `SELECT mood, count(*) AS count FROM entries
       WHERE user_id = ? AND mood IS NOT NULL AND day > ? GROUP BY mood ORDER BY count DESC`,
      userId,
      shiftDay(today, -30),
    );
    return {
      entries: totals.entries,
      days: totals.days,
      firstDay: totals.first,
      words,
      moods,
      topTags: this.tags(userId, 5),
      ...this.streaks(userId, today),
    };
  }
}
