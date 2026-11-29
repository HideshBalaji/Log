import {
  ActionRowBuilder,
  ApplicationIntegrationType,
  AttachmentBuilder,
  type AutocompleteInteraction,
  ButtonBuilder,
  ButtonStyle,
  type ChatInputCommandInteraction,
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  type RESTPostAPIChatInputApplicationCommandsJSONBody,
  SlashCommandBuilder,
} from 'discord.js';
import { MAX_ENTRY_LENGTH, dayView, promptView, randomView, savedReply, writeModal } from './components.ts';
import { COLOR, MOODS, entriesEmbed, formatEntry, isMood, moodEmoji, toMarkdown } from './format.ts';
import { normalizeTag } from './journal.ts';
import { randomPrompt } from './prompts.ts';
import { recapEmbed } from './recap.ts';
import { DEFAULT_RECAP_TIME } from './reminders.ts';
import { allTimeZones, formatDay, isValidTimeZone, localTime, parseClock, parseDayInput } from './time.ts';
import type { Context } from './types.ts';
import { who } from './userContext.ts';

// Every command works in servers, in the bot's DMs, and (when user-installed) anywhere you are.
function command(name: string, description: string): SlashCommandBuilder {
  return new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)
    .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel);
}

const moodChoices = Object.entries(MOODS).map(([value, emoji]) => ({ name: `${emoji} ${value}`, value }));

const definitions = [
  command('jot', 'Write a quick journal entry')
    .addStringOption((o) =>
      o.setName('text').setDescription('What happened? Use #tags to group entries').setRequired(true).setMaxLength(MAX_ENTRY_LENGTH),
    )
    .addStringOption((o) => o.setName('mood').setDescription('How are you feeling?').addChoices(...moodChoices))
    .addStringOption((o) => o.setName('date').setDescription('Backdate it: yesterday, -2, or YYYY-MM-DD')),
  command('write', 'Write a longer entry in a pop-up, line breaks and all'),
  command('prompt', 'Get a question to write about'),
  command('day', 'Read the entries for a day').addStringOption((o) =>
    o.setName('date').setDescription('today (default), yesterday, -2, or YYYY-MM-DD'),
  ),
  command('recent', 'Show your latest entries').addIntegerOption((o) =>
    o.setName('count').setDescription('How many (default 10)').setMinValue(1).setMaxValue(25),
  ),
  command('random', 'Resurface a random past entry'),
  command('search', 'Search your journal by text or tag')
    .addStringOption((o) => o.setName('text').setDescription('Words to look for'))
    .addStringOption((o) => o.setName('tag').setDescription('Only entries with this #tag').setAutocomplete(true)),
  command('tags', 'List your #tags and how often you use them'),
  command('stats', 'Streaks, totals and moods'),
  command('recap', 'A summary of your week or month')
    .addIntegerOption((o) =>
      o
        .setName('period')
        .setDescription('How far back (default: week)')
        .addChoices({ name: 'week', value: 7 }, { name: 'month', value: 30 }),
    )
    .addBooleanOption((o) => o.setName('weekly-dm').setDescription('Also DM me a recap every Sunday evening')),
  command('onthisday', 'What you wrote on this date in earlier years'),
  command('edit', 'Rewrite an entry')
    .addIntegerOption((o) => o.setName('id').setDescription('Entry number, like 12 for #12').setRequired(true).setMinValue(1))
    .addStringOption((o) => o.setName('text').setDescription('The new text').setRequired(true).setMaxLength(MAX_ENTRY_LENGTH)),
  command('delete', 'Delete an entry').addIntegerOption((o) =>
    o.setName('id').setDescription('Entry number, like 12 for #12').setRequired(true).setMinValue(1),
  ),
  command('export', 'Download your whole journal as a Markdown file'),
  command('timezone', 'See or set your timezone').addStringOption((o) =>
    o.setName('zone').setDescription('For example Europe/London').setAutocomplete(true),
  ),
  command('reminder', 'Get a DM on days you have not written yet').addStringOption((o) =>
    o.setName('time').setDescription('Like 21:30 or 9pm, or "off"'),
  ),
  command('help', 'How to use this journal'),
];

export const commandData: RESTPostAPIChatInputApplicationCommandsJSONBody[] = definitions.map((d) => d.toJSON());

type CommandHandler = (interaction: ChatInputCommandInteraction, ctx: Context) => Promise<unknown>;
type AutocompleteHandler = (interaction: AutocompleteInteraction, ctx: Context) => Promise<unknown>;

function reply(interaction: ChatInputCommandInteraction, content: string) {
  return interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

const badDate = (input: string | null) => `I couldn't read "${input}" as a date. Try yesterday, -2, or 2026-11-28.`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---- handlers --------------------------------------------------------------

const handlers: Record<string, CommandHandler> = {
  async jot(interaction, { journal }) {
    const { userId, today } = who(interaction, journal);
    const content = interaction.options.getString('text', true).trim();
    const moodInput = interaction.options.getString('mood');
    const dateInput = interaction.options.getString('date');
    if (!content) return reply(interaction, 'That entry is empty.');

    const day = dateInput ? parseDayInput(dateInput, today) : today;
    if (!day) return reply(interaction, badDate(dateInput));
    if (day > today) return reply(interaction, "You can't journal the future (yet).");

    const mood = isMood(moodInput) ? moodInput : null;
    const entry = journal.addEntry({ userId, content, day, mood, source: 'command' });
    return interaction.reply(savedReply(journal, entry, today));
  },

  async write(interaction) {
    return interaction.showModal(writeModal());
  },

  async prompt(interaction) {
    return interaction.reply({ ...promptView(randomPrompt()), flags: MessageFlags.Ephemeral });
  },

  async day(interaction, { journal }) {
    const { userId, today, timeZone } = who(interaction, journal);
    const input = interaction.options.getString('date');
    const day = parseDayInput(input, today);
    if (!day) return reply(interaction, badDate(input));
    return interaction.reply({
      ...dayView(journal, userId, day > today ? today : day, today, timeZone),
      flags: MessageFlags.Ephemeral,
    });
  },

  async recent(interaction, { journal }) {
    const { userId, timeZone } = who(interaction, journal);
    const count = interaction.options.getInteger('count') ?? 10;
    const embed = entriesEmbed({
      title: 'Recent entries',
      entries: journal.recent(userId, count),
      timeZone,
      showDay: true,
      empty: 'No entries yet.',
    });
    return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },

  async random(interaction, { journal }) {
    const { userId, today, timeZone } = who(interaction, journal);
    return interaction.reply({ ...randomView(journal, userId, today, timeZone), flags: MessageFlags.Ephemeral });
  },

  async search(interaction, { journal }) {
    const { userId, timeZone } = who(interaction, journal);
    const text = (interaction.options.getString('text') ?? '').trim();
    const tag = normalizeTag(interaction.options.getString('tag'));
    if (!text && !tag) return reply(interaction, 'Give me some text, a tag, or both.');

    const { entries, total } = journal.search(userId, { query: text, tag });
    const label = [text && `"${text}"`, tag && `#${tag}`].filter(Boolean).join(' in ');
    const embed = entriesEmbed({
      title: `Search: ${label}`,
      entries,
      timeZone,
      showDay: true,
      empty: 'No matching entries.',
      hidden: total - entries.length,
      footer: `${total} match${total === 1 ? '' : 'es'}`,
    });
    return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },

  async tags(interaction, { journal }) {
    const { userId } = who(interaction, journal);
    const tags = journal.tags(userId);
    const description = tags.length
      ? tags.map(({ tag, count }) => `\`#${tag}\` · ${count}`).join('\n')
      : 'No tags yet. Add one to any entry, like `/jot text: long walk #health`.';
    const embed = new EmbedBuilder().setColor(COLOR).setTitle('Your tags').setDescription(description);
    return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },

  async stats(interaction, { journal }) {
    const { userId, today } = who(interaction, journal);
    const s = journal.stats(userId, today);
    if (!s.entries || !s.firstDay) return reply(interaction, 'No entries yet. Start with `/jot`.');

    const embed = new EmbedBuilder()
      .setColor(COLOR)
      .setTitle('Your journal')
      .addFields(
        { name: 'Current streak', value: `${plural(s.current, 'day')}${s.current ? ' 🔥' : ''}`, inline: true },
        { name: 'Longest streak', value: plural(s.longest, 'day'), inline: true },
        { name: 'Written today', value: journal.hasEntryOn(userId, today) ? 'Yes ✅' : 'Not yet', inline: true },
        { name: 'Entries', value: String(s.entries), inline: true },
        { name: 'Days written', value: String(s.days), inline: true },
        { name: 'Words', value: s.words.toLocaleString('en'), inline: true },
      )
      .setFooter({ text: `Since ${formatDay(s.firstDay)}` });
    if (s.moods.length) {
      embed.addFields({ name: 'Moods, last 30 days', value: s.moods.map((m) => `${moodEmoji(m.mood)} ${m.count}`).join('  ') });
    }
    if (s.topTags.length) {
      embed.addFields({ name: 'Top tags', value: s.topTags.map((t) => `#${t.tag} (${t.count})`).join(', ') });
    }
    return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },

  async recap(interaction, { journal }) {
    const { userId, today, user } = who(interaction, journal);
    const period = interaction.options.getInteger('period') ?? 7;
    const weekly = interaction.options.getBoolean('weekly-dm');
    let content = '';
    if (weekly !== null) {
      journal.setWeeklyRecap(userId, weekly);
      content = weekly
        ? `📬 I'll DM you a recap every Sunday at ${user.remind_at ?? DEFAULT_RECAP_TIME} (your time).`
        : '📭 Weekly recap DMs are off.';
    }
    return interaction.reply({ content, embeds: [recapEmbed(journal, userId, today, period)], flags: MessageFlags.Ephemeral });
  },

  async onthisday(interaction, { journal }) {
    const { userId, today, timeZone } = who(interaction, journal);
    const embed = entriesEmbed({
      title: `On this day · ${formatDay(today).replace(/^\w+, /, '').replace(/ \d{4}$/, '')}`,
      entries: journal.onThisDay(userId, today),
      timeZone,
      showDay: true,
      empty: 'Nothing from this date in earlier years. Try `/random` instead.',
    });
    return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },

  async edit(interaction, { journal }) {
    const { userId, timeZone } = who(interaction, journal);
    const id = interaction.options.getInteger('id', true);
    const content = interaction.options.getString('text', true).trim();
    if (!content) return reply(interaction, 'The new text is empty. Use `/delete` to remove an entry.');
    const entry = journal.editEntry(userId, id, content);
    if (!entry) return reply(interaction, `You have no entry #${id}.`);
    return reply(interaction, `✏️ Updated.\n\n${formatEntry(entry, timeZone, { showDay: true })}`);
  },

  async delete(interaction, { journal }) {
    const { userId, timeZone } = who(interaction, journal);
    const id = interaction.options.getInteger('id', true);
    const entry = journal.getEntry(userId, id);
    if (!entry) return reply(interaction, `You have no entry #${id}.`);

    const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`delete:yes:${id}`).setLabel('Delete').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`delete:no:${id}`).setLabel('Keep it').setStyle(ButtonStyle.Secondary),
    );
    const preview = formatEntry(entry, timeZone, { showDay: true });
    return interaction.reply({
      content: `Delete this entry? This can't be undone.\n\n${preview.slice(0, 1800)}`,
      components: [buttons],
      flags: MessageFlags.Ephemeral,
    });
  },

  async export(interaction, { journal }) {
    const { userId, timeZone, today } = who(interaction, journal);
    const entries = journal.allEntries(userId);
    if (!entries.length) return reply(interaction, 'Nothing to export yet.');
    const file = new AttachmentBuilder(Buffer.from(toMarkdown(entries, timeZone), 'utf8'), { name: `journal-${today}.md` });
    return interaction.reply({ content: `Here are all ${entries.length} entries.`, files: [file], flags: MessageFlags.Ephemeral });
  },

  async timezone(interaction, { journal }) {
    const { userId, timeZone } = who(interaction, journal);
    const zone = interaction.options.getString('zone')?.trim();
    if (!zone) {
      return reply(
        interaction,
        `Your timezone is **${timeZone}** (it's ${localTime(new Date(), timeZone)} there). Change it with \`/timezone zone:\`.`,
      );
    }
    const match = allTimeZones().find((z) => z.toLowerCase() === zone.toLowerCase()) ?? zone;
    if (!isValidTimeZone(match)) return reply(interaction, `"${zone}" isn't a timezone I know. Pick one from the list as you type.`);
    journal.setTimeZone(userId, match);
    return reply(
      interaction,
      `🕰️ Timezone set to **${match}**. It's ${localTime(new Date(), match)} there now. New entries are filed under your local day.`,
    );
  },

  async reminder(interaction, { journal }) {
    const { userId, user, timeZone, today, now } = who(interaction, journal);
    const input = interaction.options.getString('time')?.trim();
    if (!input) {
      return reply(
        interaction,
        user.remind_at
          ? `I'll DM you at **${user.remind_at}** (${timeZone}) on days you haven't written. Turn it off with \`/reminder time: off\`.`
          : 'Reminders are off. Turn them on with `/reminder time: 21:30`.',
      );
    }
    if (['off', 'none', 'stop', 'no'].includes(input.toLowerCase())) {
      journal.setReminder(userId, null);
      return reply(interaction, '🔕 Reminders are off.');
    }
    const at = parseClock(input);
    if (!at) return reply(interaction, `I couldn't read "${input}" as a time. Try 21:30 or 9pm.`);
    // If that time already passed today, start tomorrow rather than pinging right away.
    const skipDay = localTime(now, timeZone) >= at ? today : null;
    journal.setReminder(userId, at, { skipDay });
    return reply(
      interaction,
      `⏰ I'll DM you at **${at}** (${timeZone}) on days you haven't written yet, with a prompt in case you're stuck.` +
        (skipDay ? ' Starting tomorrow.' : '') +
        '\nIf the DM never arrives, make sure you share a server with me and allow DMs from it.',
    );
  },

  async help(interaction) {
    const embed = new EmbedBuilder()
      .setColor(COLOR)
      .setTitle('Your journal')
      .setDescription(
        [
          '**Write**',
          'Just **DM me**: every message is saved. Edit or delete the message and the entry follows.',
          '`/jot` a quick line, with optional mood and date · `/write` a longer entry with line breaks',
          '`/prompt` a question to write about. Add `#tags` anywhere to group entries.',
          '',
          '**Read**',
          '`/day` one day, with ◀ ▶ to step through · `/recent` latest · `/random` a past entry',
          '`/search` by text or tag · `/tags` · `/onthisday` earlier years',
          '`/stats` streaks and totals · `/recap` your week or month',
          '',
          '**Manage**',
          '`/edit` and `/delete` by entry number (#12) · `/export` download everything',
          '`/timezone` decides which day an entry belongs to · `/reminder` a nightly nudge',
          '',
          'Replies are only visible to you.',
        ].join('\n'),
      );
    return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },
};

const autocompleters: Record<string, AutocompleteHandler> = {
  async search(interaction, { journal }) {
    const typed = normalizeTag(interaction.options.getFocused());
    const tags = journal.tags(interaction.user.id, 200).filter(({ tag }) => tag.includes(typed));
    return interaction.respond(tags.slice(0, 25).map(({ tag, count }) => ({ name: `#${tag} (${count})`, value: tag })));
  },

  async timezone(interaction) {
    const typed = interaction.options.getFocused().toLowerCase().replaceAll(' ', '_');
    const zones = allTimeZones().filter((z) => z.toLowerCase().includes(typed));
    return interaction.respond(zones.slice(0, 25).map((z) => ({ name: z, value: z })));
  },
};

export async function handleCommand(interaction: ChatInputCommandInteraction, ctx: Context): Promise<unknown> {
  const handler = handlers[interaction.commandName];
  if (!handler) return reply(interaction, 'Unknown command. Try `/help`.');
  return handler(interaction, ctx);
}

export async function handleAutocomplete(interaction: AutocompleteInteraction, ctx: Context): Promise<unknown> {
  const handler = autocompleters[interaction.commandName];
  return handler ? handler(interaction, ctx) : interaction.respond([]);
}
