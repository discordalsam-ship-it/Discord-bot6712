const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra }
});

async function discord(path, token, options = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch("https://discord.com/api/v10" + path, {
      ...options,
      headers: {
        Authorization: "Bot " + token,
        "Content-Type": "application/json",
        ...(options.headers || {})
      }
    });

    const raw = await response.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch { data = { message: raw }; }

    if (response.status === 429 && attempt < 2) {
      const retryAfter = Number(data.retry_after || response.headers.get("Retry-After") || 1);
      const waitMs = Math.max(250, Math.min(10000, Math.ceil(retryAfter * 1000)));
      await new Promise(resolve => setTimeout(resolve, waitMs));
      continue;
    }

    if (!response.ok) {
      const error = new Error(data.message || ("Discord API returned " + response.status));
      error.discordStatus = response.status;
      error.discordCode = data.code || null;
      throw error;
    }

    return data;
  }

  throw new Error("Discord rate limit retry limit reached. Try again shortly.");
}

async function listBotGuilds(token) {
  const guilds = [];
  let after = null;

  // Discord returns up to 200 guilds per page. Continue with the last
  // snowflake so larger bot accounts are not silently truncated.
  for (let pageNumber = 0; pageNumber < 20; pageNumber++) {
    let path = "/users/@me/guilds?limit=200";
    if (after) path += "&after=" + encodeURIComponent(after);

    const page = await discord(path, token);
    if (!Array.isArray(page)) {
      throw new Error("Discord returned an unexpected server list.");
    }

    guilds.push(...page);

    if (page.length < 200) break;

    const nextAfter = page[page.length - 1]?.id;
    if (!nextAfter || nextAfter === after) break;
    after = nextAfter;
  }

  return guilds;
}

async function crypt(text, keyText, mode = "encrypt", payload = "") {
  const raw = Uint8Array.from(atob(keyText), c => c.charCodeAt(0));
  if (raw.length !== 32) throw new Error("ENCRYPTION_KEY must decode to 32 bytes");
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, [mode]);
  if (mode === "encrypt") {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = new Uint8Array(await crypto.subtle.encrypt(
      { name: "AES-GCM", iv }, key, new TextEncoder().encode(text)
    ));
    const all = new Uint8Array(12 + encrypted.length);
    all.set(iv);
    all.set(encrypted, 12);
    return btoa(String.fromCharCode(...all));
  }
  const all = Uint8Array.from(atob(payload), c => c.charCodeAt(0));
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: all.slice(0, 12) }, key, all.slice(12)
  );
  return new TextDecoder().decode(plain);
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function signSession(env) {
  const payload = String(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const secret = Uint8Array.from(atob(env.ENCRYPTION_KEY), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return payload + "." + base64url(signature);
}

async function validSession(req, env) {
  try {
    const cookie = req.headers.get("Cookie") || "";
    const value = cookie.split(";").map(x => x.trim())
      .find(x => x.startsWith("sharkdev_session="))?.slice("sharkdev_session=".length);
    if (!value) return false;
    const parts = value.split(".");
    const payload = parts[0], signature = parts[1];
    if (!payload || !signature || !/^\d+$/.test(payload) || Number(payload) < Date.now()) return false;
    const secret = Uint8Array.from(atob(env.ENCRYPTION_KEY), c => c.charCodeAt(0));
    const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const normalized = signature.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - signature.length % 4) % 4);
    const raw = Uint8Array.from(atob(normalized), c => c.charCodeAt(0));
    return await crypto.subtle.verify("HMAC", key, raw, new TextEncoder().encode(payload));
  } catch { return false; }
}

async function ensureBotAccounts(env) {
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS bot_accounts (
      bot_id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      avatar TEXT,
      token_enc TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `).run();

  const count = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM bot_accounts"
  ).first();

  // Migrate the original single-bot installation without deleting its
  // encrypted settings row or requiring the owner to reconnect.
  if ((count?.count || 0) === 0) {
    const legacy = await env.DB.prepare(
      "SELECT token_enc FROM settings WHERE id=1"
    ).first();

    if (legacy?.token_enc) {
      const legacyToken = await crypt("", env.ENCRYPTION_KEY, "decrypt", legacy.token_enc);
      const me = await discord("/users/@me", legacyToken);
      await env.DB.prepare(
        "INSERT OR IGNORE INTO bot_accounts(bot_id,username,avatar,token_enc) VALUES(?,?,?,?)"
      ).bind(
        me.id,
        me.username || "Discord bot",
        me.avatar || null,
        legacy.token_enc
      ).run();
    }
  }
}

async function listBotAccounts(env) {
  await ensureBotAccounts(env);
  const { results = [] } = await env.DB.prepare(
    "SELECT bot_id,username,avatar,created_at FROM bot_accounts ORDER BY created_at,bot_id"
  ).all();
  return results;
}

async function getSelectedBotRow(req, env) {
  if (!(await validSession(req, env))) throw new Error("Unauthorized");
  await ensureBotAccounts(env);

  const selectedId = req.headers.get("X-Bot-Account");
  let row;

  if (selectedId) {
    row = await env.DB.prepare(
      "SELECT bot_id,username,avatar,token_enc FROM bot_accounts WHERE bot_id=?"
    ).bind(selectedId).first();
  } else {
    row = await env.DB.prepare(
      "SELECT bot_id,username,avatar,token_enc FROM bot_accounts ORDER BY created_at,bot_id LIMIT 1"
    ).first();
  }

  if (!row) {
    const error = new Error("No connected bot accounts were found. Connect a bot again.");
    error.httpStatus = 404;
    throw error;
  }

  return row;
}

async function getBotToken(req, env) {
  const row = await getSelectedBotRow(req, env);
  return crypt("", env.ENCRYPTION_KEY, "decrypt", row.token_enc);
}

export class DiscordGateway {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.socket = null;
    this.heartbeatTimer = null;
    this.reconnectTimer = null;
    this.heartbeatAck = true;
    this.sequence = null;
    this.sessionId = null;
    this.resumeUrl = null;
    this.token = null;
    this.connecting = false;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/start" && request.method === "POST") {
      const body = await request.json();
      if (!body.token) return json({ error: "Missing bot token" }, 400);
      this.token = body.token;
      await this.ctx.storage.put("token_enc", await crypt(this.token, this.env.ENCRYPTION_KEY));
      await this.connect();
      return json({ ok: true, message: "Gateway connection starting" });
    }
    if (url.pathname === "/status") {
      const count = await this.env.DB.prepare("SELECT COUNT(*) AS count FROM guilds").first();
      return json({
        connected: !!this.socket && this.socket.readyState === WebSocket.OPEN,
        guildCount: count?.count || 0,
        sessionReady: !!this.sessionId
      });
    }
    return json({ error: "Not found" }, 404);
  }

  async loadToken() {
    if (this.token) return this.token;
    const encrypted = await this.ctx.storage.get("token_enc");
    if (!encrypted) throw new Error("No bot token stored in Gateway");
    this.token = await crypt("", this.env.ENCRYPTION_KEY, "decrypt", encrypted);
    return this.token;
  }

  async connect() {
    if (this.connecting) return;
    if (this.socket && this.socket.readyState === WebSocket.OPEN) return;
    this.connecting = true;
    try {
      const token = await this.loadToken();
      const gateway = await discord("/gateway/bot", token);
      const base = this.resumeUrl || gateway.url;
      const separator = base.includes("?") ? "&" : "?";
      const ws = new WebSocket(base + separator + "v=10&encoding=json");
      this.socket = ws;
      ws.addEventListener("open", () => { this.connecting = false; });
      ws.addEventListener("message", event => {
        this.handleGatewayMessage(event.data).catch(error => console.error("Gateway message:", error));
      });
      ws.addEventListener("close", () => {
        this.connecting = false;
        this.stopHeartbeat();
        this.scheduleReconnect(5000);
      });
      ws.addEventListener("error", () => {
        this.connecting = false;
        this.stopHeartbeat();
        try { ws.close(); } catch {}
      });
    } catch (error) {
      this.connecting = false;
      console.error("Gateway connect failed:", error);
      this.scheduleReconnect(10000);
      throw error;
    }
  }

  async handleGatewayMessage(raw) {
    const packet = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
    if (packet.s !== null && packet.s !== undefined) this.sequence = packet.s;

    if (packet.op === 10) {
      const interval = packet.d.heartbeat_interval;
      this.startHeartbeat(interval);
      const token = await this.loadToken();
      if (this.sessionId && this.sequence !== null && this.resumeUrl) {
        this.send({
          op: 6,
          d: { token, session_id: this.sessionId, seq: this.sequence }
        });
      } else {
        this.send({
          op: 2,
          d: {
            token,
            intents: 1,
            properties: { os: "cloudflare", browser: "sharkdev-dashboard", device: "sharkdev-dashboard" }
          }
        });
      }
      return;
    }

    if (packet.op === 11) {
      this.heartbeatAck = true;
      return;
    }

    if (packet.op === 1) {
      this.send({ op: 1, d: this.sequence });
      return;
    }

    if (packet.op === 7) {
      try { this.socket?.close(); } catch {}
      this.scheduleReconnect(1000);
      return;
    }

    if (packet.op === 9) {
      this.sessionId = null;
      this.sequence = null;
      const delay = 1000 + Math.floor(Math.random() * 4000);
      try { this.socket?.close(); } catch {}
      this.scheduleReconnect(delay);
      return;
    }

    if (packet.op !== 0) return;

    if (packet.t === "READY") {
      this.sessionId = packet.d.session_id;
      this.resumeUrl = packet.d.resume_gateway_url;
      const guilds = packet.d.guilds || [];
      console.log("Discord Gateway READY; waiting for guild availability:", guilds.length);
      return;
    }

    if (packet.t === "GUILD_CREATE") {
      const guild = packet.d;
      await this.env.DB.prepare(
        "INSERT INTO guilds(id,name,icon,member_count) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,icon=excluded.icon,member_count=excluded.member_count"
      ).bind(
        guild.id,
        guild.name || "Unknown server",
        guild.icon || null,
        guild.member_count || null
      ).run();
      return;
    }

    if (packet.t === "GUILD_DELETE" && packet.d && !packet.d.unavailable) {
      await this.env.DB.prepare("DELETE FROM guilds WHERE id=?").bind(packet.d.id).run();
    }
  }

  send(payload) {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(payload));
    }
  }

  startHeartbeat(interval) {
    this.stopHeartbeat();
    this.heartbeatAck = true;
    this.heartbeatTimer = setInterval(() => {
      if (!this.heartbeatAck) {
        try { this.socket?.close(); } catch {}
        return;
      }
      this.heartbeatAck = false;
      this.send({ op: 1, d: this.sequence });
    }, interval);
  }

  stopHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  scheduleReconnect(delay) {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect().catch(error => console.error("Gateway reconnect:", error));
    }, delay);
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;
    try {
      if (!path.startsWith("/api/")) return env.ASSETS.fetch(req);

      if (path === "/api/connect" && req.method === "POST") {
        const { botToken } = await req.json();
        if (!botToken?.trim()) return json({ error: "Enter a bot token" }, 400);

        const cleanToken = botToken.trim();
        const me = await discord("/users/@me", cleanToken);

        await ensureBotAccounts(env);

        const existing = await env.DB.prepare(
          "SELECT bot_id FROM bot_accounts WHERE bot_id=?"
        ).bind(me.id).first();

        if (existing) {
          // Reconnecting the same bot also supports rotating its token.
          const encrypted = await crypt(cleanToken, env.ENCRYPTION_KEY);
          await env.DB.prepare(
            "UPDATE bot_accounts SET username=?,avatar=?,token_enc=? WHERE bot_id=?"
          ).bind(me.username || "Discord bot", me.avatar || null, encrypted, me.id).run();
        } else {
          const authenticated = await validSession(req, env);
          const accounts = await listBotAccounts(env);

          if (accounts.length > 0 && !authenticated) {
            return json({
              error: "First sign in with one of the bots already connected to this dashboard. Then use Add bot account to connect another."
            }, 401);
          }

          if (accounts.length >= 4) {
            return json({ error: "This dashboard supports up to 4 bot accounts. Remove one before adding another." }, 400);
          }

          const encrypted = await crypt(cleanToken, env.ENCRYPTION_KEY);
          await env.DB.prepare(
            "INSERT INTO bot_accounts(bot_id,username,avatar,token_enc) VALUES(?,?,?,?)"
          ).bind(me.id, me.username || "Discord bot", me.avatar || null, encrypted).run();
        }

        const session = await signSession(env);
        const accounts = await listBotAccounts(env);

        return new Response(JSON.stringify({
          ok: true,
          bot: { id: me.id, username: me.username, avatar: me.avatar },
          accounts
        }), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            "Set-Cookie": "sharkdev_session=" + session + "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800"
          }
        });
      }

      if (path === "/api/logout" && req.method === "POST") {
        return new Response(JSON.stringify({ ok: true }), {
          headers: {
            "Content-Type": "application/json",
            "Set-Cookie": "sharkdev_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0"
          }
        });
      }

      if (path === "/api/accounts" && req.method === "GET") {
        if (!(await validSession(req, env))) throw new Error("Unauthorized");
        const accounts = await listBotAccounts(env);
        return json(accounts);
      }

      const deleteAccountMatch = path.match(/^\/api\/accounts\/(\d+)$/);
      if (deleteAccountMatch && req.method === "DELETE") {
        if (!(await validSession(req, env))) throw new Error("Unauthorized");
        await ensureBotAccounts(env);
        const accountCount = await env.DB.prepare(
          "SELECT COUNT(*) AS count FROM bot_accounts"
        ).first();

        if ((accountCount?.count || 0) <= 1) {
          return json({ error: "Keep at least one bot account connected so you can sign in again." }, 400);
        }

        await env.DB.prepare(
          "DELETE FROM bot_accounts WHERE bot_id=?"
        ).bind(deleteAccountMatch[1]).run();

        return json({ ok: true, accounts: await listBotAccounts(env) });
      }

      const selectedBot = await getSelectedBotRow(req, env);
      const token = await crypt("", env.ENCRYPTION_KEY, "decrypt", selectedBot.token_enc);

      if (path === "/api/gateway/start" && req.method === "POST") {
        const id = env.GATEWAY.idFromName("main");
        const stub = env.GATEWAY.get(id);
        const response = await stub.fetch("https://gateway.internal/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token })
        });
        return new Response(await response.text(), {
          status: response.status,
          headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
        });
      }

      if (path === "/api/gateway/status") {
        const id = env.GATEWAY.idFromName("main");
        const stub = env.GATEWAY.get(id);
        const response = await stub.fetch("https://gateway.internal/status");
        return new Response(await response.text(), {
          status: response.status,
          headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
        });
      }

      if (path === "/api/status") {
        const bot = await discord("/users/@me", token);
        const accounts = await listBotAccounts(env);
        return json({
          ok: true,
          bot: { id: bot.id, username: bot.username, avatar: bot.avatar },
          accounts
        });
      }

      if (path === "/api/guilds") {
        // Fetch the bot's real current server list from Discord, rather than
        // relying on a separate Wispbyte bridge or a stale D1 cache.
        const guilds = await listBotGuilds(token);
        return json(guilds);
      }

      if (path === "/api/dms") return json(await discord("/users/@me/channels", token));

      let match = path.match(/^\/api\/guilds\/(\d+)\/channels$/);
      if (match) return json(await discord("/guilds/" + match[1] + "/channels", token));

      match = path.match(/^\/api\/channels\/(\d+)\/messages$/);
      if (match && req.method === "GET") {
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || 50)));
        return json(await discord("/channels/" + match[1] + "/messages?limit=" + limit, token));
      }
      if (match && req.method === "POST") {
        const { content } = await req.json();
        if (!content?.trim()) return json({ error: "Message is empty" }, 400);
        return json(await discord("/channels/" + match[1] + "/messages", token, {
          method: "POST",
          body: JSON.stringify({ content: content.trim() })
        }));
      }

      match = path.match(/^\/api\/channels\/(\d+)$/);
      if (match) return json(await discord("/channels/" + match[1], token));

      return json({ error: "API route not found" }, 404);
    } catch (error) {
      const status = error.discordStatus || error.httpStatus || (error.message === "Unauthorized" ? 401 : 400);
      return json({
        error: error.message || "Server error",
        discordStatus: error.discordStatus || null,
        discordCode: error.discordCode || null
      }, status);
    }
  }
};
