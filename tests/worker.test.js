import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";

const TEST_TOKEN = "test-discord-bot-token";
const ENCRYPTION_KEY = Buffer.from(
  Uint8Array.from({ length: 32 }, (_, index) => index + 1)
).toString("base64");

function makeEnv() {
  const state = { settings: null };

  const DB = {
    prepare(sql) {
      let values = [];
      return {
        bind(...args) {
          values = args;
          return this;
        },
        async first() {
          if (sql.includes("SELECT token_enc FROM settings")) {
            return state.settings ? { token_enc: state.settings.token_enc } : null;
          }
          return null;
        },
        async run() {
          if (sql.startsWith("INSERT INTO settings")) {
            state.settings = { token_enc: values[0] };
          }
          return { success: true };
        },
        async all() {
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
    env: { DB, ENCRYPTION_KEY, ASSETS: { fetch: async () => new Response("asset") } }
  };
}

function discordResponse(data, status = 200, headers = {}) {
  return new Response(data === null ? null : JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...headers }
  });
}

test("bot dashboard login, server list, channels, messages and token lock", async t => {
  const originalFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const authorization = new Headers(init.headers).get("Authorization");
    calls.push({ path: url.pathname + url.search, method: init.method || "GET", authorization });

    if (url.pathname === "/api/v10/users/@me" && authorization === "Bot a-different-valid-token") {
      return discordResponse({ id: "other-bot", username: "OtherBot", bot: true });
    }

    assert.equal(authorization, "Bot " + TEST_TOKEN);

    if (url.pathname === "/api/v10/users/@me") {
      return discordResponse({
        id: "bot-123",
        username: "TestBot",
        avatar: "bot-avatar-hash",
        bot: true
      });
    }

    if (url.pathname === "/api/v10/users/@me/guilds") {
      return discordResponse([
        { id: "123456789012345678", name: "SoulForge", icon: null },
        { id: "123456789012345679", name: "Test Server", icon: "icon-hash" }
      ]);
    }

    if (url.pathname === "/api/v10/guilds/123456789012345678/channels") {
      return discordResponse([
        { id: "223456789012345678", name: "general", type: 0, position: 0 }
      ]);
    }

    if (url.pathname === "/api/v10/channels/223456789012345678/messages" && (init.method || "GET") === "GET") {
      return discordResponse([
        {
          id: "message-1",
          content: "Hello from test",
          timestamp: "2026-12-08T12:00:00.000Z",
          author: { id: "user-1", username: "Tester" },
          attachments: []
        }
      ]);
    }

    if (url.pathname === "/api/v10/channels/223456789012345678/messages" && init.method === "POST") {
      return discordResponse({
        id: "message-2",
        content: JSON.parse(init.body).content,
        author: { id: "bot-123", username: "TestBot" }
      });
    }

    return discordResponse({ message: "Unexpected test route" }, 404);
  };

  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const { env, state } = makeEnv();

  const connectResponse = await worker.fetch(new Request("https://dashboard.test/api/connect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ botToken: TEST_TOKEN })
  }), env);

  assert.equal(connectResponse.status, 200);
  assert.deepEqual(await connectResponse.json(), {
    ok: true,
    bot: { id: "bot-123", username: "TestBot", avatar: "bot-avatar-hash" }
  });

  const cookie = connectResponse.headers.get("Set-Cookie");
  assert.ok(cookie?.includes("sharkdev_session="));
  const sessionCookie = cookie.split(";")[0];

  const statusResponse = await worker.fetch(new Request("https://dashboard.test/api/status", {
    headers: { Cookie: sessionCookie }
  }), env);
  assert.equal(statusResponse.status, 200);
  assert.equal((await statusResponse.json()).bot.username, "TestBot");

  const guildResponse = await worker.fetch(new Request("https://dashboard.test/api/guilds", {
    headers: { Cookie: sessionCookie }
  }), env);
  assert.equal(guildResponse.status, 200);
  assert.deepEqual((await guildResponse.json()).map(guild => guild.name), [
    "SoulForge",
    "Test Server"
  ]);

  const channelResponse = await worker.fetch(new Request("https://dashboard.test/api/guilds/123456789012345678/channels", {
    headers: { Cookie: sessionCookie }
  }), env);
  assert.equal(channelResponse.status, 200);
  assert.equal((await channelResponse.json())[0].name, "general");

  const messagesResponse = await worker.fetch(new Request("https://dashboard.test/api/channels/223456789012345678/messages?limit=60", {
    headers: { Cookie: sessionCookie }
  }), env);
  assert.equal(messagesResponse.status, 200);
  assert.equal((await messagesResponse.json())[0].content, "Hello from test");

  const sendResponse = await worker.fetch(new Request("https://dashboard.test/api/channels/223456789012345678/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: sessionCookie
    },
    body: JSON.stringify({ content: "Dashboard test message" })
  }), env);
  assert.equal(sendResponse.status, 200);
  assert.equal((await sendResponse.json()).content, "Dashboard test message");

  const noSessionResponse = await worker.fetch(new Request("https://dashboard.test/api/guilds"), env);
  assert.equal(noSessionResponse.status, 401);

  const otherTokenResponse = await worker.fetch(new Request("https://dashboard.test/api/connect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ botToken: "a-different-valid-token" })
  }), env);
  assert.equal(otherTokenResponse.status, 403);

  assert.ok(state.settings?.token_enc, "bot token should be stored encrypted");
  assert.ok(calls.some(call => call.path.startsWith("/api/v10/users/@me/guilds")));
});
