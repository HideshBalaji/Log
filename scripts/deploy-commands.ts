// Registers the slash commands with Discord. Run it once, and again whenever commands change.
import { REST, Routes } from 'discord.js';
import { commandData } from '../src/commands.ts';

const { DISCORD_TOKEN, DISCORD_CLIENT_ID, GUILD_ID } = process.env;
if (!DISCORD_TOKEN || !DISCORD_CLIENT_ID) {
  console.error('Set DISCORD_TOKEN and DISCORD_CLIENT_ID in .env first.');
  process.exit(1);
}

const rest = new REST().setToken(DISCORD_TOKEN);
const route = GUILD_ID
  ? Routes.applicationGuildCommands(DISCORD_CLIENT_ID, GUILD_ID)
  : Routes.applicationCommands(DISCORD_CLIENT_ID);

try {
  const result = (await rest.put(route, { body: commandData })) as unknown[];
  console.log(
    GUILD_ID
      ? `Registered ${result.length} commands in server ${GUILD_ID}. They're available now.`
      : `Registered ${result.length} global commands. They can take a few minutes to show up.`,
  );
} catch (err) {
  console.error('Registering commands failed:', err);
  process.exit(1);
}
