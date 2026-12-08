import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const rl = createInterface({ input: stdin, output: stdout });
const run = (args, input) => {
  const result = spawnSync("npx", args, {
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"]
  });
  if (result.stdout) stdout.write(result.stdout);
  if (result.stderr) stdout.write(result.stderr);
  if (result.status !== 0) throw new Error(`Command failed: npx ${args.join(" ")}`);
  return result.stdout || "";
};

try {
  console.log("\nSHARKDEV Discord Dashboard setup\n");
  console.log("Your Cloudflare login and D1 database are already configured.\n");
  console.log("This version does not use a separate dashboard password. Keep your bot token private.\n");
  const encryptionKey = randomBytes(32).toString("base64");
  const bridgeSecret = randomBytes(32).toString("hex");

  console.log("\nCreating private encryption key...");
  run(["wrangler", "secret", "put", "ENCRYPTION_KEY", "--config", "./wrangler.toml"], encryptionKey + "\n");
  console.log("\nCreating private bot-bridge key...");
  run(["wrangler", "secret", "put", "BRIDGE_SECRET", "--config", "./wrangler.toml"], bridgeSecret + "\n");

  console.log("\nDeploying your dashboard...");
  const deployOutput = run(["wrangler", "deploy", "--config", "./wrangler.toml"]);
  const url = deployOutput.match(/https:\/\/[^\s]+\.workers\.dev/)?.[0] || "ADD_YOUR_WORKERS_DEV_URL_HERE";
  writeFileSync("bridge-setup.txt", `DASHBOARD_SYNC_URL=${url}\nDASHBOARD_BRIDGE_SECRET=${bridgeSecret}\n`, { mode: 0o600 });

  console.log("\nSetup complete.");
  console.log(`Dashboard: ${url}`);
  console.log("A private bridge-setup.txt file was created in this folder.");
  console.log("Keep it private. You will need its two values when connecting your existing discord.py bot.");
} catch (error) {
  console.error("\nSetup stopped:", error.message);
  process.exitCode = 1;
} finally {
  rl.close();
}
