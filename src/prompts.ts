// Writing prompts for days when a blank page is too blank. Each must fit in 100 characters
// (it's shown as a text-box placeholder in Discord).
export const PROMPTS: readonly string[] = [
  'What was the best part of today?',
  'What drained your energy today, and what gave it back?',
  'What is one thing you would do differently if you had today again?',
  'Who did you talk to today, and how did it go?',
  'What are three things you are grateful for right now?',
  'What is on your mind that you have not said out loud?',
  'What did you learn today, big or small?',
  'What made you laugh recently?',
  'What are you looking forward to this week?',
  'What is something you are avoiding? Why?',
  'Describe where you are right now in a few sentences.',
  'What would make tomorrow a good day?',
  'What is a small win from today worth remembering?',
  'How did your body feel today? Sleep, food, movement?',
  'What is something you changed your mind about lately?',
  'Write about a moment today you want to remember in a year.',
  'What is stressing you out, and what part of it can you control?',
  'What did you spend most of your time on today? Was it worth it?',
  'Who do you miss right now?',
  'What is a decision you are trying to make?',
  'What would you tell yourself from a week ago?',
  'What are you proud of this week?',
  'What is one habit you want to start, and one you want to drop?',
  'What surprised you today?',
  'What did you read, watch or listen to that stuck with you?',
  'Describe your mood today using the weather.',
  'What is something kind someone did for you recently?',
  'What is something kind you did for someone else?',
  'If today had a title, what would it be?',
  'What is a question you keep coming back to?',
  'What does a perfect ordinary day look like for you?',
  'What are you working on, and how is it really going?',
  'What did you let go of today?',
  'What is one thing you want to remember about this month?',
  'Where did you feel most like yourself today?',
  'What is something you are curious about right now?',
  'What boundaries did you hold or wish you had held today?',
  'What are you worried about that probably will not happen?',
  'What is a place you want to go, and why?',
  'What is a small thing that went right today?',
];

export interface Prompt {
  index: number;
  text: string;
}

export function promptAt(index: number): Prompt | null {
  const text = Number.isInteger(index) ? PROMPTS[index] : undefined;
  return text === undefined ? null : { index, text };
}

/** A random prompt, avoiding `exceptIndex` so "Another" always changes it. */
export function randomPrompt(exceptIndex = -1, random: () => number = Math.random): Prompt {
  let index = Math.floor(random() * PROMPTS.length);
  if (index === exceptIndex) index = (index + 1) % PROMPTS.length;
  return promptAt(index)!;
}
