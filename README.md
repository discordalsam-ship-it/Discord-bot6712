# SHARKDEV Discord Dashboard

A Discord bot dashboard hosted on Cloudflare Workers.

## Features

- Connect up to **four Discord bot accounts**.
- Switch between connected bot accounts without signing out.
- Add a bot from inside the dashboard after signing in.
- Remove an account while keeping at least one sign-in account connected.
- Store bot tokens encrypted in Cloudflare D1.
- Load each selected bot's servers, channels, and recent messages.
- Send messages as the selected bot.
- Refresh the server list manually or automatically.
- Use a signed, HttpOnly session cookie; no separate dashboard password.

This is a bot dashboard, not a personal Discord account client. It cannot show your personal Discord inbox or servers where the selected bot has not been added.

## First-time sign-in and adding accounts

1. Sign in with the first bot token.
2. Open **BOT ACCOUNTS** in the right sidebar.
3. Click **+ Add bot account**.
4. Paste the next bot token.
5. Repeat until all four bot accounts are connected.
6. Use the account selector to switch between bots.

For safety, a new bot can only be added after the dashboard session has already been authenticated by one of its connected bot tokens. The first valid bot token creates the first account. Existing single-bot installations are migrated automatically from the old encrypted `settings` row into the new `bot_accounts` table.

## Cloudflare requirements

The Worker must have:

- D1 binding named `DB`, pointing to the database configured in `wrangler.toml`.
- Assets binding named `ASSETS`, serving the `public/` directory.
- Secret named `ENCRYPTION_KEY`: Base64 encoding of exactly 32 random bytes.

The current multi-account code creates the `bot_accounts` table automatically if it does not exist. The table is also included in `schema.sql` for fresh installations. Keep the existing D1 database and the existing `ENCRYPTION_KEY`; changing the key makes previously encrypted bot tokens unreadable.

The older Durable Object binding is retained in `wrangler.toml` for compatibility with the deployed Worker history, but the normal dashboard account switcher and server list use the REST API and do not require a separate Wispbyte bot process.

## Discord permissions

Each bot must be added to every server it should manage.

For reading messages, grant at least:

- View Channels
- Read Message History

For sending messages, also grant:

- Send Messages

Channel-specific permission overwrites can still deny access.

## Server list and API behavior

The Worker calls Discord's `GET /users/@me/guilds` endpoint using the selected bot token. The endpoint returns partial guild objects and documents a `shard` parameter for large bot-sharded apps. Discord also documents OAuth2 `guilds` scope requirements for OAuth2 user access tokens. The dashboard authenticates with bot tokens and only displays servers available to that bot. See the [Discord User Resource](https://discord.com/developers/docs/resources/user#get-current-user-guilds).

The bot must also have access to the channel to read or send messages. DMs are not the same as a personal Discord inbox.

## Repository layout

- `worker.js` — Cloudflare Worker API
- `public/index.html` — dashboard page
- `public/app.js` — dashboard behavior and four-account switcher
- `public/style.css` — dashboard styling
- `wrangler.toml` — Worker, Assets, D1, and existing Durable Object configuration
- `schema.sql` — D1 schema
- `tests/worker.test.js` — mocked Discord API integration tests

Root-level copies of the website files are kept in sync for convenience. Cloudflare serves the copies in `public/`.

## Validation

Run `npm test` to check JavaScript syntax and mocked Worker API integration tests. GitHub Actions also runs a Wrangler dry-run on pushes and pull requests.

## Security

Treat bot tokens and `ENCRYPTION_KEY` like passwords. Anyone with a bot token can act as that bot within its permissions. Keep this repository private and never paste tokens or Cloudflare secrets into chats, source files, screenshots, or commits.
