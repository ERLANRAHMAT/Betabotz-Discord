import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags
} from 'discord.js';
import api from '../../services/api-handler.js';
import { expForNextLevel } from '../../services/level-handler.js';

const COLLECTOR_IDLE_MS = 90 * 1000;
const ACTIVITY_COOLDOWN_MS = 15 * 60 * 1000;
const LOW_DURABILITY_THRESHOLD = 6;

const EQUIPMENT_NAMES = {
  armor: ['Tidak Punya', 'Leather Armor', 'Iron Armor', 'Gold Armor', 'Diamond Armor', 'Emerald Armor', 'Crystal Armor', 'Obsidian Armor', 'Netherite Armor', 'Wither Armor', 'Dragon Armor', 'Hacker Armor', 'GOD Armor'],
  sword: ['Tidak Punya', 'Wooden Sword', 'Iron Sword', 'Gold Sword', 'Diamond Sword', 'Netherite Sword', 'Crystal Sword', 'Obsidian Sword', 'Netherite Sword', 'Wither Sword', 'Dragon Sword', 'Hacker Sword', 'GOD Sword'],
  fishingrod: ['Tidak Punya', 'Wood FishingRod', 'Iron FishingRod', 'Gold FishingRod', 'Diamond FishingRod', 'Netherite FishingRod', 'Crystal FishingRod', 'Obsidian FishingRod', 'Netherite FishingRod', 'Wither FishingRod', 'Dragon FishingRod', 'Hacker FishingRod', 'GOD FishingRod'],
  pickaxe: ['Tidak Punya', 'Wood Pickaxe', 'Iron Pickaxe', 'Gold Pickaxe', 'Diamond Pickaxe', 'Netherite Pickaxe', 'Crystal Pickaxe', 'Obsidian Pickaxe', 'Netherite Pickaxe', 'Wither Pickaxe', 'Dragon Pickaxe', 'Hacker Pickaxe', 'GOD Pickaxe'],
  katana: ['Tidak Punya', 'Wood Katana', 'Iron Katana', 'Gold Katana', 'Diamond Katana', 'Netherite Katana', 'Crystal Katana', 'Obsidian Katana', 'Netherite Katana', 'Wither Katana', 'Dragon Katana', 'Hacker Katana', 'GOD Katana'],
  axe: ['Tidak Punya', 'Wood Axe', 'Iron Axe', 'Gold Axe', 'Diamond Axe', 'Netherite Axe', 'Crystal Axe', 'Obsidian Axe', 'Netherite Axe', 'Wither Axe', 'Dragon Axe', 'Hacker Axe', 'GOD Axe'],
  bow: ['Tidak Punya', 'Wood Bow', 'Iron Bow', 'Gold Bow', 'Diamond Bow', 'Netherite Bow', 'Crystal Bow', 'Obsidian Bow', 'Netherite Bow', 'Wither Bow', 'Dragon Bow', 'Hacker Bow', 'GOD Bow']
};

function getEquipmentName(type, level) {
  const list = EQUIPMENT_NAMES[type];
  if (!list) return 'Tidak Diketahui';
  const idx = Number(level ?? 0);
  if (!Number.isFinite(idx) || idx <= 0) return list[0];
  return list[idx] || `Tier ${idx}`;
}

function fmt(value) {
  return Number(value ?? 0).toLocaleString('id-ID');
}

function renderBar(current, max, width = 10) {
  const safeMax = Math.max(1, max);
  const ratio = Math.max(0, Math.min(1, current / safeMax));
  const filled = Math.round(ratio * width);
  return `\`[${'█'.repeat(filled)}${'░'.repeat(width - filled)}]\``;
}

function formatEquipmentLine(emoji, label, type, levelRaw, durabilityRaw) {
  const level = Number(levelRaw ?? 0);
  const durability = Number(durabilityRaw ?? 0);
  const name = getEquipmentName(type, level);

  if (level <= 0) {
    return `${emoji} **${label}:** ${name} (\`${fmt(durability)}\`)`;
  }

  let statusTag = '';
  if (durability <= 0) statusTag = ' ⚠️ *Rusak*';
  else if (durability <= LOW_DURABILITY_THRESHOLD) statusTag = ' *Menipis*';

  return `${emoji} **${label}:** ${name} (\`${fmt(durability)}\`)${statusTag}`;
}

function formatCooldownLine(emoji, label, lastUsedRaw) {
  const lastUsed = Number(lastUsedRaw ?? 0);
  const readyAt = lastUsed + ACTIVITY_COOLDOWN_MS;
  if (!lastUsed || Date.now() >= readyAt) {
    return `${emoji} **${label}:** ✅ Siap`;
  }
  const unix = Math.floor(readyAt / 1000);
  return `${emoji} **${label}:** ⏳ <t:${unix}:R>`;
}

function buildMainEmbed(targetUser, userData) {
  const role = userData.role || 'Newbie';
  const level = Number(userData.rpg?.level ?? 1);
  const exp = Number(userData.rpg?.exp ?? 0);
  const requiredExp = expForNextLevel(level);
  const money = Number(userData.money ?? 0);
  const limit = Number(userData.limit ?? 0);

  const health = Number(userData.rpg?.health ?? 100);
  const stamina = Number(userData.stamina ?? 100);
  const mana = Number(userData.rpg?.mana ?? 50);

  const embedColor = health <= 0 ? 0xe74c3c : health <= 20 ? 0xe67e22 : 0x3498db;

  const hpNote = health <= 0 ? ' *(Kritis)*' : health <= 20 ? ' *(Rendah)*' : '';
  const staNote = stamina <= 0 ? ' *(Habis)*' : stamina <= 15 ? ' *(Rendah)*' : '';

  const description =
    `🏷️ **Peran:** ${role} • **Level:** \`${fmt(level)}\`\n` +
    `✨ **XP:** ${renderBar(exp, requiredExp)} \`${fmt(exp)} / ${fmt(requiredExp)}\``;

  const economyText =
    `💰 **Money:** \`${fmt(money)}\`\n` +
    `🎟️ **Limit:** \`${fmt(limit)}\``;

  const statusText =
    `❤️ **Health:** \`${fmt(health)}\`${hpNote}\n` +
    `⚡ **Stamina:** \`${fmt(stamina)}\`${staNote}\n` +
    `💧 **Mana:** \`${fmt(mana)}\``;

  const valuableText =
    `💎 **Diamond:** \`${fmt(userData.diamond)}\`\n` +
    `🟢 **Emerald:** \`${fmt(userData.emerald)}\`\n` +
    `🪙 **Emas:** \`${fmt(userData.emas)}\`\n` +
    `👑 **Legendary:** \`${fmt(userData.legendary)}\`\n` +
    `✨ **Mythic:** \`${fmt(userData.mythic)}\``;

  const materialText =
    `🔩 **Besi:** \`${fmt(userData.iron)}\`\n` +
    `🪵 **Kayu:** \`${fmt(userData.kayu)}\`\n` +
    `🪨 **Batu:** \`${fmt(userData.batu)}\`\n` +
    `🧪 **Potion:** \`${fmt(userData.potion)}\``;

  const equipmentText = [
    formatEquipmentLine('🛡️', 'Armor', 'armor', userData.armor, userData.armordurability),
    formatEquipmentLine('⚔️', 'Pedang', 'sword', userData.sword, userData.sworddurability),
    formatEquipmentLine('🪓', 'Kapak', 'axe', userData.axe, userData.axedurability),
    formatEquipmentLine('⛏️', 'Pickaxe', 'pickaxe', userData.pickaxe, userData.pickaxedurability),
    formatEquipmentLine('🎣', 'Pancingan', 'fishingrod', userData.fishingrod, userData.fishingroddurability)
  ].join('\n');

  return new EmbedBuilder()
    .setColor(embedColor)
    .setAuthor({
      name: `Profil RPG • ${targetUser.username}`,
      iconURL: targetUser.displayAvatarURL()
    })
    .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
    .setDescription(description)
    .addFields(
      { name: '👤 Informasi Dasar', value: economyText, inline: true },
      { name: '📊 Status', value: statusText, inline: true },
      { name: '\u200b', value: '\u200b', inline: true },
      { name: '💎 Tas — Mineral & Langka', value: valuableText, inline: true },
      { name: '🪵 Tas — Bahan & Item', value: materialText, inline: true },
      { name: '⚔️ Peralatan (Durability)', value: equipmentText, inline: false }
    )
    .setTimestamp()
    .setFooter({ text: 'Data diambil dari database RPG • Klik tombol untuk lihat cooldown & item lain' });
}

function buildExtraEmbed(targetUser, userData) {
  const cooldownText = [
    formatCooldownLine('⛏️', 'Tambang', userData.kerjasatu),
    formatCooldownLine('🗺️', 'Berpetualang', userData.lastadventure),
    formatCooldownLine('🪓', 'Nebang', userData.lastnebang)
  ].join('\n');

  const extraItemsText =
    `🪨 **Coal:** \`${fmt(userData.coal)}\`\n` +
    `📦 **Common:** \`${fmt(userData.common)}\`\n` +
    `🎁 **Uncommon:** \`${fmt(userData.uncommon)}\`\n` +
    `🗑️ **Sampah:** \`${fmt(userData.sampah)}\``;

  const extraEquipText = [
    formatEquipmentLine('🗡️', 'Katana', 'katana', userData.katana, userData.katanadurability),
    formatEquipmentLine('🏹', 'Bow', 'bow', userData.bow, userData.bowdurability)
  ].join('\n');

  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setAuthor({
      name: `Detail Ekstra • ${targetUser.username}`,
      iconURL: targetUser.displayAvatarURL()
    })
    .setThumbnail(targetUser.displayAvatarURL({ size: 256 }))
    .addFields(
      { name: '🕒 Cooldown Aktivitas', value: cooldownText, inline: true },
      { name: '📦 Loot Tambahan', value: extraItemsText, inline: true },
      { name: '🏹 Peralatan Lain', value: extraEquipText, inline: false }
    )
    .setTimestamp()
    .setFooter({ text: 'Data diambil dari database RPG • Tidak memakan request API tambahan' });
}

function buildButtons(activeTab, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('inv_main')
      .setLabel('Profil & Tas')
      .setEmoji('🎒')
      .setStyle(activeTab === 'main' ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(disabled || activeTab === 'main'),
    new ButtonBuilder()
      .setCustomId('inv_extra')
      .setLabel('Cooldown & Lainnya')
      .setEmoji('🕒')
      .setStyle(activeTab === 'extra' ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(disabled || activeTab === 'extra')
  );
}

export default {
  prefix: 'inventory',
  category: 'rpg',
  aliases: ['inv'],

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

      let activeTab = 'main';
      const replyMsg = await message.reply({
        embeds: [buildMainEmbed(targetUser, userData)],
        components: [buildButtons(activeTab, false)]
      });

      const collector = replyMsg.createMessageComponentCollector({
        componentType: ComponentType.Button,
        idle: COLLECTOR_IDLE_MS
      });

      collector.on('collect', async (interaction) => {
        if (interaction.user.id !== message.author.id) {
          return interaction.reply({
            content: 'Tombol ini hanya bisa digunakan oleh yang memanggil perintah.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        try {
          activeTab = interaction.customId === 'inv_extra' ? 'extra' : 'main';
          const embed = activeTab === 'extra'
            ? buildExtraEmbed(targetUser, userData)
            : buildMainEmbed(targetUser, userData);

          await interaction.update({
            embeds: [embed],
            components: [buildButtons(activeTab, false)]
          });
        } catch (err) {
          console.error('[INVENTORY INTERACTION ERROR]', err);
        }
      });

      collector.on('end', async () => {
        try {
          await replyMsg.edit({
            components: [buildButtons(activeTab, true)]
          });
        } catch (err) {
          if (err?.code !== 10008) {
            console.error('[INVENTORY END ERROR]', err.message);
          }
        }
      });
    } catch (error) {
      console.error('[INVENTORY CMD ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan saat mengambil data profil: ${error.message}`).catch(() => {});
    }
  }
};