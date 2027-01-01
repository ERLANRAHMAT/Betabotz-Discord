import { EmbedBuilder } from 'discord.js';
import api from '../../services/api-handler.js';

const activeRequests = new Set(); // Anti-spam / race condition lock per userId

const COOLDOWN_MS = 15 * 60 * 1000; // 15 menit
const DURABILITY_COST = 5;
const LOW_DURABILITY_THRESHOLD = 6;
const MIN_WOOD = 5;
const MAX_WOOD = 49; // Setara Math.floor(Math.random() * 45) + 5

const TREE_TIERS = [
  { min: 40, name: 'Pohon Jati Tua', emoji: '🌳', color: 0x27ae60 },
  { min: 25, name: 'Pohon Pinus Lebat', emoji: '🌲', color: 0x2ecc71 },
  { min: 15, name: 'Pohon Palem', emoji: '🌴', color: 0x52b788 },
  { min: 0,  name: 'Ranting Pohon Kecil', emoji: '🌿', color: 0x9c6644 }
];

function getTreeTier(amount) {
  return TREE_TIERS.find(tier => amount >= tier.min) || TREE_TIERS[TREE_TIERS.length - 1];
}

function formatTime(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (hours > 0) parts.push(`${hours} jam`);
  if (minutes > 0) parts.push(`${minutes} menit`);
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds} detik`);
  return parts.join(' ');
}

function buildHelpEmbed(invoked) {
  return new EmbedBuilder()
    .setColor(0x3498db)
    .setTitle('🪓 Panduan Nebang Pohon')
    .setDescription(
      `Ketik \`${invoked}\` untuk pergi ke hutan dan menebang pohon secara langsung.`
    )
    .addFields(
      {
        name: 'Aturan & Hasil',
        value:
          `• Syarat: memiliki **axe** dengan durability **> 0** (\`!craft axe\`)\n` +
          `• Hasil: **${MIN_WOOD}–${MAX_WOOD}** 🪵 Kayu (tergantung ukuran pohon)\n` +
          `• Durability Axe: **-${DURABILITY_COST}** per tebangan (sisa 1 tetap bisa dipakai 1× lalu habis di 0)\n` +
          '• Cooldown: **15 menit**'
      },
      {
        name: 'Ukuran Pohon',
        value:
          '• 🌿 Ranting Pohon Kecil (5–14 Kayu)\n' +
          '• 🌴 Pohon Palem (15–24 Kayu)\n' +
          '• 🌲 Pohon Pinus Lebat (25–39 Kayu)\n' +
          '• 🌳 Pohon Jati Tua (40–49 Kayu)'
      }
    );
}

async function saveUserWithRetry(userId, userData) {
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await api.updateUser(userId, userData);
      return;
    } catch (err) {
      lastError = err;
      if (attempt === 1) {
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
  }
  throw lastError || new Error('Gagal menyimpan data ke database.');
}

export default {
  prefix: 'nebang',
  category: 'rpg',
  aliases: [],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!nebang';
    if (args[0]?.toLowerCase() === 'help') {
      return message.reply({ embeds: [buildHelpEmbed(invoked)] });
    }

    const authorId = message.author.id;
    const authorUsername = message.author.username;

    if (activeRequests.has(authorId)) {
      return message.reply('⏳ Tebanganmu masih diproses, tunggu sebentar.');
    }

    activeRequests.add(authorId);

    try {
      message.channel?.sendTyping?.().catch(() => {});

      const userData = await api.getUser(authorId, authorUsername);
      if (!userData || typeof userData !== 'object') {
        throw new Error('Data pengguna tidak valid.');
      }

      if (Number(userData.axe || 0) <= 0) {
        return message.reply(
          '🪓 Kamu tidak punya axe! Buat satu di `!craft axe` untuk bisa menebang pohon.'
        );
      }

      const currentDurability = Number(userData.axedurability || 0);
      if (currentDurability <= 0) {
        return message.reply(
          '❗ Axe-mu sudah rusak dan tidak bisa digunakan lagi. Buat yang baru di `!craft axe`.'
        );
      }

      const now = Date.now();
      const lastNebang = Number(userData.lastnebang || 0);
      if (now - lastNebang < COOLDOWN_MS) {
        const remainingMs = COOLDOWN_MS - (now - lastNebang);
        const readyUnix = Math.floor((lastNebang + COOLDOWN_MS) / 1000);
        return message.reply(
          '🌲 Kamu sudah menebang pohon, axe perlu diistirahatkan.\n' +
          `Kembali dalam **${formatTime(remainingMs)}** (<t:${readyUnix}:R>).`
        );
      }

      const kayuGained = Math.floor(Math.random() * (MAX_WOOD - MIN_WOOD + 1)) + MIN_WOOD;
      const tier = getTreeTier(kayuGained);
      const dCost = Math.min(DURABILITY_COST, currentDurability);
      const newKayu = Number(userData.kayu || 0) + kayuGained;
      const newDurability = Math.max(0, currentDurability - dCost);
      const finishTime = Date.now();

      userData.kayu = newKayu;
      userData.axedurability = newDurability;
      userData.lastnebang = finishTime;

      await saveUserWithRetry(authorId, userData);

      const nextReadyUnix = Math.floor((finishTime + COOLDOWN_MS) / 1000);

      let description = `Kamu menebang ${tier.emoji} **${tier.name}** dan mendapatkan **+${kayuGained}** 🪵 Kayu.`;
      let embedColor = tier.color;
      let durabilityText = `🪓 **${newDurability}** (-${dCost})`;

      if (newDurability === 0) {
        embedColor = 0xe67e22;
        durabilityText += ' *(Habis)*';
        description += '\n\n⚠️ **Axe kamu rusak setelah tebangan ini!** Buat baru di `!craft axe` sebelum menebang lagi.';
      } else if (newDurability <= LOW_DURABILITY_THRESHOLD) {
        durabilityText += ' *(Menipis)*';
        description += '\n\n⚠️ Durability axe mulai menipis — siapkan bahan untuk `!craft axe`.';
      }

      const resultEmbed = new EmbedBuilder()
        .setColor(embedColor)
        .setTitle('🪓 Selesai Menebang!')
        .setAuthor({
          name: authorUsername,
          iconURL: message.author.displayAvatarURL()
        })
        .setDescription(description)
        .addFields(
          {
            name: 'Total Kayu',
            value: `🪵 **${newKayu.toLocaleString('id-ID')}**`,
            inline: true
          },
          {
            name: 'Durability Axe',
            value: durabilityText,
            inline: true
          },
          {
            name: 'Bisa Nebang Lagi',
            value: `<t:${nextReadyUnix}:R>`,
            inline: true
          }
        )
        .setFooter({ text: `Ketik ${invoked} help untuk panduan • Cooldown 15 menit` });

      await message.reply({ embeds: [resultEmbed] });
    } catch (error) {
      console.error('[NEBANG CMD ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan saat menebang: ${error.message}`).catch(() => {});
    } finally {
      activeRequests.delete(authorId);
    }
  }
};