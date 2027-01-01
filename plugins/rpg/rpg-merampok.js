import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags
} from 'discord.js';
import api from '../../services/api-handler.js';

const activeRequests = new Set(); // Anti race-condition untuk perampok & target

const COOLDOWN_ROB = 60 * 60 * 1000; // 1 jam
const JAIL_TIME = 24 * 60 * 60 * 1000; // 24 jam (1 hari)
const REQUIRED_WARNS = 5;
const TARGET_MIN_MONEY = 20000;

const COLLECTOR_IDLE_MS = 90 * 1000;
const COLLECTOR_MAX_MS = 5 * 60 * 1000;

const MENTION_REGEX = /^<@!?(\d{17,20})>$/;
const SNOWFLAKE_REGEX = /^\d{17,20}$/;

const HELP_SUBCOMMANDS = new Set(['help', 'bantuan', '-h']);

// ==================== KONFIGURASI MODE PERAMPOKAN ====================
// maxLoot: isi angka (mis: 500000) jika ingin membatasi rampokan maksimal, null = tanpa batas.
const ROB_MODES = {
  copet: {
    key: 'copet',
    name: 'Copet (Aman)',
    shortLabel: 'Copet',
    emoji: '🤏',
    successRate: 0.60,
    minPercent: 0.01,
    maxPercent: 0.03,
    maxLoot: null,
    fineAmount: 5000,
    warnGain: 1,
    color: 0x3498db
  },
  standar: {
    key: 'standar',
    name: 'Rampok Standar',
    shortLabel: 'Standar',
    emoji: '🏃',
    successRate: 0.40,
    minPercent: 0.01,
    maxPercent: 0.05,
    maxLoot: null,
    fineAmount: 10000,
    warnGain: 1,
    color: 0xf39c12
  },
  nekat: {
    key: 'nekat',
    name: 'Rampok Nekat',
    shortLabel: 'Nekat',
    emoji: '💣',
    successRate: 0.25,
    minPercent: 0.04,
    maxPercent: 0.10,
    maxLoot: null,
    fineAmount: 20000,
    warnGain: 2,
    color: 0xe74c3c
  }
};

const MODE_ALIASES = {
  copet: 'copet',
  aman: 'copet',
  ringan: 'copet',
  kecil: 'copet',
  standar: 'standar',
  standard: 'standar',
  normal: 'standar',
  sedang: 'standar',
  nekat: 'nekat',
  berat: 'nekat',
  tinggi: 'nekat',
  besar: 'nekat'
};

const SUCCESS_SCENES = [
  'Kamu menyelinap lewat gang sempit dan langsung kabur membawa hasil jarahan.',
  'Saat target lengah mengecek HP, kamu berhasil menggondol dompetnya dengan rapi.',
  'Aksi berjalan mulus tanpa meninggalkan jejak — kamu langsung menghilang di keramaian.',
  'Target tidak sempat mengejar karena kamu sudah melesat ke ujung jalan.'
];

const FAIL_SCENES = [
  'Warga sekitar memergoki aksimu dan meneriakimu maling!',
  'Target refleks menahan tanganmu dan langsung melapor ke petugas patroli.',
  'Kamera CCTV di sudut jalan merekam wajahmu dengan jelas.',
  'Kamu tersandung saat mencoba kabur dan langsung diamankan warga.'
];
// =====================================================================

function toNonNegNum(value) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function fmt(value) {
  return Math.floor(Number(value ?? 0)).toLocaleString('id-ID');
}

function randInt(min, max) {
  if (min >= max) return min;
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function renderWarnBar(warns, required = REQUIRED_WARNS) {
  const filled = Math.max(0, Math.min(required, warns));
  return `\`[${'█'.repeat(filled)}${'░'.repeat(required - filled)}]\``;
}

function formatTime(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (hours > 0) parts.push(`${hours} jam`);
  if (minutes > 0) parts.push(`${minutes} menit`);
  if (seconds > 0 && hours === 0) parts.push(`${seconds} detik`);
  return parts.length ? parts.join(' ') : '0 detik';
}

function resolveModeKey(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  return MODE_ALIASES[clean] || null;
}

function acquireLocks(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  for (const id of unique) {
    if (activeRequests.has(id)) return null;
  }
  for (const id of unique) activeRequests.add(id);
  return unique;
}

function releaseLocks(ids) {
  if (!ids) return;
  for (const id of ids) activeRequests.delete(id);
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

async function checkAndClearJail(userId, userData, isTarget = false) {
  if (!userData?.jail?.status) return { jailed: false };
  const until = Number(userData.jail.until || 0);
  if (Date.now() >= until) {
    userData.jail = { status: false, reason: null, until: 0 };
    await saveUserWithRetry(userId, userData);
    return { jailed: false };
  }
  const unix = Math.floor(until / 1000);
  const message = isTarget
    ? `⛓️ Target sedang berada di dalam penjara (bebas <t:${unix}:R>) dan tidak bisa dirampok!`
    : `⛓️ Kamu masih berada di penjara dan tidak bisa merampok! Bebas <t:${unix}:R> atau gunakan \`!keluarpenjara\`.`;
  return { jailed: true, message };
}

async function resolveTargetAndMode(message, args) {
  const mentionIds = [];
  const otherTokens = [];

  for (const token of args) {
    const match = token.match(MENTION_REGEX);
    if (match) mentionIds.push(match[1]);
    else otherTokens.push(token);
  }

  const uniqueMentionIds = [...new Set(mentionIds)];
  if (uniqueMentionIds.length > 1) {
    return { error: 'Hanya bisa merampok **1 target** dalam satu perintah.' };
  }

  let targetUser = null;
  let remainingTokens = otherTokens;

  if (uniqueMentionIds.length === 1) {
    const targetId = uniqueMentionIds[0];
    targetUser = message.mentions.users.get(targetId) || null;
    if (!targetUser) {
      targetUser = await message.client.users.fetch(targetId).catch(() => null);
    }
    if (!targetUser) {
      return { error: 'Pengguna yang di-mention tidak ditemukan.' };
    }
  } else {
    const idIdx = otherTokens.findIndex(t => SNOWFLAKE_REGEX.test(t));
    if (idIdx !== -1) {
      const targetId = otherTokens[idIdx];
      targetUser = await message.client.users.fetch(targetId).catch(() => null);
      if (!targetUser) {
        return { error: `Pengguna dengan ID \`${targetId}\` tidak ditemukan.` };
      }
      remainingTokens = otherTokens.filter((_, idx) => idx !== idIdx);
    } else if (message.reference?.messageId) {
      const replied = await message.fetchReference().catch(() => null);
      if (replied?.author) {
        targetUser = replied.author;
      }
    }
  }

  let modeKey = null;
  for (const token of remainingTokens) {
    const resolved = resolveModeKey(token);
    if (resolved) {
      modeKey = resolved;
      break;
    }
  }

  return { targetUser, modeKey };
}

function buildHelpEmbed(author, invoked) {
  const modeLines = Object.values(ROB_MODES).map(m => {
    const capText = m.maxLoot ? ` (maks. Rp${fmt(m.maxLoot)})` : '';
    return (
      `${m.emoji} **${m.name}** (\`${m.key}\`) — Peluang **${Math.round(m.successRate * 100)}%**\n` +
      `└ Hasil: \`${Math.round(m.minPercent * 100)}%–${Math.round(m.maxPercent * 100)}%\` uang target${capText} • Gagal: denda **Rp${fmt(m.fineAmount)}** & **+${m.warnGain} Warn**`
    );
  });

  return new EmbedBuilder()
    .setColor(0xe67e22)
    .setAuthor({
      name: `Panduan Merampok • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🕵️ Perintah Merampok')
    .setDescription(
      `**Cara menggunakan:**\n` +
      `• \`${invoked} @user\` — buka panel pilihan risiko\n` +
      `• \`${invoked} @user <copet|standar|nekat>\` — eksekusi langsung\n` +
      `• **Reply** pesan target lalu ketik \`${invoked}\` *(atau \`${invoked} nekat\`)*\n` +
      `• \`${invoked} <user_id>\` — rampok memakai ID Discord\n\n` +
      `**Syarat:** Target memiliki minimal **Rp${fmt(TARGET_MIN_MONEY)}** dan tidak sedang dipenjara. Mencapai **${REQUIRED_WARNS} Warn** = otomatis penjara 24 jam.`
    )
    .addFields({
      name: '🎭 Pilihan Strategi Risiko',
      value: modeLines.join('\n'),
      inline: false
    })
    .setFooter({ text: 'Cooldown merampok: 1 jam • Polisi bisa menangkapmu via !penjara saat warn 5/5.' });
}

function buildPlanEmbed(author, targetUser, authorData, invoked) {
  const warns = toNonNegNum(authorData?.warn);
  const authorMoney = toNonNegNum(authorData?.money);
  const remainingToJail = Math.max(0, REQUIRED_WARNS - warns);

  const modeLines = Object.values(ROB_MODES).map(m => {
    const capText = m.maxLoot ? ` (maks. Rp${fmt(m.maxLoot)})` : '';
    const jailWarn = warns + m.warnGain >= REQUIRED_WARNS ? ' • ⚠️ *auto-penjara jika gagal*' : '';
    return (
      `${m.emoji} **${m.name}** — Peluang **${Math.round(m.successRate * 100)}%**\n` +
      `└ Rampok: \`${Math.round(m.minPercent * 100)}%–${Math.round(m.maxPercent * 100)}%\` uang target${capText}\n` +
      `└ Gagal: denda **Rp${fmt(m.fineAmount)}** • **+${m.warnGain} Warn**${jailWarn}`
    );
  });

  const warnAlert = remainingToJail <= 1
    ? `\n⚠️ *Peringatan keras: 1× gagal lagi kamu langsung masuk penjara 24 jam!*`
    : '';

  return new EmbedBuilder()
    .setColor(remainingToJail <= 1 ? 0xe74c3c : 0xf39c12)
    .setAuthor({
      name: `Rencana Perampokan • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🕵️ Pilih Strategi Perampokan')
    .setThumbnail(targetUser.displayAvatarURL())
    .setDescription(
      `🎯 **Target:** ${targetUser} (\`${targetUser.username}\`) — ✅ *Memenuhi syarat*\n` +
      `💰 **Money Kamu:** \`Rp${fmt(authorMoney)}\`\n` +
      `⚠️ **Status Warn:** ${renderWarnBar(warns)} **\`${warns}/${REQUIRED_WARNS}\`**` +
      warnAlert
    )
    .addFields({
      name: '🎭 Pilihan Strategi',
      value: modeLines.join('\n\n'),
      inline: false
    })
    .setFooter({ text: `Fast path: ${invoked} @user <copet|standar|nekat> • Cooldown 1 jam` });
}

function buildPlanButtons(disabled = false) {
  return [
    new ActionRowBuilder().addComponents(
      ...Object.values(ROB_MODES).map(m =>
        new ButtonBuilder()
          .setCustomId(`rob_mode_${m.key}`)
          .setLabel(m.shortLabel)
          .setEmoji(m.emoji)
          .setStyle(m.key === 'nekat' ? ButtonStyle.Danger : m.key === 'standar' ? ButtonStyle.Primary : ButtonStyle.Success)
          .setDisabled(disabled)
      ),
      new ButtonBuilder()
        .setCustomId('rob_cancel')
        .setLabel('Batal')
        .setEmoji('✖️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    )
  ];
}

function buildSuccessEmbed(author, targetUser, mode, amountStolen, authorMoneyAfter, nextReadyUnix, dmSent) {
  const scene = SUCCESS_SCENES[Math.floor(Math.random() * SUCCESS_SCENES.length)];
  const dmNote = dmSent ? '✅ Notifikasi DM terkirim ke korban' : 'ℹ️ DM korban tertutup';

  return new EmbedBuilder()
    .setColor(0x2ecc71)
    .setAuthor({
      name: `Perampokan Berhasil • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(`${mode.emoji} ${mode.name} Sukses!`)
    .setThumbnail(targetUser.displayAvatarURL())
    .setDescription(
      `Kamu berhasil merampok ${targetUser} (\`${targetUser.username}\`)!\n\n` +
      `> ${scene}\n\n` +
      `💵 **Hasil Rampokan:** **+Rp${fmt(amountStolen)}**\n` +
      `💰 **Money Kamu Sekarang:** \`Rp${fmt(authorMoneyAfter)}\`\n` +
      `📨 ${dmNote}`
    )
    .addFields({ name: '🕒 Cooldown Berikutnya', value: `<t:${nextReadyUnix}:R>`, inline: true })
    .setFooter({ text: 'Cooldown merampok: 1 jam • Tetap waspada dengan poin peringatan!' });
}

function buildFailEmbed(author, targetUser, mode, finePaid, authorMoneyAfter, warnsAfter, nextReadyUnix) {
  const scene = FAIL_SCENES[Math.floor(Math.random() * FAIL_SCENES.length)];
  const fineText = finePaid < mode.fineAmount
    ? `**Rp${fmt(finePaid)}** *(sisa saldomu — dari denda Rp${fmt(mode.fineAmount)})*`
    : `**Rp${fmt(finePaid)}**`;

  return new EmbedBuilder()
    .setColor(0xe74c3c)
    .setAuthor({
      name: `Perampokan Gagal • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(`❌ Tertangkap Saat ${mode.name}!`)
    .setDescription(
      `Percobaan merampok ${targetUser} (\`${targetUser.username}\`) gagal!\n\n` +
      `> ${scene}\n\n` +
      `💸 **Denda:** -${fineText}\n` +
      `💰 **Money Kamu Sekarang:** \`Rp${fmt(authorMoneyAfter)}\`\n` +
      `⚠️ **Poin Peringatan:** ${renderWarnBar(warnsAfter)} **\`${warnsAfter}/${REQUIRED_WARNS}\`** (+${mode.warnGain})`
    )
    .addFields({ name: '🕒 Cooldown Berikutnya', value: `<t:${nextReadyUnix}:R>`, inline: true })
    .setFooter({ text: `Mencapai ${REQUIRED_WARNS}/${REQUIRED_WARNS} warn akan langsung membawamu ke penjara selama 24 jam.` });
}

function buildAutoJailEmbed(author, targetUser, mode, finePaid, authorMoneyAfter, untilMs) {
  const unix = Math.floor(untilMs / 1000);
  const fineText = finePaid < mode.fineAmount
    ? `**Rp${fmt(finePaid)}** *(sisa saldomu — dari denda Rp${fmt(mode.fineAmount)})*`
    : `**Rp${fmt(finePaid)}**`;

  return new EmbedBuilder()
    .setColor(0x992d22)
    .setAuthor({
      name: `Ditangkap Polisi • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('⛓️ Masuk Penjara 24 Jam!')
    .setDescription(
      `Kamu tertangkap saat gagal merampok ${targetUser} (\`${targetUser.username}\`) dan batas peringatan (**${REQUIRED_WARNS}/${REQUIRED_WARNS}**) terlampaui!\n\n` +
      `📝 **Alasan:** Terlalu banyak gagal merampok!\n` +
      `💸 **Denda:** -${fineText}\n` +
      `💰 **Money Kamu Sekarang:** \`Rp${fmt(authorMoneyAfter)}\`\n` +
      `♻️ **Poin Peringatan:** Direset ke \`0/${REQUIRED_WARNS}\`\n` +
      `🕒 **Bebas Pada:** <t:${unix}:F> (<t:${unix}:R>)`
    )
    .setFooter({ text: 'Gunakan !keluarpenjara jika ingin bebas lebih awal.' });
}

async function executeRobbery(author, targetUser, mode) {
  const [authorData, targetData] = await Promise.all([
    api.getUser(author.id, author.username),
    api.getUser(targetUser.id, targetUser.username)
  ]);

  if (!authorData || typeof authorData !== 'object' || !targetData || typeof targetData !== 'object') {
    throw new Error('Data pengguna tidak valid.');
  }

  // 1. Cek penjara perampok
  const authorJail = await checkAndClearJail(author.id, authorData, false);
  if (authorJail.jailed) {
    return { ok: false, reason: 'author_jailed', message: authorJail.message };
  }

  // 2. Cek cooldown perampok
  const now = Date.now();
  const lastRob = Number(authorData.lastrob || 0);
  if (now - lastRob < COOLDOWN_ROB) {
    const remainingMs = COOLDOWN_ROB - (now - lastRob);
    const readyUnix = Math.floor((lastRob + COOLDOWN_ROB) / 1000);
    return {
      ok: false,
      reason: 'cooldown',
      message: `🕵️ Kamu masih bersembunyi usai perampokan sebelumnya. Kembali dalam **${formatTime(remainingMs)}** (<t:${readyUnix}:R>).`
    };
  }

  // 3. Cek penjara target
  const targetJail = await checkAndClearJail(targetUser.id, targetData, true);
  if (targetJail.jailed) {
    return { ok: false, reason: 'target_jailed', message: targetJail.message };
  }

  // 4. Cek batas minimal uang target
  const targetMoneyBefore = toNonNegNum(targetData.money);
  if (targetMoneyBefore < TARGET_MIN_MONEY) {
    return {
      ok: false,
      reason: 'target_poor',
      message: `💸 Target terlalu miskin (di bawah **Rp${fmt(TARGET_MIN_MONEY)}**), tidak sepadan dengan risikonya.`
    };
  }

  const authorMoneyBefore = toNonNegNum(authorData.money);
  const nextReadyUnix = Math.floor((now + COOLDOWN_ROB) / 1000);

  // ==================== CABANG BERHASIL ====================
  if (Math.random() < mode.successRate) {
    let minLoot = Math.max(1, Math.floor(targetMoneyBefore * mode.minPercent));
    let maxLoot = Math.max(minLoot, Math.floor(targetMoneyBefore * mode.maxPercent));

    if (typeof mode.maxLoot === 'number' && mode.maxLoot > 0) {
      maxLoot = Math.min(maxLoot, mode.maxLoot);
      minLoot = Math.min(minLoot, maxLoot);
    }

    const amountStolen = Math.min(targetMoneyBefore, randInt(minLoot, maxLoot));
    const targetMoneyAfter = targetMoneyBefore - amountStolen;
    const authorMoneyAfter = authorMoneyBefore + amountStolen;

    targetData.money = targetMoneyAfter;
    authorData.money = authorMoneyAfter;
    authorData.lastrob = now;

    // Potong saldo target terlebih dulu agar tidak ada duplikasi uang
    await saveUserWithRetry(targetUser.id, targetData);

    try {
      await saveUserWithRetry(author.id, authorData);
    } catch (authorErr) {
      console.error('[MERAMPOK AUTHOR SAVE ERROR - ROLLBACK]', authorErr);
      targetData.money = targetMoneyBefore;
      try {
        await saveUserWithRetry(targetUser.id, targetData);
      } catch (rollbackErr) {
        console.error('[MERAMPOK ROLLBACK ERROR]', rollbackErr, {
          authorId: author.id,
          targetId: targetUser.id,
          amountStolen
        });
        throw new Error('Gagal menyinkronkan saldo kedua pemain. Hubungi admin untuk pengecekan.');
      }
      throw new Error('Gagal menambahkan uang ke akunmu. Saldo target telah dikembalikan.');
    }

    // Kirim DM notifikasi ke korban (tanpa spam error ke channel jika DM tertutup)
    let dmSent = false;
    try {
      await targetUser.send({
        embeds: [
          new EmbedBuilder()
            .setColor(0xe74c3c)
            .setTitle('🚨 Kamu Baru Saja Dirampok!')
            .setDescription(
              `**${author.username}** berhasil merampokmu menggunakan strategi **${mode.name}**!\n\n` +
              `💸 **Uang Hilang:** -Rp${fmt(amountStolen)}\n` +
              `💰 **Sisa Money:** Rp${fmt(targetMoneyAfter)}`
            )
            .setFooter({ text: 'Simpan uangmu di bank agar lebih aman!' })
        ]
      });
      dmSent = true;
    } catch {
      dmSent = false;
    }

    return {
      ok: true,
      outcome: 'success',
      embed: buildSuccessEmbed(author, targetUser, mode, amountStolen, authorMoneyAfter, nextReadyUnix, dmSent)
    };
  }

  // ==================== CABANG GAGAL ====================
  const finePaid = Math.min(authorMoneyBefore, mode.fineAmount);
  const authorMoneyAfter = Math.max(0, authorMoneyBefore - finePaid);
  const nextWarn = toNonNegNum(authorData.warn) + mode.warnGain;

  authorData.money = authorMoneyAfter;
  authorData.lastrob = now; // Selalu set cooldown agar tidak bisa di-bypass lewat !keluarpenjara

  if (nextWarn >= REQUIRED_WARNS) {
    const untilMs = now + JAIL_TIME;
    authorData.jail = {
      status: true,
      reason: 'Terlalu banyak gagal merampok!',
      until: untilMs
    };
    authorData.warn = 0;

    await saveUserWithRetry(author.id, authorData);
    return {
      ok: true,
      outcome: 'jailed',
      embed: buildAutoJailEmbed(author, targetUser, mode, finePaid, authorMoneyAfter, untilMs)
    };
  }

  authorData.warn = nextWarn;
  await saveUserWithRetry(author.id, authorData);

  return {
    ok: true,
    outcome: 'fail',
    embed: buildFailEmbed(author, targetUser, mode, finePaid, authorMoneyAfter, nextWarn, nextReadyUnix)
  };
}

function attachCollector(replyMsg, author, targetUser, initialAuthorData) {
  const state = {
    authorData: initialAuthorData,
    busy: false,
    closed: false
  };

  const collector = replyMsg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    idle: COLLECTOR_IDLE_MS,
    time: COLLECTOR_MAX_MS
  });

  collector.on('collect', async (interaction) => {
    if (interaction.user.id !== author.id) {
      return interaction.reply({
        content: 'Panel perampokan ini milik pemain lain!',
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }

    if (state.busy || state.closed) {
      return interaction.reply({
        content: '⏳ Masih memproses aksi sebelumnya, tunggu sebentar.',
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }

    const cid = interaction.customId;
    state.busy = true;
    try {
      if (cid === 'rob_cancel') {
        state.closed = true;
        collector.stop('cancelled');
        await interaction.update({
          embeds: [
            new EmbedBuilder()
              .setColor(0x95a5a6)
              .setTitle('❌ Perampokan Dibatalkan')
              .setDescription('Kamu mengurungkan niat. Tidak ada denda, warn, maupun cooldown yang terpakai.')
          ],
          components: []
        });
        return;
      }

      if (cid.startsWith('rob_mode_')) {
        const modeKey = cid.replace('rob_mode_', '');
        const mode = ROB_MODES[modeKey];
        if (!mode) return;

        const locks = acquireLocks([author.id, targetUser.id]);
        if (!locks) {
          return interaction.reply({
            content: '⏳ Akunmu atau target sedang diproses perintah lain, tunggu sebentar.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        await interaction.deferUpdate();
        try {
          const result = await executeRobbery(author, targetUser, mode);
          state.closed = true;

          if (!result.ok) {
            collector.stop('blocked');
            await interaction.editReply({ content: result.message, embeds: [], components: [] });
            return;
          }

          collector.stop('completed');
          await interaction.editReply({ content: null, embeds: [result.embed], components: [] });
        } finally {
          releaseLocks(locks);
        }
      }
    } catch (err) {
      console.error('[MERAMPOK INTERACTION ERROR]', err);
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
    if (state.closed || ['completed', 'cancelled', 'blocked'].includes(reason)) return;
    state.closed = true;
    try {
      await replyMsg.edit({ components: buildPlanButtons(true) });
    } catch (err) {
      if (err?.code !== 10008) {
        console.error('[MERAMPOK END ERROR]', err.message);
      }
    }
  });
}

export default {
  prefix: 'merampok',
  category: 'rpg',
  aliases: ['rob', 'rampok'],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!merampok';
    const author = message.author;
    const firstArg = args[0]?.toLowerCase();

    try {
      if (firstArg && HELP_SUBCOMMANDS.has(firstArg)) {
        return message.reply({ embeds: [buildHelpEmbed(author, invoked)] });
      }

      message.channel?.sendTyping?.().catch(() => {});

      const resolved = await resolveTargetAndMode(message, args);
      if (resolved.error) {
        return message.reply(`⚠️ ${resolved.error}`);
      }

      const { targetUser, modeKey } = resolved;
      if (!targetUser) {
        return message.reply({ embeds: [buildHelpEmbed(author, invoked)] });
      }
      if (targetUser.id === author.id) {
        return message.reply('❌ Kamu tidak bisa merampok diri sendiri!');
      }
      if (targetUser.bot) {
        return message.reply('🤖 Merampok bot? Ide yang buruk.');
      }

      // Fast path: jika strategi langsung ditulis -> eksekusi tanpa panel tombol
      if (modeKey && ROB_MODES[modeKey]) {
        const locks = acquireLocks([author.id, targetUser.id]);
        if (!locks) {
          return message.reply('⏳ Akunmu atau target sedang diproses perintah lain, tunggu sebentar.');
        }
        try {
          const result = await executeRobbery(author, targetUser, ROB_MODES[modeKey]);
          if (!result.ok) {
            return message.reply(result.message);
          }
          return message.reply({ embeds: [result.embed] });
        } finally {
          releaseLocks(locks);
        }
      }

      // Validasi awal sebelum membuka panel pilihan strategi
      const [authorData, targetData] = await Promise.all([
        api.getUser(author.id, author.username),
        api.getUser(targetUser.id, targetUser.username)
      ]);

      if (!authorData || typeof authorData !== 'object' || !targetData || typeof targetData !== 'object') {
        throw new Error('Data pengguna tidak valid.');
      }

      const authorJail = await checkAndClearJail(author.id, authorData, false);
      if (authorJail.jailed) {
        return message.reply(authorJail.message);
      }

      const now = Date.now();
      const lastRob = Number(authorData.lastrob || 0);
      if (now - lastRob < COOLDOWN_ROB) {
        const remainingMs = COOLDOWN_ROB - (now - lastRob);
        const readyUnix = Math.floor((lastRob + COOLDOWN_ROB) / 1000);
        return message.reply(
          `🕵️ Kamu sudah merampok dan sedang bersembunyi. Tunggu **${formatTime(remainingMs)}** (<t:${readyUnix}:R>).`
        );
      }

      const targetJail = await checkAndClearJail(targetUser.id, targetData, true);
      if (targetJail.jailed) {
        return message.reply(targetJail.message);
      }

      if (toNonNegNum(targetData.money) < TARGET_MIN_MONEY) {
        return message.reply(
          `💸 Target terlalu miskin (di bawah **Rp${fmt(TARGET_MIN_MONEY)}**), tidak sepadan dengan risikonya.`
        );
      }

      const replyMsg = await message.reply({
        embeds: [buildPlanEmbed(author, targetUser, authorData, invoked)],
        components: buildPlanButtons(false)
      });

      attachCollector(replyMsg, author, targetUser, authorData);
    } catch (error) {
      console.error('[MERAMPOK CMD ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan: ${error.message}`).catch(() => {});
    }
  }
};