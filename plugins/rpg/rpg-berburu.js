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

const COOLDOWN_BERBURU = 60 * 60 * 1000; // 1 jam
const TRACK_MIN_MS = 2000;
const TRACK_MAX_MS = 3500;
const ATTACK_WINDOW_MS = 15 * 1000;
const CRITICAL_WINDOW_MS = 4500;
const COLLECTOR_IDLE_MS = 90 * 1000;
const COLLECTOR_MAX_MS = 5 * 60 * 1000;

const ARMOR_DROP_BONUS = 0.10;        // +10% peluang drop saat armor aktif
const ARMOR_DAMAGE_REDUCTION = 0.60;  // Reduksi 60% damage sergapan
const SWORD_EXTRA_DROP_CHANCE = 0.10; // Bonus +1 buruan dari Sword
const BOW_AMBUSH_MULTIPLIER = 0.50;   // Bow memangkas risiko sergapan 50%

// ==================== PUSAT DATA BURUAN, SENJATA & LOKASI ====================
// Seluruh 5 key hewan lama dipertahankan agar kompatibel dengan !masak & inventory
const HUNT_ANIMALS = {
  ayam: { name: 'Ayam', emoji: '🐓' },
  babi: { name: 'Babi', emoji: '🐖' },
  kambing: { name: 'Kambing', emoji: '🐐' },
  sapi: { name: 'Sapi', emoji: '🐄' },
  kerbau: { name: 'Kerbau', emoji: '🐃' }
};

const WEAPONS = {
  sword: {
    key: 'sword',
    name: 'Sword',
    emoji: '⚔️',
    countField: 'sword',
    duraField: 'sworddurability',
    perk: '+10% peluang +1 buruan ekstra'
  },
  bow: {
    key: 'bow',
    name: 'Bow',
    emoji: '🏹',
    countField: 'bow',
    duraField: 'bowdurability',
    perk: '-50% risiko sergapan mangsa'
  }
};

const WEAPON_ALIASES = {
  sword: 'sword',
  pedang: 'sword',
  bow: 'bow',
  panah: 'bow',
  busur: 'bow'
};

const HUNT_ZONES = [
  {
    key: 'padang',
    name: 'Padang Rumput',
    shortLabel: 'Padang',
    emoji: '🌾',
    desc: 'Spot santai — gratis stamina & risiko rendah',
    duraCost: 3,
    staminaCost: 0,
    expMin: 40,
    expMax: 70,
    ambushChance: 0.15,
    dmgMin: 4,
    dmgMax: 10,
    fallbackPool: ['ayam', 'kambing', 'babi'],
    pool: [
      { key: 'ayam', chance: 0.65, min: 1, max: 3 },
      { key: 'babi', chance: 0.35, min: 1, max: 2 },
      { key: 'kambing', chance: 0.35, min: 1, max: 2 },
      { key: 'sapi', chance: 0.10, min: 1, max: 1 },
      { key: 'kerbau', chance: 0.05, min: 1, max: 1 }
    ]
  },
  {
    key: 'hutan',
    name: 'Hutan Lebat',
    shortLabel: 'Hutan',
    emoji: '🌲',
    desc: 'Peluang seimbang — sapi & kerbau lebih sering muncul',
    duraCost: 3,
    staminaCost: 10,
    expMin: 75,
    expMax: 125,
    ambushChance: 0.30,
    dmgMin: 8,
    dmgMax: 18,
    fallbackPool: ['babi', 'kambing', 'ayam'],
    pool: [
      { key: 'ayam', chance: 0.55, min: 1, max: 3 },
      { key: 'babi', chance: 0.50, min: 1, max: 2 },
      { key: 'kambing', chance: 0.50, min: 1, max: 2 },
      { key: 'sapi', chance: 0.30, min: 1, max: 1 },
      { key: 'kerbau', chance: 0.20, min: 1, max: 1 }
    ]
  },
  {
    key: 'rimba',
    name: 'Rimba Dalam',
    shortLabel: 'Rimba',
    emoji: '🏔️',
    desc: 'Buruan melimpah — hati-hati sergapan liar!',
    duraCost: 5,
    staminaCost: 18,
    expMin: 120,
    expMax: 190,
    ambushChance: 0.50,
    dmgMin: 15,
    dmgMax: 28,
    fallbackPool: ['kambing', 'sapi', 'kerbau'],
    pool: [
      { key: 'ayam', chance: 0.50, min: 2, max: 4 },
      { key: 'babi', chance: 0.60, min: 1, max: 3 },
      { key: 'kambing', chance: 0.60, min: 1, max: 3 },
      { key: 'sapi', chance: 0.50, min: 1, max: 2 },
      { key: 'kerbau', chance: 0.40, min: 1, max: 2 }
    ]
  }
];

const ZONE_ALIASES = {
  padang: 'padang',
  rumput: 'padang',
  savana: 'padang',
  padangrumput: 'padang',
  hutan: 'hutan',
  lebat: 'hutan',
  hutanlebat: 'hutan',
  rimba: 'rimba',
  dalam: 'rimba',
  pedalaman: 'rimba',
  rimbadalam: 'rimba'
};

const ENCOUNTER_CUES = [
  'Semak-semak bergoyang pelan — mangsa terlihat di jarak ideal!',
  'Target lengah tepat di depanmu! Segera lepaskan serangan!',
  'Jejak segar berujung di balik pohon — kesempatan emas untuk menyerang!',
  'Buruan berhenti sejenak di celah pepohonan — jangan sampai kabur!'
];

const AMBUSH_SCENES = [
  'Babi hutan sempat menyeruduk dari samping sebelum tumbang!',
  'Buruan yang terpojok balik menyerang dengan sengit!',
  'Hewan liar lain muncul dari semak dan menerjangmu sesaat!'
];
// =============================================================================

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

function getCurrentHealth(userData) {
  const raw = userData?.rpg?.health;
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

function resolveZoneKey(raw) {
  const clean = String(raw || '').toLowerCase().replace(/[\s_-]+/g, '');
  return ZONE_ALIASES[clean] || null;
}

function resolveWeaponKey(raw) {
  const clean = String(raw || '').toLowerCase().replace(/[\s_-]+/g, '');
  return WEAPON_ALIASES[clean] || null;
}

function getZoneByKey(key) {
  return HUNT_ZONES.find(z => z.key === key) || null;
}

function getWeaponState(userData, weaponKey) {
  const meta = WEAPONS[weaponKey];
  const count = toNonNegNum(userData?.[meta.countField]);
  const dura = toNonNegNum(userData?.[meta.duraField]);
  return { key: weaponKey, meta, count, dura, usable: count > 0 && dura > 0 };
}

function getArmorState(userData) {
  const dura = toNonNegNum(userData?.armordurability);
  // Jika field armor tersedia di DB, pastikan > 0; jika tidak ada, cukup cek armordurability
  const hasItem = userData?.armor === undefined ? true : toNonNegNum(userData.armor) > 0;
  return { dura, active: hasItem && dura > 0 };
}

function getUsableWeapons(userData) {
  return Object.keys(WEAPONS)
    .map(k => getWeaponState(userData, k))
    .filter(w => w.usable);
}

function pickDefaultWeapon(userData, preferredKey = null) {
  if (preferredKey && WEAPONS[preferredKey]) {
    const pref = getWeaponState(userData, preferredKey);
    if (pref.usable) return preferredKey;
  }
  const usable = getUsableWeapons(userData);
  if (usable.length === 0) return null;
  usable.sort((a, b) => b.dura - a.dura);
  return usable[0].key;
}

function checkZoneEligibility(zone, userData, weaponKey) {
  const stamina = getCurrentStamina(userData);
  const wState = weaponKey && WEAPONS[weaponKey] ? getWeaponState(userData, weaponKey) : null;
  const issues = [];

  if (!wState || wState.count <= 0) {
    issues.push('Belum punya senjata layak');
  } else if (wState.dura < zone.duraCost) {
    issues.push(`Dura ${wState.meta.name} kurang (${wState.dura}/${zone.duraCost})`);
  }

  if (zone.staminaCost > 0 && stamina < zone.staminaCost) {
    issues.push(`Stamina kurang (${stamina}/${zone.staminaCost})`);
  }

  return { ok: issues.length === 0, wState, stamina, issues };
}

function rollHuntLoot(zone, weaponKey, armorActive, isCritical) {
  const loot = {};
  const critMult = isCritical ? 1.25 : 1.0;
  const armorBonus = armorActive ? ARMOR_DROP_BONUS : 0;

  for (const entry of zone.pool) {
    const effectiveChance = Math.min(0.95, (entry.chance + armorBonus) * critMult);
    if (Math.random() < effectiveChance) {
      const qty = randInt(entry.min, entry.max);
      loot[entry.key] = (loot[entry.key] || 0) + qty;
    }
  }

  // Anti-zonk: jamin minimal 1 hewan dari fallback pool lokasi
  if (Object.keys(loot).length === 0) {
    const pick = zone.fallbackPool[Math.floor(Math.random() * zone.fallbackPool.length)];
    loot[pick] = 1;
  }

  // Bonus Sword: +10% peluang dapat +1 hasil ekstra
  let swordBonusAnimal = null;
  if (weaponKey === 'sword' && Math.random() < SWORD_EXTRA_DROP_CHANCE) {
    swordBonusAnimal = zone.fallbackPool[Math.floor(Math.random() * zone.fallbackPool.length)];
    loot[swordBonusAnimal] = (loot[swordBonusAnimal] || 0) + 1;
  }

  // Bonus Serangan Kritis: +1 buruan tambahan
  let critBonusAnimal = null;
  if (isCritical) {
    critBonusAnimal = zone.fallbackPool[Math.floor(Math.random() * zone.fallbackPool.length)];
    loot[critBonusAnimal] = (loot[critBonusAnimal] || 0) + 1;
  }

  return { loot, swordBonusAnimal, critBonusAnimal };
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

function buildZoneBoardEmbed(author, userData, selectedWeapon, invoked) {
  const wState = getWeaponState(userData, selectedWeapon);
  const armor = getArmorState(userData);
  const stamina = getCurrentStamina(userData);
  const hp = getCurrentHealth(userData);

  const armorLine = armor.active
    ? `🛡️ **Armor:** Aktif (Dura \`${fmt(armor.dura)}\` • +${Math.round(ARMOR_DROP_BONUS * 100)}% drop & -${Math.round(ARMOR_DAMAGE_REDUCTION * 100)}% dmg)`
    : '🛡️ **Armor:** *Tidak aktif* *(buat di `!craft` untuk bonus drop & perlindungan)*';

  const zoneLines = HUNT_ZONES.map(zone => {
    const elig = checkZoneEligibility(zone, userData, selectedWeapon);
    const status = elig.ok ? '✅ Siap' : `⚠️ *${elig.issues.join(', ')}*`;
    const costText = zone.staminaCost > 0
      ? `🔧 \`-${zone.duraCost}\` Dura • ⚡ \`-${zone.staminaCost}\` Stamina`
      : `🔧 \`-${zone.duraCost}\` Dura • ⚡ *Gratis stamina*`;
    const effectiveAmbush = Math.round(
      zone.ambushChance * (selectedWeapon === 'bow' ? BOW_AMBUSH_MULTIPLIER : 1) * 100
    );

    return (
      `${zone.emoji} **${zone.name}** — ${status}\n` +
      `└ *${zone.desc}*\n` +
      `└ ${costText} • ⚠️ Sergapan \`${effectiveAmbush}%\` • ✨ \`${zone.expMin}–${zone.expMax} XP\``
    );
  });

  return new EmbedBuilder()
    .setColor(0x228b22)
    .setAuthor({
      name: `Area Perburuan • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🏹 Pilih Lokasi Berburu')
    .setDescription(
      `${wState.meta.emoji} **Senjata Aktif:** **${wState.meta.name}** (Dura \`${fmt(wState.dura)}\` • *${wState.meta.perk}*)\n` +
      `${armorLine}\n` +
      `⚡ **Stamina:** \`${fmt(stamina)}\` • ❤️ **HP:** \`${fmt(hp)}\`\n\n` +
      `Pilih area di bawah, tunggu **Mangsa Terlihat!**, lalu klik **SERANG SEKARANG!** *(≤ ${(CRITICAL_WINDOW_MS / 1000).toFixed(1)} dtk = **Serangan Kritis!**)*`
    )
    .addFields({
      name: '🗺️ Daftar Lokasi',
      value: zoneLines.join('\n\n'),
      inline: false
    })
    .setFooter({ text: `Fast path: ${invoked} <padang|hutan|rimba> [sword|bow] • Cooldown 1 jam` });
}

function buildInfoEmbed(author, userData, invoked) {
  const sword = getWeaponState(userData, 'sword');
  const bow = getWeaponState(userData, 'bow');
  const armor = getArmorState(userData);
  const stamina = getCurrentStamina(userData);
  const hp = getCurrentHealth(userData);
  const lastHunt = Number(userData.lastberburu || 0);
  const readyAt = lastHunt + COOLDOWN_BERBURU;
  const cdText = !lastHunt || Date.now() >= readyAt
    ? '✅ Siap berburu'
    : `⏳ <t:${Math.floor(readyAt / 1000)}:R>`;

  let totalMeat = 0;
  const stockLines = Object.entries(HUNT_ANIMALS).map(([key, meta]) => {
    const qty = toNonNegNum(userData[key]);
    totalMeat += qty;
    return `${meta.emoji} **${meta.name}:** \`${fmt(qty)}\``;
  });

  const equipLines = [
    `⚔️ **Sword:** Stok \`${fmt(sword.count)}\` • Dura \`${fmt(sword.dura)}\` ${sword.usable ? '✅' : '❌'}`,
    `🏹 **Bow:** Stok \`${fmt(bow.count)}\` • Dura \`${fmt(bow.dura)}\` ${bow.usable ? '✅' : '❌'}`,
    `🛡️ **Armor:** Dura \`${fmt(armor.dura)}\` ${armor.active ? '✅ Aktif' : '❌ Nonaktif'}`
  ];

  return new EmbedBuilder()
    .setColor(0x2ecc71)
    .setAuthor({
      name: `Perlengkapan & Hasil Buruan • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🎒 Stok Buruan & Senjata')
    .addFields(
      { name: '🧰 Perlengkapan', value: equipLines.join('\n'), inline: false },
      { name: '⚡ Stamina / ❤️ HP', value: `\`${fmt(stamina)}\` / \`${fmt(hp)}\``, inline: true },
      { name: '🕒 Cooldown', value: cdText, inline: true },
      {
        name: `🥩 Stok Hasil Buruan (${fmt(totalMeat)} total)`,
        value: stockLines.join('\n'),
        inline: false
      }
    )
    .setFooter({ text: `Gunakan ${invoked} untuk berburu • Masak hasil buruan di !masak • Craft alat di !craft` });
}

function buildHelpEmbed(author, invoked) {
  return new EmbedBuilder()
    .setColor(0x228b22)
    .setAuthor({
      name: `Panduan Berburu • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🏹 Perintah Berburu')
    .setDescription(
      `• \`${invoked}\` — buka menu lokasi & pilihan senjata interaktif\n` +
      `• \`${invoked} <padang|hutan|rimba> [sword|bow]\` — langsung lacak mangsa\n` +
      `• \`${invoked} info\` / \`${invoked} stok\` — cek kondisi senjata, armor & stok buruan\n\n` +
      `**Peran Perlengkapan:**\n` +
      `• ⚔️ **Sword:** ${WEAPONS.sword.perk}\n` +
      `• 🏹 **Bow:** ${WEAPONS.bow.perk}\n` +
      `• 🛡️ **Armor:** +${Math.round(ARMOR_DROP_BONUS * 100)}% peluang drop & kurangi damage sergapan ${Math.round(ARMOR_DAMAGE_REDUCTION * 100)}% *(dura hanya berkurang saat diserang)*\n\n` +
      `💡 *Serang dalam ≤ ${(CRITICAL_WINDOW_MS / 1000).toFixed(1)} detik saat mangsa terlihat untuk **Serangan Kritis!** Jika telat, mangsa lolos tanpa memotong durability.*`
    )
    .setFooter({ text: 'Cooldown: 1 jam • Buat senjata/armor di !craft • Masak buruan di !masak' });
}

function buildBoardButtons(userData, selectedWeapon, disabled = false) {
  const zoneRow = new ActionRowBuilder().addComponents(
    ...HUNT_ZONES.map(zone => {
      const elig = checkZoneEligibility(zone, userData, selectedWeapon);
      return new ButtonBuilder()
        .setCustomId(`hunt_zone_${zone.key}`)
        .setLabel(zone.shortLabel)
        .setEmoji(zone.emoji)
        .setStyle(elig.ok ? ButtonStyle.Primary : ButtonStyle.Secondary)
        .setDisabled(disabled || !elig.ok);
    }),
    new ButtonBuilder()
      .setCustomId('hunt_info')
      .setLabel('Stok')
      .setEmoji('🎒')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('hunt_cancel')
      .setLabel('Batal')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );

  const usable = getUsableWeapons(userData);
  if (usable.length <= 1) return [zoneRow];

  const weaponRow = new ActionRowBuilder().addComponents(
    Object.values(WEAPONS).map(w => {
      const isSelected = selectedWeapon === w.key;
      return new ButtonBuilder()
        .setCustomId(`hunt_weapon_${w.key}`)
        .setLabel(isSelected ? `${w.name} (Aktif)` : `Pakai ${w.name}`)
        .setEmoji(w.emoji)
        .setStyle(isSelected ? ButtonStyle.Success : ButtonStyle.Secondary)
        .setDisabled(disabled || isSelected);
    })
  );

  return [zoneRow, weaponRow];
}

function buildInfoButtons(canHunt, disabled = false) {
  const row = new ActionRowBuilder();
  if (canHunt) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('hunt_back_zones')
        .setLabel('Pilih Lokasi')
        .setEmoji('🏹')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(disabled)
    );
  }
  row.addComponents(
    new ButtonBuilder()
      .setCustomId('hunt_cancel')
      .setLabel('Tutup')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
  return [row];
}

function buildTrackingPayload(author, zone, weaponKey) {
  const wMeta = WEAPONS[weaponKey];
  return {
    content: null,
    embeds: [
      new EmbedBuilder()
        .setColor(0x228b22)
        .setAuthor({
          name: `${zone.name} • ${author.username}`,
          iconURL: author.displayAvatarURL()
        })
        .setTitle(`${zone.emoji} Melacak Jejak Mangsa...`)
        .setDescription(
          `Berjalan menyusuri semak dengan ${wMeta.emoji} **${wMeta.name}**...\n` +
          `Bersiaplah menekan **SERANG SEKARANG!** begitu mangsa terlihat.`
        )
        .setFooter({ text: `Reaksi ≤ ${(CRITICAL_WINDOW_MS / 1000).toFixed(1)} dtk = Serangan Kritis!` })
    ],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('hunt_waiting_noop')
          .setLabel('Melacak jejak...')
          .setEmoji('🐾')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true),
        new ButtonBuilder()
          .setCustomId('hunt_cancel')
          .setLabel('Batal')
          .setEmoji('✖️')
          .setStyle(ButtonStyle.Danger)
      )
    ]
  };
}

function buildEncounterPayload(author, zone, weaponKey, cue) {
  const wMeta = WEAPONS[weaponKey];
  const deadlineUnix = Math.floor((Date.now() + ATTACK_WINDOW_MS) / 1000);
  return {
    content: null,
    embeds: [
      new EmbedBuilder()
        .setColor(0xe67e22)
        .setAuthor({
          name: `${zone.name} • ${author.username}`,
          iconURL: author.displayAvatarURL()
        })
        .setTitle('🎯 MANGSA TERLIHAT!')
        .setDescription(
          `${cue}\n\n` +
          `${wMeta.emoji} Senjata siap: **${wMeta.name}**\n` +
          `⏱️ **Mangsa kabur:** <t:${deadlineUnix}:R> *(≤ ${(CRITICAL_WINDOW_MS / 1000).toFixed(1)} dtk = **Serangan Kritis!**)*`
        )
        .setFooter({ text: 'Cepat klik tombol hijau Serang Sekarang!' })
    ],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('hunt_attack')
          .setLabel('SERANG SEKARANG!')
          .setEmoji(wMeta.emoji)
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('hunt_cancel')
          .setLabel('Biarkan')
          .setEmoji('✖️')
          .setStyle(ButtonStyle.Secondary)
      )
    ]
  };
}

async function executeAttack(author, zone, weaponKey, reactionMs) {
  const freshUser = await api.getUser(author.id, author.username);
  if (!freshUser || typeof freshUser !== 'object') {
    throw new Error('Data pengguna tidak valid.');
  }

  // 1. Re-check penjara
  const jailCheck = await checkAndClearJail(author.id, freshUser);
  if (jailCheck.jailed) {
    return { ok: false, message: jailCheck.message };
  }

  // 2. Re-check cooldown pada data terbaru
  const now = Date.now();
  const lastHunt = Number(freshUser.lastberburu || 0);
  if (now - lastHunt < COOLDOWN_BERBURU) {
    const remainingMs = COOLDOWN_BERBURU - (now - lastHunt);
    const readyUnix = Math.floor((lastHunt + COOLDOWN_BERBURU) / 1000);
    return {
      ok: false,
      message: `Hutan masih sepi, belum ada mangsa. Kembali lagi dalam **${formatTime(remainingMs)}** (<t:${readyUnix}:R>).`
    };
  }

  // 3. Re-check senjata & stamina pada data terbaru
  const elig = checkZoneEligibility(zone, freshUser, weaponKey);
  if (!elig.ok) {
    return {
      ok: false,
      message: `⚠️ Tidak bisa menyerang di **${zone.name}**: ${elig.issues.join(', ')}.`
    };
  }

  const wState = elig.wState;
  const armor = getArmorState(freshUser);
  const isCritical = reactionMs <= CRITICAL_WINDOW_MS;

  // 4. Roll hasil buruan baru dilakukan saat klik Serang (anti-reroll)
  const { loot, swordBonusAnimal, critBonusAnimal } = rollHuntLoot(zone, weaponKey, armor.active, isCritical);

  const baseExp = randInt(zone.expMin, zone.expMax);
  const expGained = isCritical ? Math.round(baseExp * 1.3) : baseExp;

  // 5. Roll risiko sergapan (dipengaruhi senjata Bow & Serangan Kritis)
  const effectiveAmbush =
    zone.ambushChance *
    (weaponKey === 'bow' ? BOW_AMBUSH_MULTIPLIER : 1) *
    (isCritical ? 0.5 : 1);

  if (!freshUser.rpg || typeof freshUser.rpg !== 'object') {
    freshUser.rpg = { level: 1, exp: 0, health: 100, mana: 50 };
  }

  const hpBefore = getCurrentHealth(freshUser);
  let hpAfter = hpBefore;
  let hpLost = 0;
  let ambushScene = null;
  let armorUsed = false;
  let armorAfter = armor.dura;

  if (Math.random() < effectiveAmbush) {
    ambushScene = AMBUSH_SCENES[Math.floor(Math.random() * AMBUSH_SCENES.length)];
    const rawDmg = randInt(zone.dmgMin, zone.dmgMax);
    if (armor.active) {
      hpLost = Math.max(1, Math.round(rawDmg * (1 - ARMOR_DAMAGE_REDUCTION)));
      armorAfter = Math.max(0, armor.dura - 1);
      armorUsed = true;
    } else {
      hpLost = rawDmg;
    }
    hpAfter = hpBefore > 0 ? Math.max(1, hpBefore - hpLost) : 0;
    freshUser.rpg.health = hpAfter;
    if (armorUsed) freshUser.armordurability = armorAfter;
  }

  // 6. Simpan loot, XP, durability senjata terpilih, stamina & cooldown
  for (const [animalKey, qty] of Object.entries(loot)) {
    freshUser[animalKey] = toNonNegNum(freshUser[animalKey]) + qty;
  }

  const weaponDuraAfter = Math.max(0, wState.dura - zone.duraCost);
  const staminaAfter = Math.max(0, elig.stamina - zone.staminaCost);

  freshUser[wState.meta.duraField] = weaponDuraAfter;
  if (zone.staminaCost > 0) freshUser.stamina = staminaAfter;
  freshUser.rpg.exp = toNonNegNum(freshUser.rpg.exp) + expGained;
  freshUser.lastberburu = now;

  await saveUserWithRetry(author.id, freshUser);

  const secLabel = (Math.max(100, reactionMs) / 1000).toFixed(1);
  const bannerLines = [
    isCritical
      ? `💥 **Serangan Kritis!** (\`${secLabel} dtk\`) — peluang drop **1.25×**, **+1 ${HUNT_ANIMALS[critBonusAnimal]?.name || 'buruan'}**, & **+30% XP**!`
      : `🎯 **Tepat Sasaran!** (\`${secLabel} dtk\`) di ${zone.emoji} **${zone.name}**`
  ];
  if (swordBonusAnimal) {
    bannerLines.push(`⚔️ *Bonus Sword:* dapat **+1 ${HUNT_ANIMALS[swordBonusAnimal].emoji} ${HUNT_ANIMALS[swordBonusAnimal].name}** ekstra!`);
  }
  if (armor.active && !ambushScene) {
    bannerLines.push(`🛡️ *Bonus Armor:* +${Math.round(ARMOR_DROP_BONUS * 100)}% peluang drop (durability utuh).`);
  }

  const lootLines = Object.entries(loot).map(([animalKey, qty]) => {
    const meta = HUNT_ANIMALS[animalKey];
    return `${meta.emoji} **${meta.name}** ×**\`${qty}\`**`;
  });

  const conditionLines = [
    `${wState.meta.emoji} **Dura ${wState.meta.name}:** \`${fmt(wState.dura)}\` → **\`${fmt(weaponDuraAfter)}\`** (-\`${zone.duraCost}\`)`
  ];
  if (zone.staminaCost > 0) {
    conditionLines.push(`⚡ **Stamina:** \`${fmt(elig.stamina)}\` → **\`${fmt(staminaAfter)}\`** (-\`${zone.staminaCost}\`)`);
  }
  if (ambushScene) {
    conditionLines.push(
      armorUsed
        ? `🛡️ **Dura Armor:** \`${fmt(armor.dura)}\` → **\`${fmt(armorAfter)}\`** (-1 menahan sergapan)`
        : `⚠️ *Tanpa armor — kamu menerima damage penuh!*`
    );
    conditionLines.push(`❤️ **HP:** \`${fmt(hpBefore)}\` → **\`${fmt(hpAfter)}\`** (-\`${hpLost}\`)`);
  }
  if (weaponDuraAfter === 0) {
    conditionLines.push(`⚠️ *${wState.meta.name} rusak! Buat baru di \`!craft\`.*`);
  }
  if (armorUsed && armorAfter === 0) {
    conditionLines.push('⚠️ *Armormu hancur saat menahan serangan! Buat baru di `!craft`.*');
  }
  if (ambushScene && hpAfter > 0 && hpAfter <= 25) {
    conditionLines.push('🩹 *HP kamu menipis — segera pulihkan sebelum berburu lagi!*');
  }

  const descParts = [bannerLines.join('\n'), lootLines.join('\n')];
  if (ambushScene) {
    descParts.push(`> 🩸 **Sergapan!** ${ambushScene}`);
  }

  const nextReadyUnix = Math.floor((now + COOLDOWN_BERBURU) / 1000);
  const embed = new EmbedBuilder()
    .setColor(ambushScene ? 0xf39c12 : 0x2ecc71)
    .setAuthor({
      name: `Hasil Perburuan • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🎉 Perburuan Berhasil!')
    .setDescription(descParts.join('\n\n'))
    .addFields(
      { name: '✨ XP Didapat', value: `+\`${fmt(expGained)}\` XP`, inline: true },
      { name: '🕒 Berburu Lagi', value: `<t:${nextReadyUnix}:R>`, inline: true },
      { name: '📊 Kondisi', value: conditionLines.join('\n'), inline: false }
    )
    .setFooter({ text: 'Gunakan hasil buruanmu untuk dimasak di !masak' });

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
      console.error('[BERBURU LEVELUP CHECK ERROR]', lvlErr);
    }
  }

  return { ok: true, embed, levelUpEmbed };
}

function attachCollector(replyMsg, author, invoked, initialState) {
  const state = {
    view: initialState.view, // 'zones' | 'info' | 'tracking' | 'encounter'
    userData: initialState.userData,
    canHunt: Boolean(initialState.canHunt),
    selectedWeapon: initialState.selectedWeapon || null,
    selectedZone: initialState.selectedZone || null,
    encounterAt: 0,
    trackTimer: null,
    escapeTimer: null,
    busy: false,
    closed: false
  };

  const clearTimers = () => {
    if (state.trackTimer) {
      clearTimeout(state.trackTimer);
      state.trackTimer = null;
    }
    if (state.escapeTimer) {
      clearTimeout(state.escapeTimer);
      state.escapeTimer = null;
    }
  };

  const renderStatic = (disabled = false) => {
    if (state.view === 'info') {
      return {
        embeds: [buildInfoEmbed(author, state.userData, invoked)],
        components: buildInfoButtons(state.canHunt, disabled)
      };
    }
    return {
      embeds: [buildZoneBoardEmbed(author, state.userData, state.selectedWeapon, invoked)],
      components: buildBoardButtons(state.userData, state.selectedWeapon, disabled)
    };
  };

  const collector = replyMsg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    idle: COLLECTOR_IDLE_MS,
    time: COLLECTOR_MAX_MS
  });

  const scheduleEncounter = (zone, weaponKey) => {
    clearTimers();
    const waitMs = randInt(TRACK_MIN_MS, TRACK_MAX_MS);

    state.trackTimer = setTimeout(async () => {
      state.trackTimer = null;
      if (state.closed || state.view !== 'tracking') return;

      const cue = ENCOUNTER_CUES[Math.floor(Math.random() * ENCOUNTER_CUES.length)];
      try {
        await replyMsg.edit(buildEncounterPayload(author, zone, weaponKey, cue));
      } catch (err) {
        if (err?.code !== 10008) {
          console.error('[BERBURU ENCOUNTER EDIT ERROR]', err.message);
        }
        clearTimers();
        state.closed = true;
        collector.stop('deleted');
        return;
      }

      if (state.closed) return;
      state.view = 'encounter';
      state.encounterAt = Date.now();

      state.escapeTimer = setTimeout(async () => {
        state.escapeTimer = null;
        if (state.closed || state.view !== 'encounter') return;

        state.closed = true;
        collector.stop('escaped');
        try {
          await replyMsg.edit({
            embeds: [
              new EmbedBuilder()
                .setColor(0x95a5a6)
                .setAuthor({
                  name: `${zone.name} • ${author.username}`,
                  iconURL: author.displayAvatarURL()
                })
                .setTitle('💨 Mangsa Keburu Kabur!')
                .setDescription(
                  `Kamu terlambat menyerang di ${zone.emoji} **${zone.name}**.\n` +
                  `Tenang — **durability senjata, armor, stamina & cooldown tidak terpotong**. Coba lagi dengan \`${invoked}\`!`
                )
            ],
            components: []
          });
        } catch (err) {
          if (err?.code !== 10008) {
            console.error('[BERBURU ESCAPE EDIT ERROR]', err.message);
          }
        }
      }, ATTACK_WINDOW_MS);
    }, waitMs);
  };

  // Fast path (!berburu <zona> [senjata]) langsung mulai pelacakan
  if (state.view === 'tracking' && state.selectedZone && state.selectedWeapon) {
    scheduleEncounter(state.selectedZone, state.selectedWeapon);
  }

  collector.on('collect', async (interaction) => {
    if (interaction.user.id !== author.id) {
      return interaction.reply({
        content: 'Sesi berburu ini milik pemain lain!',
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

      if (cid === 'hunt_cancel') {
        clearTimers();
        state.closed = true;
        collector.stop('cancelled');
        await interaction.update({
          embeds: [
            new EmbedBuilder()
              .setColor(0x95a5a6)
              .setTitle('🏹 Perburuan Dibatalkan')
              .setDescription('Kamu menarik diri dari area buruan. Tidak ada durability, stamina, atau cooldown yang terpakai.')
          ],
          components: []
        });
        return;
      }

      if (cid === 'hunt_info' && state.view === 'zones') {
        state.view = 'info';
        await interaction.update(renderStatic(false));
        return;
      }

      if (cid === 'hunt_back_zones' && state.view === 'info') {
        if (!state.canHunt || !state.selectedWeapon) return;
        state.view = 'zones';
        await interaction.update(renderStatic(false));
        return;
      }

      if (cid.startsWith('hunt_weapon_') && state.view === 'zones') {
        const wKey = cid.replace('hunt_weapon_', '');
        if (!WEAPONS[wKey]) return;
        const wState = getWeaponState(state.userData, wKey);
        if (!wState.usable) {
          return interaction.reply({
            content: `⚠️ **${wState.meta.name}** kamu tidak tersedia atau durability sudah habis.`,
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }
        state.selectedWeapon = wKey;
        await interaction.update(renderStatic(false));
        return;
      }

      if (cid.startsWith('hunt_zone_') && state.view === 'zones') {
        const zKey = cid.replace('hunt_zone_', '');
        const zone = getZoneByKey(zKey);
        if (!zone || !state.selectedWeapon) return;

        const elig = checkZoneEligibility(zone, state.userData, state.selectedWeapon);
        if (!elig.ok) {
          return interaction.reply({
            content: `⚠️ Belum bisa berburu di **${zone.name}**: ${elig.issues.join(', ')}.`,
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        state.selectedZone = zone;
        state.view = 'tracking';
        await interaction.update(buildTrackingPayload(author, zone, state.selectedWeapon));
        scheduleEncounter(zone, state.selectedWeapon);
        return;
      }

      if (cid === 'hunt_attack' && state.view === 'encounter' && state.selectedZone && state.selectedWeapon) {
        clearTimers();
        const reactionMs = Math.max(0, Date.now() - state.encounterAt);

        if (activeRequests.has(author.id)) {
          state.closed = true;
          collector.stop('blocked');
          await interaction.update({
            content: '⏳ Aksi sebelumnya masih diproses, silakan coba berburu lagi.',
            embeds: [],
            components: []
          });
          return;
        }

        state.closed = true;
        collector.stop('attacked');
        await interaction.deferUpdate();

        activeRequests.add(author.id);
        try {
          const result = await executeAttack(author, state.selectedZone, state.selectedWeapon, reactionMs);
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
      console.error('[BERBURU INTERACTION ERROR]', err);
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
      ['attacked', 'cancelled', 'escaped', 'deleted', 'blocked', 'error'].includes(reason)
    ) {
      return;
    }
    state.closed = true;
    try {
      await replyMsg.edit({ components: renderStatic(true).components });
    } catch (err) {
      if (err?.code !== 10008) {
        console.error('[BERBURU END ERROR]', err.message);
      }
    }
  });
}

export default {
  prefix: 'berburu',
  category: 'rpg',
  aliases: ['hunt'],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!berburu';
    const author = message.author;
    const sub = args[0]?.toLowerCase();

    if (sub === 'help' || sub === 'bantuan' || sub === '-h') {
      return message.reply({ embeds: [buildHelpEmbed(author, invoked)] });
    }

    if (activeRequests.has(author.id)) {
      return message.reply('⏳ Aksi berburumu masih diproses, tunggu sebentar.');
    }

    try {
      message.channel?.sendTyping?.().catch(() => {});

      const userData = await api.getUser(author.id, author.username);
      if (!userData || typeof userData !== 'object') {
        throw new Error('Data pengguna tidak valid.');
      }

      // !berburu info / stok / stats / tas
      if (sub === 'info' || sub === 'stok' || sub === 'stats' || sub === 'stat' || sub === 'tas') {
        const lastHunt = Number(userData.lastberburu || 0);
        const defaultWeapon = pickDefaultWeapon(userData);
        const canHunt =
          !userData.jail?.status &&
          Boolean(defaultWeapon) &&
          (!lastHunt || Date.now() >= lastHunt + COOLDOWN_BERBURU);

        const replyMsg = await message.reply({
          embeds: [buildInfoEmbed(author, userData, invoked)],
          components: buildInfoButtons(canHunt, false)
        });
        attachCollector(replyMsg, author, invoked, {
          view: 'info',
          userData,
          canHunt,
          selectedWeapon: defaultWeapon
        });
        return;
      }

      // 1. Cek penjara
      const jailCheck = await checkAndClearJail(author.id, userData);
      if (jailCheck.jailed) {
        return message.reply(jailCheck.message);
      }

      // 2. Cek kepemilikan & durability senjata secara berpasangan
      const sword = getWeaponState(userData, 'sword');
      const bow = getWeaponState(userData, 'bow');
      if (sword.count <= 0 && bow.count <= 0) {
        return message.reply('🏹 Kamu tidak punya senjata! Buat `sword` atau `bow` di `!craft` untuk berburu.');
      }
      if (!sword.usable && !bow.usable) {
        return message.reply('❗ Senjatamu sudah rusak semua. Buat yang baru di `!craft`.');
      }

      // 3. Cek cooldown
      const now = Date.now();
      const lastHunt = Number(userData.lastberburu || 0);
      if (now - lastHunt < COOLDOWN_BERBURU) {
        const remainingMs = COOLDOWN_BERBURU - (now - lastHunt);
        const readyUnix = Math.floor((lastHunt + COOLDOWN_BERBURU) / 1000);
        return message.reply(
          `🌲 Hutan masih sepi, belum ada mangsa.\nKembali lagi dalam **${formatTime(remainingMs)}** (<t:${readyUnix}:R>). Cek stok di \`${invoked} info\`.`
        );
      }

      // 4. Parse argumen opsional (zona dan/atau senjata, urutan bebas)
      let requestedZoneKey = null;
      let requestedWeaponKey = null;
      for (const token of args) {
        const z = resolveZoneKey(token);
        if (z && !requestedZoneKey) {
          requestedZoneKey = z;
          continue;
        }
        const w = resolveWeaponKey(token);
        if (w && !requestedWeaponKey) {
          requestedWeaponKey = w;
          continue;
        }
        return message.reply(
          `❌ Argumen \`${token}\` tidak dikenali. Gunakan lokasi (\`padang\`, \`hutan\`, \`rimba\`) dan/atau senjata (\`sword\`, \`bow\`), atau ketik \`${invoked}\` untuk menu interaktif.`
        );
      }

      if (requestedWeaponKey) {
        const reqW = getWeaponState(userData, requestedWeaponKey);
        if (!reqW.usable) {
          return message.reply(
            `⚠️ **${reqW.meta.name}** kamu tidak tersedia atau durability-nya habis. Cek status alat di \`${invoked} info\`.`
          );
        }
      }

      const selectedWeapon = pickDefaultWeapon(userData, requestedWeaponKey);

      // 5. Fast path jika lokasi langsung ditulis
      if (requestedZoneKey) {
        const zone = getZoneByKey(requestedZoneKey);
        const elig = checkZoneEligibility(zone, userData, selectedWeapon);
        if (!elig.ok) {
          return message.reply(`⚠️ Belum bisa berburu di **${zone.name}**: ${elig.issues.join(', ')}.`);
        }

        const replyMsg = await message.reply(buildTrackingPayload(author, zone, selectedWeapon));
        attachCollector(replyMsg, author, invoked, {
          view: 'tracking',
          userData,
          canHunt: true,
          selectedWeapon,
          selectedZone: zone
        });
        return;
      }

      // 6. Menu pilihan lokasi & toggle senjata interaktif
      const replyMsg = await message.reply({
        embeds: [buildZoneBoardEmbed(author, userData, selectedWeapon, invoked)],
        components: buildBoardButtons(userData, selectedWeapon, false)
      });
      attachCollector(replyMsg, author, invoked, {
        view: 'zones',
        userData,
        canHunt: true,
        selectedWeapon
      });
    } catch (error) {
      console.error('[BERBURU CMD ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan saat berburu: ${error.message}`).catch(() => {});
    }
  }
};