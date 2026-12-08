const $ = id => document.getElementById(id);
let guilds = [], currentGuild = null, currentChannel = null, poll = null, guildPoll = null, gatewayPoll = null, channels = [];

async function api(path, options = {}) {
  const response = await fetch("/api" + path, {
    ...options,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}

$("connect").onclick = async () => {
  const token = $("botToken").value.trim();
  $("loginError").textContent = "Connecting…";
  try {
    const response = await fetch("/api/connect", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botToken: token })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Connection failed");
    $("botToken").value = "";
    await start(data.bot);
  } catch (error) {
    $("loginError").textContent = error.message;
  }
};

async function start(bot) {
  $("login").classList.add("hidden");
  $("app").classList.remove("hidden");
  $("botName").textContent = bot.username || "BOT";
  $("serverIcons").innerHTML = '<div class="empty-servers">Connecting to Discord…</div>';

  try {
    await api("/gateway/start", { method: "POST", body: "{}" });
  } catch (error) {
    $("serverIcons").innerHTML = '<div class="empty-servers">Gateway: ' + escapeHtml(error.message) + '</div>';
  }

  await refreshGuilds();
  await refreshGatewayStatus();
  clearInterval(guildPoll);
  clearInterval(gatewayPoll);
  guildPoll = setInterval(refreshGuilds, 5000);
  gatewayPoll = setInterval(refreshGatewayStatus, 5000);
  renderDMs();
}

async function refreshGatewayStatus() {
  try {
    const status = await api("/gateway/status");
    const state = status.connected ? "Gateway connected" : "Gateway disconnected";
    $("serverInfo").textContent = state + " · " + status.guildCount + " servers received" +
      (status.sessionReady ? "" : " · waiting for Discord READY");
  } catch (error) {
    $("serverInfo").textContent = "Gateway status error: " + error.message;
  }
}

async function refreshGuilds() {
  try {
    const latest = await api("/guilds");
    guilds = latest;
    renderGuilds();
  } catch (error) {
    $("serverIcons").innerHTML = '<div class="empty-servers">' + escapeHtml(error.message) + '</div>';
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function renderGuilds() {
  $("serverIcons").innerHTML = "";
  if (!guilds.length) {
    $("serverIcons").innerHTML = '<div class="empty-servers">Waiting for servers…</div>';
    return;
  }
  guilds.forEach(guild => {
    const element = document.createElement("div");
    element.className = "server";
    element.title = guild.name;
    element.textContent = (guild.name || "?").slice(0, 1).toUpperCase();
    element.onclick = () => openGuild(guild);
    $("serverIcons").append(element);
  });
}

function renderDMs() {
  $("dmList").innerHTML = "";
  api("/dms").then(items => items.forEach(channel => {
    const element = document.createElement("div");
    element.className = "channel";
    const icon = document.createElement("span");
    icon.className = "hash";
    icon.textContent = "＠";
    const label = document.createElement("span");
    label.textContent = channel.name || "Direct Message";
    element.append(icon, label);
    element.onclick = () => openChannel(channel.id, channel.name || "Direct Message");
    $("dmList").append(element);
  })).catch(() => {});
}

async function openGuild(guild) {
  currentGuild = guild;
  currentChannel = null;
  $("serverName").textContent = guild.name;
  $("serverInfo").textContent = guild.name;
  $("channelList").textContent = "Loading channels…";
  document.querySelectorAll("#serverIcons .server").forEach(element => element.classList.remove("selected"));
  try {
    channels = await api("/guilds/" + guild.id + "/channels");
    $("channelList").innerHTML = "";
    channels
      .filter(channel => channel.type === 0 || channel.type === 5 || channel.type === 15)
      .sort((a, b) => (a.position || 0) - (b.position || 0))
      .forEach(channel => {
        const element = document.createElement("div");
        element.className = "channel";
        const icon = document.createElement("span");
        icon.className = "hash";
        icon.textContent = "#";
        const label = document.createElement("span");
        label.textContent = channel.name;
        element.append(icon, label);
        element.onclick = () => openChannel(channel.id, channel.name, element);
        $("channelList").append(element);
      });
    if (!$("channelList").children.length) $("channelList").textContent = "No accessible text channels.";
  } catch (error) {
    $("channelList").textContent = error.message;
  }
}

async function openChannel(id, name, element) {
  currentChannel = id;
  $("channelName").textContent = name;
  $("welcome").classList.add("hidden");
  $("messages").classList.remove("hidden");
  $("composer").classList.remove("hidden");
  $("messageInput").placeholder = "Message #" + name;
  document.querySelectorAll(".channel").forEach(item => item.classList.remove("active"));
  if (element) element.classList.add("active");
  await loadMessages();
  clearInterval(poll);
  poll = setInterval(loadMessages, 5000);
}

async function loadMessages() {
  if (!currentChannel) return;
  try {
    const data = await api("/channels/" + currentChannel + "/messages?limit=60");
    const box = $("messages");
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 100;
    box.innerHTML = "";
    data.reverse().forEach(message => {
      const row = document.createElement("div");
      row.className = "message";
      const avatar = document.createElement("div");
      avatar.className = "avatar";
      avatar.textContent = (message.author.username || "?").slice(0, 1).toUpperCase();
      const body = document.createElement("div");
      body.className = "message-body";
      const head = document.createElement("div");
      head.className = "message-head";
      const username = document.createElement("b");
      username.textContent = message.author.username;
      const time = document.createElement("small");
      time.textContent = new Date(message.timestamp).toLocaleString();
      head.append(username, time);
      const content = document.createElement("div");
      content.className = "message-content";
      content.textContent = message.content || "[attachment / embed]";
      body.append(head, content);
      row.append(avatar, body);
      box.append(row);
    });
    if (atBottom) box.scrollTop = box.scrollHeight;
  } catch (error) {
    console.error(error);
  }
}

$("composer").onsubmit = async event => {
  event.preventDefault();
  const input = $("messageInput");
  const content = input.value.trim();
  if (!content || !currentChannel) return;
  input.value = "";
  try {
    await api("/channels/" + currentChannel + "/messages", {
      method: "POST",
      body: JSON.stringify({ content })
    });
    await loadMessages();
  } catch (error) {
    alert(error.message);
    input.value = content;
  }
};

$("logout").onclick = async () => {
  await fetch("/api/logout", { method: "POST", credentials: "same-origin" });
  location.reload();
};

(async () => {
  try {
    const data = await api("/status");
    await start(data.bot);
  } catch {}
})();
