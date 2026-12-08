const $ = id => document.getElementById(id);

let guilds = [];
let currentGuild = null;
let currentChannel = null;
let messagePoll = null;
let guildPoll = null;
let guildRefreshPromise = null;

async function api(path, options = {}) {
  const response = await fetch("/api" + path, {
    ...options,
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });

  const raw = await response.text();
  let data;

  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    throw new Error("The dashboard received an invalid response from Cloudflare.");
  }

  if (!response.ok) {
    const error = new Error(data.error || "Request failed");
    error.status = response.status;
    error.code = data.code;
    throw error;
  }

  return data;
}

$("connect").addEventListener("click", connectBot);
$("botToken").addEventListener("keydown", event => {
  if (event.key === "Enter") connectBot();
});

async function connectBot() {
  const token = $("botToken").value.trim();
  if (!token) {
    $("loginError").textContent = "Paste your Discord bot token first.";
    return;
  }

  $("connect").disabled = true;
  $("connect").textContent = "Connecting…";
  $("loginError").textContent = "";

  try {
    const data = await api("/connect", {
      method: "POST",
      body: JSON.stringify({ botToken: token })
    });

    $("botToken").value = "";
    await startDashboard(data.bot);
  } catch (error) {
    $("loginError").textContent = error.message;
  } finally {
    $("connect").disabled = false;
    $("connect").textContent = "Connect to Discord";
  }
}

async function startDashboard(bot) {
  $("login").classList.add("hidden");
  $("app").classList.remove("hidden");
  $("botName").textContent = bot.username || "Discord bot";
  $("serverName").textContent = "Select a server";
  $("serverInfo").textContent = "Loading servers from Discord…";
  $("channelList").textContent = "Select a server to load its channels.";

  await refreshGuilds();

  clearInterval(guildPoll);
  guildPoll = setInterval(refreshGuilds, 30000);
}

async function refreshGuilds() {
  if (guildRefreshPromise) return guildRefreshPromise;

  guildRefreshPromise = (async () => {
    const button = $("refreshServers");
    if (button) {
      button.disabled = true;
      button.textContent = "Refreshing…";
    }

    $("serverInfo").textContent = "Loading the bot's servers from Discord…";

    try {
      const result = await api("/guilds");

      if (!Array.isArray(result)) {
        throw new Error("Discord returned an unexpected server list.");
      }

      guilds = result;
      renderGuilds();

      const count = guilds.length;
      $("serverInfo").textContent =
        count + (count === 1 ? " server found for this bot." : " servers found for this bot.");

      if (currentGuild && !guilds.some(guild => guild.id === currentGuild.id)) {
        currentGuild = null;
        currentChannel = null;
        $("serverName").textContent = "Select a server";
        $("channelList").textContent = "This bot is no longer in the selected server.";
        clearInterval(messagePoll);
      }
    } catch (error) {
      $("serverInfo").textContent = "Could not load servers: " + error.message;
      $("serverIcons").innerHTML = "";
      const message = document.createElement("div");
      message.className = "empty-servers error-text";
      message.textContent = error.status
        ? "Discord API error " + error.status + ": " + error.message
        : error.message;
      $("serverIcons").append(message);
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = "Refresh servers";
      }
      guildRefreshPromise = null;
    }
  })();

  return guildRefreshPromise;
}

function renderGuilds() {
  const container = $("serverIcons");
  container.innerHTML = "";

  if (!guilds.length) {
    const empty = document.createElement("div");
    empty.className = "empty-servers";
    empty.textContent = "This bot is not in any servers.";
    container.append(empty);
    return;
  }

  guilds.forEach(guild => {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "server";
    element.title = guild.name || "Unnamed server";
    element.setAttribute("aria-label", guild.name || "Unnamed server");
    element.textContent = (guild.name || "?").slice(0, 1).toUpperCase();

    if (currentGuild && currentGuild.id === guild.id) {
      element.classList.add("selected");
    }

    element.addEventListener("click", () => openGuild(guild));
    container.append(element);
  });
}

async function openGuild(guild) {
  currentGuild = guild;
  currentChannel = null;
  clearInterval(messagePoll);

  $("serverName").textContent = guild.name || "Server";
  $("serverInfo").textContent = "Loading channels for " + guild.name + "…";
  $("channelList").innerHTML = "";
  $("welcome").classList.remove("hidden");
  $("messages").classList.add("hidden");
  $("composer").classList.add("hidden");

  document.querySelectorAll("#serverIcons .server").forEach(element => {
    element.classList.toggle("selected", element.title === guild.name);
  });

  try {
    const channels = await api("/guilds/" + encodeURIComponent(guild.id) + "/channels");
    if (!Array.isArray(channels)) throw new Error("Discord returned an unexpected channel list.");

    renderChannels(channels);
    $("serverInfo").textContent = guild.name + " · " + channels.length + " channels returned by Discord.";
  } catch (error) {
    $("serverInfo").textContent = "Could not load channels: " + error.message;
    $("channelList").textContent = error.message;
  }
}

function renderChannels(channels) {
  const container = $("channelList");
  container.innerHTML = "";

  const visibleTypes = new Set([0, 5, 10, 11, 12, 15]);
  const categories = channels
    .filter(channel => channel.type === 4)
    .sort((a, b) => (a.position || 0) - (b.position || 0));

  const textChannels = channels
    .filter(channel => visibleTypes.has(channel.type))
    .sort((a, b) => (a.position || 0) - (b.position || 0));

  if (!textChannels.length) {
    container.textContent = "No text channels were returned. Check the bot's server access.";
    return;
  }

  const categoryIds = new Set(categories.map(category => category.id));

  function addChannel(channel) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "channel";
    element.title = channel.name || "channel";

    const icon = document.createElement("span");
    icon.className = "hash";
    icon.textContent = channel.type === 5 ? "◈" : channel.type === 15 ? "▦" : "#";

    const label = document.createElement("span");
    label.textContent = channel.name || "unnamed-channel";

    element.append(icon, label);
    element.addEventListener("click", () => openChannel(channel.id, channel.name || "channel", element));
    container.append(element);
  }

  const ungrouped = textChannels.filter(channel => !channel.parent_id || !categoryIds.has(channel.parent_id));

  categories.forEach(category => {
    const children = textChannels.filter(channel => channel.parent_id === category.id);
    if (!children.length) return;

    const heading = document.createElement("div");
    heading.className = "section-title channel-category";
    heading.textContent = category.name || "CATEGORY";
    container.append(heading);
    children.forEach(addChannel);
  });

  if (ungrouped.length) {
    if (categories.length) {
      const heading = document.createElement("div");
      heading.className = "section-title channel-category";
      heading.textContent = "OTHER CHANNELS";
      container.append(heading);
    }
    ungrouped.forEach(addChannel);
  }

  if (!container.children.length) {
    textChannels.forEach(addChannel);
  }
}

async function openChannel(id, name, element) {
  currentChannel = id;

  $("channelName").textContent = name;
  $("welcome").classList.add("hidden");
  $("messages").classList.remove("hidden");
  $("composer").classList.remove("hidden");
  $("messageInput").placeholder = "Message #" + name;

  document.querySelectorAll("#channelList .channel").forEach(item => {
    item.classList.remove("active");
  });
  if (element) element.classList.add("active");

  await loadMessages();

  clearInterval(messagePoll);
  messagePoll = setInterval(loadMessages, 7000);
}

async function loadMessages() {
  if (!currentChannel) return;

  try {
    const messages = await api(
      "/channels/" + encodeURIComponent(currentChannel) + "/messages?limit=60"
    );

    if (!Array.isArray(messages)) throw new Error("Discord returned an unexpected message list.");

    const box = $("messages");
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    box.innerHTML = "";

    if (!messages.length) {
      const empty = document.createElement("div");
      empty.className = "empty-messages";
      empty.textContent = "No messages in this channel yet.";
      box.append(empty);
      return;
    }

    messages.slice().reverse().forEach(message => {
      const row = document.createElement("div");
      row.className = "message";

      const avatar = document.createElement("div");
      avatar.className = "avatar";
      avatar.textContent = (message.author?.username || "?").slice(0, 1).toUpperCase();

      const body = document.createElement("div");
      body.className = "message-body";

      const header = document.createElement("div");
      header.className = "message-head";

      const username = document.createElement("b");
      username.textContent = message.author?.global_name || message.author?.username || "Unknown user";

      const time = document.createElement("small");
      time.textContent = message.timestamp ? new Date(message.timestamp).toLocaleString() : "";

      header.append(username, time);

      const content = document.createElement("div");
      content.className = "message-content";
      content.textContent = message.content || (message.attachments?.length ? "[Attachment]" : "[No text content]");

      body.append(header, content);

      (message.attachments || []).forEach(attachment => {
        if (!attachment.url) return;
        const link = document.createElement("a");
        link.href = attachment.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.className = "attachment-link";
        link.textContent = attachment.filename || "Open attachment";
        body.append(link);
      });

      row.append(avatar, body);
      box.append(row);
    });

    if (nearBottom) box.scrollTop = box.scrollHeight;
  } catch (error) {
    $("messages").innerHTML = "";
    const message = document.createElement("div");
    message.className = "empty-messages error-text";
    message.textContent = "Could not load messages: " + error.message;
    $("messages").append(message);
  }
}

$("composer").addEventListener("submit", async event => {
  event.preventDefault();

  const input = $("messageInput");
  const content = input.value.trim();

  if (!content || !currentChannel) return;
  if (content.length > 2000) {
    alert("Discord messages can contain up to 2,000 characters.");
    return;
  }

  const sendButton = $("composer").querySelector("button");
  sendButton.disabled = true;
  input.disabled = true;

  try {
    await api("/channels/" + encodeURIComponent(currentChannel) + "/messages", {
      method: "POST",
      body: JSON.stringify({ content })
    });
    input.value = "";
    await loadMessages();
  } catch (error) {
    alert("Message was not sent: " + error.message);
  } finally {
    sendButton.disabled = false;
    input.disabled = false;
    input.focus();
  }
});

$("refreshServers").addEventListener("click", refreshGuilds);

$("logout").addEventListener("click", async () => {
  try {
    await fetch("/api/logout", { method: "POST", credentials: "same-origin" });
  } finally {
    location.reload();
  }
});

window.addEventListener("beforeunload", () => {
  clearInterval(messagePoll);
  clearInterval(guildPoll);
});

(async () => {
  try {
    const data = await api("/status");
    await startDashboard(data.bot);
  } catch {
    // No active session: keep the token login screen visible.
  }
})();
