import type { Journal } from './journal.ts';
import { localDay } from './time.ts';
import type { Day, UserSettings } from './types.ts';

export interface Who {
  userId: string;
  user: UserSettings;
  timeZone: string;
  today: Day;
  now: Date;
}

/** Who is asking, their timezone, and what "today" is for them. */
export function who(interaction: { user: { id: string } }, journal: Journal): Who {
  const userId = interaction.user.id;
  const user = journal.getUser(userId);
  const now = new Date();
  return { userId, user, timeZone: user.timezone, today: localDay(now, user.timezone), now };
}
