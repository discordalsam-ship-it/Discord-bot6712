const $ = id => document.getElementById(id);
const ACTIVE_BOT_KEY = "sharkdev_active_bot_id";

let botAccounts = [];
let activeBotId = localStorage.getItem(ACTIVE_BOT_KEY);
let guilds = [];
let currentGuild = null;
let currentChannel = null;
let messagePoll = null;
let guildPoll = null;
let guildRefreshPromise = null;
let accountGeneration = 0;

async function api(path, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {})
  };

  if (activeBotId) headers["X-Bot-Account"] = activeBotId;

  const response = await fetch("/api" + path, {
    ...options,
    credentials: "same-origin",
    headers
  });

  const raw = await response.text();
  let data;

  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    throw new Error("Cloudflare returned an invalid response.");
  }

  if (!response.ok) {
    const error = new Error(data.error || "Request failed");
    error.status = response.status;
    error.discordStatus = data.discordStatus || null;
    error.discordCode = data.discordCode || null;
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
    $("loginError").textContent = "Paste a Discord bot token first.";
    return;
  }

  setButtonBusy($("connect"), true, "Connecting…");

  try {
    const data = await api("/connect", {
      method: "POST",
      body: JSON.stringify({ botToken: token })
    });

    $("botToken").value = "";
    activeBotId = data.bot.id;
    saveActiveBot();
    await startDashboard(data.bot, data.accounts || []);
  } catch (error) {
    $("loginError").textContent = error.message;
  } finally {
    setButtonBusy($("connect"), false, "Connect to Discord");
  }
}

function setButtonBusy(button, busy, label) {
  button.disabled = busy;
  button.textContent = label;
}

function saveActiveBot() {
  if (activeBotId) localStorage.setItem(ACTIVE_BOT_KEY, activeBotId);
  else localStorage.removeItem(ACTIVE_BOT_KEY);
}

async function startDashboard(bot, accounts = []) {
  $("login").classList.add("hidden");
  $("app").classList.remove("hidden");
  $("botName").textContent = bot.username || "Discord bot";
  $("serverName").textContent = "Select a server";
  $("channelList").textContent = "Select a server to load its channels.";

  updateAccountSwitcher(accounts, bot.id);
  await refreshGuilds();

  clearInterval(guildPoll);
  guildPoll = setInterval(refreshGuilds, 30000);
}

function updateAccountSwitcher(accounts, preferredId = activeBotId) {
  botAccounts = Array.isArray(accounts) ? accounts : [];
  const select = $("accountSwitcher");
  select.innerHTML = "";

  botAccounts.forEach(account => {
    const option = document.createElement("option");
    option.value = account.bot_id;
    option.textContent = account.username || account.bot_id;
    select.append(option);
  });

  if (botAccounts.length) {
    const exists = botAccounts.some(account => account.bot_id === preferredId);
    activeBotId = exists ? preferredId : botAccounts[0].bot_id;
    select.value = activeBotId;
    saveActiveBot();
  }

  $("accountCount").textContent = botAccounts.length + " / 4 connected";
  $("addBotToggle").disabled = botAccounts.length >= 4;
  $("addBotToggle").textContent = botAccounts.length >= 4
    ? "4 accounts connected"
    : "+ Add bot account";
  $("removeBotAccount").disabled = botAccounts.length <= 1;
}

$("accountSwitcher").addEventListener("change", switchBotAccount);

async function switchBotAccount() {
  const selectedId = $("accountSwitcher").value;
  if (!selectedId || selectedId === activeBotId) return;

  activeBotId = selectedId;
  saveActiveBot();
  accountGeneration++;
  guildRefreshPromise = null;

  currentGuild = null;
  currentChannel = null;
  clearInterval(messagePoll);

  $("serverName").textContent = "Loading account…";
  $("channelList").textContent = "Select a server to load its channels.";
  $("welcome").classList.remove("hidden");
  $("messages").classList.add("hidden");
  $("composer").classList.add("hidden");
  $("serverIcons").innerHTML = "";
  $("serverInfo").textContent = "Switching bot account…";

  try {
    const data = await api("/status");
    $("botName").textContent = data.bot.username || "Discord bot";
    updateAccountSwitcher(data.accounts || botAccounts, data.bot.id);
    await refreshGuilds();
  } catch (error) {
    $("serverInfo").textContent = "Could not switch account: " + error.message;
  }
}

$("addBotToggle").addEventListener("click", () => {
  const panel = $("addBotPanel");
  panel.classList.toggle("hidden");
  if (!panel.classList.contains("hidden")) $("additionalBotToken").focus();
});

$("addBotCancel").addEventListener("click", closeAddBotPanel);
$("removeBotAccount").addEventListener("click", removeSelectedBot);
$("addBotConnect").addEventListener("click", addBotAccount);
$("additionalBotToken").addEventListener("keydown", event => {
  if (event.key === "Enter") addBotAccount();
});

async function removeSelectedBot() {
  if (!activeBotId || botAccounts.length <= 1) return;

  const selected = botAccounts.find(account => account.bot_id === activeBotId);
  const name = selected?.username || "this bot";
  if (!confirm("Remove " + name + " from this dashboard?")) return;

  const button = $("removeBotAccount");
  setButtonBusy(button, true, "Removing…");

  try {
    const result = await api("/accounts/" + encodeURIComponent(activeBotId), {
      method: "DELETE"
    });

    botAccounts = result.accounts || [];
    activeBotId = botAccounts[0]?.bot_id || null;
    saveActiveBot();
    accountGeneration++;
    guildRefreshPromise = null;
    currentGuild = null;
    currentChannel = null;
    clearInterval(messagePoll);

    const data = await api("/status");
    $("botName").textContent = data.bot.username || "Discord bot";
    updateAccountSwitcher(data.accounts || botAccounts, data.bot.id);
    $("serverName").textContent = "Select a server";
    $("channelList").textContent = "Select a server to load its channels.";
    $("welcome").classList.remove("hidden");
    $("messages").classList.add("hidden");
    $("composer").classList.add("hidden");
    await refreshGuilds();
  } catch (error) {
    alert("Could not remove bot: " + error.message);
  } finally {
    button.disabled = botAccounts.length <= 1;
    button.textContent = "Remove selected bot";
  }
}

function closeAddBotPanel() {
  $("additionalBotToken").value = "";
  $("addBotError").textContent = "";
  $("addBotPanel").classList.add("hidden");
}

async function addBotAccount() {
  const token = $("additionalBotToken").value.trim();
  if (!token) {
    $("addBotError").textContent = "Paste the new bot token first.";
    return;
  }

  setButtonBusy($("addBotConnect"), true, "Adding account…");

  try {
    const data = await api("/connect", {
      method: "POST",
      body: JSON.stringify({ botToken: token })
    });

    $("additionalBotToken").value = "";
    closeAddBotPanel();
    activeBotId = data.bot.id;
    saveActiveBot();
    await startDashboard(data.bot, data.accounts || []);
  } catch (error) {
    $("addBotError").textContent = error.message;
  } finally {
    setButtonBusy($("addBotConnect"), false, "Add account");
  }
}

async function refreshGuilds() {
  if (guildRefreshPromise) return guildRefreshPromise;

  const generation = accountGeneration;
  let pending;

  pending = (async () => {
    $("refreshServers").disabled = true;
    $("refreshServers").textContent = "Refreshing…";
    $("serverInfo").textContent = "Loading servers for " + ($("botName").textContent || "this bot") + "…";

    try {
      const result = await api("/guilds");
      if (generation !== accountGeneration) return;
      if (!Array.isArray(result)) throw new Error("Discord returned an unexpected server list.");

      guilds = result;
      renderGuilds();

      const count = guilds.length;
      $("serverInfo").textContent =
        count + (count === 1 ? " server found for this bot." : " servers found for this bot.");

      if (currentGuild && !guilds.some(guild => guild.id === currentGuild.id)) {
        currentGuild = null;
        currentChannel = null;
        $("serverName").textContent = "Select a server";
        $("channelList").textContent = "The selected server is no longer available to this bot.";
        clearInterval(messagePoll);
      }
    } catch (error) {
      if (generation !== accountGeneration) return;
      $("serverInfo").textContent = "Could not load servers: " + error.message;
      $("serverIcons").innerHTML = "";
      const message = document.createElement("div");
      message.className = "empty-servers error-text";
      message.textContent = error.discordStatus
        ? "Discord API " + error.discordStatus + ": " + error.message +
          (error.discordCode ? " (code " + error.discordCode + ")" : "")
        : error.message;
      $("serverIcons").append(message);
    } finally {
      if (generation === accountGeneration) {
        $("refreshServers").disabled = false;
        $("refreshServers").textContent = "Refresh servers";
      }
      if (guildRefreshPromise === pending) guildRefreshPromise = null;
    }
  })();

  guildRefreshPromise = pending;
  return pending;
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

    if (guild.icon) {
      const image = document.createElement("img");
      image.alt = "";
      image.src = "https://cdn.discordapp.com/icons/" + guild.id + "/" + guild.icon + ".png?size=96";
      element.append(image);
    } else {
      element.textContent = (guild.name || "?").slice(0, 1).toUpperCase();
    }

    if (currentGuild && currentGuild.id === guild.id) element.classList.add("selected");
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
    $("serverInfo").textContent = guild.name + " · " + channels.length + " channels returned.";
  } catch (error) {
    $("serverInfo").textContent = "Could not load channels: " + error.message;
    $("channelList").textContent = error.message;
  }
}

function renderChannels(channels) {
  const container = $("channelList");
  container.innerHTML = "";

  const categories = channels
    .filter(channel => channel.type === 4)
    .sort((a, b) => (a.position || 0) - (b.position || 0));

  const textChannels = channels
    .filter(channel => [0, 5, 10, 11, 12, 15].includes(channel.type))
    .sort((a, b) => (a.position || 0) - (b.position || 0));

  if (!textChannels.length) {
    container.textContent = "No text channels were returned. Check the bot's channel permissions.";
    return;
  }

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

  const categoryIds = new Set(categories.map(category => category.id));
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

  if (!container.children.length) textChannels.forEach(addChannel);
}

async function openChannel(id, name, element) {
  currentChannel = id;

  $("channelName").textContent = name;
  $("welcome").classList.add("hidden");
  $("messages").classList.remove("hidden");
  $("composer").classList.remove("hidden");
  $("messageInput").placeholder = "Message #" + name;

  document.querySelectorAll("#channelList .channel").forEach(item => item.classList.remove("active"));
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

      const messageContent = document.createElement("div");
      messageContent.className = "message-content";
      messageContent.textContent = message.content || (message.attachments?.length ? "[Attachment]" : "[No text content]");

      body.append(header, messageContent);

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
    let data;

    try {
      data = await api("/status");
    } catch (firstError) {
      if (!activeBotId) throw firstError;
      activeBotId = null;
      saveActiveBot();
      data = await api("/status");
    }

    activeBotId = data.bot.id;
    saveActiveBot();
    await startDashboard(data.bot, data.accounts || []);
  } catch {
    // No active session: keep the token login screen visible.
  }
})();
