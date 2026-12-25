import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags
} from 'discord.js';
import api from '../../services/api-handler.js';

const activeRequests = new Set(); // Anti double-write saat pembebasan otomatis

const REQUIRED_WARNS = 5;
const DEFAULT_JAIL_MS = 24 * 60 * 60 * 1000; // Acuan progress bar (24 jam)
const MAX_REASON_LENGTH = 200;
const DEFAULT_REASON = 'Tidak ada alasan yang diberikan.';

const COLLECTOR_IDLE_MS = 90 * 1000;
const COLLECTOR_MAX_MS = 5 * 60 * 1000;
const REFRESH_COOLDOWN_MS = 3000; // Jeda anti-spam klik Cek Ulang

const MENTION_REGEX = /^<@!?(\d{17,20})>$/;
const SNOWFLAKE_REGEX = /^\d{17,20}$/;
const HELP_SUBCOMMANDS = new Set(['help', 'bantuan', '-h']);

function toNonNegNum(value) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function renderBar(current, max, width = 10) {
  const safeMax = Math.max(1, max);
  const ratio = Math.max(0, Math.min(1, current / safeMax));
  const filled = Math.round(ratio * width);
  return `\`[${'█'.repeat(filled)}${'░'.repeat(width - filled)}]\``;
}

function sanitizeReason(raw) {
  const clean = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return DEFAULT_REASON;
  return clean.slice(0, MAX_REASON_LENGTH);
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  if (totalSeconds === 0) return 'sebentar lagi';

  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (days > 0) parts.push(`${days} hari`);
  if (hours > 0) parts.push(`${hours} jam`);
  if (minutes > 0) parts.push(`${minutes} menit`);
  if (seconds > 0 && days === 0) parts.push(`${seconds} detik`);

  return parts.length ? parts.join(' ') : 'sebentar lagi';
}

function getJailState(userData) {
  const raw = userData?.jail;
  if (!raw || typeof raw !== 'object' || !raw.status) {
    return { state: 'free', until: 0, remainingMs: 0, reason: '' };
  }

  const until = Number(raw.until);
  const reason = sanitizeReason(raw.reason);

  // Guard: until tidak valid / 0 / sudah lewat dianggap kedaluwarsa agar tidak soft-lock
  if (!Number.isFinite(until) || until <= 0 || Date.now() >= until) {
    return { state: 'expired', until: 0, remainingMs: 0, reason };
  }

  return {
    state: 'active',
    until,
    remainingMs: until - Date.now(),
    reason
  };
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

async function releaseIfExpired(targetUser, userData, jailState) {
  if (jailState.state !== 'expired') return { released: false, busy: false };
  if (activeRequests.has(targetUser.id)) {
    return { released: false, busy: true };
  }

  activeRequests.add(targetUser.id);
  try {
    userData.jail = { status: false, reason: null, until: 0 };
    await saveUserWithRetry(targetUser.id, userData);
    return { released: true, busy: false };
  } finally {
    activeRequests.delete(targetUser.id);
  }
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
    return { error: 'Hanya bisa memeriksa **1 pemain** dalam satu perintah.' };
  }

  // 1. Prioritas @mention di posisi mana pun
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

  // 2. Dukungan User ID langsung
  if (otherTokens.length > 0 && SNOWFLAKE_REGEX.test(otherTokens[0])) {
    const targetId = otherTokens[0];
    const targetUser = await message.client.users.fetch(targetId).catch(() => null);
    if (!targetUser) {
      return { error: `Pengguna dengan ID \`${targetId}\` tidak ditemukan.` };
    }
    return { targetUser };
  }

  // 3. Jika ada argumen lain tapi bukan mention / ID valid -> hindari diam-diam cek diri sendiri
  if (otherTokens.length > 0) {
    return {
      error: `Target \`${otherTokens[0]}\` tidak dikenali. Gunakan \`@user\`, User ID, reply pesan, atau kosongkan untuk cek diri sendiri.`
    };
  }

  // 4. Dukungan reply pesan target
  if (message.reference?.messageId) {
    const replied = await message.fetchReference().catch(() => null);
    if (replied?.author) {
      return { targetUser: replied.author };
    }
  }

  // 5. Default: cek status diri sendiri
  return { targetUser: message.author };
}

function buildHelpEmbed(author, invoked) {
  return new EmbedBuilder()
    .setColor(0x34495e)
    .setAuthor({
      name: `Panduan Cek Penjara • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('⛓️ Perintah Check Jail')
    .setDescription(
      `• \`${invoked}\` — cek status penjara & poin peringatanmu sendiri\n` +
      `• \`${invoked} @user\` — cek status pemain lain\n` +
      `• **Reply** pesan pemain lalu ketik \`${invoked}\`\n` +
      `• \`${invoked} <user_id>\` — cek memakai ID Discord\n\n` +
      `💡 *Jika masa tahanan sudah habis, perintah ini otomatis membebaskan pemain tersebut.*`
    )
    .setFooter({ text: `Alias: !checkjail, !cj, !jailstatus, !cekpenjara • Batas warn: ${REQUIRED_WARNS}` });
}

function buildJailedEmbed(targetUser, userData, jailState, isSelf) {
  const warns = toNonNegNum(userData?.warn);
  const unix = Math.floor(jailState.until / 1000);
  const barWidth = 12;
  const remainingBar = renderBar(Math.min(jailState.remainingMs, DEFAULT_JAIL_MS), DEFAULT_JAIL_MS, barWidth);
  const note = isSelf
    ? 'Kamu tidak bisa menjalankan perintah RPG selama dipenjara. Gunakan `!keluarpenjara` jika ingin bebas lebih awal.'
    : 'Pemain ini tidak bisa menjalankan perintah RPG hingga masa tahanannya berakhir.';

  return new EmbedBuilder()
    .setColor(0xe74c3c)
    .setAuthor({
      name: `Status Penjara • ${targetUser.username}`,
      iconURL: targetUser.displayAvatarURL()
    })
    .setTitle('⛓️ Sedang Di Dalam Penjara')
    .setThumbnail(targetUser.displayAvatarURL())
    .setDescription(`${targetUser} saat ini sedang menjalani masa tahanan.\n\n**Alasan:**\n> ${jailState.reason}`)
    .addFields(
      {
        name: '⏱️ Sisa Waktu',
        value: `${remainingBar} **${formatDuration(jailState.remainingMs)}**`,
        inline: false
      },
      { name: '🕒 Jadwal Bebas', value: `<t:${unix}:F> (<t:${unix}:R>)`, inline: true },
      {
        name: '⚠️ Poin Peringatan',
        value: `${renderBar(warns, REQUIRED_WARNS, REQUIRED_WARNS)} **\`${warns}/${REQUIRED_WARNS}\`**`,
        inline: true
      }
    )
    .setFooter({ text: note });
}

function buildReleasedEmbed(targetUser, userData, previousReason) {
  const warns = toNonNegNum(userData?.warn);
  const reasonLine = previousReason ? `\n**Alasan Sebelumnya:**\n> ${previousReason}` : '';

  return new EmbedBuilder()
    .setColor(0x2ecc71)
    .setAuthor({
      name: `Status Penjara • ${targetUser.username}`,
      iconURL: targetUser.displayAvatarURL()
    })
    .setTitle('🎉 Telah Dibebaskan dari Penjara!')
    .setThumbnail(targetUser.displayAvatarURL())
    .setDescription(
      `Masa tahanan ${targetUser} sudah selesai — status penjara telah otomatis dibersihkan dan semua perintah RPG bisa dipakai kembali.` +
      reasonLine
    )
    .addFields({
      name: '⚠️ Poin Peringatan',
      value: `${renderBar(warns, REQUIRED_WARNS, REQUIRED_WARNS)} **\`${warns}/${REQUIRED_WARNS}\`**`,
      inline: true
    })
    .setFooter({ text: 'Patuhi aturan agar tidak masuk penjara lagi!' });
}

function buildFreeEmbed(targetUser, userData, isSelf) {
  const warns = toNonNegNum(userData?.warn);
  const readyForJail = warns >= REQUIRED_WARNS;
  const nearLimit = warns === REQUIRED_WARNS - 1;

  let color = 0x2ecc71;
  let title = '✅ Tidak Di Dalam Penjara';
  let statusNote = isSelf
    ? 'Catatanmu bersih — semua perintah RPG bebas digunakan.'
    : 'Pemain ini berstatus bebas.';

  if (readyForJail) {
    color = 0xe67e22;
    title = '🚨 Bebas — Siap Ditangkap!';
    statusNote = isSelf
      ? `⚠️ Peringatanmu sudah mencapai batas (**${warns}/${REQUIRED_WARNS}**). Polisi dapat memenjarakanmu kapan saja lewat \`!penjara\`.`
      : `👮 Memenuhi syarat penahanan! Polisi dapat menggunakan \`!penjara @${targetUser.username}\`.`;
  } else if (nearLimit) {
    color = 0xf1c40f;
    title = '⚠️ Bebas (Rawan Penjara)';
    statusNote = `Tinggal **1 poin peringatan lagi** sebelum bisa dipenjara.`;
  } else if (warns > 0) {
    statusNote = `Memiliki **${warns}** poin peringatan *(butuh ${REQUIRED_WARNS} untuk bisa dipenjara)*.`;
  }

  return new EmbedBuilder()
    .setColor(color)
    .setAuthor({
      name: `Status Penjara • ${targetUser.username}`,
      iconURL: targetUser.displayAvatarURL()
    })
    .setTitle(title)
    .setThumbnail(targetUser.displayAvatarURL())
    .setDescription(`${targetUser} tidak sedang berada di dalam penjara.\n\n${statusNote}`)
    .addFields({
      name: '⚠️ Poin Peringatan',
      value: `${renderBar(warns, REQUIRED_WARNS, REQUIRED_WARNS)} **\`${warns}/${REQUIRED_WARNS}\`**`,
      inline: true
    })
    .setFooter({ text: `Batas penangkapan Polisi / auto-penjara: ${REQUIRED_WARNS} poin peringatan` });
}

function buildJailButtons(disabled = false) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('cj_refresh')
        .setLabel('Cek Ulang')
        .setEmoji('🔄')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId('cj_close')
        .setLabel('Tutup')
        .setEmoji('✖️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    )
  ];
}

function attachCollector(replyMsg, author, targetUser) {
  const isSelf = targetUser.id === author.id;
  const state = {
    lastRefreshAt: Date.now(),
    busy: false,
    closed: false
  };

  const collector = replyMsg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    idle: COLLECTOR_IDLE_MS,
    time: COLLECTOR_MAX_MS
  });

  collector.on('collect', async (interaction) => {
    const cid = interaction.customId;

    if (cid === 'cj_close' && interaction.user.id !== author.id) {
      return interaction.reply({
        content: 'Hanya pemanggil perintah yang bisa menutup panel ini!',
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }

    if (cid === 'cj_refresh' && interaction.user.id !== author.id && interaction.user.id !== targetUser.id) {
      return interaction.reply({
        content: 'Hanya pemanggil atau pemain terkait yang bisa mengecek ulang panel ini!',
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }

    if (state.busy || state.closed) {
      return interaction.reply({
        content: '⏳ Masih memproses permintaan sebelumnya, tunggu sebentar.',
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }

    state.busy = true;
    try {
      if (cid === 'cj_close') {
        state.closed = true;
        collector.stop('closed');
        await interaction.update({ components: buildJailButtons(true) });
        return;
      }

      if (cid === 'cj_refresh') {
        const now = Date.now();
        const elapsed = now - state.lastRefreshAt;
        if (elapsed < REFRESH_COOLDOWN_MS) {
          const waitSec = Math.ceil((REFRESH_COOLDOWN_MS - elapsed) / 1000);
          return interaction.reply({
            content: `⏳ Tunggu **${waitSec} detik** lagi sebelum mengecek ulang.`,
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        state.lastRefreshAt = now;
        await interaction.deferUpdate();

        const freshData = await api.getUser(targetUser.id, targetUser.username);
        if (!freshData || typeof freshData !== 'object') {
          throw new Error('Data pengguna tidak valid.');
        }

        const jailState = getJailState(freshData);

        if (jailState.state === 'expired') {
          const rel = await releaseIfExpired(targetUser, freshData, jailState);
          if (rel.busy) {
            await interaction.followUp({
              content: '⏳ Status penjara sedang diperbarui permintaan lain, coba beberapa detik lagi.',
              flags: MessageFlags.Ephemeral
            }).catch(() => {});
            return;
          }

          state.closed = true;
          collector.stop('released');
          await interaction.editReply({
            content: null,
            embeds: [buildReleasedEmbed(targetUser, freshData, jailState.reason)],
            components: []
          });
          return;
        }

        if (jailState.state === 'free') {
          state.closed = true;
          collector.stop('freed');
          await interaction.editReply({
            content: null,
            embeds: [buildFreeEmbed(targetUser, freshData, isSelf)],
            components: []
          });
          return;
        }

        await interaction.editReply({
          content: null,
          embeds: [buildJailedEmbed(targetUser, freshData, jailState, isSelf)],
          components: buildJailButtons(false)
        });
      }
    } catch (err) {
      console.error('[CHECKJAIL INTERACTION ERROR]', err);
      const errMsg = `❌ Terjadi kesalahan: ${err.message}`;
      try {
        if (interaction.deferred || interaction.replied) {
          await interaction.followUp({ content: errMsg, flags: MessageFlags.Ephemeral });
        } else {
          await interaction.reply({ content: errMsg, flags: MessageFlags.Ephemeral });
        }
      } catch {}
    } finally {
      state.busy = false;
    }
  });

  collector.on('end', async (_, reason) => {
    if (state.closed || ['closed', 'released', 'freed'].includes(reason)) return;
    state.closed = true;
    try {
      await replyMsg.edit({ components: buildJailButtons(true) });
    } catch (err) {
      if (err?.code !== 10008) {
        console.error('[CHECKJAIL END ERROR]', err.message);
      }
    }
  });
}

export default {
  prefix: 'checkjail',
  category: 'rpg',
  aliases: ['cj', 'jailstatus', 'cekpenjara'],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!checkjail';
    const author = message.author;
    const firstArg = args[0]?.toLowerCase();

    try {
      if (firstArg && HELP_SUBCOMMANDS.has(firstArg)) {
        return message.reply({ embeds: [buildHelpEmbed(author, invoked)] });
      }

      const resolved = await resolveTarget(message, args);
      if (resolved.error) {
        return message.reply(`⚠️ ${resolved.error}`);
      }

      const targetUser = resolved.targetUser;
      if (targetUser.bot) {
        return message.reply('🤖 Bot tidak memiliki data penjara atau poin peringatan.');
      }

      message.channel?.sendTyping?.().catch(() => {});

      const userData = await api.getUser(targetUser.id, targetUser.username);
      if (!userData || typeof userData !== 'object') {
        throw new Error('Data pengguna tidak valid.');
      }

      const isSelf = targetUser.id === author.id;
      const jailState = getJailState(userData);

      // 1. Masa penjara sudah berakhir -> bebaskan otomatis
      if (jailState.state === 'expired') {
        const rel = await releaseIfExpired(targetUser, userData, jailState);
        if (rel.busy) {
          return message.reply('⏳ Status penjara sedang diperbarui, coba jalankan lagi beberapa detik lagi.');
        }
        return message.reply({ embeds: [buildReleasedEmbed(targetUser, userData, jailState.reason)] });
      }

      // 2. Sedang aktif di penjara -> tampilkan detail + tombol Cek Ulang
      if (jailState.state === 'active') {
        const replyMsg = await message.reply({
          embeds: [buildJailedEmbed(targetUser, userData, jailState, isSelf)],
          components: buildJailButtons(false)
        });
        attachCollector(replyMsg, author, targetUser);
        return;
      }

      // 3. Bebas -> embed ringan tanpa collector
      return message.reply({ embeds: [buildFreeEmbed(targetUser, userData, isSelf)] });
    } catch (error) {
      console.error('[CHECKJAIL CMD ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan: ${error.message}`).catch(() => {});
    }
  }
};