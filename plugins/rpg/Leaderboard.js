import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags
} from 'discord.js';
import axios from 'axios';
import config from '../../config.js';
import database from '../../services/api-handler.js';

const PAGE_SIZE = 10;
const API_TIMEOUT_MS = 10 * 1000;
const CACHE_TTL_MS = 15 * 1000;
const REFRESH_COOLDOWN_MS = 5 * 1000;
const COLLECTOR_IDLE_MS = 90 * 1000;
const COLLECTOR_MAX_MS = 5 * 60 * 1000;
const MAX_USERNAME_LENGTH = 24;

// Cache ringan in-memory per apiType agar pindah tab tidak spam API backend
const lbCache = new Map();

const PAJAK_BADGE_EMOJI = {
  'Sultan pajak': '💸',
  'Sultan pajak 2': '💵',
  'Sultan pajak 3': '💰',
  'Sultan pajak 4': '💎',
  'Sultan Donatur': '🏅',
  'Mahasultan Donatur': '👑'
};

const TAB_CONFIG = {
  eco: {
    key: 'eco',
    apiType: 'money',
    label: 'Money',
    emoji: '💰',
    color: 0xf1c40f,
    title: '🏆 Leaderboard Ekonomi (Money)',
    desc: 'Peringkat pemain berdasarkan jumlah `Money` terbanyak.'
  },
  wealth: {
    key: 'wealth',
    apiType: 'wealth',
    label: 'Wealth',
    emoji: '🏦',
    color: 0x2ecc71,
    title: '💎 Leaderboard Kekayaan (Wealth)',
    desc: 'Peringkat pemain berdasarkan total kekayaan (`Wealth`).'
  },
  rpg: {
    key: 'rpg',
    apiType: 'level',
    label: 'Level',
    emoji: '⚔️',
    color: 0x9b59b6,
    title: '⚔️ Leaderboard RPG (Level & XP)',
    desc: 'Peringkat pemain berdasarkan `Level` dan `XP` tertinggi.'
  }
};

const TAB_ALIASES = {
  eco: 'eco',
  money: 'eco',
  uang: 'eco',
  duit: 'eco',
  saldo: 'eco',
  wealth: 'wealth',
  harta: 'wealth',
  kaya: 'wealth',
  kekayaan: 'wealth',
  networth: 'wealth',
  rpg: 'rpg',
  level: 'rpg',
  lvl: 'rpg',
  xp: 'rpg',
  exp: 'rpg'
};

const HELP_SUBCOMMANDS = new Set(['help', 'bantuan', '-h']);

function toNonNegNum(value, fallback = 0) {
  if (value === undefined || value === null) return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function fmt(value) {
  return Math.floor(Number(value ?? 0)).toLocaleString('id-ID');
}

function escapeDisplayName(raw) {
  const cleaned = String(raw || 'Unknown')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const sliced = cleaned.length > MAX_USERNAME_LENGTH
    ? `${cleaned.slice(0, MAX_USERNAME_LENGTH - 1)}…`
    : cleaned;
  return sliced.replace(/([\\*_`~|[\]()])/g, '\\$1') || 'Unknown';
}

function getRankLabel(rank) {
  if (rank === 1) return '🥇';
  if (rank === 2) return '🥈';
  if (rank === 3) return '🥉';
  return `**${rank}.**`;
}

/**
 * Mengambil tag badge pajak dari entri leaderboard (selaras dengan getPajakBadge() di Go).
 */
function getPajakBadgeTag(user) {
  let badge = typeof user?.pajakBadge === 'string' ? user.pajakBadge.trim() : '';

  if (!badge) {
    const count = toNonNegNum(user?.pajakCount, 0);
    if (count === 1) badge = 'Sultan pajak';
    else if (count === 2) badge = 'Sultan pajak 2';
    else if (count === 3) badge = 'Sultan pajak 3';
    else if (count === 4) badge = 'Sultan pajak 4';
    else if (count === 5) badge = 'Sultan Donatur';
    else if (count > 5) badge = 'Mahasultan Donatur';
  }

  if (!badge) return '';
  const emoji = PAJAK_BADGE_EMOJI[badge] || '🏛️';
  return `${emoji} ${badge}`;
}

function getUserId(user) {
  return String(user?.userId ?? user?.user_id ?? user?.id ?? '');
}

function getTabMetricText(user, tabKey) {
  if (tabKey === 'eco') {
    return `💰 **Rp ${fmt(toNonNegNum(user?.money, 0))}**`;
  }
  if (tabKey === 'wealth') {
    const wealthVal = user?.wealth ?? user?.totalWealth ?? user?.totalMoney;
    const resolved = wealthVal !== undefined && wealthVal !== null
      ? toNonNegNum(wealthVal, 0)
      : toNonNegNum(user?.money, 0) + toNonNegNum(user?.bank, 0);
    return `💎 **Rp ${fmt(resolved)}**`;
  }
  const level = toNonNegNum(user?.level ?? user?.rpg?.level, 1);
  const rawExp = user?.exp ?? user?.rpg?.exp;
  const expText = rawExp !== undefined && rawExp !== null
    ? ` • \`${fmt(toNonNegNum(rawExp, 0))} XP\``
    : '';
  return `🌟 **Level ${fmt(level)}**${expText}`;
}

/**
 * Mengambil data leaderboard dari API backend tanpa membocorkan apikey di log error.
 * @param {'money' | 'wealth' | 'level'} apiType
 * @param {boolean} forceRefresh
 */
async function fetchLeaderboard(apiType, forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh) {
    const cached = lbCache.get(apiType);
    if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
      return cached.result;
    }
  }

  if (config.databaseDriver === 'sqlite') {
    const users = await database.getAllUsers();
    const entries = Object.entries(users).map(([id, user]) => ({
      ...user,
      id,
    }));
    const getWealth = user => {
      const wealth = user.wealth ?? user.totalWealth ?? user.totalMoney;
      return wealth !== undefined && wealth !== null
        ? toNonNegNum(wealth)
        : toNonNegNum(user.money) + toNonNegNum(user.bank);
    };

    entries.sort((first, second) => {
      if (apiType === 'money') {
        return toNonNegNum(second.money) - toNonNegNum(first.money);
      }
      if (apiType === 'wealth') return getWealth(second) - getWealth(first);
      const levelDifference =
        toNonNegNum(second.level ?? second.rpg?.level, 1) -
        toNonNegNum(first.level ?? first.rpg?.level, 1);
      return (
        levelDifference ||
        toNonNegNum(second.exp ?? second.rpg?.exp) -
          toNonNegNum(first.exp ?? first.rpg?.exp)
      );
    });

    const result = {
      entries,
      totalUsers: entries.length,
      fetchedAt: now,
    };
    lbCache.set(apiType, { fetchedAt: now, result });
    return result;
  }

  const baseUrl = String(config?.api?.baseUrl || '').replace(/\/+$/, '');
  const apiKey = config?.api?.apiKey;
  if (!baseUrl) {
    throw new Error('Konfigurasi API leaderboard belum diatur.');
  }

  try {
    const response = await axios.get(`${baseUrl}/features/rpg/leaderboard`, {
      params: { type: apiType, apikey: apiKey },
      timeout: API_TIMEOUT_MS
    });

    const payload = response?.data;
    if (!payload || !payload.status) {
      throw new Error('API tidak mengembalikan data yang valid.');
    }

    let entries = [];
    if (Array.isArray(payload.data)) {
      entries = payload.data;
    } else if (Array.isArray(payload.data?.leaderboard)) {
      entries = payload.data.leaderboard;
    } else if (Array.isArray(payload.data?.users)) {
      entries = payload.data.users;
    } else {
      throw new Error('Format daftar leaderboard tidak dikenali.');
    }

    const rawTotal = payload.totalUsers ?? payload.total_users ?? payload.data?.totalUsers;
    const totalUsers = Math.max(entries.length, toNonNegNum(rawTotal, entries.length));

    const result = { entries, totalUsers, fetchedAt: now };
    lbCache.set(apiType, { fetchedAt: now, result });
    return result;
  } catch (error) {
    const status = error?.response?.status;
    const code = error?.code;
    console.error(
      `[Leaderboard API] Gagal ambil tipe=${apiType} status=${status || '-'} code=${code || '-'} msg=${error?.message || 'unknown'}`
    );

    if (status === 403 || status === 401) {
      throw new Error('Akses API leaderboard ditolak (cek API key).');
    }
    if (code === 'ECONNABORTED') {
      throw new Error('Koneksi ke server leaderboard timeout.');
    }
    throw new Error('Gagal terhubung ke server leaderboard.');
  }
}

function buildHelpEmbed(author, invoked) {
  return new EmbedBuilder()
    .setColor(0x3498db)
    .setAuthor({
      name: `Bantuan Leaderboard • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🏆 Perintah Leaderboard')
    .setDescription(
      `• \`${invoked}\` — buka leaderboard interaktif (default **Money**)\n` +
      `• \`${invoked} eco [halaman]\` — peringkat berdasarkan \`Money\`\n` +
      `• \`${invoked} wealth [halaman]\` — peringkat berdasarkan total \`Wealth\`\n` +
      `• \`${invoked} rpg [halaman]\` — peringkat berdasarkan \`Level\` & \`XP\``
    )
    .setFooter({ text: 'Alias: !leaderboard, !lb, !top, !rank • Badge pajak tampil otomatis di sebelah nama' });
}

function buildLeaderboardEmbed(author, tabKey, lbResult, page) {
  const tab = TAB_CONFIG[tabKey] || TAB_CONFIG.eco;
  const entries = lbResult?.entries || [];
  const totalUsers = Math.max(entries.length, toNonNegNum(lbResult?.totalUsers, entries.length));
  const totalPages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
  const safePage = Math.max(1, Math.min(totalPages, page));

  const startIdx = (safePage - 1) * PAGE_SIZE;
  const slice = entries.slice(startIdx, startIdx + PAGE_SIZE);

  const embed = new EmbedBuilder()
    .setColor(tab.color)
    .setTitle(tab.title)
    .setTimestamp(lbResult?.fetchedAt || Date.now());

  if (slice.length === 0) {
    embed
      .setDescription(`${tab.desc}\n\n*Papan peringkat saat ini masih kosong.*`)
      .setFooter({ text: `Total pemain tercatat: ${fmt(totalUsers)}` });
    return { embed, safePage, totalPages };
  }

  const lines = slice.map((user, idx) => {
    const rank = startIdx + idx + 1;
    const isMe = getUserId(user) === author.id;
    const safeName = escapeDisplayName(user?.username);
    const badgeTag = getPajakBadgeTag(user);
    const badgePart = badgeTag ? ` • *${badgeTag}*` : '';
    const meTag = isMe ? ' *(Kamu)*' : '';
    const metric = getTabMetricText(user, tab.key);
    return `${getRankLabel(rank)} **${safeName}**${badgePart}${meTag}\n└ ${metric}`;
  });

  const endRank = startIdx + slice.length;
  const metaLine = totalUsers > 0
    ? `Menampilkan **#${startIdx + 1}–#${endRank}** dari **${fmt(totalUsers)}** pemain`
    : `Menampilkan **#${startIdx + 1}–#${endRank}**`;

  embed.setDescription(`${tab.desc}\n${metaLine}\n\n${lines.join('\n')}`);

  const myIdx = entries.findIndex(u => getUserId(u) === author.id);
  const footerParts = [];
  if (myIdx >= 0) {
    footerParts.push(`Peringkatmu: #${myIdx + 1}${totalUsers > 0 ? ` dari ${fmt(totalUsers)}` : ''}`);
  } else {
    footerParts.push(`Kamu belum masuk Top ${entries.length}`);
  }
  if (totalPages > 1) footerParts.push(`Hal. ${safePage}/${totalPages}`);
  footerParts.push(`Diminta oleh ${author.username}`);

  embed.setFooter({ text: footerParts.join(' • ') });
  return { embed, safePage, totalPages };
}

function buildComponents(activeTab, safePage, totalPages, disabled = false) {
  const tabRow = new ActionRowBuilder().addComponents(
    ...Object.values(TAB_CONFIG).map(tab => {
      const isActive = tab.key === activeTab;
      return new ButtonBuilder()
        .setCustomId(`lb_tab_${tab.key}`)
        .setLabel(tab.label)
        .setEmoji(tab.emoji)
        .setStyle(isActive ? ButtonStyle.Success : ButtonStyle.Secondary)
        .setDisabled(disabled || isActive);
    }),
    new ButtonBuilder()
      .setCustomId('lb_refresh')
      .setLabel('Refresh')
      .setEmoji('🔄')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('lb_close')
      .setLabel('Tutup')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );

  if (totalPages <= 1) return [tabRow];

  const pageRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('lb_prev')
      .setLabel('Sebelumnya')
      .setEmoji('◀️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled || safePage <= 1),
    new ButtonBuilder()
      .setCustomId('lb_page_indicator')
      .setLabel(`${safePage} / ${totalPages}`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId('lb_next')
      .setLabel('Berikutnya')
      .setEmoji('▶️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled || safePage >= totalPages)
  );

  return [tabRow, pageRow];
}

function attachCollector(replyMsg, author, initialState) {
  const state = {
    tab: initialState.tab,
    page: initialState.page,
    totalPages: initialState.totalPages,
    results: { [initialState.tab]: initialState.lbResult },
    lastRefreshAt: Date.now(),
    busy: false,
    closed: false
  };

  const renderCurrent = (disabled = false) => {
    const lbResult = state.results[state.tab] || { entries: [], totalUsers: 0, fetchedAt: Date.now() };
    const { embed, safePage, totalPages } = buildLeaderboardEmbed(author, state.tab, lbResult, state.page);
    state.page = safePage;
    state.totalPages = totalPages;
    return {
      embeds: [embed],
      components: buildComponents(state.tab, safePage, totalPages, disabled)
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
        content: 'Panel leaderboard ini dibuka oleh pemain lain! Jalankan `!lb` untuk membuka milikmu.',
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }

    if (state.busy || state.closed) {
      return interaction.reply({
        content: '⏳ Masih memproses permintaan sebelumnya, tunggu sebentar.',
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }

    state.busy = true;
    try {
      const cid = interaction.customId;

      if (cid === 'lb_close') {
        state.closed = true;
        collector.stop('closed');
        await interaction.update({ components: renderCurrent(true).components });
        return;
      }

      if (cid === 'lb_prev') {
        if (state.page <= 1) return;
        state.page -= 1;
        await interaction.update(renderCurrent(false));
        return;
      }

      if (cid === 'lb_next') {
        if (state.page >= state.totalPages) return;
        state.page += 1;
        await interaction.update(renderCurrent(false));
        return;
      }

      if (cid.startsWith('lb_tab_')) {
        const nextTab = cid.replace('lb_tab_', '');
        if (!TAB_CONFIG[nextTab] || nextTab === state.tab) return;

        await interaction.deferUpdate();
        const lbResult = await fetchLeaderboard(TAB_CONFIG[nextTab].apiType, false);
        state.results[nextTab] = lbResult;
        state.tab = nextTab;
        state.page = 1;
        await interaction.editReply(renderCurrent(false));
        return;
      }

      if (cid === 'lb_refresh') {
        const now = Date.now();
        const elapsed = now - state.lastRefreshAt;
        if (elapsed < REFRESH_COOLDOWN_MS) {
          const waitSec = Math.ceil((REFRESH_COOLDOWN_MS - elapsed) / 1000);
          return interaction.reply({
            content: `⏳ Tunggu **${waitSec} detik** lagi sebelum me-refresh leaderboard.`,
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        state.lastRefreshAt = now;
        await interaction.deferUpdate();
        const lbResult = await fetchLeaderboard(TAB_CONFIG[state.tab].apiType, true);
        state.results[state.tab] = lbResult;
        await interaction.editReply(renderCurrent(false));
      }
    } catch (err) {
      console.error('[LEADERBOARD INTERACTION ERROR]', err?.message || err);
      const errMsg = `❌ ${err?.message || 'Gagal memuat data leaderboard.'}`;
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
        console.error('[LEADERBOARD END ERROR]', err?.message);
      }
    }
  });
}

export default {
  prefix: 'leaderboard',
  category: 'rpg',
  aliases: ['lb', 'top', 'rank'],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!leaderboard';
    const author = message.author;
    const rawType = args[0]?.toLowerCase();

    if (rawType && HELP_SUBCOMMANDS.has(rawType)) {
      return message.reply({ embeds: [buildHelpEmbed(author, invoked)] });
    }

    let tabKey = 'eco';
    let initialPage = 1;

    if (rawType) {
      const resolved = TAB_ALIASES[rawType];
      if (!resolved) {
        return message.reply({ embeds: [buildHelpEmbed(author, invoked)] });
      }
      tabKey = resolved;

      if (args[1] && /^\d+$/.test(args[1])) {
        const parsedPage = Number(args[1]);
        if (Number.isSafeInteger(parsedPage) && parsedPage >= 1) {
          initialPage = parsedPage;
        }
      }
    }

    try {
      message.channel?.sendTyping?.().catch(() => {});

      const lbResult = await fetchLeaderboard(TAB_CONFIG[tabKey].apiType, false);
      const { embed, safePage, totalPages } = buildLeaderboardEmbed(author, tabKey, lbResult, initialPage);

      const replyMsg = await message.reply({
        embeds: [embed],
        components: buildComponents(tabKey, safePage, totalPages, false)
      });

      attachCollector(replyMsg, author, {
        tab: tabKey,
        page: safePage,
        totalPages,
        lbResult
      });
    } catch (error) {
      await message.reply(`❌ Terjadi kesalahan saat mengambil data peringkat: ${error.message}`).catch(() => {});
    }
  }
};