# SHARKDEV Discord Dashboard

A Discord bot dashboard hosted on Cloudflare Workers.

## What it does

- Connects using a Discord **bot token** (no separate dashboard password).
- Loads the servers that the connected bot has joined.
- Loads text, announcement, forum, and thread channels in a selected server.
- Reads the latest messages the bot is allowed to access.
- Sends messages as the connected bot.
- Stores the bot token encrypted in Cloudflare D1.
- Uses a signed, HttpOnly session cookie after login.

This is a bot dashboard, not a personal Discord account client. It cannot show your personal Discord inbox or servers where the bot has not been added.

## Cloudflare requirements

The Worker must have:

- D1 binding named `DB`, pointing to the database configured in `wrangler.toml`.
- Assets binding named `ASSETS`, serving the `public/` directory.
- Secret named `ENCRYPTION_KEY`: Base64 encoding of exactly 32 random bytes.

The separate `DASHBOARD_PASSWORD` and `BRIDGE_SECRET` are not used by the current direct-REST server-list flow. Do not put secrets in this repository.

The existing Durable Object binding is retained in `wrangler.toml` for deployment-history compatibility, but the current dashboard does not need to start a Gateway connection or a separately hosted bridge to load servers.

## Discord permissions

The bot must be added to each server you want to manage.

For reading messages, give the bot at least:

- View Channels
- Read Message History

For sending messages, also give it:

- Send Messages

Channel-specific permission overwrites can still deny access even when the bot has server-level permissions. Discord API errors are shown in the dashboard when access is denied.

## How the server list works

The Worker calls Discord's `GET /users/@me/guilds` endpoint using the bot token and returns the servers for that bot. It does not depend on a Wispbyte process, `bridge.py`, or a manually populated D1 guild cache. Discord documents the current-user guild list and its pagination parameters in the User Resource reference.

## Repository layout

- `worker.js` — Cloudflare Worker API
- `public/index.html` — dashboard page
- `public/app.js` — dashboard behavior
- `public/style.css` — dashboard styling
- `wrangler.toml` — Cloudflare Worker, Assets, D1, and existing Durable Object configuration
- `schema.sql` — D1 schema

Root-level copies of the website files are kept in sync for convenience. Cloudflare serves the copies in `public/`.

## Validation

Run `npm test` to check JavaScript syntax. A GitHub Actions workflow runs the same checks and a Wrangler dry-run on pushes and pull requests.

## Security

Treat your bot token and `ENCRYPTION_KEY` like passwords. Anyone with the bot token can act as the bot within its permissions. Keep this repository private and never paste tokens or Cloudflare secrets into chats, source files, screenshots, or commits.
