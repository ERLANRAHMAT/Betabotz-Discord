import { EmbedBuilder } from 'discord.js';
import api from '../../services/api-handler.js';

// [DIPERBARUI] Mengimpor handler API Anda, bukan database lokal

export default {
  prefix: "balance",
  category: "economy",
  aliases: ["bal", "money", "limit", "diamond"],
  
  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const targetUser = message.mentions.users.first() || message.author;
    const processingMsg = await message.reply(`🔍 Mengambil data dompet untuk **${targetUser.username}**...`);

    try {
        const userData = await api.getUser(targetUser.id, targetUser.username);
        const money = userData.money || 0;
        const limit = userData.limit || 0;
        const diamond = userData.diamond || 0;

        // isid ari embed yang akan dikirimkan ke user
        const embed = new EmbedBuilder()
            .setColor(0xF1C40F)
            .setTitle(`🏦 Dompet Milik ${targetUser.username}`)
            .setThumbnail(targetUser.displayAvatarURL())
            .addFields(
                { name: '💰 Uang (Money)', value: `Rp ${money.toLocaleString('id-ID')}`, inline: true },
                { name: '🎟️ Limit', value: `${limit.toLocaleString('id-ID')}`, inline: true },
                { name: '💎 diamond', value: `${diamond.toLocaleString('id-ID')}`, inline: true }
            )
            .setFooter({ text: `!inventiry untuk melihat isi dari tas`})
            .setTimestamp();
        await processingMsg.edit({ content: null, embeds: [embed] });

    } catch (error) {
        console.error("[BALANCE CMD ERROR]", error);
        await processingMsg.edit(`❌ Terjadi kesalahan saat mengambil data dompet: ${error.message}`);
    }
  },
};