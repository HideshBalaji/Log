import type { Client, MessageCreateOptions } from 'discord.js';
import { promptRow } from './components.ts';
import type { Journal } from './journal.ts';
import { randomPrompt } from './prompts.ts';
import { recapEmbed } from './recap.ts';
import { localDay, localTime, weekday } from './time.ts';
import type { Clock, Day } from './types.ts';

export const DEFAULT_RECAP_TIME: Clock = '20:00';

export interface DueReminder {
  userId: string;
  today: Day;
  streak: number;
}

export interface DueRecap {
  userId: string;
  today: Day;
}

/** Work out who should get a reminder right now. Separate from sending so it can be tested without Discord. */
export function dueReminders(journal: Journal, now = new Date()): DueReminder[] {
  const due: DueReminder[] = [];
  for (const user of journal.usersWithReminders()) {
    if (!user.remind_at) continue;
    const today = localDay(now, user.timezone);
    if (user.last_reminded_day === today) continue;
    if (localTime(now, user.timezone) < user.remind_at) continue;
    journal.markReminded(user.user_id, today);
    if (journal.hasEntryOn(user.user_id, today)) continue;
    due.push({ userId: user.user_id, today, streak: journal.streaks(user.user_id, today).current });
  }
  return due;
}

/** Who should get their weekly recap now: Sunday, at their reminder time (or 20:00), once per Sunday. */
export function dueRecaps(journal: Journal, now = new Date()): DueRecap[] {
  const due: DueRecap[] = [];
  for (const user of journal.usersWithWeeklyRecap()) {
    const today = localDay(now, user.timezone);
    if (weekday(today) !== 0 || user.last_recap_day === today) continue;
    if (localTime(now, user.timezone) < (user.remind_at ?? DEFAULT_RECAP_TIME)) continue;
    journal.markRecapped(user.user_id, today);
    due.push({ userId: user.user_id, today });
  }
  return due;
}

export function reminderText(streak: number, prompt: string): string {
  const nudge = streak > 0 ? `Your ${streak}-day streak ends tonight unless you write something.` : "You haven't written anything today.";
  return `🌙 ${nudge}\nReply here with a line or two, or try this:\n\n**${prompt}**`;
}

async function dm(client: Client, userId: string, payload: MessageCreateOptions): Promise<void> {
  try {
    const user = await client.users.fetch(userId);
    await user.send(payload);
  } catch (err) {
    console.warn(`Couldn't DM ${userId}: ${err instanceof Error ? err.message : err}`);
  }
}

/** Check once a minute for reminders and weekly recaps that are due, and DM them. */
export function startReminders(client: Client, journal: Journal, intervalMs = 60_000): NodeJS.Timeout {
  const tick = async () => {
    let reminders: DueReminder[];
    let recaps: DueRecap[];
    try {
      reminders = dueReminders(journal);
      recaps = dueRecaps(journal);
    } catch (err) {
      console.error('Reminder check failed:', err);
      return;
    }
    for (const { userId, streak } of reminders) {
      const prompt = randomPrompt();
      await dm(client, userId, { content: reminderText(streak, prompt.text), components: [promptRow(prompt.index)] });
    }
    for (const { userId, today } of recaps) {
      await dm(client, userId, { content: '📬 Your weekly recap', embeds: [recapEmbed(journal, userId, today, 7)] });
    }
  };
  void tick();
  return setInterval(() => void tick(), intervalMs);
}
