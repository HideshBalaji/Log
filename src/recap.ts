import { EmbedBuilder } from 'discord.js';
import { COLOR, type Mood, moodEmoji } from './format.ts';
import { type Journal, extractTags } from './journal.ts';
import { formatShortDay, shiftDay } from './time.ts';
import type { Day, Entry } from './types.ts';

export interface Summary {
  entries: number;
  days: number;
  words: number;
  moods: [Mood, number][];
  topTags: [string, number][];
  /** The longest entry. */
  highlight: Entry | null;
}

function countBy<K>(map: Map<K, number>, key: K): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function sortCounts<K extends string>(map: Map<K, number>): [K, number][] {
  return [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** Totals for a set of entries: days written, words, moods, top tags, and the longest entry as a highlight. */
export function summarize(entries: Entry[]): Summary {
  const days = new Set<Day>();
  const moods = new Map<Mood, number>();
  const tags = new Map<string, number>();
  let words = 0;
  let highlight: Entry | null = null;
  for (const entry of entries) {
    days.add(entry.day);
    words += entry.content.match(/\S+/g)?.length ?? 0;
    if (entry.mood) countBy(moods, entry.mood);
    for (const tag of extractTags(entry.content)) countBy(tags, tag);
    if (!highlight || entry.content.length > highlight.content.length) highlight = entry;
  }
  return {
    entries: entries.length,
    days: days.size,
    words,
    moods: sortCounts(moods),
    topTags: sortCounts(tags).slice(0, 5),
    highlight,
  };
}

export function recapRange(today: Day, periodDays: number): { from: Day; to: Day } {
  return { from: shiftDay(today, -(periodDays - 1)), to: today };
}

export function recapEmbed(journal: Journal, userId: string, today: Day, periodDays = 7): EmbedBuilder {
  const { from, to } = recapRange(today, periodDays);
  const s = summarize(journal.entriesBetween(userId, from, to));
  const label = periodDays === 7 ? 'Your week' : `Your last ${periodDays} days`;
  const embed = new EmbedBuilder().setColor(COLOR).setTitle(`${label} · ${formatShortDay(from)} to ${formatShortDay(to)}`);

  if (!s.highlight) {
    return embed.setDescription('No entries in this stretch. A single line today starts a new streak.');
  }

  embed.addFields(
    { name: 'Days written', value: `${s.days} of ${periodDays}`, inline: true },
    { name: 'Entries', value: String(s.entries), inline: true },
    { name: 'Words', value: s.words.toLocaleString('en'), inline: true },
  );
  if (s.moods.length) {
    embed.addFields({ name: 'Moods', value: s.moods.map(([mood, n]) => `${moodEmoji(mood)} ${n}`).join('  ') });
  }
  if (s.topTags.length) {
    embed.addFields({ name: 'Top tags', value: s.topTags.map(([tag, n]) => `#${tag} (${n})`).join(', ') });
  }
  const { content, day, id } = s.highlight;
  const text = content.length > 500 ? `${content.slice(0, 499)}…` : content;
  embed.addFields({ name: `Highlight · ${formatShortDay(day)} (#${id})`, value: text });
  return embed;
}
