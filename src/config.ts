import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { isValidTimeZone } from './time.ts';
import type { Config } from './types.ts';

function list(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const { DISCORD_TOKEN: token, DISCORD_CLIENT_ID: clientId } = env;
  if (!token || !clientId) {
    const missing = [!token && 'DISCORD_TOKEN', !clientId && 'DISCORD_CLIENT_ID'].filter(Boolean);
    throw new Error(`Missing ${missing.join(' and ')}. Copy .env.example to .env and fill it in.`);
  }

  const defaultTimeZone = env.DEFAULT_TIMEZONE || 'UTC';
  if (!isValidTimeZone(defaultTimeZone)) {
    throw new Error(`DEFAULT_TIMEZONE "${defaultTimeZone}" is not a valid IANA timezone (try Europe/London).`);
  }

  const databasePath = env.DATABASE_PATH || 'data/journal.db';
  if (databasePath !== ':memory:') mkdirSync(dirname(databasePath), { recursive: true });

  return {
    token,
    clientId,
    guildId: env.GUILD_ID || null,
    allowedUsers: new Set(list(env.ALLOWED_USER_IDS)),
    journalChannelId: env.JOURNAL_CHANNEL_ID || null,
    defaultTimeZone,
    databasePath,
  };
}

export function isAllowed(config: Config, userId: string): boolean {
  return config.allowedUsers.size === 0 || config.allowedUsers.has(userId);
}
