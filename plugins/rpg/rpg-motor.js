import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ComponentType,
  MessageFlags
} from 'discord.js';
import api from '../../services/api-handler.js';

const activeRequests = new Set(); // Anti double-click / race condition per userId

const COLLECTOR_IDLE_MS = 90 * 1000;
const COLLECTOR_MAX_MS = 5 * 60 * 1000;
const MODAL_TIMEOUT_MS = 60 * 1000;

const MAX_NAME_LENGTH = 32;
const LOW_BENSIN_THRESHOLD = 10;
const LOW_DURA_THRESHOLD = 5;

const ALL_KEYWORDS = new Set(['all', 'full', 'max', 'penuh', 'semua']);

// ==================== PUSAT DATA MOTOR ====================
const MOTOR_GRADES = {
  motorGrade1: {
    name: 'MotorGrade1',
    price: 2000000,
    maxBensin: 100,
    maxDurability: 100
  },
  motorGrade2: {
    name: 'MotorGrade2',
    price: 3000000,
    maxBensin: 200,
    maxDurability: 250
  },
  motorGrade3: {
    name: 'MotorGrade3',
    price: 4000000,
    maxBensin: 300,
    maxDurability: 350
  }
};
export { MOTOR_GRADES };

const BENSIN_PRICE = 500;  // per 10 bensin
const REPAIR_PRICE = 1000; // per 10 durability
const SELL_PERCENT = 0.5;  // 50% harga beli
// ==========================================================

function toNonNegNum(value) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function fmt(value) {
  return Math.floor(Number(value ?? 0)).toLocaleString('id-ID');
}

function renderBar(current, max, width = 10) {
  const safeMax = Math.max(1, max);
  const ratio = Math.max(0, Math.min(1, current / safeMax));
  const filled = Math.round(ratio * width);
  return `\`[${'█'.repeat(filled)}${'░'.repeat(width - filled)}]\``;
}

function normalizeMotor(raw) {
  if (!raw || typeof raw !== 'object') {
    return { Bensin: 0, Durability: 0, Name: '', motorGrade: '', status: false };
  }
  return {
    Bensin: toNonNegNum(raw.Bensin),
    Durability: toNonNegNum(raw.Durability),
    Name: typeof raw.Name === 'string' ? raw.Name : '',
    motorGrade: typeof raw.motorGrade === 'string' ? raw.motorGrade : '',
    status: Boolean(raw.status)
  };
}

function getEmptyMotor() {
  return { Bensin: 0, Durability: 0, Name: '', motorGrade: '', status: false };
}

function resolveGradeKey(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return null;

  const keys = Object.keys(MOTOR_GRADES);
  const exact = keys.find(k => k.toLowerCase() === clean);
  if (exact) return exact;

  const numMatch = clean.match(/^(?:motor\s*grade|grade|g|tier)?\s*(\d+)$/);
  if (numMatch) {
    const byNum = keys.find(k => k.toLowerCase() === `motorgrade${numMatch[1]}`);
    if (byNum) return byNum;
  }
  return null;
}

function sanitizeMotorName(raw) {
  return String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function calcBlockCost(amount, pricePer10) {
  if (amount <= 0) return 0;
  return Math.ceil(amount / 10) * pricePer10;
}

function getMaxAffordable(money, maxMissing, pricePer10) {
  if (maxMissing <= 0 || money < pricePer10) return 0;
  const blocks = Math.floor(money / pricePer10);
  return Math.min(maxMissing, blocks * 10);
}

function parseAmount(raw, maxMissing) {
  const text = String(raw || '').trim().toLowerCase();
  if (!text) return { error: 'Jumlah belum diisi.' };

  if (ALL_KEYWORDS.has(text)) {
    if (maxMissing <= 0) return { error: 'already_full' };
    return { amount: maxMissing, isAll: true };
  }

  if (/^\d+$/.test(text) || /^\d{1,3}([.,]\d{3})+$/.test(text)) {
    const value = Number(text.replace(/[.,]/g, ''));
    if (!Number.isSafeInteger(value) || value <= 0) {
      return { error: 'Jumlah harus berupa angka bulat lebih dari `0`.' };
    }
    return { amount: value, isAll: false };
  }

  return {
    error: `Format jumlah \`${raw}\` tidak valid. Gunakan angka bulat positif (mis: \`20\`) atau \`full\`.`
  };
}

function getMaintenanceState(userData) {
  const motor = normalizeMotor(userData?.motor);
  const money = toNonNegNum(userData?.money);
  const grade = motor.status && motor.motorGrade ? MOTOR_GRADES[motor.motorGrade] || null : null;

  if (!motor.status) {
    return { state: 'none', motor, grade: null, money };
  }
  if (!grade) {
    return { state: 'invalid', motor, grade: null, money };
  }

  const missingBensin = Math.max(0, grade.maxBensin - motor.Bensin);
  const missingDura = Math.max(0, grade.maxDurability - motor.Durability);
  const fullBensinCost = calcBlockCost(missingBensin, BENSIN_PRICE);
  const fullDuraCost = calcBlockCost(missingDura, REPAIR_PRICE);
  const maxAffBensin = getMaxAffordable(money, missingBensin, BENSIN_PRICE);
  const maxAffDura = getMaxAffordable(money, missingDura, REPAIR_PRICE);
  const sellPrice = Math.floor(grade.price * SELL_PERCENT);

  return {
    state: 'valid',
    motor,
    grade,
    money,
    missingBensin,
    missingDura,
    fullBensinCost,
    fullDuraCost,
    maxAffBensin,
    maxAffDura,
    canAffordFullBensin: missingBensin > 0 && money >= fullBensinCost,
    canAffordFullDura: missingDura > 0 && money >= fullDuraCost,
    sellPrice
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

function buildGarageEmbed(author, info, invoked, notice = '') {
  const { motor, grade, money, missingBensin, missingDura, fullBensinCost, fullDuraCost, sellPrice } = info;
  const warnings = [];
  if (motor.Bensin < LOW_BENSIN_THRESHOLD) {
    warnings.push(`⚠️ Bensin menipis (\`< ${LOW_BENSIN_THRESHOLD}\`) — segera isi sebelum narik/kurir.`);
  }
  if (motor.Durability < LOW_DURA_THRESHOLD) {
    warnings.push(`⚠️ Durability rendah (\`< ${LOW_DURA_THRESHOLD}\`) — segera repair sebelum rusak.`);
  }

  let color = 0x2ecc71;
  if (motor.Bensin < LOW_BENSIN_THRESHOLD || motor.Durability < LOW_DURA_THRESHOLD) {
    color = 0xe67e22;
  } else if (missingBensin > 0 || missingDura > 0) {
    color = 0x3498db;
  }

  const descLines = [
    `🏷️ **Nama Motor:** **${motor.Name || '*Belum diberi nama*'}**`,
    `⚙️ **Model:** **${grade.name}** (\`${motor.motorGrade}\`) • **Status:** 🟢 Aktif`
  ];
  if (notice) descLines.push(`\n${notice}`);
  if (warnings.length > 0) descLines.push(`\n${warnings.join('\n')}`);

  const bensinText =
    `${renderBar(motor.Bensin, grade.maxBensin)} \`${fmt(motor.Bensin)}/${fmt(grade.maxBensin)}\`\n` +
    (missingBensin > 0
      ? `└ Isi penuh (+\`${fmt(missingBensin)}\`): **Rp${fmt(fullBensinCost)}**`
      : '└ ✅ *Tangki penuh*');

  const duraText =
    `${renderBar(motor.Durability, grade.maxDurability)} \`${fmt(motor.Durability)}/${fmt(grade.maxDurability)}\`\n` +
    (missingDura > 0
      ? `└ Repair penuh (+\`${fmt(missingDura)}\`): **Rp${fmt(fullDuraCost)}**`
      : '└ ✅ *Kondisi prima*');

  return new EmbedBuilder()
    .setColor(color)
    .setAuthor({
      name: `Garasi Motor • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setDescription(descLines.join('\n'))
    .addFields(
      { name: '⛽ Bensin', value: bensinText, inline: true },
      { name: '🔧 Durability', value: duraText, inline: true },
      {
        name: '💰 Finansial',
        value: `Saldo: **Rp${fmt(money)}** • Nilai jual (${Math.round(SELL_PERCENT * 100)}%): **Rp${fmt(sellPrice)}**`,
        inline: false
      }
    )
    .setFooter({
      text: `Tarif: Bensin Rp${fmt(BENSIN_PRICE)}/10 • Repair Rp${fmt(REPAIR_PRICE)}/10 • Shortcut: ${invoked} bensin full`
    });
}

function buildInvalidMotorEmbed(author, motor) {
  return new EmbedBuilder()
    .setColor(0xe74c3c)
    .setAuthor({
      name: `Garasi Motor • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('⚠️ Data Motor Tidak Valid')
    .setDescription(
      `Grade motor yang tersimpan (\`${motor.motorGrade || 'kosong'}\`) tidak dikenali di katalog.\n` +
      `Silakan **reset / hapus data motor lama** di bawah agar kamu bisa membeli motor baru tanpa error.`
    )
    .setFooter({ text: 'Reset motor tidak memotong saldo dan akan mengosongkan slot motor.' });
}

function buildShowroomEmbed(author, info, invoked, notice = '') {
  const descLines = [
    `💰 **Money Kamu:** \`Rp${fmt(info.money)}\``,
    info.state === 'valid'
      ? `🏍️ Kamu sudah memiliki **${info.grade.name}** aktif — jual dulu sebelum membeli yang baru.`
      : info.state === 'invalid'
        ? '⚠️ Data motor lamamu tidak valid — reset dulu lewat tombol **Kembali ke Garasi** / `!motor sell`.'
        : `Pilih motor lewat tombol di bawah atau ketik \`${invoked} buy <grade>\` (bisa pakai \`1\`, \`2\`, \`3\`).`
  ];
  if (notice) descLines.push(`\n${notice}`);

  const lines = Object.entries(MOTOR_GRADES).map(([key, g], idx) => {
    const canBuy = info.money >= g.price;
    const status = info.state !== 'none'
      ? '🔒 *Slot penuh*'
      : canBuy
        ? '✅ *Bisa dibeli*'
        : `❌ *Kurang Rp${fmt(g.price - info.money)}*`;
    return (
      `${idx + 1}. **${g.name}** (\`${key}\`) — ${status}\n` +
      `└ 💵 Harga: **Rp${fmt(g.price)}** • ⛽ Maks. \`${fmt(g.maxBensin)}\` • 🔧 Maks. \`${fmt(g.maxDurability)}\``
    );
  });

  return new EmbedBuilder()
    .setColor(0x0099ff)
    .setAuthor({
      name: `Showroom Motor • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🏍️ Daftar Grade Motor')
    .setDescription(descLines.join('\n') + '\n\n' + lines.join('\n\n'))
    .setFooter({
      text: `Bensin Rp${fmt(BENSIN_PRICE)}/10 • Repair Rp${fmt(REPAIR_PRICE)}/10 • Jual kembali ${Math.round(SELL_PERCENT * 100)}% harga beli`
    });
}

function buildConfirmBuyEmbed(author, gradeKey, info) {
  const grade = MOTOR_GRADES[gradeKey];
  const remaining = Math.max(0, info.money - grade.price);
  return new EmbedBuilder()
    .setColor(0xf39c12)
    .setAuthor({
      name: `Konfirmasi Pembelian • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(`🏍️ Beli ${grade.name}?`)
    .setDescription(
      `• **Model:** ${grade.name} (\`${gradeKey}\`)\n` +
      `• **Harga:** **Rp${fmt(grade.price)}**\n` +
      `• **Bensin / Durability Awal:** \`${fmt(grade.maxBensin)}\` / \`${fmt(grade.maxDurability)}\`\n` +
      `• **Saldo:** \`Rp${fmt(info.money)}\` → **\`Rp${fmt(remaining)}\`**`
    )
    .setFooter({ text: 'Motor akan langsung aktif setelah pembelian.' });
}

function buildConfirmSellEmbed(author, info) {
  if (info.state === 'invalid') {
    return new EmbedBuilder()
      .setColor(0xe74c3c)
      .setAuthor({
        name: `Reset Motor • ${author.username}`,
        iconURL: author.displayAvatarURL()
      })
      .setTitle('⚠️ Hapus Data Motor Tidak Valid?')
      .setDescription(
        `Grade \`${info.motor.motorGrade || 'kosong'}\` tidak ditemukan di daftar.\n` +
        `Mengonfirmasi akan mengosongkan slot motor (**Rp0**) agar kamu bisa membeli motor baru.`
      );
  }

  return new EmbedBuilder()
    .setColor(0xe67e22)
    .setAuthor({
      name: `Konfirmasi Penjualan • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(`💸 Jual ${info.grade.name}?`)
    .setDescription(
      `• **Motor:** **${info.motor.Name || info.grade.name}** (${info.grade.name})\n` +
      `• **Bensin / Durability:** \`${fmt(info.motor.Bensin)}/${fmt(info.grade.maxBensin)}\` • \`${fmt(info.motor.Durability)}/${fmt(info.grade.maxDurability)}\`\n` +
      `• **Uang Diterima (${Math.round(SELL_PERCENT * 100)}%):** **Rp${fmt(info.sellPrice)}**\n` +
      `• **Saldo:** \`Rp${fmt(info.money)}\` → **\`Rp${fmt(info.money + info.sellPrice)}\`**`
    )
    .setFooter({ text: 'Tindakan ini tidak dapat dibatalkan setelah dikonfirmasi.' });
}

function buildBuySuccessEmbed(author, gradeKey, grade, remainingMoney, invoked) {
  return new EmbedBuilder()
    .setColor(0x2ecc71)
    .setAuthor({
      name: `Showroom Motor • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(`✅ Berhasil Membeli ${grade.name}!`)
    .setDescription(
      `Motor **${grade.name}** (\`${gradeKey}\`) otomatis aktif dengan kondisi penuh.\n\n` +
      `⛽ **Bensin:** \`${fmt(grade.maxBensin)}/${fmt(grade.maxBensin)}\` • 🔧 **Durability:** \`${fmt(grade.maxDurability)}/${fmt(grade.maxDurability)}\`\n` +
      `💸 **Harga:** Rp${fmt(grade.price)} • 💰 **Sisa Money:** **Rp${fmt(remainingMoney)}**\n\n` +
      `**Perintah Cepat:**\n` +
      `• \`${invoked} name <nama>\` — beri nama motormu\n` +
      `• \`${invoked} bensin <jumlah|full>\` — isi bensin\n` +
      `• \`${invoked} repair <jumlah|full>\` — perbaiki durability\n` +
      `• \`${invoked}\` — buka garasi • \`${invoked} sell\` — jual motor`
    );
}

function buildSellSuccessEmbed(author, gradeName, motorName, sellPrice, newMoney, wasInvalid = false) {
  if (wasInvalid) {
    return new EmbedBuilder()
      .setColor(0x2ecc71)
      .setTitle('✅ Data Motor Lama Direset')
      .setDescription('Slot motor sekarang kosong. Kamu sudah bisa membeli motor baru di `!motor`.');
  }

  const label = motorName ? `${motorName} (${gradeName})` : gradeName;
  return new EmbedBuilder()
    .setColor(0x2ecc71)
    .setAuthor({
      name: `Garasi Motor • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('✅ Motor Berhasil Dijual!')
    .setDescription(
      `Kamu menjual **${label}** seharga **Rp${fmt(sellPrice)}**.\n` +
      `💰 **Total Money Sekarang:** **Rp${fmt(newMoney)}**\n\n` +
      'Sekarang kamu bisa membeli motor baru di `!motor`.'
    );
}

function buildMaintenanceSuccessEmbed(author, type, outcome) {
  const isFuel = type === 'bensin';
  const emoji = isFuel ? '⛽' : '🔧';
  const label = isFuel ? 'Bensin' : 'Durability';
  const title = isFuel ? 'Pengisian Bensin Berhasil!' : 'Perbaikan Motor Berhasil!';

  return new EmbedBuilder()
    .setColor(0x2ecc71)
    .setAuthor({
      name: `Garasi Motor • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(`${emoji} ${title}`)
    .setDescription(
      `${emoji} **${label}:** \`${fmt(outcome.before)}\` → **\`${fmt(outcome.after)}/${fmt(outcome.max)}\`** (+\`${fmt(outcome.amount)}\`)\n` +
      `${renderBar(outcome.after, outcome.max)}\n\n` +
      `💸 **Biaya:** Rp${fmt(outcome.cost)} *(tarif per kelipatan 10)*\n` +
      `💰 **Money:** \`Rp${fmt(outcome.moneyBefore)}\` → **\`Rp${fmt(outcome.moneyAfter)}\`**`
    );
}

function buildHelpEmbed(author, invoked) {
  return new EmbedBuilder()
    .setColor(0x0099ff)
    .setAuthor({
      name: `Panduan Motor • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🏍️ Fitur & Perintah Motor')
    .setDescription(
      `• \`${invoked}\` / \`${invoked} info\` — buka garasi / showroom interaktif\n` +
      `• \`${invoked} buy <grade>\` — beli motor *(bisa pakai \`1\`, \`2\`, \`3\`)*\n` +
      `• \`${invoked} name <nama>\` — beri nama motor *(maks. ${MAX_NAME_LENGTH} karakter)*\n` +
      `• \`${invoked} bensin <jumlah|full>\` — isi bensin *(Rp${fmt(BENSIN_PRICE)} per 10)*\n` +
      `• \`${invoked} repair <jumlah|full>\` — repair durability *(Rp${fmt(REPAIR_PRICE)} per 10)*\n` +
      `• \`${invoked} sell\` — jual motor (${Math.round(SELL_PERCENT * 100)}% harga beli, dengan konfirmasi)\n` +
      `• \`${invoked} showroom\` — lihat perbandingan semua grade motor`
    )
    .setFooter({ text: 'Setiap pemain hanya bisa memiliki 1 motor aktif. Jual motor lama sebelum membeli yang baru.' });
}

function buildGarageButtons(info, disabled = false) {
  if (info.state === 'invalid') {
    return [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('motor_sell_ask')
          .setLabel('Reset Motor Rusak')
          .setEmoji('🗑️')
          .setStyle(ButtonStyle.Danger)
          .setDisabled(disabled),
        new ButtonBuilder()
          .setCustomId('motor_showroom')
          .setLabel('Showroom')
          .setEmoji('🏪')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(disabled),
        new ButtonBuilder()
          .setCustomId('motor_close')
          .setLabel('Tutup')
          .setEmoji('✖️')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(disabled)
      )
    ];
  }

  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('motor_bensin_full')
        .setLabel('Isi Penuh')
        .setEmoji('⛽')
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled || !info.canAffordFullBensin),
      new ButtonBuilder()
        .setCustomId('motor_repair_full')
        .setLabel('Repair Penuh')
        .setEmoji('🔧')
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled || !info.canAffordFullDura),
      new ButtonBuilder()
        .setCustomId('motor_bensin_custom')
        .setLabel('Bensin Lain')
        .setEmoji('🛢️')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(disabled || info.maxAffBensin < 1),
      new ButtonBuilder()
        .setCustomId('motor_repair_custom')
        .setLabel('Repair Lain')
        .setEmoji('🩹')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(disabled || info.maxAffDura < 1)
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('motor_rename')
        .setLabel('Ubah Nama')
        .setEmoji('✏️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId('motor_showroom')
        .setLabel('Showroom')
        .setEmoji('🏪')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId('motor_sell_ask')
        .setLabel('Jual Motor')
        .setEmoji('💸')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId('motor_close')
        .setLabel('Tutup')
        .setEmoji('✖️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    )
  ];
}

function buildShowroomButtons(info, disabled = false) {
  const buyRow = new ActionRowBuilder().addComponents(
    Object.entries(MOTOR_GRADES).map(([key, g], idx) =>
      new ButtonBuilder()
        .setCustomId(`motor_buy_ask_${key}`)
        .setLabel(`Beli Grade ${idx + 1}`)
        .setEmoji('🏍️')
        .setStyle(info.state === 'none' && info.money >= g.price ? ButtonStyle.Success : ButtonStyle.Secondary)
        .setDisabled(disabled || info.state !== 'none' || info.money < g.price)
    )
  );

  const navRow = new ActionRowBuilder();
  if (info.state !== 'none') {
    navRow.addComponents(
      new ButtonBuilder()
        .setCustomId('motor_garage')
        .setLabel('Kembali ke Garasi')
        .setEmoji('↩️')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(disabled)
    );
  }
  navRow.addComponents(
    new ButtonBuilder()
      .setCustomId('motor_close')
      .setLabel('Tutup')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );

  return [buyRow, navRow];
}

function buildConfirmBuyButtons(disabled = false) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('motor_buy_confirm')
        .setLabel('Ya, Beli Sekarang')
        .setEmoji('✅')
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId('motor_showroom')
        .setLabel('Batal')
        .setEmoji('↩️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    )
  ];
}

function buildConfirmSellButtons(hasGarage, isInvalid, disabled = false) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('motor_sell_confirm')
        .setLabel(isInvalid ? 'Ya, Reset Motor' : 'Ya, Jual Motor')
        .setEmoji(isInvalid ? '🗑️' : '💸')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(hasGarage ? 'motor_garage' : 'motor_close')
        .setLabel('Batal')
        .setEmoji('↩️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    )
  ];
}

function buildPartialButtons(type, maxAff, disabled = false) {
  const row = new ActionRowBuilder();
  if (maxAff >= 1) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(type === 'bensin' ? 'motor_partial_bensin' : 'motor_partial_repair')
        .setLabel(type === 'bensin' ? `Isi Semampunya (+${fmt(maxAff)})` : `Repair Semampunya (+${fmt(maxAff)})`)
        .setEmoji(type === 'bensin' ? '⛽' : '🔧')
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled)
    );
  }
  row.addComponents(
    new ButtonBuilder()
      .setCustomId('motor_close')
      .setLabel('Tutup')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );
  return [row];
}

function buildExceedButtons(type, missing, canAffordFull, maxAff, disabled = false) {
  const row = new ActionRowBuilder();
  if (missing >= 1 && canAffordFull) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(type === 'bensin' ? 'motor_partial_bensin_full' : 'motor_partial_repair_full')
        .setLabel(type === 'bensin' ? `Isi Penuh (+${fmt(missing)})` : `Repair Penuh (+${fmt(missing)})`)
        .setEmoji(type === 'bensin' ? '⛽' : '🔧')
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled)
    );
  } else if (maxAff >= 1) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(type === 'bensin' ? 'motor_partial_bensin' : 'motor_partial_repair')
        .setLabel(type === 'bensin' ? `Isi Semampunya (+${fmt(maxAff)})` : `Repair Semampunya (+${fmt(maxAff)})`)
        .setEmoji(type === 'bensin' ? '⛽' : '🔧')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(disabled)
    );
  }
  row.addComponents(
    new ButtonBuilder()
      .setCustomId('motor_close')
      .setLabel('Tutup')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );
  return [row];
}

async function executeBuy(author, gradeKey) {
  const grade = MOTOR_GRADES[gradeKey];
  if (!grade) return { ok: false, reason: 'invalid_grade' };

  const freshUser = await api.getUser(author.id, author.username);
  if (!freshUser || typeof freshUser !== 'object') throw new Error('Data pengguna tidak valid.');

  const info = getMaintenanceState(freshUser);
  if (info.state !== 'none') {
    return { ok: false, reason: 'already_owned', freshUser, info };
  }
  if (info.money < grade.price) {
    return { ok: false, reason: 'no_money', freshUser, info, needed: grade.price };
  }

  const remainingMoney = info.money - grade.price;
  freshUser.money = remainingMoney;
  freshUser.motor = {
    Bensin: grade.maxBensin,
    Durability: grade.maxDurability,
    Name: '',
    motorGrade: gradeKey,
    status: true
  };

  await saveUserWithRetry(author.id, freshUser);
  return { ok: true, freshUser, grade, gradeKey, remainingMoney };
}

async function executeSell(author) {
  const freshUser = await api.getUser(author.id, author.username);
  if (!freshUser || typeof freshUser !== 'object') throw new Error('Data pengguna tidak valid.');

  const info = getMaintenanceState(freshUser);
  if (info.state === 'none') {
    return { ok: false, reason: 'no_motor', freshUser, info };
  }

  const wasInvalid = info.state === 'invalid';
  const gradeName = wasInvalid ? info.motor.motorGrade : info.grade.name;
  const motorName = info.motor.Name;
  const sellPrice = wasInvalid ? 0 : info.sellPrice;
  const newMoney = info.money + sellPrice;

  freshUser.money = newMoney;
  freshUser.motor = getEmptyMotor();

  await saveUserWithRetry(author.id, freshUser);
  return { ok: true, freshUser, wasInvalid, gradeName, motorName, sellPrice, newMoney };
}

async function executeRename(author, rawName) {
  const cleanName = sanitizeMotorName(rawName);
  if (!cleanName) return { ok: false, reason: 'empty_name' };
  if (cleanName.length > MAX_NAME_LENGTH) return { ok: false, reason: 'too_long' };

  const freshUser = await api.getUser(author.id, author.username);
  if (!freshUser || typeof freshUser !== 'object') throw new Error('Data pengguna tidak valid.');

  const info = getMaintenanceState(freshUser);
  if (info.state === 'none') return { ok: false, reason: 'no_motor', freshUser, info };
  if (info.state === 'invalid') return { ok: false, reason: 'invalid_motor', freshUser, info };

  freshUser.motor = { ...info.motor, Name: cleanName };
  await saveUserWithRetry(author.id, freshUser);
  return { ok: true, freshUser, name: cleanName };
}

async function executeMaintenance(author, type, requestedAmount, mode = 'exact') {
  const isFuel = type === 'bensin';
  const pricePer10 = isFuel ? BENSIN_PRICE : REPAIR_PRICE;

  const freshUser = await api.getUser(author.id, author.username);
  if (!freshUser || typeof freshUser !== 'object') throw new Error('Data pengguna tidak valid.');

  const info = getMaintenanceState(freshUser);
  if (info.state === 'none') return { ok: false, reason: 'no_motor', freshUser, info };
  if (info.state === 'invalid') return { ok: false, reason: 'invalid_motor', freshUser, info };

  const before = isFuel ? info.motor.Bensin : info.motor.Durability;
  const max = isFuel ? info.grade.maxBensin : info.grade.maxDurability;
  const missing = isFuel ? info.missingBensin : info.missingDura;
  const maxAff = isFuel ? info.maxAffBensin : info.maxAffDura;

  if (missing <= 0) {
    return { ok: false, reason: 'already_full', freshUser, info, max };
  }

  let amount = requestedAmount;
  if (mode === 'full') amount = missing;
  else if (mode === 'affordable') amount = maxAff;

  if (amount <= 0) {
    return {
      ok: false,
      reason: 'no_money',
      freshUser,
      info,
      requested: Math.max(1, requestedAmount || missing),
      needed: calcBlockCost(Math.max(1, requestedAmount || missing), pricePer10),
      maxAff,
      missing
    };
  }

  if (amount > missing) {
    return {
      ok: false,
      reason: 'exceed_max',
      freshUser,
      info,
      requested: amount,
      missing,
      maxAff,
      canAffordFull: info.money >= calcBlockCost(missing, pricePer10)
    };
  }

  const cost = calcBlockCost(amount, pricePer10);
  if (info.money < cost) {
    return {
      ok: false,
      reason: 'no_money',
      freshUser,
      info,
      requested: amount,
      needed: cost,
      maxAff,
      missing
    };
  }

  const after = before + amount;
  const moneyAfter = info.money - cost;

  freshUser.money = moneyAfter;
  freshUser.motor = {
    ...info.motor,
    ...(isFuel ? { Bensin: after } : { Durability: after })
  };

  await saveUserWithRetry(author.id, freshUser);
  return {
    ok: true,
    freshUser,
    amount,
    cost,
    before,
    after,
    max,
    moneyBefore: info.money,
    moneyAfter
  };
}

function attachCollector(replyMsg, author, invoked, initialState) {
  const state = {
    view: initialState.view, // 'garage' | 'showroom' | 'confirm_buy' | 'confirm_sell' | 'partial' | 'exceed'
    userData: initialState.userData,
    selectedGrade: initialState.selectedGrade || null,
    hasGarage: Boolean(initialState.hasGarage),
    actionType: initialState.actionType || null, // 'bensin' | 'repair'
    targetAmount: initialState.targetAmount || 0,
    maxAff: initialState.maxAff || 0,
    missing: initialState.missing || 0,
    canAffordFull: Boolean(initialState.canAffordFull),
    activeModalId: null,
    busy: false,
    closed: false
  };

  const renderCurrent = (disabled = false, notice = '') => {
    const info = getMaintenanceState(state.userData);

    if (state.view === 'partial') {
      return { components: buildPartialButtons(state.actionType, state.maxAff, disabled) };
    }
    if (state.view === 'exceed') {
      return { components: buildExceedButtons(state.actionType, state.missing, state.canAffordFull, state.maxAff, disabled) };
    }
    if (state.view === 'confirm_buy' && state.selectedGrade) {
      return {
        embeds: [buildConfirmBuyEmbed(author, state.selectedGrade, info)],
        components: buildConfirmBuyButtons(disabled)
      };
    }
    if (state.view === 'confirm_sell') {
      return {
        embeds: [buildConfirmSellEmbed(author, info)],
        components: buildConfirmSellButtons(state.hasGarage, info.state === 'invalid', disabled)
      };
    }
    if (state.view === 'showroom') {
      return {
        embeds: [buildShowroomEmbed(author, info, invoked, notice)],
        components: buildShowroomButtons(info, disabled)
      };
    }
    if (info.state === 'invalid') {
      return {
        embeds: [buildInvalidMotorEmbed(author, info.motor)],
        components: buildGarageButtons(info, disabled)
      };
    }
    if (info.state === 'none') {
      return {
        embeds: [buildShowroomEmbed(author, info, invoked, notice)],
        components: buildShowroomButtons(info, disabled)
      };
    }
    return {
      embeds: [buildGarageEmbed(author, info, invoked, notice)],
      components: buildGarageButtons(info, disabled)
    };
  };

  const collector = replyMsg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    idle: COLLECTOR_IDLE_MS,
    time: COLLECTOR_MAX_MS
  });

  const handleMaintenanceAction = async (interaction, type, amount, mode, closeAfter = false) => {
    if (activeRequests.has(author.id)) {
      return interaction.reply({
        content: '⏳ Aksi sebelumnya masih diproses, tunggu sebentar.',
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }

    activeRequests.add(author.id);
    try {
      const outcome = await executeMaintenance(author, type, amount, mode);
      if (outcome.freshUser) state.userData = outcome.freshUser;

      if (!outcome.ok) {
        const label = type === 'bensin' ? 'bensin' : 'durability';
        let errText = '❌ Aksi tidak dapat diproses.';
        if (outcome.reason === 'no_motor') errText = '❌ Kamu belum punya motor aktif.';
        else if (outcome.reason === 'invalid_motor') errText = '❌ Data motor tidak valid — silakan reset terlebih dahulu.';
        else if (outcome.reason === 'already_full') errText = `✅ ${type === 'bensin' ? 'Bensin' : 'Durability'} sudah penuh (\`${fmt(outcome.max)}/${fmt(outcome.max)}\`).`;
        else if (outcome.reason === 'exceed_max') errText = `⚠️ Jumlah terlalu banyak! Maksimal ${label} yang bisa ditambah: \`${fmt(outcome.missing)}\`.`;
        else if (outcome.reason === 'no_money') errText = `💰 Uangmu tidak cukup! Butuh **Rp${fmt(outcome.needed)}** (saldo: \`Rp${fmt(outcome.info.money)}\`).`;

        if (closeAfter) {
          state.closed = true;
          collector.stop('done');
          await interaction.editReply({ content: errText, embeds: [], components: [] });
          return;
        }

        const rendered = renderCurrent(false);
        await interaction.editReply({ embeds: rendered.embeds, components: rendered.components });
        await interaction.followUp({ content: errText, flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }

      const successEmbed = buildMaintenanceSuccessEmbed(author, type, outcome);
      if (closeAfter) {
        state.closed = true;
        collector.stop('done');
        await interaction.editReply({ content: null, embeds: [successEmbed], components: [] });
        return;
      }

      state.view = 'garage';
      const freshInfo = getMaintenanceState(state.userData);
      await interaction.editReply({
        content: null,
        embeds: [successEmbed],
        components: buildGarageButtons(freshInfo, false)
      });
    } finally {
      activeRequests.delete(author.id);
    }
  };

  collector.on('collect', async (interaction) => {
    if (interaction.user.id !== author.id) {
      return interaction.reply({
        content: 'Menu motor ini milik pemain lain!',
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

    // Modal harus dipanggil sebelum deferUpdate() dan tidak boleh menahan state.busy
    if (cid === 'motor_rename' || cid === 'motor_bensin_custom' || cid === 'motor_repair_custom') {
      const info = getMaintenanceState(state.userData);
      if (info.state !== 'valid') {
        return interaction.reply({ content: '❌ Motor tidak aktif atau tidak valid.', flags: MessageFlags.Ephemeral }).catch(() => {});
      }

      const modalId = `motor_modal_${cid}_${replyMsg.id}_${Date.now()}`;
      state.activeModalId = modalId;

      let modal;
      if (cid === 'motor_rename') {
        modal = new ModalBuilder()
          .setCustomId(modalId)
          .setTitle('Ubah Nama Motor')
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('motor_input')
                .setLabel(`Nama baru (maks. ${MAX_NAME_LENGTH} karakter)`)
                .setPlaceholder('Contoh: Ninja Merah')
                .setValue((info.motor.Name || '').slice(0, MAX_NAME_LENGTH))
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setMaxLength(MAX_NAME_LENGTH)
            )
          );
      } else {
        const isFuel = cid === 'motor_bensin_custom';
        const missing = isFuel ? info.missingBensin : info.missingDura;
        const maxAff = isFuel ? info.maxAffBensin : info.maxAffDura;
        modal = new ModalBuilder()
          .setCustomId(modalId)
          .setTitle(isFuel ? 'Isi Bensin Motor' : 'Repair Durability Motor')
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('motor_input')
                .setLabel(`Maks: ${fmt(missing)} | Terjangkau: ${fmt(maxAff)}`.slice(0, 45))
                .setPlaceholder('Masukkan angka (mis: 20) atau ketik full')
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setMaxLength(16)
            )
          );
      }

      try {
        await interaction.showModal(modal);
      } catch (err) {
        console.error('[MOTOR MODAL OPEN ERROR]', err);
        return;
      }

      const submitted = await interaction.awaitModalSubmit({
        time: MODAL_TIMEOUT_MS,
        filter: i => i.customId === modalId && i.user.id === author.id
      }).catch(() => null);

      if (!submitted || state.activeModalId !== modalId) return;
      if (state.closed) {
        await submitted.reply({
          content: 'Sesi garasi sudah berakhir. Buka lagi dengan `!motor`.',
          flags: MessageFlags.Ephemeral
        }).catch(() => {});
        return;
      }

      const rawVal = submitted.fields.getTextInputValue('motor_input');

      if (cid === 'motor_rename') {
        const clean = sanitizeMotorName(rawVal);
        if (!clean || clean.length > MAX_NAME_LENGTH) {
          await submitted.reply({
            content: `⚠️ Nama motor tidak boleh kosong dan maksimal ${MAX_NAME_LENGTH} karakter.`,
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
          return;
        }

        state.busy = true;
        try {
          await submitted.deferUpdate();
          activeRequests.add(author.id);
          try {
            const outcome = await executeRename(author, clean);
            if (!outcome.ok) {
              await submitted.followUp({ content: '❌ Gagal mengubah nama motor.', flags: MessageFlags.Ephemeral }).catch(() => {});
              return;
            }
            state.userData = outcome.freshUser;
            state.view = 'garage';
            const rendered = renderCurrent(false, `✅ Nama motor berhasil diubah menjadi **${outcome.name}**!`);
            await submitted.editReply(rendered);
          } finally {
            activeRequests.delete(author.id);
          }
        } catch (err) {
          console.error('[MOTOR RENAME MODAL ERROR]', err);
        } finally {
          state.busy = false;
        }
        return;
      }

      const type = cid === 'motor_bensin_custom' ? 'bensin' : 'repair';
      const missing = type === 'bensin' ? info.missingBensin : info.missingDura;
      const parsed = parseAmount(rawVal, missing);
      if (parsed.error) {
        const msg = parsed.error === 'already_full'
          ? `✅ ${type === 'bensin' ? 'Bensin' : 'Durability'} sudah penuh.`
          : `⚠️ ${parsed.error}`;
        await submitted.reply({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }

      state.busy = true;
      try {
        await submitted.deferUpdate();
        await handleMaintenanceAction(submitted, type, parsed.amount, parsed.isAll ? 'full' : 'exact', false);
      } catch (err) {
        console.error('[MOTOR MAINT MODAL ERROR]', err);
      } finally {
        state.busy = false;
      }
      return;
    }

    state.busy = true;
    try {
      if (cid === 'motor_close') {
        state.closed = true;
        state.activeModalId = null;
        collector.stop('closed');
        await interaction.update({ components: renderCurrent(true).components });
        return;
      }

      if (cid === 'motor_showroom') {
        state.activeModalId = null;
        state.selectedGrade = null;
        state.view = 'showroom';
        await interaction.update(renderCurrent(false));
        return;
      }

      if (cid === 'motor_garage') {
        state.activeModalId = null;
        state.selectedGrade = null;
        state.view = 'garage';
        await interaction.update(renderCurrent(false));
        return;
      }

      if (cid.startsWith('motor_buy_ask_')) {
        const gradeKey = cid.replace('motor_buy_ask_', '');
        if (!MOTOR_GRADES[gradeKey]) return;
        state.selectedGrade = gradeKey;
        state.view = 'confirm_buy';
        await interaction.update(renderCurrent(false));
        return;
      }

      if (cid === 'motor_buy_confirm' && state.selectedGrade) {
        if (activeRequests.has(author.id)) {
          return interaction.reply({ content: '⏳ Aksi sebelumnya masih diproses.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        await interaction.deferUpdate();
        activeRequests.add(author.id);
        try {
          const outcome = await executeBuy(author, state.selectedGrade);
          if (outcome.freshUser) state.userData = outcome.freshUser;

          if (!outcome.ok) {
            state.view = 'showroom';
            const notice = outcome.reason === 'already_owned'
              ? '⚠️ Kamu sudah memiliki motor aktif!'
              : `💰 Uangmu tidak cukup! Butuh **Rp${fmt(outcome.needed)}**.`;
            await interaction.editReply(renderCurrent(false, notice));
            return;
          }

          state.selectedGrade = null;
          state.view = 'garage';
          state.hasGarage = true;
          const freshInfo = getMaintenanceState(state.userData);
          await interaction.editReply({
            embeds: [buildBuySuccessEmbed(author, outcome.gradeKey, outcome.grade, outcome.remainingMoney, invoked)],
            components: buildGarageButtons(freshInfo, false)
          });
        } finally {
          activeRequests.delete(author.id);
        }
        return;
      }

      if (cid === 'motor_sell_ask') {
        state.view = 'confirm_sell';
        await interaction.update(renderCurrent(false));
        return;
      }

      if (cid === 'motor_sell_confirm') {
        if (activeRequests.has(author.id)) {
          return interaction.reply({ content: '⏳ Aksi sebelumnya masih diproses.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        await interaction.deferUpdate();
        activeRequests.add(author.id);
        try {
          const outcome = await executeSell(author);
          if (outcome.freshUser) state.userData = outcome.freshUser;

          if (!outcome.ok) {
            state.closed = true;
            collector.stop('done');
            await interaction.editReply({
              content: '❌ Kamu tidak punya motor yang bisa dijual.',
              embeds: [],
              components: []
            });
            return;
          }

          state.hasGarage = false;
          state.view = 'showroom';
          const freshInfo = getMaintenanceState(state.userData);
          await interaction.editReply({
            embeds: [
              buildSellSuccessEmbed(author, outcome.gradeName, outcome.motorName, outcome.sellPrice, outcome.newMoney, outcome.wasInvalid)
            ],
            components: buildShowroomButtons(freshInfo, false)
          });
        } finally {
          activeRequests.delete(author.id);
        }
        return;
      }

      if (cid === 'motor_bensin_full') {
        await interaction.deferUpdate();
        await handleMaintenanceAction(interaction, 'bensin', 0, 'full', false);
        return;
      }

      if (cid === 'motor_repair_full') {
        await interaction.deferUpdate();
        await handleMaintenanceAction(interaction, 'repair', 0, 'full', false);
        return;
      }

      if (cid === 'motor_partial_bensin' || cid === 'motor_partial_repair') {
        await interaction.deferUpdate();
        const type = cid === 'motor_partial_bensin' ? 'bensin' : 'repair';
        await handleMaintenanceAction(interaction, type, 0, 'affordable', true);
        return;
      }

      if (cid === 'motor_partial_bensin_full' || cid === 'motor_partial_repair_full') {
        await interaction.deferUpdate();
        const type = cid === 'motor_partial_bensin_full' ? 'bensin' : 'repair';
        await handleMaintenanceAction(interaction, type, 0, 'full', true);
      }
    } catch (err) {
      console.error('[MOTOR INTERACTION ERROR]', err);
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
    if (state.closed || reason === 'done' || reason === 'closed') return;
    state.closed = true;
    state.activeModalId = null;
    try {
      await replyMsg.edit({ components: renderCurrent(true).components });
    } catch (err) {
      if (err?.code !== 10008) {
        console.error('[MOTOR END ERROR]', err.message);
      }
    }
  });
}

export default {
  prefix: 'motor',
  category: 'rpg',
  aliases: [],
  MOTOR_GRADES,

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!motor';
    const author = message.author;
    const sub = args[0]?.toLowerCase();

    try {
      if (sub === 'help' || sub === 'bantuan') {
        return message.reply({ embeds: [buildHelpEmbed(author, invoked)] });
      }

      message.channel?.sendTyping?.().catch(() => {});

      const userData = await api.getUser(author.id, author.username);
      if (!userData || typeof userData !== 'object') {
        throw new Error('Data pengguna tidak valid.');
      }

      const info = getMaintenanceState(userData);

      // !motor (tanpa argumen) atau !motor info -> Garasi jika punya motor, Showroom jika belum
      if (!sub || sub === 'info' || sub === 'garasi' || sub === 'status') {
        if (sub === 'info' && info.state === 'none') {
          const replyMsg = await message.reply({
            embeds: [buildShowroomEmbed(author, info, invoked, 'ℹ️ Kamu belum punya motor. Pilih grade di bawah untuk membeli.')],
            components: buildShowroomButtons(info, false)
          });
          attachCollector(replyMsg, author, invoked, { view: 'showroom', userData, hasGarage: false });
          return;
        }

        if (info.state === 'none') {
          const replyMsg = await message.reply({
            embeds: [buildShowroomEmbed(author, info, invoked)],
            components: buildShowroomButtons(info, false)
          });
          attachCollector(replyMsg, author, invoked, { view: 'showroom', userData, hasGarage: false });
          return;
        }

        const embed = info.state === 'invalid'
          ? buildInvalidMotorEmbed(author, info.motor)
          : buildGarageEmbed(author, info, invoked);

        const replyMsg = await message.reply({
          embeds: [embed],
          components: buildGarageButtons(info, false)
        });
        attachCollector(replyMsg, author, invoked, { view: 'garage', userData, hasGarage: true });
        return;
      }

      // !motor showroom / list / shop
      if (sub === 'showroom' || sub === 'list' || sub === 'shop' || sub === 'daftar') {
        const replyMsg = await message.reply({
          embeds: [buildShowroomEmbed(author, info, invoked)],
          components: buildShowroomButtons(info, false)
        });
        attachCollector(replyMsg, author, invoked, {
          view: 'showroom',
          userData,
          hasGarage: info.state !== 'none'
        });
        return;
      }

      // !motor buy <grade>
      if (sub === 'buy' || sub === 'beli') {
        const gradeKey = resolveGradeKey(args.slice(1).join(' '));
        if (!gradeKey) {
          const replyMsg = await message.reply({
            embeds: [
              buildShowroomEmbed(
                author,
                info,
                invoked,
                `⚠️ Pilih grade yang valid (\`1\`, \`2\`, \`3\`, atau \`motorGrade1\`–\`motorGrade3\`).`
              )
            ],
            components: buildShowroomButtons(info, false)
          });
          attachCollector(replyMsg, author, invoked, {
            view: 'showroom',
            userData,
            hasGarage: info.state !== 'none'
          });
          return;
        }

        if (activeRequests.has(author.id)) {
          return message.reply('⏳ Transaksi motor kamu masih diproses, tunggu sebentar.');
        }

        activeRequests.add(author.id);
        try {
          const outcome = await executeBuy(author, gradeKey);
          if (!outcome.ok) {
            if (outcome.reason === 'already_owned') {
              return message.reply(
                `❗ Kamu sudah punya motor aktif! Jual dulu motor lamamu dengan \`${invoked} sell\` sebelum membeli yang baru.`
              );
            }
            return message.reply(
              `💸 Uangmu kurang! Harga **${MOTOR_GRADES[gradeKey].name}**: **Rp${fmt(outcome.needed)}** (saldo: \`Rp${fmt(outcome.info.money)}\`).`
            );
          }

          return message.reply({
            embeds: [buildBuySuccessEmbed(author, outcome.gradeKey, outcome.grade, outcome.remainingMoney, invoked)]
          });
        } finally {
          activeRequests.delete(author.id);
        }
      }

      // !motor sell (dengan konfirmasi tombol agar aman dari salah ketik)
      if (sub === 'sell' || sub === 'jual') {
        if (info.state === 'none') {
          return message.reply(`❌ Kamu tidak punya motor yang bisa dijual. Cek katalog di \`${invoked} showroom\`.`);
        }

        const isInvalid = info.state === 'invalid';
        const replyMsg = await message.reply({
          embeds: [buildConfirmSellEmbed(author, info)],
          components: buildConfirmSellButtons(false, isInvalid, false)
        });
        attachCollector(replyMsg, author, invoked, {
          view: 'confirm_sell',
          userData,
          hasGarage: false
        });
        return;
      }

      // !motor name <nama>
      if (sub === 'name' || sub === 'nama' || sub === 'rename') {
        if (info.state === 'none') return message.reply(`❌ Kamu belum punya motor aktif. Beli di \`${invoked}\`.`);
        if (info.state === 'invalid') return message.reply(`⚠️ Data motor tidak valid. Reset dulu dengan \`${invoked} sell\`.`);

        const rawName = args.slice(1).join(' ');
        const cleanName = sanitizeMotorName(rawName);
        if (!cleanName) {
          return message.reply(`⚠️ Masukkan nama motor. Contoh: \`${invoked} name Ninja Merah\``);
        }
        if (cleanName.length > MAX_NAME_LENGTH) {
          return message.reply(`⚠️ Nama motor terlalu panjang (maksimal **${MAX_NAME_LENGTH}** karakter).`);
        }

        if (activeRequests.has(author.id)) {
          return message.reply('⏳ Aksi motor kamu masih diproses, tunggu sebentar.');
        }

        activeRequests.add(author.id);
        try {
          const outcome = await executeRename(author, cleanName);
          if (!outcome.ok) return message.reply('❌ Gagal mengubah nama motor.');
          return message.reply(`✅ Nama motor berhasil diubah menjadi: **${outcome.name}**`);
        } finally {
          activeRequests.delete(author.id);
        }
      }

      // !motor bensin <jumlah|full> atau !motor repair <jumlah|full>
      if (sub === 'bensin' || sub === 'fuel' || sub === 'repair' || sub === 'perbaiki') {
        const type = sub === 'bensin' || sub === 'fuel' ? 'bensin' : 'repair';
        const label = type === 'bensin' ? 'Bensin' : 'Durability';
        const isFuel = type === 'bensin';

        if (info.state === 'none') return message.reply(`❌ Kamu belum punya motor aktif. Beli di \`${invoked}\`.`);
        if (info.state === 'invalid') return message.reply(`⚠️ Data motor tidak valid. Reset dulu dengan \`${invoked} sell\`.`);

        const missing = isFuel ? info.missingBensin : info.missingDura;
        const max = isFuel ? info.grade.maxBensin : info.grade.maxDurability;
        if (missing <= 0) {
          return message.reply(`✅ ${label} motor sudah penuh (\`${fmt(max)}/${fmt(max)}\`).`);
        }

        const rawAmt = args[1];
        if (!rawAmt) {
          const fullCost = isFuel ? info.fullBensinCost : info.fullDuraCost;
          const unitRate = isFuel ? BENSIN_PRICE : REPAIR_PRICE;
          return message.reply(
            `⚠️ Masukkan jumlah atau ketik \`full\`.\n` +
            `Contoh: \`${invoked} ${type} full\` (+\`${fmt(missing)}\` = **Rp${fmt(fullCost)}** • tarif Rp${fmt(unitRate)}/10)`
          );
        }

        const parsed = parseAmount(rawAmt, missing);
        if (parsed.error) {
          const msg = parsed.error === 'already_full'
            ? `✅ ${label} motor sudah penuh (\`${fmt(max)}/${fmt(max)}\`).`
            : `⚠️ ${parsed.error}`;
          return message.reply(msg);
        }

        if (activeRequests.has(author.id)) {
          return message.reply('⏳ Aksi motor kamu masih diproses, tunggu sebentar.');
        }

        activeRequests.add(author.id);
        try {
          const outcome = await executeMaintenance(author, type, parsed.amount, parsed.isAll ? 'full' : 'exact');

          if (!outcome.ok) {
            if (outcome.reason === 'already_full') {
              return message.reply(`✅ ${label} motor sudah penuh (\`${fmt(outcome.max)}/${fmt(outcome.max)}\`).`);
            }

            if (outcome.reason === 'exceed_max') {
              const fullCost = calcBlockCost(outcome.missing, isFuel ? BENSIN_PRICE : REPAIR_PRICE);
              const desc =
                `Kamu meminta **+\`${fmt(outcome.requested)}\`**, tetapi ruang ${label.toLowerCase()} tersisa hanya **\`${fmt(outcome.missing)}\`**.\n` +
                (outcome.canAffordFull
                  ? `💡 Klik tombol di bawah untuk langsung ${isFuel ? 'isi penuh' : 'repair penuh'} (**Rp${fmt(fullCost)}**).`
                  : `💰 Saldo belum cukup untuk penuh (butuh **Rp${fmt(fullCost)}**, terjangkau: **+\`${fmt(outcome.maxAff)}\`**).`);

              const replyMsg = await message.reply({
                embeds: [new EmbedBuilder().setColor(0xf39c12).setTitle(`⚠️ Jumlah ${label} Melebihi Kapasitas`).setDescription(desc)],
                components: buildExceedButtons(type, outcome.missing, outcome.canAffordFull, outcome.maxAff, false)
              });
              attachCollector(replyMsg, author, invoked, {
                view: 'exceed',
                userData: outcome.freshUser,
                actionType: type,
                missing: outcome.missing,
                canAffordFull: outcome.canAffordFull,
                maxAff: outcome.maxAff
              });
              return;
            }

            if (outcome.reason === 'no_money') {
              const affCost = calcBlockCost(outcome.maxAff, isFuel ? BENSIN_PRICE : REPAIR_PRICE);
              const desc =
                `Biaya untuk **+\`${fmt(outcome.requested)}\`** ${label.toLowerCase()}: **Rp${fmt(outcome.needed)}**\n` +
                `Saldo kamu: **Rp${fmt(outcome.info.money)}** *(kurang Rp${fmt(outcome.needed - outcome.info.money)})*.\n` +
                (outcome.maxAff >= 1
                  ? `\n💡 Uangmu cukup untuk **+\`${fmt(outcome.maxAff)}\`** (**Rp${fmt(affCost)}**).`
                  : `\n⚠️ Saldo belum cukup untuk 1 paket isi (**Rp${fmt(isFuel ? BENSIN_PRICE : REPAIR_PRICE)}** / 10 poin).`);

              const replyMsg = await message.reply({
                embeds: [new EmbedBuilder().setColor(0xe74c3c).setTitle('💰 Uang Tidak Cukup!').setDescription(desc)],
                components: buildPartialButtons(type, outcome.maxAff, false)
              });
              attachCollector(replyMsg, author, invoked, {
                view: 'partial',
                userData: outcome.freshUser,
                actionType: type,
                maxAff: outcome.maxAff
              });
              return;
            }

            return message.reply('❌ Transaksi gagal diproses.');
          }

          return message.reply({ embeds: [buildMaintenanceSuccessEmbed(author, type, outcome)] });
        } finally {
          activeRequests.delete(author.id);
        }
      }

      // Fallback bantuan
      return message.reply({ embeds: [buildHelpEmbed(author, invoked)] });
    } catch (error) {
      console.error('[MOTOR CMD ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan: ${error.message}`).catch(() => {});
    }
  }
};