// Buttons and pop-up forms (modals), and what happens when they're used.
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { COLOR, entriesEmbed, formatEntry } from './format.js';
import { PROMPTS, randomPrompt } from './prompts.js';
import { formatDay, isValidDay, shiftDay } from './time.js';
import { who } from './userContext.js';

const EPHEMERAL = MessageFlags.Ephemeral;
export const MAX_ENTRY_LENGTH = 4000;

const button = (customId, label, style = ButtonStyle.Secondary) =>
  new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style);

// ---- building blocks -------------------------------------------------------

export function undoRow(entryId) {
  return new ActionRowBuilder().addComponents(button(`undo:${entryId}`, 'Undo'));
}

export function streakNote(current) {
  return current > 1 ? ` 🔥 ${current}-day streak.` : '';
}

/** The reply after saving: where it went, the streak, and an Undo button. */
export function savedReply(journal, entry, today) {
  const { current } = journal.streaks(entry.user_id, today);
  const where = entry.day === today ? 'today' : formatDay(entry.day);
  return {
    content: `📝 Saved **#${entry.id}** for ${where}.${streakNote(current)}`,
    components: [undoRow(entry.id)],
    flags: EPHEMERAL,
  };
}

/** One day's entries with ◀ ▶ buttons to step through days. */
export function dayView(journal, userId, day, today, timeZone) {
  const entries = journal.entriesForDay(userId, day);
  const embed = entriesEmbed({
    title: formatDay(day),
    entries,
    timeZone,
    empty: day === today ? 'Nothing yet today. `/jot` something, or just DM me.' : 'No entries that day.',
  });
  const row = new ActionRowBuilder().addComponents(
    button(`day:${shiftDay(day, -1)}`, '◀ Previous'),
    button(`day:${today}`, 'Today').setDisabled(day === today),
    button(`day:${shiftDay(day, 1)}`, 'Next ▶').setDisabled(day >= today),
  );
  return { embeds: [embed], components: [row] };
}

export function promptView(prompt) {
  const embed = new EmbedBuilder().setColor(COLOR).setTitle('✍️ Prompt').setDescription(`**${prompt.text}**`);
  return { embeds: [embed], components: [promptRow(prompt.index)] };
}

export function promptRow(index) {
  return new ActionRowBuilder().addComponents(
    button(`prompt:answer:${index}`, 'Answer', ButtonStyle.Primary),
    button(`prompt:next:${index}`, 'Another prompt'),
  );
}

export function randomView(journal, userId, today, timeZone) {
  const entry = journal.randomEntry(userId, today);
  if (!entry) return { content: 'No past entries yet. Come back tomorrow.', embeds: [], components: [] };
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(`🎲 From ${formatDay(entry.day)}`)
    .setDescription(formatEntry(entry, timeZone).slice(0, 4000));
  const row = new ActionRowBuilder().addComponents(button('random', 'Another'), button(`day:${entry.day}`, 'Read that day'));
  return { content: '', embeds: [embed], components: [row] };
}

/** A pop-up form with a big text box, for long or multi-line entries and prompt answers. */
export function writeModal(promptIndex = null) {
  const prompt = promptIndex === null ? null : PROMPTS[promptIndex];
  const input = new TextInputBuilder()
    .setCustomId('text')
    .setLabel(prompt ? 'Your answer' : 'Entry')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(MAX_ENTRY_LENGTH)
    .setPlaceholder(prompt ?? 'Line breaks are fine here. Use #tags to group entries.');
  return new ModalBuilder()
    .setCustomId(prompt ? `write:prompt:${promptIndex}` : 'write')
    .setTitle(prompt ? 'Answer a prompt' : 'New journal entry')
    .addComponents(new ActionRowBuilder().addComponents(input));
}

// ---- handlers ----------------------------------------------------------------

export async function handleButton(interaction, { journal }) {
  const { userId, today, timeZone } = who(interaction, journal);
  const [kind, a, b] = interaction.customId.split(':');

  switch (kind) {
    case 'undo': {
      const id = Number(a);
      const removed = journal.deleteEntry(userId, id);
      return interaction.update({ content: removed ? `↩️ Removed #${id}.` : `#${id} was already gone.`, components: [] });
    }
    case 'delete': {
      const id = Number(b);
      if (a !== 'yes') return interaction.update({ content: `Kept #${id}.`, components: [] });
      const removed = journal.deleteEntry(userId, id);
      return interaction.update({ content: removed ? `🗑️ Deleted #${id}.` : `#${id} was already gone.`, components: [] });
    }
    case 'day': {
      if (!isValidDay(a)) return interaction.reply({ content: "That day doesn't exist.", flags: EPHEMERAL });
      const day = a > today ? today : a;
      return interaction.update(dayView(journal, userId, day, today, timeZone));
    }
    case 'prompt': {
      const index = Number(b);
      if (!(index >= 0 && index < PROMPTS.length)) return interaction.reply({ content: 'That prompt has expired.', flags: EPHEMERAL });
      if (a === 'answer') return interaction.showModal(writeModal(index));
      if (a === 'next') return interaction.update(promptView(randomPrompt(index)));
      break;
    }
    case 'random':
      return interaction.update(randomView(journal, userId, today, timeZone));
  }
  return interaction.reply({ content: 'That button has expired.', flags: EPHEMERAL });
}

export async function handleModal(interaction, { journal }) {
  const { userId, today } = who(interaction, journal);
  const [kind, sub, index] = interaction.customId.split(':');
  if (kind !== 'write') return interaction.reply({ content: 'That form has expired.', flags: EPHEMERAL });

  const text = interaction.fields.getTextInputValue('text').trim();
  if (!text) return interaction.reply({ content: 'That entry is empty.', flags: EPHEMERAL });
  const prompt = sub === 'prompt' ? PROMPTS[Number(index)] : null;
  const content = prompt ? `> ${prompt}\n\n${text}` : text;

  const entry = journal.addEntry({ userId, content, day: today, source: prompt ? 'prompt' : 'modal' });
  return interaction.reply(savedReply(journal, entry, today));
}
