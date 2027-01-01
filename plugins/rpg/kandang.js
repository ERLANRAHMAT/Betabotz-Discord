import { EmbedBuilder } from 'discord.js';
import api from '../../services/api-handler.js';

const LOW_DURABILITY_THRESHOLD = 6;

const ANIMAL_DEFS = [
  { key: 'ayam', label: 'Ayam', emoji: '🐓' },
  { key: 'babi', label: 'Babi', emoji: '🐖' },
  { key: 'sapi', label: 'Sapi', emoji: '🐄' },
  { key: 'kambing', label: 'Kambing', emoji: '🐐' },
  { key: 'kerbau', label: 'Kerbau', emoji: '🐃' }
];

const EQUIPMENT_NAMES = {
  sword: ['Tidak Punya', 'Wooden Sword', 'Iron Sword', 'Gold Sword', 'Diamond Sword', 'Netherite Sword', 'Crystal Sword', 'Obsidian Sword', 'Netherite Sword', 'Wither Sword', 'Dragon Sword', 'Hacker Sword', 'GOD Sword'],
  bow: ['Tidak Punya', 'Wood Bow', 'Iron Bow', 'Gold Bow', 'Diamond Bow', 'Netherite Bow', 'Crystal Bow', 'Obsidian Bow', 'Netherite Bow', 'Wither Bow', 'Dragon Bow', 'Hacker Bow', 'GOD Bow']
};

function fmt(value) {
  return Number(value ?? 0).toLocaleString('id-ID');
}

function getEquipmentName(type, level) {
  const list = EQUIPMENT_NAMES[type];
  if (!list) return 'Tidak Diketahui';
  const idx = Number(level ?? 0);
  if (!Number.isFinite(idx) || idx <= 0) return list[0];
  return list[idx] || `Tier ${idx}`;
}

function formatEquipmentLine(emoji, label, type, levelRaw, durabilityRaw) {
  const level = Number(levelRaw ?? 0);
  const name = getEquipmentName(type, level);

  if (level <= 0) {
    return `${emoji} **${label}:** \`${fmt(level)}\` *(${name})*`;
  }

  let line = `${emoji} **${label}:** \`${fmt(level)}\` *(${name})*`;
  if (durabilityRaw !== undefined && durabilityRaw !== null) {
    const durability = Number(durabilityRaw);
    let statusTag = '';
    if (durability <= 0) statusTag = ' ⚠️ *Rusak*';
    else if (durability <= LOW_DURABILITY_THRESHOLD) statusTag = ' *Menipis*';
    line += `\n└ Durability: \`${fmt(durability)}\`${statusTag}`;
  }

  return line;
}

export default {
  prefix: 'kandang',
  category: 'rpg',
  aliases: [],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const targetUser = message.mentions.users.first() || message.author;

    try {
      message.channel?.sendTyping?.().catch(() => {});

      const userData = await api.getUser(targetUser.id, targetUser.username);
      if (!userData || typeof userData !== 'object') {
        throw new Error('Data pengguna tidak valid.');
      }

      let totalAnimals = 0;
      let ownedTypes = 0;

      const animalLines = ANIMAL_DEFS.map(({ key, label, emoji }) => {
        const count = Number(userData[key] ?? 0);
        totalAnimals += count;
        if (count > 0) ownedTypes += 1;
        return `${emoji} **${label}:** \`${fmt(count)}\``;
      });

      const equipmentLines = [
        formatEquipmentLine('⚔️', 'Sword', 'sword', userData.sword, userData.sworddurability),
        formatEquipmentLine('🏹', 'Bow', 'bow', userData.bow, userData.bowdurability)
      ];

      const summaryLines = [
        `📦 **Total Ternak:** \`${fmt(totalAnimals)}\` ekor • **Jenis:** \`${ownedTypes}/${ANIMAL_DEFS.length}\``
      ];
      if (totalAnimals === 0) {
        summaryLines.push('_Kandang masih kosong._');
      }

      const embed = new EmbedBuilder()
        .setColor(totalAnimals > 0 ? 0x52b788 : 0x95a5a6)
        .setAuthor({
          name: `Kandang Hewan • ${targetUser.username}`,
          iconURL: targetUser.displayAvatarURL()
        })
        .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
        .setDescription(summaryLines.join('\n'))
        .addFields(
          {
            name: '🐾 Hewan Ternak',
            value: animalLines.join('\n'),
            inline: true
          },
          {
            name: '⚔️ Peralatan',
            value: equipmentLines.join('\n'),
            inline: true
          }
        )
        .setTimestamp()
        .setFooter({ text: 'Data diambil dari database RPG' });

      await message.reply({ embeds: [embed] });
    } catch (error) {
      console.error('[KANDANG CMD ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan saat mengambil data kandang: ${error.message}`).catch(() => {});
    }
  }
};