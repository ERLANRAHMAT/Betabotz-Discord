import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags
} from 'discord.js';
import api from '../../services/api-handler.js';

const REFRESH_COOLDOWN_MS = 5 * 1000;
const COLLECTOR_IDLE_MS = 90 * 1000;
const COLLECTOR_MAX_MS = 5 * 60 * 1000;

const TAX_FREE_THRESHOLD = 1e9; // 1 Miliar
const PAJAK_MAX_TIER_MONTHS = 6; // > 5 bulan = Mahasultan Donatur

const TAX_TIERS = [
  { key: 'tier1', min: 1e9,  max: 1e11,     rate: 0.02, label: '> 1 M – 100 M',     fullLabel: '> 1 Miliar – 100 Miliar' },
  { key: 'tier2', min: 1e11, max: 1e12,     rate: 0.05, label: '> 100 M – 1 T',     fullLabel: '> 100 Miliar – 1 Triliun' },
  { key: 'tier3', min: 1e12, max: 1e15,     rate: 0.10, label: '> 1 T – 1 Kd',      fullLabel: '> 1 Triliun – 1 Kuadriliun' },
  { key: 'tier4', min: 1e15, max: 1e18,     rate: 0.20, label: '> 1 Kd – 1 Qi',     fullLabel: '> 1 Kuadriliun – 1 Kuintiliun' },
  { key: 'tier5', min: 1e18, max: 1e21,     rate: 0.30, label: '> 1 Qi – 1 Sx',     fullLabel: '> 1 Kuintiliun – 1 Sekstiliun' },
  { key: 'tier6', min: 1e21, max: Infinity, rate: 0.40, label: '> 1 Sx',            fullLabel: '> 1 Sekstiliun' }
];

const COMPACT_UNITS = [
  { value: 1e21, name: 'Sekstiliun', short: 'Sx' },
  { value: 1e18, name: 'Kuintiliun', short: 'Qi' },
  { value: 1e15, name: 'Kuadriliun', short: 'Kd' },
  { value: 1e12, name: 'Triliun',    short: 'T' },
  { value: 1e9,  name: 'Miliar',     short: 'M' },
  { value: 1e6,  name: 'Juta',       short: 'Jt' },
  { value: 1e3,  name: 'Ribu',       short: 'Rb' }
];

const SUFFIX_MULTIPLIERS = [
  ['sekstiliun', 1e21],
  ['kuintiliun', 1e18],
  ['kuaintiliun', 1e18],
  ['kuadriliun', 1e15],
  ['triliun', 1e12],
  ['miliar', 1e9],
  ['milyar', 1e9],
  ['juta', 1e6],
  ['ribu', 1e3],
  ['sx', 1e21],
  ['qi', 1e18],
  ['kd', 1e15],
  ['qa', 1e15],
  ['rb', 1e3],
  ['jt', 1e6],
  ['t', 1e12],
  ['m', 1e9],
  ['q', 1e15],
  ['k', 1e3]
];

const PAJAK_BADGE_TIERS = [
  { min: 1, name: 'Sultan pajak',       label: '1 bulan' },
  { min: 2, name: 'Sultan pajak 2',     label: '2 bulan' },
  { min: 3, name: 'Sultan pajak 3',     label: '3 bulan' },
  { min: 4, name: 'Sultan pajak 4',     label: '4 bulan' },
  { min: 5, name: 'Sultan Donatur',     label: '5 bulan' },
  { min: 6, name: 'Mahasultan Donatur', label: '> 5 bulan' }
];

const PAJAK_BADGE_META = {
  'Sultan pajak':       { emoji: '💸', color: 0x3498db },
  'Sultan pajak 2':     { emoji: '💵', color: 0x2ecc71 },
  'Sultan pajak 3':     { emoji: '💰', color: 0x1abc9c },
  'Sultan pajak 4':     { emoji: '💎', color: 0x9b59b6 },
  'Sultan Donatur':     { emoji: '🏅', color: 0xe67e22 },
  'Mahasultan Donatur': { emoji: '👑', color: 0xf1c40f }
};

const MENTION_REGEX = /^<@!?(\d{17,20})>$/;
const SNOWFLAKE_REGEX = /^\d{17,20}$/;

const HELP_SUBCOMMANDS = new Set(['help', 'bantuan', '-h']);
const TIER_SUBCOMMANDS = new Set(['tier', 'tarif', 'badge', 'list', 'info', 'aturan']);
const DETAIL_SUBCOMMANDS = new Set(['rincian', 'detail', 'breakdown', 'pecahan']);
const SIM_SUBCOMMANDS = new Set(['hitung', 'simulasi', 'sim', 'cek', 'kalkulator', 'calc']);

function toNonNegFloat(value) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function toNonNegInt(value) {
  return Math.floor(toNonNegFloat(value));
}

function fmtExact(value) {
  return Math.floor(toNonNegFloat(value)).toLocaleString('id-ID', {
    maximumFractionDigits: 0
  });
}

function fmtCompact(value, useShort = false) {
  const n = toNonNegFloat(value);
  if (n === 0) return '0';

  for (const unit of COMPACT_UNITS) {
    if (n >= unit.value) {
      const scaled = n / unit.value;
      const numText = scaled.toFixed(scaled >= 100 ? 1 : 2)
        .replace(/\.0+$/, '')
        .replace(/(\.\d*[1-9])0+$/, '$1')
        .replace('.', ',');
      return `${numText} ${useShort ? unit.short : unit.name}`;
    }
  }

  return fmtExact(n);
}

function fmtMoney(value) {
  const n = toNonNegFloat(value);
  const exact = fmtExact(n);
  if (n >= 1e9) {
    return `Rp ${exact} *(${fmtCompact(n)})*`;
  }
  return `Rp ${exact}`;
}

function fmtPercent(pct) {
  const n = Number(pct);
  if (!Number.isFinite(n) || n <= 0) return '0%';
  if (n < 0.01) return '<0,01%';
  return `${n.toFixed(2).replace(/\.?0+$/, '').replace('.', ',')}%`;
}

function createProgressBar(currentValue, maxValue, size = 8) {
  const safeMax = Number.isFinite(Number(maxValue)) && Number(maxValue) > 0 ? Number(maxValue) : 1;
  const safeCur = toNonNegFloat(currentValue);
  const percentage = Math.max(0, Math.min(1, safeCur / safeMax));
  const progress = Math.round(size * percentage);
  return `\`[${'█'.repeat(progress)}${'▒'.repeat(size - progress)}]\``;
}

/**
 * Menyelaraskan badge pajak dengan getPajakBadge() di backend Go.
 */
function getPajakDisplay(userData) {
  const count = toNonNegInt(userData?.pajakCount);
  const done = Boolean(userData?.pajakDone);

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
  const statusText = done ? '✅ Sudah diproses' : '⏳ Belum diproses';
  const nextTier = PAJAK_BADGE_TIERS.find(t => t.min > count) || null;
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
    color: meta?.color ?? 0x34495e
  };
}

/**
 * Replikasi persis hitungPajakProgresif(money float64) di backend Go.
 * Urutan akumulasi top-down agar hasil IEEE-754 float64 tetap selaras.
 */
function calculateProgressiveTax(rawMoney) {
  const money = toNonNegFloat(rawMoney);

  if (money <= TAX_FREE_THRESHOLD) {
    return {
      money,
      tax: 0,
      remaining: money,
      effectiveRate: 0,
      highestTier: null,
      breakdown: [],
      nextThreshold: TAX_FREE_THRESHOLD,
      neededForNext: Math.max(0, TAX_FREE_THRESHOLD - money)
    };
  }

  let cursor = money;
  let tax = 0;
  const topDown = [];

  for (let i = TAX_TIERS.length - 1; i >= 0; i--) {
    const tier = TAX_TIERS[i];
    if (cursor > tier.min) {
      const taxable = cursor - tier.min;
      const tierTax = taxable * tier.rate;
      tax += tierTax;
      topDown.push({ tier, taxable, tierTax });
      cursor = tier.min;
    }
  }

  const highestTier = topDown[0]?.tier || null;
  const breakdown = topDown.reverse();
  const remaining = Math.max(0, money - tax);
  const effectiveRate = money > 0 ? (tax / money) * 100 : 0;

  return {
    money,
    tax,
    remaining,
    effectiveRate,
    highestTier,
    breakdown,
    nextThreshold: Number.isFinite(highestTier?.max) ? highestTier.max : null,
    neededForNext: Number.isFinite(highestTier?.max) ? Math.max(0, highestTier.max - money) : 0
  };
}

/**
 * Parser nominal untuk !pajak hitung <nominal>
 */
function parseMoneyInput(rawInput) {
  const cleaned = String(rawInput || '')
    .trim()
    .replace(/^rp\.?\s*/i, '')
    .replace(/\s+/g, '')
    .toLowerCase();

  if (!cleaned) return null;

  // Notasi ilmiah, contoh: 1e15, 2.5e12
  if (/^\d+(?:\.\d+)?e\+?\d+$/.test(cleaned)) {
    const val = Number(cleaned);
    return Number.isFinite(val) && val >= 0 ? val : null;
  }

  const withSuffix = cleaned.match(/^([0-9.,]+)([a-z]+)$/);
  if (withSuffix) {
    let numPart = withSuffix[1];
    const suffix = withSuffix[2];
    const match = SUFFIX_MULTIPLIERS.find(([s]) => s === suffix);
    if (!match) return null;

    if (numPart.includes(',') && numPart.includes('.')) {
      numPart = numPart.replace(/\./g, '').replace(',', '.');
    } else if (numPart.includes(',')) {
      const parts = numPart.split(',');
      numPart = parts.length > 2 ? parts.join('') : parts.join('.');
    } else if ((numPart.match(/\./g) || []).length > 1) {
      numPart = numPart.replace(/\./g, '');
    }

    const base = Number(numPart);
    if (!Number.isFinite(base) || base < 0) return null;
    const result = base * match[1];
    return Number.isFinite(result) && result >= 0 ? result : null;
  }

  // Tanpa akhiran satuan
  if (!/^[0-9.,]+$/.test(cleaned)) return null;

  let numStr = cleaned;
  if (/^\d{1,3}(\.\d{3})+$/.test(numStr)) {
    numStr = numStr.replace(/\./g, '');
  } else if (/^\d{1,3}(,\d{3})+$/.test(numStr)) {
    numStr = numStr.replace(/,/g, '');
  } else if (numStr.includes(',') && numStr.includes('.')) {
    numStr = numStr.replace(/\./g, '').replace(',', '.');
  } else if (numStr.includes(',')) {
    numStr = numStr.replace(',', '.');
  }

  const value = Number(numStr);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

async function resolveTarget(message, tokens) {
  const mentionIds = [];
  const otherTokens = [];

  for (const token of tokens) {
    const match = token.match(MENTION_REGEX);
    if (match) mentionIds.push(match[1]);
    else otherTokens.push(token);
  }

  const uniqueMentionIds = [...new Set(mentionIds)];
  if (uniqueMentionIds.length > 1) {
    return { error: 'Hanya bisa melihat info pajak **1 pemain** dalam satu perintah.' };
  }

  if (uniqueMentionIds.length === 1) {
    const targetId = uniqueMentionIds[0];
    let targetUser = message.mentions.users.get(targetId) || null;
    if (!targetUser) {
      targetUser = await message.client.users.fetch(targetId).catch(() => null);
    }
    if (!targetUser) return { error: 'Pengguna yang di-mention tidak ditemukan.' };
    return { targetUser };
  }

  if (otherTokens.length > 0 && SNOWFLAKE_REGEX.test(otherTokens[0])) {
    const targetId = otherTokens[0];
    const targetUser = await message.client.users.fetch(targetId).catch(() => null);
    if (!targetUser) return { error: `Pengguna dengan ID \`${targetId}\` tidak ditemukan.` };
    return { targetUser };
  }

  if (otherTokens.length > 0) {
    return {
      error: `Argumen \`${otherTokens[0]}\` tidak dikenali. Ketik \`!pajak help\` untuk melihat daftar perintah.`
    };
  }

  if (message.reference?.messageId) {
    const replied = await message.fetchReference().catch(() => null);
    if (replied?.author) return { targetUser: replied.author };
  }

  return { targetUser: message.author };
}

function buildBreakdownLines(calc) {
  if (calc.breakdown.length === 0) {
    return ['🟢 **Rp 0 – Rp 1 Miliar** (`0%`) → Bebas pajak (`Rp 0`)'];
  }

  const lines = [
    `🟢 **Rp 0 – 1 M** (\`0%\`) → Bebas pajak`
  ];

  for (const row of calc.breakdown) {
    const ratePct = `${Math.round(row.tier.rate * 100)}%`;
    lines.push(
      `• **${row.tier.label}** (\`${ratePct}\`)\n` +
      `  └ \`Rp ${fmtCompact(row.taxable, true)}\` × \`${ratePct}\` = **Rp ${fmtExact(row.tierTax)}**` +
      (row.tierTax >= 1e9 ? ` *(${fmtCompact(row.tierTax, true)})*` : '')
    );
  }

  return lines;
}

// ==================== EMBED BUILDERS ====================
function buildHelpEmbed(author, invoked) {
  return new EmbedBuilder()
    .setColor(0x34495e)
    .setAuthor({
      name: `Panduan Pajak Progresif • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🏛️ Perintah Info Pajak')
    .setDescription(
      `• \`${invoked}\` — ringkasan status & estimasi pajakmu\n` +
      `• \`${invoked} @user\` — cek status & estimasi pajak pemain lain *(bisa User ID / reply)*\n` +
      `• \`${invoked} rincian [@user]\` — pecahan potongan per lapisan tarif\n` +
      `• \`${invoked} tier\` — daftar seluruh lapisan tarif (` + '`0%–40%`' + `) & badge\n` +
      `• \`${invoked} hitung <nominal>\` — simulasi pajak bebas *(contoh: \`${invoked} hitung 2,5t\`)*\n\n` +
      `**Akhiran nominal simulasi:** \`rb\`/\`k\`, \`jt\`, \`m\`/\`miliar\`, \`t\`/\`triliun\`, \`q\`/\`kd\`, \`qi\`, \`sx\``
    )
    .setFooter({ text: 'Alias: !pajak, !tax, !npwp, !spt • Pajak diproses otomatis oleh server.' });
}

function buildSummaryEmbed(targetUser, requester, userData, invoked) {
  const pajak = getPajakDisplay(userData);
  const calc = calculateProgressiveTax(userData?.money);

  const pajakProgressText = pajak.isMaxTier
    ? `\`${fmtExact(pajak.count)}\` bulan *(tier tertinggi tercapai)*`
    : `${createProgressBar(pajak.count, PAJAK_MAX_TIER_MONTHS, 6)} \`${fmtExact(pajak.count)}/${PAJAK_MAX_TIER_MONTHS}\` bulan` +
      (pajak.nextTier ? ` *(next: ${pajak.nextTier.name})*` : '');

  const cycleNote = pajak.done
    ? 'Siklus bulan ini sudah diproses; estimasi di bawah dihitung dari saldo `Money` saat ini.'
    : 'Pajak dipotong otomatis oleh server hanya dari **selisih** di atas tiap ambang batas.';

  let taxSummaryValue;
  if (calc.tax <= 0) {
    taxSummaryValue =
      `🟢 **Bebas Pajak (0%)**\n` +
      `└ Kurang **Rp ${fmtExact(calc.neededForNext)}**${calc.neededForNext >= 1e9 ? ` *(${fmtCompact(calc.neededForNext)})*` : ''} lagi sebelum masuk tier \`2%\` (> 1 Miliar).`;
  } else {
    const rateLabel = `${Math.round(calc.highestTier.rate * 100)}%`;
    const nextTierLine = calc.nextThreshold
      ? `• **Naik ke Tier Berikutnya:** kurang \`Rp ${fmtCompact(calc.neededForNext)}\` *(> ${fmtCompact(calc.nextThreshold)})*`
      : '• **Lapisan Tarif:** sudah berada di lapisan tertinggi (`40%`)';

    taxSummaryValue =
      `• **Estimasi Potongan:** **${fmtMoney(calc.tax)}**\n` +
      `• **Tarif Efektif:** \`${fmtPercent(calc.effectiveRate)}\` *(layer puncak: \`${rateLabel}\`)*\n` +
      `• **Estimasi Sisa Saldo:** ${fmtMoney(calc.remaining)}\n` +
      nextTierLine;
  }

  return new EmbedBuilder()
    .setColor(pajak.badge ? pajak.color : calc.tax > 0 ? 0xe67e22 : 0x2ecc71)
    .setAuthor({
      name: `Kartu Wajib Pajak • ${targetUser.username}`,
      iconURL: targetUser.displayAvatarURL()
    })
    .setTitle(`🏛️ Info Pajak: ${targetUser.username}`)
    .setThumbnail(targetUser.displayAvatarURL())
    .setDescription(
      `${pajak.badgeTag ? `**${pajak.badgeTag}**\n` : ''}${cycleNote}`
    )
    .addFields(
      { name: '📋 Status Siklus', value: pajak.statusText, inline: true },
      { name: '🏅 Badge Pajak', value: pajak.badgeTag || '*Belum ada*', inline: true },
      { name: '📅 Total Bayar', value: pajakProgressText, inline: false },
      { name: '💰 Money Saat Ini', value: fmtMoney(calc.money), inline: false },
      { name: '🧮 Estimasi Pajak Progresif', value: taxSummaryValue, inline: false }
    )
    .setFooter({
      text: `Diminta oleh ${requester.username} • Coba: ${invoked} hitung 2,5t`
    });
}

function buildDetailEmbed(targetUser, requester, userData) {
  const pajak = getPajakDisplay(userData);
  const calc = calculateProgressiveTax(userData?.money);
  const lines = buildBreakdownLines(calc);

  const summaryBlock = calc.tax <= 0
    ? `Saldo belum melewati **Rp 1 Miliar**, sehingga estimasi potongan adalah **Rp 0**.`
    : `**Total Potongan:** ${fmtMoney(calc.tax)}\n` +
      `**Tarif Efektif:** \`${fmtPercent(calc.effectiveRate)}\`\n` +
      `**Estimasi Sisa:** ${fmtMoney(calc.remaining)}`;

  return new EmbedBuilder()
    .setColor(pajak.badge ? pajak.color : 0x3498db)
    .setAuthor({
      name: `Rincian Pajak • ${targetUser.username}`,
      iconURL: targetUser.displayAvatarURL()
    })
    .setTitle('🧮 Pecahan Potongan per Lapisan')
    .setDescription(
      `💰 **Money Saat Ini:** ${fmtMoney(calc.money)}\n\n` +
      `${lines.join('\n')}\n\n` +
      `${summaryBlock}`
    )
    .setFooter({
      text: `Diminta oleh ${requester.username} • Hanya selisih di atas tiap ambang batas yang dikenai pajak.`
    });
}

function buildTierEmbed(targetUser, requester, userData) {
  const pajak = getPajakDisplay(userData);
  const calc = calculateProgressiveTax(userData?.money);

  const tierLines = [
    `${calc.money <= TAX_FREE_THRESHOLD ? '👉 ' : '• '}**Rp 0 – 1 Miliar** — \`0%\` *(Bebas pajak)*${calc.money <= TAX_FREE_THRESHOLD ? ' *(Posisimu)*' : ''}`
  ];

  for (const tier of TAX_TIERS) {
    const isCurrent = calc.highestTier?.key === tier.key;
    const prefix = isCurrent ? '👉 ' : '• ';
    const ratePct = `${Math.round(tier.rate * 100)}%`;
    const maxSliceNote = Number.isFinite(tier.max)
      ? ` *(maks. layer: Rp ${fmtCompact((tier.max - tier.min) * tier.rate, true)})*`
      : ' *(tanpa batas atas)*';
    const currentTag = isCurrent ? ' *(Posisimu)*' : '';
    tierLines.push(`${prefix}**${tier.fullLabel}** — \`${ratePct}\`${maxSliceNote}${currentTag}`);
  }

  const badgeLines = PAJAK_BADGE_TIERS.map(b => {
    const emoji = PAJAK_BADGE_META[b.name]?.emoji || '🏛️';
    const isOwned = pajak.badge === b.name;
    return `${isOwned ? '👉 ' : '• '}${emoji} **${b.name}** — \`${b.label}\`${isOwned ? ' *(Aktif)*' : ''}`;
  });

  return new EmbedBuilder()
    .setColor(pajak.badge ? pajak.color : 0x34495e)
    .setAuthor({
      name: `Tarif & Badge Pajak • ${targetUser.username}`,
      iconURL: targetUser.displayAvatarURL()
    })
    .setTitle('📜 Aturan Pajak Progresif & Badge')
    .setDescription(
      'Pajak dihitung **secara progresif (marginal)** — hanya selisih di atas tiap ambang batas yang dikalikan tarif layer tersebut.\n\n' +
      '**📊 Lapisan Tarif Pajak**\n' +
      tierLines.join('\n') +
      '\n\n**🏅 Tier Badge Wajib Pajak**\n' +
      badgeLines.join('\n')
    )
    .setFooter({
      text: `Diminta oleh ${requester.username} • Pajak diproses otomatis oleh server.`
    });
}

function buildSimulationEmbed(author, simulatedMoney) {
  const calc = calculateProgressiveTax(simulatedMoney);
  const lines = buildBreakdownLines(calc);

  const color = calc.tax <= 0 ? 0x2ecc71 : 0xe67e22;
  const peakText = calc.highestTier
    ? `\`${Math.round(calc.highestTier.rate * 100)}%\` (${calc.highestTier.label})`
    : '`0%` (Bebas pajak)';

  return new EmbedBuilder()
    .setColor(color)
    .setAuthor({
      name: `Simulasi Pajak • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🧮 Kalkulator Pajak Progresif')
    .setDescription(
      `💰 **Nominal Simulasi:** ${fmtMoney(calc.money)}\n\n` +
      `${lines.join('\n')}`
    )
    .addFields(
      { name: '💸 Total Potongan', value: fmtMoney(calc.tax), inline: false },
      { name: '📉 Tarif Efektif', value: `\`${fmtPercent(calc.effectiveRate)}\``, inline: true },
      { name: '📈 Layer Puncak', value: peakText, inline: true },
      { name: '💵 Sisa Setelah Pajak', value: fmtMoney(calc.remaining), inline: false }
    )
    .setFooter({ text: 'Simulasi ini tidak mengubah saldo aslimu • Rumus identik dengan backend server.' });
}

function buildButtons(activeView, disabled = false) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('pj_view_summary')
        .setLabel('Ringkasan')
        .setEmoji('🏛️')
        .setStyle(activeView === 'summary' ? ButtonStyle.Success : ButtonStyle.Secondary)
        .setDisabled(disabled || activeView === 'summary'),
      new ButtonBuilder()
        .setCustomId('pj_view_detail')
        .setLabel('Rincian')
        .setEmoji('🧮')
        .setStyle(activeView === 'detail' ? ButtonStyle.Success : ButtonStyle.Secondary)
        .setDisabled(disabled || activeView === 'detail'),
      new ButtonBuilder()
        .setCustomId('pj_view_tier')
        .setLabel('Tarif & Badge')
        .setEmoji('📜')
        .setStyle(activeView === 'tier' ? ButtonStyle.Success : ButtonStyle.Secondary)
        .setDisabled(disabled || activeView === 'tier'),
      new ButtonBuilder()
        .setCustomId('pj_refresh')
        .setLabel('Refresh')
        .setEmoji('🔄')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId('pj_close')
        .setLabel('Tutup')
        .setEmoji('✖️')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(disabled)
    )
  ];
}

function renderViewEmbed(view, targetUser, requester, userData, invoked) {
  if (view === 'detail') return buildDetailEmbed(targetUser, requester, userData);
  if (view === 'tier') return buildTierEmbed(targetUser, requester, userData);
  return buildSummaryEmbed(targetUser, requester, userData, invoked);
}

function attachCollector(replyMsg, requester, targetUser, invoked, initialView, initialUserData) {
  const state = {
    view: initialView, // 'summary' | 'detail' | 'tier'
    userData: initialUserData,
    lastRefreshAt: Date.now(),
    busy: false,
    closed: false
  };

  const renderCurrent = (disabled = false) => ({
    embeds: [renderViewEmbed(state.view, targetUser, requester, state.userData, invoked)],
    components: buildButtons(state.view, disabled)
  });

  const collector = replyMsg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    idle: COLLECTOR_IDLE_MS,
    time: COLLECTOR_MAX_MS
  });

  collector.on('collect', async (interaction) => {
    if (interaction.user.id !== requester.id) {
      return interaction.reply({
        content: 'Panel pajak ini dibuka oleh pemain lain! Ketik `!pajak` untuk membuka milikmu.',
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

      if (cid === 'pj_close') {
        state.closed = true;
        collector.stop('closed');
        await interaction.update({ components: renderCurrent(true).components });
        return;
      }

      if (cid.startsWith('pj_view_')) {
        const nextView = cid.replace('pj_view_', '');
        if (!['summary', 'detail', 'tier'].includes(nextView) || nextView === state.view) return;
        state.view = nextView;
        await interaction.update(renderCurrent(false));
        return;
      }

      if (cid === 'pj_refresh') {
        const now = Date.now();
        const elapsed = now - state.lastRefreshAt;
        if (elapsed < REFRESH_COOLDOWN_MS) {
          const waitSec = Math.ceil((REFRESH_COOLDOWN_MS - elapsed) / 1000);
          return interaction.reply({
            content: `⏳ Tunggu **${waitSec} detik** lagi sebelum me-refresh data pajak.`,
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        state.lastRefreshAt = now;
        await interaction.deferUpdate();
        const freshData = await api.getUser(targetUser.id, targetUser.username);
        if (!freshData || typeof freshData !== 'object') {
          throw new Error('Data pengguna tidak valid.');
        }
        state.userData = freshData;
        await interaction.editReply(renderCurrent(false));
      }
    } catch (err) {
      console.error('[PAJAK INTERACTION ERROR]', err?.message || err);
      const errMsg = `❌ Gagal memperbarui info pajak: ${err?.message || 'Unknown error'}`;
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
    if (state.closed || reason === 'closed') return;
    state.closed = true;
    try {
      await replyMsg.edit({ components: renderCurrent(true).components });
    } catch (err) {
      if (err?.code !== 10008) {
        console.error('[PAJAK END ERROR]', err?.message);
      }
    }
  });
}

export default {
  prefix: 'pajak',
  category: 'rpg',
  aliases: ['tax', 'npwp', 'spt'],
  description: 'Menampilkan status pajak progresif, estimasi potongan, tarif, dan simulasi.',

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!pajak';
    const requester = message.author;
    const sub = args[0]?.toLowerCase();

    if (sub && HELP_SUBCOMMANDS.has(sub)) {
      return message.reply({ embeds: [buildHelpEmbed(requester, invoked)] });
    }

    // Mode kalkulator simulasi cepat (tanpa panggilan API)
    if (sub && SIM_SUBCOMMANDS.has(sub)) {
      const rawAmount = args.slice(1).join(' ');
      if (!rawAmount) {
        return message.reply(
          `⚠️ Masukkan nominal untuk disimulasikan! Contoh: \`${invoked} hitung 2,5t\` atau \`${invoked} hitung 150m\`.`
        );
      }
      const parsedAmount = parseMoneyInput(rawAmount);
      if (parsedAmount === null) {
        return message.reply(
          `❌ Nominal \`${rawAmount}\` tidak valid. Gunakan angka atau akhiran \`rb\`, \`jt\`, \`m\`, \`t\`, \`q\`/\`kd\`, \`qi\`, \`sx\`.`
        );
      }
      return message.reply({ embeds: [buildSimulationEmbed(requester, parsedAmount)] });
    }

    let initialView = 'summary';
    let targetTokens = args;

    if (sub && DETAIL_SUBCOMMANDS.has(sub)) {
      initialView = 'detail';
      targetTokens = args.slice(1);
    } else if (sub && TIER_SUBCOMMANDS.has(sub)) {
      initialView = 'tier';
      targetTokens = args.slice(1);
    }

    try {
      const resolved = await resolveTarget(message, targetTokens);
      if (resolved.error) {
        return message.reply(`⚠️ ${resolved.error}`);
      }

      const targetUser = resolved.targetUser;
      if (targetUser.bot) {
        return message.reply('🤖 Bot tidak dikenai pajak progresif.');
      }

      message.channel?.sendTyping?.().catch(() => {});

      const userData = await api.getUser(targetUser.id, targetUser.username);
      if (!userData || typeof userData !== 'object') {
        throw new Error('Data pengguna tidak valid.');
      }

      const replyMsg = await message.reply({
        embeds: [renderViewEmbed(initialView, targetUser, requester, userData, invoked)],
        components: buildButtons(initialView, false)
      });

      attachCollector(replyMsg, requester, targetUser, invoked, initialView, userData);
    } catch (error) {
      console.error('[PAJAK CMD ERROR]', error?.message || error);
      await message.reply(`❌ Gagal mengambil info pajak: ${error.message}`).catch(() => {});
    }
  }
};