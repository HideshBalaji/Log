import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { isValidTimeZone } from './time.js';

function list(value) {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function loadConfig(env = process.env) {
  const missing = ['DISCORD_TOKEN', 'DISCORD_CLIENT_ID'].filter((key) => !env[key]);
  if (missing.length) {
    throw new Error(`Missing ${missing.join(' and ')}. Copy .env.example to .env and fill it in.`);
  }

  const defaultTimeZone = env.DEFAULT_TIMEZONE || 'UTC';
  if (!isValidTimeZone(defaultTimeZone)) {
    throw new Error(`DEFAULT_TIMEZONE "${defaultTimeZone}" is not a valid IANA timezone (try Europe/London).`);
  }

  const databasePath = env.DATABASE_PATH || 'data/journal.db';
  if (databasePath !== ':memory:') mkdirSync(dirname(databasePath), { recursive: true });

  return {
    token: env.DISCORD_TOKEN,
    clientId: env.DISCORD_CLIENT_ID,
    guildId: env.GUILD_ID || null,
    allowedUsers: new Set(list(env.ALLOWED_USER_IDS)),
    journalChannelId: env.JOURNAL_CHANNEL_ID || null,
    defaultTimeZone,
    databasePath,
  };
}

export function isAllowed(config, userId) {
  return config.allowedUsers.size === 0 || config.allowedUsers.has(userId);
}
