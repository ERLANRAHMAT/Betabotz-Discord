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

const DURABILITY_COST = 5; // Pickaxe berkurang 5 per area
const STAMINA_COST = 3;    // Stamina berkurang 3 per area
const HAZARD_CHANCE = 0.10; // 10% peluang keruntuhan kerikil kecil (set 0 untuk matikan)
const HAZARD_DAMAGE = 2;

const AREA_DEFS = [
  { name: 'Tambang Emas', emoji: '🪙' },
  { name: 'Tambang Perak', emoji: '🥈' },
  { name: 'Tambang Berlian', emoji: '💎' },
  { name: 'Tambang Batu Permata', emoji: '🔮' },
  { name: 'Tambang Uranium', emoji: '☢️' },
  { name: 'Tambang Emas Hitam', emoji: '🛢️' },
  { name: 'Tambang Kristal', emoji: '💠' },
  { name: 'Tambang Rubi', emoji: '♦️' },
  { name: 'Tambang Safir', emoji: '🔹' },
  { name: 'Tambang Topaz', emoji: '🔸' },
  { name: 'Tambang Ametis', emoji: '💜' },
  { name: 'Tambang Zamrud', emoji: '❇️' }
];

const RESOURCE_META = {
  exp: { label: 'EXP', emoji: '✨' },
  money: { label: 'Money', emoji: '💰' },
  diamond: { label: 'Diamond', emoji: '💎' },
  emerald: { label: 'Emerald', emoji: '❇️' },
  emas: { label: 'Emas', emoji: '🪙' },
  iron: { label: 'Iron', emoji: '⛓️' },
  coal: { label: 'Coal', emoji: '🪨' },
  batu: { label: 'Batu', emoji: '🧱' },
  sampah: { label: 'Sampah', emoji: '🗑️' }
};

function rollAreaReward(index) {
  return {
    exp: 20 + index * 5,
    money: 500 + index * 10,
    diamond: Math.random() > 0.995 ? 1 : 0,
    emerald: Math.random() > 0.995 ? 1 : 0,
    coal: Math.random() > 0.4 ? Math.floor(Math.random() * 3) + 1 : 0,
    emas: Math.random() > 0.7 ? Math.floor(Math.random() * 2) + 1 : 0,
    iron: Math.random() > 0.6 ? Math.floor(Math.random() * 2) + 1 : 0,
    batu: Math.random() > 0.5 ? Math.floor(Math.random() * 3) + 1 : 0,
    sampah: Math.random() > 0.5 ? Math.floor(Math.random() * 5) + 1 : 0
  };
}

function formatTime(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes > 0) return `${minutes} menit ${seconds} detik`;
  return `${seconds} detik`;
}

function renderProgressBar(current, total, width = 12) {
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

function simulateSingleArea(session) {
  if (session.minedCount >= AREA_DEFS.length) return 'completed';
  if (session.durabilityLeft <= 0) return 'pickaxe_broken';
  if (session.staminaLeft <= 0) return 'stamina_empty';
  if (session.healthLeft <= 0) return 'health_empty';

  const areaIndex = session.minedCount;
  const area = AREA_DEFS[areaIndex];
  const reward = rollAreaReward(areaIndex);

  for (const [key, value] of Object.entries(reward)) {
    if (value > 0) {
      session.lootDelta[key] = (session.lootDelta[key] || 0) + value;
    }
  }

  const dCost = Math.min(DURABILITY_COST, session.durabilityLeft);
  session.durabilityUsed += dCost;
  session.durabilityLeft -= dCost;

  const sCost = Math.min(STAMINA_COST, session.staminaLeft);
  session.staminaUsed += sCost;
  session.staminaLeft -= sCost;

  let hazardHit = 0;
  if (HAZARD_CHANCE > 0 && session.healthLeft > 0 && Math.random() < HAZARD_CHANCE) {
    hazardHit = Math.min(HAZARD_DAMAGE, session.healthLeft);
    session.healthLost += hazardHit;
    session.healthLeft -= hazardHit;
    session.hazardCount += 1;
  }

  session.minedCount += 1;
  session.lastResult = { area, reward, hazardHit, usedAll: false };

  if (session.minedCount >= AREA_DEFS.length) return 'completed';
  if (session.durabilityLeft <= 0) return 'pickaxe_broken';
  if (session.staminaLeft <= 0) return 'stamina_empty';
  if (session.healthLeft <= 0) return 'health_empty';
  return null;
}

function applyDeltaToUser(freshUser, session) {
  const expGain = session.lootDelta.exp || 0;
  if (expGain > 0) {
    if (freshUser.rpg && typeof freshUser.rpg === 'object' && typeof freshUser.rpg.exp === 'number') {
      freshUser.rpg.exp += expGain;
    } else if (typeof freshUser.exp === 'number') {
      freshUser.exp += expGain;
    } else if (freshUser.rpg && typeof freshUser.rpg === 'object') {
      freshUser.rpg.exp = (Number(freshUser.rpg.exp) || 0) + expGain;
    } else {
      freshUser.exp = (Number(freshUser.exp) || 0) + expGain;
    }
  }

  for (const [key, amount] of Object.entries(session.lootDelta)) {
    if (key === 'exp' || !amount) continue;
    if (typeof freshUser[key] === 'number') {
      freshUser[key] += amount;
    } else if (freshUser.rpg && typeof freshUser.rpg[key] === 'number') {
      freshUser.rpg[key] += amount;
    } else {
      freshUser[key] = (Number(freshUser[key]) || 0) + amount;
    }
  }

  freshUser.pickaxedurability = Math.max(
    0,
    Number(freshUser.pickaxedurability || 0) - session.durabilityUsed
  );

  if (typeof freshUser.stamina === 'number') {
    freshUser.stamina = Math.max(0, freshUser.stamina - session.staminaUsed);
  }

  if (session.healthLost > 0 && freshUser.rpg && typeof freshUser.rpg.health === 'number') {
    freshUser.rpg.health = Math.max(0, freshUser.rpg.health - session.healthLost);
  }

  freshUser.kerjasatu = Date.now();
  return freshUser;
}

async function commitSession(authorId, authorUsername, session) {
  if (session.minedCount === 0) {
    return { ok: true, saved: false };
  }

  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const freshUser = await api.getUser(authorId, authorUsername);
      if ((freshUser.pickaxe || 0) <= 0) {
        return { ok: false, reason: 'no_pickaxe' };
      }
      if (Date.now() - (freshUser.kerjasatu || 0) < COOLDOWN_MS) {
        return { ok: false, reason: 'cooldown' };
      }

      applyDeltaToUser(freshUser, session);
      await api.updateUser(authorId, freshUser);

      return {
        ok: true,
        saved: true,
        durability: freshUser.pickaxedurability,
        stamina: typeof freshUser.stamina === 'number' ? freshUser.stamina : session.staminaLeft,
        health: freshUser.rpg && typeof freshUser.rpg.health === 'number'
          ? freshUser.rpg.health
          : session.healthLeft
      };
    } catch (err) {
      lastError = err;
      if (attempt === 1) {
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
  }
  throw lastError || new Error('Gagal menyimpan hasil tambang.');
}

function buildHelpEmbed(invoked) {
  const areaList = AREA_DEFS.map((a, i) => `${i + 1}. ${a.emoji} ${a.name}`).join('\n');
  return new EmbedBuilder()
    .setColor(0x3498DB)
    .setTitle('⛏️ Panduan Game Tambang')
    .setDescription(
      `Ketik \`${invoked}\` atau \`${invoked} start\` untuk membuka ekspedisi 12 area tambang interaktif.`
    )
    .addFields(
      {
        name: 'Kontrol',
        value:
          '• **Gali** — tambang 1 area per klik\n' +
          '• **Gali Semua** — langsung selesaikan sisa area (otomatis berhenti jika pickaxe/stamina/HP habis)\n' +
          '• **Batal / Klaim & Berhenti** — batalkan tanpa cooldown (0 area) atau klaim hasil sejauh ini'
      },
      {
        name: 'Aturan & Biaya',
        value:
          `• Durability Pickaxe: **-${DURABILITY_COST}** / area (sisa 1 masih bisa dipakai 1× lalu habis jadi 0)\n` +
          `• Stamina: **-${STAMINA_COST}** / area\n` +
          `• Bahaya Tambang: **${Math.round(HAZARD_CHANCE * 100)}%** peluang keruntuhan kerikil (**-${HAZARD_DAMAGE} HP**)\n` +
          `• Cooldown: **15 menit** (hanya aktif jika minimal 1 area digali)`
      },
      {
        name: 'Daftar 12 Area',
        value: areaList
      }
    );
}

function buildActiveEmbed(session, authorUsername) {
  const nextArea = AREA_DEFS[session.minedCount];
  const lines = [
    renderProgressBar(session.minedCount, AREA_DEFS.length),
    nextArea ? `\nArea berikutnya: ${nextArea.emoji} **${nextArea.name}**` : ''
  ];

  if (session.lastResult) {
    const { area, reward, hazardHit } = session.lastResult;
    lines.push(`\n**Hasil terakhir (${area.emoji} ${area.name}):**`);
    lines.push(formatRewards(reward, true));
    if (hazardHit > 0) {
      lines.push(`⚠️ Kerikil jatuh! **-${hazardHit} HP**`);
    }
  } else {
    lines.push('\nKlik **Gali** untuk menambang area pertama, atau **Gali Semua** untuk langsung selesaikan ekspedisi.');
  }

  return new EmbedBuilder()
    .setColor(0x9C6644)
    .setTitle('⛏️ Ekspedisi Pertambangan')
    .setDescription(lines.join('\n'))
    .addFields(
      {
        name: '📦 Total Loot Sementara',
        value: session.minedCount > 0 ? formatRewards(session.lootDelta) : '_Belum ada loot_',
        inline: true
      },
      {
        name: '📊 Kondisi Saat Ini',
        value:
          `⛏️ Durability: **${session.durabilityLeft}**\n` +
          `⚡ Stamina: **${session.staminaLeft}**\n` +
          `❤️ HP: **${session.healthLeft}**`,
        inline: true
      }
    )
    .setFooter({
      text: `${authorUsername} • Idle 2 menit otomatis simpan & tutup`
    });
}

function buildFinalEmbed(session, authorUsername, stopReason, commitResult) {
  const headers = {
    completed: { color: 0x2ECC71, title: '🎉 Semua 12 Area Selesai!' },
    pickaxe_broken: { color: 0xE67E22, title: '🛠️ Pickaxe Habis — Sesi Berakhir' },
    stamina_empty: { color: 0xF1C40F, title: '😮‍💨 Stamina Habis — Sesi Berakhir' },
    health_empty: { color: 0xE74C3C, title: '🩹 HP Habis — Sesi Berakhir' },
    timeout: { color: 0x95A5A6, title: '⌛ Waktu Habis — Sesi Ditutup' },
    stopped: session.minedCount > 0
      ? { color: 0x3498DB, title: '✅ Hasil Tambang Diklaim' }
      : { color: 0x95A5A6, title: '❌ Pertambangan Dibatalkan' }
  };

  if (commitResult && !commitResult.ok) {
    const reasonText = commitResult.reason === 'no_pickaxe'
      ? 'Pickaxe tidak ditemukan saat menyimpan hasil tambang (mungkin sempat dilepas/dijual).'
      : 'Sesi ini sudah tersimpan sebelumnya atau kamu masih dalam cooldown.';
    return new EmbedBuilder()
      .setColor(0xE74C3C)
      .setTitle('⚠️ Hasil Tambang Tidak Disimpan')
      .setDescription(reasonText)
      .setFooter({ text: authorUsername });
  }

  const head = headers[stopReason] || headers.stopped;
  const lines = [renderProgressBar(session.minedCount, AREA_DEFS.length)];

  if (session.minedCount === 0) {
    lines.push('\nKamu belum menggali area apa pun. Tidak ada durability, stamina, atau cooldown yang terpakai.');
    return new EmbedBuilder()
      .setColor(head.color)
      .setTitle(head.title)
      .setDescription(lines.join('\n'))
      .setFooter({ text: `${authorUsername} • Cooldown tidak terpakai` });
  }

  if (session.hazardCount > 0) {
    lines.push(`\n⚠️ Terkena keruntuhan kerikil **${session.hazardCount}×** (total **-${session.healthLost} HP**).`);
  }

  const remainingDur = commitResult?.durability ?? session.durabilityLeft;
  const remainingSta = commitResult?.stamina ?? session.staminaLeft;
  const remainingHp = commitResult?.health ?? session.healthLeft;

  return new EmbedBuilder()
    .setColor(head.color)
    .setTitle(head.title)
    .setDescription(lines.join('\n'))
    .addFields(
      {
        name: `📦 Total Loot (${session.minedCount} Area)`,
        value: formatRewards(session.lootDelta),
        inline: true
      },
      {
        name: '📊 Sisa Kondisi',
        value:
          `⛏️ Durability: **${remainingDur}** (-${session.durabilityUsed})\n` +
          `⚡ Stamina: **${remainingSta}** (-${session.staminaUsed})\n` +
          `❤️ HP: **${remainingHp}**${session.healthLost > 0 ? ` (-${session.healthLost})` : ''}`,
        inline: true
      }
    )
    .setFooter({
      text: `${authorUsername} • Hasil tersimpan • Cooldown 15 menit dimulai`
    });
}

function buildButtons(session, disabled = false) {
  const remaining = Math.max(0, AREA_DEFS.length - session.minedCount);
  const canMineMore = !disabled && remaining > 0 && session.durabilityLeft > 0 && session.staminaLeft > 0 && session.healthLeft > 0;

  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('tambang_one')
      .setLabel('Gali')
      .setEmoji('⛏️')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(!canMineMore),
    new ButtonBuilder()
      .setCustomId('tambang_all')
      .setLabel(`Gali Semua (${remaining})`)
      .setEmoji('⚡')
      .setStyle(ButtonStyle.Success)
      .setDisabled(!canMineMore),
    new ButtonBuilder()
      .setCustomId('tambang_stop')
      .setLabel(session.minedCount > 0 ? 'Klaim & Berhenti' : 'Batal')
      .setEmoji(session.minedCount > 0 ? '🛑' : '✖️')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
}

export default {
  prefix: 'tambang',
  category: 'rpg',
  aliases: ['mining'],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!tambang';
    const sub = args[0]?.toLowerCase();

    if (sub === 'help') {
      return message.reply({ embeds: [buildHelpEmbed(invoked)] });
    }

    const authorId = message.author.id;
    const authorUsername = message.author.username;

    if (activeSessions.has(authorId)) {
      const existing = activeSessions.get(authorId);
      const jumpNote = existing?.messageUrl ? `\nLanjutkan di: ${existing.messageUrl}` : '';
      return message.reply(`⏳ Kamu masih punya sesi menambang aktif.${jumpNote}`);
    }

    // Lock sementara sebelum memanggil API agar tidak bisa double-start
    activeSessions.set(authorId, { startedAt: Date.now(), messageUrl: null });
    let sessionStarted = false;

    try {
      const userData = await api.getUser(authorId, authorUsername);

      if ((userData.pickaxe || 0) <= 0) {
        return message.reply('⛏️ Kamu tidak punya pickaxe! Craft dulu di `!craft pickaxe`.');
      }

      const startDurability = Number(userData.pickaxedurability || 0);
      if (startDurability <= 0) {
        return message.reply('❗ Pickaxe-mu sudah rusak. Repair atau craft baru di `!craft pickaxe`.');
      }

      const lastMine = Number(userData.kerjasatu || 0);
      if (Date.now() - lastMine < COOLDOWN_MS) {
        const remaining = COOLDOWN_MS - (Date.now() - lastMine);
        return message.reply(`⏳ Silakan tunggu **${formatTime(remaining)}** lagi sebelum menambang kembali.`);
      }

      const startHealth = Number(userData.rpg?.health ?? 0);
      const startStamina = Number(userData.stamina ?? 0);
      if (startHealth <= 0 || startStamina <= 0) {
        return message.reply('❗ Kamu kelelahan atau terluka. Pulihkan dirimu terlebih dahulu dengan `!health`.');
      }

      const session = {
        minedCount: 0,
        lootDelta: {},
        durabilityLeft: startDurability,
        durabilityUsed: 0,
        staminaLeft: startStamina,
        staminaUsed: 0,
        healthLeft: startHealth,
        healthLost: 0,
        hazardCount: 0,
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
          console.error('[TAMBANG COMMIT ERROR]', err);
          const errPayload = {
            embeds: [
              new EmbedBuilder()
                .setColor(0xE74C3C)
                .setTitle('❌ Gagal Menyimpan Hasil Tambang')
                .setDescription(
                  `Terjadi gangguan saat menyimpan ke database: \`${err.message}\`\n` +
                  `Cooldown tidak dipotong — silakan coba lagi beberapa saat nanti.`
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
              console.error('[TAMBANG EDIT ERROR]', editErr.message);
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
            content: 'Ini sesi tambang milik pemain lain. Ketik `!tambang` untuk memulai sesimu sendiri.',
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

          if (interaction.customId === 'tambang_one') {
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
          } else if (interaction.customId === 'tambang_all') {
            let stopReason = null;
            while (!stopReason) {
              stopReason = simulateSingleArea(session);
            }
            await finalize(stopReason, interaction);
            collector.stop(stopReason);
          } else if (interaction.customId === 'tambang_stop') {
            await finalize('stopped', interaction);
            collector.stop('stopped');
          }
        } catch (err) {
          console.error('[TAMBANG INTERACTION ERROR]', err);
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
          console.error('[TAMBANG END ERROR]', err);
          activeSessions.delete(authorId);
        }
      });
    } catch (error) {
      console.error('[TAMBANG START ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan: ${error.message}`).catch(() => {});
    } finally {
      if (!sessionStarted) {
        activeSessions.delete(authorId);
      }
    }
  }
};