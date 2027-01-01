import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  MessageFlags
} from 'discord.js';
import api from '../../services/api-handler.js';

const activeRequests = new Set(); // Lock anti double-click / race condition per userId

const COLLECTOR_IDLE_MS = 90 * 1000;
const COLLECTOR_MAX_MS = 5 * 60 * 1000;

// ==================== PUSAT DATA REPAIR ====================
// Biaya per 1 poin durability & batas maksimal durability
const REPAIR_ITEMS = {
  axe: { name: 'Axe', emoji: '🪓', group: 'work', costPerPoint: 12000, maxDurability: 40 },
  pickaxe: { name: 'Pickaxe', emoji: '⛏️', group: 'work', costPerPoint: 13500, maxDurability: 40 },
  fishingrod: { name: 'FishingRod', emoji: '🎣', group: 'work', costPerPoint: 5000, maxDurability: 40 },
  pisau: { name: 'Pisau', emoji: '🔪', group: 'work', costPerPoint: 4000, maxDurability: 40 },
  armor: { name: 'Armor', emoji: '🛡️', group: 'combat', costPerPoint: 12000, maxDurability: 50 },
  sword: { name: 'Sword', emoji: '⚔️', group: 'combat', costPerPoint: 9000, maxDurability: 40 },
  bow: { name: 'Bow', emoji: '🏹', group: 'combat', costPerPoint: 5000, maxDurability: 40 },
  katana: { name: 'Katana', emoji: '🗡️', group: 'combat', costPerPoint: 100000, maxDurability: 40 }
};

const ITEM_ALIASES = {
  kapak: 'axe',
  pedang: 'sword',
  panah: 'bow',
  pancing: 'fishingrod',
  pancingan: 'fishingrod',
  rod: 'fishingrod',
  baju: 'armor'
};
// ===========================================================

function fmt(value) {
  return Number(value ?? 0).toLocaleString('id-ID');
}

function renderBar(current, max, width = 8) {
  const safeMax = Math.max(1, max);
  const ratio = Math.max(0, Math.min(1, current / safeMax));
  const filled = Math.round(ratio * width);
  return `\`[${'█'.repeat(filled)}${'░'.repeat(width - filled)}]\``;
}

function resolveItemKey(rawInput) {
  const key = String(rawInput || '').trim().toLowerCase();
  if (!key) return null;
  if (REPAIR_ITEMS[key]) return key;
  if (ITEM_ALIASES[key]) return ITEM_ALIASES[key];
  return null;
}

function parseRepairAmount(raw) {
  if (!raw) return { mode: 'full', amount: null };
  const lower = String(raw).trim().toLowerCase();
  if (lower === 'full' || lower === 'max' || lower === 'all' || lower === 'semua' || lower === 'penuh') {
    return { mode: 'full', amount: null };
  }
  if (!/^\d+$/.test(lower)) {
    return { error: 'Jumlah poin perbaikan harus berupa angka bulat positif (atau ketik `full`).' };
  }
  const amount = Number(lower);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return { error: 'Jumlah poin perbaikan minimal **1**.' };
  }
  return { mode: 'custom', amount };
}

function evaluateItem(userData, key) {
  const meta = REPAIR_ITEMS[key];
  const duraKey = `${key}durability`;
  const ownedLevel = Number(userData[key] ?? 0);
  const owned = ownedLevel > 0;
  const rawDura = Number(userData[duraKey] ?? 0);
  const currentDura = Math.max(0, Number.isFinite(rawDura) ? rawDura : 0);
  const maxDura = meta.maxDurability;
  const isFull = currentDura >= maxDura;
  const isBroken = owned && currentDura <= 0;
  const repairAmount = Math.max(0, maxDura - currentDura);
  const fullCost = repairAmount * meta.costPerPoint;
  const userMoney = Math.max(0, Number(userData.money ?? 0));
  const affordablePoints = meta.costPerPoint > 0
    ? Math.min(repairAmount, Math.floor(userMoney / meta.costPerPoint))
    : 0;

  return {
    key,
    meta,
    duraKey,
    owned,
    ownedLevel,
    currentDura,
    maxDura,
    isFull,
    isBroken,
    repairAmount,
    costPerPoint: meta.costPerPoint,
    fullCost,
    userMoney,
    affordablePoints,
    affordableCost: affordablePoints * meta.costPerPoint,
    canAffordFull: owned && !isFull && userMoney >= fullCost,
    canAffordPartial: owned && !isFull && userMoney < fullCost && affordablePoints > 0
  };
}

function buildEvalMap(userData) {
  const evalMap = {};
  for (const key of Object.keys(REPAIR_ITEMS)) {
    evalMap[key] = evaluateItem(userData, key);
  }
  return evalMap;
}

function getDamagedSummary(evalMap) {
  const damaged = Object.values(evalMap).filter(item => item.owned && !item.isFull);
  const totalCost = damaged.reduce((sum, item) => sum + item.fullCost, 0);
  return { damaged, totalCost };
}

function getStatusInfo(evalItem) {
  if (!evalItem.owned) {
    return { badge: '🔒 Belum Punya', short: 'Belum dimiliki (craft di !craft)' };
  }
  if (evalItem.isFull) {
    return { badge: '✅ Penuh', short: `Penuh (${evalItem.currentDura}/${evalItem.maxDura})` };
  }
  const label = evalItem.isBroken ? '⚠️ Rusak' : '🔧 Perlu Repair';
  return {
    badge: label,
    short: `${evalItem.currentDura}/${evalItem.maxDura} • Penuh: ${fmt(evalItem.fullCost)} Money`
  };
}

function formatSummaryLine(evalItem) {
  const { meta } = evalItem;
  if (!evalItem.owned) {
    return `${meta.emoji} **${meta.name}** — 🔒 *Belum punya*\n└ 💰 \`${fmt(meta.costPerPoint)}\`/poin • Max \`${evalItem.maxDura}\``;
  }
  if (evalItem.isFull) {
    return `${meta.emoji} **${meta.name}** — ✅ Penuh\n└ ${renderBar(evalItem.currentDura, evalItem.maxDura)} \`${evalItem.currentDura}/${evalItem.maxDura}\``;
  }
  const tag = evalItem.isBroken ? '⚠️ Rusak' : `-${evalItem.repairAmount}`;
  return (
    `${meta.emoji} **${meta.name}** — ${tag}\n` +
    `└ ${renderBar(evalItem.currentDura, evalItem.maxDura)} \`${evalItem.currentDura}/${evalItem.maxDura}\` • 💰 \`${fmt(evalItem.fullCost)}\``
  );
}

function buildDashboardEmbed(author, userData, evalMap, invoked) {
  const entries = Object.values(evalMap);
  const workLines = entries.filter(e => e.meta.group === 'work').map(formatSummaryLine);
  const combatLines = entries.filter(e => e.meta.group === 'combat').map(formatSummaryLine);
  const { damaged, totalCost } = getDamagedSummary(evalMap);
  const userMoney = Math.max(0, Number(userData.money ?? 0));

  let summaryNote = '';
  if (damaged.length === 0) {
    summaryNote = '✨ Semua peralatan yang kamu miliki dalam kondisi prima.';
  } else {
    const affordNote = userMoney >= totalCost
      ? 'Saldo cukup untuk **Repair Semua**.'
      : `Kurang 💰 \`${fmt(totalCost - userMoney)}\` untuk perbaikan penuh semua alat.`;
    summaryNote = `🔧 **${damaged.length} alat** butuh perbaikan • Total: 💰 \`${fmt(totalCost)}\`\n${affordNote}`;
  }

  return new EmbedBuilder()
    .setColor(damaged.length > 0 ? 0xe67e22 : 0x2ecc71)
    .setAuthor({
      name: `Bengkel Repair • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setDescription(
      `💰 **Money:** \`${fmt(userMoney)}\`\n${summaryNote}`
    )
    .addFields(
      { name: '⚒️ Peralatan Kerja', value: workLines.join('\n'), inline: true },
      { name: '⚔️ Tempur & Pertahanan', value: combatLines.join('\n'), inline: true },
      {
        name: '📌 Shortcut Cepat',
        value: `\`${invoked} <item>\` (penuh) • \`${invoked} <item> <poin>\` (sebagian) • \`${invoked} all\``,
        inline: false
      }
    )
    .setFooter({ text: 'Pilih alat lewat menu di bawah untuk detail atau perbaikan langsung.' });
}

function buildDetailEmbed(author, evalItem, invoked) {
  const { meta } = evalItem;
  const status = getStatusInfo(evalItem);

  let color = 0x3498db;
  let desc = '';
  const fields = [
    {
      name: 'Durability',
      value: `${renderBar(evalItem.currentDura, evalItem.maxDura, 10)} \`${evalItem.currentDura}/${evalItem.maxDura}\``,
      inline: true
    },
    {
      name: 'Tarif Satuan',
      value: `💰 \`${fmt(evalItem.costPerPoint)}\` / poin`,
      inline: true
    }
  ];

  if (!evalItem.owned) {
    color = 0x95a5a6;
    desc = `Kamu belum memiliki **${meta.name}**. Buat terlebih dahulu di \`!craft ${evalItem.key}\`.`;
  } else if (evalItem.isFull) {
    color = 0x2ecc71;
    desc = `Durability **${meta.name}** sudah penuh (\`${evalItem.currentDura}/${evalItem.maxDura}\`). Tidak perlu diperbaiki.`;
  } else {
    color = evalItem.canAffordFull ? 0x2ecc71 : 0xe74c3c;
    desc = evalItem.isBroken
      ? `⚠️ **${meta.name}** sedang **rusak**! Butuh **+${evalItem.repairAmount}** poin untuk kembali penuh.`
      : `Butuh **+${evalItem.repairAmount}** poin untuk mengembalikan durability **${meta.name}** ke maksimal.`;

    const shortfall = Math.max(0, evalItem.fullCost - evalItem.userMoney);
    const balanceLine = evalItem.canAffordFull
      ? `Saldo cukup! Tersisa 💰 \`${fmt(evalItem.userMoney - evalItem.fullCost)}\` setelah perbaikan penuh.`
      : `Saldo kurang 💰 \`${fmt(shortfall)}\` (Saldo: \`${fmt(evalItem.userMoney)}\`).`;

    let partialLine = '';
    if (!evalItem.canAffordFull && evalItem.affordablePoints > 0) {
      partialLine = `\n💡 Kamu bisa **Repair Semampunya** **+${evalItem.affordablePoints}** poin seharga 💰 \`${fmt(evalItem.affordableCost)}\`.`;
    }

    fields.push({
      name: '💰 Biaya Perbaikan Penuh',
      value: `**💰 \`${fmt(evalItem.fullCost)}\`**\n${balanceLine}${partialLine}`,
      inline: false
    });
  }

  return new EmbedBuilder()
    .setColor(color)
    .setAuthor({
      name: `Bengkel Repair • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(`${meta.emoji} ${meta.name} — ${status.badge}`)
    .setDescription(desc)
    .addFields(fields)
    .setFooter({ text: `Shortcut: ${invoked} ${evalItem.key} • Parsial: ${invoked} ${evalItem.key} <poin>` });
}

function buildRepairSuccessEmbed(author, outcome) {
  const { evalItem, before, after, added, totalCost, freshUser, note } = outcome;
  const { meta } = evalItem;

  const lines = [
    `${meta.emoji} Durability **${meta.name}** naik dari \`${before}/${evalItem.maxDura}\` → **\`${after}/${evalItem.maxDura}\`** (**+${added}** poin).`,
    `💸 **Biaya:** 💰 \`${fmt(totalCost)}\``
  ];
  if (note) lines.push(`\nℹ️ ${note}`);

  return new EmbedBuilder()
    .setColor(0x2ecc71)
    .setAuthor({
      name: `Bengkel Repair • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(`🔧 Perbaikan ${meta.name} Berhasil!`)
    .setDescription(lines.join('\n'))
    .addFields(
      {
        name: 'Durability Baru',
        value: `${renderBar(after, evalItem.maxDura, 10)} \`${after}/${evalItem.maxDura}\``,
        inline: true
      },
      {
        name: '💰 Sisa Money',
        value: `\`${fmt(freshUser.money)}\``,
        inline: true
      }
    )
    .setFooter({ text: 'Peralatan siap digunakan kembali!' });
}

function buildRepairAllSuccessEmbed(author, outcome) {
  const listText = outcome.repaired
    .map(r => {
      const meta = REPAIR_ITEMS[r.key];
      return `${meta.emoji} **${meta.name}:** \`${r.before}\` → \`${r.after}\` (+${r.added}) • 💰 \`${fmt(r.cost)}\``;
    })
    .join('\n');

  return new EmbedBuilder()
    .setColor(0x2ecc71)
    .setAuthor({
      name: `Bengkel Repair • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(`🔧 ${outcome.repaired.length} Alat Berhasil Diperbaiki!`)
    .setDescription(listText)
    .addFields(
      { name: '💸 Total Biaya', value: `💰 \`${fmt(outcome.totalCost)}\``, inline: true },
      { name: '💰 Sisa Money', value: `\`${fmt(outcome.freshUser.money)}\``, inline: true }
    )
    .setFooter({ text: 'Semua peralatan yang dimiliki kembali penuh!' });
}

function buildRepairAllInsufficientEmbed(author, targets, totalCost, userMoney, invoked) {
  const listText = targets
    .map(t => `${t.meta.emoji} **${t.meta.name}:** \`${t.currentDura}/${t.maxDura}\` • 💰 \`${fmt(t.fullCost)}\``)
    .join('\n');

  return new EmbedBuilder()
    .setColor(0xe74c3c)
    .setAuthor({
      name: `Bengkel Repair • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('💸 Saldo Tidak Cukup untuk Repair Semua')
    .setDescription(
      `${listText}\n\n` +
      `Total biaya penuh: **💰 \`${fmt(totalCost)}\`**\n` +
      `Saldo saat ini: 💰 \`${fmt(userMoney)}\` *(kurang \`${fmt(totalCost - userMoney)}\`)*`
    )
    .setFooter({ text: `Gunakan ${invoked} <item> atau ${invoked} <item> <poin> untuk memperbaiki satu per satu.` });
}

function buildSelectRow(evalMap, selectedKey = null, disabled = false) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId('repair_select')
    .setPlaceholder('Pilih peralatan untuk diperbaiki / cek biaya...')
    .setDisabled(disabled)
    .addOptions(
      Object.values(evalMap).map(item => ({
        label: item.meta.name,
        value: item.key,
        emoji: item.meta.emoji,
        description: getStatusInfo(item).short.slice(0, 100),
        default: item.key === selectedKey
      }))
    );

  return new ActionRowBuilder().addComponents(menu);
}

function buildDashboardButtons(evalMap, userMoney, disabled = false) {
  const { damaged, totalCost } = getDamagedSummary(evalMap);
  const canRepairAll = !disabled && damaged.length > 0 && userMoney >= totalCost;
  const allLabel = damaged.length > 0
    ? `Repair Semua (${fmt(totalCost)})`
    : 'Semua Penuh';

  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('repair_all')
      .setLabel(allLabel)
      .setEmoji('🔧')
      .setStyle(ButtonStyle.Success)
      .setDisabled(!canRepairAll),
    new ButtonBuilder()
      .setCustomId('repair_close')
      .setLabel('Tutup')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );
}

function buildDetailButtons(evalItem, hasDashboard, disabled = false) {
  const row = new ActionRowBuilder();

  if (evalItem.owned && !evalItem.isFull) {
    if (evalItem.canAffordFull) {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId('repair_do')
          .setLabel(`Repair Penuh (${fmt(evalItem.fullCost)})`)
          .setEmoji('🔧')
          .setStyle(ButtonStyle.Success)
          .setDisabled(disabled)
      );
    } else if (evalItem.canAffordPartial) {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId('repair_partial')
          .setLabel(`Repair Semampunya (+${evalItem.affordablePoints} • ${fmt(evalItem.affordableCost)})`)
          .setEmoji('🛠️')
          .setStyle(ButtonStyle.Primary)
          .setDisabled(disabled)
      );
    }
  }

  if (hasDashboard) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('repair_back')
        .setLabel('Daftar Alat')
        .setEmoji('↩️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    );
  } else {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('repair_close')
        .setLabel('Tutup')
        .setEmoji('✖️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    );
  }

  return row;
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

async function applyRepairOnUser(authorId, userData, itemKey, mode, requestedAmount = null) {
  const evalItem = evaluateItem(userData, itemKey);

  if (!evalItem.owned) {
    return { ok: false, reason: 'not_owned', freshUser: userData, evalItem };
  }
  if (evalItem.isFull) {
    return { ok: false, reason: 'already_full', freshUser: userData, evalItem };
  }

  let points = evalItem.repairAmount;
  let note = '';

  if (mode === 'custom') {
    if (requestedAmount > evalItem.repairAmount) {
      note = `Permintaan ${requestedAmount} poin disesuaikan menjadi **+${evalItem.repairAmount}** poin agar tidak melebihi batas maksimal.`;
    }
    points = Math.min(requestedAmount, evalItem.repairAmount);
  } else if (mode === 'affordable') {
    points = evalItem.affordablePoints;
  }

  if (points <= 0) {
    return { ok: false, reason: 'no_money', freshUser: userData, evalItem, neededCost: evalItem.fullCost };
  }

  const totalCost = points * evalItem.costPerPoint;
  if (evalItem.userMoney < totalCost) {
    return { ok: false, reason: 'no_money', freshUser: userData, evalItem, neededCost: totalCost };
  }

  const before = evalItem.currentDura;
  const after = Math.min(evalItem.maxDura, before + points);

  userData.money = evalItem.userMoney - totalCost;
  userData[evalItem.duraKey] = after;

  await saveUserWithRetry(authorId, userData);

  return {
    ok: true,
    freshUser: userData,
    evalItem: evaluateItem(userData, itemKey),
    before,
    after,
    added: points,
    totalCost,
    note
  };
}

async function executeRepairAll(authorId, authorUsername) {
  const freshUser = await api.getUser(authorId, authorUsername);
  if (!freshUser || typeof freshUser !== 'object') {
    throw new Error('Data pengguna tidak valid.');
  }

  const evalMap = buildEvalMap(freshUser);
  const { damaged, totalCost } = getDamagedSummary(evalMap);
  const userMoney = Math.max(0, Number(freshUser.money ?? 0));

  if (damaged.length === 0) {
    return { ok: false, reason: 'nothing_to_repair', freshUser, evalMap, targets: damaged };
  }
  if (userMoney < totalCost) {
    return { ok: false, reason: 'no_money', freshUser, evalMap, targets: damaged, totalCost, userMoney };
  }

  freshUser.money = userMoney - totalCost;
  const repaired = [];
  for (const item of damaged) {
    freshUser[item.duraKey] = item.maxDura;
    repaired.push({
      key: item.key,
      before: item.currentDura,
      after: item.maxDura,
      added: item.repairAmount,
      cost: item.fullCost
    });
  }

  await saveUserWithRetry(authorId, freshUser);

  return {
    ok: true,
    freshUser,
    evalMap: buildEvalMap(freshUser),
    repaired,
    totalCost
  };
}

function failureMessage(reason, evalItem, neededCost) {
  if (reason === 'not_owned') {
    return `🔒 Kamu belum memiliki **${evalItem.meta.name}**. Buat dulu di \`!craft ${evalItem.key}\`.`;
  }
  if (reason === 'already_full') {
    return `✅ Durability **${evalItem.meta.name}** sudah penuh (\`${evalItem.currentDura}/${evalItem.maxDura}\`).`;
  }
  if (reason === 'nothing_to_repair') {
    return '✅ Tidak ada peralatan yang perlu diperbaiki saat ini.';
  }
  return `💸 Uangmu tidak cukup! Dibutuhkan **💰 \`${fmt(neededCost ?? evalItem.fullCost)}\`** (saldo: \`${fmt(evalItem.userMoney)}\`).`;
}

function attachCollector(replyMsg, author, invoked, initialState) {
  const state = {
    view: initialState.view, // 'dashboard' | 'detail'
    selectedKey: initialState.selectedKey || null,
    userData: initialState.userData,
    evalMap: buildEvalMap(initialState.userData),
    hasDashboard: initialState.hasDashboard,
    busy: false,
    closed: false
  };

  const renderComponents = (disabled = false) => {
    const rows = [];
    const userMoney = Math.max(0, Number(state.userData.money ?? 0));
    if (state.hasDashboard) {
      rows.push(buildSelectRow(state.evalMap, state.selectedKey, disabled));
    }
    if (state.view === 'dashboard') {
      rows.push(buildDashboardButtons(state.evalMap, userMoney, disabled));
    } else if (state.selectedKey) {
      rows.push(buildDetailButtons(state.evalMap[state.selectedKey], state.hasDashboard, disabled));
    }
    return rows;
  };

  const collector = replyMsg.createMessageComponentCollector({
    idle: COLLECTOR_IDLE_MS,
    time: COLLECTOR_MAX_MS
  });

  collector.on('collect', async (interaction) => {
    if (interaction.user.id !== author.id) {
      return interaction.reply({
        content: 'Menu repair ini milik pemain lain!',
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
      if (interaction.isStringSelectMenu() && interaction.customId === 'repair_select') {
        const chosenKey = interaction.values[0];
        if (!REPAIR_ITEMS[chosenKey]) return;

        state.view = 'detail';
        state.selectedKey = chosenKey;
        await interaction.update({
          embeds: [buildDetailEmbed(author, state.evalMap[chosenKey], invoked)],
          components: renderComponents(false)
        });
        return;
      }

      if (!interaction.isButton()) return;

      if (interaction.customId === 'repair_close') {
        state.closed = true;
        collector.stop('closed');
        await interaction.update({ components: renderComponents(true) });
        return;
      }

      if (interaction.customId === 'repair_back') {
        state.view = 'dashboard';
        state.selectedKey = null;
        await interaction.update({
          embeds: [buildDashboardEmbed(author, state.userData, state.evalMap, invoked)],
          components: renderComponents(false)
        });
        return;
      }

      if (activeRequests.has(author.id)) {
        return interaction.reply({
          content: '⏳ Transaksi perbaikan lain masih diproses, tunggu sebentar.',
          flags: MessageFlags.Ephemeral
        }).catch(() => {});
      }

      await interaction.deferUpdate();
      activeRequests.add(author.id);

      try {
        if (interaction.customId === 'repair_all') {
          const outcome = await executeRepairAll(author.id, author.username);
          state.userData = outcome.freshUser;
          state.evalMap = outcome.evalMap;

          if (!outcome.ok) {
            await interaction.editReply({
              embeds: [buildDashboardEmbed(author, state.userData, state.evalMap, invoked)],
              components: renderComponents(false)
            });
            const msg = outcome.reason === 'nothing_to_repair'
              ? '✅ Semua peralatanmu sudah penuh.'
              : `💸 Uangmu tidak cukup! Butuh **💰 \`${fmt(outcome.totalCost)}\`** (saldo: \`${fmt(outcome.userMoney)}\`).`;
            await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
            return;
          }

          state.view = 'dashboard';
          state.selectedKey = null;
          await interaction.editReply({
            embeds: [buildRepairAllSuccessEmbed(author, outcome)],
            components: renderComponents(false)
          });
          return;
        }

        if (interaction.customId === 'repair_do' || interaction.customId === 'repair_partial') {
          const itemKey = state.selectedKey;
          if (!itemKey || !REPAIR_ITEMS[itemKey]) return;

          const freshUser = await api.getUser(author.id, author.username);
          if (!freshUser || typeof freshUser !== 'object') {
            throw new Error('Data pengguna tidak valid.');
          }

          const mode = interaction.customId === 'repair_partial' ? 'affordable' : 'full';
          const outcome = await applyRepairOnUser(author.id, freshUser, itemKey, mode);

          state.userData = outcome.freshUser;
          state.evalMap = buildEvalMap(outcome.freshUser);

          if (!outcome.ok) {
            await interaction.editReply({
              embeds: [buildDetailEmbed(author, state.evalMap[itemKey], invoked)],
              components: renderComponents(false)
            });
            await interaction.followUp({
              content: failureMessage(outcome.reason, outcome.evalItem, outcome.neededCost),
              flags: MessageFlags.Ephemeral
            }).catch(() => {});
            return;
          }

          const successEmbed = buildRepairSuccessEmbed(author, outcome);
          if (state.hasDashboard) {
            state.view = 'dashboard';
            state.selectedKey = null;
            await interaction.editReply({
              embeds: [successEmbed],
              components: renderComponents(false)
            });
          } else {
            state.closed = true;
            collector.stop('repaired');
            await interaction.editReply({
              embeds: [successEmbed],
              components: []
            });
          }
        }
      } finally {
        activeRequests.delete(author.id);
      }
    } catch (err) {
      console.error('[REPAIR INTERACTION ERROR]', err);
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
    if (reason === 'repaired' || state.closed) return;
    state.closed = true;
    try {
      await replyMsg.edit({ components: renderComponents(true) });
    } catch (err) {
      if (err?.code !== 10008) {
        console.error('[REPAIR END ERROR]', err.message);
      }
    }
  });
}

export default {
  prefix: 'repair',
  category: 'rpg',
  aliases: ['perbaiki'],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!repair';
    const rawItem = args[0]?.toLowerCase();
    const author = message.author;

    try {
      message.channel?.sendTyping?.().catch(() => {});

      // Mode 1: Dashboard interaktif (tanpa argumen)
      if (!rawItem || rawItem === 'list' || rawItem === 'help') {
        const userData = await api.getUser(author.id, author.username);
        if (!userData || typeof userData !== 'object') {
          throw new Error('Data pengguna tidak valid.');
        }

        const evalMap = buildEvalMap(userData);
        const userMoney = Math.max(0, Number(userData.money ?? 0));
        const replyMsg = await message.reply({
          embeds: [buildDashboardEmbed(author, userData, evalMap, invoked)],
          components: [buildSelectRow(evalMap, null, false), buildDashboardButtons(evalMap, userMoney, false)]
        });

        attachCollector(replyMsg, author, invoked, {
          view: 'dashboard',
          selectedKey: null,
          userData,
          hasDashboard: true
        });
        return;
      }

      // Mode 2: Repair semua sekaligus (!repair all / !repair semua)
      if (rawItem === 'all' || rawItem === 'semua') {
        if (activeRequests.has(author.id)) {
          return message.reply('⏳ Transaksi perbaikanmu masih diproses, tunggu sebentar.');
        }
        activeRequests.add(author.id);
        try {
          const outcome = await executeRepairAll(author.id, author.username);
          if (!outcome.ok) {
            if (outcome.reason === 'nothing_to_repair') {
              return message.reply('✅ Semua peralatan yang kamu miliki sudah penuh.');
            }
            return message.reply({
              embeds: [buildRepairAllInsufficientEmbed(author, outcome.targets, outcome.totalCost, outcome.userMoney, invoked)]
            });
          }
          return message.reply({ embeds: [buildRepairAllSuccessEmbed(author, outcome)] });
        } finally {
          activeRequests.delete(author.id);
        }
      }

      // Mode 3: Shortcut langsung (!repair <item> [jumlah|full])
      const itemKey = resolveItemKey(rawItem);
      if (!itemKey) {
        const validList = Object.keys(REPAIR_ITEMS).map(k => `\`${k}\``).join(', ');
        return message.reply(
          `❌ Item **${rawItem}** tidak ditemukan.\n` +
          `Item yang bisa diperbaiki: ${validList}, atau \`all\`.\n` +
          `Ketik \`${invoked}\` untuk membuka menu Bengkel Repair.`
        );
      }

      const parsedAmount = parseRepairAmount(args[1]);
      if (parsedAmount.error) {
        return message.reply(`⚠️ ${parsedAmount.error}`);
      }

      if (activeRequests.has(author.id)) {
        return message.reply('⏳ Transaksi perbaikanmu masih diproses, tunggu sebentar.');
      }

      activeRequests.add(author.id);
      try {
        const userData = await api.getUser(author.id, author.username);
        if (!userData || typeof userData !== 'object') {
          throw new Error('Data pengguna tidak valid.');
        }

        const evalItem = evaluateItem(userData, itemKey);
        if (!evalItem.owned || evalItem.isFull) {
          const reason = !evalItem.owned ? 'not_owned' : 'already_full';
          return message.reply(failureMessage(reason, evalItem));
        }

        const outcome = await applyRepairOnUser(
          author.id,
          userData,
          itemKey,
          parsedAmount.mode,
          parsedAmount.amount
        );

        if (outcome.ok) {
          return message.reply({ embeds: [buildRepairSuccessEmbed(author, outcome)] });
        }

        // Uang kurang -> tampilkan detail + tombol Repair Semampunya jika saldo cukup >= 1 poin
        const detailEmbed = buildDetailEmbed(author, evalItem, invoked);
        if (evalItem.canAffordPartial) {
          const replyMsg = await message.reply({
            embeds: [detailEmbed],
            components: [buildDetailButtons(evalItem, false, false)]
          });
          attachCollector(replyMsg, author, invoked, {
            view: 'detail',
            selectedKey: itemKey,
            userData,
            hasDashboard: false
          });
          return;
        }

        return message.reply({ embeds: [detailEmbed] });
      } finally {
        activeRequests.delete(author.id);
      }
    } catch (error) {
      console.error('[REPAIR CMD ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan saat memperbaiki item: ${error.message}`).catch(() => {});
    }
  }
};