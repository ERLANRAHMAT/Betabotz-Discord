import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags
} from 'discord.js';
import api from '../../services/api-handler.js';

const activeRequests = new Set(); // Anti double-click / race condition lock per userId

// Cooldown in-memory agar aman tanpa bergantung pada field skema DB baru
const guessCooldowns = new Map();
const breakoutCooldowns = new Map();
const workCooldowns = new Map();

const BAIL_COST = 50000;
const DEFAULT_JAIL_MS = 24 * 60 * 60 * 1000; // Acuan progress bar (24 jam)
const MAX_JAIL_CAP_MS = 48 * 60 * 60 * 1000; // Batas maksimal tahanan akibat gagal kabur

const GUESS_COOLDOWN_MS = 10 * 60 * 1000;    // 10 menit
const BREAKOUT_COOLDOWN_MS = 15 * 60 * 1000; // 15 menit
const BREAKOUT_SUCCESS_RATE = 0.35;          // 35% lolos kabur
const BREAKOUT_PENALTY_MS = 30 * 60 * 1000;  // +30 menit jika ketangkap

const WORK_COOLDOWN_MS = 15 * 60 * 1000;     // 15 menit
const WORK_REDUCE_MIN_MIN = 45;              // Potong 45–60 menit per sesi
const WORK_REDUCE_MAX_MIN = 60;
const WORK_STEP_TIMEOUT_MS = 25 * 1000;      // 25 detik per langkah kerja

const REFRESH_COOLDOWN_MS = 3000;
const COLLECTOR_IDLE_MS = 90 * 1000;
const COLLECTOR_MAX_MS = 5 * 60 * 1000;
const MAX_REASON_LENGTH = 200;
const DEFAULT_REASON = 'Tidak ada alasan yang diberikan.';

const MENTION_REGEX = /^<@!?(\d{17,20})>$/;
const SNOWFLAKE_REGEX = /^\d{17,20}$/;

const HELP_SUBCOMMANDS = new Set(['help', 'bantuan', '-h']);
const PAY_SUBCOMMANDS = new Set(['bayar', 'pay', 'tebus', 'denda']);
const GUESS_SUBCOMMANDS = new Set(['tebak', 'kunci', 'guess', 'bobol']);
const BREAKOUT_SUBCOMMANDS = new Set(['kabur', 'terobos', 'escape', 'lari']);
const WORK_SUBCOMMANDS = new Set(['kerja', 'sosial', 'sapu', 'work']);

// ==================== PUSAT DATA JALUR & TUGAS ====================
const BREAKOUT_ROUTES = [
  {
    key: 'gorong',
    label: 'Gorong-gorong',
    emoji: '🕳️',
    winText: 'Kamu merangkak menembus saluran air bawah tanah dan keluar tepat di luar tembok penjara!',
    failText: 'Besi saluran air berbunyi nyaring — lampu sorot menara langsung mengarah ke posisimu!'
  },
  {
    key: 'dapur',
    label: 'Lorong Dapur',
    emoji: '🚪',
    winText: 'Menyelinap di balik troli logistik dapur, kamu berhasil melenggang keluar lewat pintu belakang!',
    failText: 'Koki penjara memergoki seragam tahananmu dan langsung menekan tombol alarm!'
  },
  {
    key: 'pagar',
    label: 'Pagar Belakang',
    emoji: '🗼',
    winText: 'Saat pergantian jaga sipir, kamu memanjat pagar kawat dan melompat kabur ke semak-semak!',
    failText: 'Sepatumu tersangkut di kawat atas — petugas patroli keburu menangkap kakimu!'
  }
];

const WORK_STEPS = [
  { label: 'Sapu Sel', emoji: '🧹', desc: 'Sapu debu dan kotoran di sudut sel tahanan!' },
  { label: 'Pel Koridor', emoji: '🪣', desc: 'Pel lantai lorong sampai mengilap!' },
  { label: 'Angkut Sampah', emoji: '🗑️', desc: 'Buang karung sampah ke luar blok tahanan!' }
];

const WORK_DECOYS = [
  { label: 'Rebahan', emoji: '🛌' },
  { label: 'Ngobrol', emoji: '💬' },
  { label: 'Makan', emoji: '🍜' },
  { label: 'Melamun', emoji: '💤' }
];
// ==================================================================

function toNonNegNum(value) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function fmt(value) {
  return Math.floor(Number(value ?? 0)).toLocaleString('id-ID');
}

function randInt(min, max) {
  if (min >= max) return min;
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function renderBar(current, max, width = 12) {
  const safeMax = Math.max(1, max);
  const ratio = Math.max(0, Math.min(1, current / safeMax));
  const filled = Math.round(ratio * width);
  return `\`[${'█'.repeat(filled)}${'░'.repeat(width - filled)}]\``;
}

function sanitizeReason(raw) {
  const clean = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return DEFAULT_REASON;
  return clean.slice(0, MAX_REASON_LENGTH);
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  if (totalSeconds === 0) return 'sebentar lagi';

  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (days > 0) parts.push(`${days} hari`);
  if (hours > 0) parts.push(`${hours} jam`);
  if (minutes > 0) parts.push(`${minutes} menit`);
  if (seconds > 0 && days === 0) parts.push(`${seconds} detik`);

  return parts.length ? parts.join(' ') : 'sebentar lagi';
}

function sweepExpired(map, now = Date.now()) {
  if (map.size < 500) return;
  for (const [k, until] of map) {
    if (now >= until) map.delete(k);
  }
}

function getCooldownUntil(map, userId, now = Date.now()) {
  sweepExpired(map, now);
  const until = map.get(userId) || 0;
  if (until <= now) {
    map.delete(userId);
    return 0;
  }
  return until;
}

function clearUserCooldowns(userId) {
  guessCooldowns.delete(userId);
  breakoutCooldowns.delete(userId);
  workCooldowns.delete(userId);
}

function acquireLocks(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  for (const id of unique) {
    if (activeRequests.has(id)) return null;
  }
  for (const id of unique) activeRequests.add(id);
  return unique;
}

function releaseLocks(ids) {
  if (!ids) return;
  for (const id of ids) activeRequests.delete(id);
}

function getJailState(userData) {
  const raw = userData?.jail;
  if (!raw || typeof raw !== 'object' || !raw.status) {
    return { state: 'free', until: 0, remainingMs: 0, reason: '' };
  }

  const until = Number(raw.until);
  const reason = sanitizeReason(raw.reason);

  // Guard: until tidak valid / 0 / sudah lewat dianggap kedaluwarsa agar tidak soft-lock
  if (!Number.isFinite(until) || until <= 0 || Date.now() >= until) {
    return { state: 'expired', until: 0, remainingMs: 0, reason };
  }

  return {
    state: 'active',
    until,
    remainingMs: until - Date.now(),
    reason
  };
}

function buildClearedJail() {
  return { status: false, reason: null, until: 0 };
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

async function resolveFriendTarget(message, tokens) {
  const mentionIds = [];
  const otherTokens = [];

  for (const token of tokens) {
    const match = token.match(MENTION_REGEX);
    if (match) mentionIds.push(match[1]);
    else otherTokens.push(token);
  }

  const uniqueMentionIds = [...new Set(mentionIds)];
  if (uniqueMentionIds.length > 1) {
    return { error: 'Hanya bisa menebus **1 pemain** dalam satu perintah.' };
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
      error: `Argumen \`${otherTokens[0]}\` tidak dikenali. Gunakan \`!keluarpenjara bayar\` untuk diri sendiri atau \`!keluarpenjara bayar @user\` untuk menebus teman.`
    };
  }

  if (message.reference?.messageId) {
    const replied = await message.fetchReference().catch(() => null);
    if (replied?.author) return { targetUser: replied.author };
  }

  return { targetUser: null };
}

function buildWorkStepConfig(stepIndex) {
  const info = WORK_STEPS[stepIndex];
  const shuffledDecoys = [...WORK_DECOYS].sort(() => Math.random() - 0.5).slice(0, 2);
  const hitSlot = randInt(0, 2);
  const buttons = [];

  let decoyIdx = 0;
  for (let slot = 0; slot < 3; slot++) {
    if (slot === hitSlot) {
      buttons.push({
        isHit: true,
        label: info.label,
        emoji: info.emoji
      });
    } else {
      const decoy = shuffledDecoys[decoyIdx++];
      buttons.push({
        isHit: false,
        label: decoy.label,
        emoji: decoy.emoji
      });
    }
  }

  return { stepIndex, info, buttons };
}

// ==================== EMBED BUILDERS ====================
function buildHelpEmbed(author, invoked) {
  return new EmbedBuilder()
    .setColor(0x34495e)
    .setAuthor({
      name: `Panduan Ruang Tahanan • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('⛓️ Perintah Keluar Penjara')
    .setDescription(
      `• \`${invoked}\` — buka **Ruang Tahanan** (pilih 4 jalur kebebasan)\n` +
      `• \`${invoked} bayar\` — langsung bayar denda **Rp${fmt(BAIL_COST)}**\n` +
      `• \`${invoked} bayar @user\` — tebus teman yang dipenjara *(bisa reply / User ID)*\n` +
      `• \`${invoked} tebak\` — main tebak kunci sel (1–5, peluang 20%)\n` +
      `• \`${invoked} kabur\` — terobos sipir (35% bebas, 65% **+30 menit**)\n` +
      `• \`${invoked} kerja\` — kerja sosial (potong **${WORK_REDUCE_MIN_MIN}–${WORK_REDUCE_MAX_MIN} menit**)`
    )
    .setFooter({ text: 'Alias: !keluarpenjara, !bail, !bebas • Cek status dengan !checkjail' });
}

function buildAlreadyFreeEmbed(author, autoReleased = false, previousReason = '') {
  const embed = new EmbedBuilder()
    .setColor(0x2ecc71)
    .setAuthor({
      name: `Status Penjara • ${author.username}`,
      iconURL: author.displayAvatarURL()
    });

  if (autoReleased) {
    embed
      .setTitle('🎉 Masa Tahanan Sudah Berakhir!')
      .setDescription(
        `Status penjaramu sebenarnya sudah habis — kamu dibebaskan **secara gratis** tanpa memotong uang denda!` +
        (previousReason ? `\n\n**Alasan Sebelumnya:**\n> ${previousReason}` : '')
      )
      .setFooter({ text: 'Semua perintah RPG sudah bisa digunakan kembali.' });
  } else {
    embed
      .setTitle('✅ Kamu Tidak Sedang Di Penjara')
      .setDescription('Catatanmu bebas! Kamu bisa menebus teman yang ditahan memakai `!keluarpenjara bayar @user`.')
      .setFooter({ text: 'Cek status pemain lain dengan !checkjail @user' });
  }

  return embed;
}

function buildMainMenuEmbed(author, userData, jailState, invoked) {
  const money = toNonNegNum(userData?.money);
  const unix = Math.floor(jailState.until / 1000);
  const now = Date.now();

  const guessUntil = getCooldownUntil(guessCooldowns, author.id, now);
  const breakUntil = getCooldownUntil(breakoutCooldowns, author.id, now);
  const workUntil = getCooldownUntil(workCooldowns, author.id, now);

  const bailStatus = money >= BAIL_COST
    ? `✅ Siap (saldo: \`Rp${fmt(money)}\`)`
    : `❌ Kurang \`Rp${fmt(BAIL_COST - money)}\``;

  const guessStatus = guessUntil
    ? `⏳ <t:${Math.floor(guessUntil / 1000)}:R>`
    : '✅ Siap *(gratis, peluang 20%)*';

  const breakStatus = breakUntil
    ? `⏳ <t:${Math.floor(breakUntil / 1000)}:R>`
    : '✅ Siap *(35% bebas • 65% +30 mnt)*';

  const workStatus = workUntil
    ? `⏳ <t:${Math.floor(workUntil / 1000)}:R>`
    : `✅ Siap *(potong ${WORK_REDUCE_MIN_MIN}–${WORK_REDUCE_MAX_MIN} mnt)*`;

  return new EmbedBuilder()
    .setColor(0xe74c3c)
    .setAuthor({
      name: `Ruang Tahanan • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('⛓️ Pilih Cara Keluar Penjara')
    .setDescription(
      `**Alasan Penahanan:**\n> ${jailState.reason}\n\n` +
      `⏱️ **Sisa Waktu:** ${renderBar(Math.min(jailState.remainingMs, DEFAULT_JAIL_MS), DEFAULT_JAIL_MS)} **${formatDuration(jailState.remainingMs)}**\n` +
      `🕒 **Jadwal Bebas:** <t:${unix}:F> (<t:${unix}:R>)`
    )
    .addFields(
      { name: `💸 Bayar Denda (Rp${fmt(BAIL_COST)})`, value: bailStatus, inline: true },
      { name: '🔑 Tebak Kunci (1–5)', value: guessStatus, inline: true },
      { name: '🏃 Terobos Sipir', value: breakStatus, inline: true },
      { name: '🧹 Kerja Sosial', value: workStatus, inline: true }
    )
    .setFooter({ text: `Shortcut: ${invoked} bayar • ${invoked} tebak • ${invoked} kabur • ${invoked} kerja` });
}

function buildConfirmBailEmbed(payer, targetUser, payerData, targetJailState, isFriend) {
  const money = toNonNegNum(payerData?.money);
  const remaining = Math.max(0, money - BAIL_COST);
  const unix = Math.floor(targetJailState.until / 1000);

  return new EmbedBuilder()
    .setColor(0xf39c12)
    .setAuthor({
      name: `Konfirmasi Denda • ${payer.username}`,
      iconURL: payer.displayAvatarURL()
    })
    .setTitle(isFriend ? `💸 Tebus ${targetUser.username} dari Penjara?` : '💸 Bayar Denda Kebebasan?')
    .setThumbnail(targetUser.displayAvatarURL())
    .setDescription(
      (isFriend ? `👤 **Tahanan:** ${targetUser} (\`${targetUser.username}\`)\n` : '') +
      `📝 **Alasan:** ${targetJailState.reason}\n` +
      `⏱️ **Sisa Tahanan:** **${formatDuration(targetJailState.remainingMs)}** (<t:${unix}:R>)\n\n` +
      `💵 **Biaya Denda:** **Rp${fmt(BAIL_COST)}**\n` +
      `💰 **Saldo Kamu:** \`Rp${fmt(money)}\` → **\`Rp${fmt(remaining)}\`**`
    )
    .setFooter({ text: 'Denda tidak dapat dikembalikan setelah dibayar.' });
}

function buildGuessEmbed(author) {
  return new EmbedBuilder()
    .setColor(0x3498db)
    .setAuthor({
      name: `Bobol Gembok Sel • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🔑 Tebak Kunci Sel (1–5)')
    .setDescription(
      'Sipir menggantung **5 nomor kunci** di dinding koridor.\n' +
      'Pilih **1 angka** di bawah — jika cocok, pintu sel langsung terbuka **gratis!**\n\n' +
      '🎯 **Peluang Menang:** `20%` (1 dari 5)\n' +
      '⏳ **Jika Salah:** Cooldown `10 menit` *(tidak menambah masa tahanan)*.'
    )
    .setFooter({ text: 'Kode kunci diacak tepat saat kamu menekan tombol!' });
}

function buildBreakoutEmbed(author, jailState) {
  const unix = Math.floor(jailState.until / 1000);
  const routesText = BREAKOUT_ROUTES.map(r => `${r.emoji} **${r.label}**`).join(' • ');

  return new EmbedBuilder()
    .setColor(0xe67e22)
    .setAuthor({
      name: `Pelarian Berisiko • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🏃 Terobos Pengawalan Sipir!')
    .setDescription(
      `Pilih salah satu jalur kabur di bawah ini:\n${routesText}\n\n` +
      `✅ **Lolos (${Math.round(BREAKOUT_SUCCESS_RATE * 100)}%):** Langsung bebas tanpa bayar denda!\n` +
      `❌ **Tertangkap (${Math.round((1 - BREAKOUT_SUCCESS_RATE) * 100)}%):** Hukuman **+30 menit** *(maks. 48 jam)* & cooldown \`15 menit\`.\n\n` +
      `🕒 **Jadwal bebas saat ini:** <t:${unix}:R>`
    )
    .setFooter({ text: 'Pilih jalur dengan nalurimu — hasil diundi saat tombol diklik!' });
}

function buildWorkStepEmbed(author, stepConfig) {
  const deadlineUnix = Math.floor((Date.now() + WORK_STEP_TIMEOUT_MS) / 1000);
  const stepNum = stepConfig.stepIndex + 1;
  const progress = Array.from({ length: WORK_STEPS.length }, (_, idx) => {
    if (idx < stepConfig.stepIndex) return '✅';
    if (idx === stepConfig.stepIndex) return '🟢';
    return '⬜';
  }).join(' ');

  return new EmbedBuilder()
    .setColor(0x2ecc71)
    .setAuthor({
      name: `Kerja Sosial (${stepNum}/${WORK_STEPS.length}) • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(`${stepConfig.info.emoji} Tugas: ${stepConfig.info.label}`)
    .setDescription(
      `${stepConfig.info.desc}\n\n` +
      `**Progres:** ${progress}\n` +
      `⏱️ **Batas waktu langkah ini:** <t:${deadlineUnix}:R>\n` +
      `👉 Klik tombol hijau **${stepConfig.info.label}**!`
    )
    .setFooter({ text: `Selesaikan 3 langkah cepat untuk memotong ${WORK_REDUCE_MIN_MIN}–${WORK_REDUCE_MAX_MIN} menit masa tahanan.` });
}

// ==================== COMPONENT BUILDERS ====================
function buildMainMenuButtons(author, userData, disabled = false) {
  const money = toNonNegNum(userData?.money);
  const now = Date.now();
  const guessReady = !getCooldownUntil(guessCooldowns, author.id, now);
  const breakReady = !getCooldownUntil(breakoutCooldowns, author.id, now);
  const workReady = !getCooldownUntil(workCooldowns, author.id, now);

  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('kp_bail_ask')
        .setLabel('Bayar Denda')
        .setEmoji('💸')
        .setStyle(money >= BAIL_COST ? ButtonStyle.Success : ButtonStyle.Secondary)
        .setDisabled(disabled || money < BAIL_COST),
      new ButtonBuilder()
        .setCustomId('kp_guess_open')
        .setLabel('Tebak Kunci')
        .setEmoji('🔑')
        .setStyle(guessReady ? ButtonStyle.Primary : ButtonStyle.Secondary)
        .setDisabled(disabled || !guessReady),
      new ButtonBuilder()
        .setCustomId('kp_breakout_open')
        .setLabel('Terobos Sipir')
        .setEmoji('🏃')
        .setStyle(breakReady ? ButtonStyle.Danger : ButtonStyle.Secondary)
        .setDisabled(disabled || !breakReady),
      new ButtonBuilder()
        .setCustomId('kp_work_open')
        .setLabel('Kerja Sosial')
        .setEmoji('🧹')
        .setStyle(workReady ? ButtonStyle.Primary : ButtonStyle.Secondary)
        .setDisabled(disabled || !workReady)
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('kp_refresh')
        .setLabel('Cek Ulang')
        .setEmoji('🔄')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId('kp_close')
        .setLabel('Tutup')
        .setEmoji('✖️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    )
  ];
}

function buildConfirmBailButtons(isFriend, disabled = false) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('kp_bail_confirm')
        .setLabel(isFriend ? `Ya, Tebus (Rp${fmt(BAIL_COST)})` : `Ya, Bayar Rp${fmt(BAIL_COST)}`)
        .setEmoji('✅')
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(isFriend ? 'kp_close' : 'kp_menu')
        .setLabel(isFriend ? 'Batal' : 'Kembali')
        .setEmoji('↩️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    )
  ];
}

function buildGuessButtons(disabled = false) {
  return [
    new ActionRowBuilder().addComponents(
      [1, 2, 3, 4, 5].map(num =>
        new ButtonBuilder()
          .setCustomId(`kp_guess_pick_${num}`)
          .setLabel(String(num))
          .setEmoji('🔑')
          .setStyle(ButtonStyle.Primary)
          .setDisabled(disabled)
      )
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('kp_menu')
        .setLabel('Kembali')
        .setEmoji('↩️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    )
  ];
}

function buildBreakoutButtons(disabled = false) {
  return [
    new ActionRowBuilder().addComponents(
      BREAKOUT_ROUTES.map(r =>
        new ButtonBuilder()
          .setCustomId(`kp_breakout_pick_${r.key}`)
          .setLabel(r.label)
          .setEmoji(r.emoji)
          .setStyle(ButtonStyle.Danger)
          .setDisabled(disabled)
      )
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('kp_menu')
        .setLabel('Kembali')
        .setEmoji('↩️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    )
  ];
}

function buildWorkStepButtons(stepConfig, disabled = false) {
  return [
    new ActionRowBuilder().addComponents(
      stepConfig.buttons.map((b, idx) =>
        new ButtonBuilder()
          .setCustomId(b.isHit ? `kp_work_hit_${stepConfig.stepIndex}` : `kp_work_miss_${stepConfig.stepIndex}_${idx}`)
          .setLabel(b.label)
          .setEmoji(b.emoji)
          .setStyle(b.isHit ? ButtonStyle.Success : ButtonStyle.Secondary)
          .setDisabled(disabled)
      )
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('kp_menu')
        .setLabel('Batal')
        .setEmoji('✖️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    )
  ];
}

// ==================== ACTION EXECUTORS ====================
async function executeSelfBail(author) {
  const freshUser = await api.getUser(author.id, author.username);
  if (!freshUser || typeof freshUser !== 'object') {
    throw new Error('Data pengguna tidak valid.');
  }

  const jailState = getJailState(freshUser);
  if (jailState.state === 'free') {
    clearUserCooldowns(author.id);
    return { ok: true, embed: buildAlreadyFreeEmbed(author, false) };
  }
  if (jailState.state === 'expired') {
    freshUser.jail = buildClearedJail();
    await saveUserWithRetry(author.id, freshUser);
    clearUserCooldowns(author.id);
    return { ok: true, embed: buildAlreadyFreeEmbed(author, true, jailState.reason) };
  }

  const moneyBefore = toNonNegNum(freshUser.money);
  if (moneyBefore < BAIL_COST) {
    return {
      ok: false,
      freshUser,
      jailState,
      message: `💸 Uangmu tidak cukup untuk membayar denda **Rp${fmt(BAIL_COST)}** (saldo: \`Rp${fmt(moneyBefore)}\`).`
    };
  }

  const moneyAfter = moneyBefore - BAIL_COST;
  freshUser.money = moneyAfter;
  freshUser.jail = buildClearedJail();

  await saveUserWithRetry(author.id, freshUser);
  clearUserCooldowns(author.id);

  return {
    ok: true,
    embed: new EmbedBuilder()
      .setColor(0x2ecc71)
      .setAuthor({
        name: `Bebas dari Penjara • ${author.username}`,
        iconURL: author.displayAvatarURL()
      })
      .setTitle('✅ Denda Dibayar — Kamu Bebas!')
      .setDescription(
        `Kamu membayar denda sebesar **Rp${fmt(BAIL_COST)}** dan resmi dibebaskan dari penjara!\n\n` +
        `💰 **Saldo:** \`Rp${fmt(moneyBefore)}\` → **\`Rp${fmt(moneyAfter)}\`**`
      )
      .setFooter({ text: 'Semua perintah RPG sudah bisa digunakan kembali!' })
  };
}

async function executeFriendBail(payer, targetUser) {
  const [payerData, targetData] = await Promise.all([
    api.getUser(payer.id, payer.username),
    api.getUser(targetUser.id, targetUser.username)
  ]);

  if (!payerData || typeof payerData !== 'object' || !targetData || typeof targetData !== 'object') {
    throw new Error('Data pengguna tidak valid.');
  }

  const payerJail = getJailState(payerData);
  if (payerJail.state === 'expired') {
    payerData.jail = buildClearedJail();
    await saveUserWithRetry(payer.id, payerData);
  } else if (payerJail.state === 'active') {
    return {
      ok: false,
      message: '⛓️ Kamu sendiri masih di penjara! Bebaskan dirimu dulu sebelum menebus teman.'
    };
  }

  const targetJail = getJailState(targetData);
  if (targetJail.state === 'free') {
    clearUserCooldowns(targetUser.id);
    return { ok: false, message: `✅ **${targetUser.username}** tidak sedang berada di penjara. Uangmu tidak dipotong.` };
  }
  if (targetJail.state === 'expired') {
    targetData.jail = buildClearedJail();
    await saveUserWithRetry(targetUser.id, targetData);
    clearUserCooldowns(targetUser.id);
    return { ok: false, message: `🎉 Masa tahanan **${targetUser.username}** sudah selesai dan ia dibebaskan gratis! Uangmu tidak dipotong.` };
  }

  const payerMoneyBefore = toNonNegNum(payerData.money);
  if (payerMoneyBefore < BAIL_COST) {
    return {
      ok: false,
      message: `💸 Uangmu tidak cukup untuk menebus **${targetUser.username}** (butuh **Rp${fmt(BAIL_COST)}**, saldo: \`Rp${fmt(payerMoneyBefore)}\`).`
    };
  }

  const payerMoneyAfter = payerMoneyBefore - BAIL_COST;
  payerData.money = payerMoneyAfter;
  targetData.jail = buildClearedJail();

  // Potong saldo pembayar terlebih dulu, lalu bebaskan target (rollback jika langkah ke-2 gagal)
  await saveUserWithRetry(payer.id, payerData);

  try {
    await saveUserWithRetry(targetUser.id, targetData);
  } catch (targetErr) {
    console.error('[KELUARPENJARA FRIEND BAIL ROLLBACK]', targetErr);
    payerData.money = payerMoneyBefore;
    try {
      await saveUserWithRetry(payer.id, payerData);
    } catch (rollbackErr) {
      console.error('[KELUARPENJARA ROLLBACK FAILED]', rollbackErr, {
        payerId: payer.id,
        targetId: targetUser.id
      });
      throw new Error('Gagal menyinkronkan saldo dan status bebas teman. Hubungi admin.');
    }
    throw new Error('Gagal membebaskan temanmu. Uang denda sudah dikembalikan ke saldomu.');
  }

  clearUserCooldowns(targetUser.id);

  let dmSent = false;
  try {
    await targetUser.send({
      embeds: [
        new EmbedBuilder()
          .setColor(0x2ecc71)
          .setTitle('🎉 Kamu Ditebus dari Penjara!')
          .setDescription(
            `**${payer.username}** baru saja membayar denda **Rp${fmt(BAIL_COST)}** untuk membebaskanmu!\n` +
            'Semua perintah RPG sudah bisa kamu gunakan kembali.'
          )
      ]
    });
    dmSent = true;
  } catch {
    dmSent = false;
  }

  const dmNote = dmSent ? '✅ Notifikasi DM terkirim ke temanmu' : 'ℹ️ DM temanmu tertutup';

  return {
    ok: true,
    embed: new EmbedBuilder()
      .setColor(0x2ecc71)
      .setAuthor({
        name: `Tebusan Teman Berhasil • ${payer.username}`,
        iconURL: payer.displayAvatarURL()
      })
      .setTitle(`🎉 ${targetUser.username} Berhasil Dibebaskan!`)
      .setThumbnail(targetUser.displayAvatarURL())
      .setDescription(
        `Kamu menebus ${targetUser} (\`${targetUser.username}\`) dengan membayar **Rp${fmt(BAIL_COST)}**.\n\n` +
        `💰 **Saldo Kamu:** \`Rp${fmt(payerMoneyBefore)}\` → **\`Rp${fmt(payerMoneyAfter)}\`**\n` +
        `📨 ${dmNote}`
      )
  };
}

async function executeGuess(author, guessNum) {
  const now = Date.now();
  const cdUntil = getCooldownUntil(guessCooldowns, author.id, now);
  if (cdUntil) {
    return {
      ok: false,
      blockedCooldown: true,
      message: `⏳ Kamu masih menunggu giliran mencoba kunci lagi. Coba lagi <t:${Math.floor(cdUntil / 1000)}:R>.`
    };
  }

  const freshUser = await api.getUser(author.id, author.username);
  if (!freshUser || typeof freshUser !== 'object') {
    throw new Error('Data pengguna tidak valid.');
  }

  const jailState = getJailState(freshUser);
  if (jailState.state === 'free') {
    clearUserCooldowns(author.id);
    return { ok: true, freed: true, embed: buildAlreadyFreeEmbed(author, false) };
  }
  if (jailState.state === 'expired') {
    freshUser.jail = buildClearedJail();
    await saveUserWithRetry(author.id, freshUser);
    clearUserCooldowns(author.id);
    return { ok: true, freed: true, embed: buildAlreadyFreeEmbed(author, true, jailState.reason) };
  }

  // Roll angka tepat saat klik agar anti-reroll
  const answer = randInt(1, 5);
  if (guessNum === answer) {
    freshUser.jail = buildClearedJail();
    await saveUserWithRetry(author.id, freshUser);
    clearUserCooldowns(author.id);

    return {
      ok: true,
      freed: true,
      embed: new EmbedBuilder()
        .setColor(0x2ecc71)
        .setAuthor({
          name: `Tebak Kunci Berhasil • ${author.username}`,
          iconURL: author.displayAvatarURL()
        })
        .setTitle('🎉 KLIK! Gembok Sel Terbuka!')
        .setDescription(
          `Tebakanmu tepat di kunci **#${guessNum}**!\n` +
          `Kamu menyelinap keluar dan resmi **bebas gratis** tanpa membayar denda!`
        )
        .setFooter({ text: 'Semua perintah RPG sudah bisa digunakan kembali.' })
    };
  }

  const nextReadyAt = now + GUESS_COOLDOWN_MS;
  guessCooldowns.set(author.id, nextReadyAt);

  return {
    ok: true,
    freed: false,
    freshUser,
    jailState,
    embed: new EmbedBuilder()
      .setColor(0xe74c3c)
      .setAuthor({
        name: `Tebak Kunci Gagal • ${author.username}`,
        iconURL: author.displayAvatarURL()
      })
      .setTitle('❌ Salah Kunci!')
      .setDescription(
        `Kamu memilih kunci **#${guessNum}**, padahal kuncinya adalah **#${answer}**.\n\n` +
        `⏳ **Coba tebak lagi:** <t:${Math.floor(nextReadyAt / 1000)}:R>\n` +
        `💡 Kamu tetap bisa langsung **Bayar Denda**, **Terobos Sipir**, atau **Kerja Sosial** lewat menu.`
      )
      .setFooter({ text: 'Gagal menebak tidak menambah masa tahanan.' })
  };
}

async function executeBreakout(author, route) {
  const now = Date.now();
  const cdUntil = getCooldownUntil(breakoutCooldowns, author.id, now);
  if (cdUntil) {
    return {
      ok: false,
      blockedCooldown: true,
      message: `⏳ Sipir masih berjaga ketat! Coba lagi <t:${Math.floor(cdUntil / 1000)}:R>.`
    };
  }

  const freshUser = await api.getUser(author.id, author.username);
  if (!freshUser || typeof freshUser !== 'object') {
    throw new Error('Data pengguna tidak valid.');
  }

  const jailState = getJailState(freshUser);
  if (jailState.state === 'free') {
    clearUserCooldowns(author.id);
    return { ok: true, freed: true, embed: buildAlreadyFreeEmbed(author, false) };
  }
  if (jailState.state === 'expired') {
    freshUser.jail = buildClearedJail();
    await saveUserWithRetry(author.id, freshUser);
    clearUserCooldowns(author.id);
    return { ok: true, freed: true, embed: buildAlreadyFreeEmbed(author, true, jailState.reason) };
  }

  // Roll pelarian tepat saat tombol jalur diklik (anti-reroll)
  if (Math.random() < BREAKOUT_SUCCESS_RATE) {
    freshUser.jail = buildClearedJail();
    await saveUserWithRetry(author.id, freshUser);
    clearUserCooldowns(author.id);

    return {
      ok: true,
      freed: true,
      embed: new EmbedBuilder()
        .setColor(0x2ecc71)
        .setAuthor({
          name: `Kabur Berhasil • ${author.username}`,
          iconURL: author.displayAvatarURL()
        })
        .setTitle(`${route.emoji} Berhasil Kabur Lewat ${route.label}!`)
        .setDescription(
          `> ${route.winText}\n\n` +
          `Kamu resmi **bebas dari penjara** tanpa membayar denda!`
        )
        .setFooter({ text: 'Semua perintah RPG sudah bisa digunakan kembali.' })
    };
  }

  const maxUntil = now + MAX_JAIL_CAP_MS;
  const newUntil = Math.min(maxUntil, Math.max(jailState.until, jailState.until + BREAKOUT_PENALTY_MS));
  const actualAddedMin = Math.round(Math.max(0, newUntil - jailState.until) / 60000);

  freshUser.jail = {
    ...(freshUser.jail && typeof freshUser.jail === 'object' ? freshUser.jail : {}),
    status: true,
    reason: jailState.reason,
    until: newUntil
  };
  await saveUserWithRetry(author.id, freshUser);

  const nextReadyAt = now + BREAKOUT_COOLDOWN_MS;
  breakoutCooldowns.set(author.id, nextReadyAt);

  const penaltyText = actualAddedMin > 0
    ? `**+${actualAddedMin} menit**`
    : '**+0 menit** *(sudah mencapai batas maks. 48 jam)*';

  return {
    ok: true,
    freed: false,
    freshUser,
    jailState: { ...jailState, until: newUntil, remainingMs: Math.max(0, newUntil - now) },
    embed: new EmbedBuilder()
      .setColor(0x992d22)
      .setAuthor({
        name: `Tertangkap Kabur • ${author.username}`,
        iconURL: author.displayAvatarURL()
      })
      .setTitle(`🚨 Gagal di ${route.label}!`)
      .setDescription(
        `> ${route.failText}\n\n` +
        `⏱️ **Tambahan Hukuman:** ${penaltyText}\n` +
        `🕒 **Jadwal Bebas Baru:** <t:${Math.floor(newUntil / 1000)}:F> (<t:${Math.floor(newUntil / 1000)}:R>)\n` +
        `⏳ **Coba kabur lagi:** <t:${Math.floor(nextReadyAt / 1000)}:R>`
      )
      .setFooter({ text: 'Pilih Kerja Sosial atau Bayar Denda di menu jika ingin lebih aman.' })
  };
}

async function executeWorkFinish(author) {
  const now = Date.now();
  const cdUntil = getCooldownUntil(workCooldowns, author.id, now);
  if (cdUntil) {
    return {
      ok: false,
      blockedCooldown: true,
      message: `⏳ Kamu baru saja kerja sosial. Istirahat dulu sampai <t:${Math.floor(cdUntil / 1000)}:R>.`
    };
  }

  const freshUser = await api.getUser(author.id, author.username);
  if (!freshUser || typeof freshUser !== 'object') {
    throw new Error('Data pengguna tidak valid.');
  }

  const jailState = getJailState(freshUser);
  if (jailState.state === 'free') {
    clearUserCooldowns(author.id);
    return { ok: true, freed: true, embed: buildAlreadyFreeEmbed(author, false) };
  }
  if (jailState.state === 'expired') {
    freshUser.jail = buildClearedJail();
    await saveUserWithRetry(author.id, freshUser);
    clearUserCooldowns(author.id);
    return { ok: true, freed: true, embed: buildAlreadyFreeEmbed(author, true, jailState.reason) };
  }

  const reduceMinutes = randInt(WORK_REDUCE_MIN_MIN, WORK_REDUCE_MAX_MIN);
  const reduceMs = reduceMinutes * 60 * 1000;
  const newUntil = jailState.until - reduceMs;

  if (newUntil <= now) {
    freshUser.jail = buildClearedJail();
    await saveUserWithRetry(author.id, freshUser);
    clearUserCooldowns(author.id);

    return {
      ok: true,
      freed: true,
      embed: new EmbedBuilder()
        .setColor(0x2ecc71)
        .setAuthor({
          name: `Remisi Kerja Sosial • ${author.username}`,
          iconURL: author.displayAvatarURL()
        })
        .setTitle('🎉 Masa Tahanan Lunas — Kamu Bebas!')
        .setDescription(
          `Kerja kerasmu memotong **${reduceMinutes} menit** terakhir dari masa tahanan.\n` +
          `Sipir puas dengan kelakuanmu — pintu gerbang resmi dibuka!`
        )
        .setFooter({ text: 'Semua perintah RPG sudah bisa digunakan kembali.' })
    };
  }

  freshUser.jail = {
    ...(freshUser.jail && typeof freshUser.jail === 'object' ? freshUser.jail : {}),
    status: true,
    reason: jailState.reason,
    until: newUntil
  };
  await saveUserWithRetry(author.id, freshUser);

  const nextReadyAt = now + WORK_COOLDOWN_MS;
  workCooldowns.set(author.id, nextReadyAt);

  return {
    ok: true,
    freed: false,
    freshUser,
    jailState: { ...jailState, until: newUntil, remainingMs: Math.max(0, newUntil - now) },
    embed: new EmbedBuilder()
      .setColor(0x2ecc71)
      .setAuthor({
        name: `Kerja Sosial Selesai • ${author.username}`,
        iconURL: author.displayAvatarURL()
      })
      .setTitle('✨ Remisi Masa Tahanan Didapat!')
      .setDescription(
        `Ketiga tugas selesai rapi! Sipir memberikan potongan hukuman **-${reduceMinutes} menit**.\n\n` +
        `⏱️ **Sisa Waktu Baru:** **${formatDuration(newUntil - now)}**\n` +
        `🕒 **Jadwal Bebas:** <t:${Math.floor(newUntil / 1000)}:F> (<t:${Math.floor(newUntil / 1000)}:R>)\n` +
        `⏳ **Shift kerja berikutnya:** <t:${Math.floor(nextReadyAt / 1000)}:R>`
      )
      .setFooter({ text: 'Ulangi kerja sosial saat cooldown selesai untuk mempercepat kebebasan!' })
  };
}

// ==================== COLLECTOR ====================
function attachCollector(replyMsg, author, invoked, initialState) {
  const state = {
    view: initialState.view, // 'menu' | 'confirm_bail' | 'guess' | 'breakout' | 'work'
    userData: initialState.userData,
    jailState: initialState.jailState,
    targetUser: initialState.targetUser || author,
    isFriend: Boolean(initialState.isFriend),
    workStep: 0,
    workConfig: initialState.workConfig || null,
    workTimer: null,
    lastRefreshAt: Date.now(),
    busy: false,
    closed: false
  };

  const clearWorkTimer = () => {
    if (state.workTimer) {
      clearTimeout(state.workTimer);
      state.workTimer = null;
    }
  };

  const renderCurrent = (disabled = false) => {
    if (state.view === 'confirm_bail') {
      return {
        content: null,
        embeds: [buildConfirmBailEmbed(author, state.targetUser, state.userData, state.jailState, state.isFriend)],
        components: buildConfirmBailButtons(state.isFriend, disabled)
      };
    }
    if (state.view === 'guess') {
      return {
        content: null,
        embeds: [buildGuessEmbed(author)],
        components: buildGuessButtons(disabled)
      };
    }
    if (state.view === 'breakout') {
      return {
        content: null,
        embeds: [buildBreakoutEmbed(author, state.jailState)],
        components: buildBreakoutButtons(disabled)
      };
    }
    if (state.view === 'work' && state.workConfig) {
      return {
        content: null,
        embeds: [buildWorkStepEmbed(author, state.workConfig)],
        components: buildWorkStepButtons(state.workConfig, disabled)
      };
    }
    return {
      content: null,
      embeds: [buildMainMenuEmbed(author, state.userData, state.jailState, invoked)],
      components: buildMainMenuButtons(author, state.userData, disabled)
    };
  };

  const collector = replyMsg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    idle: COLLECTOR_IDLE_MS,
    time: COLLECTOR_MAX_MS
  });

  const scheduleWorkTimeout = () => {
    clearWorkTimer();
    const expectedStep = state.workStep;
    state.workTimer = setTimeout(async () => {
      state.workTimer = null;
      if (state.closed || state.view !== 'work' || state.workStep !== expectedStep) return;

      state.closed = true;
      collector.stop('timeout_work');
      try {
        await replyMsg.edit({
          embeds: [
            new EmbedBuilder()
              .setColor(0x95a5a6)
              .setTitle('⏰ Shift Kerja Sosial Terputus')
              .setDescription(
                `Kamu terlalu lama diam di langkah **${expectedStep + 1}/${WORK_STEPS.length}**.\n` +
                'Tenang — **cooldown kerja sosial tidak terpakai**. Buka lagi dengan `' + invoked + ' kerja`.'
              )
          ],
          components: []
        });
      } catch (err) {
        if (err?.code !== 10008) {
          console.error('[KELUARPENJARA WORK TIMEOUT ERROR]', err.message);
        }
      }
    }, WORK_STEP_TIMEOUT_MS);
  };

  // Fast path !keluarpenjara kerja langsung menyalakan timer langkah 1
  if (state.view === 'work' && state.workConfig) {
    scheduleWorkTimeout();
  }

  collector.on('collect', async (interaction) => {
    if (interaction.user.id !== author.id) {
      return interaction.reply({
        content: 'Panel penjara ini milik pemain lain!',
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

    // Feedback non-blocking untuk salah tekan tombol pengalih kerja sosial
    if (cid.startsWith('kp_work_miss_')) {
      const currentLabel = state.workConfig?.info?.label || 'tugas';
      return interaction.reply({
        content: `⚠️ Bukan yang itu! Klik tombol hijau **${currentLabel}**.`,
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }

    state.busy = true;
    try {
      if (cid === 'kp_close') {
        clearWorkTimer();
        state.closed = true;
        collector.stop('closed');
        if (state.isFriend && state.view === 'confirm_bail') {
          await interaction.update({
            embeds: [
              new EmbedBuilder()
                .setColor(0x95a5a6)
                .setTitle('❌ Penebusan Dibatalkan')
                .setDescription('Tidak ada uang yang dipotong.')
            ],
            components: []
          });
        } else {
          await interaction.update({ components: renderCurrent(true).components });
        }
        return;
      }

      if (cid === 'kp_menu') {
        clearWorkTimer();
        state.view = 'menu';
        state.workConfig = null;
        state.workStep = 0;
        await interaction.update(renderCurrent(false));
        return;
      }

      if (cid === 'kp_refresh') {
        const now = Date.now();
        const elapsed = now - state.lastRefreshAt;
        if (elapsed < REFRESH_COOLDOWN_MS) {
          const waitSec = Math.ceil((REFRESH_COOLDOWN_MS - elapsed) / 1000);
          return interaction.reply({
            content: `⏳ Tunggu **${waitSec} detik** lagi sebelum mengecek ulang.`,
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }
        state.lastRefreshAt = now;
        await interaction.deferUpdate();

        const freshData = await api.getUser(author.id, author.username);
        if (!freshData || typeof freshData !== 'object') throw new Error('Data pengguna tidak valid.');
        const jailState = getJailState(freshData);

        if (jailState.state === 'free' || jailState.state === 'expired') {
          if (jailState.state === 'expired') {
            const locks = acquireLocks([author.id]);
            if (locks) {
              try {
                freshData.jail = buildClearedJail();
                await saveUserWithRetry(author.id, freshData);
              } finally {
                releaseLocks(locks);
              }
            }
          }
          clearUserCooldowns(author.id);
          state.closed = true;
          collector.stop('freed');
          await interaction.editReply({
            content: null,
            embeds: [buildAlreadyFreeEmbed(author, jailState.state === 'expired', jailState.reason)],
            components: []
          });
          return;
        }

        state.userData = freshData;
        state.jailState = jailState;
        state.view = 'menu';
        await interaction.editReply(renderCurrent(false));
        return;
      }

      if (cid === 'kp_bail_ask') {
        const money = toNonNegNum(state.userData?.money);
        if (money < BAIL_COST) {
          return interaction.reply({
            content: `💸 Uangmu belum cukup (butuh **Rp${fmt(BAIL_COST)}**, saldo: \`Rp${fmt(money)}\`).`,
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }
        state.isFriend = false;
        state.targetUser = author;
        state.view = 'confirm_bail';
        await interaction.update(renderCurrent(false));
        return;
      }

      if (cid === 'kp_bail_confirm') {
        const lockIds = state.isFriend ? [author.id, state.targetUser.id] : [author.id];
        const locks = acquireLocks(lockIds);
        if (!locks) {
          return interaction.reply({
            content: '⏳ Akun sedang diproses perintah lain, tunggu sebentar.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        await interaction.deferUpdate();
        try {
          const result = state.isFriend
            ? await executeFriendBail(author, state.targetUser)
            : await executeSelfBail(author);

          if (!result.ok) {
            if (result.freshUser && result.jailState && !state.isFriend) {
              state.userData = result.freshUser;
              state.jailState = result.jailState;
              state.view = 'menu';
              await interaction.editReply(renderCurrent(false));
              await interaction.followUp({ content: result.message, flags: MessageFlags.Ephemeral }).catch(() => {});
              return;
            }
            state.closed = true;
            collector.stop('done');
            await interaction.editReply({ content: result.message, embeds: [], components: [] });
            return;
          }

          state.closed = true;
          collector.stop('freed');
          await interaction.editReply({ content: null, embeds: [result.embed], components: [] });
        } finally {
          releaseLocks(locks);
        }
        return;
      }

      if (cid === 'kp_guess_open') {
        const cdUntil = getCooldownUntil(guessCooldowns, author.id);
        if (cdUntil) {
          return interaction.reply({
            content: `⏳ Tebak kunci sedang cooldown. Coba lagi <t:${Math.floor(cdUntil / 1000)}:R>.`,
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }
        state.view = 'guess';
        await interaction.update(renderCurrent(false));
        return;
      }

      if (cid.startsWith('kp_guess_pick_') && state.view === 'guess') {
        const guessNum = Number(cid.replace('kp_guess_pick_', ''));
        if (!Number.isInteger(guessNum) || guessNum < 1 || guessNum > 5) return;

        const locks = acquireLocks([author.id]);
        if (!locks) {
          return interaction.reply({
            content: '⏳ Akunmu sedang diproses perintah lain, tunggu sebentar.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        await interaction.deferUpdate();
        try {
          const result = await executeGuess(author, guessNum);
          if (!result.ok) {
            state.view = 'menu';
            await interaction.editReply(renderCurrent(false));
            await interaction.followUp({ content: result.message, flags: MessageFlags.Ephemeral }).catch(() => {});
            return;
          }

          if (result.freed) {
            state.closed = true;
            collector.stop('freed');
            await interaction.editReply({ content: null, embeds: [result.embed], components: [] });
            return;
          }

          state.userData = result.freshUser;
          state.jailState = result.jailState;
          state.view = 'menu';
          await interaction.editReply({
            content: null,
            embeds: [result.embed],
            components: buildMainMenuButtons(author, state.userData, false)
          });
        } finally {
          releaseLocks(locks);
        }
        return;
      }

      if (cid === 'kp_breakout_open') {
        const cdUntil = getCooldownUntil(breakoutCooldowns, author.id);
        if (cdUntil) {
          return interaction.reply({
            content: `⏳ Sipir masih waspada! Coba kabur lagi <t:${Math.floor(cdUntil / 1000)}:R>.`,
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }
        state.view = 'breakout';
        await interaction.update(renderCurrent(false));
        return;
      }

      if (cid.startsWith('kp_breakout_pick_') && state.view === 'breakout') {
        const routeKey = cid.replace('kp_breakout_pick_', '');
        const route = BREAKOUT_ROUTES.find(r => r.key === routeKey);
        if (!route) return;

        const locks = acquireLocks([author.id]);
        if (!locks) {
          return interaction.reply({
            content: '⏳ Akunmu sedang diproses perintah lain, tunggu sebentar.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        await interaction.deferUpdate();
        try {
          const result = await executeBreakout(author, route);
          if (!result.ok) {
            state.view = 'menu';
            await interaction.editReply(renderCurrent(false));
            await interaction.followUp({ content: result.message, flags: MessageFlags.Ephemeral }).catch(() => {});
            return;
          }

          if (result.freed) {
            state.closed = true;
            collector.stop('freed');
            await interaction.editReply({ content: null, embeds: [result.embed], components: [] });
            return;
          }

          state.userData = result.freshUser;
          state.jailState = result.jailState;
          state.view = 'menu';
          await interaction.editReply({
            content: null,
            embeds: [result.embed],
            components: buildMainMenuButtons(author, state.userData, false)
          });
        } finally {
          releaseLocks(locks);
        }
        return;
      }

      if (cid === 'kp_work_open') {
        const cdUntil = getCooldownUntil(workCooldowns, author.id);
        if (cdUntil) {
          return interaction.reply({
            content: `⏳ Kamu baru saja kerja sosial. Shift berikutnya <t:${Math.floor(cdUntil / 1000)}:R>.`,
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }
        state.workStep = 0;
        state.workConfig = buildWorkStepConfig(0);
        state.view = 'work';
        await interaction.update(renderCurrent(false));
        scheduleWorkTimeout();
        return;
      }

      if (cid === `kp_work_hit_${state.workStep}` && state.view === 'work') {
        clearWorkTimer();
        const nextStep = state.workStep + 1;

        if (nextStep < WORK_STEPS.length) {
          state.workStep = nextStep;
          state.workConfig = buildWorkStepConfig(nextStep);
          await interaction.update(renderCurrent(false));
          scheduleWorkTimeout();
          return;
        }

        // Langkah terakhir selesai -> simpan remisi masa tahanan
        const locks = acquireLocks([author.id]);
        if (!locks) {
          return interaction.reply({
            content: '⏳ Akunmu sedang diproses perintah lain, tunggu sebentar.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        await interaction.deferUpdate();
        try {
          const result = await executeWorkFinish(author);
          state.workStep = 0;
          state.workConfig = null;

          if (!result.ok) {
            state.view = 'menu';
            await interaction.editReply(renderCurrent(false));
            await interaction.followUp({ content: result.message, flags: MessageFlags.Ephemeral }).catch(() => {});
            return;
          }

          if (result.freed) {
            state.closed = true;
            collector.stop('freed');
            await interaction.editReply({ content: null, embeds: [result.embed], components: [] });
            return;
          }

          state.userData = result.freshUser;
          state.jailState = result.jailState;
          state.view = 'menu';
          await interaction.editReply({
            content: null,
            embeds: [result.embed],
            components: buildMainMenuButtons(author, state.userData, false)
          });
        } finally {
          releaseLocks(locks);
        }
      }
    } catch (err) {
      console.error('[KELUARPENJARA INTERACTION ERROR]', err);
      clearWorkTimer();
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
    clearWorkTimer();
    if (state.closed || ['done', 'closed', 'freed', 'timeout_work'].includes(reason)) return;
    state.closed = true;
    try {
      await replyMsg.edit({ components: renderCurrent(true).components });
    } catch (err) {
      if (err?.code !== 10008) {
        console.error('[KELUARPENJARA END ERROR]', err.message);
      }
    }
  });
}

export default {
  prefix: 'keluarpenjara',
  category: 'rpg',
  aliases: ['bail', 'bebas'],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!keluarpenjara';
    const author = message.author;
    const sub = args[0]?.toLowerCase();

    try {
      if (sub && HELP_SUBCOMMANDS.has(sub)) {
        return message.reply({ embeds: [buildHelpEmbed(author, invoked)] });
      }

      message.channel?.sendTyping?.().catch(() => {});

      // Sub-perintah: !keluarpenjara bayar [opsional: @user / ID / reply]
      if (sub && PAY_SUBCOMMANDS.has(sub)) {
        const resolved = await resolveFriendTarget(message, args.slice(1));
        if (resolved.error) {
          return message.reply(`⚠️ ${resolved.error}`);
        }

        const targetUser = resolved.targetUser;

        // Mode tebus teman
        if (targetUser && targetUser.id !== author.id) {
          if (targetUser.bot) {
            return message.reply('🤖 Bot tidak bisa masuk penjara.');
          }

          const [payerData, targetData] = await Promise.all([
            api.getUser(author.id, author.username),
            api.getUser(targetUser.id, targetUser.username)
          ]);
          if (!payerData || typeof payerData !== 'object' || !targetData || typeof targetData !== 'object') {
            throw new Error('Data pengguna tidak valid.');
          }

          const payerJail = getJailState(payerData);
          if (payerJail.state === 'expired') {
            const locks = acquireLocks([author.id]);
            if (locks) {
              try {
                payerData.jail = buildClearedJail();
                await saveUserWithRetry(author.id, payerData);
              } finally {
                releaseLocks(locks);
              }
            }
          } else if (payerJail.state === 'active') {
            return message.reply('⛓️ Kamu sendiri masih di penjara! Bebaskan dirimu dulu sebelum menebus teman.');
          }

          const targetJail = getJailState(targetData);
          if (targetJail.state === 'free') {
            return message.reply(`✅ **${targetUser.username}** tidak sedang berada di penjara.`);
          }
          if (targetJail.state === 'expired') {
            const locks = acquireLocks([targetUser.id]);
            if (locks) {
              try {
                targetData.jail = buildClearedJail();
                await saveUserWithRetry(targetUser.id, targetData);
              } finally {
                releaseLocks(locks);
              }
            }
            clearUserCooldowns(targetUser.id);
            return message.reply(`🎉 Masa tahanan **${targetUser.username}** sudah habis dan ia dibebaskan gratis!`);
          }

          const payerMoney = toNonNegNum(payerData.money);
          if (payerMoney < BAIL_COST) {
            return message.reply(
              `💸 Uangmu tidak cukup untuk menebus **${targetUser.username}** (butuh **Rp${fmt(BAIL_COST)}**, saldo: \`Rp${fmt(payerMoney)}\`).`
            );
          }

          const replyMsg = await message.reply({
            embeds: [buildConfirmBailEmbed(author, targetUser, payerData, targetJail, true)],
            components: buildConfirmBailButtons(true, false)
          });
          attachCollector(replyMsg, author, invoked, {
            view: 'confirm_bail',
            userData: payerData,
            jailState: targetJail,
            targetUser,
            isFriend: true
          });
          return;
        }

        // Fast path bayar denda diri sendiri
        const locks = acquireLocks([author.id]);
        if (!locks) {
          return message.reply('⏳ Akunmu sedang diproses perintah lain, tunggu sebentar.');
        }
        try {
          const result = await executeSelfBail(author);
          if (!result.ok) {
            return message.reply(result.message);
          }
          return message.reply({ embeds: [result.embed] });
        } finally {
          releaseLocks(locks);
        }
      }

      // Ambil data diri sendiri untuk menu / fast path lain
      const userData = await api.getUser(author.id, author.username);
      if (!userData || typeof userData !== 'object') {
        throw new Error('Data pengguna tidak valid.');
      }

      const jailState = getJailState(userData);
      if (jailState.state === 'free') {
        clearUserCooldowns(author.id);
        return message.reply({ embeds: [buildAlreadyFreeEmbed(author, false)] });
      }
      if (jailState.state === 'expired') {
        const locks = acquireLocks([author.id]);
        if (locks) {
          try {
            userData.jail = buildClearedJail();
            await saveUserWithRetry(author.id, userData);
          } finally {
            releaseLocks(locks);
          }
        }
        clearUserCooldowns(author.id);
        return message.reply({ embeds: [buildAlreadyFreeEmbed(author, true, jailState.reason)] });
      }

      // Fast path: !keluarpenjara tebak
      if (sub && GUESS_SUBCOMMANDS.has(sub)) {
        const cdUntil = getCooldownUntil(guessCooldowns, author.id);
        if (cdUntil) {
          return message.reply(`⏳ Tebak kunci sedang cooldown. Coba lagi <t:${Math.floor(cdUntil / 1000)}:R>.`);
        }
        const replyMsg = await message.reply({
          embeds: [buildGuessEmbed(author)],
          components: buildGuessButtons(false)
        });
        attachCollector(replyMsg, author, invoked, {
          view: 'guess',
          userData,
          jailState
        });
        return;
      }

      // Fast path: !keluarpenjara kabur
      if (sub && BREAKOUT_SUBCOMMANDS.has(sub)) {
        const cdUntil = getCooldownUntil(breakoutCooldowns, author.id);
        if (cdUntil) {
          return message.reply(`⏳ Sipir masih waspada! Coba kabur lagi <t:${Math.floor(cdUntil / 1000)}:R>.`);
        }
        const replyMsg = await message.reply({
          embeds: [buildBreakoutEmbed(author, jailState)],
          components: buildBreakoutButtons(false)
        });
        attachCollector(replyMsg, author, invoked, {
          view: 'breakout',
          userData,
          jailState
        });
        return;
      }

      // Fast path: !keluarpenjara kerja
      if (sub && WORK_SUBCOMMANDS.has(sub)) {
        const cdUntil = getCooldownUntil(workCooldowns, author.id);
        if (cdUntil) {
          return message.reply(`⏳ Kamu baru saja kerja sosial. Shift berikutnya <t:${Math.floor(cdUntil / 1000)}:R>.`);
        }
        const workConfig = buildWorkStepConfig(0);
        const replyMsg = await message.reply({
          embeds: [buildWorkStepEmbed(author, workConfig)],
          components: buildWorkStepButtons(workConfig, false)
        });
        attachCollector(replyMsg, author, invoked, {
          view: 'work',
          userData,
          jailState,
          workConfig
        });
        return;
      }

      // Argumen tidak dikenal
      if (sub) {
        return message.reply({ embeds: [buildHelpEmbed(author, invoked)] });
      }

      // Default: Ruang Tahanan interaktif
      const replyMsg = await message.reply({
        embeds: [buildMainMenuEmbed(author, userData, jailState, invoked)],
        components: buildMainMenuButtons(author, userData, false)
      });
      attachCollector(replyMsg, author, invoked, {
        view: 'menu',
        userData,
        jailState
      });
    } catch (error) {
      console.error('[KELUARPENJARA CMD ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan: ${error.message}`).catch(() => {});
    }
  }
};