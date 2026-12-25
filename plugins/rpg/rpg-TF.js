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

const activeTransfers = new Set(); // Lock pengirim & penerima agar tidak race condition

const COLLECTOR_IDLE_MS = 90 * 1000;
const COLLECTOR_MAX_MS = 5 * 60 * 1000;
const MODAL_TIMEOUT_MS = 60 * 1000;

const transferableItems = {
  money: { name: 'Money', emoji: '💰', group: 'core' },
  limit: { name: 'Limit', emoji: '🎟️', group: 'core' },
  atm: { name: 'Tabungan (ATM)', emoji: '💳', group: 'core' },
  potion: { name: 'Potion', emoji: '🧪', group: 'core' },
  diamond: { name: 'Diamond', emoji: '💎', group: 'core' },
  emerald: { name: 'Emerald', emoji: '❇️', group: 'core' },
  mythic: { name: 'Mythic Crate', emoji: '✨', group: 'core' },
  legendary: { name: 'Legendary Crate', emoji: '👑', group: 'core' },
  common: { name: 'Common Crate', emoji: '📦', group: 'material' },
  uncommon: { name: 'Uncommon Crate', emoji: '🎁', group: 'material' },
  string: { name: 'String', emoji: '🕸️', group: 'material' },
  kayu: { name: 'Kayu', emoji: '🪵', group: 'material' },
  batu: { name: 'Batu', emoji: '🪨', group: 'material' },
  iron: { name: 'Besi', emoji: '🔩', group: 'material' },
  sampah: { name: 'Sampah', emoji: '🗑️', group: 'material' }
};

const ITEM_ALIASES = {
  uang: 'money',
  duit: 'money',
  saldo: 'money',
  cash: 'money',
  tiket: 'limit',
  bank: 'atm',
  tabungan: 'atm',
  pot: 'potion',
  dm: 'diamond',
  berlian: 'diamond',
  emerald: 'emerald',
  commoncrate: 'common',
  uncommoncrate: 'uncommon',
  mythiccrate: 'mythic',
  legendarycrate: 'legendary',
  leg: 'legendary',
  benang: 'string',
  tali: 'string',
  wood: 'kayu',
  stone: 'batu',
  besi: 'iron',
  trash: 'sampah'
};

const MENTION_REGEX = /^<@!?(\d{17,20})>$/;
const ALL_KEYWORDS = new Set(['all', 'semua', 'max', 'habis']);

function toNonNegNum(value) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function fmt(value) {
  return Math.floor(Number(value ?? 0)).toLocaleString('id-ID');
}

function resolveItemKey(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return null;
  if (transferableItems[clean]) return clean;
  if (ITEM_ALIASES[clean]) return ITEM_ALIASES[clean];
  return null;
}

function parseAmount(raw, available = null) {
  const text = String(raw || '').trim().toLowerCase();
  if (!text) return { error: 'Jumlah transfer belum diisi.' };

  if (ALL_KEYWORDS.has(text)) {
    if (available === null) return { isAll: true, amount: null };
    if (available <= 0) return { error: 'Stok item tersebut kosong (`0`).' };
    return { isAll: true, amount: Math.floor(available) };
  }

  // Dukungan persentase (misal: 50%, 25%)
  const pctMatch = text.match(/^(\d+(?:[.,]\d+)?)%$/);
  if (pctMatch) {
    const pct = Number(pctMatch[1].replace(',', '.'));
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
      return { error: 'Persentase harus berada di antara `1%` sampai `100%`.' };
    }
    if (available === null) return { isPercent: true, percent: pct, amount: null };
    const calculated = Math.floor((available * pct) / 100);
    if (calculated <= 0) return { error: `Hasil **${pct}%** dari stok \`${fmt(available)}\` kurang dari \`1\`.` };
    return { isPercent: true, percent: pct, amount: calculated };
  }

  // Dukungan akhiran singkat (10k, 1.5jt, 2m, 500rb, 1b)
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
      return { error: 'Jumlah transfer tidak valid atau terlalu besar.' };
    }
    const rounded = Math.round(rawResult);
    if (Math.abs(rawResult - rounded) > 1e-6) {
      return { error: 'Jumlah transfer hasil konversi harus berupa angka bulat.' };
    }
    return { amount: rounded };
  }

  // Angka bulat murni atau dengan pemisah ribuan (1000, 1.000, 1,000)
  if (/^\d+$/.test(text) || /^\d{1,3}([.,]\d{3})+$/.test(text)) {
    const normalized = text.replace(/[.,]/g, '');
    const value = Number(normalized);
    if (!Number.isSafeInteger(value) || value <= 0) {
      return { error: 'Jumlah transfer harus angka bulat lebih dari `0`.' };
    }
    return { amount: value };
  }

  return {
    error: `Format jumlah \`${raw}\` tidak valid. Contoh: \`1000\`, \`1.000\`, \`10k\`, \`1.5jt\`, \`50%\`, atau \`all\`.`
  };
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

async function resolveTarget(message, args) {
  const mentionIds = [];
  const cleanArgs = [];

  for (const token of args) {
    const match = token.match(MENTION_REGEX);
    if (match) {
      mentionIds.push(match[1]);
    } else {
      cleanArgs.push(token);
    }
  }

  const uniqueIds = [...new Set(mentionIds)];
  if (uniqueIds.length > 1) {
    return { error: 'Hanya bisa mentransfer ke **1 pengguna** dalam satu perintah.' };
  }

  if (uniqueIds.length === 1) {
    const targetId = uniqueIds[0];
    let targetUser = message.mentions.users.get(targetId) || null;
    if (!targetUser) {
      targetUser = await message.client.users.fetch(targetId).catch(() => null);
    }
    if (!targetUser) {
      return { error: 'Pengguna yang di-mention tidak ditemukan.' };
    }
    return { targetUser, cleanArgs, source: 'mention' };
  }

  // Fallback: deteksi reply pesan jika tidak ada @mention di argumen
  if (message.reference?.messageId) {
    const replied = await message.fetchReference().catch(() => null);
    if (replied?.author) {
      return { targetUser: replied.author, cleanArgs, source: 'reply' };
    }
  }

  return { targetUser: null, cleanArgs, source: null };
}

function buildHelpEmbed(author, userData, invoked) {
  const entries = Object.entries(transferableItems);
  const formatLine = ([key, meta]) => {
    const stock = userData ? ` — \`${fmt(toNonNegNum(userData[key]))}\`` : '';
    return `${meta.emoji} \`${key}\` (${meta.name})${stock}`;
  };

  const coreLines = entries.filter(([, m]) => m.group === 'core').map(formatLine);
  const matLines = entries.filter(([, m]) => m.group === 'material').map(formatLine);

  return new EmbedBuilder()
    .setColor(0x3498db)
    .setAuthor({
      name: `Panduan Transfer • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setDescription(
      `Format utama: \`${invoked} <item> <jumlah> @user\` *(urutan bebas, bisa juga reply pesan target)*.\n` +
      `Atau cukup ketik \`${invoked} @user\` untuk membuka menu transfer interaktif!`
    )
    .addFields(
      { name: '💎 Ekonomi & Langka', value: coreLines.join('\n'), inline: true },
      { name: '📦 Crate & Bahan', value: matLines.join('\n'), inline: true },
      {
        name: '⚡ Contoh Cepat',
        value:
          `• \`${invoked} money 10k @user\` *(support \`k\`, \`rb\`, \`jt\`, \`m\`, \`%\`, \`all\`)*\n` +
          `• \`${invoked} @user besi 50\` *(alias Indonesia seperti \`uang\`, \`besi\`, \`bank\`)*\n` +
          `• \`${invoked} money 50%\` *(sambil reply pesan penerima)*\n` +
          `• \`${invoked} @user\` *(pilih item & jumlah lewat menu tombol)*`,
        inline: false
      }
    )
    .setFooter({ text: 'Angka di sebelah kanan menunjukkan stok milikmu saat ini.' });
}

function buildWizardEmbed(author, targetUser, senderData, selectedKey = null, notice = '') {
  const item = selectedKey ? transferableItems[selectedKey] : null;
  const stock = selectedKey ? toNonNegNum(senderData[selectedKey]) : 0;

  const lines = [
    `👤 **Penerima:** ${targetUser} (\`${targetUser.username}\`)`
  ];
  if (notice) lines.push(`\n${notice}`);

  if (!item) {
    lines.push('\nPilih item yang ingin dikirim melalui menu dropdown di bawah.');
  } else {
    lines.push(`\n${item.emoji} **Item Terpilih:** ${item.name} (\`${selectedKey}\`)`);
    lines.push(`📦 **Stok Kamu:** \`${fmt(stock)}\``);
    lines.push(
      stock > 0
        ? 'Pilih nominal cepat di tombol bawah atau klik **Jumlah Lain** untuk mengetik angka.'
        : '⚠️ Stok item ini sedang kosong (`0`). Pilih item lain di menu.'
    );
  }

  return new EmbedBuilder()
    .setColor(0x3498db)
    .setAuthor({
      name: `Transfer Item • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setDescription(lines.join('\n'))
    .setFooter({ text: 'Tidak ada item yang dikirim sebelum kamu menekan Konfirmasi.' });
}

function buildConfirmEmbed(author, targetUser, itemKey, amount, currentStock, isAllHint = false) {
  const item = transferableItems[itemKey];
  const remaining = Math.max(0, currentStock - amount);

  const lines = [
    `👤 **Penerima:** ${targetUser} (\`${targetUser.username}\`)`,
    `${item.emoji} **Item:** ${item.name} (\`${itemKey}\`)`,
    `📤 **Jumlah Kirim:** **\`${fmt(amount)}\`**${isAllHint ? ' *(Semua stok)*' : ''}`,
    `💼 **Sisa Stokmu:** \`${fmt(currentStock)}\` → **\`${fmt(remaining)}\`**`
  ];

  return new EmbedBuilder()
    .setColor(0xf39c12)
    .setAuthor({
      name: `Konfirmasi Transfer • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('⚠️ Pastikan Data Transfer Sudah Benar')
    .setDescription(lines.join('\n'))
    .setFooter({ text: 'Transfer tidak bisa dibatalkan setelah dikirim.' });
}

function buildSuccessEmbed(author, targetUser, itemKey, amount, senderBefore, senderAfter) {
  const item = transferableItems[itemKey];

  return new EmbedBuilder()
    .setColor(0x2ecc71)
    .setAuthor({
      name: `Transfer Berhasil • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setDescription(
      `${item.emoji} Berhasil mentransfer **\`${fmt(amount)}\` ${item.name}** ke ${targetUser}!`
    )
    .addFields(
      {
        name: `📤 Pengirim (${author.username})`,
        value: `\`${fmt(senderBefore)}\` → **\`${fmt(senderAfter)}\`**`,
        inline: true
      },
      {
        name: `📥 Penerima (${targetUser.username})`,
        value: `**\`+${fmt(amount)}\`** ${item.name}`,
        inline: true
      }
    )
    .setTimestamp();
}

function buildSelectRow(senderData, selectedKey = null, disabled = false) {
  const options = Object.entries(transferableItems).map(([key, meta]) => {
    const stock = toNonNegNum(senderData[key]);
    return {
      label: `${meta.name} (${fmt(stock)})`.slice(0, 100),
      value: key,
      emoji: meta.emoji,
      description: stock > 0 ? `Ketik/kirim: ${key} • Stok: ${fmt(stock)}`.slice(0, 100) : 'Stok kosong (0)',
      default: key === selectedKey
    };
  });

  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('tf_select')
      .setPlaceholder('Pilih item yang ingin ditransfer...')
      .setDisabled(disabled)
      .addOptions(options)
  );
}

function buildAmountButtons(stock, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('tf_pct_25')
      .setLabel('25%')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled || Math.floor(stock * 0.25) < 1),
    new ButtonBuilder()
      .setCustomId('tf_pct_50')
      .setLabel('50%')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled || Math.floor(stock * 0.5) < 1),
    new ButtonBuilder()
      .setCustomId('tf_pct_100')
      .setLabel('Semua')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled || stock < 1),
    new ButtonBuilder()
      .setCustomId('tf_custom')
      .setLabel('Jumlah Lain')
      .setEmoji('✏️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled || stock < 1),
    new ButtonBuilder()
      .setCustomId('tf_cancel')
      .setLabel('Batal')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
}

function buildCancelOnlyRow(disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('tf_cancel')
      .setLabel('Batal')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
}

function buildConfirmButtons(hasBack, disabled = false) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('tf_confirm')
      .setLabel('Kirim Sekarang')
      .setEmoji('✈️')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled)
  );

  if (hasBack) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('tf_back')
        .setLabel('Ubah')
        .setEmoji('↩️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    );
  }

  row.addComponents(
    new ButtonBuilder()
      .setCustomId('tf_cancel')
      .setLabel('Batal')
      .setStyle(ButtonStyle.Danger)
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
  throw lastError || new Error('Gagal menyimpan data ke database.');
}

async function executeTransfer(senderUser, targetUser, itemKey, amount) {
  const senderId = senderUser.id;
  const receiverId = targetUser.id;

  if (activeTransfers.has(senderId) || activeTransfers.has(receiverId)) {
    return { ok: false, reason: 'busy' };
  }

  activeTransfers.add(senderId);
  activeTransfers.add(receiverId);

  const txId = `TF-${Date.now().toString(36).toUpperCase()}`;

  try {
    const [senderData, receiverData] = await Promise.all([
      api.getUser(senderId, senderUser.username),
      api.getUser(receiverId, targetUser.username)
    ]);

    if (!senderData || typeof senderData !== 'object' || !receiverData || typeof receiverData !== 'object') {
      throw new Error('Data pengguna tidak valid.');
    }

    const senderBefore = toNonNegNum(senderData[itemKey]);
    if (senderBefore < amount) {
      return { ok: false, reason: 'insufficient', available: senderBefore, senderData };
    }

    const senderAfter = senderBefore - amount;
    senderData[itemKey] = senderAfter;

    // Langkah 1: Potong pengirim dulu (jika gagal, tidak ada yang berubah)
    await saveUserWithRetry(senderId, senderData);

    // Langkah 2: Tambah ke penerima (jika gagal setelah retry, rollback pengirim)
    try {
      const receiverBefore = toNonNegNum(receiverData[itemKey]);
      receiverData[itemKey] = receiverBefore + amount;
      await saveUserWithRetry(receiverId, receiverData);
    } catch (receiverErr) {
      console.error(
        `[TRANSFER ERROR] ${txId} gagal kredit penerima (${receiverId}), mencoba rollback pengirim (${senderId})...`,
        receiverErr
      );
      try {
        const freshSender = await api.getUser(senderId, senderUser.username);
        freshSender[itemKey] = toNonNegNum(freshSender[itemKey]) + amount;
        await saveUserWithRetry(senderId, freshSender);
      } catch (rollbackErr) {
        console.error(
          `[TRANSFER CRITICAL ROLLBACK FAILED] ${txId} sender=${senderId} receiver=${receiverId} item=${itemKey} amount=${amount}`,
          rollbackErr
        );
        throw new Error(
          `Transfer gagal dan rollback otomatis gagal (${txId}). Segera laporkan kode ini ke admin.`
        );
      }
      throw new Error(
        `Gagal mengirim ke ${targetUser.username}. Saldo kamu sudah dikembalikan otomatis (${txId}).`
      );
    }

    return { ok: true, senderBefore, senderAfter, txId };
  } finally {
    activeTransfers.delete(senderId);
    activeTransfers.delete(receiverId);
  }
}

function attachCollector(replyMsg, author, targetUser, initialState) {
  const state = {
    view: initialState.view, // 'wizard' | 'confirm'
    selectedKey: initialState.selectedKey || null,
    amount: initialState.amount || null,
    isAllHint: Boolean(initialState.isAllHint),
    senderData: initialState.senderData,
    hasWizard: Boolean(initialState.hasWizard),
    activeModalId: null,
    busy: false,
    closed: false
  };

  const renderComponents = (disabled = false) => {
    if (state.view === 'confirm') {
      return [buildConfirmButtons(state.hasWizard, disabled)];
    }
    const rows = [buildSelectRow(state.senderData, state.selectedKey, disabled)];
    if (state.selectedKey) {
      rows.push(buildAmountButtons(toNonNegNum(state.senderData[state.selectedKey]), disabled));
    } else {
      rows.push(buildCancelOnlyRow(disabled));
    }
    return rows;
  };

  const renderEmbed = (notice = '') => {
    if (state.view === 'confirm' && state.selectedKey && state.amount) {
      return buildConfirmEmbed(
        author,
        targetUser,
        state.selectedKey,
        state.amount,
        toNonNegNum(state.senderData[state.selectedKey]),
        state.isAllHint
      );
    }
    return buildWizardEmbed(author, targetUser, state.senderData, state.selectedKey, notice);
  };

  const collector = replyMsg.createMessageComponentCollector({
    idle: COLLECTOR_IDLE_MS,
    time: COLLECTOR_MAX_MS
  });

  collector.on('collect', async (interaction) => {
    if (interaction.user.id !== author.id) {
      return interaction.reply({
        content: 'Menu transfer ini milik pemain lain!',
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }

    if (state.busy || state.closed) {
      return interaction.reply({
        content: '⏳ Masih memproses aksi sebelumnya, tunggu sebentar.',
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }

    // Modal harus dipanggil sebelum deferUpdate()
    if (interaction.isButton() && interaction.customId === 'tf_custom') {
      if (!state.selectedKey) return;
      const item = transferableItems[state.selectedKey];
      const stock = toNonNegNum(state.senderData[state.selectedKey]);
      const modalId = `tf_modal_${replyMsg.id}_${Date.now()}`;
      state.activeModalId = modalId;

      const modal = new ModalBuilder()
        .setCustomId(modalId)
        .setTitle(`Jumlah ${item.name}`.slice(0, 45))
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('tf_amount_input')
              .setLabel(`Stok tersedia: ${fmt(stock)} (mis: 500, 10k, 50%)`.slice(0, 45))
              .setPlaceholder('Contoh: 1000, 10k, 1.5jt, 50%, atau all')
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
              .setMaxLength(32)
          )
        );

      try {
        await interaction.showModal(modal);
      } catch (err) {
        console.error('[TRANSFER MODAL OPEN ERROR]', err);
        return;
      }

      const submitted = await interaction.awaitModalSubmit({
        time: MODAL_TIMEOUT_MS,
        filter: i => i.customId === modalId && i.user.id === author.id
      }).catch(() => null);

      if (!submitted || state.activeModalId !== modalId) return;

      if (state.closed) {
        await submitted.reply({
          content: 'Sesi transfer sudah berakhir. Jalankan perintah `!tf` lagi.',
          flags: MessageFlags.Ephemeral
        }).catch(() => {});
        return;
      }

      const rawVal = submitted.fields.getTextInputValue('tf_amount_input');
      const parsed = parseAmount(rawVal, stock);
      if (parsed.error) {
        await submitted.reply({ content: `⚠️ ${parsed.error}`, flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      if (parsed.amount > stock) {
        await submitted.reply({
          content: `❌ Stok **${item.name}** tidak cukup (tersedia: \`${fmt(stock)}\`).`,
          flags: MessageFlags.Ephemeral
        }).catch(() => {});
        return;
      }

      state.amount = parsed.amount;
      state.isAllHint = Boolean(parsed.isAll);
      state.view = 'confirm';

      try {
        await submitted.deferUpdate();
        await replyMsg.edit({
          embeds: [renderEmbed()],
          components: renderComponents(false)
        });
      } catch (err) {
        if (err?.code !== 10008) console.error('[TRANSFER MODAL UPDATE ERROR]', err);
      }
      return;
    }

    state.busy = true;
    try {
      if (interaction.isStringSelectMenu() && interaction.customId === 'tf_select') {
        const chosen = interaction.values[0];
        if (!transferableItems[chosen]) return;
        state.activeModalId = null;
        state.selectedKey = chosen;
        state.amount = null;
        state.isAllHint = false;
        state.view = 'wizard';

        await interaction.update({
          embeds: [renderEmbed()],
          components: renderComponents(false)
        });
        return;
      }

      if (!interaction.isButton()) return;

      if (interaction.customId === 'tf_cancel') {
        state.closed = true;
        state.activeModalId = null;
        collector.stop('cancelled');
        await interaction.update({
          embeds: [
            new EmbedBuilder()
              .setColor(0x95a5a6)
              .setTitle('❌ Transfer Dibatalkan')
              .setDescription('Tidak ada saldo atau item yang berpindah.')
              .setFooter({ text: author.username })
          ],
          components: renderComponents(true)
        });
        return;
      }

      if (interaction.customId === 'tf_back') {
        state.activeModalId = null;
        state.view = 'wizard';
        state.amount = null;
        state.isAllHint = false;
        await interaction.update({
          embeds: [renderEmbed()],
          components: renderComponents(false)
        });
        return;
      }

      if (
        interaction.customId === 'tf_pct_25' ||
        interaction.customId === 'tf_pct_50' ||
        interaction.customId === 'tf_pct_100'
      ) {
        if (!state.selectedKey) return;
        const stock = toNonNegNum(state.senderData[state.selectedKey]);
        const pct = interaction.customId === 'tf_pct_25' ? 0.25 : interaction.customId === 'tf_pct_50' ? 0.5 : 1;
        const calcAmount = Math.floor(stock * pct);
        if (calcAmount < 1) {
          return interaction.reply({
            content: '⚠️ Stok tidak mencukupi untuk persentase tersebut.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        state.activeModalId = null;
        state.amount = calcAmount;
        state.isAllHint = pct === 1;
        state.view = 'confirm';

        await interaction.update({
          embeds: [renderEmbed()],
          components: renderComponents(false)
        });
        return;
      }

      if (interaction.customId === 'tf_confirm') {
        if (!state.selectedKey || !state.amount) return;
        await interaction.deferUpdate();

        const outcome = await executeTransfer(author, targetUser, state.selectedKey, state.amount);

        if (!outcome.ok) {
          if (outcome.reason === 'busy') {
            await interaction.followUp({
              content: '⏳ Ada transaksi lain yang sedang diproses pada akunmu atau penerima. Coba lagi sebentar.',
              flags: MessageFlags.Ephemeral
            }).catch(() => {});
            return;
          }

          if (outcome.senderData) state.senderData = outcome.senderData;
          const item = transferableItems[state.selectedKey];
          const msg = `❌ Stok **${item.name}** tidak cukup (tersedia sekarang: \`${fmt(outcome.available)}\`).`;

          if (state.hasWizard) {
            state.view = 'wizard';
            state.amount = null;
            await interaction.editReply({
              embeds: [renderEmbed(msg)],
              components: renderComponents(false)
            });
          } else {
            state.closed = true;
            collector.stop('insufficient');
            await interaction.editReply({
              content: msg,
              embeds: [],
              components: []
            });
          }
          return;
        }

        state.closed = true;
        collector.stop('done');
        await interaction.editReply({
          content: null,
          embeds: [buildSuccessEmbed(author, targetUser, state.selectedKey, state.amount, outcome.senderBefore, outcome.senderAfter)],
          components: []
        });
      }
    } catch (err) {
      console.error('[TRANSFER INTERACTION ERROR]', err);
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
    if (state.closed || reason === 'done' || reason === 'cancelled' || reason === 'insufficient') return;
    state.closed = true;
    state.activeModalId = null;
    try {
      await replyMsg.edit({
        components: renderComponents(true)
      });
    } catch (err) {
      if (err?.code !== 10008) {
        console.error('[TRANSFER END ERROR]', err.message);
      }
    }
  });
}

export default {
  prefix: 'transfer',
  category: 'economy',
  aliases: ['tf'],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!transfer';
    const author = message.author;

    try {
      if (args.length === 1 && /^(help|list|-h)$/i.test(args[0])) {
        message.channel?.sendTyping?.().catch(() => {});
        const userData = await api.getUser(author.id, author.username).catch(() => null);
        return message.reply({ embeds: [buildHelpEmbed(author, userData, invoked)] });
      }

      const resolved = await resolveTarget(message, args);
      if (resolved.error) {
        return message.reply(`⚠️ ${resolved.error}`);
      }

      const { targetUser, cleanArgs } = resolved;

      // Tanpa target dan tanpa argumen -> tampilkan panduan + stok
      if (!targetUser && cleanArgs.length === 0) {
        message.channel?.sendTyping?.().catch(() => {});
        const userData = await api.getUser(author.id, author.username).catch(() => null);
        return message.reply({ embeds: [buildHelpEmbed(author, userData, invoked)] });
      }

      // Validasi target penerima
      if (!targetUser) {
        return message.reply(
          `⚠️ Sebutkan penerima dengan **@mention** atau **reply** pesan mereka.\nContoh: \`${invoked} money 1000 @user\` atau \`${invoked} @user\``
        );
      }
      if (targetUser.id === author.id) {
        return message.reply('❌ Tidak bisa mentransfer ke diri sendiri!');
      }
      if (targetUser.bot) {
        return message.reply('❌ Tidak bisa mentransfer ke bot!');
      }

      message.channel?.sendTyping?.().catch(() => {});

      // Mode Interaktif: hanya !tf @user (atau !tf @user <item> tanpa jumlah)
      if (cleanArgs.length === 0 || cleanArgs.length === 1) {
        let preselected = null;
        if (cleanArgs.length === 1) {
          preselected = resolveItemKey(cleanArgs[0]);
          if (!preselected) {
            const validKeys = Object.keys(transferableItems).map(k => `\`${k}\``).join(', ');
            return message.reply(
              `❌ Item **${cleanArgs[0]}** tidak bisa ditransfer.\nItem tersedia: ${validKeys}\nAtau ketik \`${invoked} @${targetUser.username}\` untuk memilih lewat menu.`
            );
          }
        }

        const senderData = await api.getUser(author.id, author.username);
        if (!senderData || typeof senderData !== 'object') {
          throw new Error('Data pengguna tidak valid.');
        }

        const replyMsg = await message.reply({
          embeds: [buildWizardEmbed(author, targetUser, senderData, preselected)],
          components: preselected
            ? [buildSelectRow(senderData, preselected, false), buildAmountButtons(toNonNegNum(senderData[preselected]), false)]
            : [buildSelectRow(senderData, null, false), buildCancelOnlyRow(false)]
        });

        attachCollector(replyMsg, author, targetUser, {
          view: 'wizard',
          selectedKey: preselected,
          amount: null,
          senderData,
          hasWizard: true
        });
        return;
      }

      // Mode Cepat: 2 argumen (urutan bebas: <item> <jumlah> atau <jumlah> <item>)
      const [argA, argB] = cleanArgs;
      let itemKey = resolveItemKey(argA);
      let rawAmount = argB;

      if (!itemKey && resolveItemKey(argB)) {
        itemKey = resolveItemKey(argB);
        rawAmount = argA;
      }

      if (!itemKey) {
        if (looksLikeAmount(argA) && !looksLikeAmount(argB)) {
          return message.reply(`❌ Item **${argB}** tidak bisa ditransfer. Ketik \`${invoked}\` untuk melihat daftar item.`);
        }
        return message.reply(`❌ Item **${argA}** tidak bisa ditransfer. Ketik \`${invoked}\` untuk melihat daftar item.`);
      }

      const syntaxCheck = parseAmount(rawAmount, null);
      if (syntaxCheck.error) {
        return message.reply(`⚠️ ${syntaxCheck.error}`);
      }

      const item = transferableItems[itemKey];

      // Jika menggunakan "all"/"semua" atau persen -> tampilkan konfirmasi dulu agar aman dari salah ketik
      if (syntaxCheck.isAll || syntaxCheck.isPercent) {
        const senderData = await api.getUser(author.id, author.username);
        if (!senderData || typeof senderData !== 'object') {
          throw new Error('Data pengguna tidak valid.');
        }

        const stock = toNonNegNum(senderData[itemKey]);
        const finalParsed = parseAmount(rawAmount, stock);
        if (finalParsed.error) {
          return message.reply(`❌ ${finalParsed.error}`);
        }

        const replyMsg = await message.reply({
          embeds: [buildConfirmEmbed(author, targetUser, itemKey, finalParsed.amount, stock, Boolean(finalParsed.isAll))],
          components: [buildConfirmButtons(false, false)]
        });

        attachCollector(replyMsg, author, targetUser, {
          view: 'confirm',
          selectedKey: itemKey,
          amount: finalParsed.amount,
          isAllHint: Boolean(finalParsed.isAll),
          senderData,
          hasWizard: false
        });
        return;
      }

      // Eksekusi langsung untuk nominal angka pasti
      const outcome = await executeTransfer(author, targetUser, itemKey, syntaxCheck.amount);
      if (!outcome.ok) {
        if (outcome.reason === 'busy') {
          return message.reply('⏳ Ada transaksi transfer lain yang masih diproses pada akunmu atau penerima. Coba lagi sebentar.');
        }
        return message.reply(
          `❌ Gagal! **${item.name}** milikmu tidak cukup. Kamu hanya punya \`${fmt(outcome.available)}\`.`
        );
      }

      await message.reply({
        embeds: [buildSuccessEmbed(author, targetUser, itemKey, syntaxCheck.amount, outcome.senderBefore, outcome.senderAfter)]
      });
    } catch (error) {
      console.error('[TRANSFER CMD ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan saat memproses transfer: ${error.message}`).catch(() => {});
    }
  }
};