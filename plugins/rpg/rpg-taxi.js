import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags
} from 'discord.js';
import api from '../../services/api-handler.js';
import levelHandler from '../../services/level-handler.js';

const activeRequests = new Set(); // Anti double-click / race condition lock per userId

const COOLDOWN_TAXI = 60 * 60 * 1000; // 1 jam
const COLLECTOR_IDLE_MS = 90 * 1000;
const COLLECTOR_MAX_MS = 5 * 60 * 1000;

// ==================== PUSAT DATA TAKSI ====================
// Diurutkan dari tier tertinggi ke terendah
const DRIVER_TIERS = [
  { minOrders: 60, name: 'Driver VIP', emoji: '💎', bonusRate: 0.15 },
  { minOrders: 30, name: 'Driver Senior', emoji: '🥇', bonusRate: 0.10 },
  { minOrders: 10, name: 'Driver Reguler', emoji: '🥈', bonusRate: 0.05 },
  { minOrders: 0, name: 'Driver Baru', emoji: '🚕', bonusRate: 0 }
];

const TAXI_ORDERS = [
  {
    key: 'reguler',
    name: 'Order Reguler',
    shortLabel: 'Reguler',
    emoji: '🚕',
    routeHint: 'Perumahan → Pusat Kota',
    payMin: 5000,
    payMax: 9000,
    tipChance: 0.40,
    tipMin: 500,
    tipMax: 2500,
    expMin: 80,
    expMax: 140,
    staminaCost: 10,
    color: 0xf1c40f
  },
  {
    key: 'ekspres',
    name: 'Order Ekspres',
    shortLabel: 'Ekspres',
    emoji: '🚖',
    routeHint: 'Stasiun / Mall → Kawasan Bisnis',
    payMin: 9000,
    payMax: 15000,
    tipChance: 0.50,
    tipMin: 1500,
    tipMax: 5000,
    expMin: 140,
    expMax: 220,
    staminaCost: 18,
    color: 0xf39c12
  },
  {
    key: 'bandara',
    name: 'Antar Bandara VIP',
    shortLabel: 'Bandara VIP',
    emoji: '✈️',
    routeHint: 'Hotel Pusat → Bandara Internasional',
    payMin: 14000,
    payMax: 22000,
    tipChance: 0.65,
    tipMin: 3000,
    tipMax: 10000,
    expMin: 220,
    expMax: 320,
    staminaCost: 28,
    color: 0x2ecc71
  }
];

const KEJADIAN_LIST = [
  '🚦 Terjebak macet di pintu tol, tapi untung penumpang santai dan sabar.',
  '🛣️ Jalanan lengang lewat jalan layang, penumpang sampai lebih cepat.',
  '🌧️ Hujan deras mengguyur kaca depan, penumpang merasa aman di dalam kabin.',
  '🎶 Penumpang request lagu santai sepanjang perjalanan.',
  '💼 Penumpang sempat ketinggalan map di jok belakang, langsung kamu kembalikan.',
  '☕ Penumpang mengajak mampir drive-thru kopi sebentar di tengah jalan.',
  '📱 Penumpang sibuk telepon kerjaan sampai tujuan tanpa banyak bicara.',
  '🕒 Tepat waktu mengejar jadwal keberangkatan penumpang!'
];
// ==========================================================

function toNonNegNum(value) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function getCurrentStamina(userData) {
  const raw = userData?.stamina;
  if (raw === undefined || raw === null) return 100;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 100;
}

function fmt(value) {
  return Math.floor(Number(value ?? 0)).toLocaleString('id-ID');
}

function randInt(min, max) {
  if (min >= max) return min;
  return Math.floor(Math.random() * (max - min + 1)) + min;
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

function getDriverTier(totalOrders) {
  const count = toNonNegNum(totalOrders);
  return DRIVER_TIERS.find(t => count >= t.minOrders) || DRIVER_TIERS[DRIVER_TIERS.length - 1];
}

function getNextDriverTier(totalOrders) {
  const count = toNonNegNum(totalOrders);
  const ascending = [...DRIVER_TIERS].reverse();
  return ascending.find(t => t.minOrders > count) || null;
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
  if (!userData.jail?.status) return { jailed: false };
  const until = Number(userData.jail.until || 0);
  if (Date.now() >= until) {
    userData.jail = { status: false, reason: null, until: 0 };
    await saveUserWithRetry(userId, userData);
    return { jailed: false };
  }
  const unix = Math.floor(until / 1000);
  return {
    jailed: true,
    message: `⛓️ Kamu masih berada di penjara! Bebas <t:${unix}:R> atau gunakan \`!keluarpenjara\`.`
  };
}

function buildOrderBoardEmbed(author, userData, invoked) {
  const totalOrders = toNonNegNum(userData.taxi);
  const tier = getDriverTier(totalOrders);
  const currentStamina = getCurrentStamina(userData);
  const bonusPct = Math.round(tier.bonusRate * 100);
  const bonusMultiplier = 1 + tier.bonusRate;

  const lines = TAXI_ORDERS.map(order => {
    const canRun = currentStamina >= order.staminaCost;
    const minPay = Math.round(order.payMin * bonusMultiplier);
    const maxPay = Math.round(order.payMax * bonusMultiplier);
    const status = canRun
      ? '✅ Siap'
      : `⚠️ *Stamina kurang (${currentStamina}/${order.staminaCost})*`;

    return (
      `${order.emoji} **${order.name}** — ${status}\n` +
      `└ Rute: *${order.routeHint}*\n` +
      `└ Argo \`Rp${fmt(minPay)}–${fmt(maxPay)}\` • Tip \`s/d Rp${fmt(order.tipMax)}\` • ✨ \`${order.expMin}–${order.expMax} XP\` • ⚡ \`-${order.staminaCost}\``
    );
  });

  const allExhausted = TAXI_ORDERS.every(o => currentStamina < o.staminaCost);
  const warningText = allExhausted
    ? '\n\n⚠️ *Stamina kamu terlalu rendah untuk semua order. Pulihkan dulu lewat `!shop buy potion`.*'
    : '';

  return new EmbedBuilder()
    .setColor(0xf1c40f)
    .setAuthor({
      name: `Papan Order Taksi • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🚕 Pilih Orderan Taksi')
    .setDescription(
      `${tier.emoji} **Status:** ${tier.name} (\`${fmt(totalOrders)}\` order${bonusPct > 0 ? ` • Bonus argo +${bonusPct}%` : ''})\n` +
      `⚡ **Stamina Kamu:** \`${fmt(currentStamina)}\`` +
      warningText
    )
    .addFields({
      name: '📋 Orderan Tersedia',
      value: lines.join('\n\n'),
      inline: false
    })
    .setFooter({ text: `Kerja sampingan bebas job • Cooldown 1 jam • ${invoked} info untuk profil driver` });
}

function buildDriverInfoEmbed(author, userData, invoked) {
  const totalOrders = toNonNegNum(userData.taxi);
  const tier = getDriverTier(totalOrders);
  const nextTier = getNextDriverTier(totalOrders);
  const bonusPct = Math.round(tier.bonusRate * 100);
  const lastTaxi = Number(userData.lasttaxi || 0);
  const readyAt = lastTaxi + COOLDOWN_TAXI;
  const cdText = !lastTaxi || Date.now() >= readyAt
    ? '✅ Siap narik'
    : `⏳ <t:${Math.floor(readyAt / 1000)}:R>`;

  const progressText = nextTier
    ? `${fmt(totalOrders)}/${fmt(nextTier.minOrders)} order menuju **${nextTier.emoji} ${nextTier.name}** (+${Math.round(nextTier.bonusRate * 100)}% argo)`
    : '👑 *Tier tertinggi tercapai!*';

  const tierList = [...DRIVER_TIERS].reverse().map(t => {
    const active = t.name === tier.name ? ' *(Aktif)*' : '';
    return `${t.emoji} **${t.name}** — \`${t.minOrders}+\` order (Bonus argo **+${Math.round(t.bonusRate * 100)}%**)${active}`;
  });

  return new EmbedBuilder()
    .setColor(0xf1c40f)
    .setAuthor({
      name: `Profil Supir Taksi • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(`${tier.emoji} ${tier.name}`)
    .addFields(
      { name: '📦 Total Order', value: `\`${fmt(totalOrders)}\` selesai`, inline: true },
      { name: '💰 Bonus Argo', value: `\`+${bonusPct}%\``, inline: true },
      { name: '🕒 Cooldown', value: cdText, inline: true },
      { name: '📈 Progres Tier', value: progressText, inline: false },
      { name: '🏅 Daftar Tier Driver', value: tierList.join('\n'), inline: false }
    )
    .setFooter({ text: `Gunakan ${invoked} untuk membuka papan order` });
}

function buildHelpEmbed(author, invoked) {
  return new EmbedBuilder()
    .setColor(0xf1c40f)
    .setAuthor({
      name: `Panduan Taksi • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🚕 Perintah Kerja Sampingan Taksi')
    .setDescription(
      `• \`${invoked}\` — buka papan order dan pilih kelas perjalanan\n` +
      `• \`${invoked} info\` / \`${invoked} stats\` — cek total order, tier driver, dan cooldown\n\n` +
      `💡 *Taksi bebas diambil tanpa harus mengganti job utama. Makin sering narik, makin tinggi bonus argomu!*`
    )
    .setFooter({ text: 'Cooldown taksi: 1 jam • Membutuhkan stamina sesuai kelas order' });
}

function buildBoardButtons(userData, disabled = false) {
  const currentStamina = getCurrentStamina(userData);
  return [
    new ActionRowBuilder().addComponents(
      ...TAXI_ORDERS.map(order =>
        new ButtonBuilder()
          .setCustomId(`taxi_order_${order.key}`)
          .setLabel(order.shortLabel)
          .setEmoji(order.emoji)
          .setStyle(currentStamina >= order.staminaCost ? ButtonStyle.Primary : ButtonStyle.Secondary)
          .setDisabled(disabled || currentStamina < order.staminaCost)
      ),
      new ButtonBuilder()
        .setCustomId('taxi_info')
        .setLabel('Profil')
        .setEmoji('🏅')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId('taxi_close')
        .setLabel('Tutup')
        .setEmoji('✖️')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(disabled)
    )
  ];
}

function buildInfoButtons(canShowBoard, disabled = false) {
  const row = new ActionRowBuilder();
  if (canShowBoard) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('taxi_board')
        .setLabel('Kembali ke Order')
        .setEmoji('↩️')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(disabled)
    );
  }
  row.addComponents(
    new ButtonBuilder()
      .setCustomId('taxi_close')
      .setLabel('Tutup')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
  return [row];
}

function attachCollector(replyMsg, author, invoked, initialState) {
  const state = {
    view: initialState.view, // 'board' | 'info'
    userData: initialState.userData,
    canShowBoard: Boolean(initialState.canShowBoard),
    busy: false,
    closed: false
  };

  const renderCurrent = (disabled = false) => {
    if (state.view === 'info') {
      return {
        embeds: [buildDriverInfoEmbed(author, state.userData, invoked)],
        components: buildInfoButtons(state.canShowBoard, disabled)
      };
    }
    return {
      embeds: [buildOrderBoardEmbed(author, state.userData, invoked)],
      components: buildBoardButtons(state.userData, disabled)
    };
  };

  const collector = replyMsg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    idle: COLLECTOR_IDLE_MS,
    time: COLLECTOR_MAX_MS
  });

  collector.on('collect', async (interaction) => {
    if (interaction.user.id !== author.id) {
      return interaction.reply({
        content: 'Menu order taksi ini milik pemain lain!',
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }

    if (state.busy || state.closed) {
      return interaction.reply({
        content: '⏳ Masih memproses aksi sebelumnya, tunggu sebentar.',
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }

    state.busy = true;
    try {
      const cid = interaction.customId;

      if (cid === 'taxi_close') {
        state.closed = true;
        collector.stop('closed');
        await interaction.update({ components: renderCurrent(true).components });
        return;
      }

      if (cid === 'taxi_info') {
        state.view = 'info';
        await interaction.update(renderCurrent(false));
        return;
      }

      if (cid === 'taxi_board') {
        if (!state.canShowBoard) return;
        state.view = 'board';
        await interaction.update(renderCurrent(false));
        return;
      }

      if (cid.startsWith('taxi_order_')) {
        const orderKey = cid.replace('taxi_order_', '');
        const order = TAXI_ORDERS.find(o => o.key === orderKey);
        if (!order) return;

        if (activeRequests.has(author.id)) {
          return interaction.reply({
            content: '⏳ Order sebelumnya masih diproses, tunggu sebentar.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        await interaction.deferUpdate();
        activeRequests.add(author.id);

        try {
          // Ambil data terbaru tepat saat klik agar tidak menimpa transaksi lain
          const freshUser = await api.getUser(author.id, author.username);
          if (!freshUser || typeof freshUser !== 'object') {
            throw new Error('Data pengguna tidak valid.');
          }
          state.userData = freshUser;

          const jailCheck = await checkAndClearJail(author.id, freshUser);
          if (jailCheck.jailed) {
            state.closed = true;
            collector.stop('jailed');
            await interaction.editReply({ content: jailCheck.message, embeds: [], components: [] });
            return;
          }

          const now = Date.now();
          const lastTaxi = Number(freshUser.lasttaxi || 0);
          if (now - lastTaxi < COOLDOWN_TAXI) {
            const remainingMs = COOLDOWN_TAXI - (now - lastTaxi);
            const readyUnix = Math.floor((lastTaxi + COOLDOWN_TAXI) / 1000);
            state.closed = true;
            collector.stop('cooldown');
            await interaction.editReply({
              content: `🚕 Kamu kelelahan, istirahat dulu ya. Kembali lagi dalam **${formatTime(remainingMs)}** (<t:${readyUnix}:R>).`,
              embeds: [],
              components: []
            });
            return;
          }

          const staminaBefore = getCurrentStamina(freshUser);
          if (staminaBefore < order.staminaCost) {
            await interaction.editReply(renderCurrent(false));
            await interaction.followUp({
              content: `⚠️ Stamina kurang untuk **${order.name}** (\`${staminaBefore}/${order.staminaCost}\`). Pulihkan dulu di \`!shop buy potion\`.`,
              flags: MessageFlags.Ephemeral
            }).catch(() => {});
            return;
          }

          const ordersBefore = toNonNegNum(freshUser.taxi);
          const tierBefore = getDriverTier(ordersBefore);
          const rawFare = randInt(order.payMin, order.payMax);
          const tierBonus = Math.round(rawFare * tierBefore.bonusRate);
          const basePay = rawFare + tierBonus;

          let tip = 0;
          let rating = `4.${randInt(2, 6)}`;
          let tipMsg = 'Tidak mendapat tip kali ini.';
          if (Math.random() < order.tipChance) {
            tip = randInt(order.tipMin, order.tipMax);
            if (tip >= Math.round(order.tipMax * 0.65)) {
              rating = '5.0';
              tipMsg = `Penumpang sangat puas! Tip besar **Rp${fmt(tip)}**!`;
            } else {
              rating = `4.${randInt(6, 9)}`;
              tipMsg = `Penumpang memberi tip **Rp${fmt(tip)}**.`;
            }
          }

          const expGained = randInt(order.expMin, order.expMax);
          const totalMoney = basePay + tip;
          const kejadian = KEJADIAN_LIST[Math.floor(Math.random() * KEJADIAN_LIST.length)];

          if (!freshUser.rpg || typeof freshUser.rpg !== 'object') {
            freshUser.rpg = { level: 1, exp: 0, health: 100, mana: 50 };
          }

          const staminaAfter = Math.max(0, staminaBefore - order.staminaCost);
          const moneyAfter = toNonNegNum(freshUser.money) + totalMoney;
          const ordersAfter = ordersBefore + 1;
          const tierAfter = getDriverTier(ordersAfter);
          const finishTime = Date.now();

          freshUser.money = moneyAfter;
          freshUser.stamina = staminaAfter;
          freshUser.rpg.exp = toNonNegNum(freshUser.rpg.exp) + expGained;
          freshUser.taxi = ordersAfter;
          freshUser.lasttaxi = finishTime;

          await saveUserWithRetry(author.id, freshUser);

          const nextReadyUnix = Math.floor((finishTime + COOLDOWN_TAXI) / 1000);
          const promoLine = tierAfter.name !== tierBefore.name
            ? `\n\n🏅 **Naik Tier Driver!** Selamat, kamu sekarang **${tierAfter.emoji} ${tierAfter.name}** (bonus argo **+${Math.round(tierAfter.bonusRate * 100)}%** untuk order berikutnya)!`
            : '';

          const rewardLines = [
            `💵 **Argo Dasar:** Rp${fmt(rawFare)}` +
              (tierBonus > 0 ? ` + Bonus ${tierBefore.name} **Rp${fmt(tierBonus)}**` : ''),
            `🎁 **Tip:** ${tipMsg}`,
            `✨ **XP:** +\`${fmt(expGained)}\` • **Total Diterima:** **Rp${fmt(totalMoney)}**`
          ];

          const resultEmbed = new EmbedBuilder()
            .setColor(order.color)
            .setAuthor({
              name: `Supir Taksi • ${author.username}`,
              iconURL: author.displayAvatarURL()
            })
            .setTitle(`${order.emoji} ${order.name} Selesai!`)
            .setDescription(
              `Rute: *${order.routeHint}* • ⭐ **Rating:** \`${rating}/5.0\`\n\n` +
              `> ${kejadian}${promoLine}`
            )
            .addFields(
              { name: '💰 Rincian Pendapatan', value: rewardLines.join('\n'), inline: false },
              {
                name: '📊 Kondisi & Progres',
                value:
                  `⚡ **Stamina:** \`${fmt(staminaBefore)}\` → **\`${fmt(staminaAfter)}\`** (-\`${order.staminaCost}\`)\n` +
                  `💰 **Money:** \`Rp${fmt(moneyAfter)}\`\n` +
                  `📦 **Total Order:** \`${fmt(ordersAfter)}\` (${tierAfter.emoji} ${tierAfter.name})`,
                inline: false
              },
              { name: '🕒 Order Berikutnya', value: `<t:${nextReadyUnix}:R>`, inline: true }
            )
            .setFooter({ text: `Cek progres tier kapan saja lewat ${invoked} info • Cooldown 1 jam` });

          state.closed = true;
          collector.stop('completed');
          await interaction.editReply({ content: null, embeds: [resultEmbed], components: [] });

          // Cek level up secara aman tanpa mengganggu hasil utama
          if (typeof levelHandler?.checkLevelUp === 'function') {
            try {
              const levelUpInfo = await levelHandler.checkLevelUp(author.id, author.username);
              if (levelUpInfo?.leveledUp) {
                const levelEmbed = new EmbedBuilder()
                  .setColor(0xffd700)
                  .setTitle('🎉 LEVEL UP!')
                  .setDescription(`Selamat ${author}, kamu telah mencapai **Level ${levelUpInfo.newLevel}**!`);
                await interaction.channel?.send({ embeds: [levelEmbed] }).catch(() => {});
              }
            } catch (lvlErr) {
              console.error('[TAXI LEVELUP CHECK ERROR]', lvlErr);
            }
          }
        } finally {
          activeRequests.delete(author.id);
        }
      }
    } catch (err) {
      console.error('[TAXI INTERACTION ERROR]', err);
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
    if (state.closed || ['completed', 'closed', 'cooldown', 'jailed'].includes(reason)) return;
    state.closed = true;
    try {
      await replyMsg.edit({ components: renderCurrent(true).components });
    } catch (err) {
      if (err?.code !== 10008) {
        console.error('[TAXI END ERROR]', err.message);
      }
    }
  });
}

export default {
  prefix: 'taxi',
  category: 'rpg',
  aliases: ['taksi'],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!taxi';
    const author = message.author;
    const sub = args[0]?.toLowerCase();

    if (sub === 'help' || sub === 'bantuan') {
      return message.reply({ embeds: [buildHelpEmbed(author, invoked)] });
    }

    if (activeRequests.has(author.id)) {
      return message.reply('⏳ Transaksi taksimu masih diproses, tunggu sebentar.');
    }

    try {
      message.channel?.sendTyping?.().catch(() => {});

      const userData = await api.getUser(author.id, author.username);
      if (!userData || typeof userData !== 'object') {
        throw new Error('Data pengguna tidak valid.');
      }

      // !taxi info / stats / profil
      if (sub === 'info' || sub === 'stats' || sub === 'stat' || sub === 'profil' || sub === 'profile') {
        const lastTaxi = Number(userData.lasttaxi || 0);
        const canShowBoard = !lastTaxi || Date.now() >= lastTaxi + COOLDOWN_TAXI;
        const replyMsg = await message.reply({
          embeds: [buildDriverInfoEmbed(author, userData, invoked)],
          components: buildInfoButtons(canShowBoard, false)
        });
        attachCollector(replyMsg, author, invoked, {
          view: 'info',
          userData,
          canShowBoard
        });
        return;
      }

      // 1. Cek penjara
      const jailCheck = await checkAndClearJail(author.id, userData);
      if (jailCheck.jailed) {
        return message.reply(jailCheck.message);
      }

      // 2. Cek cooldown sebelum membuka papan order
      const now = Date.now();
      const lastTaxi = Number(userData.lasttaxi || 0);
      if (now - lastTaxi < COOLDOWN_TAXI) {
        const remainingMs = COOLDOWN_TAXI - (now - lastTaxi);
        const readyUnix = Math.floor((lastTaxi + COOLDOWN_TAXI) / 1000);
        return message.reply(
          `🚕 Kamu kelelahan, istirahat dulu ya. Kembali lagi dalam **${formatTime(remainingMs)}** (<t:${readyUnix}:R>).\n` +
          `Cek progres tier driver lewat \`${invoked} info\`.`
        );
      }

      // 3. Tampilkan papan order interaktif
      const replyMsg = await message.reply({
        embeds: [buildOrderBoardEmbed(author, userData, invoked)],
        components: buildBoardButtons(userData, false)
      });

      attachCollector(replyMsg, author, invoked, {
        view: 'board',
        userData,
        canShowBoard: true
      });
    } catch (error) {
      console.error('[TAXI CMD ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan: ${error.message}`).catch(() => {});
    }
  }
};