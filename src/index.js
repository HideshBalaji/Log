import { Client, Events, GatewayIntentBits, MessageFlags, Partials } from 'discord.js';
import { handleAutocomplete, handleCommand } from './commands.js';
import { handleButton, handleModal } from './components.js';
import { isAllowed, loadConfig } from './config.js';
import { Journal } from './journal.js';
import { startReminders } from './reminders.js';
import { localDay } from './time.js';

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
const journal = new Journal(config.databasePath, { defaultTimeZone: config.defaultTimeZone });
const ctx = { journal, config };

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

let reminderTimer;

client.once(Events.ClientReady, (c) => {
  console.log(`Logged in as ${c.user.tag}. Journal at ${config.databasePath}.`);
  if (config.allowedUsers.size === 0) {
    console.warn('ALLOWED_USER_IDS is empty, so anyone who can reach this bot can use it.');
  }
  reminderTimer = startReminders(client, journal);
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isAutocomplete()) {
      if (!isAllowed(config, interaction.user.id)) return interaction.respond([]);
      return await handleAutocomplete(interaction, ctx);
    }
    if (!interaction.isRepliable()) return;
    if (!isAllowed(config, interaction.user.id)) {
      return interaction.reply({ content: 'This is a private journal.', flags: MessageFlags.Ephemeral });
    }
    if (interaction.isChatInputCommand()) return await handleCommand(interaction, ctx);
    if (interaction.isButton()) return await handleButton(interaction, ctx);
    if (interaction.isModalSubmit()) return await handleModal(interaction, ctx);
  } catch (err) {
    console.error(`Interaction ${interaction.commandName ?? interaction.customId ?? '?'} failed:`, err);
    if (!interaction.isRepliable()) return;
    const payload = { content: 'Something went wrong saving or reading that. Check the bot logs.', flags: MessageFlags.Ephemeral };
    await (interaction.replied || interaction.deferred ? interaction.followUp(payload) : interaction.reply(payload)).catch(() => {});
  }
});

function isJournalMessage(message) {
  return !message.guildId || (config.journalChannelId && message.channelId === config.journalChannelId);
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
client.on(Events.MessageUpdate, async (_old, message) => {
  try {
    const entry = journal.entryByMessage(message.id);
    if (!entry) return;
    if (message.partial) message = await message.fetch();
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

function shutdown(signal) {
  console.log(`${signal} received, shutting down.`);
  clearInterval(reminderTimer);
  client.destroy().finally(() => {
    journal.close();
    process.exit(0);
  });
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

client.login(config.token);
