import { EmbedBuilder, SlashCommandBuilder } from "discord.js";
import config from "../../config.js";
import { redactSecrets } from "../../handlers/error-reporter.js";

async function reply(context, content) {
  if (typeof context.isChatInputCommand === "function") {
    if (context.deferred || context.replied) {
      return context.editReply({ content });
    }
    return context.reply({ content, ephemeral: true });
  }
  return context.reply(content);
}

const reportCommand = {
  prefix: "lapor",
  category: "tools",
  aliases: ["report", "bugreport"],
  data: new SlashCommandBuilder()
    .setName("lapor")
    .setDescription("Laporkan masalah atau bug kepada pengelola bot.")
    .addStringOption((option) =>
      option
        .setName("pesan")
        .setDescription("Jelaskan masalah yang kamu temukan.")
        .setRequired(true)
        .setMaxLength(1000),
    ),

  async execute(context, args = []) {
    const isInteraction =
      typeof context.isChatInputCommand === "function";
    const description = (
      isInteraction ? context.options.getString("pesan") : args.join(" ")
    ).trim();

    if (!description) {
      return reply(
        context,
        `Jelaskan masalah yang ditemukan. Contoh: \`${config.prefix}lapor command menu tidak merespons\``,
      );
    }
    if (!config.errorReportChannelId) {
      return reply(
        context,
        "Fitur laporan belum dikonfigurasi. Silakan hubungi pengelola server.",
      );
    }

    const channel = await context.client.channels.fetch(
      config.errorReportChannelId,
    );
    if (!channel?.isTextBased()) {
      throw new Error(
        "DISCORD_ERROR_REPORT_CHANNEL_ID must refer to a text channel.",
      );
    }

    const user = context.user ?? context.author;
    const embed = new EmbedBuilder()
      .setColor(0x3498db)
      .setTitle("Laporan pengguna")
      .setDescription(redactSecrets(description).slice(0, 1000))
      .addFields(
        { name: "Pelapor", value: `${user.tag} (${user.id})` },
        {
          name: "Server",
          value: context.guild?.name
            ? `${context.guild.name} (${context.guild.id})`
            : "Direct message",
        },
        {
          name: "Channel",
          value: context.channelId || context.channel?.id || "Tidak diketahui",
        },
      )
      .setTimestamp();

    await channel.send({
      embeds: [embed],
      allowedMentions: { parse: [] },
    });

    return reply(context, "✅ Laporanmu sudah dikirim. Terima kasih!");
  },
};

export default reportCommand;
