import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags
} from 'discord.js';
import api from '../../services/api-handler.js';

const activeSessions = new Map(); // userId -> { startedAt, messageUrl }

const COOLDOWN_MS = 15 * 60 * 1000;
const IDLE_TIMEOUT_MS = 2 * 60 * 1000;
const MAX_SESSION_MS = 10 * 60 * 1000;

const HEALTH_COST = 10;
const STAMINA_COST = 5;
const DISEASE_CHANCE = 0.1; // 10% peluang penyakit langka saat menamatkan semua 10 area

const AREA_DEFS = [
  { name: 'Hutan', emoji: '🌲' },
  { name: 'Desa', emoji: '🏘️' },
  { name: 'Gua', emoji: '🕳️' },
  { name: 'Puncak', emoji: '⛰️' },
  { name: 'Danau', emoji: '🏞️' },
  { name: 'Kastil', emoji: '🏰' },
  { name: 'Pulau', emoji: '🏝️' },
  { name: 'Hutan Gelap', emoji: '🌑' },
  { name: 'Reruntuhan', emoji: '🏛️' },
  { name: 'Kuil', emoji: '⛩️' }
];

const RESOURCE_META = {
  exp: { label: 'EXP', emoji: '✨' },
  money: { label: 'Money', emoji: '💰' },
  potion: { label: 'Potion', emoji: '🧪' },
  emas: { label: 'Emas', emoji: '🪙' },
  diamond: { label: 'Diamond', emoji: '💎' },
  emerald: { label: 'Emerald', emoji: '❇️' },
  limit: { label: 'Limit', emoji: '🎟️' },
  common: { label: 'Common', emoji: '📦' },
  uncommon: { label: 'Uncommon', emoji: '🎁' },
  mythic: { label: 'Mythic', emoji: '🔮' },
  legendary: { label: 'Legendary', emoji: '👑' }
};

const RARE_ITEMS = new Set(['diamond', 'emerald', 'mythic', 'legendary']);

function rollAreaReward(index) {
  return {
    exp: 30 + index * 10,
    money: Math.floor(Math.random() * 5000) + 1000,
    potion: Math.random() > 0.7 ? 1 : 0,
    diamond: Math.random() > 0.995 ? 1 : 0,
    emerald: Math.random() > 0.995 ? 1 : 0,
    emas: Math.random() > 0.8 ? 1 : 0,
    limit: Math.random() > 0.98 ? 1 : 0,
    common: Math.random() > 0.97 ? 1 : 0,
    uncommon: Math.random() > 0.985 ? 1 : 0,
    mythic: Math.random() > 0.995 ? 1 : 0,
    legendary: Math.random() > 0.999 ? 1 : 0
  };
}

function formatTime(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes > 0) return `${minutes} menit ${seconds} detik`;
  return `${seconds} detik`;
}

function renderProgressBar(current, total, width = 10) {
  const filled = Math.max(0, Math.min(width, Math.round((current / total) * width)));
  return `\`[${'█'.repeat(filled)}${'░'.repeat(width - filled)}]\` **${current}/${total}**`;
}

function formatRewards(rewardObj, compact = false) {
  const items = Object.keys(RESOURCE_META)
    .filter(key => (rewardObj[key] || 0) > 0)
    .map(key => {
      const meta = RESOURCE_META[key];
      const amount = Number(rewardObj[key]).toLocaleString('id-ID');
      return compact
        ? `${meta.emoji} +${amount} ${meta.label}`
        : `${meta.emoji} **+${amount}** ${meta.label}`;
    });

  if (!items.length) return '_Tidak ada hasil_';
  return compact ? items.join(' • ') : items.join('\n');
}

function hasRareDrop(rewardObj) {
  return Object.keys(rewardObj).some(key => RARE_ITEMS.has(key) && rewardObj[key] > 0);
}

function simulateSingleArea(session) {
  if (session.exploredCount >= AREA_DEFS.length) {
    return session.diseaseTriggered ? 'disease' : 'completed';
  }
  if (session.healthLeft <= 0) return 'health_empty';
  if (session.staminaLeft <= 0) return 'stamina_empty';

  const areaIndex = session.exploredCount;
  const area = AREA_DEFS[areaIndex];
  const reward = rollAreaReward(areaIndex);

  for (const [key, value] of Object.entries(reward)) {
    if (value > 0) {
      session.lootDelta[key] = (session.lootDelta[key] || 0) + value;
    }
  }

  const hCost = Math.min(HEALTH_COST, session.healthLeft);
  session.healthUsed += hCost;
  session.healthLeft -= hCost;

  const sCost = Math.min(STAMINA_COST, session.staminaLeft);
  session.staminaUsed += sCost;
  session.staminaLeft -= sCost;

  session.exploredCount += 1;
  session.lastResult = {
    area,
    reward,
    hCost,
    sCost,
    rareDrop: hasRareDrop(reward)
  };

  if (session.exploredCount >= AREA_DEFS.length) {
    if (Math.random() < DISEASE_CHANCE) {
      session.diseaseTriggered = true;
      session.healthLeft = 0;
      session.staminaLeft = 0;
      return 'disease';
    }
    return 'completed';
  }

  if (session.healthLeft <= 0) return 'health_empty';
  if (session.staminaLeft <= 0) return 'stamina_empty';
  return null;
}

function applyDeltaToUser(freshUser, session) {
  if (!freshUser.rpg || typeof freshUser.rpg !== 'object') {
    freshUser.rpg = {};
  }

  const expGain = session.lootDelta.exp || 0;
  if (expGain > 0) {
    freshUser.rpg.exp = (Number(freshUser.rpg.exp) || 0) + expGain;
  }

  for (const [key, amount] of Object.entries(session.lootDelta)) {
    if (key === 'exp' || !amount) continue;
    freshUser[key] = (Number(freshUser[key]) || 0) + amount;
  }

  if (session.diseaseTriggered) {
    freshUser.rpg.health = 0;
    freshUser.stamina = 0;
  } else {
    freshUser.rpg.health = Math.max(0, Number(freshUser.rpg.health || 0) - session.healthUsed);
    freshUser.stamina = Math.max(0, Number(freshUser.stamina || 0) - session.staminaUsed);
  }

  freshUser.lastadventure = Date.now();
  return freshUser;
}

async function commitSession(authorId, authorUsername, session) {
  if (session.exploredCount === 0) {
    return { ok: true, saved: false };
  }

  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const freshUser = await api.getUser(authorId, authorUsername);
      if (Date.now() - Number(freshUser.lastadventure || 0) < COOLDOWN_MS) {
        return { ok: false, reason: 'cooldown' };
      }

      applyDeltaToUser(freshUser, session);
      await api.updateUser(authorId, freshUser);

      return {
        ok: true,
        saved: true,
        health: Number(freshUser.rpg?.health ?? session.healthLeft),
        stamina: Number(freshUser.stamina ?? session.staminaLeft)
      };
    } catch (err) {
      lastError = err;
      if (attempt === 1) {
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
  }
  throw lastError || new Error('Gagal menyimpan hasil petualangan.');
}

function buildHelpEmbed(invoked) {
  const areaList = AREA_DEFS.map((a, i) => `${i + 1}. ${a.emoji} ${a.name}`).join('\n');
  return new EmbedBuilder()
    .setColor(0x3498DB)
    .setTitle('🗺️ Panduan Game Petualangan')
    .setDescription(
      `Ketik \`${invoked}\` atau \`${invoked} start\` untuk memulai ekspedisi 10 area petualangan interaktif.`
    )
    .addFields(
      {
        name: 'Kontrol',
        value:
          '• **Jelajahi** — selesaikan 1 area per klik\n' +
          '• **Jelajahi Semua** — langsung selesaikan sisa area (otomatis berhenti jika HP/stamina habis)\n' +
          '• **Batal / Klaim & Berhenti** — batalkan tanpa cooldown (0 area) atau klaim hasil sejauh ini'
      },
      {
        name: 'Aturan & Risiko',
        value:
          `• Biaya per area: **-${HEALTH_COST} HP**, **-${STAMINA_COST} Stamina**\n` +
          `• Event langka (area ke-10): **${Math.round(DISEASE_CHANCE * 100)}%** risiko penyakit langka (HP & Stamina langsung ke **0**, loot tetap aman)\n` +
          '• Cooldown: **15 menit** (hanya aktif jika minimal 1 area dijelajahi)'
      },
      {
        name: 'Daftar 10 Area',
        value: areaList
      }
    );
}

function buildActiveEmbed(session, authorUsername) {
  const nextArea = AREA_DEFS[session.exploredCount];
  const lines = [
    renderProgressBar(session.exploredCount, AREA_DEFS.length),
    nextArea ? `\nArea berikutnya: ${nextArea.emoji} **${nextArea.name}**` : ''
  ];

  if (session.lastResult) {
    const { area, reward, hCost, sCost, rareDrop } = session.lastResult;
    lines.push(`\n**Hasil terakhir (${area.emoji} ${area.name}):**`);
    lines.push(formatRewards(reward, true));
    lines.push(`❤️ -${hCost} HP • ⚡ -${sCost} Stamina`);
    if (rareDrop) {
      lines.push('✨ **Drop langka berhasil ditemukan!**');
    }
  } else {
    lines.push('\nKlik **Jelajahi** untuk memasuki area pertama, atau **Jelajahi Semua** untuk langsung menyelesaikan ekspedisi.');
  }

  if (session.exploredCount === AREA_DEFS.length - 1) {
    lines.push(
      `\n⚠️ **Area terakhir!** Terdapat **${Math.round(DISEASE_CHANCE * 100)}%** risiko terkena penyakit langka (HP & Stamina → 0).`
    );
  }

  return new EmbedBuilder()
    .setColor(0x2ECC71)
    .setTitle('🗺️ Ekspedisi Petualangan')
    .setDescription(lines.join('\n'))
    .addFields(
      {
        name: '📦 Total Loot Sementara',
        value: session.exploredCount > 0 ? formatRewards(session.lootDelta) : '_Belum ada loot_',
        inline: true
      },
      {
        name: '📊 Kondisi Saat Ini',
        value: `❤️ HP: **${session.healthLeft}**\n⚡ Stamina: **${session.staminaLeft}**`,
        inline: true
      }
    )
    .setFooter({
      text: `${authorUsername} • Idle 2 menit otomatis simpan & tutup`
    });
}

function buildFinalEmbed(session, authorUsername, stopReason, commitResult) {
  const headers = {
    completed: { color: 0x2ECC71, title: '🎉 Selamat, Petualangan Selesai!' },
    disease: { color: 0xE74C3C, title: '😷 Kamu Terkena Penyakit Langka!' },
    health_empty: { color: 0xE74C3C, title: '🩹 HP Habis — Petualangan Berakhir' },
    stamina_empty: { color: 0xF1C40F, title: '😮‍💨 Stamina Habis — Petualangan Berakhir' },
    timeout: { color: 0x95A5A6, title: '⌛ Waktu Habis — Sesi Ditutup' },
    stopped: session.exploredCount > 0
      ? { color: 0x3498DB, title: '✅ Hasil Petualangan Diklaim' }
      : { color: 0x95A5A6, title: '❌ Petualangan Dibatalkan' }
  };

  if (commitResult && !commitResult.ok) {
    return new EmbedBuilder()
      .setColor(0xE74C3C)
      .setTitle('⚠️ Hasil Petualangan Tidak Disimpan')
      .setDescription('Sesi ini sudah tersimpan sebelumnya atau kamu masih dalam cooldown.')
      .setFooter({ text: authorUsername });
  }

  const head = headers[stopReason] || headers.stopped;
  const lines = [renderProgressBar(session.exploredCount, AREA_DEFS.length)];

  if (session.exploredCount === 0) {
    lines.push('\nKamu belum menjelajahi area apa pun. Tidak ada HP, stamina, atau cooldown yang terpakai.');
    return new EmbedBuilder()
      .setColor(head.color)
      .setTitle(head.title)
      .setDescription(lines.join('\n'))
      .setFooter({ text: `${authorUsername} • Cooldown tidak terpakai` });
  }

  if (stopReason === 'disease') {
    lines.push('\nKamu terkena penyakit langka di akhir perjalanan — **HP dan Stamina turun ke 0**, namun seluruh hadiah tetap tersimpan!');
  }

  const remainingHp = commitResult?.health ?? session.healthLeft;
  const remainingSta = commitResult?.stamina ?? session.staminaLeft;
  const conditionText = stopReason === 'disease'
    ? '❤️ HP: **0** (penyakit langka)\n⚡ Stamina: **0** (penyakit langka)'
    : `❤️ HP: **${remainingHp}** (-${session.healthUsed})\n⚡ Stamina: **${remainingSta}** (-${session.staminaUsed})`;

  return new EmbedBuilder()
    .setColor(head.color)
    .setTitle(head.title)
    .setDescription(lines.join('\n'))
    .addFields(
      {
        name: `📦 Total Loot (${session.exploredCount} Area)`,
        value: formatRewards(session.lootDelta),
        inline: true
      },
      {
        name: '📊 Sisa Kondisi',
        value: conditionText,
        inline: true
      }
    )
    .setFooter({
      text: `${authorUsername} • Hasil tersimpan • Cooldown 15 menit dimulai`
    });
}

function buildButtons(session, disabled = false) {
  const remaining = Math.max(0, AREA_DEFS.length - session.exploredCount);
  const canContinue = !disabled && remaining > 0 && session.healthLeft > 0 && session.staminaLeft > 0;

  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('adv_one')
      .setLabel('Jelajahi')
      .setEmoji('🧭')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(!canContinue),
    new ButtonBuilder()
      .setCustomId('adv_all')
      .setLabel(`Jelajahi Semua (${remaining})`)
      .setEmoji('⚡')
      .setStyle(ButtonStyle.Success)
      .setDisabled(!canContinue),
    new ButtonBuilder()
      .setCustomId('adv_stop')
      .setLabel(session.exploredCount > 0 ? 'Klaim & Berhenti' : 'Batal')
      .setEmoji(session.exploredCount > 0 ? '🛑' : '✖️')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
}

export default {
  prefix: 'berpetualang',
  category: 'rpg',
  aliases: ['adventure', 'petualang'],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!berpetualang';
    const sub = args[0]?.toLowerCase();

    if (sub === 'help') {
      return message.reply({ embeds: [buildHelpEmbed(invoked)] });
    }

    const authorId = message.author.id;
    const authorUsername = message.author.username;

    if (activeSessions.has(authorId)) {
      const existing = activeSessions.get(authorId);
      const jumpNote = existing?.messageUrl ? `\nLanjutkan di: ${existing.messageUrl}` : '';
      return message.reply(`⏳ Kamu masih punya sesi berpetualang aktif.${jumpNote}`);
    }

    activeSessions.set(authorId, { startedAt: Date.now(), messageUrl: null });
    let sessionStarted = false;

    try {
      const userData = await api.getUser(authorId, authorUsername);
      const lastAdventure = Number(userData.lastadventure || 0);

      if (Date.now() - lastAdventure < COOLDOWN_MS) {
        const remaining = COOLDOWN_MS - (Date.now() - lastAdventure);
        return message.reply(`⏳ Silakan tunggu **${formatTime(remaining)}** lagi sebelum berpetualang kembali.`);
      }

      const startHealth = Number(userData.rpg?.health ?? 0);
      const startStamina = Number(userData.stamina ?? 0);
      if (startHealth <= 0 || startStamina <= 0) {
        return message.reply('❗ Kamu kelelahan atau terluka. Pulihkan dirimu terlebih dahulu dengan `!health`.');
      }

      const session = {
        exploredCount: 0,
        lootDelta: {},
        healthLeft: startHealth,
        healthUsed: 0,
        staminaLeft: startStamina,
        staminaUsed: 0,
        diseaseTriggered: false,
        lastResult: null,
        busy: false,
        finalizing: false
      };

      const sessionMsg = await message.reply({
        embeds: [buildActiveEmbed(session, authorUsername)],
        components: [buildButtons(session, false)]
      });

      sessionStarted = true;
      activeSessions.set(authorId, { startedAt: Date.now(), messageUrl: sessionMsg.url });

      const finalize = async (stopReason, interaction) => {
        if (session.finalizing) return;
        session.finalizing = true;

        try {
          const commitResult = await commitSession(authorId, authorUsername, session);
          const payload = {
            embeds: [buildFinalEmbed(session, authorUsername, stopReason, commitResult)],
            components: [buildButtons(session, true)]
          };
          if (interaction) {
            await interaction.editReply(payload);
          } else {
            await sessionMsg.edit(payload);
          }
        } catch (err) {
          console.error('[ADVENTURE COMMIT ERROR]', err);
          const errPayload = {
            embeds: [
              new EmbedBuilder()
                .setColor(0xE74C3C)
                .setTitle('❌ Gagal Menyimpan Hasil Petualangan')
                .setDescription(
                  `Terjadi gangguan saat menyimpan ke database: \`${err.message}\`\n` +
                  'Cooldown tidak dipotong — silakan coba lagi beberapa saat nanti.'
                )
                .setFooter({ text: authorUsername })
            ],
            components: [buildButtons(session, true)]
          };
          try {
            if (interaction) {
              await interaction.editReply(errPayload);
            } else {
              await sessionMsg.edit(errPayload);
            }
          } catch (editErr) {
            if (editErr?.code !== 10008) {
              console.error('[ADVENTURE EDIT ERROR]', editErr.message);
            }
          }
        } finally {
          activeSessions.delete(authorId);
        }
      };

      const collector = sessionMsg.createMessageComponentCollector({
        componentType: ComponentType.Button,
        idle: IDLE_TIMEOUT_MS,
        time: MAX_SESSION_MS
      });

      collector.on('collect', async (interaction) => {
        if (interaction.user.id !== authorId) {
          return interaction.reply({
            content: 'Ini sesi petualangan milik pemain lain. Ketik `!berpetualang` untuk memulai sesimu sendiri.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        if (session.busy || session.finalizing) {
          return interaction.reply({
            content: '⏳ Masih memproses aksi sebelumnya, tunggu sebentar.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        session.busy = true;
        try {
          await interaction.deferUpdate();
          if (session.finalizing) return;

          if (interaction.customId === 'adv_one') {
            const stopReason = simulateSingleArea(session);
            if (stopReason) {
              await finalize(stopReason, interaction);
              collector.stop(stopReason);
              return;
            }
            await interaction.editReply({
              embeds: [buildActiveEmbed(session, authorUsername)],
              components: [buildButtons(session, false)]
            });
          } else if (interaction.customId === 'adv_all') {
            let stopReason = null;
            while (!stopReason) {
              stopReason = simulateSingleArea(session);
            }
            await finalize(stopReason, interaction);
            collector.stop(stopReason);
          } else if (interaction.customId === 'adv_stop') {
            await finalize('stopped', interaction);
            collector.stop('stopped');
          }
        } catch (err) {
          console.error('[ADVENTURE INTERACTION ERROR]', err);
        } finally {
          session.busy = false;
        }
      });

      collector.on('end', async (_, reason) => {
        if (session.finalizing) return;
        try {
          const stopReason = reason === 'idle' || reason === 'time' ? 'timeout' : 'stopped';
          await finalize(stopReason, null);
        } catch (err) {
          console.error('[ADVENTURE END ERROR]', err);
          activeSessions.delete(authorId);
        }
      });
    } catch (error) {
      console.error('[ADVENTURE START ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan: ${error.message}`).catch(() => {});
    } finally {
      if (!sessionStarted) {
        activeSessions.delete(authorId);
      }
    }
  }
};