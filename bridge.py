"""
Add this bridge to your EXISTING discord.py bot.
Install dependency if needed: python -m pip install aiohttp
Set DASHBOARD_SYNC_URL to your deployed Worker URL (e.g. https://sharkdev-discord-dashboard.<account>.workers.dev)
Set DASHBOARD_BRIDGE_SECRET to the same value as the Cloudflare BRIDGE_SECRET secret.
"""
import os
import aiohttp
import discord
from discord.ext import tasks

DASHBOARD_SYNC_URL = os.getenv("DASHBOARD_SYNC_URL", "").rstrip("/")
DASHBOARD_BRIDGE_SECRET = os.getenv("DASHBOARD_BRIDGE_SECRET", "")

async def sync_dashboard_guilds(bot: discord.Client):
    if not DASHBOARD_SYNC_URL or not DASHBOARD_BRIDGE_SECRET:
        print("[Dashboard bridge] Set DASHBOARD_SYNC_URL and DASHBOARD_BRIDGE_SECRET.")
        return
    payload = {"guilds": [
        {"id": str(g.id), "name": g.name, "icon": str(g.icon.url) if g.icon else None,
         "member_count": g.member_count}
        for g in bot.guilds
    ]}
    headers = {"X-Bridge-Secret": DASHBOARD_BRIDGE_SECRET}
    async with aiohttp.ClientSession() as session:
        async with session.post(DASHBOARD_SYNC_URL + "/api/sync/guilds",
                                json=payload, headers=headers, timeout=20) as response:
            if response.status >= 300:
                print("[Dashboard bridge] Sync failed:", response.status, await response.text())
            else:
                print("[Dashboard bridge] Synced", len(payload["guilds"]), "servers.")

# In your existing bot's on_ready event, call:
# await sync_dashboard_guilds(bot)
#
# Also call it after the bot joins or leaves a server, or run this loop:
class DashboardGuildSync:
    def __init__(self, bot):
        self.bot = bot
        self.loop.start()

    @tasks.loop(minutes=5)
    async def loop(self):
        await self.bot.wait_until_ready()
        await sync_dashboard_guilds(self.bot)

    @loop.before_loop
    async def before_loop(self):
        await self.bot.wait_until_ready()
