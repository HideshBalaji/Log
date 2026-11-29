import { EmbedBuilder } from 'discord.js';
import { COLOR, MOODS } from './format.js';
import { extractTags } from './journal.js';
import { formatShortDay, shiftDay } from './time.js';

const countBy = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
const sortCounts = (map) => [...map].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(b[0]));

/** Totals for a set of entries: days written, words, moods, top tags, and the longest entry as a highlight. */
export function summarize(entries) {
  const days = new Set();
  const moods = new Map();
  const tags = new Map();
  let words = 0;
  let highlight = null;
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

export function recapRange(today, periodDays) {
  return { from: shiftDay(today, -(periodDays - 1)), to: today };
}

export function recapEmbed(journal, userId, today, periodDays = 7) {
  const { from, to } = recapRange(today, periodDays);
  const s = summarize(journal.entriesBetween(userId, from, to));
  const label = periodDays === 7 ? 'Your week' : `Your last ${periodDays} days`;
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(`${label} · ${formatShortDay(from)} to ${formatShortDay(to)}`);

  if (!s.entries) {
    return embed.setDescription('No entries in this stretch. A single line today starts a new streak.');
  }

  embed.addFields(
    { name: 'Days written', value: `${s.days} of ${periodDays}`, inline: true },
    { name: 'Entries', value: String(s.entries), inline: true },
    { name: 'Words', value: s.words.toLocaleString('en'), inline: true },
  );
  if (s.moods.length) {
    embed.addFields({ name: 'Moods', value: s.moods.map(([mood, n]) => `${MOODS[mood] ?? mood} ${n}`).join('  ') });
  }
  if (s.topTags.length) {
    embed.addFields({ name: 'Top tags', value: s.topTags.map(([tag, n]) => `#${tag} (${n})`).join(', ') });
  }
  const text = s.highlight.content.length > 500 ? `${s.highlight.content.slice(0, 499)}…` : s.highlight.content;
  embed.addFields({ name: `Highlight · ${formatShortDay(s.highlight.day)} (#${s.highlight.id})`, value: text });
  return embed;
}
