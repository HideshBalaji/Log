import { localDay } from './time.js';

/** Who is asking, their timezone, and what "today" is for them. */
export function who(interaction, journal) {
  const userId = interaction.user.id;
  const user = journal.getUser(userId);
  const now = new Date();
  return { userId, user, timeZone: user.timezone, today: localDay(now, user.timezone), now };
}
