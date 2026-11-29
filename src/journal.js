import { DatabaseSync } from 'node:sqlite';
import { shiftDay } from './time.js';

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
export function extractTags(text) {
  const tags = new Set();
  for (const [, tag] of text.matchAll(TAG_PATTERN)) {
    if (/\p{L}/u.test(tag)) tags.add(tag.toLowerCase());
  }
  return [...tags];
}

export function normalizeTag(tag) {
  return (tag ?? '').trim().replace(/^#/, '').toLowerCase();
}

/**
 * Current and longest run of consecutive days with at least one entry.
 * The current streak still counts if the last entry was yesterday, since today isn't over yet.
 */
export function computeStreaks(days, today) {
  const set = new Set(days);
  let current = 0;
  let cursor = set.has(today) ? today : shiftDay(today, -1);
  while (set.has(cursor)) {
    current += 1;
    cursor = shiftDay(cursor, -1);
  }

  let longest = 0;
  let run = 0;
  let prev = null;
  for (const day of [...set].sort()) {
    run = prev && shiftDay(prev, 1) === day ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = day;
  }
  return { current, longest };
}

function escapeLike(text) {
  return text.replace(/[\\%_]/g, '\\$&');
}

export class Journal {
  constructor(path, { defaultTimeZone = 'UTC' } = {}) {
    this.db = new DatabaseSync(path);
    this.db.exec(SCHEMA);
    this.#migrate();
    this.defaultTimeZone = defaultTimeZone;
  }

  // Bring databases created by older versions up to the current schema.
  #migrate() {
    const columns = (table) => new Set(this.db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    const entryColumns = columns('entries');
    if (!entryColumns.has('message_id')) this.db.exec('ALTER TABLE entries ADD COLUMN message_id TEXT');
    this.db.exec('CREATE INDEX IF NOT EXISTS entries_message ON entries (message_id)');
    const userColumns = columns('users');
    if (!userColumns.has('weekly_recap')) this.db.exec('ALTER TABLE users ADD COLUMN weekly_recap INTEGER NOT NULL DEFAULT 0');
    if (!userColumns.has('last_recap_day')) this.db.exec('ALTER TABLE users ADD COLUMN last_recap_day TEXT');
  }

  close() {
    this.db.close();
  }

  // ---- users -------------------------------------------------------------

  getUser(userId) {
    const row = this.db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId);
    return (
      row ?? {
        user_id: userId,
        timezone: this.defaultTimeZone,
        remind_at: null,
        last_reminded_day: null,
        weekly_recap: 0,
        last_recap_day: null,
      }
    );
  }

  #ensureUser(userId) {
    this.db
      .prepare('INSERT OR IGNORE INTO users (user_id, timezone) VALUES (?, ?)')
      .run(userId, this.defaultTimeZone);
  }

  setTimeZone(userId, timeZone) {
    this.#ensureUser(userId);
    this.db.prepare('UPDATE users SET timezone = ? WHERE user_id = ?').run(timeZone, userId);
  }

  /** `remindAt` is "HH:MM" or null to turn reminders off. */
  setReminder(userId, remindAt, { skipDay = null } = {}) {
    this.#ensureUser(userId);
    this.db
      .prepare('UPDATE users SET remind_at = ?, last_reminded_day = coalesce(?, last_reminded_day) WHERE user_id = ?')
      .run(remindAt, skipDay, userId);
  }

  markReminded(userId, day) {
    this.db.prepare('UPDATE users SET last_reminded_day = ? WHERE user_id = ?').run(day, userId);
  }

  usersWithReminders() {
    return this.db.prepare('SELECT * FROM users WHERE remind_at IS NOT NULL').all();
  }

  setWeeklyRecap(userId, on) {
    this.#ensureUser(userId);
    this.db.prepare('UPDATE users SET weekly_recap = ? WHERE user_id = ?').run(on ? 1 : 0, userId);
  }

  markRecapped(userId, day) {
    this.db.prepare('UPDATE users SET last_recap_day = ? WHERE user_id = ?').run(day, userId);
  }

  usersWithWeeklyRecap() {
    return this.db.prepare('SELECT * FROM users WHERE weekly_recap = 1').all();
  }

  // ---- entries -----------------------------------------------------------

  addEntry({ userId, content, day, mood = null, source = 'command', createdAt = new Date(), messageId = null }) {
    this.#ensureUser(userId);
    const { lastInsertRowid } = this.db
      .prepare(
        'INSERT INTO entries (user_id, day, content, mood, source, created_at, message_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(userId, day, content, mood, source, createdAt.toISOString(), messageId);
    this.#setTags(lastInsertRowid, content);
    return this.getEntry(userId, Number(lastInsertRowid));
  }

  #setTags(entryId, content) {
    this.db.prepare('DELETE FROM entry_tags WHERE entry_id = ?').run(entryId);
    const insert = this.db.prepare('INSERT INTO entry_tags (entry_id, tag) VALUES (?, ?)');
    for (const tag of extractTags(content)) insert.run(entryId, tag);
  }

  getEntry(userId, id) {
    return this.db.prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?').get(id, userId) ?? null;
  }

  editEntry(userId, id, content) {
    const { changes } = this.db
      .prepare('UPDATE entries SET content = ?, edited_at = ? WHERE id = ? AND user_id = ?')
      .run(content, new Date().toISOString(), id, userId);
    if (!changes) return null;
    this.#setTags(id, content);
    return this.getEntry(userId, id);
  }

  deleteEntry(userId, id) {
    return this.db.prepare('DELETE FROM entries WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
  }

  /** The entry saved from a Discord message, if any. */
  entryByMessage(messageId) {
    return this.db.prepare('SELECT * FROM entries WHERE message_id = ?').get(messageId) ?? null;
  }

  deleteByMessage(messageId) {
    return this.db.prepare('DELETE FROM entries WHERE message_id = ?').run(messageId).changes > 0;
  }

  /** Entries from `from` to `to`, both inclusive, oldest first. */
  entriesBetween(userId, from, to) {
    return this.db
      .prepare('SELECT * FROM entries WHERE user_id = ? AND day BETWEEN ? AND ? ORDER BY day, created_at, id')
      .all(userId, from, to);
  }

  /** A random entry from before `beforeDay`, or null if there are none. */
  randomEntry(userId, beforeDay) {
    return (
      this.db
        .prepare('SELECT * FROM entries WHERE user_id = ? AND day < ? ORDER BY random() LIMIT 1')
        .get(userId, beforeDay) ?? null
    );
  }

  entriesForDay(userId, day) {
    return this.db.prepare('SELECT * FROM entries WHERE user_id = ? AND day = ? ORDER BY created_at, id').all(userId, day);
  }

  hasEntryOn(userId, day) {
    return !!this.db.prepare('SELECT 1 FROM entries WHERE user_id = ? AND day = ? LIMIT 1').get(userId, day);
  }

  recent(userId, limit = 10) {
    return this.db
      .prepare('SELECT * FROM entries WHERE user_id = ? ORDER BY day DESC, created_at DESC, id DESC LIMIT ?')
      .all(userId, limit);
  }

  /** Newest-first entries matching a text query and/or a tag. Returns { entries, total }. */
  search(userId, { query = '', tag = '', limit = 15 } = {}) {
    const where = ['e.user_id = ?'];
    const params = [userId];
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
    const { total } = this.db.prepare(`SELECT count(*) AS total ${base}`).get(...params);
    const entries = this.db
      .prepare(`SELECT e.* ${base} ORDER BY e.day DESC, e.created_at DESC, e.id DESC LIMIT ?`)
      .all(...params, limit);
    return { entries, total };
  }

  /** Entries written on today's month and day in earlier years, newest year first. */
  onThisDay(userId, today) {
    return this.db
      .prepare('SELECT * FROM entries WHERE user_id = ? AND substr(day, 6) = ? AND day < ? ORDER BY day DESC, created_at')
      .all(userId, today.slice(5), today);
  }

  tags(userId, limit = 50) {
    return this.db
      .prepare(
        `SELECT t.tag, count(*) AS count FROM entry_tags t JOIN entries e ON e.id = t.entry_id
         WHERE e.user_id = ? GROUP BY t.tag ORDER BY count DESC, t.tag LIMIT ?`,
      )
      .all(userId, limit);
  }

  allEntries(userId) {
    return this.db.prepare('SELECT * FROM entries WHERE user_id = ? ORDER BY day, created_at, id').all(userId);
  }

  days(userId) {
    return this.db.prepare('SELECT DISTINCT day FROM entries WHERE user_id = ?').all(userId).map((r) => r.day);
  }

  streaks(userId, today) {
    return computeStreaks(this.days(userId), today);
  }

  stats(userId, today) {
    const totals = this.db
      .prepare('SELECT count(*) AS entries, count(DISTINCT day) AS days, min(day) AS first FROM entries WHERE user_id = ?')
      .get(userId);
    const words = this.db
      .prepare('SELECT content FROM entries WHERE user_id = ?')
      .all(userId)
      .reduce((sum, { content }) => sum + (content.match(/\S+/g)?.length ?? 0), 0);
    const moods = this.db
      .prepare(
        `SELECT mood, count(*) AS count FROM entries
         WHERE user_id = ? AND mood IS NOT NULL AND day > ? GROUP BY mood ORDER BY count DESC`,
      )
      .all(userId, shiftDay(today, -30));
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
