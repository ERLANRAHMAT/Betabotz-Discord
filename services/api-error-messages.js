import { EmbedBuilder } from "discord.js";
import { reportError } from "../handlers/error-reporter.js";

export async function sendApiProcessing(message, context = "API") {
  return message.reply({
    embeds: [
      new EmbedBuilder()
        .setColor(0x3498db)
        .setTitle("⏳ Memproses data")
        .setDescription(`Sedang memproses data dari ${context}...`),
    ],
  });
}

export async function sendApiError(message, error, context = "API") {
  await reportError(message.client, error, {
    source: `${context} API`,
    command: message.content?.slice(0, 1024),
    userId: message.author?.id,
    guildId: message.guildId,
    channelId: message.channelId,
  });

  return message.reply({
    embeds: [
      new EmbedBuilder()
        .setColor(0xe74c3c)
        .setTitle(`❌ ${context} error`)
        .setDescription(
          `Terjadi kesalahan saat memproses data dari ${context}. Silakan coba lagi nanti.`,
        ),
    ],
  });
}

export default { sendApiError, sendApiProcessing };
