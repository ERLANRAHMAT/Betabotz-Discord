import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags
} from 'discord.js';
import api from '../../services/api-handler.js';

const activeRequests = new Set(); // Anti race-condition untuk Polisi & target

const JAIL_TIME = 24 * 60 * 60 * 1000; // 24 jam (1 hari)
const REQUIRED_WARNS = 5;
const MAX_REASON_LENGTH = 200;
const DEFAULT_REASON = 'Tidak ada alasan yang diberikan.';

const COLLECTOR_IDLE_MS = 90 * 1000;
const COLLECTOR_MAX_MS = 5 * 60 * 1000;
const MODAL_TIMEOUT_MS = 60 * 1000;

const MENTION_REGEX = /^<@!?(\d{17,20})>$/;
const SNOWFLAKE_REGEX = /^\d{17,20}$/;

const CHECK_SUBCOMMANDS = new Set(['cek', 'check', 'status', 'info']);
const HELP_SUBCOMMANDS = new Set(['help', 'bantuan', '-h']);

// ==================== PRESET ALASAN PENANGKAPAN ====================
const REASON_PRESETS = [
  {
    value: 'kriminal',
    label: 'Kriminal / Mencuri',
    emoji: '🕵️',
    description: 'Tertangkap basah melakukan pencurian.',
    text: 'Kriminal / melakukan pencurian'
  },
  {
    value: 'merampok',
    label: 'Merampok / Membegal',
    emoji: '💰',
    description: 'Aksi perampokan terhadap warga.',
    text: 'Merampok / membegal warga'
  },
  {
    value: 'menyerang',
    label: 'Menyerang Warga',
    emoji: '⚔️',
    description: 'Kekerasan atau penyerangan fisik.',
    text: 'Menyerang warga secara ilegal'
  },
  {
    value: 'razia',
    label: 'Kabur dari Razia',
    emoji: '🚨',
    description: 'Tidak kooperatif saat pemeriksaan.',
    text: 'Melarikan diri dari razia Polisi'
  },
  {
    value: 'denda',
    label: 'Menolak Bayar Denda',
    emoji: '💸',
    description: 'Menolak menyelesaikan sanksi.',
    text: 'Menolak membayar denda yang dijatuhkan'
  },
  {
    value: 'maks_warn',
    label: 'Batas Peringatan (5/5)',
    emoji: '⚠️',
    description: 'Mencapai batas maksimal peringatan.',
    text: 'Mencapai batas maksimal 5 poin peringatan'
  }
];
// ===================================================================

function toNonNegNum(value) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function fmt(value) {
  return Math.floor(Number(value ?? 0)).toLocaleString('id-ID');
}

function normalizeJobKey(job) {
  return String(job || '').toLowerCase().replace(/[\s_-]+/g, '');
}

function renderWarnBar(warns, required = REQUIRED_WARNS) {
  const filled = Math.max(0, Math.min(required, warns));
  return `\`[${'█'.repeat(filled)}${'░'.repeat(required - filled)}]\``;
}

function sanitizeReason(raw) {
  const clean = String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return DEFAULT_REASON;
  return clean.slice(0, MAX_REASON_LENGTH);
}

function getActiveJail(userData) {
  if (!userData?.jail?.status) return { active: false, expired: false, until: 0, reason: '' };
  const until = Number(userData.jail.until || 0);
  if (until > 0 && Date.now() < until) {
    return {
      active: true,
      expired: false,
      until,
      reason: sanitizeReason(userData.jail.reason)
    };
  }
  return { active: false, expired: true, until: 0, reason: '' };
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

async function checkAndClearJail(userId, userData) {
  const info = getActiveJail(userData);
  if (info.expired) {
    userData.jail = { status: false, reason: null, until: 0 };
    await saveUserWithRetry(userId, userData);
    return { jailed: false };
  }
  if (info.active) {
    const unix = Math.floor(info.until / 1000);
    return {
      jailed: true,
      message: `⛓️ Kamu sedang berada di penjara dan tidak bisa bertugas! Bebas <t:${unix}:R> atau gunakan \`!keluarpenjara\`.`
    };
  }
  return { jailed: false };
}

async function resolveTargetAndReason(message, tokens) {
  const mentionIds = [];
  const otherTokens = [];

  for (const token of tokens) {
    const match = token.match(MENTION_REGEX);
    if (match) mentionIds.push(match[1]);
    else otherTokens.push(token);
  }

  const uniqueMentionIds = [...new Set(mentionIds)];
  if (uniqueMentionIds.length > 1) {
    return { error: 'Hanya bisa memproses **1 tersangka** dalam satu perintah.' };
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
    const rawReason = otherTokens.join(' ').trim();
    return {
      targetUser,
      hasCustomReason: rawReason.length > 0,
      reason: rawReason ? sanitizeReason(rawReason) : DEFAULT_REASON
    };
  }

  // 2. Dukungan User ID langsung di argumen pertama
  if (otherTokens.length > 0 && SNOWFLAKE_REGEX.test(otherTokens[0])) {
    const targetId = otherTokens[0];
    const targetUser = await message.client.users.fetch(targetId).catch(() => null);
    if (!targetUser) {
      return { error: `Pengguna dengan ID \`${targetId}\` tidak ditemukan.` };
    }
    const rawReason = otherTokens.slice(1).join(' ').trim();
    return {
      targetUser,
      hasCustomReason: rawReason.length > 0,
      reason: rawReason ? sanitizeReason(rawReason) : DEFAULT_REASON
    };
  }

  // 3. Dukungan reply pesan tersangka
  if (message.reference?.messageId) {
    const replied = await message.fetchReference().catch(() => null);
    if (replied?.author) {
      const rawReason = otherTokens.join(' ').trim();
      return {
        targetUser: replied.author,
        hasCustomReason: rawReason.length > 0,
        reason: rawReason ? sanitizeReason(rawReason) : DEFAULT_REASON
      };
    }
  }

  return { targetUser: null, hasCustomReason: false, reason: DEFAULT_REASON };
}

function buildHelpEmbed(author, authorData, invoked) {
  const isPolisi = normalizeJobKey(authorData?.job) === 'polisi';
  const statusLine = authorData
    ? isPolisi
      ? `✅ **Status Kamu:** 👮 **Polisi** (\`${fmt(authorData.jobexp)}\` shift/penangkapan)`
      : `⚠️ **Status Kamu:** **${authorData.job || 'Pengangguran'}** *(ambil job di \`!job apply polisi\`)*`
    : '';

  return new EmbedBuilder()
    .setColor(0x2b6cb0)
    .setAuthor({
      name: `Panduan Penangkapan Polisi • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('👮 Perintah Penjara')
    .setDescription(
      (statusLine ? `${statusLine}\n\n` : '') +
      `**Cara termudah menggunakan \`${invoked}\`:**\n` +
      `• \`${invoked} @user <alasan>\` — langsung penjarakan\n` +
      `• \`${invoked} @user\` — buka panel **pilih alasan cepat** & konfirmasi\n` +
      `• **Reply** pesan target lalu ketik \`${invoked}\` *(atau \`${invoked} <alasan>\`)*\n` +
      `• \`${invoked} <user_id> <alasan>\` — tangkap memakai ID Discord\n` +
      `• \`${invoked} cek @user\` — cek poin peringatan & status penjara target\n\n` +
      `📋 **Syarat:** Job **Polisi** • Target memiliki minimal **${REQUIRED_WARNS} poin peringatan** • Durasi tahanan **24 jam**.`
    )
    .setFooter({ text: 'Tip: Poin peringatan target akan direset ke 0 setelah dipenjara.' });
}

function buildNeedPolisiEmbed(author, currentJobRaw, invoked) {
  const currentJobLabel = currentJobRaw && normalizeJobKey(currentJobRaw) !== 'pengangguran'
    ? currentJobRaw
    : 'Pengangguran';

  return new EmbedBuilder()
    .setColor(0xf39c12)
    .setAuthor({
      name: `Butuh Pekerjaan Polisi • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('👮 Pekerjaan Kamu Bukan Polisi')
    .setDescription(
      `Perintah \`${invoked}\` khusus untuk pekerjaan **Polisi**.\n` +
      `Pekerjaan kamu saat ini: **${currentJobLabel}**.\n\n` +
      `**Cara mengambil pekerjaan Polisi:**\n` +
      `• Ketik \`!job apply polisi\` *(atau klik tombol **Ambil Job Polisi** di bawah)*\n` +
      `• Lihat daftar pekerjaan lain di \`!job list\``
    )
    .setFooter({ text: 'Mengambil job Polisi akan mengganti pekerjaanmu saat ini.' });
}

function buildNeedPolisiButtons(disabled = false) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('jail_apply_polisi')
        .setLabel('Ambil Job Polisi')
        .setEmoji('👮')
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId('jail_cancel')
        .setLabel('Batal')
        .setEmoji('✖️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    )
  ];
}

function buildSuspectPanelEmbed(author, targetUser, targetData, currentReason, mode = 'arrest') {
  const warns = toNonNegNum(targetData?.warn);
  const jailInfo = getActiveJail(targetData);
  const canArrest = !jailInfo.active && warns >= REQUIRED_WARNS && targetUser.id !== author.id;

  let color = 0x3498db;
  let title = '📋 Berkas Tersangka';
  let statusText = '';

  if (jailInfo.active) {
    color = 0x95a5a6;
    title = '⛓️ Tersangka Sudah Di Penjara';
    const unix = Math.floor(jailInfo.until / 1000);
    statusText =
      `🔒 **Status:** Dipenjara — bebas <t:${unix}:R>\n` +
      `📝 **Alasan Sebelumnya:** ${jailInfo.reason}`;
  } else if (warns < REQUIRED_WARNS) {
    color = 0xe74c3c;
    title = '❌ Belum Memenuhi Syarat Penjara';
    statusText =
      `🟢 **Status:** Bebas\n` +
      `ℹ️ Kurang **${REQUIRED_WARNS - warns}** poin peringatan lagi untuk bisa dipenjara.`;
  } else {
    color = 0xe67e22;
    title = mode === 'check' ? '🚨 Siap Ditangkap!' : '👮 Konfirmasi Penangkapan';
    statusText =
      `🟢 **Status:** Bebas *(memenuhi syarat penahanan)*\n` +
      `⏱️ **Durasi Tahanan:** 24 jam (1 hari)\n` +
      `📝 **Alasan Terpilih:** ${currentReason}`;
  }

  const embed = new EmbedBuilder()
    .setColor(color)
    .setAuthor({
      name: `Berkas Kepolisian • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(title)
    .setThumbnail(targetUser.displayAvatarURL())
    .setDescription(
      `👤 **Target:** ${targetUser} (\`${targetUser.username}\`)\n` +
      `⚠️ **Peringatan:** ${renderWarnBar(warns)} **\`${warns}/${REQUIRED_WARNS}\`**\n\n` +
      statusText
    );

  if (canArrest) {
    embed.setFooter({ text: 'Pilih preset alasan, tulis alasan sendiri, atau langsung klik Tangkap Sekarang.' });
  } else {
    embed.setFooter({ text: `Syarat penangkapan: minimal ${REQUIRED_WARNS} poin peringatan.` });
  }

  return embed;
}

function buildArrestComponents(selectedPresetValue, disabled = false) {
  const selectRow = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('jail_reason_preset')
      .setPlaceholder('Pilih preset alasan penangkapan (opsional)...')
      .setDisabled(disabled)
      .addOptions(
        REASON_PRESETS.map(p => ({
          label: p.label,
          value: p.value,
          emoji: p.emoji,
          description: p.description,
          default: p.value === selectedPresetValue
        }))
      )
  );

  const btnRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('jail_confirm')
      .setLabel('Tangkap Sekarang')
      .setEmoji('⛓️')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('jail_custom_reason')
      .setLabel('Tulis Alasan')
      .setEmoji('✏️')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('jail_cancel')
      .setLabel('Batal')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );

  return [selectRow, btnRow];
}

function buildSuccessEmbed(author, targetUser, reason, untilMs, dmSent, jobexpAfter, jobexpWarning) {
  const unix = Math.floor(untilMs / 1000);
  const dmNote = dmSent ? '✅ Notifikasi DM terkirim' : '⚠️ DM target tertutup (notifikasi tidak terkirim)';
  const expNote = jobexpWarning
    ? '⚠️ Tersangka sudah dipenjara, tetapi sinkronisasi `jobexp` gagal.'
    : `📈 **Pengalaman Polisi:** \`${fmt(jobexpAfter)}\` shift/penangkapan (+1)`;

  return new EmbedBuilder()
    .setColor(0x2ecc71)
    .setAuthor({
      name: `Penangkapan Berhasil • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('⛓️ Tersangka Berhasil Dipenjara!')
    .setThumbnail(targetUser.displayAvatarURL())
    .setDescription(
      `👤 **Tersangka:** ${targetUser} (\`${targetUser.username}\`)\n` +
      `📝 **Alasan:** ${reason}\n` +
      `🕒 **Bebas Pada:** <t:${unix}:F> (<t:${unix}:R>)\n` +
      `♻️ **Poin Peringatan:** Direset ke \`0/${REQUIRED_WARNS}\`\n\n` +
      `${expNote}\n` +
      `📨 ${dmNote}`
    )
    .setFooter({ text: 'Tersangka dapat bebas lebih awal melalui !keluarpenjara' });
}

async function executeArrest(author, targetUser, rawReason) {
  const reason = sanitizeReason(rawReason);

  const [authorData, targetData] = await Promise.all([
    api.getUser(author.id, author.username),
    api.getUser(targetUser.id, targetUser.username)
  ]);

  if (!authorData || typeof authorData !== 'object' || !targetData || typeof targetData !== 'object') {
    throw new Error('Data pengguna tidak valid.');
  }

  // 1. Cek apakah Polisi sendiri sedang dipenjara
  const authorJail = await checkAndClearJail(author.id, authorData);
  if (authorJail.jailed) {
    return { ok: false, reason: 'author_jailed', message: authorJail.message, authorData, targetData };
  }

  // 2. Cek job Polisi
  if (normalizeJobKey(authorData.job) !== 'polisi') {
    return { ok: false, reason: 'not_polisi', authorData, targetData };
  }

  // 3. Cek status penjara target saat ini
  const targetJail = getActiveJail(targetData);
  if (targetJail.active) {
    const unix = Math.floor(targetJail.until / 1000);
    return {
      ok: false,
      reason: 'already_jailed',
      message: `❗ **${targetUser.username}** sudah berada di dalam penjara (bebas <t:${unix}:R>).`,
      authorData,
      targetData
    };
  }

  // 4. Cek poin peringatan target
  const targetWarns = toNonNegNum(targetData.warn);
  if (targetWarns < REQUIRED_WARNS) {
    return {
      ok: false,
      reason: 'insufficient_warns',
      authorData,
      targetData,
      warns: targetWarns
    };
  }

  // 5. Simpan data target DULU agar jobexp tidak bertambah jika penangkapan gagal
  const untilMs = Date.now() + JAIL_TIME;
  targetData.jail = { status: true, reason, until: untilMs };
  targetData.warn = 0;

  await saveUserWithRetry(targetUser.id, targetData);

  // 6. Baru update jobexp Polisi secara terpisah
  let jobexpWarning = false;
  const nextJobExp = toNonNegNum(authorData.jobexp) + 1;
  authorData.jobexp = nextJobExp;
  try {
    await saveUserWithRetry(author.id, authorData);
  } catch (err) {
    jobexpWarning = true;
    console.error('[PENJARA JOBEXP SAVE ERROR]', err);
  }

  // 7. Kirim DM notifikasi ke tersangka (tanpa spam pesan channel jika DM terkunci)
  let dmSent = false;
  const unix = Math.floor(untilMs / 1000);
  try {
    await targetUser.send({
      embeds: [
        new EmbedBuilder()
          .setColor(0xe74c3c)
          .setTitle('⛓️ Kamu Telah Dipenjara!')
          .setDescription(
            `Kamu dipenjara oleh Polisi **${author.username}** selama **24 jam**.\n\n` +
            `📝 **Alasan:** ${reason}\n` +
            `🕒 **Bebas Pada:** <t:${unix}:F> (<t:${unix}:R>)\n\n` +
            `Selama berada di penjara kamu tidak bisa menjalankan perintah RPG. Gunakan \`!keluarpenjara\` jika ingin bebas lebih awal.`
          )
      ]
    });
    dmSent = true;
  } catch {
    dmSent = false;
  }

  return {
    ok: true,
    embed: buildSuccessEmbed(author, targetUser, reason, untilMs, dmSent, nextJobExp, jobexpWarning)
  };
}

function attachCollector(replyMsg, author, targetUser, invoked, initialState) {
  const state = {
    view: initialState.view, // 'need_polisi' | 'arrest_panel'
    mode: initialState.mode || 'arrest',
    authorData: initialState.authorData,
    targetData: initialState.targetData,
    reason: initialState.reason || DEFAULT_REASON,
    presetValue: initialState.presetValue || null,
    activeModalId: null,
    busy: false,
    closed: false
  };

  const renderCurrent = (disabled = false) => {
    if (state.view === 'need_polisi') {
      return {
        embeds: [buildNeedPolisiEmbed(author, state.authorData?.job, invoked)],
        components: buildNeedPolisiButtons(disabled)
      };
    }
    return {
      embeds: [buildSuspectPanelEmbed(author, targetUser, state.targetData, state.reason, state.mode)],
      components: buildArrestComponents(state.presetValue, disabled)
    };
  };

  const collector = replyMsg.createMessageComponentCollector({
    idle: COLLECTOR_IDLE_MS,
    time: COLLECTOR_MAX_MS
  });

  collector.on('collect', async (interaction) => {
    if (interaction.user.id !== author.id) {
      return interaction.reply({
        content: 'Panel penangkapan ini milik Polisi lain!',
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

    // Modal harus dibuka sebelum deferUpdate & tidak menahan state.busy
    if (cid === 'jail_custom_reason' && state.view === 'arrest_panel') {
      const modalId = `jail_modal_${replyMsg.id}_${Date.now()}`;
      state.activeModalId = modalId;

      const modal = new ModalBuilder()
        .setCustomId(modalId)
        .setTitle('Alasan Penangkapan')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('jail_reason_input')
              .setLabel(`Alasan (maks. ${MAX_REASON_LENGTH} karakter)`)
              .setPlaceholder('Contoh: Merampok warga di depan minimarket')
              .setValue(state.reason === DEFAULT_REASON ? '' : state.reason.slice(0, MAX_REASON_LENGTH))
              .setStyle(TextInputStyle.Paragraph)
              .setRequired(true)
              .setMaxLength(MAX_REASON_LENGTH)
          )
        );

      try {
        await interaction.showModal(modal);
      } catch (err) {
        console.error('[PENJARA MODAL OPEN ERROR]', err);
        return;
      }

      const submitted = await interaction.awaitModalSubmit({
        time: MODAL_TIMEOUT_MS,
        filter: i => i.customId === modalId && i.user.id === author.id
      }).catch(() => null);

      if (!submitted || state.activeModalId !== modalId) return;
      if (state.closed) {
        await submitted.reply({
          content: 'Sesi penangkapan sudah berakhir. Jalankan ulang perintah `!penjara`.',
          flags: MessageFlags.Ephemeral
        }).catch(() => {});
        return;
      }

      state.reason = sanitizeReason(submitted.fields.getTextInputValue('jail_reason_input'));
      state.presetValue = null;
      state.busy = true;
      try {
        await submitted.deferUpdate();
        await submitted.editReply(renderCurrent(false));
      } catch (err) {
        console.error('[PENJARA MODAL UPDATE ERROR]', err);
      } finally {
        state.busy = false;
      }
      return;
    }

    state.busy = true;
    try {
      if (interaction.isStringSelectMenu() && cid === 'jail_reason_preset' && state.view === 'arrest_panel') {
        const picked = REASON_PRESETS.find(p => p.value === interaction.values[0]);
        if (!picked) return;
        state.presetValue = picked.value;
        state.reason = picked.text;
        await interaction.update(renderCurrent(false));
        return;
      }

      if (!interaction.isButton()) return;

      if (cid === 'jail_cancel') {
        state.closed = true;
        state.activeModalId = null;
        collector.stop('cancelled');
        await interaction.update({
          embeds: [
            new EmbedBuilder()
              .setColor(0x95a5a6)
              .setTitle('❌ Penangkapan Dibatalkan')
              .setDescription('Tidak ada perubahan pada status target maupun Polisi.')
          ],
          components: []
        });
        return;
      }

      if (cid === 'jail_apply_polisi') {
        const locks = acquireLocks([author.id]);
        if (!locks) {
          return interaction.reply({
            content: '⏳ Aksi pekerjaanmu masih diproses, tunggu sebentar.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        await interaction.deferUpdate();
        try {
          const freshAuthor = await api.getUser(author.id, author.username);
          if (!freshAuthor || typeof freshAuthor !== 'object') throw new Error('Data pengguna tidak valid.');

          freshAuthor.job = 'Polisi';
          await saveUserWithRetry(author.id, freshAuthor);
          state.authorData = freshAuthor;

          if (!targetUser) {
            state.closed = true;
            collector.stop('applied');
            await interaction.editReply({
              embeds: [
                new EmbedBuilder()
                  .setColor(0x2ecc71)
                  .setTitle('✅ Berhasil Bekerja sebagai Polisi!')
                  .setDescription(
                    `Sekarang kamu resmi bertugas sebagai **👮 Polisi**.\n\n` +
                    `• Tangkap tersangka: \`${invoked} @user <alasan>\`\n` +
                    `• Cek peringatan target: \`${invoked} cek @user\`\n` +
                    `• Shift patroli biasa: \`!job work\``
                  )
              ],
              components: []
            });
            return;
          }

          const freshTarget = await api.getUser(targetUser.id, targetUser.username);
          if (!freshTarget || typeof freshTarget !== 'object') throw new Error('Data target tidak valid.');
          state.targetData = freshTarget;

          const jailInfo = getActiveJail(freshTarget);
          const warns = toNonNegNum(freshTarget.warn);
          if (jailInfo.active || warns < REQUIRED_WARNS) {
            state.closed = true;
            collector.stop('checked');
            await interaction.editReply({
              embeds: [
                buildSuspectPanelEmbed(author, targetUser, freshTarget, state.reason, state.mode)
                  .setFooter({ text: 'Berhasil mengambil job Polisi! Target belum bisa dipenjara saat ini.' })
              ],
              components: []
            });
            return;
          }

          state.view = 'arrest_panel';
          await interaction.editReply(renderCurrent(false));
        } finally {
          releaseLocks(locks);
        }
        return;
      }

      if (cid === 'jail_confirm' && state.view === 'arrest_panel') {
        const locks = acquireLocks([author.id, targetUser.id]);
        if (!locks) {
          return interaction.reply({
            content: '⏳ Tersangka atau akunmu sedang diproses perintah lain, tunggu sebentar.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        await interaction.deferUpdate();
        try {
          const result = await executeArrest(author, targetUser, state.reason);
          if (result.authorData) state.authorData = result.authorData;
          if (result.targetData) state.targetData = result.targetData;

          if (!result.ok) {
            if (result.reason === 'not_polisi') {
              state.view = 'need_polisi';
              await interaction.editReply(renderCurrent(false));
              return;
            }

            if (result.reason === 'insufficient_warns') {
              state.closed = true;
              collector.stop('blocked');
              await interaction.editReply({
                embeds: [buildSuspectPanelEmbed(author, targetUser, result.targetData, state.reason, state.mode)],
                components: []
              });
              return;
            }

            state.closed = true;
            collector.stop('blocked');
            await interaction.editReply({ content: result.message, embeds: [], components: [] });
            return;
          }

          state.closed = true;
          collector.stop('arrested');
          await interaction.editReply({ content: null, embeds: [result.embed], components: [] });
        } finally {
          releaseLocks(locks);
        }
      }
    } catch (err) {
      console.error('[PENJARA INTERACTION ERROR]', err);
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
    if (state.closed || ['arrested', 'cancelled', 'applied', 'checked', 'blocked'].includes(reason)) return;
    state.closed = true;
    state.activeModalId = null;
    try {
      await replyMsg.edit({ components: renderCurrent(true).components });
    } catch (err) {
      if (err?.code !== 10008) {
        console.error('[PENJARA END ERROR]', err.message);
      }
    }
  });
}

export default {
  prefix: 'penjara',
  category: 'rpg',
  aliases: ['jail', 'tangkap'],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!penjara';
    const author = message.author;
    const firstArg = args[0]?.toLowerCase();

    try {
      if (firstArg && HELP_SUBCOMMANDS.has(firstArg)) {
        const authorData = await api.getUser(author.id, author.username).catch(() => null);
        return message.reply({ embeds: [buildHelpEmbed(author, authorData, invoked)] });
      }

      message.channel?.sendTyping?.().catch(() => {});

      const isCheckMode = Boolean(firstArg && CHECK_SUBCOMMANDS.has(firstArg));
      const parseTokens = isCheckMode ? args.slice(1) : args;
      const resolved = await resolveTargetAndReason(message, parseTokens);
      if (resolved.error) {
        return message.reply(`⚠️ ${resolved.error}`);
      }

      const { targetUser, hasCustomReason, reason } = resolved;

      if (targetUser && !isCheckMode) {
        if (targetUser.id === author.id) {
          return message.reply('❌ Kamu tidak bisa memenjarakan diri sendiri!');
        }
        if (targetUser.bot) {
          return message.reply('❌ Kamu tidak bisa memenjarakan bot!');
        }
      } else if (targetUser && targetUser.bot) {
        return message.reply('❌ Bot tidak memiliki data peringatan atau penjara.');
      }

      const authorData = await api.getUser(author.id, author.username);
      if (!authorData || typeof authorData !== 'object') {
        throw new Error('Data pengguna tidak valid.');
      }

      // 1. Cek apakah Polisi sendiri sedang di penjara
      const authorJail = await checkAndClearJail(author.id, authorData);
      if (authorJail.jailed) {
        return message.reply(authorJail.message);
      }

      // 2. Wajib pekerjaan Polisi + tombol ambil job instan
      if (normalizeJobKey(authorData.job) !== 'polisi') {
        const validTarget = targetUser && targetUser.id !== author.id && !targetUser.bot ? targetUser : null;
        const replyMsg = await message.reply({
          embeds: [buildNeedPolisiEmbed(author, authorData.job, invoked)],
          components: buildNeedPolisiButtons(false)
        });
        attachCollector(replyMsg, author, validTarget, invoked, {
          view: 'need_polisi',
          mode: isCheckMode ? 'check' : 'arrest',
          authorData,
          targetData: null,
          reason
        });
        return;
      }

      // 3. Tanpa target -> tampilkan panduan penggunaan ringkas
      if (!targetUser) {
        return message.reply({ embeds: [buildHelpEmbed(author, authorData, invoked)] });
      }

      // 4. Mode cek peringatan / status penjara tersangka
      if (isCheckMode) {
        const targetData = await api.getUser(targetUser.id, targetUser.username);
        if (!targetData || typeof targetData !== 'object') {
          throw new Error('Data target tidak valid.');
        }

        const jailInfo = getActiveJail(targetData);
        const warns = toNonNegNum(targetData.warn);
        const canArrest = !jailInfo.active && warns >= REQUIRED_WARNS && targetUser.id !== author.id;
        const embed = buildSuspectPanelEmbed(author, targetUser, targetData, reason, 'check');

        if (!canArrest) {
          return message.reply({ embeds: [embed] });
        }

        const replyMsg = await message.reply({
          embeds: [embed],
          components: buildArrestComponents(null, false)
        });
        attachCollector(replyMsg, author, targetUser, invoked, {
          view: 'arrest_panel',
          mode: 'check',
          authorData,
          targetData,
          reason
        });
        return;
      }

      // 5. Fast path: jika alasan sudah ditulis langsung -> eksekusi tanpa klik tambahan
      if (hasCustomReason) {
        const locks = acquireLocks([author.id, targetUser.id]);
        if (!locks) {
          return message.reply('⏳ Tersangka atau akunmu sedang diproses perintah lain, tunggu sebentar.');
        }
        try {
          const result = await executeArrest(author, targetUser, reason);
          if (!result.ok) {
            if (result.reason === 'insufficient_warns') {
              return message.reply({
                embeds: [buildSuspectPanelEmbed(author, targetUser, result.targetData, reason, 'arrest')]
              });
            }
            return message.reply(result.message);
          }
          return message.reply({ embeds: [result.embed] });
        } finally {
          releaseLocks(locks);
        }
      }

      // 6. Mode mudah: tanpa alasan -> buka berkas penangkapan dengan preset alasan & modal
      const targetData = await api.getUser(targetUser.id, targetUser.username);
      if (!targetData || typeof targetData !== 'object') {
        throw new Error('Data target tidak valid.');
      }

      const jailInfo = getActiveJail(targetData);
      const warns = toNonNegNum(targetData.warn);
      const embed = buildSuspectPanelEmbed(author, targetUser, targetData, reason, 'arrest');

      if (jailInfo.active || warns < REQUIRED_WARNS) {
        return message.reply({ embeds: [embed] });
      }

      const replyMsg = await message.reply({
        embeds: [embed],
        components: buildArrestComponents(null, false)
      });
      attachCollector(replyMsg, author, targetUser, invoked, {
        view: 'arrest_panel',
        mode: 'arrest',
        authorData,
        targetData,
        reason
      });
    } catch (error) {
      console.error('[PENJARA CMD ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan: ${error.message}`).catch(() => {});
    }
  }
};