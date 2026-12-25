import "dotenv/config";

const botName = process.env.BOT_NAME?.trim() || "AQUABOT";
const ownerName = process.env.OWNER_NAME?.trim() || botName;

const config = {
  botName,
  ownerName,
  ownerID: ownerName,
  ownerId: process.env.DISCORD_OWNER_ID?.trim() || "",
  api: {
    baseUrl:
      process.env.API_BASE_URL?.trim() ||
      "https://api.aniqu.site/api/proxy",
    apiKey: process.env.API_KEY_DANA || "",
  },
  token: process.env.DISCORD_BOT_TOKEN || "",
  prefix: process.env.DISCORD_PREFIX?.trim() || "!",
  clientId: process.env.DISCORD_CLIENT_ID?.trim() || "",
  guildID: process.env.DISCORD_GUILD_ID?.trim() || "",
  errorReportChannelId:
    process.env.DISCORD_ERROR_REPORT_CHANNEL_ID?.trim() || "",
  apikey_lann: process.env.API_KEY_LANN || "",
  apikey_dana: process.env.API_KEY_DANA || "",
  menuPublic: process.env.MENU_PUBLIC?.toLowerCase() === "true",
};

export default config;
