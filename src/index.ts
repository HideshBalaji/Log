import {
  Client,
  Events,
  GatewayIntentBits,
  type Interaction,
  type InteractionReplyOptions,
  type Message,
  MessageFlags,
  type OmitPartialGroupDMChannel,
  Partials,
  type PartialMessage,
} from 'discord.js';
import { handleAutocomplete, handleCommand } from './commands.ts';
import { handleButton, handleModal } from './components.ts';
import { isAllowed, loadConfig } from './config.ts';
import { Journal } from './journal.ts';
import { startReminders } from './reminders.ts';
import { localDay } from './time.ts';
import type { Config, Context } from './types.ts';

let config: Config;
try {
  config = loadConfig();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
const journal = new Journal(config.databasePath, { defaultTimeZone: config.defaultTimeZone });
const ctx: Context = { journal, config };

const intents = [GatewayIntentBits.Guilds, GatewayIntentBits.DirectMessages];
if (config.journalChannelId) {
  // Reading ordinary server messages needs the privileged Message Content intent. DMs don't.
  intents.push(GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent);
}

const client = new Client({
  intents,
  // DM channels and older messages aren't cached. Without these partials, DMs and
  // edits/deletes of messages sent before the bot started would be dropped.
  partials: [Partials.Channel, Partials.Message],
});

let reminderTimer: NodeJS.Timeout | undefined;

client.once(Events.ClientReady, (c) => {
  console.log(`Logged in as ${c.user.tag}. Journal at ${config.databasePath}.`);
  if (config.allowedUsers.size === 0) {
    console.warn('ALLOWED_USER_IDS is empty, so anyone who can reach this bot can use it.');
  }
  reminderTimer = startReminders(client, journal);
});

function describe(interaction: Interaction): string {
  if ('commandName' in interaction) return `/${interaction.commandName}`;
  if ('customId' in interaction) return interaction.customId;
  return 'interaction';
}

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isAutocomplete()) {
      if (!isAllowed(config, interaction.user.id)) return void (await interaction.respond([]));
      return void (await handleAutocomplete(interaction, ctx));
    }
    if (!interaction.isRepliable()) return;
    if (!isAllowed(config, interaction.user.id)) {
      return void (await interaction.reply({ content: 'This is a private journal.', flags: MessageFlags.Ephemeral }));
    }
    if (interaction.isChatInputCommand()) await handleCommand(interaction, ctx);
    else if (interaction.isButton()) await handleButton(interaction, ctx);
    else if (interaction.isModalSubmit()) await handleModal(interaction, ctx);
  } catch (err) {
    console.error(`Interaction ${describe(interaction)} failed:`, err);
    if (!interaction.isRepliable()) return;
    const payload: InteractionReplyOptions = {
      content: 'Something went wrong saving or reading that. Check the bot logs.',
      flags: MessageFlags.Ephemeral,
    };
    await (interaction.replied || interaction.deferred ? interaction.followUp(payload) : interaction.reply(payload)).catch(() => {});
  }
});

type AnyMessage = OmitPartialGroupDMChannel<Message | PartialMessage>;

function isJournalMessage(message: AnyMessage): boolean {
  return !message.guildId || (config.journalChannelId !== null && message.channelId === config.journalChannelId);
}

// Anything you DM the bot (or post in JOURNAL_CHANNEL_ID) becomes an entry.
client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot || message.system) return;
  if (!isJournalMessage(message)) return;
  if (!isAllowed(config, message.author.id)) return;

  const content = message.content.trim();
  try {
    if (!content) {
      if (message.attachments.size) await message.reply('I can only save text for now. Add a caption to your next one.');
      return;
    }
    const { timezone } = journal.getUser(message.author.id);
    journal.addEntry({
      userId: message.author.id,
      content,
      day: localDay(message.createdAt, timezone),
      source: message.guildId ? 'channel' : 'dm',
      createdAt: message.createdAt,
      messageId: message.id,
    });
    await message.react('📝');
  } catch (err) {
    console.error('Saving a message failed:', err);
    await message.react('⚠️').catch(() => {});
  }
});

// Editing a saved message updates its entry.
client.on(Events.MessageUpdate, async (_old, updated) => {
  try {
    const entry = journal.entryByMessage(updated.id);
    if (!entry) return;
    const message = updated.partial ? await updated.fetch() : updated;
    if (message.author.id !== entry.user_id) return;
    const content = message.content.trim();
    // Discord also fires updates when link previews load; only act on real text changes.
    if (!content || content === entry.content) return;
    journal.editEntry(entry.user_id, entry.id, content);
  } catch (err) {
    console.error('Syncing an edited message failed:', err);
  }
});

// Deleting a saved message deletes its entry, which doubles as "undo" for a DM sent by mistake.
client.on(Events.MessageDelete, (message) => {
  try {
    journal.deleteByMessage(message.id);
  } catch (err) {
    console.error('Syncing a deleted message failed:', err);
  }
});

client.on(Events.MessageBulkDelete, (messages) => {
  try {
    for (const id of messages.keys()) journal.deleteByMessage(id);
  } catch (err) {
    console.error('Syncing deleted messages failed:', err);
  }
});

function shutdown(signal: string): void {
  console.log(`${signal} received, shutting down.`);
  clearInterval(reminderTimer);
  void client.destroy().finally(() => {
    journal.close();
    process.exit(0);
  });
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

void client.login(config.token);
