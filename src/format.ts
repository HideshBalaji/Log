import { EmbedBuilder } from 'discord.js';
import { formatDay, localDay, localTime } from './time.ts';
import type { Entry } from './types.ts';

export const COLOR = 0xe8b04b;

export const MOODS = {
  great: '😄',
  good: '🙂',
  okay: '😐',
  low: '🙁',
  rough: '😞',
} as const;

export type Mood = keyof typeof MOODS;

export function isMood(value: unknown): value is Mood {
  return typeof value === 'string' && Object.hasOwn(MOODS, value);
}

export function moodEmoji(mood: string | null | undefined): string {
  return isMood(mood) ? MOODS[mood] : '';
}

const EMBED_LIMIT = 3900; // Discord allows 4096 characters in an embed description.

/** When an entry was written, or "added later" for entries backdated with /jot date:. */
function entryTime(entry: Entry, timeZone: string): string {
  const created = new Date(entry.created_at);
  return localDay(created, timeZone) === entry.day ? localTime(created, timeZone) : 'added later';
}

/** One entry as a short block of markdown. */
export function formatEntry(entry: Entry, timeZone: string, { showDay = false }: { showDay?: boolean } = {}): string {
  const time = entryTime(entry, timeZone);
  const when = showDay ? `${entry.day} · ${time}` : time;
  const mood = entry.mood ? ` ${moodEmoji(entry.mood)}` : '';
  const edited = entry.edited_at ? ' *(edited)*' : '';
  return `**#${entry.id}** · ${when}${mood}${edited}\n${entry.content}`;
}

export interface EntriesEmbedOptions {
  title: string;
  entries: Entry[];
  timeZone: string;
  showDay?: boolean;
  empty?: string;
  footer?: string;
  /** Matches that exist but weren't passed in, e.g. beyond a search limit. */
  hidden?: number;
}

/** Fit as many entries as Discord allows into one embed, noting how many didn't fit. */
export function entriesEmbed({
  title,
  entries,
  timeZone,
  showDay = false,
  empty = 'Nothing here yet.',
  footer,
  hidden = 0,
}: EntriesEmbedOptions): EmbedBuilder {
  const embed = new EmbedBuilder().setColor(COLOR).setTitle(title);
  if (!entries.length) return embed.setDescription(empty);

  const blocks: string[] = [];
  let length = 0;
  for (const entry of entries) {
    let block = formatEntry(entry, timeZone, { showDay });
    const room = EMBED_LIMIT - length - 2;
    if (block.length > room) {
      if (blocks.length) break;
      block = `${block.slice(0, room - 1)}…`;
    }
    blocks.push(block);
    length += block.length + 2;
  }

  const more = entries.length - blocks.length + hidden;
  let description = blocks.join('\n\n');
  if (more > 0) description += `\n\n*…and ${more} more*`;
  embed.setDescription(description);
  if (footer) embed.setFooter({ text: footer });
  return embed;
}

/** The whole journal as a Markdown document, grouped by day. */
export function toMarkdown(entries: Entry[], timeZone: string): string {
  const lines = ['# Journal', ''];
  let currentDay: string | null = null;
  for (const entry of entries) {
    if (entry.day !== currentDay) {
      currentDay = entry.day;
      lines.push(`## ${formatDay(entry.day)}`, '');
    }
    const mood = entry.mood ? ` ${moodEmoji(entry.mood)}` : '';
    lines.push(`### ${entryTime(entry, timeZone)}${mood} (#${entry.id})`, '', entry.content, '');
  }
  return lines.join('\n');
}
