# discord-notes

Basically a digital journal, but as a bot on Discord.

DM the bot whenever something happens, or use `/jot`. Entries are filed under the day they belong to in **your** timezone, grouped with `#tags`, and searchable later. A nightly reminder keeps your streak going. Every reply is ephemeral, so only you see your entries.

## What it does

**Write**

| Command | What it does |
| --- | --- |
| *DM the bot* | Any message you send it becomes an entry (it reacts 📝). Edit the message and the entry updates; delete it and the entry goes too |
| `/jot text [mood] [date]` | A quick entry. Mood is one of 😄 🙂 😐 🙁 😞. `date` backdates it: `yesterday`, `-2`, `2026-11-28`. The reply has an **Undo** button |
| `/write` | Opens a pop-up with a big text box, for longer entries with line breaks |
| `/prompt` | A question to write about, with **Answer** (opens the pop-up) and **Another prompt** buttons |

**Read**

| Command | What it does |
| --- | --- |
| `/day [date]` | One day, today by default, with ◀ **Previous** / **Today** / **Next** ▶ buttons |
| `/recent [count]` | Your latest entries |
| `/random` | A random past entry, with **Another** and **Read that day** buttons |
| `/search [text] [tag]` | Find entries by words, a `#tag`, or both (tags autocomplete) |
| `/tags` | Every tag and how often you've used it |
| `/stats` | Current and longest streak, totals, word count, moods over the last 30 days, top tags |
| `/recap [period] [weekly-dm]` | Your week or month: days written, words, moods, top tags and the longest entry as a highlight. `weekly-dm: True` also DMs you one every Sunday evening |
| `/onthisday` | What you wrote on this date in earlier years |

**Manage**

| Command | What it does |
| --- | --- |
| `/edit id text` | Rewrite entry `#id` |
| `/delete id` | Delete entry `#id`, after a confirm button |
| `/export` | Download everything as a Markdown file |
| `/timezone [zone]` | See or set your timezone (autocompletes, e.g. `Europe/London`) |
| `/reminder [time]` | A DM at that time (`21:30`, `9pm`) on days you haven't written, with a writing prompt you can answer straight from the DM. `off` turns it off |
| `/help` | The short version of these tables |

The Sunday recap arrives at your `/reminder` time, or 20:00 if you haven't set one.

Optionally, set `JOURNAL_CHANNEL_ID` and everything posted in that channel is saved too, which is handy for a private `#journal` channel in your own server.

## Setup

You need **Node.js 22.18 or newer**, which can run TypeScript directly. Storage is Node's built-in SQLite, so there's nothing native to compile.

### 1. Create the Discord app

1. Go to the [Discord Developer Portal](https://discord.com/developers/applications) and click **New Application**.
2. **General Information**: copy the **Application ID**.
3. **Bot**: click **Reset Token** and copy the token. Keep it secret.
4. Only if you'll use `JOURNAL_CHANNEL_ID`: on the **Bot** page, turn on **Message Content Intent**. DMs work without it.
5. **Installation**: tick both **User Install** and **Guild Install**. Under Guild Install's default settings add the `bot` and `applications.commands` scopes. Copy the install link.

### 2. Configure and run

```sh
git clone https://github.com/HideshBalaji/discord-notes.git
cd discord-notes
npm install
cp .env.example .env    # then fill in DISCORD_TOKEN and DISCORD_CLIENT_ID
npm run deploy-commands # register the slash commands (rerun when commands change)
npm start
```

Set `ALLOWED_USER_IDS` to your own Discord user ID so nobody else can use your bot. To find it, turn on **Developer Mode** in Discord (Settings, Advanced), then right-click your name and pick **Copy User ID**.

### 3. Add it to Discord

Open the install link from step 1.5:

- **Add to My Apps** (user install) makes the commands available everywhere you are on Discord.
- **Add to Server** puts the bot in a server. Do this for at least one private server, because Discord only lets a bot DM you (for reminders, and for the DM-to-save feature) if you share a server with it.

Then DM the bot, or try `/jot text: first entry #hello`.

Global commands can take a few minutes to appear. For instant updates while developing, set `GUILD_ID` to your server's ID before `npm run deploy-commands`. Guild commands only show up in that server, though, not in DMs or as a user app.

## Configuration

All settings live in `.env` (see [.env.example](.env.example)).

| Variable | Required | Meaning |
| --- | --- | --- |
| `DISCORD_TOKEN` | yes | Bot token |
| `DISCORD_CLIENT_ID` | yes | Application ID |
| `GUILD_ID` | no | Register commands to one server instead of globally |
| `ALLOWED_USER_IDS` | no | Comma-separated user IDs allowed to use the bot. Blank means anyone |
| `JOURNAL_CHANNEL_ID` | no | Save every message in this channel as an entry. Needs the Message Content intent |
| `DEFAULT_TIMEZONE` | no | Timezone for new users, default `UTC`. Each user can change theirs with `/timezone` |
| `DATABASE_PATH` | no | SQLite file, default `data/journal.db` |

## Hosting

The bot needs a process that stays running: a small VPS, a Raspberry Pi, Railway or Fly.io all work. Keep `DATABASE_PATH` on persistent storage (a mounted volume on Railway or Fly) or entries vanish on redeploy. Back up by copying the `.db` file, or have each user run `/export`.

## Development

The bot is written in TypeScript. Node runs the `.ts` files directly by stripping the types, so there's no build step: `npm start` runs `src/index.ts` as-is. TypeScript (`tsc`) is only used to check the types.

```sh
npm run dev        # restarts on file changes
npm run typecheck  # tsc, no output files
npm test           # node:test, no Discord connection needed
npm run check      # both
```

Because Node strips types instead of compiling them, the code sticks to TypeScript syntax that can simply be erased (`erasableSyntaxOnly` in `tsconfig.json`). That means no `enum`, `namespace` or constructor parameter properties. Use `as const` objects and ordinary fields instead. Imports between files use the `.ts` extension, and type-only imports use `import type`.

```
src/
  index.ts        Discord client: events, DM capture, access control
  commands.ts     slash command definitions and handlers
  components.ts   buttons and pop-ups (undo, day navigation, prompts, /write)
  journal.ts      SQLite storage, tags, search, streaks, stats, schema upgrades
  recap.ts        weekly and monthly summaries
  prompts.ts      writing prompts
  reminders.ts    the once-a-minute check for reminders and Sunday recaps
  format.ts       embeds, moods and Markdown export
  time.ts         timezone-aware days and date/time parsing
  config.ts       reads .env
  userContext.ts  who is asking and what "today" is for them
  types.ts        shared types: Entry, UserSettings, Config, ...
scripts/
  deploy-commands.ts
test/
```

## Notes

- Older databases upgrade themselves on startup. Entries saved by DM before the upgrade don't remember which message they came from, so editing or deleting those old DMs won't change them. Use `/edit` or `/delete` for those.
- Only text is saved. Discord's attachment links expire, so images and files aren't stored.
- Entry numbers (`#12`) are shared across all users of one bot, so yours may skip numbers if others use it too.
- Node prints an "SQLite is experimental" warning. The npm scripts hide it.
