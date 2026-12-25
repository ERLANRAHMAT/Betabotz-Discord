import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  MessageFlags
} from 'discord.js';
import api from '../../services/api-handler.js';
import { shopItems } from './rpg-shop.js';

const activeRequests = new Set(); // Lock anti double-click / race condition per userId

const COLLECTOR_IDLE_MS = 90 * 1000;
const COLLECTOR_MAX_MS = 5 * 60 * 1000;

// ==================== PUSAT DATA CRAFTING ====================
// Untuk mengubah resep atau menambah item, cukup edit di sini!
const recipes = {
  axe: {
    name: 'Axe',
    emoji: '🪓',
    group: 'work',
    materials: { kayu: 15, batu: 10, iron: 15, string: 10 },
    result: { axe: 1 },
    durability: { axedurability: 40 }
  },
  pickaxe: {
    name: 'Pickaxe',
    emoji: '⛏️',
    group: 'work',
    materials: { kayu: 10, batu: 5, iron: 5, string: 20 },
    result: { pickaxe: 1 },
    durability: { pickaxedurability: 40 }
  },
  pancingan: {
    name: 'FishingRod',
    emoji: '🎣',
    group: 'work',
    materials: { kayu: 10, iron: 2, string: 20 },
    result: { fishingrod: 1 },
    durability: { fishingroddurability: 40 }
  },
  pisau: {
    name: 'Pisau',
    emoji: '🔪',
    group: 'work',
    materials: { kayu: 15, iron: 20 },
    result: { pisau: 1 },
    durability: { pisaudurability: 40 }
  },
  sword: {
    name: 'Sword',
    emoji: '⚔️',
    group: 'combat',
    materials: { kayu: 10, iron: 15 },
    result: { sword: 1 },
    durability: { sworddurability: 40 }
  },
  bow: {
    name: 'Bow',
    emoji: '🏹',
    group: 'combat',
    materials: { kayu: 10, iron: 5, string: 10 },
    result: { bow: 1 },
    durability: { bowdurability: 40 }
  },
  armor: {
    name: 'Armor',
    emoji: '🛡️',
    group: 'combat',
    materials: { iron: 25, kayu: 10, batu: 20 },
    result: { armor: 1 },
    durability: { armordurability: 50 }
  },
  katana: {
    name: 'Katana',
    emoji: '🗡️',
    group: 'combat',
    materials: { kayu: 10, iron: 15, diamond: 5, emerald: 3 },
    result: { katana: 1 },
    durability: { katanadurability: 40 }
  }
};
// =================================================================

const RECIPE_ALIASES = {
  kapak: 'axe',
  pedang: 'sword',
  belati: 'pisau',
  panah: 'bow',
  fishingrod: 'pancingan',
  pancing: 'pancingan',
  rod: 'pancingan',
  baju: 'armor'
};

const MATERIAL_META = {
  kayu: { label: 'Kayu', emoji: '🪵' },
  batu: { label: 'Batu', emoji: '🪨' },
  iron: { label: 'Iron', emoji: '🔩' },
  string: { label: 'String', emoji: '🧵' },
  diamond: { label: 'Diamond', emoji: '💎' },
  emerald: { label: 'Emerald', emoji: '🟢' }
};

const MATERIAL_ORDER = ['kayu', 'batu', 'iron', 'string', 'diamond', 'emerald'];

function fmt(value) {
  return Number(value ?? 0).toLocaleString('id-ID');
}

function getMatMeta(key) {
  return MATERIAL_META[key] || { label: key, emoji: '📦' };
}

function resolveRecipeKey(rawInput) {
  const key = String(rawInput || '').trim().toLowerCase();
  if (!key) return null;
  if (recipes[key]) return key;
  if (RECIPE_ALIASES[key]) return RECIPE_ALIASES[key];
  return null;
}

function evaluateRecipe(userData, recipe) {
  const resultKey = Object.keys(recipe.result)[0];
  const resultAmount = recipe.result[resultKey];
  const duraKey = Object.keys(recipe.durability)[0];
  const duraValue = recipe.durability[duraKey];

  const ownedLevel = Number(userData[resultKey] ?? 0);
  const currentDurability = Number(userData[duraKey] ?? 0);
  const alreadyOwnedActive = ownedLevel > 0;
  const isRepair = false;

  const userMoney = Number(userData.money ?? 0);
  const requirements = [];
  const missing = [];
  let totalCost = 0;
  let canBuyAll = true;

  for (const [material, required] of Object.entries(recipe.materials)) {
    const owned = Number(userData[material] ?? 0);
    const lack = Math.max(0, required - owned);
    const rawPrice = Number(shopItems?.[material]?.buyPrice ?? 0);
    const price = Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : 0;
    const buyCost = lack * price;

    requirements.push({
      key: material,
      required,
      owned,
      missing: lack,
      price,
      buyCost
    });

    if (lack > 0) {
      missing.push({ name: material, amount: lack, price, buyCost });
      if (price > 0) {
        totalCost += buyCost;
      } else {
        canBuyAll = false;
      }
    }
  }

  const canCraftDirectly = !alreadyOwnedActive && missing.length === 0;
  const canAffordBuy = canBuyAll && totalCost > 0 && userMoney >= totalCost;

  return {
    resultKey,
    resultAmount,
    duraKey,
    duraValue,
    ownedLevel,
    currentDurability,
    alreadyOwnedActive,
    isRepair,
    userMoney,
    requirements,
    missing,
    totalCost,
    canBuyAll,
    canCraftDirectly,
    canAffordBuy
  };
}

function getStatusInfo(evalResult) {
  if (evalResult.alreadyOwnedActive) {
    return { badge: '🔒 Dimiliki', short: `Dimiliki (Durability ${fmt(evalResult.currentDurability)})` };
  }
  if (evalResult.canCraftDirectly) {
    return evalResult.isRepair
      ? { badge: '🛠️ Repair', short: 'Alat rusak — siap di-repair!' }
      : { badge: '✅ Siap', short: 'Bahan cukup — siap di-craft!' };
  }
  if (evalResult.canBuyAll && evalResult.totalCost > 0) {
    return {
      badge: evalResult.canAffordBuy ? '🛒 Bisa Beli' : '💸 Kurang Uang',
      short: `Kurang bahan • Beli ~${fmt(evalResult.totalCost)}`
    };
  }
  return { badge: '❌ Kurang', short: 'Kurang bahan (sebagian tidak di shop)' };
}

function buildEvalMap(userData) {
  const evalMap = {};
  for (const [key, recipe] of Object.entries(recipes)) {
    evalMap[key] = evaluateRecipe(userData, recipe);
  }
  return evalMap;
}

function formatRecipeSummaryLine(recipe, evalResult) {
  const status = getStatusInfo(evalResult);
  const matText = Object.entries(recipe.materials)
    .map(([mat, amount]) => `${getMatMeta(mat).emoji} \`${amount}\` ${mat}`)
    .join(', ');
  return `${recipe.emoji} **${recipe.name}** · Dura \`${evalResult.duraValue}\` — ${status.badge}\n└ ${matText}`;
}

function buildDashboardEmbed(author, userData, invoked, evalMap) {
  const entries = Object.entries(recipes);
  const workLines = entries
    .filter(([, r]) => r.group === 'work')
    .map(([k, r]) => formatRecipeSummaryLine(r, evalMap[k]));
  const combatLines = entries
    .filter(([, r]) => r.group === 'combat')
    .map(([k, r]) => formatRecipeSummaryLine(r, evalMap[k]));

  const stockLine = MATERIAL_ORDER
    .map(mat => {
      const meta = getMatMeta(mat);
      return `${meta.emoji} ${meta.label}: \`${fmt(userData[mat])}\``;
    })
    .join(' • ');

  return new EmbedBuilder()
    .setColor(0xd2691e)
    .setAuthor({
      name: `Blacksmith • Daftar Crafting (${author.username})`,
      iconURL: author.displayAvatarURL()
    })
    .setDescription(
      `💰 **Money:** \`${fmt(userData.money)}\` • Gunakan \`${invoked} <nama_item>\` atau pilih lewat menu di bawah.\n` +
      `✅ Siap • 🛠️ Repair • 🛒 Bisa Beli • 💸 Kurang Uang • ❌ Kurang • 🔒 Dimiliki`
    )
    .addFields(
      { name: '⚒️ Peralatan Kerja', value: workLines.join('\n'), inline: true },
      { name: '⚔️ Tempur & Pertahanan', value: combatLines.join('\n'), inline: true },
      { name: '📦 Stok Bahanmu', value: stockLine, inline: false }
    )
    .setFooter({ text: 'Pilih resep di menu dropdown untuk melihat detail, craft, atau beli bahan kurang.' });
}

function buildDetailEmbed(author, recipeKey, recipe, evalResult, invoked) {
  const status = getStatusInfo(evalResult);
  const actionWord = evalResult.isRepair ? 'Repair' : 'Craft';

  let color = 0xe74c3c;
  let heading = `${recipe.emoji} ${recipe.name} — ${status.badge}`;
  let desc = '';

  if (evalResult.alreadyOwnedActive) {
    color = 0x3498db;
    desc =
      `Kamu sudah memiliki **${recipe.name}** dengan durability \`${fmt(evalResult.currentDurability)}\`.\n` +
      `Repair/tempa ulang tersedia otomatis saat durability mencapai \`0\`.`;
  } else if (evalResult.canCraftDirectly) {
    color = 0x2ecc71;
    desc = evalResult.isRepair
      ? `**${recipe.name}** kamu sedang rusak (\`0\` durability). Semua bahan cukup untuk di-repair ke \`${evalResult.duraValue}\`!`
      : `Semua bahan mencukupi! Klik **${actionWord} Sekarang** untuk membuat **1 ${recipe.name}** (Durability \`${evalResult.duraValue}\`).`;
  } else {
    desc = evalResult.isRepair
      ? `Bahan belum cukup untuk me-repair **${recipe.name}** (Durability kembali ke \`${evalResult.duraValue}\`).`
      : `Bahan belum cukup untuk membuat **${recipe.name}** (Durability \`${evalResult.duraValue}\`).`;
  }

  const reqLines = evalResult.requirements.map(req => {
    const meta = getMatMeta(req.key);
    const ok = req.missing === 0;
    let tail = '';
    if (!ok) {
      tail = req.price > 0
        ? ` *(kurang \`${fmt(req.missing)}\` ≈ 💰 \`${fmt(req.buyCost)}\`)*`
        : ` *(kurang \`${fmt(req.missing)}\` — tidak di !shop)*`;
    }
    return `${ok ? '✅' : '❌'} ${meta.emoji} **${meta.label}:** \`${fmt(req.owned)} / ${fmt(req.required)}\`${tail}`;
  });

  const fields = [
    { name: '📋 Kebutuhan Bahan', value: reqLines.join('\n'), inline: false }
  ];

  if (!evalResult.alreadyOwnedActive && evalResult.missing.length > 0) {
    if (evalResult.canBuyAll && evalResult.totalCost > 0) {
      const moneyNote = evalResult.canAffordBuy
        ? `Saldo cukup! Tersisa 💰 \`${fmt(evalResult.userMoney - evalResult.totalCost)}\` setelah pembelian.`
        : `Saldo kurang 💰 \`${fmt(evalResult.totalCost - evalResult.userMoney)}\` (Saldo: \`${fmt(evalResult.userMoney)}\`).`;
      fields.push({
        name: '🛒 Beli Otomatis (!shop)',
        value: `Total harga bahan yang kurang: **💰 \`${fmt(evalResult.totalCost)}\`**\n${moneyNote}`,
        inline: false
      });
    } else {
      fields.push({
        name: 'ℹ️ Informasi',
        value: 'Beberapa bahan yang kurang tidak tersedia di `!shop` — cari lewat `!tambang`, `!nebang`, atau `!berpetualang`.',
        inline: false
      });
    }
  }

  return new EmbedBuilder()
    .setColor(color)
    .setAuthor({
      name: `Blacksmith • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(heading)
    .setDescription(desc)
    .addFields(fields)
    .setFooter({ text: `Shortcut: ${invoked} ${recipeKey} • Durability hasil: ${evalResult.duraValue}` });
}

function buildSelectRow(evalMap, selectedKey = null, disabled = false) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId('craft_select')
    .setPlaceholder('Pilih item untuk di-craft / cek bahan...')
    .setDisabled(disabled)
    .addOptions(
      Object.entries(recipes).map(([key, recipe]) => {
        const evalResult = evalMap[key];
        const status = getStatusInfo(evalResult);
        return {
          label: `${recipe.name} (Dura ${evalResult.duraValue})`,
          value: key,
          emoji: recipe.emoji,
          description: status.short.slice(0, 100),
          default: key === selectedKey
        };
      })
    );

  return new ActionRowBuilder().addComponents(menu);
}

function buildDashboardButtons(disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('craft_close')
      .setLabel('Tutup')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );
}

function buildDetailButtons(evalResult, hasBackButton, disabled = false) {
  const row = new ActionRowBuilder();
  const actionWord = evalResult.isRepair ? 'Repair' : 'Craft';

  if (evalResult.canCraftDirectly) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('craft_do')
        .setLabel(`${actionWord} Sekarang`)
        .setEmoji('🔨')
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled)
    );
  } else if (!evalResult.alreadyOwnedActive && evalResult.missing.length > 0 && evalResult.canBuyAll && evalResult.totalCost > 0) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('craft_buy_and_craft')
        .setLabel(`Beli & ${actionWord} (${fmt(evalResult.totalCost)})`)
        .setEmoji('⚡')
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled || !evalResult.canAffordBuy),
      new ButtonBuilder()
        .setCustomId('craft_buy_only')
        .setLabel('Beli Bahan Saja')
        .setEmoji('🛒')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(disabled || !evalResult.canAffordBuy)
    );
  }

  if (hasBackButton) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('craft_back')
        .setLabel('Daftar Resep')
        .setEmoji('↩️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    );
  } else {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('craft_close')
        .setLabel('Tutup')
        .setEmoji('✖️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    );
  }

  return row;
}

function buildCraftSuccessEmbed(author, recipe, outcome) {
  const title = outcome.isRepair
    ? `🛠️ Berhasil Me-repair ${recipe.name}!`
    : `✅ Berhasil Membuat 1 ${recipe.name}!`;

  const lines = [
    outcome.isRepair
      ? `${recipe.emoji} **${recipe.name}** telah ditempa ulang hingga durability penuh **\`${fmt(outcome.durability)}\`**.`
      : `${recipe.emoji} **1 ${recipe.name}** ditambahkan ke inventaris (Durability: **\`${fmt(outcome.durability)}\`**).`
  ];

  if (outcome.spentMoney > 0) {
    const boughtText = outcome.boughtMissing
      .map(m => `${getMatMeta(m.name).emoji} ${fmt(m.amount)} ${m.name}`)
      .join(', ');
    lines.push(`\n🛒 **Bahan dibeli otomatis:** ${boughtText}`);
    lines.push(`💸 **Biaya:** 💰 \`${fmt(outcome.spentMoney)}\``);
  } else if (outcome.note) {
    lines.push(`\nℹ️ ${outcome.note}`);
  }

  const remainingMatText = Object.keys(recipe.materials)
    .map(mat => `${getMatMeta(mat).emoji} ${getMatMeta(mat).label}: \`${fmt(outcome.freshUser[mat])}\``)
    .join(' • ');

  return new EmbedBuilder()
    .setColor(0x2ecc71)
    .setAuthor({
      name: `Blacksmith • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(title)
    .setDescription(lines.join('\n'))
    .addFields(
      { name: '💰 Sisa Money', value: `\`${fmt(outcome.freshUser.money)}\``, inline: true },
      { name: '📦 Sisa Bahan Terpakai', value: remainingMatText, inline: false }
    )
    .setFooter({ text: 'Pilih item lain di menu jika ingin craft lagi.' });
}

function buildBuySuccessEmbed(author, recipe, recipeKey, outcome, invoked) {
  const boughtText = outcome.boughtMissing
    .map(m => `${getMatMeta(m.name).emoji} **+${fmt(m.amount)}** ${getMatMeta(m.name).label}`)
    .join('\n');

  return new EmbedBuilder()
    .setColor(0x3498db)
    .setAuthor({
      name: `Blacksmith • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(`🛒 Bahan ${recipe.name} Berhasil Dibeli!`)
    .setDescription(
      `${boughtText}\n\n` +
      `💸 **Total Biaya:** 💰 \`${fmt(outcome.spentMoney)}\`\n` +
      `💰 **Sisa Money:** \`${fmt(outcome.freshUser.money)}\``
    )
    .setFooter({ text: `Klik Craft Sekarang atau ketik ${invoked} ${recipeKey}` });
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

async function executeCraft(authorId, authorUsername, recipe, allowBuyMissing) {
  const freshUser = await api.getUser(authorId, authorUsername);
  if (!freshUser || typeof freshUser !== 'object') {
    throw new Error('Data pengguna tidak valid.');
  }

  const evalResult = evaluateRecipe(freshUser, recipe);
  if (evalResult.alreadyOwnedActive) {
    return { ok: false, reason: 'already_owned', freshUser, evalResult };
  }

  let spentMoney = 0;
  let boughtMissing = [];
  let note = '';

  if (evalResult.missing.length > 0) {
    if (!allowBuyMissing) {
      return { ok: false, reason: 'missing', freshUser, evalResult };
    }
    if (!evalResult.canBuyAll) {
      return { ok: false, reason: 'unbuyable', freshUser, evalResult };
    }
    if (!evalResult.canAffordBuy) {
      return { ok: false, reason: 'no_money', freshUser, evalResult };
    }

    spentMoney = evalResult.totalCost;
    boughtMissing = evalResult.missing;
    freshUser.money = Math.max(0, Number(freshUser.money ?? 0) - spentMoney);
  } else if (allowBuyMissing) {
    note = 'Semua bahan ternyata sudah cukup — langsung di-craft tanpa memotong uang!';
  }

  // Kurangi bahan (jika sebagian dibeli otomatis, sisa stok bahan menjadi 0)
  for (const [material, required] of Object.entries(recipe.materials)) {
    const owned = Number(freshUser[material] ?? 0);
    freshUser[material] = Math.max(0, owned - required);
  }

  // Jika repair (alat lama rusak dengan durability 0), jangan menaikkan tier equipment
  if (!evalResult.isRepair) {
    for (const [item, amount] of Object.entries(recipe.result)) {
      freshUser[item] = Number(freshUser[item] ?? 0) + amount;
    }
  }

  for (const [duraKey, duraValue] of Object.entries(recipe.durability)) {
    freshUser[duraKey] = duraValue;
  }

  await saveUserWithRetry(authorId, freshUser);

  return {
    ok: true,
    freshUser,
    isRepair: evalResult.isRepair,
    durability: evalResult.duraValue,
    spentMoney,
    boughtMissing,
    note
  };
}

async function executeBuyOnly(authorId, authorUsername, recipe) {
  const freshUser = await api.getUser(authorId, authorUsername);
  if (!freshUser || typeof freshUser !== 'object') {
    throw new Error('Data pengguna tidak valid.');
  }

  const evalResult = evaluateRecipe(freshUser, recipe);
  if (evalResult.alreadyOwnedActive) {
    return { ok: false, reason: 'already_owned', freshUser, evalResult };
  }
  if (evalResult.missing.length === 0) {
    return { ok: false, reason: 'already_enough', freshUser, evalResult };
  }
  if (!evalResult.canBuyAll) {
    return { ok: false, reason: 'unbuyable', freshUser, evalResult };
  }
  if (!evalResult.canAffordBuy) {
    return { ok: false, reason: 'no_money', freshUser, evalResult };
  }

  const spentMoney = evalResult.totalCost;
  freshUser.money = Math.max(0, Number(freshUser.money ?? 0) - spentMoney);
  for (const mat of evalResult.missing) {
    freshUser[mat.name] = Number(freshUser[mat.name] ?? 0) + mat.amount;
  }

  await saveUserWithRetry(authorId, freshUser);

  return {
    ok: true,
    freshUser,
    spentMoney,
    boughtMissing: evalResult.missing
  };
}

function failureMessage(reason, recipe, evalResult) {
  if (reason === 'already_owned') {
    return `❗ Kamu sudah memiliki **${recipe.name}** (Durability \`${fmt(evalResult.currentDurability)}\`).`;
  }
  if (reason === 'already_enough') {
    return `✅ Semua bahan untuk **${recipe.name}** sudah cukup, tidak ada yang perlu dibeli.`;
  }
  if (reason === 'no_money') {
    return `💰 Uangmu tidak cukup! Butuh **\`${fmt(evalResult.totalCost)}\`** Money (saldo: \`${fmt(evalResult.userMoney)}\`).`;
  }
  if (reason === 'unbuyable') {
    return '❌ Sebagian bahan yang kurang tidak tersedia di `!shop`.';
  }
  return '❌ Bahan tidak mencukupi untuk membuat item ini.';
}

function attachCollector(replyMsg, author, invoked, initialState) {
  const state = {
    view: initialState.view,         // 'dashboard' | 'detail'
    selectedKey: initialState.selectedKey || null,
    userData: initialState.userData,
    evalMap: buildEvalMap(initialState.userData),
    hasDashboard: initialState.hasDashboard,
    busy: false,
    closed: false
  };

  const renderCurrentComponents = (disabled = false) => {
    const rows = [];
    if (state.hasDashboard) {
      rows.push(buildSelectRow(state.evalMap, state.selectedKey, disabled));
    }
    if (state.view === 'dashboard') {
      rows.push(buildDashboardButtons(disabled));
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
        content: 'Menu crafting ini milik pemain lain!',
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
      if (interaction.isStringSelectMenu() && interaction.customId === 'craft_select') {
        const chosenKey = interaction.values[0];
        if (!recipes[chosenKey]) return;

        state.view = 'detail';
        state.selectedKey = chosenKey;
        await interaction.update({
          embeds: [buildDetailEmbed(author, chosenKey, recipes[chosenKey], state.evalMap[chosenKey], invoked)],
          components: renderCurrentComponents(false)
        });
        return;
      }

      if (!interaction.isButton()) return;

      if (interaction.customId === 'craft_close') {
        state.closed = true;
        collector.stop('closed');
        await interaction.update({
          components: renderCurrentComponents(true)
        });
        return;
      }

      if (interaction.customId === 'craft_back') {
        state.view = 'dashboard';
        state.selectedKey = null;
        await interaction.update({
          embeds: [buildDashboardEmbed(author, state.userData, invoked, state.evalMap)],
          components: renderCurrentComponents(false)
        });
        return;
      }

      const recipeKey = state.selectedKey;
      const recipe = recipes[recipeKey];
      if (!recipe) return;

      if (activeRequests.has(author.id)) {
        return interaction.reply({
          content: '⏳ Transaksi crafting lain masih diproses, tunggu sebentar.',
          flags: MessageFlags.Ephemeral
        }).catch(() => {});
      }

      await interaction.deferUpdate();
      activeRequests.add(author.id);

      try {
        if (interaction.customId === 'craft_do' || interaction.customId === 'craft_buy_and_craft') {
          const allowBuy = interaction.customId === 'craft_buy_and_craft';
          const outcome = await executeCraft(author.id, author.username, recipe, allowBuy);

          state.userData = outcome.freshUser;
          state.evalMap = buildEvalMap(outcome.freshUser);

          if (!outcome.ok) {
            await interaction.editReply({
              embeds: [buildDetailEmbed(author, recipeKey, recipe, state.evalMap[recipeKey], invoked)],
              components: renderCurrentComponents(false)
            });
            await interaction.followUp({
              content: failureMessage(outcome.reason, recipe, outcome.evalResult),
              flags: MessageFlags.Ephemeral
            }).catch(() => {});
            return;
          }

          const successEmbed = buildCraftSuccessEmbed(author, recipe, outcome);
          if (state.hasDashboard) {
            state.view = 'dashboard';
            state.selectedKey = null;
            await interaction.editReply({
              embeds: [successEmbed],
              components: [buildSelectRow(state.evalMap, null, false), buildDashboardButtons(false)]
            });
          } else {
            state.closed = true;
            collector.stop('crafted');
            await interaction.editReply({
              embeds: [successEmbed],
              components: []
            });
          }
          return;
        }

        if (interaction.customId === 'craft_buy_only') {
          const outcome = await executeBuyOnly(author.id, author.username, recipe);

          state.userData = outcome.freshUser;
          state.evalMap = buildEvalMap(outcome.freshUser);

          if (!outcome.ok) {
            await interaction.editReply({
              embeds: [buildDetailEmbed(author, recipeKey, recipe, state.evalMap[recipeKey], invoked)],
              components: renderCurrentComponents(false)
            });
            await interaction.followUp({
              content: failureMessage(outcome.reason, recipe, outcome.evalResult),
              flags: MessageFlags.Ephemeral
            }).catch(() => {});
            return;
          }

          await interaction.editReply({
            embeds: [buildBuySuccessEmbed(author, recipe, recipeKey, outcome, invoked)],
            components: renderCurrentComponents(false)
          });
        }
      } finally {
        activeRequests.delete(author.id);
      }
    } catch (err) {
      console.error('[CRAFT INTERACTION ERROR]', err);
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
    if (reason === 'crafted' || state.closed) return;
    state.closed = true;
    try {
      await replyMsg.edit({
        components: renderCurrentComponents(true)
      });
    } catch (err) {
      if (err?.code !== 10008) {
        console.error('[CRAFT END ERROR]', err.message);
      }
    }
  });
}

export default {
  prefix: 'craft',
  category: 'rpg',
  aliases: ['blacksmith', 'crafting'],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!craft';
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
        const replyMsg = await message.reply({
          embeds: [buildDashboardEmbed(author, userData, invoked, evalMap)],
          components: [buildSelectRow(evalMap, null, false), buildDashboardButtons(false)]
        });

        attachCollector(replyMsg, author, invoked, {
          view: 'dashboard',
          selectedKey: null,
          userData,
          hasDashboard: true
        });
        return;
      }

      // Mode 2: Shortcut langsung (!craft <nama_item>)
      const recipeKey = resolveRecipeKey(rawItem);
      if (!recipeKey) {
        const validList = Object.keys(recipes).map(k => `\`${k}\``).join(', ');
        return message.reply(
          `❌ Resep untuk **${rawItem}** tidak ditemukan.\nDaftar item: ${validList}\nKetik \`${invoked}\` untuk membuka menu Blacksmith.`
        );
      }

      const recipe = recipes[recipeKey];

      if (activeRequests.has(author.id)) {
        return message.reply('⏳ Transaksi crafting kamu masih diproses, tunggu sebentar.');
      }

      activeRequests.add(author.id);
      let userData;
      try {
        userData = await api.getUser(author.id, author.username);
        if (!userData || typeof userData !== 'object') {
          throw new Error('Data pengguna tidak valid.');
        }

        const evalResult = evaluateRecipe(userData, recipe);

        if (evalResult.alreadyOwnedActive) {
          return message.reply(failureMessage('already_owned', recipe, evalResult));
        }

        // Jika bahan cukup, langsung craft/repair tanpa klik tambahan
        if (evalResult.canCraftDirectly) {
          const isRepair = evalResult.isRepair;

          for (const [material, required] of Object.entries(recipe.materials)) {
            userData[material] = Math.max(0, Number(userData[material] ?? 0) - required);
          }
          if (!isRepair) {
            for (const [item, amount] of Object.entries(recipe.result)) {
              userData[item] = Number(userData[item] ?? 0) + amount;
            }
          }
          for (const [duraKey, duraValue] of Object.entries(recipe.durability)) {
            userData[duraKey] = duraValue;
          }

          await saveUserWithRetry(author.id, userData);

          const successEmbed = buildCraftSuccessEmbed(author, recipe, {
            freshUser: userData,
            isRepair,
            durability: evalResult.duraValue,
            spentMoney: 0,
            boughtMissing: [],
            note: ''
          });

          return message.reply({ embeds: [successEmbed] });
        }

        // Bahan kurang -> tampilkan detail + tombol Beli & Craft / Beli Bahan Saja
        const replyMsg = await message.reply({
          embeds: [buildDetailEmbed(author, recipeKey, recipe, evalResult, invoked)],
          components: [buildDetailButtons(evalResult, false, false)]
        });

        attachCollector(replyMsg, author, invoked, {
          view: 'detail',
          selectedKey: recipeKey,
          userData,
          hasDashboard: false
        });
      } finally {
        activeRequests.delete(author.id);
      }
    } catch (error) {
      console.error('[CRAFT CMD ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan saat crafting: ${error.message}`).catch(() => {});
    }
  }
};