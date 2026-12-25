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

const activeRequests = new Set(); // Anti race-condition saat baca-tulis API

const COOLDOWN_MANCING = 3 * 60 * 1000; // 3 menit
const BITE_MIN_MS = 2000;
const BITE_MAX_MS = 4000;
const STRIKE_WINDOW_MS = 15 * 1000;
const PERFECT_WINDOW_MS = 4500;
const COLLECTOR_IDLE_MS = 90 * 1000;
const COLLECTOR_MAX_MS = 5 * 60 * 1000;

// ==================== PUSAT DATA IKAN & LOKASI ====================
const RARITY_ORDER = ['mythic', 'legendary', 'epic', 'rare', 'uncommon', 'common'];

const RARITY_META = {
  common: { label: 'Umum', emoji: '⚪', color: 0x2ecc71 },
  uncommon: { label: 'Lumayan', emoji: '🟢', color: 0x1abc9c },
  rare: { label: 'Langka', emoji: '🔵', color: 0x3498db },
  epic: { label: 'Epik', emoji: '🟣', color: 0x9b59b6 },
  legendary: { label: 'Legendaris', emoji: '🟡', color: 0xf1c40f },
  mythic: { label: 'Mitos', emoji: '🔴', color: 0xe74c3c }
};

// Semua 15 key ikan lama dipertahankan persis agar kompatibel dengan DB & inventory
const FISH_CATALOG = {
  ikan: { name: 'Ikan', emoji: '🐟', rarity: 'common' },
  nila: { name: 'Nila', emoji: '🐠', rarity: 'common' },
  lele: { name: 'Lele', emoji: '🐟', rarity: 'common' },
  bawal: { name: 'Bawal', emoji: '🐟', rarity: 'common' },
  udang: { name: 'Udang', emoji: '🦐', rarity: 'uncommon' },
  kepiting: { name: 'Kepiting', emoji: '🦀', rarity: 'uncommon' },
  cumi: { name: 'Cumi', emoji: '🦑', rarity: 'rare' },
  buntal: { name: 'Buntal', emoji: '🐡', rarity: 'rare' },
  dory: { name: 'Dory', emoji: '🐠', rarity: 'rare' },
  gurita: { name: 'Gurita', emoji: '🐙', rarity: 'epic' },
  lobster: { name: 'Lobster', emoji: '🦞', rarity: 'epic' },
  paus: { name: 'Paus', emoji: '🐋', rarity: 'legendary' },
  lumba: { name: 'Lumba-lumba', emoji: '🐬', rarity: 'legendary' },
  hiu: { name: 'Hiu', emoji: '🦈', rarity: 'mythic' },
  orca: { name: 'Orca', emoji: '🐳', rarity: 'mythic' }
};

const FISHING_SPOTS = [
  {
    key: 'sungai',
    name: 'Sungai',
    shortLabel: 'Sungai',
    emoji: '🏞️',
    desc: 'Spot santai air tawar — bebas stamina',
    duraCost: 1,
    staminaCost: 0,
    expMin: 15,
    expMax: 30,
    treasureChance: 0.10,
    treasureMin: 300,
    treasureMax: 1000,
    fallbackPool: ['ikan', 'nila', 'lele', 'bawal'],
    pool: [
      { key: 'ikan', chance: 0.55, min: 1, max: 2 },
      { key: 'nila', chance: 0.50, min: 1, max: 2 },
      { key: 'lele', chance: 0.50, min: 1, max: 2 },
      { key: 'bawal', chance: 0.40, min: 1, max: 2 },
      { key: 'udang', chance: 0.22, min: 1, max: 1 },
      { key: 'kepiting', chance: 0.12, min: 1, max: 1 }
    ]
  },
  {
    key: 'muara',
    name: 'Muara & Pantai',
    shortLabel: 'Muara',
    emoji: '🏖️',
    desc: 'Ikan karang, cumi, buntal, hingga lobster',
    duraCost: 1,
    staminaCost: 8,
    expMin: 30,
    expMax: 55,
    treasureChance: 0.15,
    treasureMin: 800,
    treasureMax: 2500,
    fallbackPool: ['bawal', 'udang', 'kepiting'],
    pool: [
      { key: 'bawal', chance: 0.45, min: 1, max: 2 },
      { key: 'udang', chance: 0.38, min: 1, max: 2 },
      { key: 'kepiting', chance: 0.30, min: 1, max: 2 },
      { key: 'cumi', chance: 0.08, min: 1, max: 1 },
      { key: 'buntal', chance: 0.06, min: 1, max: 1 },
      { key: 'dory', chance: 0.06, min: 1, max: 1 },
      { key: 'lobster', chance: 0.025, min: 1, max: 1 },
      { key: 'gurita', chance: 0.02, min: 1, max: 1 }
    ]
  },
  {
    key: 'laut',
    name: 'Laut Dalam',
    shortLabel: 'Laut Dalam',
    emoji: '🌊',
    desc: 'Buruan langka: paus, lumba, hiu & orca',
    duraCost: 2,
    staminaCost: 12,
    expMin: 55,
    expMax: 95,
    treasureChance: 0.20,
    treasureMin: 1500,
    treasureMax: 5000,
    fallbackPool: ['cumi', 'dory', 'buntal'],
    pool: [
      { key: 'cumi', chance: 0.20, min: 1, max: 2 },
      { key: 'buntal', chance: 0.15, min: 1, max: 1 },
      { key: 'dory', chance: 0.15, min: 1, max: 1 },
      { key: 'lobster', chance: 0.08, min: 1, max: 1 },
      { key: 'gurita', chance: 0.08, min: 1, max: 1 },
      { key: 'paus', chance: 0.025, min: 1, max: 1 },
      { key: 'lumba', chance: 0.012, min: 1, max: 1 },
      { key: 'hiu', chance: 0.005, min: 1, max: 1 },
      { key: 'orca', chance: 0.0025, min: 1, max: 1 }
    ]
  }
];

const SPOT_ALIASES = {
  sungai: 'sungai',
  kolam: 'sungai',
  kali: 'sungai',
  tawar: 'sungai',
  muara: 'muara',
  pantai: 'muara',
  danau: 'muara',
  dangkal: 'muara',
  laut: 'laut',
  lautdalam: 'laut',
  samudra: 'laut',
  samudera: 'laut',
  dalam: 'laut'
};

// Flavor acak saat Strike (tidak membocorkan rarity agar tidak bisa di-reroll)
const STRIKE_CUES = [
  'Pelampung langsung tenggelam! Segera tarik kailnya!',
  'Benang menegang cepat dan berdesing di permukaan air!',
  'Riak besar muncul di sekitar umpan — cepat tekan **Tarik Kail!**',
  'Ada sentakan kuat di ujung joran! Jangan sampai lepas!'
];
// ==================================================================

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
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds} detik`);
  return parts.join(' ');
}

function resolveSpotKey(raw) {
  const clean = String(raw || '').toLowerCase().replace(/[\s_-]+/g, '');
  return SPOT_ALIASES[clean] || null;
}

function getSpotByKey(key) {
  return FISHING_SPOTS.find(s => s.key === key) || null;
}

function checkSpotEligibility(spot, userData) {
  const rodCount = toNonNegNum(userData?.fishingrod);
  const dura = toNonNegNum(userData?.fishingroddurability);
  const stamina = getCurrentStamina(userData);
  const issues = [];

  if (rodCount <= 0) issues.push('Belum punya pancingan');
  if (dura < spot.duraCost) issues.push(`Durability kurang (${dura}/${spot.duraCost})`);
  if (spot.staminaCost > 0 && stamina < spot.staminaCost) {
    issues.push(`Stamina kurang (${stamina}/${spot.staminaCost})`);
  }

  return { ok: issues.length === 0, rodCount, dura, stamina, issues };
}

function rollCatches(spot, isPerfect) {
  const catches = {};
  const rarityBoost = isPerfect ? 1.5 : 1.0;

  for (const entry of spot.pool) {
    const fishMeta = FISH_CATALOG[entry.key];
    const isHighRarity = ['rare', 'epic', 'legendary', 'mythic'].includes(fishMeta?.rarity);
    const effectiveChance = isHighRarity
      ? Math.min(0.95, entry.chance * rarityBoost)
      : entry.chance;

    if (Math.random() < effectiveChance) {
      const qty = randInt(entry.min, entry.max);
      catches[entry.key] = (catches[entry.key] || 0) + qty;
    }
  }

  // Anti-zonk: jamin minimal 1 ikan dari fallback pool spot tersebut
  if (Object.keys(catches).length === 0) {
    const pick = spot.fallbackPool[Math.floor(Math.random() * spot.fallbackPool.length)];
    catches[pick] = 1;
  }

  // Bonus 1 ikan umum jika Tarikan Sempurna
  if (isPerfect) {
    const bonusPick = spot.fallbackPool[Math.floor(Math.random() * spot.fallbackPool.length)];
    catches[bonusPick] = (catches[bonusPick] || 0) + 1;
  }

  return catches;
}

function getHighestRarity(catches) {
  for (const rarity of RARITY_ORDER) {
    const found = Object.keys(catches).some(key => FISH_CATALOG[key]?.rarity === rarity);
    if (found) return rarity;
  }
  return 'common';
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
  if (!userData?.jail?.status) return { jailed: false };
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

function buildSpotBoardEmbed(author, userData, invoked) {
  const dura = toNonNegNum(userData.fishingroddurability);
  const stamina = getCurrentStamina(userData);

  const lines = FISHING_SPOTS.map(spot => {
    const elig = checkSpotEligibility(spot, userData);
    const status = elig.ok ? '✅ Siap' : `⚠️ *${elig.issues.join(', ')}*`;
    const costText = spot.staminaCost > 0
      ? `🔧 \`-${spot.duraCost}\` Dura • ⚡ \`-${spot.staminaCost}\` Stamina`
      : `🔧 \`-${spot.duraCost}\` Dura • ⚡ *Gratis stamina*`;

    return (
      `${spot.emoji} **${spot.name}** — ${status}\n` +
      `└ *${spot.desc}*\n` +
      `└ ${costText} • ✨ \`${spot.expMin}–${spot.expMax} XP\``
    );
  });

  return new EmbedBuilder()
    .setColor(0x3498db)
    .setAuthor({
      name: `Spot Memancing • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🎣 Pilih Lokasi Memancing')
    .setDescription(
      `🪵 **Durability Pancingan:** \`${fmt(dura)}\` • ⚡ **Stamina:** \`${fmt(stamina)}\`\n` +
      `Pilih lokasi di bawah, tunggu **Strike!**, lalu klik **Tarik Kail!** secepatnya *(≤ ${(PERFECT_WINDOW_MS / 1000).toFixed(1)} dtk = Tarikan Sempurna!)*.`
    )
    .addFields({
      name: '🗺️ Daftar Lokasi',
      value: lines.join('\n\n'),
      inline: false
    })
    .setFooter({ text: `Fast path: ${invoked} <sungai|muara|laut> • Cooldown 3 menit` });
}

function buildInfoEmbed(author, userData, invoked) {
  const rodCount = toNonNegNum(userData.fishingrod);
  const dura = toNonNegNum(userData.fishingroddurability);
  const lastMancing = Number(userData.lastmancing || 0);
  const readyAt = lastMancing + COOLDOWN_MANCING;
  const cdText = !lastMancing || Date.now() >= readyAt
    ? '✅ Siap memancing'
    : `⏳ <t:${Math.floor(readyAt / 1000)}:R>`;

  const allKeys = Object.keys(FISH_CATALOG);
  let ownedSpecies = 0;
  let totalFish = 0;

  const groupedLines = [...RARITY_ORDER].reverse().map(rarity => {
    const meta = RARITY_META[rarity];
    const items = allKeys
      .filter(k => FISH_CATALOG[k].rarity === rarity)
      .map(k => {
        const count = toNonNegNum(userData[k]);
        if (count > 0) ownedSpecies += 1;
        totalFish += count;
        return `${FISH_CATALOG[k].emoji} ${FISH_CATALOG[k].name}: **\`${fmt(count)}\`**`;
      });
    return `${meta.emoji} **${meta.label}:** ${items.join(' • ')}`;
  });

  return new EmbedBuilder()
    .setColor(0x2ecc71)
    .setAuthor({
      name: `Koleksi Ikan • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('📖 Buku Ikan & Status Pancingan')
    .addFields(
      { name: '🎣 Pancingan', value: `Stok: \`${fmt(rodCount)}\` • Dura: \`${fmt(dura)}\``, inline: true },
      { name: '🐟 Koleksi', value: `\`${ownedSpecies}/${allKeys.length}\` jenis (\`${fmt(totalFish)}\` ekor)`, inline: true },
      { name: '🕒 Cooldown', value: cdText, inline: true },
      { name: '📦 Daftar Tangkapan', value: groupedLines.join('\n'), inline: false }
    )
    .setFooter({ text: `Gunakan ${invoked} untuk memancing • Buat pancingan baru di !craft` });
}

function buildHelpEmbed(author, invoked) {
  return new EmbedBuilder()
    .setColor(0x3498db)
    .setAuthor({
      name: `Panduan Memancing • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🎣 Perintah Memancing')
    .setDescription(
      `• \`${invoked}\` — buka pilihan lokasi memancing\n` +
      `• \`${invoked} <sungai|muara|laut>\` — langsung lempar kail ke spot tersebut\n` +
      `• \`${invoked} info\` / \`${invoked} koleksi\` — lihat stok 15 jenis ikan & status pancingan\n\n` +
      `💡 *Saat muncul **Strike!**, tarik kail dalam ≤ ${(PERFECT_WINDOW_MS / 1000).toFixed(1)} detik untuk bonus **Tarikan Sempurna** (` +
      `1.5× peluang ikan langka, +1 ikan bonus, +30% XP). Jika telat, ikan lepas tanpa memotong durability!*`
    )
    .setFooter({ text: 'Cooldown: 3 menit • Membutuhkan pancingan dari !craft' });
}

function buildSpotButtons(userData, disabled = false) {
  return [
    new ActionRowBuilder().addComponents(
      ...FISHING_SPOTS.map(spot => {
        const elig = checkSpotEligibility(spot, userData);
        return new ButtonBuilder()
          .setCustomId(`mancing_spot_${spot.key}`)
          .setLabel(spot.shortLabel)
          .setEmoji(spot.emoji)
          .setStyle(elig.ok ? ButtonStyle.Primary : ButtonStyle.Secondary)
          .setDisabled(disabled || !elig.ok);
      }),
      new ButtonBuilder()
        .setCustomId('mancing_info')
        .setLabel('Koleksi')
        .setEmoji('📖')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId('mancing_cancel')
        .setLabel('Batal')
        .setEmoji('✖️')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(disabled)
    )
  ];
}

function buildInfoButtons(canFish, disabled = false) {
  const row = new ActionRowBuilder();
  if (canFish) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('mancing_back_spots')
        .setLabel('Pilih Spot')
        .setEmoji('🎣')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(disabled)
    );
  }
  row.addComponents(
    new ButtonBuilder()
      .setCustomId('mancing_cancel')
      .setLabel('Tutup')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
  return [row];
}

function buildWaitingPayload(author, spot) {
  return {
    content: null,
    embeds: [
      new EmbedBuilder()
        .setColor(0x3498db)
        .setAuthor({
          name: `${spot.name} • ${author.username}`,
          iconURL: author.displayAvatarURL()
        })
        .setTitle(`${spot.emoji} Melempar Kail...`)
        .setDescription('Menunggu ikan menyambar umpan... bersiaplah menekan **Tarik Kail!** begitu **Strike!** muncul.')
        .setFooter({ text: 'Tarik kail cepat setelah Strike untuk bonus Tarikan Sempurna!' })
    ],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('mancing_waiting_noop')
          .setLabel('Menunggu tarikan...')
          .setEmoji('⏳')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true),
        new ButtonBuilder()
          .setCustomId('mancing_cancel')
          .setLabel('Batal')
          .setEmoji('✖️')
          .setStyle(ButtonStyle.Danger)
      )
    ]
  };
}

function buildStrikePayload(author, spot, cue) {
  const deadlineUnix = Math.floor((Date.now() + STRIKE_WINDOW_MS) / 1000);
  return {
    content: null,
    embeds: [
      new EmbedBuilder()
        .setColor(0xe67e22)
        .setAuthor({
          name: `${spot.name} • ${author.username}`,
          iconURL: author.displayAvatarURL()
        })
        .setTitle('⚡ STRIKE! ADA TARIKAN!')
        .setDescription(
          `${cue}\n\n` +
          `⏱️ **Ikan lepas:** <t:${deadlineUnix}:R> *(≤ ${(PERFECT_WINDOW_MS / 1000).toFixed(1)} dtk = **Tarikan Sempurna!**)*`
        )
        .setFooter({ text: 'Cepat klik tombol hijau Tarik Kail!' })
    ],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('mancing_pull')
          .setLabel('TARIK KAIL!')
          .setEmoji('🎣')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('mancing_cancel')
          .setLabel('Lepas')
          .setEmoji('✖️')
          .setStyle(ButtonStyle.Secondary)
      )
    ]
  };
}

async function executePull(author, spot, reactionMs) {
  const freshUser = await api.getUser(author.id, author.username);
  if (!freshUser || typeof freshUser !== 'object') {
    throw new Error('Data pengguna tidak valid.');
  }

  // 1. Re-check penjara
  const jailCheck = await checkAndClearJail(author.id, freshUser);
  if (jailCheck.jailed) {
    return { ok: false, message: jailCheck.message };
  }

  // 2. Re-check pancingan, durability, stamina, dan cooldown pada data terbaru
  const elig = checkSpotEligibility(spot, freshUser);
  if (!elig.ok) {
    return {
      ok: false,
      message: `⚠️ Tidak bisa menarik kail di **${spot.name}**: ${elig.issues.join(', ')}.`
    };
  }

  const now = Date.now();
  const lastMancing = Number(freshUser.lastmancing || 0);
  if (now - lastMancing < COOLDOWN_MANCING) {
    const remainingMs = COOLDOWN_MANCING - (now - lastMancing);
    const readyUnix = Math.floor((lastMancing + COOLDOWN_MANCING) / 1000);
    return {
      ok: false,
      message: `🎣 Kamu baru saja memancing. Kembali lagi dalam **${formatTime(remainingMs)}** (<t:${readyUnix}:R>).`
    };
  }

  // 3. Roll hasil tangkapan (baru dilakukan saat tombol Tarik diklik -> anti-reroll)
  const isPerfect = reactionMs <= PERFECT_WINDOW_MS;
  const catches = rollCatches(spot, isPerfect);
  const highestRarity = getHighestRarity(catches);
  const rarityMeta = RARITY_META[highestRarity];

  const baseExp = randInt(spot.expMin, spot.expMax);
  const expGained = isPerfect ? Math.round(baseExp * 1.3) : baseExp;

  let treasure = 0;
  if (Math.random() < spot.treasureChance) {
    treasure = randInt(spot.treasureMin, spot.treasureMax);
  }

  for (const [fishKey, qty] of Object.entries(catches)) {
    freshUser[fishKey] = toNonNegNum(freshUser[fishKey]) + qty;
  }

  if (!freshUser.rpg || typeof freshUser.rpg !== 'object') {
    freshUser.rpg = { level: 1, exp: 0, health: 100, mana: 50 };
  }

  const duraAfter = Math.max(0, elig.dura - spot.duraCost);
  const staminaAfter = Math.max(0, elig.stamina - spot.staminaCost);

  freshUser.fishingroddurability = duraAfter;
  if (spot.staminaCost > 0) freshUser.stamina = staminaAfter;
  freshUser.rpg.exp = toNonNegNum(freshUser.rpg.exp) + expGained;
  if (treasure > 0) freshUser.money = toNonNegNum(freshUser.money) + treasure;
  freshUser.lastmancing = now;

  await saveUserWithRetry(author.id, freshUser);

  const sortedCatchEntries = Object.entries(catches).sort(([a], [b]) => {
    const idxA = RARITY_ORDER.indexOf(FISH_CATALOG[a]?.rarity || 'common');
    const idxB = RARITY_ORDER.indexOf(FISH_CATALOG[b]?.rarity || 'common');
    return idxA - idxB;
  });

  const catchLines = sortedCatchEntries.map(([fishKey, qty]) => {
    const fish = FISH_CATALOG[fishKey];
    const rMeta = RARITY_META[fish.rarity];
    return `${rMeta.emoji} ${fish.emoji} **${fish.name}** ×**\`${qty}\`** *(${rMeta.label})*`;
  });

  const secLabel = (Math.max(100, reactionMs) / 1000).toFixed(1);
  const bannerLines = [];
  if (highestRarity === 'mythic' || highestRarity === 'legendary') {
    bannerLines.push(`🎊 **TANGKAPAN ${rarityMeta.label.toUpperCase()}!** Monster laut berhasil ditaklukkan!`);
  }
  bannerLines.push(
    isPerfect
      ? `⚡ **Tarikan Sempurna!** (\`${secLabel} dtk\`) — peluang langka **1.5×**, **+1 ikan bonus**, & **+30% XP**!`
      : `🎣 **Berhasil Ditarik!** (\`${secLabel} dtk\`) di ${spot.emoji} **${spot.name}**`
  );

  const rewardBits = [`✨ **+${fmt(expGained)} XP**`];
  if (treasure > 0) rewardBits.push(`🍾 **Botol Koin:** **+Rp${fmt(treasure)}**`);

  const statusLines = [
    `🪵 **Durability Pancingan:** \`${fmt(elig.dura)}\` → **\`${fmt(duraAfter)}\`** (-\`${spot.duraCost}\`)`
  ];
  if (spot.staminaCost > 0) {
    statusLines.push(`⚡ **Stamina:** \`${fmt(elig.stamina)}\` → **\`${fmt(staminaAfter)}\`** (-\`${spot.staminaCost}\`)`);
  }
  if (duraAfter === 0) {
    statusLines.push('⚠️ *Durability habis! Buat pancingan baru di `!craft`.*');
  }

  const nextReadyUnix = Math.floor((now + COOLDOWN_MANCING) / 1000);
  const embed = new EmbedBuilder()
    .setColor(rarityMeta.color)
    .setAuthor({
      name: `Hasil Tangkapan • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🐟 Tangkapan Berhasil!')
    .setDescription(bannerLines.join('\n') + '\n\n' + catchLines.join('\n'))
    .addFields(
      { name: '🎁 Bonus', value: rewardBits.join('\n'), inline: true },
      { name: '🕒 Cooldown Berikutnya', value: `<t:${nextReadyUnix}:R>`, inline: true },
      { name: '📊 Kondisi', value: statusLines.join('\n'), inline: false }
    )
    .setFooter({ text: 'Cek seluruh koleksi 15 jenis ikan dengan !mancing info' });

  let levelUpEmbed = null;
  if (typeof levelHandler?.checkLevelUp === 'function') {
    try {
      const levelUpInfo = await levelHandler.checkLevelUp(author.id, author.username);
      if (levelUpInfo?.leveledUp) {
        levelUpEmbed = new EmbedBuilder()
          .setColor(0xffd700)
          .setTitle('🎉 LEVEL UP!')
          .setDescription(`Selamat ${author}, kamu telah mencapai **Level ${levelUpInfo.newLevel}**!`);
      }
    } catch (lvlErr) {
      console.error('[MANCING LEVELUP CHECK ERROR]', lvlErr);
    }
  }

  return { ok: true, embed, levelUpEmbed };
}

function attachCollector(replyMsg, author, invoked, initialState) {
  const state = {
    view: initialState.view, // 'spots' | 'info' | 'waiting' | 'strike'
    userData: initialState.userData,
    canFish: Boolean(initialState.canFish),
    selectedSpot: initialState.selectedSpot || null,
    strikeAt: 0,
    biteTimer: null,
    strikeTimer: null,
    busy: false,
    closed: false
  };

  const clearTimers = () => {
    if (state.biteTimer) {
      clearTimeout(state.biteTimer);
      state.biteTimer = null;
    }
    if (state.strikeTimer) {
      clearTimeout(state.strikeTimer);
      state.strikeTimer = null;
    }
  };

  const renderStatic = (disabled = false) => {
    if (state.view === 'info') {
      return {
        embeds: [buildInfoEmbed(author, state.userData, invoked)],
        components: buildInfoButtons(state.canFish, disabled)
      };
    }
    return {
      embeds: [buildSpotBoardEmbed(author, state.userData, invoked)],
      components: buildSpotButtons(state.userData, disabled)
    };
  };

  const collector = replyMsg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    idle: COLLECTOR_IDLE_MS,
    time: COLLECTOR_MAX_MS
  });

  const scheduleBite = (spot) => {
    clearTimers();
    const waitMs = randInt(BITE_MIN_MS, BITE_MAX_MS);

    state.biteTimer = setTimeout(async () => {
      state.biteTimer = null;
      if (state.closed || state.view !== 'waiting') return;

      const cue = STRIKE_CUES[Math.floor(Math.random() * STRIKE_CUES.length)];
      try {
        await replyMsg.edit(buildStrikePayload(author, spot, cue));
      } catch (err) {
        if (err?.code !== 10008) {
          console.error('[MANCING STRIKE EDIT ERROR]', err.message);
        }
        clearTimers();
        state.closed = true;
        collector.stop('deleted');
        return;
      }

      if (state.closed) return;
      state.view = 'strike';
      state.strikeAt = Date.now();

      state.strikeTimer = setTimeout(async () => {
        state.strikeTimer = null;
        if (state.closed || state.view !== 'strike') return;

        state.closed = true;
        collector.stop('escaped');
        try {
          await replyMsg.edit({
            embeds: [
              new EmbedBuilder()
                .setColor(0x95a5a6)
                .setAuthor({
                  name: `${spot.name} • ${author.username}`,
                  iconURL: author.displayAvatarURL()
                })
                .setTitle('💨 Ikan Keburu Lepas!')
                .setDescription(
                  `Kamu terlambat menarik kail di ${spot.emoji} **${spot.name}**.\n` +
                  'Tenang — **durability & cooldown tidak terpotong**. Coba lempar lagi dengan `!mancing`!'
                )
            ],
            components: []
          });
        } catch (err) {
          if (err?.code !== 10008) {
            console.error('[MANCING ESCAPE EDIT ERROR]', err.message);
          }
        }
      }, STRIKE_WINDOW_MS);
    }, waitMs);
  };

  // Jika dibuka lewat fast path (!mancing sungai/muara/laut), langsung tunggu Strike
  if (state.view === 'waiting' && state.selectedSpot) {
    scheduleBite(state.selectedSpot);
  }

  collector.on('collect', async (interaction) => {
    if (interaction.user.id !== author.id) {
      return interaction.reply({
        content: 'Pancingan ini milik pemain lain!',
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

      if (cid === 'mancing_cancel') {
        clearTimers();
        state.closed = true;
        collector.stop('cancelled');
        await interaction.update({
          embeds: [
            new EmbedBuilder()
              .setColor(0x95a5a6)
              .setTitle('🎣 Sesi Memancing Ditutup')
              .setDescription('Kail ditarik kembali. Tidak ada durability, stamina, atau cooldown yang terpakai.')
          ],
          components: []
        });
        return;
      }

      if (cid === 'mancing_info' && state.view === 'spots') {
        state.view = 'info';
        await interaction.update(renderStatic(false));
        return;
      }

      if (cid === 'mancing_back_spots' && state.view === 'info') {
        if (!state.canFish) return;
        state.view = 'spots';
        await interaction.update(renderStatic(false));
        return;
      }

      if (cid.startsWith('mancing_spot_') && state.view === 'spots') {
        const spotKey = cid.replace('mancing_spot_', '');
        const spot = getSpotByKey(spotKey);
        if (!spot) return;

        const elig = checkSpotEligibility(spot, state.userData);
        if (!elig.ok) {
          return interaction.reply({
            content: `⚠️ Belum bisa memancing di **${spot.name}**: ${elig.issues.join(', ')}.`,
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        state.selectedSpot = spot;
        state.view = 'waiting';
        await interaction.update(buildWaitingPayload(author, spot));
        scheduleBite(spot);
        return;
      }

      if (cid === 'mancing_pull' && state.view === 'strike' && state.selectedSpot) {
        clearTimers();
        const reactionMs = Math.max(0, Date.now() - state.strikeAt);

        if (activeRequests.has(author.id)) {
          state.closed = true;
          collector.stop('blocked');
          await interaction.update({
            content: '⏳ Aksi sebelumnya masih diproses, silakan coba lempar lagi.',
            embeds: [],
            components: []
          });
          return;
        }

        state.closed = true;
        collector.stop('pulled');
        await interaction.deferUpdate();

        activeRequests.add(author.id);
        try {
          const result = await executePull(author, state.selectedSpot, reactionMs);
          if (!result.ok) {
            await interaction.editReply({ content: result.message, embeds: [], components: [] });
            return;
          }

          await interaction.editReply({ content: null, embeds: [result.embed], components: [] });
          if (result.levelUpEmbed) {
            await interaction.channel?.send({ embeds: [result.levelUpEmbed] }).catch(() => {});
          }
        } finally {
          activeRequests.delete(author.id);
        }
      }
    } catch (err) {
      console.error('[MANCING INTERACTION ERROR]', err);
      clearTimers();
      state.closed = true;
      collector.stop('error');
      const errMsg = `❌ Terjadi kesalahan: ${err.message}`;
      try {
        if (interaction.deferred || interaction.replied) {
          await interaction.editReply({ content: errMsg, embeds: [], components: [] });
        } else {
          await interaction.reply({ content: errMsg, flags: MessageFlags.Ephemeral });
        }
      } catch {}
    } finally {
      state.busy = false;
    }
  });

  collector.on('end', async (_, reason) => {
    clearTimers();
    if (
      state.closed ||
      ['pulled', 'cancelled', 'escaped', 'deleted', 'blocked', 'error'].includes(reason)
    ) {
      return;
    }
    state.closed = true;
    try {
      await replyMsg.edit({ components: renderStatic(true).components });
    } catch (err) {
      if (err?.code !== 10008) {
        console.error('[MANCING END ERROR]', err.message);
      }
    }
  });
}

export default {
  prefix: 'mancing',
  category: 'rpg',
  aliases: ['memancing', 'fish'],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!mancing';
    const author = message.author;
    const sub = args[0]?.toLowerCase();

    if (sub === 'help' || sub === 'bantuan' || sub === '-h') {
      return message.reply({ embeds: [buildHelpEmbed(author, invoked)] });
    }

    if (activeRequests.has(author.id)) {
      return message.reply('⏳ Aksi memancingmu masih diproses, tunggu sebentar.');
    }

    try {
      message.channel?.sendTyping?.().catch(() => {});

      const userData = await api.getUser(author.id, author.username);
      if (!userData || typeof userData !== 'object') {
        throw new Error('Data pengguna tidak valid.');
      }

      // !mancing info / koleksi / ikan / stats
      if (sub === 'info' || sub === 'koleksi' || sub === 'ikan' || sub === 'stats' || sub === 'stat') {
        const lastMancing = Number(userData.lastmancing || 0);
        const canFish =
          !userData.jail?.status &&
          toNonNegNum(userData.fishingrod) > 0 &&
          toNonNegNum(userData.fishingroddurability) > 0 &&
          (!lastMancing || Date.now() >= lastMancing + COOLDOWN_MANCING);

        const replyMsg = await message.reply({
          embeds: [buildInfoEmbed(author, userData, invoked)],
          components: buildInfoButtons(canFish, false)
        });
        attachCollector(replyMsg, author, invoked, {
          view: 'info',
          userData,
          canFish
        });
        return;
      }

      // 1. Cek penjara
      const jailCheck = await checkAndClearJail(author.id, userData);
      if (jailCheck.jailed) {
        return message.reply(jailCheck.message);
      }

      // 2. Cek kepemilikan & durability pancingan
      if (toNonNegNum(userData.fishingrod) <= 0) {
        return message.reply('🎣 Kamu tidak punya pancingan! Buat dulu di `!craft`.');
      }
      if (toNonNegNum(userData.fishingroddurability) <= 0) {
        return message.reply('❗ Pancinganmu sudah rusak! Buat yang baru di `!craft`.');
      }

      // 3. Cek cooldown
      const now = Date.now();
      const lastMancing = Number(userData.lastmancing || 0);
      if (now - lastMancing < COOLDOWN_MANCING) {
        const remainingMs = COOLDOWN_MANCING - (now - lastMancing);
        const readyUnix = Math.floor((lastMancing + COOLDOWN_MANCING) / 1000);
        return message.reply(
          `🎣 Kamu baru saja memancing, istirahat dulu ya.\nKembali lagi dalam **${formatTime(remainingMs)}** (<t:${readyUnix}:R>). Cek stok ikan di \`${invoked} info\`.`
        );
      }

      // 4. Fast path: !mancing sungai / muara / laut -> langsung lempar kail
      if (sub) {
        const spotKey = resolveSpotKey(sub);
        if (!spotKey) {
          return message.reply(
            `❌ Lokasi \`${sub}\` tidak ditemukan. Pilih: \`sungai\`, \`muara\`, \`laut\`, atau ketik \`${invoked}\` untuk menu interaktif.`
          );
        }

        const spot = getSpotByKey(spotKey);
        const elig = checkSpotEligibility(spot, userData);
        if (!elig.ok) {
          return message.reply(`⚠️ Belum bisa memancing di **${spot.name}**: ${elig.issues.join(', ')}.`);
        }

        const replyMsg = await message.reply(buildWaitingPayload(author, spot));
        attachCollector(replyMsg, author, invoked, {
          view: 'waiting',
          userData,
          canFish: true,
          selectedSpot: spot
        });
        return;
      }

      // 5. Menu pilihan lokasi interaktif
      const replyMsg = await message.reply({
        embeds: [buildSpotBoardEmbed(author, userData, invoked)],
        components: buildSpotButtons(userData, false)
      });
      attachCollector(replyMsg, author, invoked, {
        view: 'spots',
        userData,
        canFish: true
      });
    } catch (error) {
      console.error('[MANCING CMD ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan saat memancing: ${error.message}`).catch(() => {});
    }
  }
};