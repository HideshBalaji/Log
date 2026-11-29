// Buttons and pop-up forms (modals), and what happens when they're used.
import {
  ActionRowBuilder,
  ButtonBuilder,
  type ButtonInteraction,
  ButtonStyle,
  EmbedBuilder,
  type InteractionReplyOptions,
  MessageFlags,
  ModalBuilder,
  type ModalSubmitInteraction,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { COLOR, entriesEmbed, formatEntry } from './format.ts';
import type { Journal } from './journal.ts';
import { type Prompt, promptAt, randomPrompt } from './prompts.ts';
import { formatDay, isValidDay, shiftDay } from './time.ts';
import type { Context, Day, Entry } from './types.ts';
import { who } from './userContext.ts';

export const MAX_ENTRY_LENGTH = 4000;

/** A message body that can be sent as a reply or used to update an existing message. */
export interface View {
  content?: string;
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
}

const button = (customId: string, label: string, style = ButtonStyle.Secondary) =>
  new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style);

const row = (...buttons: ButtonBuilder[]) => new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons);

// ---- building blocks -------------------------------------------------------

export function undoRow(entryId: number): ActionRowBuilder<ButtonBuilder> {
  return row(button(`undo:${entryId}`, 'Undo'));
}

export function streakNote(current: number): string {
  return current > 1 ? ` 🔥 ${current}-day streak.` : '';
}

/** The reply after saving: where it went, the streak, and an Undo button. */
export function savedReply(journal: Journal, entry: Entry, today: Day): InteractionReplyOptions {
  const { current } = journal.streaks(entry.user_id, today);
  const where = entry.day === today ? 'today' : formatDay(entry.day);
  return {
    content: `📝 Saved **#${entry.id}** for ${where}.${streakNote(current)}`,
    components: [undoRow(entry.id)],
    flags: MessageFlags.Ephemeral,
  };
}

/** One day's entries with ◀ ▶ buttons to step through days. */
export function dayView(journal: Journal, userId: string, day: Day, today: Day, timeZone: string): View {
  const embed = entriesEmbed({
    title: formatDay(day),
    entries: journal.entriesForDay(userId, day),
    timeZone,
    empty: day === today ? 'Nothing yet today. `/jot` something, or just DM me.' : 'No entries that day.',
  });
  const nav = row(
    button(`day:${shiftDay(day, -1)}`, '◀ Previous'),
    button(`day:${today}`, 'Today').setDisabled(day === today),
    button(`day:${shiftDay(day, 1)}`, 'Next ▶').setDisabled(day >= today),
  );
  return { embeds: [embed], components: [nav] };
}

export function promptRow(index: number): ActionRowBuilder<ButtonBuilder> {
  return row(button(`prompt:answer:${index}`, 'Answer', ButtonStyle.Primary), button(`prompt:next:${index}`, 'Another prompt'));
}

export function promptView(prompt: Prompt): View {
  const embed = new EmbedBuilder().setColor(COLOR).setTitle('✍️ Prompt').setDescription(`**${prompt.text}**`);
  return { embeds: [embed], components: [promptRow(prompt.index)] };
}

export function randomView(journal: Journal, userId: string, today: Day, timeZone: string): View {
  const entry = journal.randomEntry(userId, today);
  if (!entry) return { content: 'No past entries yet. Come back tomorrow.', embeds: [], components: [] };
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(`🎲 From ${formatDay(entry.day)}`)
    .setDescription(formatEntry(entry, timeZone).slice(0, 4000));
  return { content: '', embeds: [embed], components: [row(button('random', 'Another'), button(`day:${entry.day}`, 'Read that day'))] };
}

/** A pop-up form with a big text box, for long or multi-line entries and prompt answers. */
export function writeModal(prompt: Prompt | null = null): ModalBuilder {
  const input = new TextInputBuilder()
    .setCustomId('text')
    .setLabel(prompt ? 'Your answer' : 'Entry')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(MAX_ENTRY_LENGTH)
    .setPlaceholder(prompt?.text ?? 'Line breaks are fine here. Use #tags to group entries.');
  return new ModalBuilder()
    .setCustomId(prompt ? `write:prompt:${prompt.index}` : 'write')
    .setTitle(prompt ? 'Answer a prompt' : 'New journal entry')
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));
}

// ---- handlers ----------------------------------------------------------------

const ephemeral = (content: string): InteractionReplyOptions => ({ content, flags: MessageFlags.Ephemeral });

export async function handleButton(interaction: ButtonInteraction, { journal }: Context): Promise<unknown> {
  const { userId, today, timeZone } = who(interaction, journal);
  const [kind, a = '', b = ''] = interaction.customId.split(':');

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
      if (!isValidDay(a)) return interaction.reply(ephemeral("That day doesn't exist."));
      return interaction.update(dayView(journal, userId, a > today ? today : a, today, timeZone));
    }
    case 'prompt': {
      const prompt = promptAt(Number(b));
      if (!prompt) return interaction.reply(ephemeral('That prompt has expired.'));
      if (a === 'answer') return interaction.showModal(writeModal(prompt));
      if (a === 'next') return interaction.update(promptView(randomPrompt(prompt.index)));
      break;
    }
    case 'random':
      return interaction.update(randomView(journal, userId, today, timeZone));
  }
  return interaction.reply(ephemeral('That button has expired.'));
}

export async function handleModal(interaction: ModalSubmitInteraction, { journal }: Context): Promise<unknown> {
  const { userId, today } = who(interaction, journal);
  const [kind, sub, index] = interaction.customId.split(':');
  if (kind !== 'write') return interaction.reply(ephemeral('That form has expired.'));

  const text = interaction.fields.getTextInputValue('text').trim();
  if (!text) return interaction.reply(ephemeral('That entry is empty.'));
  const prompt = sub === 'prompt' ? promptAt(Number(index)) : null;
  const content = prompt ? `> ${prompt.text}\n\n${text}` : text;

  const entry = journal.addEntry({ userId, content, day: today, source: prompt ? 'prompt' : 'modal' });
  return interaction.reply(savedReply(journal, entry, today));
}
