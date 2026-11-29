import type { Mood } from './format.ts';
import type { Journal } from './journal.ts';

/** A YYYY-MM-DD calendar day in the writer's timezone. */
export type Day = string;

/** "HH:MM", 24-hour. */
export type Clock = string;

export type EntrySource = 'command' | 'dm' | 'channel' | 'modal' | 'prompt';

/** A row of the `entries` table. */
export interface Entry {
  id: number;
  user_id: string;
  day: Day;
  content: string;
  mood: Mood | null;
  source: EntrySource;
  created_at: string;
  edited_at: string | null;
  message_id: string | null;
}

/** A row of the `users` table. */
export interface UserSettings {
  user_id: string;
  timezone: string;
  remind_at: Clock | null;
  last_reminded_day: Day | null;
  weekly_recap: number;
  last_recap_day: Day | null;
}

export interface TagCount {
  tag: string;
  count: number;
}

export interface MoodCount {
  mood: Mood;
  count: number;
}

export interface Streaks {
  current: number;
  longest: number;
}

export interface Stats extends Streaks {
  entries: number;
  days: number;
  firstDay: Day | null;
  words: number;
  moods: MoodCount[];
  topTags: TagCount[];
}

export interface Config {
  token: string;
  clientId: string;
  guildId: string | null;
  allowedUsers: Set<string>;
  journalChannelId: string | null;
  defaultTimeZone: string;
  databasePath: string;
}

/** What every command and button handler gets. */
export interface Context {
  journal: Journal;
  config?: Config;
}
