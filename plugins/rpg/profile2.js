import { EmbedBuilder } from 'discord.js';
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

const MENTION_REGEX = /^<@!?(\d{17,20})>$/;
const SNOWFLAKE_REGEX = /^\d{17,20}$/;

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

async function resolveTarget(message, args) {
  const mentionIds = [];
  const otherTokens = [];

  for (const token of args) {
    const match = token.match(MENTION_REGEX);
    if (match) mentionIds.push(match[1]);
    else otherTokens.push(token);
  }

  const uniqueMentionIds = [...new Set(mentionIds)];
  if (uniqueMentionIds.length > 1) {
    return { error: 'Hanya bisa melihat profil **1 pemain** dalam satu perintah.' };
  }

  if (uniqueMentionIds.length === 1) {
    const targetId = uniqueMentionIds[0];
    let targetUser = message.mentions.users.get(targetId) || null;
    if (!targetUser) {
      targetUser = await message.client.users.fetch(targetId).catch(() => null);
    }
    if (!targetUser) {
      return { error: 'Pengguna yang di-mention tidak ditemukan.' };
    }
    return { targetUser };
  }

  if (otherTokens.length > 0 && SNOWFLAKE_REGEX.test(otherTokens[0])) {
    const targetId = otherTokens[0];
    const targetUser = await message.client.users.fetch(targetId).catch(() => null);
    if (!targetUser) {
      return { error: `Pengguna dengan ID \`${targetId}\` tidak ditemukan.` };
    }
    return { targetUser };
  }

  if (otherTokens.length > 0) {
    return {
      error: `Target \`${otherTokens[0]}\` tidak dikenali. Gunakan \`@user\`, User ID, reply pesan, atau kosongkan untuk cek profil sendiri.`
    };
  }

  if (message.reference?.messageId) {
    const replied = await message.fetchReference().catch(() => null);
    if (replied?.author) {
      return { targetUser: replied.author };
    }
  }

  return { targetUser: message.author };
}

export default {
  prefix: 'profile',
  aliases: ['me'],
  description: 'Menampilkan profil dan statistik RPG Anda atau pengguna lain.',
  category: 'rpg',

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    try {
      const resolved = await resolveTarget(message, args);
      if (resolved.error) {
        return message.reply(`⚠️ ${resolved.error}`);
      }

      const targetUser = resolved.targetUser;
      if (targetUser.bot) {
        return message.reply('🤖 Bot tidak memiliki profil RPG.');
      }

      message.channel?.sendTyping?.().catch(() => {});

      const userData = await api.getUser(targetUser.id, targetUser.username);
      if (!userData || typeof userData !== 'object' || !userData.rpg || typeof userData.rpg !== 'object') {
        return message.reply(`❌ Data RPG untuk **${targetUser.username}** belum ditemukan/dibuat.`);
      }

      const rpg = userData.rpg;
      const level = toNonNegNum(rpg.level, 1);
      const health = toNonNegNum(rpg.health, 100);
      const mana = toNonNegNum(rpg.mana, 50);
      const exp = toNonNegNum(rpg.exp, 0);

      const rawReq = Number(expForNextLevel(level));
      const requiredExp = Number.isFinite(rawReq) && rawReq > 0 ? Math.ceil(rawReq) : 1;
      const expProgress = createProgressBar(exp, requiredExp, 10);

      const role = typeof userData.role === 'string' && userData.role.trim()
        ? userData.role.trim()
        : 'User';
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
        .setFooter({
          text: `Requested by ${message.author.username}`,
          iconURL: message.author.displayAvatarURL()
        });

      if (descParts.length > 0) {
        embed.setDescription(descParts.join('\n'));
      }

      await message.reply({ embeds: [embed] });
    } catch (error) {
      console.error('[PROFILE PREFIX CMD ERROR]', error);
      await message.reply(`❌ Gagal mengambil profil: ${error.message}`).catch(() => {});
    }
  }
};