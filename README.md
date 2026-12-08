# SHARKDEV Discord Dashboard

A Cloudflare Worker dashboard that connects to a Discord bot using its bot token. It uses Cloudflare D1 to store the encrypted token and server metadata.

## Important security notes

- This version has no separate dashboard password. The first valid bot token establishes the connection; the Worker then uses a secure, HttpOnly session cookie.
- Anyone who obtains the bot token can control the bot. Never commit bot tokens, `bridge-setup.txt`, encryption keys, or bridge secrets to GitHub.
- Keep this GitHub repository **Private**.
- This is a bot dashboard, not a personal Discord account client. It cannot show your personal inbox or servers where the bot is not installed.

## Project contents

- `worker.js` — API and Cloudflare Worker backend
- `public/` — website HTML, CSS, and JavaScript
- `wrangler.toml` — Worker, Assets, and D1 configuration
- `schema.sql` — D1 database schema
- `bridge.py` — optional sync bridge for an existing discord.py bot
- `scripts/setup.mjs` — optional command-line setup helper

## Deploying with Cloudflare + GitHub

1. Create a **Private** GitHub repository.
2. Upload the contents of this folder to the repository root (not the enclosing folder).
3. In Cloudflare, connect the repository to a Worker deployment and use `wrangler.toml` as the configuration.
4. Add Worker secrets `ENCRYPTION_KEY` and `BRIDGE_SECRET` in the Cloudflare Worker settings. Generate secure random values; the encryption key must be 32 random bytes encoded as Base64.
5. Ensure the D1 database binding is named `DB` and points to the database ID in `wrangler.toml`.
6. Deploy the Worker with its Assets directory set to `public`.

The optional setup helper (`npm run setup`) uses Wrangler CLI and therefore requires Node.js and Terminal. It is not required when configuring the deployment through the Cloudflare dashboard.

## Servers and channels

The Discord Bot API does not provide a bot with a list of all its guilds through `/users/@me/guilds`. The included `bridge.py` syncs guilds from an existing discord.py bot. Without that bridge or another server-list source, the server list will be empty. The bridge requires a small integration in the bot's running environment. If you do not want to change the bot on Wispbyte, the bridge cannot be installed there.

The dashboard only accesses servers and channels where the bot is installed and has permission. Bot DMs are not the same as your personal Discord inbox.
