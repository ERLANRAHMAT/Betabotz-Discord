import { Client, GatewayIntentBits } from "discord.js";
import config from "./config.js";
import loadPlugins from "./handlers/plugin-loader.js";
import registerDiscordEvents from "./handlers/discord-events.js";
import { reportError } from "./handlers/error-reporter.js";

if (!config.token) {
  throw new Error("DISCORD_BOT_TOKEN is required. Add it to your .env file.");
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildVoiceStates,
  ],
});

await loadPlugins(client);
registerDiscordEvents(client);

process.on("unhandledRejection", async (error) => {
  await reportError(client, error, { source: "unhandled rejection" });
  client.destroy();
  process.exit(1);
});

process.on("uncaughtException", async (error) => {
  await reportError(client, error, { source: "uncaught exception" });
  client.destroy();
  process.exit(1);
});

try {
  await client.login(config.token);
} catch (error) {
  await reportError(client, error, { source: "Discord login" });
  client.destroy();
  process.exitCode = 1;
}
