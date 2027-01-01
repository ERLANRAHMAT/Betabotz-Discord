import { EmbedBuilder } from "discord.js";
import config from "../config.js";

let missingChannelWarningShown = false;

export function redactSecrets(value) {
  let text = String(value ?? "Unknown error");

  for (const [name, secret] of Object.entries(process.env)) {
    if (/(TOKEN|KEY|SECRET|PASSWORD)/i.test(name) && secret?.length >= 6) {
      text = text.replaceAll(secret, "[REDACTED]");
    }
  }

  return text
    .replace(
      /(api[_-]?key|token|authorization)(=|%3d|%3D|:|%3A)["']?[^&\s"'`]+/gi,
      "$1$2[REDACTED]",
    )
    .replace(/```/g, "'''");
}

function getErrorDetails(error) {
  if (error instanceof Error) {
    const details = [];
    const seen = new Set();
    let current = error;
    while (current instanceof Error && !seen.has(current)) {
      seen.add(current);
      details.push(current.stack || current.message);
      current = current.cause;
    }
    return details.join("\nCaused by:\n");
  }
  if (typeof error === "string") return error;

  try {
    return JSON.stringify(error, null, 2);
  } catch {
    return String(error);
  }
}

export async function reportError(client, error, context = {}) {
  const details = redactSecrets(getErrorDetails(error));
  console.error(`[${context.source || "BOT ERROR"}]`, details);

  if (!config.errorReportChannelId) {
    if (!missingChannelWarningShown) {
      console.warn(
        "[ERROR REPORT] Set DISCORD_ERROR_REPORT_CHANNEL_ID in .env to enable Discord error reports.",
      );
      missingChannelWarningShown = true;
    }
    return;
  }

  try {
    const channel = await client.channels.fetch(config.errorReportChannelId);
    if (!channel?.isTextBased()) {
      throw new Error(
        `Configured error report channel ${config.errorReportChannelId} is not a text channel.`,
      );
    }

    const embed = new EmbedBuilder()
      .setColor(0xe74c3c)
      .setTitle(`Bot error: ${context.source || "runtime"}`)
      .setDescription(`\`\`\`text\n${details.slice(0, 3600) || "No error details"}\n\`\`\``)
      .setTimestamp();

    const fields = [
      context.plugin && {
        name: "Plugin",
        value: redactSecrets(context.plugin).slice(0, 1024),
      },
      context.command && {
        name: "Command",
        value: redactSecrets(context.command).slice(0, 1024),
      },
      context.userId && {
        name: "Sender",
        value: `${context.sender ? `${context.sender} ` : ""}(${context.userId})`,
      },
      context.guildId && {
        name: "Server",
        value: `${context.guildName ? `${context.guildName} ` : ""}(${context.guildId})`,
      },
      context.channelId && {
        name: "Channel",
        value: `${context.channelName ? `#${context.channelName} ` : ""}(${context.channelId})`,
      },
    ].filter(Boolean);

    if (fields.length) embed.addFields(fields);
    await channel.send({
      embeds: [embed],
      allowedMentions: { parse: [] },
    });
  } catch (reportError) {
    console.error("[ERROR REPORT] Failed to send error report:", reportError);
  }
}

export default reportError;
