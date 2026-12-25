import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  MessageFlags
} from 'discord.js';
import api from '../../services/api-handler.js';
import levelHandler from '../../services/level-handler.js';
import { MOTOR_GRADES } from './rpg-motor.js';

const activeRequests = new Set(); // Anti-spam / race condition lock per userId

const COLLECTOR_IDLE_MS = 90 * 1000;
const COLLECTOR_MAX_MS = 5 * 60 * 1000;

const GOJEK_BENSIN_COST = 10;
const GOJEK_DURA_COST = 5;
const RENTAL_PAY_MULTIPLIER = 0.75; // Potongan sewa 25% jika pakai Motor Dinas

// ==================== PUSAT DATA PEKERJAAN ====================
// Gabungan dari kedua file job.js agar tidak ada pekerjaan yang hilang.
const JOBS_DATA = {
  gojek: {
    name: 'Gojek',
    emoji: '🛵',
    thumbnail: 'https://i.imgur.com/u1zP32c.jpeg',
    specialCommand: '`!antar @user`',
    rewards: { moneyMin: 5000, moneyMax: 11000, expMin: 60, expMax: 100 },
    cooldown: 3600000, // 1 jam
    needsMotor: true
  },
  kurir: {
    name: 'Kurir',
    emoji: '📦',
    thumbnail: 'https://i.imgur.com/d4L23gP.jpeg',
    specialCommand: '`!antarbarang @user <barang>`',
    rewards: { moneyMin: 4500, moneyMax: 15000, expMin: 50, expMax: 90 },
    cooldown: 3600000 // 1 jam
  },
  karyawanindomaret: {
    name: 'Karyawan Indomaret',
    emoji: '🏪',
    thumbnail: null,
    specialCommand: 'Tidak ada',
    rewards: { moneyMin: 10000, moneyMax: 27000, expMin: 60, expMax: 120 },
    cooldown: 5400000 // 1 jam 30 menit
  },
  youtuber: {
    name: 'Youtuber',
    emoji: '▶️',
    thumbnail: 'https://i.imgur.com/u1zP32c.jpeg',
    specialCommand: '`!upload` *(contoh)*',
    rewards: { moneyMin: 6000, moneyMax: 6000, expMin: 120, expMax: 120 },
    cooldown: 5400000 // 1 jam 30 menit
  },
  polisi: {
    name: 'Polisi',
    emoji: '👮',
    thumbnail: 'https://i.imgur.com/219r62d.jpeg',
    specialCommand: '`!penjara @user`',
    rewards: { moneyMin: 7000, moneyMax: 31000, expMin: 100, expMax: 150 },
    cooldown: 7200000 // 2 jam
  },
  dokter: {
    name: 'Dokter',
    emoji: '🧑‍⚕️',
    thumbnail: 'https://i.imgur.com/4QI522f.jpeg',
    specialCommand: '`!healuser @user`',
    rewards: { moneyMin: 8000, moneyMax: 150000, expMin: 175, expMax: 300 },
    cooldown: 10800000 // 3 jam
  },
  developer: {
    name: 'Developer',
    emoji: '💻',
    thumbnail: 'https://i.imgur.com/MOKo6m6.jpeg',
    specialCommand: '`!code` *(contoh)*',
    rewards: { moneyMin: 10000, moneyMax: 200000, expMin: 200, expMax: 400 },
    cooldown: 14400000 // 4 jam
  },
  trader: {
    name: 'Trader',
    emoji: '📈',
    thumbnail: null,
    specialCommand: '`!invest` *(contoh)*',
    rewards: { moneyMin: 50000, moneyMax: 500000, expMin: 120, expMax: 250 },
    cooldown: 7200000 // 2 jam
  }
};

const JOB_ALIASES = {
  ojol: 'gojek',
  ojek: 'gojek',
  paket: 'kurir',
  indomaret: 'karyawanindomaret',
  kasir: 'karyawanindomaret',
  karyawan: 'karyawanindomaret',
  yt: 'youtuber',
  youtube: 'youtuber',
  pol: 'polisi',
  police: 'polisi',
  doc: 'dokter',
  doctor: 'dokter',
  dev: 'developer',
  programmer: 'developer',
  trade: 'trader'
};

const SPECIAL_REDIRECTS = {
  antar: '`!antar @user` (Gojek)',
  antarbarang: '`!antarbarang @user <barang>` (Kurir)',
  penjara: '`!penjara @user` (Polisi)',
  heal: '`!healuser @user` (Dokter)',
  healuser: '`!healuser @user` (Dokter)',
  upload: '`!upload` (Youtuber)',
  code: '`!code` (Developer)',
  invest: '`!invest` (Trader)'
};
// ==============================================================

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

function normalizeJobKey(raw) {
  return String(raw || '').toLowerCase().replace(/[\s_-]+/g, '');
}

function resolveJobKey(raw) {
  const key = normalizeJobKey(raw);
  if (!key) return null;
  if (JOBS_DATA[key]) return key;
  if (JOB_ALIASES[key]) return JOB_ALIASES[key];
  return null;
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

function formatRange(min, max, prefix = '') {
  if (min === max) return `${prefix}${fmt(min)}`;
  return `${prefix}${fmt(min)}–${prefix}${fmt(max)}`;
}

function isValidUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

function getSuggestedMotorGrade() {
  const entries = Object.entries(MOTOR_GRADES || {});
  if (!entries.length) return null;

  const sorted = [...entries].sort(([, a], [, b]) => {
    const priceA = Number(a?.price ?? a?.harga ?? a?.buyPrice ?? Number.MAX_SAFE_INTEGER);
    const priceB = Number(b?.price ?? b?.harga ?? b?.buyPrice ?? Number.MAX_SAFE_INTEGER);
    return priceA - priceB;
  });

  const [key, data] = sorted[0];
  return { key, label: data?.name || key };
}

function getMotorStatus(userData) {
  const motor = userData?.motor;
  const isValid = Boolean(
    motor &&
    motor.status &&
    typeof motor.motorGrade === 'string' &&
    MOTOR_GRADES?.[motor.motorGrade]
  );

  if (!isValid) {
    return { hasOwnMotor: false, gradeName: 'Motor Dinas', bensin: 0, durability: 0 };
  }
  const gradeData = MOTOR_GRADES[motor.motorGrade];
  return {
    hasOwnMotor: true,
    gradeName: gradeData?.name || motor.motorGrade,
    bensin: typeof motor.Bensin === 'number' && Number.isFinite(motor.Bensin) ? motor.Bensin : 0,
    durability: typeof motor.Durability === 'number' && Number.isFinite(motor.Durability) ? motor.Durability : 0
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

async function checkAndClearJail(userId, userData) {
  if (!userData.jail?.status) return { jailed: false };
  const until = Number(userData.jail.until || 0);
  if (Date.now() >= until) {
    userData.jail = { status: false, reason: null, until: 0 };
    await saveUserWithRetry(userId, userData);
    return { jailed: false };
  }
  const unix = Math.floor(until / 1000);
  return {
    jailed: true,
    message: `⛓️ Kamu tidak bisa bekerja karena masih di penjara! Bebas <t:${unix}:R> atau gunakan \`!keluarpenjara\`.`
  };
}

function buildStatusEmbed(author, userData, jobKey, invoked, notice = '') {
  const jobInfo = JOBS_DATA[jobKey];
  const lastWork = Number(userData.lastjobkerja || 0);
  const readyAt = lastWork + jobInfo.cooldown;
  const isReady = !lastWork || Date.now() >= readyAt;
  const cdStatus = isReady
    ? '✅ Siap bekerja'
    : `⏳ <t:${Math.floor(readyAt / 1000)}:R>`;

  const embed = new EmbedBuilder()
    .setColor(0x0099ff)
    .setAuthor({
      name: `Profil Pekerjaan • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(`${jobInfo.emoji} ${jobInfo.name}`)
    .addFields(
      {
        name: '💰 Potensi Gaji',
        value: `${formatRange(jobInfo.rewards.moneyMin, jobInfo.rewards.moneyMax, 'Rp')}\n✨ ${formatRange(jobInfo.rewards.expMin, jobInfo.rewards.expMax)} XP`,
        inline: true
      },
      {
        name: '🕒 Cooldown Shift',
        value: `${formatTime(jobInfo.cooldown)}\nStatus: ${cdStatus}`,
        inline: true
      },
      {
        name: '📈 Pengalaman Kerja',
        value: `\`${fmt(userData.jobexp)}\` shift`,
        inline: true
      },
      {
        name: '⚡ Perintah Spesial',
        value: jobInfo.specialCommand,
        inline: false
      }
    )
    .setFooter({ text: `Gunakan ${invoked} work untuk shift • ${invoked} list untuk ganti pekerjaan` });

  if (notice) embed.setDescription(notice);
  if (isValidUrl(jobInfo.thumbnail)) embed.setThumbnail(jobInfo.thumbnail);

  if (jobInfo.needsMotor) {
    const motorStatus = getMotorStatus(userData);
    const suggested = getSuggestedMotorGrade();
    const motorText = motorStatus.hasOwnMotor
      ? `🏍️ **${motorStatus.gradeName}** (⛽ \`${motorStatus.bensin}\` • 🔧 \`${motorStatus.durability}\`) — biaya shift: ⛽ -${GOJEK_BENSIN_COST}, 🔧 -${GOJEK_DURA_COST}`
      : `🛵 Belum punya motor — otomatis memakai **Motor Dinas** (potongan sewa 25%)` +
        (suggested ? ` • Beli: \`!motor buy ${suggested.key}\`` : '');
    embed.addFields({ name: '🏍️ Status Kendaraan', value: motorText, inline: false });
  }

  return embed;
}

function buildListEmbed(author, userData, invoked, notice = '') {
  const currentKey = resolveJobKey(userData?.job);
  const lines = Object.entries(JOBS_DATA).map(([key, job]) => {
    const activeMark = key === currentKey ? ' *(Aktif)*' : '';
    return (
      `${job.emoji} **${job.name}** (\`${key}\`)${activeMark}\n` +
      `└ 💰 ${formatRange(job.rewards.moneyMin, job.rewards.moneyMax, 'Rp')} • ✨ ${formatRange(job.rewards.expMin, job.rewards.expMax)} XP • 🕒 ${formatTime(job.cooldown)}\n` +
      `└ Spesial: ${job.specialCommand}`
    );
  });

  const descParts = [
    notice ? `${notice}\n` : '',
    `Pilih pekerjaan di menu dropdown di bawah, atau ketik \`${invoked} apply <nama>\`.`
  ].filter(Boolean);

  return new EmbedBuilder()
    .setColor(0x3498db)
    .setAuthor({
      name: `Bursa Kerja • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('📋 Daftar Pekerjaan')
    .setDescription(descParts.join('\n') + '\n\n' + lines.join('\n'))
    .setFooter({ text: 'Pilih salah satu pekerjaan untuk langsung melamar.' });
}

function buildApplySuccessEmbed(author, jobInfo, invoked) {
  const extra = jobInfo.needsMotor
    ? '\n🏍️ *Gojek memakai motor (bensin -10, durability -5 per shift). Jika belum punya motor, otomatis pakai Motor Dinas (-25% gaji).*'
    : '';

  const embed = new EmbedBuilder()
    .setColor(0x2ecc71)
    .setAuthor({
      name: `Penerimaan Kerja • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(`${jobInfo.emoji} Selamat Bekerja sebagai ${jobInfo.name}!`)
    .setDescription(
      `Kamu sekarang resmi bekerja sebagai **${jobInfo.name}**.\n\n` +
      `• Mulai shift: \`${invoked} work\`\n` +
      `• Perintah spesial: ${jobInfo.specialCommand}` +
      extra
    );

  if (isValidUrl(jobInfo.thumbnail)) embed.setThumbnail(jobInfo.thumbnail);
  return embed;
}

function buildSelectRow(currentJobKey, disabled = false) {
  const options = Object.entries(JOBS_DATA).map(([key, job]) => ({
    label: `${job.name}`.slice(0, 100),
    value: key,
    emoji: job.emoji,
    description: `${formatRange(job.rewards.moneyMin, job.rewards.moneyMax, 'Rp')} • CD ${formatTime(job.cooldown)}`.slice(0, 100),
    default: key === currentJobKey
  }));

  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('job_select_apply')
      .setPlaceholder('Pilih pekerjaan untuk melamar / pindah...')
      .setDisabled(disabled)
      .addOptions(options)
  );
}

function buildStatusButtons(userData, jobKey, disabled = false) {
  const jobInfo = JOBS_DATA[jobKey];
  const lastWork = Number(userData.lastjobkerja || 0);
  const isReady = !lastWork || Date.now() >= lastWork + jobInfo.cooldown;

  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('job_work')
      .setLabel(isReady ? 'Bekerja Sekarang' : 'Sedang Cooldown')
      .setEmoji('💼')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled || !isReady),
    new ButtonBuilder()
      .setCustomId('job_open_list')
      .setLabel('Ganti Pekerjaan')
      .setEmoji('📋')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('job_resign_ask')
      .setLabel('Resign')
      .setEmoji('🚪')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('job_close')
      .setLabel('Tutup')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
}

function buildListButtons(hasCurrentJob, disabled = false) {
  const row = new ActionRowBuilder();
  if (hasCurrentJob) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('job_back_status')
        .setLabel('Kembali ke Status')
        .setEmoji('↩️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    );
  }
  row.addComponents(
    new ButtonBuilder()
      .setCustomId('job_close')
      .setLabel('Tutup')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
  return row;
}

function buildResignConfirmButtons(disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('job_resign_confirm')
      .setLabel('Ya, Resign')
      .setEmoji('✅')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('job_back_status')
      .setLabel('Batal')
      .setEmoji('↩️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );
}

function buildGojekRentalButtons(disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('job_work_rental')
      .setLabel('Pakai Motor Dinas (-25% Gaji)')
      .setEmoji('🛵')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('job_close')
      .setLabel('Batal')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );
}

async function runWorkShift(author, forceRental = false) {
  const freshUser = await api.getUser(author.id, author.username);
  if (!freshUser || typeof freshUser !== 'object') {
    throw new Error('Data pengguna tidak valid.');
  }

  // 1. Cek penjara
  const jailCheck = await checkAndClearJail(author.id, freshUser);
  if (jailCheck.jailed) {
    return { ok: false, reason: 'jailed', message: jailCheck.message, userData: freshUser };
  }

  // 2. Cek pekerjaan aktif
  const currentJobKey = resolveJobKey(freshUser.job);
  if (!currentJobKey || !JOBS_DATA[currentJobKey]) {
    return { ok: false, reason: 'unemployed', userData: freshUser };
  }

  const jobInfo = JOBS_DATA[currentJobKey];

  // 3. Cek cooldown SEBELUM mengurangi bensin / durability
  const now = Date.now();
  const lastWork = Number(freshUser.lastjobkerja || 0);
  if (now - lastWork < jobInfo.cooldown) {
    const remainingMs = jobInfo.cooldown - (now - lastWork);
    const readyUnix = Math.floor((lastWork + jobInfo.cooldown) / 1000);
    return {
      ok: false,
      reason: 'cooldown',
      message: `🕒 Kamu baru saja bekerja. Kembali lagi dalam **${formatTime(remainingMs)}** (<t:${readyUnix}:R>).`,
      userData: freshUser
    };
  }

  // 4. Penanganan kendaraan khusus Gojek (aman tanpa exploit & tanpa potong saat cooldown)
  let usingRental = false;
  let motorNote = '';
  if (jobInfo.needsMotor) {
    const motorStatus = getMotorStatus(freshUser);
    if (!motorStatus.hasOwnMotor || forceRental) {
      usingRental = true;
      const suggested = getSuggestedMotorGrade();
      motorNote = !motorStatus.hasOwnMotor
        ? `🛵 Bekerja dengan **Motor Dinas** (potongan sewa 25%).` +
          (suggested ? ` Beli di \`!motor buy ${suggested.key}\` untuk gaji 100%!` : '')
        : `🛵 Bekerja dengan **Motor Dinas** (potongan sewa 25%) karena motor pribadimu sedang tidak siap.`;
    } else {
      const issues = [];
      if (motorStatus.bensin < GOJEK_BENSIN_COST) {
        issues.push(`Bensin kurang (\`${motorStatus.bensin}/${GOJEK_BENSIN_COST}\`) → \`!motor bensin ${GOJEK_BENSIN_COST - motorStatus.bensin}\``);
      }
      if (motorStatus.durability < GOJEK_DURA_COST) {
        issues.push(`Durability kurang (\`${motorStatus.durability}/${GOJEK_DURA_COST}\`) → \`!motor repair ${GOJEK_DURA_COST - motorStatus.durability}\``);
      }

      if (issues.length > 0) {
        return {
          ok: false,
          reason: 'motor_not_ready',
          issues,
          motorStatus,
          userData: freshUser
        };
      }

      const bensinAfter = Math.max(0, motorStatus.bensin - GOJEK_BENSIN_COST);
      const duraAfter = Math.max(0, motorStatus.durability - GOJEK_DURA_COST);
      freshUser.motor = {
        ...freshUser.motor,
        Bensin: bensinAfter,
        Durability: duraAfter
      };
      motorNote = `🏍️ **${motorStatus.gradeName}** (⛽ \`${bensinAfter}\` [-${GOJEK_BENSIN_COST}] • 🔧 \`${duraAfter}\` [-${GOJEK_DURA_COST}])`;
    }
  }

  // 5. Hitung hadiah & simpan dalam 1x POST
  const rawMoney = randInt(jobInfo.rewards.moneyMin, jobInfo.rewards.moneyMax);
  const moneyGained = usingRental ? Math.round(rawMoney * RENTAL_PAY_MULTIPLIER) : rawMoney;
  const expGained = randInt(jobInfo.rewards.expMin, jobInfo.rewards.expMax);

  if (!freshUser.rpg || typeof freshUser.rpg !== 'object') {
    freshUser.rpg = { level: 1, exp: 0, health: 100, mana: 50 };
  }

  const finishTime = Date.now();
  freshUser.money = toNonNegNum(freshUser.money) + moneyGained;
  freshUser.rpg.exp = toNonNegNum(freshUser.rpg.exp) + expGained;
  freshUser.jobexp = toNonNegNum(freshUser.jobexp) + 1;
  freshUser.lastjobkerja = finishTime;

  await saveUserWithRetry(author.id, freshUser);

  const nextReadyUnix = Math.floor((finishTime + jobInfo.cooldown) / 1000);
  const descLines = [
    `Kamu telah menyelesaikan shift sebagai ${jobInfo.emoji} **${jobInfo.name}**:`,
    '',
    `💰 **+Rp${fmt(moneyGained)}** Money${usingRental ? ' *(sewa motor -25%)*' : ''}`,
    `✨ **+${fmt(expGained)}** XP`,
    `📈 Total Pengalaman Kerja: **${fmt(freshUser.jobexp)}** shift`
  ];
  if (motorNote) descLines.push(`\n${motorNote}`);

  const embed = new EmbedBuilder()
    .setColor(0x2ecc71)
    .setAuthor({
      name: `Laporan Kerja • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle(`💼 Shift ${jobInfo.name} Selesai!`)
    .setDescription(descLines.join('\n'))
    .addFields(
      { name: '💰 Total Money', value: `\`Rp${fmt(freshUser.money)}\``, inline: true },
      { name: '🕒 Shift Berikutnya', value: `<t:${nextReadyUnix}:R>`, inline: true }
    );

  if (isValidUrl(jobInfo.thumbnail)) embed.setThumbnail(jobInfo.thumbnail);

  // Cek level up secara aman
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
      console.error('[JOB LEVELUP CHECK ERROR]', lvlErr);
    }
  }

  return { ok: true, embed, levelUpEmbed, userData: freshUser };
}

function attachCollector(replyMsg, author, invoked, initialState) {
  const state = {
    view: initialState.view, // 'status' | 'list' | 'resign_confirm' | 'gojek_rental'
    userData: initialState.userData,
    busy: false,
    closed: false
  };

  const renderCurrent = (disabled = false) => {
    const currentKey = resolveJobKey(state.userData?.job);

    if (state.view === 'resign_confirm' && currentKey) {
      const jobInfo = JOBS_DATA[currentKey];
      return {
        embeds: [
          new EmbedBuilder()
            .setColor(0xe67e22)
            .setTitle('⚠️ Konfirmasi Resign')
            .setDescription(`Yakin ingin keluar dari pekerjaan ${jobInfo.emoji} **${jobInfo.name}** dan menjadi **Pengangguran**?`)
            .setFooter({ text: 'Total jobexp kamu tetap aman tersimpan.' })
        ],
        components: [buildResignConfirmButtons(disabled)]
      };
    }

    if (state.view === 'gojek_rental') {
      return { components: [buildGojekRentalButtons(disabled)] };
    }

    if (state.view === 'list' || !currentKey) {
      const notice = !currentKey ? 'Kamu saat ini masih **Pengangguran**.' : '';
      return {
        embeds: [buildListEmbed(author, state.userData, invoked, notice)],
        components: [buildSelectRow(currentKey, disabled), buildListButtons(Boolean(currentKey), disabled)]
      };
    }

    return {
      embeds: [buildStatusEmbed(author, state.userData, currentKey, invoked)],
      components: [buildStatusButtons(state.userData, currentKey, disabled)]
    };
  };

  const collector = replyMsg.createMessageComponentCollector({
    idle: COLLECTOR_IDLE_MS,
    time: COLLECTOR_MAX_MS
  });

  collector.on('collect', async (interaction) => {
    if (interaction.user.id !== author.id) {
      return interaction.reply({
        content: 'Menu pekerjaan ini milik pemain lain!',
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
      if (interaction.isStringSelectMenu() && interaction.customId === 'job_select_apply') {
        const chosenKey = interaction.values[0];
        if (!JOBS_DATA[chosenKey]) return;

        if (activeRequests.has(author.id)) {
          return interaction.reply({
            content: '⏳ Aksi lain masih diproses, tunggu sebentar.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        await interaction.deferUpdate();
        activeRequests.add(author.id);
        try {
          const freshUser = await api.getUser(author.id, author.username);
          if (!freshUser || typeof freshUser !== 'object') throw new Error('Data pengguna tidak valid.');

          const jobInfo = JOBS_DATA[chosenKey];
          freshUser.job = jobInfo.name;
          await saveUserWithRetry(author.id, freshUser);
          state.userData = freshUser;
          state.view = 'status';

          await interaction.editReply({
            embeds: [buildApplySuccessEmbed(author, jobInfo, invoked)],
            components: [buildStatusButtons(freshUser, chosenKey, false)]
          });
        } finally {
          activeRequests.delete(author.id);
        }
        return;
      }

      if (!interaction.isButton()) return;
      const cid = interaction.customId;

      if (cid === 'job_close') {
        state.closed = true;
        collector.stop('closed');
        await interaction.update({ components: renderCurrent(true).components });
        return;
      }

      if (cid === 'job_open_list') {
        state.view = 'list';
        await interaction.update(renderCurrent(false));
        return;
      }

      if (cid === 'job_back_status') {
        state.view = 'status';
        await interaction.update(renderCurrent(false));
        return;
      }

      if (cid === 'job_resign_ask') {
        state.view = 'resign_confirm';
        await interaction.update(renderCurrent(false));
        return;
      }

      if (cid === 'job_resign_confirm') {
        if (activeRequests.has(author.id)) {
          return interaction.reply({
            content: '⏳ Aksi lain masih diproses, tunggu sebentar.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        await interaction.deferUpdate();
        activeRequests.add(author.id);
        try {
          const freshUser = await api.getUser(author.id, author.username);
          if (!freshUser || typeof freshUser !== 'object') throw new Error('Data pengguna tidak valid.');

          freshUser.job = 'Pengangguran';
          await saveUserWithRetry(author.id, freshUser);
          state.userData = freshUser;
          state.view = 'list';

          await interaction.editReply({
            embeds: [
              buildListEmbed(author, freshUser, invoked, '✅ Kamu berhasil resign dan sekarang berstatus **Pengangguran**.')
            ],
            components: [buildSelectRow(null, false), buildListButtons(false, false)]
          });
        } finally {
          activeRequests.delete(author.id);
        }
        return;
      }

      if (cid === 'job_work' || cid === 'job_work_rental') {
        if (activeRequests.has(author.id)) {
          return interaction.reply({
            content: '⏳ Aksi lain masih diproses, tunggu sebentar.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        await interaction.deferUpdate();
        activeRequests.add(author.id);
        try {
          const result = await runWorkShift(author, cid === 'job_work_rental');
          state.userData = result.userData;

          if (!result.ok) {
            if (result.reason === 'motor_not_ready') {
              state.view = 'gojek_rental';
              await interaction.editReply({
                embeds: [
                  new EmbedBuilder()
                    .setColor(0xe67e22)
                    .setTitle('🏍️ Motor Pribadi Belum Siap')
                    .setDescription(
                      `${result.issues.join('\n')}\n\n` +
                      `Perbaiki/isi bensin terlebih dahulu, atau klik tombol di bawah untuk tetap narik memakai **Motor Dinas** (potongan sewa 25%).`
                    )
                ],
                components: [buildGojekRentalButtons(false)]
              });
              return;
            }

            if (result.reason === 'unemployed') {
              state.view = 'list';
              await interaction.editReply(renderCurrent(false));
              return;
            }

            state.closed = true;
            collector.stop('blocked');
            await interaction.editReply({
              content: result.message,
              embeds: [],
              components: []
            });
            return;
          }

          state.closed = true;
          collector.stop('worked');
          await interaction.editReply({
            content: null,
            embeds: [result.embed],
            components: []
          });
          if (result.levelUpEmbed) {
            await interaction.channel?.send({ embeds: [result.levelUpEmbed] }).catch(() => {});
          }
        } finally {
          activeRequests.delete(author.id);
        }
      }
    } catch (err) {
      console.error('[JOB INTERACTION ERROR]', err);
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
    if (state.closed || ['worked', 'closed', 'blocked'].includes(reason)) return;
    state.closed = true;
    try {
      await replyMsg.edit({ components: renderCurrent(true).components });
    } catch (err) {
      if (err?.code !== 10008) {
        console.error('[JOB END ERROR]', err.message);
      }
    }
  });
}

export default {
  prefix: 'job',
  category: 'rpg',
  aliases: ['pekerjaan'],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!job';
    const author = message.author;
    const subCommand = args[0]?.toLowerCase();

    try {
      if (subCommand && SPECIAL_REDIRECTS[subCommand]) {
        return message.reply(
          `Gunakan perintah khusus tersebut secara langsung: ${SPECIAL_REDIRECTS[subCommand]}.`
        );
      }

      message.channel?.sendTyping?.().catch(() => {});

      // --- !job (Status pekerjaan atau buka Job Board jika pengangguran) ---
      if (!subCommand) {
        const userData = await api.getUser(author.id, author.username);
        if (!userData || typeof userData !== 'object') throw new Error('Data pengguna tidak valid.');

        const currentJobKey = resolveJobKey(userData.job);
        if (!currentJobKey) {
          const replyMsg = await message.reply({
            embeds: [buildListEmbed(author, userData, invoked, 'Kamu saat ini masih **Pengangguran**.')],
            components: [buildSelectRow(null, false), buildListButtons(false, false)]
          });
          attachCollector(replyMsg, author, invoked, { view: 'list', userData });
          return;
        }

        const replyMsg = await message.reply({
          embeds: [buildStatusEmbed(author, userData, currentJobKey, invoked)],
          components: [buildStatusButtons(userData, currentJobKey, false)]
        });
        attachCollector(replyMsg, author, invoked, { view: 'status', userData });
        return;
      }

      // --- !job list ---
      if (subCommand === 'list' || subCommand === 'daftar') {
        const userData = await api.getUser(author.id, author.username);
        if (!userData || typeof userData !== 'object') throw new Error('Data pengguna tidak valid.');

        const currentJobKey = resolveJobKey(userData.job);
        const replyMsg = await message.reply({
          embeds: [buildListEmbed(author, userData, invoked)],
          components: [buildSelectRow(currentJobKey, false), buildListButtons(Boolean(currentJobKey), false)]
        });
        attachCollector(replyMsg, author, invoked, { view: 'list', userData });
        return;
      }

      // --- !job apply <nama_pekerjaan> ---
      if (subCommand === 'apply' || subCommand === 'lamar' || subCommand === 'ambil') {
        const rawJob = args.slice(1).join(' ');
        const jobKey = resolveJobKey(rawJob);
        if (!jobKey) {
          const validKeys = Object.keys(JOBS_DATA).map(k => `\`${k}\``).join(', ');
          return message.reply(
            `❌ Pekerjaan **${rawJob || '(kosong)'}** tidak valid.\nDaftar: ${validKeys}\nKetik \`${invoked} list\` untuk memilih lewat menu.`
          );
        }

        if (activeRequests.has(author.id)) {
          return message.reply('⏳ Aksi pekerjaanmu masih diproses, tunggu sebentar.');
        }

        activeRequests.add(author.id);
        try {
          const userData = await api.getUser(author.id, author.username);
          if (!userData || typeof userData !== 'object') throw new Error('Data pengguna tidak valid.');

          const jobInfo = JOBS_DATA[jobKey];
          if (resolveJobKey(userData.job) === jobKey) {
            return message.reply(`ℹ️ Kamu sudah bekerja sebagai ${jobInfo.emoji} **${jobInfo.name}**.`);
          }

          userData.job = jobInfo.name;
          await saveUserWithRetry(author.id, userData);

          return message.reply({ embeds: [buildApplySuccessEmbed(author, jobInfo, invoked)] });
        } finally {
          activeRequests.delete(author.id);
        }
      }

      // --- !job resign ---
      if (subCommand === 'resign' || subCommand === 'keluar') {
        const userData = await api.getUser(author.id, author.username);
        if (!userData || typeof userData !== 'object') throw new Error('Data pengguna tidak valid.');

        const currentJobKey = resolveJobKey(userData.job);
        if (!currentJobKey) {
          return message.reply(`ℹ️ Kamu sudah berstatus **Pengangguran**. Ketik \`${invoked} list\` untuk melamar kerja.`);
        }

        const jobInfo = JOBS_DATA[currentJobKey];
        const replyMsg = await message.reply({
          embeds: [
            new EmbedBuilder()
              .setColor(0xe67e22)
              .setTitle('⚠️ Konfirmasi Resign')
              .setDescription(`Yakin ingin keluar dari pekerjaan ${jobInfo.emoji} **${jobInfo.name}** dan menjadi **Pengangguran**?`)
              .setFooter({ text: 'Total jobexp kamu tetap aman tersimpan.' })
          ],
          components: [buildResignConfirmButtons(false)]
        });
        attachCollector(replyMsg, author, invoked, { view: 'resign_confirm', userData });
        return;
      }

      // --- !job work ---
      if (subCommand === 'work' || subCommand === 'kerja') {
        if (activeRequests.has(author.id)) {
          return message.reply('⏳ Shift kerjamu masih diproses, tunggu sebentar.');
        }

        activeRequests.add(author.id);
        try {
          const result = await runWorkShift(author, false);

          if (!result.ok) {
            if (result.reason === 'unemployed') {
              const replyMsg = await message.reply({
                embeds: [buildListEmbed(author, result.userData, invoked, '⚠️ Kamu masih **Pengangguran** — pilih pekerjaan dulu di bawah!')],
                components: [buildSelectRow(null, false), buildListButtons(false, false)]
              });
              attachCollector(replyMsg, author, invoked, { view: 'list', userData: result.userData });
              return;
            }

            if (result.reason === 'motor_not_ready') {
              const replyMsg = await message.reply({
                embeds: [
                  new EmbedBuilder()
                    .setColor(0xe67e22)
                    .setTitle('🏍️ Motor Pribadi Belum Siap')
                    .setDescription(
                      `${result.issues.join('\n')}\n\n` +
                      `Perbaiki/isi bensin terlebih dahulu, atau klik tombol di bawah untuk tetap narik memakai **Motor Dinas** (potongan sewa 25%).`
                    )
                ],
                components: [buildGojekRentalButtons(false)]
              });
              attachCollector(replyMsg, author, invoked, { view: 'gojek_rental', userData: result.userData });
              return;
            }

            return message.reply(result.message);
          }

          await message.reply({ embeds: [result.embed] });
          if (result.levelUpEmbed) {
            await message.channel?.send({ embeds: [result.levelUpEmbed] }).catch(() => {});
          }
        } finally {
          activeRequests.delete(author.id);
        }
        return;
      }

      return message.reply(
        `❌ Sub-perintah \`${subCommand}\` tidak dikenal.\nGunakan: \`${invoked}\`, \`${invoked} list\`, \`${invoked} apply <nama>\`, \`${invoked} work\`, atau \`${invoked} resign\`.`
      );
    } catch (error) {
      console.error('[JOB CMD ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan: ${error.message}`).catch(() => {});
    }
  }
};