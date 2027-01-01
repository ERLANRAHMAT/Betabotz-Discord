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
import config from '../../config.js';

const activeRequests = new Set(); // Anti double-click / race condition per userId

const COLLECTOR_IDLE_MS = 90 * 1000;
const COLLECTOR_MAX_MS = 5 * 60 * 1000;
const MODAL_TIMEOUT_MS = 60 * 1000;

// Item yang langsung dieksekusi tanpa konfirmasi saat "Jual Semua"
const INSTANT_SELL_ALL_KEYS = new Set(['sampah']);

// ==================== PUSAT DATA TOKO ====================
// Untuk mengubah harga atau menambah item, cukup edit di sini!
// Catatan: properti buyPrice & sellPrice tetap dijaga kompatibel dengan craft.js
const shopItems = {
  limit:     { name: 'Limit',           emoji: '🎟️', group: 'util',     buyPrice: 100000,   sellPrice: 50000,    description: 'Beli 1 limit tambahan.' },
  potion:    { name: 'Potion',          emoji: '🧪', group: 'util',     buyPrice: 20000,    sellPrice: 10000,    description: 'Memulihkan health & stamina.' },
  bandage:   { name: 'Bandage',         emoji: '💉', group: 'util',     buyPrice: 10000,    sellPrice: 5000,     description: 'Memulihkan health.' },
  ganja:     { name: 'Ganja',           emoji: '☘️', group: 'util',     buyPrice: 50000,    sellPrice: 25000,    description: 'Memulihkan banyak health.' },
  umpan:     { name: 'Umpan',           emoji: '🪱', group: 'util',     buyPrice: 1000,     sellPrice: 300,      description: 'Untuk memancing ikan.' },

  iron:      { name: 'Besi',            emoji: '🔩', group: 'material', buyPrice: 20000,    sellPrice: 5000,     description: 'Logam kuat untuk crafting.' },
  kayu:      { name: 'Kayu',            emoji: '🪵', group: 'material', buyPrice: 2000,     sellPrice: 500,      description: 'Sumber daya dasar.' },
  batu:      { name: 'Batu',            emoji: '🪨', group: 'material', buyPrice: 2000,     sellPrice: 500,      description: 'Sumber daya dasar.' },
  string:    { name: 'String',          emoji: '🧵', group: 'material', buyPrice: 5000,     sellPrice: 1000,     description: 'Digunakan untuk mancing, dll.' },
  coal:      { name: 'Coal',            emoji: '⚫', group: 'material', buyPrice: 1000,     sellPrice: 500,      description: 'Bahan bakar untuk memasak.' },
  sampah:    { name: 'Sampah',          emoji: '🗑️', group: 'material', buyPrice: 100,     sellPrice: 1,       description: 'Bisa dijual, dibeli buat apa.' },

  common:    { name: 'Common Crate',    emoji: '📦', group: 'rare',     buyPrice: 5000,     sellPrice: 1000,     description: 'Lootbox biasa.' },
  uncommon:  { name: 'Uncommon Crate',  emoji: '🎁', group: 'rare',     buyPrice: 15000,    sellPrice: 5000,     description: 'Lootbox langka.' },
  mythic:    { name: 'Mythic Crate',    emoji: '✨', group: 'rare',     buyPrice: 50000,    sellPrice: 15000,    description: 'Lootbox mitos.' },
  legendary: { name: 'Legendary Crate', emoji: '👑', group: 'rare',     buyPrice: 10000000, sellPrice: 10000000, description: 'Lootbox legendaris.' },
  emas:      { name: 'Emas',            emoji: '🪙', group: 'rare',     buyPrice: 100000,   sellPrice: 100000,   description: 'Logam mulia bernilai tinggi.' },
  emerald:   { name: 'Emerald',         emoji: '❇️', group: 'rare',     buyPrice: 1000000,  sellPrice: 1000000,  description: 'Batu mulia Berwarna hijau yang langka.' },
  diamond:   { name: 'Diamond',         emoji: '💎', group: 'rare',     buyPrice: 5000000,  sellPrice: 5000000,  description: 'Batu mulia Berkilauan serbaguna yang langka.' }
};
export { shopItems };
// =========================================================

const ITEM_ALIASES = {
  tiket: 'limit',
  pot: 'potion',
  ramuan: 'potion',
  dm: 'diamond',
  berlian: 'diamond',
  emerald: 'emerald',
  gold: 'emas',
  besi: 'iron',
  wood: 'kayu',
  stone: 'batu',
  benang: 'string',
  tali: 'string',
  trash: 'sampah',
  commoncrate: 'common',
  uncommoncrate: 'uncommon',
  mythiccrate: 'mythic',
  legendarycrate: 'legendary',
  leg: 'legendary',
  batubara: 'coal',
  arang: 'coal',
  bait: 'umpan',
  perban: 'bandage',
  obat: 'bandage'
};

const GROUP_META = {
  material: { label: 'Bahan & Resource', emoji: '🪵' },
  util:     { label: 'Utilitas & Kesehatan', emoji: '🧪' },
  rare:     { label: 'Crate & Barang Langka', emoji: '💎' }
};

const GROUP_ALIASES = {
  all: 'all',
  semua: 'all',
  bahan: 'material',
  material: 'material',
  resource: 'material',
  util: 'util',
  utilitas: 'util',
  obat: 'util',
  rare: 'rare',
  langka: 'rare',
  crate: 'rare',
  box: 'rare'
};

const ALL_KEYWORDS = new Set(['all', 'semua', 'max', 'habis']);

function toNonNegNum(value) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function fmt(value) {
  return Math.floor(Number(value ?? 0)).toLocaleString('id-ID');
}

function shortNum(value) {
  const n = Number(value ?? 0);
  if (n >= 1e9) return `${(n / 1e9).toFixed(n % 1e9 === 0 ? 0 : 1)}M`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n % 1e6 === 0 ? 0 : 1)}jt`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n % 1e3 === 0 ? 0 : 1)}k`;
  return String(Math.floor(n));
}

function resolveItemKey(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return null;
  if (shopItems[clean]) return clean;
  if (ITEM_ALIASES[clean]) return ITEM_ALIASES[clean];
  return null;
}

function looksLikeAmount(raw) {
  const text = String(raw || '').trim().toLowerCase();
  if (!text) return false;
  if (ALL_KEYWORDS.has(text)) return true;
  if (/^\d+(?:[.,]\d+)?%$/.test(text)) return true;
  if (/^\d+(?:[.,]\d+)?(rb|ribu|k|jt|juta|m|b|miliar)$/.test(text)) return true;
  if (/^\d+$/.test(text) || /^\d{1,3}([.,]\d{3})+$/.test(text)) return true;
  return false;
}

function parseAmount(raw, maxAvailable = null) {
  const text = String(raw || '').trim().toLowerCase();
  if (!text) return { error: 'Jumlah belum diisi.' };

  if (ALL_KEYWORDS.has(text)) {
    if (maxAvailable === null) return { isAll: true, amount: null };
    if (maxAvailable <= 0) return { error: 'Jumlah maksimal saat ini `0` (saldo atau stok tidak cukup).' };
    return { isAll: true, amount: Math.floor(maxAvailable) };
  }

  const pctMatch = text.match(/^(\d+(?:[.,]\d+)?)%$/);
  if (pctMatch) {
    const pct = Number(pctMatch[1].replace(',', '.'));
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
      return { error: 'Persentase harus berada di antara `1%` sampai `100%`.' };
    }
    if (maxAvailable === null) return { isPercent: true, percent: pct, amount: null };
    const calculated = Math.floor((maxAvailable * pct) / 100);
    if (calculated <= 0) {
      return { error: `Hasil **${pct}%** dari maks. \`${fmt(maxAvailable)}\` kurang dari \`1\`.` };
    }
    return { isPercent: true, percent: pct, amount: calculated };
  }

  const suffixMatch = text.match(/^(\d+(?:[.,]\d+)?)(rb|ribu|k|jt|juta|m|b|miliar)$/);
  if (suffixMatch) {
    const num = Number(suffixMatch[1].replace(',', '.'));
    const unit = suffixMatch[2];
    const multMap = {
      k: 1e3,
      rb: 1e3,
      ribu: 1e3,
      m: 1e6,
      jt: 1e6,
      juta: 1e6,
      b: 1e9,
      miliar: 1e9
    };
    const rawResult = num * multMap[unit];
    if (!Number.isFinite(rawResult) || rawResult <= 0 || rawResult > Number.MAX_SAFE_INTEGER) {
      return { error: 'Jumlah tidak valid atau terlalu besar.' };
    }
    const rounded = Math.round(rawResult);
    if (Math.abs(rawResult - rounded) > 1e-6) {
      return { error: 'Jumlah hasil konversi harus berupa angka bulat.' };
    }
    return { amount: rounded };
  }

  if (/^\d+$/.test(text) || /^\d{1,3}([.,]\d{3})+$/.test(text)) {
    const value = Number(text.replace(/[.,]/g, ''));
    if (!Number.isSafeInteger(value) || value <= 0) {
      return { error: 'Jumlah harus angka bulat lebih dari `0`.' };
    }
    return { amount: value };
  }

  return {
    error: `Format jumlah \`${raw}\` tidak valid. Contoh: \`5\`, \`1.000\`, \`10k\`, \`50%\`, atau \`all\`.`
  };
}

function getMaxBuy(money, item) {
  if (!item?.buyPrice || item.buyPrice <= 0) return 0;
  return Math.max(0, Math.floor(money / item.buyPrice));
}

function isSafeTotal(unitPrice, amount) {
  if (!Number.isSafeInteger(amount) || amount <= 0) return false;
  return amount <= Math.floor(Number.MAX_SAFE_INTEGER / unitPrice);
}

function formatCatalogLine(key, item, userData, showDesc = false) {
  const owned = toNonNegNum(userData[key]);
  const buyText = item.buyPrice ? `Beli \`${fmt(item.buyPrice)}\`` : 'Beli *-*';
  const sellText = item.sellPrice ? `Jual \`${fmt(item.sellPrice)}\`` : 'Jual *-*';
  const base = `${item.emoji} \`${key}\` **${item.name}** (Stok: \`${fmt(owned)}\`) — ${buyText} • ${sellText}`;
  return showDesc ? `${base}\n└ *${item.description}*` : base;
}

function buildDashboardEmbed(author, userData, activeCategory, prefix, modeHint = '') {
  const money = toNonNegNum(userData.money);
  const categories = activeCategory === 'all'
    ? ['material', 'util', 'rare']
    : [activeCategory];

  const descLines = [
    `💰 **Money:** \`${fmt(money)}\``,
    `Shortcut: \`${prefix}buy <item> [jumlah]\` • \`${prefix}sell <item> [jumlah/all]\``
  ];
  if (modeHint) descLines.push(`\n💡 ${modeHint}`);

  const fields = categories.map(groupKey => {
    const meta = GROUP_META[groupKey];
    const lines = Object.entries(shopItems)
      .filter(([, item]) => item.group === groupKey)
      .map(([key, item]) => formatCatalogLine(key, item, userData, activeCategory !== 'all'));
    return {
      name: `${meta.emoji} ${meta.label}`,
      value: lines.join('\n').slice(0, 1024) || '_Kosong_',
      inline: false
    };
  });

  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setAuthor({
      name: `Toko RPG • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setDescription(descLines.join('\n'))
    .addFields(fields)
    .setFooter({ text: 'Pilih item di menu dropdown untuk beli/jual cepat • Mendukung 10k, 50%, all' });
}

function buildDetailEmbed(author, itemKey, item, userData, prefix, notice = '') {
  const money = toNonNegNum(userData.money);
  const owned = toNonNegNum(userData[itemKey]);
  const maxBuy = getMaxBuy(money, item);

  const lines = [`*${item.description}*`];
  if (notice) lines.push(`\n${notice}`);

  const fields = [
    {
      name: '🛒 Harga Beli',
      value: item.buyPrice ? `💰 \`${fmt(item.buyPrice)}\` / item\n*(Maks. beli: \`${fmt(maxBuy)}\`)*` : '*Tidak dijual di toko*',
      inline: true
    },
    {
      name: '💵 Harga Jual',
      value: item.sellPrice ? `💰 \`${fmt(item.sellPrice)}\` / item\n*(Est. jual semua: \`${fmt(owned * item.sellPrice)}\`)*` : '*Tidak bisa dijual*',
      inline: true
    },
    {
      name: '💼 Status Kamu',
      value: `💰 Money: \`${fmt(money)}\`\n${item.emoji} Stok: \`${fmt(owned)}\``,
      inline: false
    }
  ];

  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setAuthor({
      name: `Toko RPG • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(`${item.emoji} ${item.name} (\`${itemKey}\`)`)
    .setDescription(lines.join('\n'))
    .addFields(fields)
    .setFooter({ text: `Shortcut: ${prefix}buy ${itemKey} [jumlah] • ${prefix}sell ${itemKey} [jumlah/all]` });
}

function buildConfirmEmbed(author, action, itemKey, item, amount, userData, isAllHint = false) {
  const money = toNonNegNum(userData.money);
  const owned = toNonNegNum(userData[itemKey]);
  const isBuy = action === 'buy';
  const unitPrice = isBuy ? item.buyPrice : item.sellPrice;
  const total = unitPrice * amount;

  const lines = isBuy
    ? [
        `🛒 **Aksi:** Beli ${item.emoji} **${item.name}** (\`${itemKey}\`)`,
        `📦 **Jumlah:** **\`${fmt(amount)}\`**${isAllHint ? ' *(Maksimal)*' : ''}`,
        `💸 **Total Biaya:** 💰 \`${fmt(total)}\``,
        `💰 **Sisa Money:** \`${fmt(money)}\` → **\`${fmt(Math.max(0, money - total))}\`**`,
        `📦 **Stok:** \`${fmt(owned)}\` → **\`${fmt(owned + amount)}\`**`
      ]
    : [
        `💵 **Aksi:** Jual ${item.emoji} **${item.name}** (\`${itemKey}\`)`,
        `📦 **Jumlah:** **\`${fmt(amount)}\`**${isAllHint ? ' *(Semua stok)*' : ''}`,
        `💰 **Total Hasil:** 💰 \`${fmt(total)}\``,
        `📦 **Sisa Stok:** \`${fmt(owned)}\` → **\`${fmt(Math.max(0, owned - amount))}\`**`,
        `💰 **Money:** \`${fmt(money)}\` → **\`${fmt(money + total)}\`**`
      ];

  return new EmbedBuilder()
    .setColor(0xf39c12)
    .setAuthor({
      name: `Konfirmasi Transaksi • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(`⚠️ Pastikan ${isBuy ? 'Pembelian' : 'Penjualan'} Sudah Benar`)
    .setDescription(lines.join('\n'))
    .setFooter({ text: 'Transaksi tidak bisa dibatalkan setelah dikonfirmasi.' });
}

function buildSuccessEmbed(author, action, itemKey, item, outcome) {
  const isBuy = action === 'buy';
  const title = isBuy
    ? `✅ Berhasil Membeli ${fmt(outcome.amount)} ${item.name}!`
    : `✅ Berhasil Menjual ${fmt(outcome.amount)} ${item.name}!`;

  return new EmbedBuilder()
    .setColor(0x2ecc71)
    .setAuthor({
      name: `Toko RPG • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(title)
    .setDescription(
      isBuy
        ? `${item.emoji} **+${fmt(outcome.amount)}** ${item.name} (\`${itemKey}\`) • 💸 **-\`${fmt(outcome.total)}\`** Money`
        : `${item.emoji} **-${fmt(outcome.amount)}** ${item.name} (\`${itemKey}\`) • 💰 **+\`${fmt(outcome.total)}\`** Money`
    )
    .addFields(
      {
        name: '💰 Money',
        value: `\`${fmt(outcome.moneyBefore)}\` → **\`${fmt(outcome.moneyAfter)}\`**`,
        inline: true
      },
      {
        name: `${item.emoji} Stok ${item.name}`,
        value: `\`${fmt(outcome.stockBefore)}\` → **\`${fmt(outcome.stockAfter)}\`**`,
        inline: true
      }
    )
    .setTimestamp();
}

function buildShortageEmbed(author, action, itemKey, item, requested, available, money, owned) {
  const isBuy = action === 'buy';
  if (isBuy) {
    const needed = item.buyPrice * requested;
    const maxBuy = getMaxBuy(money, item);
    const shortfall = Math.max(0, needed - money);
    const desc = [
      `Kamu ingin membeli **\`${fmt(requested)}\` ${item.emoji} ${item.name}** seharga **💰 \`${fmt(needed)}\`**.`,
      `Saldo kamu: **\`${fmt(money)}\`** *(kurang \`${fmt(shortfall)}\`)*.`,
      maxBuy >= 1
        ? `\n💡 Uangmu cukup untuk membeli hingga **\`${fmt(maxBuy)}\`** unit (**💰 \`${fmt(maxBuy * item.buyPrice)}\`**).`
        : `\n⚠️ Saldo belum cukup untuk membeli minimal **1** unit (\`💰 ${fmt(item.buyPrice)}\`).`
    ];
    return new EmbedBuilder()
      .setColor(0xe74c3c)
      .setAuthor({ name: `Toko RPG • ${author.username}`, iconURL: author.displayAvatarURL() })
      .setTitle('💰 Uang Tidak Cukup!')
      .setDescription(desc.join('\n'));
  }

  const desc = [
    `Kamu ingin menjual **\`${fmt(requested)}\` ${item.emoji} ${item.name}**.`,
    `Stok di inventaris: **\`${fmt(owned)}\`**.`,
    owned >= 1
      ? `\n💡 Klik tombol di bawah untuk langsung menjual semua stok (**\`${fmt(owned)}\`** → **💰 \`${fmt(owned * item.sellPrice)}\`**).`
      : `\n⚠️ Kamu tidak memiliki **${item.name}** untuk dijual.`
  ];
  return new EmbedBuilder()
    .setColor(0xe74c3c)
    .setAuthor({ name: `Toko RPG • ${author.username}`, iconURL: author.displayAvatarURL() })
    .setTitle('📦 Stok Tidak Cukup!')
    .setDescription(desc.join('\n'));
}

function buildSelectRow(userData, selectedKey = null, disabled = false) {
  const options = Object.entries(shopItems)
    .slice(0, 25)
    .map(([key, item]) => {
      const owned = toNonNegNum(userData[key]);
      const parts = [];
      if (item.buyPrice) parts.push(`Beli ${shortNum(item.buyPrice)}`);
      if (item.sellPrice) parts.push(`Jual ${shortNum(item.sellPrice)}`);
      return {
        label: `${item.name} (Stok: ${fmt(owned)})`.slice(0, 100),
        value: key,
        emoji: item.emoji,
        description: `${key} • ${parts.join(' | ')}`.slice(0, 100),
        default: key === selectedKey
      };
    });

  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('shop_select')
      .setPlaceholder('Pilih item untuk beli atau jual...')
      .setDisabled(disabled)
      .addOptions(options)
  );
}

function buildCategoryButtons(activeCategory, disabled = false) {
  const btn = (id, label, catKey, emoji) =>
    new ButtonBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setEmoji(emoji)
      .setStyle(activeCategory === catKey ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(disabled || activeCategory === catKey);

  return new ActionRowBuilder().addComponents(
    btn('shop_cat_all', 'Semua', 'all', '🏪'),
    btn('shop_cat_material', 'Bahan', 'material', '🪵'),
    btn('shop_cat_util', 'Utilitas', 'util', '🧪'),
    btn('shop_cat_rare', 'Crate & Langka', 'rare', '💎'),
    new ButtonBuilder()
      .setCustomId('shop_close')
      .setLabel('Tutup')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
}

function buildDetailRows(itemKey, item, userData, hasDashboard, disabled = false) {
  const money = toNonNegNum(userData.money);
  const owned = toNonNegNum(userData[itemKey]);
  const maxBuy = getMaxBuy(money, item);
  const rows = [];
  let addedNav = false;

  if (item.buyPrice) {
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('shop_buy_1')
          .setLabel('Beli 1')
          .setStyle(ButtonStyle.Success)
          .setDisabled(disabled || maxBuy < 1),
        new ButtonBuilder()
          .setCustomId('shop_buy_5')
          .setLabel('Beli 5')
          .setStyle(ButtonStyle.Success)
          .setDisabled(disabled || maxBuy < 5),
        new ButtonBuilder()
          .setCustomId('shop_buy_10')
          .setLabel('Beli 10')
          .setStyle(ButtonStyle.Success)
          .setDisabled(disabled || maxBuy < 10),
        new ButtonBuilder()
          .setCustomId('shop_buy_max')
          .setLabel(maxBuy >= 1 ? `Beli Max (${shortNum(maxBuy)})` : 'Beli Max')
          .setStyle(ButtonStyle.Primary)
          .setDisabled(disabled || maxBuy < 1),
        new ButtonBuilder()
          .setCustomId('shop_buy_custom')
          .setLabel('Beli Lain')
          .setEmoji('✏️')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(disabled || maxBuy < 1)
      )
    );
  }

  if (item.sellPrice) {
    const sellHalf = Math.floor(owned * 0.5);
    const navBtn = hasDashboard
      ? new ButtonBuilder()
          .setCustomId('shop_back')
          .setLabel('Daftar Toko')
          .setEmoji('↩️')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(disabled)
      : new ButtonBuilder()
          .setCustomId('shop_close')
          .setLabel('Tutup')
          .setEmoji('✖️')
          .setStyle(ButtonStyle.Danger)
          .setDisabled(disabled);

    addedNav = true;
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('shop_sell_1')
          .setLabel('Jual 1')
          .setStyle(ButtonStyle.Danger)
          .setDisabled(disabled || owned < 1),
        new ButtonBuilder()
          .setCustomId('shop_sell_50')
          .setLabel('Jual 50%')
          .setStyle(ButtonStyle.Danger)
          .setDisabled(disabled || sellHalf < 1),
        new ButtonBuilder()
          .setCustomId('shop_sell_all')
          .setLabel(owned >= 1 ? `Jual Semua (${shortNum(owned)})` : 'Jual Semua')
          .setStyle(ButtonStyle.Danger)
          .setDisabled(disabled || owned < 1),
        new ButtonBuilder()
          .setCustomId('shop_sell_custom')
          .setLabel('Jual Lain')
          .setEmoji('✏️')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(disabled || owned < 1),
        navBtn
      )
    );
  }

  if (!addedNav) {
    rows.push(
      new ActionRowBuilder().addComponents(
        hasDashboard
          ? new ButtonBuilder()
              .setCustomId('shop_back')
              .setLabel('Daftar Toko')
              .setEmoji('↩️')
              .setStyle(ButtonStyle.Secondary)
              .setDisabled(disabled)
          : new ButtonBuilder()
              .setCustomId('shop_close')
              .setLabel('Tutup')
              .setEmoji('✖️')
              .setStyle(ButtonStyle.Danger)
              .setDisabled(disabled)
      )
    );
  }

  return rows;
}

function buildConfirmButtons(hasBack, disabled = false) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('shop_confirm')
      .setLabel('Konfirmasi')
      .setEmoji('✅')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled)
  );
  if (hasBack) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('shop_confirm_back')
        .setLabel('Kembali')
        .setEmoji('↩️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    );
  }
  row.addComponents(
    new ButtonBuilder()
      .setCustomId('shop_close')
      .setLabel('Batal')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
  return row;
}

function buildShortageButtons(action, maxAvailable, disabled = false) {
  const row = new ActionRowBuilder();
  if (maxAvailable >= 1) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(action === 'buy' ? 'shop_buy_affordable' : 'shop_sell_owned')
        .setLabel(
          action === 'buy'
            ? `Beli Semampunya (${fmt(maxAvailable)})`
            : `Jual Semua (${fmt(maxAvailable)})`
        )
        .setEmoji(action === 'buy' ? '🛒' : '💵')
        .setStyle(action === 'buy' ? ButtonStyle.Success : ButtonStyle.Primary)
        .setDisabled(disabled)
    );
  }
  row.addComponents(
    new ButtonBuilder()
      .setCustomId('shop_close')
      .setLabel('Tutup')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );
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
  throw lastError || new Error('Gagal menyimpan transaksi ke database.');
}

async function executeTransaction(author, action, itemKey, requestedAmount, capToAvailable = false) {
  const item = shopItems[itemKey];
  if (!item) return { ok: false, reason: 'not_found' };

  const isBuy = action === 'buy';
  const unitPrice = isBuy ? item.buyPrice : item.sellPrice;
  if (!unitPrice || unitPrice <= 0) {
    return { ok: false, reason: isBuy ? 'not_buyable' : 'not_sellable' };
  }

  if (activeRequests.has(author.id)) {
    return { ok: false, reason: 'busy' };
  }

  activeRequests.add(author.id);
  try {
    const freshUser = await api.getUser(author.id, author.username);
    if (!freshUser || typeof freshUser !== 'object') {
      throw new Error('Data pengguna tidak valid.');
    }

    const moneyBefore = toNonNegNum(freshUser.money);
    const stockBefore = toNonNegNum(freshUser[itemKey]);
    const maxAvailable = isBuy ? getMaxBuy(moneyBefore, item) : stockBefore;

    const amount = capToAvailable
      ? Math.min(requestedAmount, maxAvailable)
      : requestedAmount;

    if (!Number.isSafeInteger(amount) || amount < 1) {
      return {
        ok: false,
        reason: isBuy ? 'no_money' : 'no_stock',
        freshUser,
        moneyBefore,
        stockBefore,
        maxAvailable,
        requested: requestedAmount
      };
    }

    if (!isSafeTotal(unitPrice, amount)) {
      return { ok: false, reason: 'overflow', freshUser };
    }

    if (isBuy && amount > maxAvailable) {
      return {
        ok: false,
        reason: 'no_money',
        freshUser,
        moneyBefore,
        stockBefore,
        maxAvailable,
        requested: amount
      };
    }

    if (!isBuy && amount > stockBefore) {
      return {
        ok: false,
        reason: 'no_stock',
        freshUser,
        moneyBefore,
        stockBefore,
        maxAvailable,
        requested: amount
      };
    }

    const total = unitPrice * amount;
    if (isBuy) {
      if (stockBefore + amount > Number.MAX_SAFE_INTEGER) {
        return { ok: false, reason: 'overflow', freshUser };
      }
      freshUser.money = moneyBefore - total;
      freshUser[itemKey] = stockBefore + amount;
    } else {
      if (moneyBefore + total > Number.MAX_SAFE_INTEGER) {
        return { ok: false, reason: 'overflow', freshUser };
      }
      freshUser[itemKey] = stockBefore - amount;
      freshUser.money = moneyBefore + total;
    }

    await saveUserWithRetry(author.id, freshUser);

    return {
      ok: true,
      freshUser,
      amount,
      total,
      moneyBefore,
      moneyAfter: freshUser.money,
      stockBefore,
      stockAfter: freshUser[itemKey]
    };
  } finally {
    activeRequests.delete(author.id);
  }
}

function attachCollector(replyMsg, author, prefix, initialState) {
  const state = {
    view: initialState.view, // 'dashboard' | 'detail' | 'confirm' | 'shortage'
    category: initialState.category || 'all',
    selectedKey: initialState.selectedKey || null,
    userData: initialState.userData,
    hasDashboard: Boolean(initialState.hasDashboard),
    pending: initialState.pending || null, // { action, amount, isAllHint, capToAvailable }
    shortage: initialState.shortage || null, // { action, requested, maxAvailable }
    activeModalId: null,
    busy: false,
    closed: false
  };

  const renderComponents = (disabled = false) => {
    if (state.view === 'shortage' && state.shortage) {
      return [buildShortageButtons(state.shortage.action, state.shortage.maxAvailable, disabled)];
    }
    if (state.view === 'confirm' && state.pending) {
      return [buildConfirmButtons(state.hasDashboard || Boolean(state.selectedKey), disabled)];
    }

    const rows = [];
    if (state.hasDashboard) {
      rows.push(buildSelectRow(state.userData, state.selectedKey, disabled));
    }

    if (state.view === 'dashboard') {
      rows.push(buildCategoryButtons(state.category, disabled));
    } else if (state.view === 'detail' && state.selectedKey) {
      rows.push(...buildDetailRows(state.selectedKey, shopItems[state.selectedKey], state.userData, state.hasDashboard, disabled));
    }
    return rows;
  };

  const renderEmbed = (notice = '') => {
    if (state.view === 'confirm' && state.pending && state.selectedKey) {
      return buildConfirmEmbed(
        author,
        state.pending.action,
        state.selectedKey,
        shopItems[state.selectedKey],
        state.pending.amount,
        state.userData,
        state.pending.isAllHint
      );
    }
    if (state.view === 'detail' && state.selectedKey) {
      return buildDetailEmbed(author, state.selectedKey, shopItems[state.selectedKey], state.userData, prefix, notice);
    }
    return buildDashboardEmbed(author, state.userData, state.category, prefix, notice);
  };

  const collector = replyMsg.createMessageComponentCollector({
    idle: COLLECTOR_IDLE_MS,
    time: COLLECTOR_MAX_MS
  });

  const runActionAndUpdate = async (interaction, action, amount, capToAvailable = false) => {
    const itemKey = state.selectedKey;
    const item = shopItems[itemKey];
    if (!item) return;

    const outcome = await executeTransaction(author, action, itemKey, amount, capToAvailable);

    if (!outcome.ok) {
      if (outcome.freshUser) state.userData = outcome.freshUser;

      let errText = '❌ Transaksi gagal diproses.';
      if (outcome.reason === 'busy') errText = '⏳ Transaksi lain sedang diproses, tunggu sebentar.';
      else if (outcome.reason === 'no_money') errText = `💰 Uangmu tidak cukup (maks. beli: \`${fmt(outcome.maxAvailable)}\`).`;
      else if (outcome.reason === 'no_stock') errText = `📦 Stok **${item.name}** tidak cukup (tersedia: \`${fmt(outcome.stockBefore)}\`).`;
      else if (outcome.reason === 'overflow') errText = '❌ Jumlah terlalu besar untuk diproses.';

      if (state.view === 'confirm' || state.view === 'shortage') {
        if (state.hasDashboard) {
          state.view = 'detail';
          state.pending = null;
          await interaction.editReply({
            embeds: [renderEmbed(errText)],
            components: renderComponents(false)
          });
        } else {
          state.closed = true;
          collector.stop('done');
          await interaction.editReply({ content: errText, embeds: [], components: [] });
        }
        return;
      }

      await interaction.editReply({
        embeds: [renderEmbed()],
        components: renderComponents(false)
      });
      await interaction.followUp({ content: errText, flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }

    state.userData = outcome.freshUser;
    const successEmbed = buildSuccessEmbed(author, action, itemKey, item, outcome);

    if (!state.hasDashboard) {
      state.closed = true;
      collector.stop('done');
      await interaction.editReply({
        content: null,
        embeds: [successEmbed],
        components: []
      });
      return;
    }

    state.view = 'detail';
    state.pending = null;
    await interaction.editReply({
      content: null,
      embeds: [successEmbed],
      components: renderComponents(false)
    });
  };

  collector.on('collect', async (interaction) => {
    if (interaction.user.id !== author.id) {
      return interaction.reply({
        content: 'Menu toko ini milik pemain lain!',
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }

    if (state.busy || state.closed) {
      return interaction.reply({
        content: '⏳ Masih memproses aksi sebelumnya, tunggu sebentar.',
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }

    // Modal harus dipanggil sebelum deferUpdate() dan tidak boleh menahan state.busy
    if (
      interaction.isButton() &&
      (interaction.customId === 'shop_buy_custom' || interaction.customId === 'shop_sell_custom')
    ) {
      if (!state.selectedKey) return;
      const isBuy = interaction.customId === 'shop_buy_custom';
      const action = isBuy ? 'buy' : 'sell';
      const item = shopItems[state.selectedKey];
      const maxAvail = isBuy
        ? getMaxBuy(toNonNegNum(state.userData.money), item)
        : toNonNegNum(state.userData[state.selectedKey]);

      const modalId = `shop_modal_${action}_${replyMsg.id}_${Date.now()}`;
      state.activeModalId = modalId;

      const modal = new ModalBuilder()
        .setCustomId(modalId)
        .setTitle(`${isBuy ? 'Beli' : 'Jual'} ${item.name}`.slice(0, 45))
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('shop_qty_input')
              .setLabel(`Maks. saat ini: ${fmt(maxAvail)} (mis: 5, 10k, 50%, all)`.slice(0, 45))
              .setPlaceholder('Masukkan jumlah...')
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
              .setMaxLength(32)
          )
        );

      try {
        await interaction.showModal(modal);
      } catch (err) {
        console.error('[SHOP MODAL OPEN ERROR]', err);
        return;
      }

      const submitted = await interaction.awaitModalSubmit({
        time: MODAL_TIMEOUT_MS,
        filter: i => i.customId === modalId && i.user.id === author.id
      }).catch(() => null);

      if (!submitted || state.activeModalId !== modalId) return;

      if (state.closed) {
        await submitted.reply({
          content: 'Sesi toko sudah berakhir. Buka kembali dengan `!shop`.',
          flags: MessageFlags.Ephemeral
        }).catch(() => {});
        return;
      }

      const rawVal = submitted.fields.getTextInputValue('shop_qty_input');
      const parsed = parseAmount(rawVal, maxAvail);
      if (parsed.error) {
        await submitted.reply({ content: `⚠️ ${parsed.error}`, flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      if (parsed.amount > maxAvail) {
        await submitted.reply({
          content: isBuy
            ? `💰 Uangmu tidak cukup (maks. beli: \`${fmt(maxAvail)}\`).`
            : `📦 Stok **${item.name}** tidak cukup (tersedia: \`${fmt(maxAvail)}\`).`,
          flags: MessageFlags.Ephemeral
        }).catch(() => {});
        return;
      }

      state.busy = true;
      try {
        await submitted.deferUpdate();
        await runActionAndUpdate(submitted, action, parsed.amount, false);
      } catch (err) {
        console.error('[SHOP MODAL EXEC ERROR]', err);
      } finally {
        state.busy = false;
      }
      return;
    }

    state.busy = true;
    try {
      if (interaction.isStringSelectMenu() && interaction.customId === 'shop_select') {
        const chosen = interaction.values[0];
        if (!shopItems[chosen]) return;
        state.activeModalId = null;
        state.selectedKey = chosen;
        state.pending = null;
        state.view = 'detail';
        await interaction.update({
          embeds: [renderEmbed()],
          components: renderComponents(false)
        });
        return;
      }

      if (!interaction.isButton()) return;
      const cid = interaction.customId;

      if (cid === 'shop_close') {
        state.closed = true;
        state.activeModalId = null;
        collector.stop('closed');
        await interaction.update({
          components: renderComponents(true)
        });
        return;
      }

      if (cid === 'shop_back') {
        state.activeModalId = null;
        state.view = 'dashboard';
        state.selectedKey = null;
        state.pending = null;
        await interaction.update({
          embeds: [renderEmbed()],
          components: renderComponents(false)
        });
        return;
      }

      if (cid === 'shop_confirm_back') {
        state.activeModalId = null;
        state.pending = null;
        state.view = state.selectedKey ? 'detail' : 'dashboard';
        await interaction.update({
          embeds: [renderEmbed()],
          components: renderComponents(false)
        });
        return;
      }

      if (cid.startsWith('shop_cat_')) {
        state.category = cid.replace('shop_cat_', '');
        state.view = 'dashboard';
        await interaction.update({
          embeds: [renderEmbed()],
          components: renderComponents(false)
        });
        return;
      }

      if (cid === 'shop_confirm' && state.pending) {
        await interaction.deferUpdate();
        await runActionAndUpdate(
          interaction,
          state.pending.action,
          state.pending.amount,
          Boolean(state.pending.capToAvailable)
        );
        return;
      }

      if (cid === 'shop_buy_affordable' && state.shortage) {
        await interaction.deferUpdate();
        await runActionAndUpdate(interaction, 'buy', state.shortage.requested, true);
        return;
      }

      if (cid === 'shop_sell_owned' && state.shortage) {
        await interaction.deferUpdate();
        await runActionAndUpdate(interaction, 'sell', state.shortage.requested, true);
        return;
      }

      if (!state.selectedKey) return;
      const itemKey = state.selectedKey;
      const item = shopItems[itemKey];
      const money = toNonNegNum(state.userData.money);
      const owned = toNonNegNum(state.userData[itemKey]);

      if (cid === 'shop_buy_1' || cid === 'shop_buy_5' || cid === 'shop_buy_10') {
        const qty = Number(cid.split('_')[2]);
        await interaction.deferUpdate();
        await runActionAndUpdate(interaction, 'buy', qty, false);
        return;
      }

      if (cid === 'shop_buy_max') {
        const maxBuy = getMaxBuy(money, item);
        if (maxBuy < 1) {
          return interaction.reply({ content: '💰 Uangmu tidak cukup.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        state.pending = { action: 'buy', amount: maxBuy, isAllHint: true, capToAvailable: true };
        state.view = 'confirm';
        await interaction.update({
          embeds: [renderEmbed()],
          components: renderComponents(false)
        });
        return;
      }

      if (cid === 'shop_sell_1' || cid === 'shop_sell_50') {
        const qty = cid === 'shop_sell_1' ? 1 : Math.floor(owned * 0.5);
        await interaction.deferUpdate();
        await runActionAndUpdate(interaction, 'sell', qty, false);
        return;
      }

      if (cid === 'shop_sell_all') {
        if (owned < 1) {
          return interaction.reply({ content: '📦 Stok item ini kosong.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        if (INSTANT_SELL_ALL_KEYS.has(itemKey)) {
          await interaction.deferUpdate();
          await runActionAndUpdate(interaction, 'sell', owned, true);
          return;
        }
        state.pending = { action: 'sell', amount: owned, isAllHint: true, capToAvailable: true };
        state.view = 'confirm';
        await interaction.update({
          embeds: [renderEmbed()],
          components: renderComponents(false)
        });
      }
    } catch (err) {
      console.error('[SHOP INTERACTION ERROR]', err);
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
      await replyMsg.edit({
        components: renderComponents(true)
      });
    } catch (err) {
      if (err?.code !== 10008) {
        console.error('[SHOP END ERROR]', err.message);
      }
    }
  });
}

export default {
  prefix: 'shop',
  category: 'rpg',
  aliases: ['toko', 'buy', 'sell'],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const prefix = config.prefix || '!';
    const invokedCmd = message.content.slice(prefix.length).trim().split(/\s+/)[0]?.toLowerCase() || 'shop';
    const author = message.author;

    let action = null;
    let restArgs = [];

    if (invokedCmd === 'buy' || invokedCmd === 'sell') {
      action = invokedCmd;
      restArgs = args;
    } else {
      const first = args[0]?.toLowerCase();
      if (first === 'buy' || first === 'beli') {
        action = 'buy';
        restArgs = args.slice(1);
      } else if (first === 'sell' || first === 'jual') {
        action = 'sell';
        restArgs = args.slice(1);
      } else {
        restArgs = args;
      }
    }

    try {
      message.channel?.sendTyping?.().catch(() => {});

      // Mode Dashboard (!shop, !toko, !shop bahan/util/rare, atau !buy/!sell tanpa argumen)
      if (!action) {
        const sub = restArgs[0]?.toLowerCase();

        // Shortcut !shop <nama_item> -> langsung buka detail item
        const directItem = sub ? resolveItemKey(sub) : null;
        if (directItem) {
          const userData = await api.getUser(author.id, author.username);
          if (!userData || typeof userData !== 'object') throw new Error('Data pengguna tidak valid.');

          const replyMsg = await message.reply({
            embeds: [buildDetailEmbed(author, directItem, shopItems[directItem], userData, prefix)],
            components: [
              buildSelectRow(userData, directItem, false),
              ...buildDetailRows(directItem, shopItems[directItem], userData, true, false)
            ]
          });
          attachCollector(replyMsg, author, prefix, {
            view: 'detail',
            selectedKey: directItem,
            userData,
            hasDashboard: true
          });
          return;
        }

        const category = GROUP_ALIASES[sub] || 'all';
        const userData = await api.getUser(author.id, author.username);
        if (!userData || typeof userData !== 'object') throw new Error('Data pengguna tidak valid.');

        const replyMsg = await message.reply({
          embeds: [buildDashboardEmbed(author, userData, category, prefix)],
          components: [buildSelectRow(userData, null, false), buildCategoryButtons(category, false)]
        });

        attachCollector(replyMsg, author, prefix, {
          view: 'dashboard',
          category,
          selectedKey: null,
          userData,
          hasDashboard: true
        });
        return;
      }

      // !buy atau !sell tanpa item -> buka menu toko dengan petunjuk
      if (restArgs.length === 0) {
        const userData = await api.getUser(author.id, author.username);
        if (!userData || typeof userData !== 'object') throw new Error('Data pengguna tidak valid.');

        const hint = action === 'buy'
          ? `Pilih item di menu untuk membeli, atau ketik \`${prefix}buy potion 5\`.`
          : `Pilih item di menu untuk menjual, atau ketik \`${prefix}sell sampah all\`.`;

        const replyMsg = await message.reply({
          embeds: [buildDashboardEmbed(author, userData, 'all', prefix, hint)],
          components: [buildSelectRow(userData, null, false), buildCategoryButtons('all', false)]
        });

        attachCollector(replyMsg, author, prefix, {
          view: 'dashboard',
          category: 'all',
          selectedKey: null,
          userData,
          hasDashboard: true
        });
        return;
      }

      // Parsing fleksibel: <item> [jumlah] ATAU [jumlah] <item>
      const argA = restArgs[0];
      const argB = restArgs[1];
      let itemKey = resolveItemKey(argA);
      let rawQty = argB;

      if (!itemKey && argB && resolveItemKey(argB)) {
        itemKey = resolveItemKey(argB);
        rawQty = argA;
      }

      if (!itemKey) {
        const wrong = looksLikeAmount(argA) && argB ? argB : argA;
        return message.reply(
          `❌ Item **${wrong}** tidak ditemukan di toko.\nKetik \`${prefix}shop\` untuk melihat daftar item dan kata kuncinya.`
        );
      }

      const item = shopItems[itemKey];
      const isBuy = action === 'buy';
      if (isBuy && !item.buyPrice) {
        return message.reply(`❌ Kamu tidak bisa membeli **${item.emoji} ${item.name}**.`);
      }
      if (!isBuy && !item.sellPrice) {
        return message.reply(`❌ Kamu tidak bisa menjual **${item.emoji} ${item.name}**.`);
      }

      // Jika jumlah tidak ditulis -> default 1. Jika ditulis tapi tidak valid -> tolak!
      const syntaxCheck = rawQty !== undefined ? parseAmount(rawQty, null) : { amount: 1 };
      if (syntaxCheck.error) {
        return message.reply(`⚠️ ${syntaxCheck.error}`);
      }

      // Jika menggunakan "all"/"max"/"%" -> butuh konfirmasi (kecuali jual sampah all)
      const needsConfirm = (syntaxCheck.isAll || syntaxCheck.isPercent) &&
        !(action === 'sell' && INSTANT_SELL_ALL_KEYS.has(itemKey));

      if (syntaxCheck.isAll || syntaxCheck.isPercent) {
        const userData = await api.getUser(author.id, author.username);
        if (!userData || typeof userData !== 'object') throw new Error('Data pengguna tidak valid.');

        const money = toNonNegNum(userData.money);
        const owned = toNonNegNum(userData[itemKey]);
        const maxAvail = isBuy ? getMaxBuy(money, item) : owned;

        const finalParsed = parseAmount(rawQty, maxAvail);
        if (finalParsed.error) {
          return message.reply(`❌ ${finalParsed.error}`);
        }

        if (needsConfirm) {
          const replyMsg = await message.reply({
            embeds: [buildConfirmEmbed(author, action, itemKey, item, finalParsed.amount, userData, Boolean(finalParsed.isAll))],
            components: [buildConfirmButtons(false, false)]
          });
          attachCollector(replyMsg, author, prefix, {
            view: 'confirm',
            selectedKey: itemKey,
            userData,
            hasDashboard: false,
            pending: {
              action,
              amount: finalParsed.amount,
              isAllHint: Boolean(finalParsed.isAll),
              capToAvailable: true
            }
          });
          return;
        }

        const outcome = await executeTransaction(author, action, itemKey, finalParsed.amount, true);
        if (!outcome.ok) {
          if (outcome.reason === 'busy') return message.reply('⏳ Transaksi sebelumnya masih diproses, tunggu sebentar.');
          return message.reply(isBuy ? '💰 Uangmu tidak cukup.' : `📦 Stok **${item.name}** kamu tidak cukup.`);
        }
        return message.reply({ embeds: [buildSuccessEmbed(author, action, itemKey, item, outcome)] });
      }

      // Eksekusi langsung untuk jumlah angka pasti
      const outcome = await executeTransaction(author, action, itemKey, syntaxCheck.amount, false);
      if (!outcome.ok) {
        if (outcome.reason === 'busy') {
          return message.reply('⏳ Transaksi sebelumnya masih diproses, tunggu sebentar.');
        }
        if (outcome.reason === 'overflow') {
          return message.reply('❌ Jumlah transaksi terlalu besar untuk diproses.');
        }

        const maxAvail = outcome.maxAvailable || 0;
        const shortageEmbed = buildShortageEmbed(
          author,
          action,
          itemKey,
          item,
          syntaxCheck.amount,
          maxAvail,
          outcome.moneyBefore || 0,
          outcome.stockBefore || 0
        );

        const replyMsg = await message.reply({
          embeds: [shortageEmbed],
          components: maxAvail >= 1 ? [buildShortageButtons(action, maxAvail, false)] : []
        });

        if (maxAvail >= 1) {
          attachCollector(replyMsg, author, prefix, {
            view: 'shortage',
            selectedKey: itemKey,
            userData: outcome.freshUser,
            hasDashboard: false,
            shortage: {
              action,
              requested: syntaxCheck.amount,
              maxAvailable: maxAvail
            }
          });
        }
        return;
      }

      await message.reply({ embeds: [buildSuccessEmbed(author, action, itemKey, item, outcome)] });
    } catch (error) {
      console.error('[SHOP CMD ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan saat memproses toko: ${error.message}`).catch(() => {});
    }
  },
  shopItems
};