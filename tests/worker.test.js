import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";

const ENCRYPTION_KEY = Buffer.from(
  Uint8Array.from({ length: 32 }, (_, index) => index + 1)
).toString("base64");

const BOT_FIXTURES = [
  { token: "bot-token-one", id: "111111111111111111", username: "AlphaBot", guildId: "211111111111111111", guildName: "Alpha Server" },
  { token: "bot-token-two", id: "122222222222222222", username: "BetaBot", guildId: "222222222222222222", guildName: "Beta Server" },
  { token: "bot-token-three", id: "133333333333333333", username: "GammaBot", guildId: "233333333333333333", guildName: "Gamma Server" },
  { token: "bot-token-four", id: "144444444444444444", username: "DeltaBot", guildId: "244444444444444444", guildName: "Delta Server" },
  { token: "bot-token-five", id: "155555555555555555", username: "FifthBot", guildId: "255555555555555555", guildName: "Fifth Server" }
];

function makeEnv() {
  const state = { settings: null, bots: [], nextCreatedAt: 0 };

  const DB = {
    prepare(sql) {
      let values = [];

      return {
        bind(...args) {
          values = args;
          return this;
        },

        async first() {
          if (sql.includes("COUNT(*) AS count FROM bot_accounts")) {
            return { count: state.bots.length };
          }

          if (sql.includes("SELECT token_enc FROM settings")) {
            return state.settings ? { token_enc: state.settings.token_enc } : null;
          }

          if (sql.includes("FROM bot_accounts WHERE bot_id=?")) {
            const row = state.bots.find(bot => bot.bot_id === values[0]);
            return row ? { ...row } : null;
          }

          if (sql.includes("FROM bot_accounts ORDER BY")) {
            const row = [...state.bots].sort((a, b) =>
              a.created_at.localeCompare(b.created_at) || a.bot_id.localeCompare(b.bot_id)
            )[0];
            return row ? { ...row } : null;
          }

          return null;
        },

        async run() {
          if (sql.startsWith("INSERT INTO settings")) {
            state.settings = { token_enc: values[0] };
          }

          if (sql.startsWith("INSERT INTO bot_accounts") || sql.startsWith("INSERT OR IGNORE INTO bot_accounts")) {
            const [bot_id, username, avatar, token_enc] = values;
            const existing = state.bots.find(bot => bot.bot_id === bot_id);
            if (!existing) {
              state.bots.push({
                bot_id,
                username,
                avatar,
                token_enc,
                created_at: String(++state.nextCreatedAt).padStart(4, "0")
              });
            }
          }

          if (sql.startsWith("UPDATE bot_accounts SET")) {
            const [username, avatar, token_enc, bot_id] = values;
            const row = state.bots.find(bot => bot.bot_id === bot_id);
            if (row) Object.assign(row, { username, avatar, token_enc });
          }

          if (sql.startsWith("DELETE FROM bot_accounts WHERE bot_id=?")) {
            state.bots = state.bots.filter(bot => bot.bot_id !== values[0]);
          }

          return { success: true };
        },

        async all() {
          if (sql.includes("FROM bot_accounts")) {
            return {
              results: [...state.bots]
                .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.bot_id.localeCompare(b.bot_id))
                .map(({ bot_id, username, avatar, created_at }) => ({ bot_id, username, avatar, created_at }))
            };
          }
          return { results: [] };
        }
      };
    },

    async batch() {
      return [];
    }
  };

  return {
    state,
    env: {
      DB,
      ENCRYPTION_KEY,
      ASSETS: { fetch: async () => new Response("asset") }
    }
  };
}

function discordResponse(data, status = 200, headers = {}) {
  return new Response(data === null ? null : JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...headers }
  });
}

function installDiscordMock(t) {
  const originalFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const authorization = new Headers(init.headers).get("Authorization") || "";
    const fixture = BOT_FIXTURES.find(bot => authorization === "Bot " + bot.token);

    calls.push({
      path: url.pathname + url.search,
      method: init.method || "GET",
      authorization,
      botId: fixture?.id || null
    });

    if (!fixture) return discordResponse({ message: "Invalid bot token" }, 401);

    if (url.pathname === "/api/v10/users/@me") {
      return discordResponse({
        id: fixture.id,
        username: fixture.username,
        avatar: "avatar-" + fixture.id,
        bot: true
      });
    }

    if (url.pathname === "/api/v10/users/@me/guilds") {
      return discordResponse([
        { id: fixture.guildId, name: fixture.guildName, icon: null }
      ]);
    }

    if (url.pathname === "/api/v10/guilds/" + fixture.guildId + "/channels") {
      return discordResponse([
        { id: "299999999999999999", name: "general", type: 0, position: 0 }
      ]);
    }

    if (url.pathname === "/api/v10/channels/299999999999999999/messages" && (init.method || "GET") === "GET") {
      return discordResponse([
        {
          id: "288888888888888888",
          content: "Hello from " + fixture.username,
          timestamp: "2026-12-08T12:00:00.000Z",
          author: { id: "277777777777777777", username: "Tester" },
          attachments: []
        }
      ]);
    }

    if (url.pathname === "/api/v10/channels/299999999999999999/messages" && init.method === "POST") {
      return discordResponse({
        id: "266666666666666666",
        content: JSON.parse(init.body).content,
        author: { id: fixture.id, username: fixture.username }
      });
    }

    return discordResponse({ message: "Unexpected test route " + url.pathname }, 404);
  };

  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  return calls;
}

test("supports four encrypted bot accounts with switching and channel actions", async t => {
  const calls = installDiscordMock(t);
  const { env, state } = makeEnv();

  const firstLogin = await worker.fetch(new Request("https://dashboard.test/api/connect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ botToken: BOT_FIXTURES[0].token })
  }), env);

  assert.equal(firstLogin.status, 200);
  const firstData = await firstLogin.json();
  assert.equal(firstData.bot.username, "AlphaBot");
  assert.equal(firstData.accounts.length, 1);

  const cookie = firstLogin.headers.get("Set-Cookie").split(";")[0];

  const accountsResponse = await worker.fetch(new Request("https://dashboard.test/api/accounts", {
    headers: { Cookie: cookie }
  }), env);
  assert.equal(accountsResponse.status, 200);
  assert.equal((await accountsResponse.json()).length, 1);

  let latestCookie = cookie;
  for (const fixture of BOT_FIXTURES.slice(1, 4)) {
    const response = await worker.fetch(new Request("https://dashboard.test/api/connect", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: latestCookie
      },
      body: JSON.stringify({ botToken: fixture.token })
    }), env);

    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.accounts.length, BOT_FIXTURES.indexOf(fixture) + 1);
    latestCookie = response.headers.get("Set-Cookie").split(";")[0];
  }

  assert.equal(state.bots.length, 4, "exactly four bot accounts should be stored");

  const fifthResponse = await worker.fetch(new Request("https://dashboard.test/api/connect", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: latestCookie
    },
    body: JSON.stringify({ botToken: BOT_FIXTURES[4].token })
  }), env);

  assert.equal(fifthResponse.status, 400);
  assert.match((await fifthResponse.json()).error, /up to 4 bot accounts/i);

  const switchedHeaders = {
    Cookie: latestCookie,
    "X-Bot-Account": BOT_FIXTURES[3].id
  };

  const statusResponse = await worker.fetch(new Request("https://dashboard.test/api/status", {
    headers: switchedHeaders
  }), env);

  assert.equal(statusResponse.status, 200);
  assert.equal((await statusResponse.json()).bot.username, "DeltaBot");

  const guildResponse = await worker.fetch(new Request("https://dashboard.test/api/guilds", {
    headers: switchedHeaders
  }), env);

  assert.equal(guildResponse.status, 200);
  assert.deepEqual((await guildResponse.json()).map(guild => guild.name), ["Delta Server"]);

  const firstBotHeaders = {
    Cookie: latestCookie,
    "X-Bot-Account": BOT_FIXTURES[0].id
  };

  const channelResponse = await worker.fetch(new Request(
    "https://dashboard.test/api/guilds/" + BOT_FIXTURES[0].guildId + "/channels",
    { headers: firstBotHeaders }
  ), env);

  assert.equal(channelResponse.status, 200);
  assert.equal((await channelResponse.json())[0].name, "general");

  const messagesResponse = await worker.fetch(new Request(
    "https://dashboard.test/api/channels/299999999999999999/messages?limit=60",
    { headers: firstBotHeaders }
  ), env);

  assert.equal(messagesResponse.status, 200);
  assert.equal((await messagesResponse.json())[0].content, "Hello from AlphaBot");

  const sendResponse = await worker.fetch(new Request(
    "https://dashboard.test/api/channels/299999999999999999/messages",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...firstBotHeaders },
      body: JSON.stringify({ content: "Sent from the multi-bot dashboard" })
    }
  ), env);

  assert.equal(sendResponse.status, 200);
  assert.equal((await sendResponse.json()).content, "Sent from the multi-bot dashboard");

  const noSessionResponse = await worker.fetch(
    new Request("https://dashboard.test/api/guilds"),
    env
  );
  assert.equal(noSessionResponse.status, 401);

  const unapprovedNewBotResponse = await worker.fetch(new Request("https://dashboard.test/api/connect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ botToken: BOT_FIXTURES[4].token })
  }), env);

  assert.equal(unapprovedNewBotResponse.status, 401);

  const removeResponse = await worker.fetch(new Request(
    "https://dashboard.test/api/accounts/" + BOT_FIXTURES[3].id,
    { method: "DELETE", headers: { Cookie: latestCookie } }
  ), env);

  assert.equal(removeResponse.status, 200);
  assert.equal((await removeResponse.json()).accounts.length, 3);

  assert.ok(state.bots.every(bot => bot.token_enc !== BOT_FIXTURES[0].token),
    "bot tokens must not be stored in plaintext");
  assert.ok(calls.some(call =>
    call.path.startsWith("/api/v10/users/@me/guilds") && call.botId === BOT_FIXTURES[3].id
  ));
});
