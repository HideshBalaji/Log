import { EmbedBuilder } from 'discord.js';
import { formatDay, localDay, localTime } from './time.js';

export const COLOR = 0xe8b04b;

export const MOODS = {
  great: '😄',
  good: '🙂',
  okay: '😐',
  low: '🙁',
  rough: '😞',
};

const EMBED_LIMIT = 3900; // Discord allows 4096 characters in an embed description.

/** One entry as a short block of markdown. */
export function formatEntry(entry, timeZone, { showDay = false } = {}) {
  const created = new Date(entry.created_at);
  // Entries backdated with /jot date: were written on another day, so their clock time means little.
  const time = localDay(created, timeZone) === entry.day ? localTime(created, timeZone) : 'added later';
  const when = showDay ? `${entry.day} · ${time}` : time;
  const mood = entry.mood && MOODS[entry.mood] ? ` ${MOODS[entry.mood]}` : '';
  const edited = entry.edited_at ? ' *(edited)*' : '';
  return `**#${entry.id}** · ${when}${mood}${edited}\n${entry.content}`;
}

/** Fit as many entries as Discord allows into one embed, noting how many didn't fit. */
export function entriesEmbed({ title, entries, timeZone, showDay = false, empty = 'Nothing here yet.', footer, hidden = 0 }) {
  const embed = new EmbedBuilder().setColor(COLOR).setTitle(title);
  if (!entries.length) return embed.setDescription(empty);

  const blocks = [];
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
export function toMarkdown(entries, timeZone) {
  const lines = ['# Journal', ''];
  let currentDay = null;
  for (const entry of entries) {
    if (entry.day !== currentDay) {
      currentDay = entry.day;
      lines.push(`## ${formatDay(entry.day)}`, '');
    }
    const created = new Date(entry.created_at);
    const time = localDay(created, timeZone) === entry.day ? localTime(created, timeZone) : 'added later';
    const mood = entry.mood && MOODS[entry.mood] ? ` ${MOODS[entry.mood]}` : '';
    lines.push(`### ${time}${mood} (#${entry.id})`, '', entry.content, '');
  }
  return lines.join('\n');
}
