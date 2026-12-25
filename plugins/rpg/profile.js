import { EmbedBuilder, SlashCommandBuilder, MessageFlags } from 'discord.js';
import api from '../../services/api-handler.js';
import { expForNextLevel } from '../../services/level-handler.js';

const PAJAK_MAX_TIER_MONTHS = 6; // > 5 bulan = Mahasultan Donatur

const PAJAK_TIERS = [
  { min: 1, name: 'Sultan pajak' },
  { min: 2, name: 'Sultan pajak 2' },
  { min: 3, name: 'Sultan pajak 3' },
  { min: 4, name: 'Sultan pajak 4' },
  { min: 5, name: 'Sultan Donatur' },
  { min: 6, name: 'Mahasultan Donatur' }
];

const PAJAK_BADGE_META = {
  'Sultan pajak': { emoji: '💸', color: 0x3498db },
  'Sultan pajak 2': { emoji: '💵', color: 0x2ecc71 },
  'Sultan pajak 3': { emoji: '💰', color: 0x1abc9c },
  'Sultan pajak 4': { emoji: '💎', color: 0x9b59b6 },
  'Sultan Donatur': { emoji: '🏅', color: 0xe67e22 },
  'Mahasultan Donatur': { emoji: '👑', color: 0xf1c40f }
};

function toNonNegNum(value, fallback = 0) {
  if (value === undefined || value === null) return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function fmt(value) {
  return Math.floor(Number(value ?? 0)).toLocaleString('id-ID');
}

/**
 * Membuat progress bar teks sederhana dengan proteksi pembagian nol / NaN.
 */
function createProgressBar(currentValue, maxValue, size = 10) {
  const safeMax = Number.isFinite(Number(maxValue)) && Number(maxValue) > 0 ? Number(maxValue) : 1;
  const safeCur = Number.isFinite(Number(currentValue)) ? Number(currentValue) : 0;
  const percentage = Math.max(0, Math.min(1, safeCur / safeMax));
  const progress = Math.round(size * percentage);
  const emptyProgress = size - progress;
  return `\`[${'█'.repeat(progress)}${'▒'.repeat(emptyProgress)}]\``;
}

/**
 * Menyelaraskan tampilan pajak dengan getPajakBadge() di backend Go.
 */
function getPajakDisplay(userData) {
  const count = toNonNegNum(userData?.pajakCount, 0);
  const done = Boolean(userData?.pajakDone);

  // Utamakan nilai pajakBadge dari backend Go, fallback jika belum terisi
  let badge = typeof userData?.pajakBadge === 'string' ? userData.pajakBadge.trim() : '';
  if (!badge && count > 0) {
    if (count === 1) badge = 'Sultan pajak';
    else if (count === 2) badge = 'Sultan pajak 2';
    else if (count === 3) badge = 'Sultan pajak 3';
    else if (count === 4) badge = 'Sultan pajak 4';
    else if (count === 5) badge = 'Sultan Donatur';
    else badge = 'Mahasultan Donatur';
  }

  const meta = PAJAK_BADGE_META[badge] || null;
  const emoji = meta?.emoji || '🏛️';
  const badgeTag = badge ? `${emoji} ${badge}` : '';
  const statusText = done ? '✅ Sudah' : '⏳ Belum';
  const nextTier = PAJAK_TIERS.find(t => t.min > count) || null;
  const isMaxTier = badge === 'Mahasultan Donatur' || count >= PAJAK_MAX_TIER_MONTHS;

  return {
    count,
    done,
    badge,
    emoji,
    badgeTag,
    statusText,
    nextTier,
    isMaxTier,
    color: meta?.color ?? 0x9b59b6
  };
}

export default {
  data: new SlashCommandBuilder()
    .setName('profile')
    .setDescription('Menampilkan profil dan statistik RPG Anda atau pengguna lain.')
    .addUserOption(option =>
      option
        .setName('user')
        .setDescription('Pengguna yang profilnya ingin dilihat (opsional)')
        .setRequired(false)
    ),

  category: 'rpg',

  /**
   * @param {import('discord.js').ChatInputCommandInteraction} interaction
   * @param {import('discord.js').Client} client
   */
  async execute(interaction, client) {
    const targetUser = interaction.options.getUser('user') || interaction.user;

    if (targetUser.bot) {
      return interaction.reply({
        content: '🤖 Bot tidak memiliki profil RPG.',
        flags: MessageFlags.Ephemeral
      });
    }

    await interaction.deferReply();

    try {
      const userData = await api.getUser(targetUser.id, targetUser.username);
      if (!userData || typeof userData !== 'object') {
        throw new Error('Data pengguna tidak valid.');
      }

      const rpg = userData.rpg && typeof userData.rpg === 'object' ? userData.rpg : {};
      const level = toNonNegNum(rpg.level, 1);
      const health = toNonNegNum(rpg.health, 100);
      const mana = toNonNegNum(rpg.mana, 50);
      const exp = toNonNegNum(rpg.exp, 0);

      const rawReq = Number(expForNextLevel(level));
      const requiredExp = Number.isFinite(rawReq) && rawReq > 0 ? Math.ceil(rawReq) : 1;
      const expProgress = createProgressBar(exp, requiredExp, 10);

      const role = typeof userData.role === 'string' && userData.role.trim()
        ? userData.role.trim()
        : 'Member';
      const money = toNonNegNum(userData.money, 0);
      const limit = toNonNegNum(userData.limit, 0);

      const pajak = getPajakDisplay(userData);
      const pajakProgressText = pajak.isMaxTier
        ? `\`${fmt(pajak.count)}\` bulan *(tier tertinggi tercapai)*`
        : `${createProgressBar(pajak.count, PAJAK_MAX_TIER_MONTHS, 6)} \`${fmt(pajak.count)}/${PAJAK_MAX_TIER_MONTHS}\` bulan` +
          (pajak.nextTier ? ` *(berikutnya: ${pajak.nextTier.name})*` : '');

      const pajakLines = [
        `• **Badge:** ${pajak.badgeTag || '*Belum ada*'}`,
        `• **Siklus Bulan Ini:** ${pajak.statusText}`,
        `• **Total Bayar:** ${pajakProgressText}`
      ];

      const descParts = [];
      if (pajak.badgeTag) {
        descParts.push(`**${pajak.badgeTag}**`);
      }

      const jailUntil = Number(userData.jail?.until);
      if (userData.jail?.status && Number.isFinite(jailUntil) && jailUntil > 0 && Date.now() < jailUntil) {
        descParts.push(`⛓️ Sedang di penjara *(bebas <t:${Math.floor(jailUntil / 1000)}:R>)*`);
      }

      const embed = new EmbedBuilder()
        .setColor(pajak.color)
        .setTitle(`⚔️ Profil RPG: ${targetUser.username}`)
        .setThumbnail(targetUser.displayAvatarURL())
        .addFields(
          { name: '🌟 Level', value: `\`${fmt(level)}\``, inline: true },
          { name: '❤️ Health', value: `\`${fmt(health)}\``, inline: true },
          { name: '💧 Mana', value: `\`${fmt(mana)}\``, inline: true },
          {
            name: '✨ Experience (XP)',
            value: `${expProgress} \`${fmt(exp)} / ${fmt(requiredExp)}\``,
            inline: false
          },
          { name: '👤 Pangkat', value: `\`${role}\``, inline: true },
          { name: '💰 Money', value: `Rp ${fmt(money)}`, inline: true },
          { name: '🎟️ Limit', value: `\`${fmt(limit)}\``, inline: true },
          { name: '🏛️ Status Pajak', value: pajakLines.join('\n'), inline: false }
        )

      if (descParts.length > 0) {
        embed.setDescription(descParts.join('\n'));
      }

      await interaction.editReply({ embeds: [embed] });
    } catch (error) {
      console.error('[PROFILE CMD ERROR]', error);
      await interaction.editReply(`❌ Gagal mengambil profil: ${error.message}`).catch(() => {});
    }
  }
};