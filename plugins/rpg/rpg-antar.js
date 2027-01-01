import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags
} from 'discord.js';
import api from '../../services/api-handler.js';
import { MOTOR_GRADES } from './rpg-motor.js';

const activeRequests = new Set(); // Anti-spam / race condition lock per userId

const COOLDOWN_ANTAR = 15 * 60 * 1000; // 15 menit
const COLLECTOR_IDLE_MS = 90 * 1000;
const COLLECTOR_MAX_MS = 5 * 60 * 1000;

const RENTAL_PAY_MULTIPLIER = 0.75; // Potongan sewa 25% jika pakai Motor Dinas
const RENTAL_EXTRA_STAMINA = 5;

const MENTION_REGEX = /^<@!?(\d{17,20})>$/;

// ==================== PUSAT DATA RUTE GOJEK ====================
const RIDE_ROUTES = [
  {
    key: 'dekat',
    name: 'Jarak Dekat',
    shortLabel: 'Dekat (2 km)',
    emoji: '🏘️',
    distanceKm: 2,
    payMin: 3000,
    payMax: 6000,
    tipChance: 0.45,
    tipMin: 500,
    tipMax: 2500,
    expMin: 20,
    expMax: 40,
    staminaCost: 8,
    bensinCost: 6,
    duraCost: 3,
    color: 0x52b788
  },
  {
    key: 'sedang',
    name: 'Dalam Kota',
    shortLabel: 'Kota (7 km)',
    emoji: '🏙️',
    distanceKm: 7,
    payMin: 6500,
    payMax: 11500,
    tipChance: 0.55,
    tipMin: 1500,
    tipMax: 5000,
    expMin: 45,
    expMax: 75,
    staminaCost: 15,
    bensinCost: 10,
    duraCost: 5,
    color: 0x00b894
  },
  {
    key: 'jauh',
    name: 'Lintas Kota',
    shortLabel: 'Lintas Kota (22 km)',
    emoji: '🛣️',
    distanceKm: 22,
    payMin: 15000,
    payMax: 26000,
    tipChance: 0.65,
    tipMin: 3000,
    tipMax: 10000,
    expMin: 90,
    expMax: 140,
    staminaCost: 28,
    bensinCost: 18,
    duraCost: 9,
    color: 0x0984e3
  },
  {
    key: 'ekstrem',
    name: 'Bandara / Antar Kota',
    shortLabel: 'Bandara (45 km)',
    emoji: '✈️',
    distanceKm: 45,
    payMin: 30000,
    payMax: 52000,
    tipChance: 0.75,
    tipMin: 6000,
    tipMax: 18000,
    expMin: 150,
    expMax: 240,
    staminaCost: 45,
    bensinCost: 30,
    duraCost: 14,
    color: 0x6c5ce7
  }
];

const KEJADIAN_LIST = [
  '🚦 Kamu terjebak macet di lampu merah cukup lama.',
  '🌧️ Hujan deras turun, sempat menepi sebentar untuk pakai jas hujan.',
  '🛣️ Jalanan lancar, perjalanan terasa mulus sampai tujuan.',
  '🐕 Ada anjing menyeberang mendadak, kamu harus pelan-pelan.',
  '⛽ Bensin hampir tiris, untung ada pom di pinggir jalan.',
  '🚧 Ada perbaikan jalan, terpaksa memutar lewat jalan alternatif.',
  '🍔 Penumpang minta mampir beli makanan sebentar di jalan.',
  '📱 Penumpang sibuk main HP selama perjalanan.',
  '🎶 Penumpang request lagu dangdut sepanjang jalan.',
  '😴 Penumpang sempat ketiduran di boncenganmu.'
];
// ===============================================================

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
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function normalizeJobKey(job) {
  return String(job || '').toLowerCase().replace(/\s+/g, '');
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

function getSuggestedMotorGrade() {
  const entries = Object.entries(MOTOR_GRADES || {});
  if (!entries.length) return null;

  const sorted = [...entries].sort(([, a], [, b]) => {
    const priceA = Number(a?.price ?? a?.harga ?? a?.buyPrice ?? Number.MAX_SAFE_INTEGER);
    const priceB = Number(b?.price ?? b?.harga ?? b?.buyPrice ?? Number.MAX_SAFE_INTEGER);
    return priceA - priceB;
  });

  const [key, data] = sorted[0];
  const price = Number(data?.price ?? data?.harga ?? data?.buyPrice ?? 0);
  return {
    key,
    label: data?.name || key,
    price: Number.isFinite(price) && price > 0 ? price : null
  };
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
    return {
      hasOwnMotor: false,
      gradeKey: null,
      gradeName: 'Motor Dinas Gojek',
      bensin: 0,
      durability: 0
    };
  }

  const gradeData = MOTOR_GRADES[motor.motorGrade];
  return {
    hasOwnMotor: true,
    gradeKey: motor.motorGrade,
    gradeName: gradeData?.name || motor.motorGrade,
    bensin: typeof motor.Bensin === 'number' && Number.isFinite(motor.Bensin) ? motor.Bensin : 0,
    durability: typeof motor.Durability === 'number' && Number.isFinite(motor.Durability) ? motor.Durability : 0
  };
}

function checkRouteEligibility(route, userData, useRental) {
  const motorStatus = getMotorStatus(userData);
  const usingRental = !motorStatus.hasOwnMotor || useRental;
  const currentStamina = getCurrentStamina(userData);
  const staminaNeed = usingRental ? route.staminaCost + RENTAL_EXTRA_STAMINA : route.staminaCost;

  const issues = [];
  if (currentStamina < staminaNeed) {
    issues.push(`Stamina kurang (${currentStamina}/${staminaNeed})`);
  }
  if (!usingRental) {
    if (motorStatus.bensin < route.bensinCost) {
      issues.push(`Bensin kurang (${motorStatus.bensin}/${route.bensinCost})`);
    }
    if (motorStatus.durability < route.duraCost) {
      issues.push(`Durability kurang (${motorStatus.durability}/${route.duraCost})`);
    }
  }

  return {
    usingRental,
    motorStatus,
    currentStamina,
    staminaNeed,
    ok: issues.length === 0,
    issues
  };
}

function sanitizeTujuan(tokens) {
  const raw = tokens.join(' ').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!raw) return 'Tujuan tidak disebutkan';
  return raw.slice(0, 80);
}

async function resolveTargetAndTujuan(message, args) {
  const mentionIds = [];
  const otherTokens = [];

  for (const token of args) {
    const match = token.match(MENTION_REGEX);
    if (match) mentionIds.push(match[1]);
    else otherTokens.push(token);
  }

  const uniqueIds = [...new Set(mentionIds)];
  if (uniqueIds.length > 1) {
    return { error: 'Hanya bisa mengantar **1 penumpang** dalam satu perintah.' };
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
    return { targetUser, tujuan: sanitizeTujuan(otherTokens), source: 'mention' };
  }

  if (message.reference?.messageId) {
    const replied = await message.fetchReference().catch(() => null);
    if (replied?.author) {
      return { targetUser: replied.author, tujuan: sanitizeTujuan(otherTokens), source: 'reply' };
    }
  }

  return { targetUser: null, tujuan: sanitizeTujuan(otherTokens), source: null };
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
    message: `⛓️ Kamu masih berada di penjara! Bebas <t:${unix}:R> atau gunakan \`!keluarpenjara\`.`
  };
}

function buildNeedGojekEmbed(author, currentJobRaw, invoked) {
  const currentJobLabel = currentJobRaw && normalizeJobKey(currentJobRaw) !== 'pengangguran'
    ? currentJobRaw
    : 'Pengangguran';
  const suggested = getSuggestedMotorGrade();
  const motorTip = suggested
    ? `• Punya motor sendiri? Argo **100%**! Belum punya? Bisa pakai **Motor Dinas** otomatis (potongan sewa 25%). Rekomendasi beli: \`!motor buy ${suggested.key}\`.`
    : '• Belum punya motor? Tidak masalah — sistem otomatis meminjamkan **Motor Dinas** (potongan sewa 25%).';

  return new EmbedBuilder()
    .setColor(0xf39c12)
    .setAuthor({
      name: `Butuh Pekerjaan Gojek • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🛵 Pekerjaan Kamu Bukan Gojek')
    .setDescription(
      `Perintah \`${invoked}\` khusus untuk pekerjaan **Gojek**.\n` +
      `Pekerjaan kamu saat ini: **${currentJobLabel}**.\n\n` +
      `**Cara mengambil pekerjaan Gojek:**\n` +
      `• Ketik \`!job apply gojek\` *(atau klik tombol **Ambil Job Gojek** di bawah)*\n` +
      `• Lihat daftar pekerjaan lain di \`!job list\`\n` +
      `${motorTip}`
    )
    .setFooter({ text: 'Mengambil job Gojek akan mengganti pekerjaanmu saat ini.' });
}

function buildHelpEmbed(author, userData, invoked) {
  const routeLines = RIDE_ROUTES.map(r =>
    `${r.emoji} **${r.name}** (\`${r.distanceKm} km\`) — Argo \`Rp${fmt(r.payMin)}–${fmt(r.payMax)}\` • ✨ \`${r.expMin}–${r.expMax} XP\`\n` +
    `└ ⚡ Stamina \`-${r.staminaCost}\` • ⛽ Bensin \`-${r.bensinCost}\` • 🔧 Dura \`-${r.duraCost}\``
  );

  const isGojek = normalizeJobKey(userData?.job) === 'gojek';
  const motorStatus = getMotorStatus(userData);
  const suggested = getSuggestedMotorGrade();

  const tips = [
    isGojek
      ? '✅ Status Job: **Gojek** (Siap narik!)'
      : '⚠️ Status Job: **Bukan Gojek** — ambil di `!job apply gojek`',
    motorStatus.hasOwnMotor
      ? `🏍️ Armada: **${motorStatus.gradeName}** (⛽ \`${motorStatus.bensin}\` • 🔧 \`${motorStatus.durability}\`)`
      : `🛵 Armada: **Motor Dinas otomatis** (potongan sewa 25%, +${RENTAL_EXTRA_STAMINA} stamina)` +
        (suggested ? ` • Beli di \`!motor buy ${suggested.key}\`` : '')
  ];

  return new EmbedBuilder()
    .setColor(0x00b894)
    .setAuthor({
      name: `Panduan Antar Penumpang • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setDescription(
      `Format: \`${invoked} @user <tujuan>\` *(bisa juga sambil **reply** pesan penumpang)*.\n\n` +
      tips.join('\n')
    )
    .addFields({
      name: '🗺️ Pilihan Jarak Order & Ongkos Tenaga',
      value: routeLines.join('\n'),
      inline: false
    })
    .setFooter({ text: 'Cooldown antar penumpang: 15 menit • Semakin jauh, argo makin besar tapi lebih menguras tenaga.' });
}

function buildRouteEmbed(author, targetUser, tujuan, userData, useRental) {
  const motorStatus = getMotorStatus(userData);
  const usingRental = !motorStatus.hasOwnMotor || useRental;
  const currentStamina = getCurrentStamina(userData);
  const suggested = getSuggestedMotorGrade();

  const headerLines = [
    `👤 **Penumpang:** ${targetUser} (\`${targetUser.username}\`)`,
    `📍 **Tujuan:** **${tujuan}**`,
    `⚡ **Stamina Kamu:** \`${fmt(currentStamina)}\``
  ];

  if (motorStatus.hasOwnMotor && !useRental) {
    headerLines.push(
      `🏍️ **Armada:** **${motorStatus.gradeName}** (⛽ Bensin: \`${fmt(motorStatus.bensin)}\` • 🔧 Durability: \`${fmt(motorStatus.durability)}\`)`
    );
  } else if (motorStatus.hasOwnMotor && useRental) {
    headerLines.push(
      `🛵 **Armada:** **Motor Dinas** *(mode hemat — potongan sewa 25%, +${RENTAL_EXTRA_STAMINA} stamina)*`
    );
  } else {
    headerLines.push(
      `🛵 **Armada:** **Motor Dinas (Otomatis)** *(potongan sewa 25%, +${RENTAL_EXTRA_STAMINA} stamina)*`
    );
    if (suggested) {
      headerLines.push(
        `💡 *Belum punya motor — beli di \`!motor buy ${suggested.key}\`${suggested.price ? ` (mulai Rp${fmt(suggested.price)})` : ''} untuk argo 100%.*`
      );
    }
  }

  const routeLines = RIDE_ROUTES.map(route => {
    const elig = checkRouteEligibility(route, userData, useRental);
    const minPay = usingRental ? Math.round(route.payMin * RENTAL_PAY_MULTIPLIER) : route.payMin;
    const maxPay = usingRental ? Math.round(route.payMax * RENTAL_PAY_MULTIPLIER) : route.payMax;
    const costText = usingRental
      ? `⚡ \`-${elig.staminaNeed}\` *(no bensin/dura)*`
      : `⚡ \`-${elig.staminaNeed}\` • ⛽ \`-${route.bensinCost}\` • 🔧 \`-${route.duraCost}\``;
    const status = elig.ok ? '✅ Siap' : `⚠️ *${elig.issues.join(', ')}*`;

    return (
      `${route.emoji} **${route.name}** (\`${route.distanceKm} km\`) — ${status}\n` +
      `└ Argo \`Rp${fmt(minPay)}–${fmt(maxPay)}\` • Tip \`s/d Rp${fmt(route.tipMax)}\` • ✨ \`${route.expMin}–${route.expMax} XP\`\n` +
      `└ Biaya: ${costText}`
    );
  });

  return new EmbedBuilder()
    .setColor(0x00b894)
    .setAuthor({
      name: `Order Gojek • ${author.username}`,
      iconURL: author.displayAvatarURL()
    })
    .setTitle('🗺️ Pilih Jarak Pengantaran')
    .setDescription(headerLines.join('\n'))
    .addFields({
      name: '📍 Daftar Jarak Order',
      value: routeLines.join('\n'),
      inline: false
    })
    .setFooter({ text: 'Pilih jarak di tombol bawah • Gunakan !shop buy potion jika stamina menipis.' });
}

function buildRouteComponents(userData, useRental, disabled = false) {
  const motorStatus = getMotorStatus(userData);

  const routeRow = new ActionRowBuilder().addComponents(
    RIDE_ROUTES.map(route => {
      const elig = checkRouteEligibility(route, userData, useRental);
      return new ButtonBuilder()
        .setCustomId(`gojek_route_${route.key}`)
        .setLabel(route.shortLabel)
        .setEmoji(route.emoji)
        .setStyle(elig.ok ? ButtonStyle.Primary : ButtonStyle.Secondary)
        .setDisabled(disabled || !elig.ok);
    })
  );

  const controlRow = new ActionRowBuilder();
  if (motorStatus.hasOwnMotor) {
    controlRow.addComponents(
      new ButtonBuilder()
        .setCustomId('gojek_toggle_rental')
        .setLabel(useRental ? 'Pakai Motor Pribadi (100%)' : 'Pakai Motor Dinas (-25% Argo)')
        .setEmoji(useRental ? '🏍️' : '🛵')
        .setStyle(useRental ? ButtonStyle.Success : ButtonStyle.Secondary)
        .setDisabled(disabled)
    );
  }
  controlRow.addComponents(
    new ButtonBuilder()
      .setCustomId('gojek_cancel')
      .setLabel('Batal')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );

  return [routeRow, controlRow];
}

function buildNeedGojekButtons(disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('gojek_apply')
      .setLabel('Ambil Job Gojek')
      .setEmoji('🛵')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('gojek_cancel')
      .setLabel('Batal')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );
}

function attachCollector(replyMsg, author, targetUser, tujuan, invoked, initialState) {
  const state = {
    view: initialState.view, // 'need_gojek' | 'routes'
    userData: initialState.userData,
    useRental: Boolean(initialState.useRental),
    busy: false,
    closed: false
  };

  const renderCurrent = (disabled = false) => {
    if (state.view === 'need_gojek') {
      return {
        embeds: [buildNeedGojekEmbed(author, state.userData.job, invoked)],
        components: [buildNeedGojekButtons(disabled)]
      };
    }
    return {
      embeds: [buildRouteEmbed(author, targetUser, tujuan, state.userData, state.useRental)],
      components: buildRouteComponents(state.userData, state.useRental, disabled)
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
        content: 'Menu order Gojek ini milik pemain lain!',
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

      if (cid === 'gojek_cancel') {
        state.closed = true;
        collector.stop('cancelled');
        await interaction.update({
          embeds: [
            new EmbedBuilder()
              .setColor(0x95a5a6)
              .setTitle('❌ Order Dibatalkan')
              .setDescription('Tidak ada stamina, bensin, atau durability yang terpakai.')
              .setFooter({ text: author.username })
          ],
          components: []
        });
        return;
      }

      if (cid === 'gojek_toggle_rental' && state.view === 'routes') {
        state.useRental = !state.useRental;
        await interaction.update(renderCurrent(false));
        return;
      }

      if (cid === 'gojek_apply') {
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
          if (!freshUser || typeof freshUser !== 'object') {
            throw new Error('Data pengguna tidak valid.');
          }

          freshUser.job = 'Gojek';
          await saveUserWithRetry(author.id, freshUser);
          state.userData = freshUser;

          if (!targetUser) {
            state.closed = true;
            collector.stop('applied');
            await interaction.editReply({
              embeds: [
                new EmbedBuilder()
                  .setColor(0x2ecc71)
                  .setTitle('✅ Berhasil Bekerja sebagai Gojek!')
                  .setDescription(
                    `Sekarang kamu resmi menjadi **🛵 Gojek**.\n\n` +
                    `• Antar penumpang: \`${invoked} @user <tujuan>\`\n` +
                    `• Kerja shift biasa: \`!job work\``
                  )
              ],
              components: []
            });
            return;
          }

          const now = Date.now();
          const lastAntar = Number(freshUser.lastAntar || 0);
          if (now - lastAntar < COOLDOWN_ANTAR) {
            const readyUnix = Math.floor((lastAntar + COOLDOWN_ANTAR) / 1000);
            state.closed = true;
            collector.stop('cooldown');
            await interaction.editReply({
              embeds: [
                new EmbedBuilder()
                  .setColor(0x2ecc71)
                  .setTitle('✅ Berhasil Bekerja sebagai Gojek!')
                  .setDescription(
                    `Kamu resmi menjadi **🛵 Gojek**, tetapi cooldown antar penumpang masih aktif.\n` +
                    `Bisa narik lagi dalam **${formatTime(COOLDOWN_ANTAR - (now - lastAntar))}** (<t:${readyUnix}:R>).`
                  )
              ],
              components: []
            });
            return;
          }

          state.view = 'routes';
          state.useRental = !getMotorStatus(freshUser).hasOwnMotor;
          await interaction.editReply(renderCurrent(false));
        } finally {
          activeRequests.delete(author.id);
        }
        return;
      }

      if (cid.startsWith('gojek_route_') && state.view === 'routes') {
        const routeKey = cid.replace('gojek_route_', '');
        const route = RIDE_ROUTES.find(r => r.key === routeKey);
        if (!route) return;

        if (activeRequests.has(author.id)) {
          return interaction.reply({
            content: '⏳ Order sebelumnya masih diproses, tunggu sebentar.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        await interaction.deferUpdate();
        activeRequests.add(author.id);

        try {
          const freshUser = await api.getUser(author.id, author.username);
          if (!freshUser || typeof freshUser !== 'object') {
            throw new Error('Data pengguna tidak valid.');
          }
          state.userData = freshUser;

          const jailCheck = await checkAndClearJail(author.id, freshUser);
          if (jailCheck.jailed) {
            state.closed = true;
            collector.stop('jailed');
            await interaction.editReply({ content: jailCheck.message, embeds: [], components: [] });
            return;
          }

          if (normalizeJobKey(freshUser.job) !== 'gojek') {
            state.view = 'need_gojek';
            await interaction.editReply(renderCurrent(false));
            return;
          }

          const now = Date.now();
          const lastAntar = Number(freshUser.lastAntar || 0);
          if (now - lastAntar < COOLDOWN_ANTAR) {
            const readyUnix = Math.floor((lastAntar + COOLDOWN_ANTAR) / 1000);
            state.closed = true;
            collector.stop('cooldown');
            await interaction.editReply({
              content: `🕒 Kamu baru saja mengantar penumpang. Bisa narik lagi dalam **${formatTime(COOLDOWN_ANTAR - (now - lastAntar))}** (<t:${readyUnix}:R>).`,
              embeds: [],
              components: []
            });
            return;
          }

          const elig = checkRouteEligibility(route, freshUser, state.useRental);
          if (!elig.ok) {
            await interaction.editReply(renderCurrent(false));
            await interaction.followUp({
              content: `⚠️ Order **${route.name}** belum bisa diambil: ${elig.issues.join(', ')}.`,
              flags: MessageFlags.Ephemeral
            }).catch(() => {});
            return;
          }

          const kejadian = KEJADIAN_LIST[Math.floor(Math.random() * KEJADIAN_LIST.length)];
          const rawBasePay = randInt(route.payMin, route.payMax);
          const basePay = elig.usingRental ? Math.round(rawBasePay * RENTAL_PAY_MULTIPLIER) : rawBasePay;
          const rentalFee = rawBasePay - basePay;

          let tip = 0;
          let tipMsg = 'Tidak mendapat tip kali ini.';
          let rating = `4.${randInt(1, 5)}`;

          if (Math.random() < route.tipChance) {
            tip = randInt(route.tipMin, route.tipMax);
            if (tip >= Math.round(route.tipMax * 0.65)) {
              rating = '5.0';
              tipMsg = `Penumpang sangat puas! Tip besar **Rp${fmt(tip)}**!`;
            } else {
              rating = `4.${randInt(6, 9)}`;
              tipMsg = `Penumpang memberi tip **Rp${fmt(tip)}**.`;
            }
          }

          const expGained = randInt(route.expMin, route.expMax);
          const totalMoney = basePay + tip;

          if (!freshUser.rpg || typeof freshUser.rpg !== 'object') {
            freshUser.rpg = { level: 1, exp: 0, health: 100, mana: 50 };
          }

          const staminaBefore = elig.currentStamina;
          const staminaAfter = Math.max(0, staminaBefore - elig.staminaNeed);
          const moneyBefore = toNonNegNum(freshUser.money);
          const moneyAfter = moneyBefore + totalMoney;
          const finishTime = Date.now();

          freshUser.money = moneyAfter;
          freshUser.stamina = staminaAfter;
          freshUser.rpg.exp = toNonNegNum(freshUser.rpg.exp) + expGained;
          freshUser.jobexp = toNonNegNum(freshUser.jobexp) + 1;
          freshUser.lastAntar = finishTime;

          let armadaNote = '';
          let vehicleStatusLine = `⚡ **Stamina:** \`${fmt(staminaBefore)}\` → **\`${fmt(staminaAfter)}\`** (-\`${elig.staminaNeed}\`)`;

          if (elig.usingRental) {
            armadaNote = `🛵 **Armada:** Motor Dinas *(sewa Rp${fmt(rentalFee)})*`;
          } else {
            const bensinBefore = elig.motorStatus.bensin;
            const duraBefore = elig.motorStatus.durability;
            const bensinAfter = Math.max(0, bensinBefore - route.bensinCost);
            const duraAfter = Math.max(0, duraBefore - route.duraCost);

            freshUser.motor = {
              ...freshUser.motor,
              Bensin: bensinAfter,
              Durability: duraAfter
            };

            armadaNote = `🏍️ **Armada:** ${elig.motorStatus.gradeName}`;
            vehicleStatusLine +=
              `\n⛽ **Bensin:** \`${fmt(bensinBefore)}\` → **\`${fmt(bensinAfter)}\`** (-\`${route.bensinCost}\`)` +
              `\n🔧 **Durability:** \`${fmt(duraBefore)}\` → **\`${fmt(duraAfter)}\`** (-\`${route.duraCost}\`)`;

            if (bensinAfter < 10) {
              vehicleStatusLine += '\n⚠️ *Bensin menipis — isi di `!motor bensin <jumlah>`.*';
            }
            if (duraAfter < 5) {
              vehicleStatusLine += '\n⚠️ *Durability motor rendah — perbaiki di `!motor repair <jumlah>`.*';
            }
          }

          await saveUserWithRetry(author.id, freshUser);

          const nextReadyUnix = Math.floor((finishTime + COOLDOWN_ANTAR) / 1000);
          const suggested = getSuggestedMotorGrade();

          const rewardLines = [
            `💵 **Argo Perjalanan:** Rp${fmt(basePay)}${elig.usingRental ? ' *(potongan sewa 25%)*' : ''}`,
            `🎁 **Tip:** ${tipMsg}`,
            `✨ **XP:** +\`${fmt(expGained)}\` • **Total Diterima:** **Rp${fmt(totalMoney)}**`
          ];

          const descParts = [
            `Mengantar ${targetUser} (\`${targetUser.username}\`) ke **${tujuan}**`,
            `${route.emoji} **Jarak:** ${route.name} (\`${route.distanceKm} km\`) • ⭐ **Rating:** \`${rating}/5.0\``,
            armadaNote,
            '',
            `> ${kejadian}`
          ];

          if (elig.usingRental && !elig.motorStatus.hasOwnMotor && suggested) {
            descParts.push(`\n💡 *Ingin argo 100% tanpa potongan sewa? Beli motor di \`!motor buy ${suggested.key}\`.*`);
          }

          const resultEmbed = new EmbedBuilder()
            .setColor(route.color)
            .setAuthor({
              name: `Gojek • ${author.username}`,
              iconURL: author.displayAvatarURL()
            })
            .setTitle('🛵 Antar Order Selesai!')
            .setDescription(descParts.join('\n'))
            .addFields(
              { name: '💰 Rincian Pendapatan', value: rewardLines.join('\n'), inline: false },
              { name: '📊 Kondisi & Saldo', value: `${vehicleStatusLine}\n💰 **Money:** \`Rp${fmt(moneyAfter)}\``, inline: false },
              { name: '🕒 Cooldown Berikutnya', value: `<t:${nextReadyUnix}:R>`, inline: true }
            )
            .setFooter({ text: `Ketik ${invoked} help untuk daftar jarak • Cooldown 15 menit` });

          state.closed = true;
          collector.stop('delivered');
          await interaction.editReply({ content: null, embeds: [resultEmbed], components: [] });
        } finally {
          activeRequests.delete(author.id);
        }
      }
    } catch (err) {
      console.error('[ANTAR INTERACTION ERROR]', err);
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
    if (state.closed || ['delivered', 'cancelled', 'applied', 'cooldown', 'jailed'].includes(reason)) return;
    state.closed = true;
    try {
      await replyMsg.edit(renderCurrent(true));
    } catch (err) {
      if (err?.code !== 10008) {
        console.error('[ANTAR END ERROR]', err.message);
      }
    }
  });
}

export default {
  prefix: 'antar',
  category: 'rpg',
  aliases: ['ojol', 'ojek'],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!antar';
    const author = message.author;

    try {
      message.channel?.sendTyping?.().catch(() => {});

      if (args.length === 1 && /^(help|list|rute|-h)$/i.test(args[0])) {
        const userData = await api.getUser(author.id, author.username).catch(() => null);
        return message.reply({ embeds: [buildHelpEmbed(author, userData, invoked)] });
      }

      const resolved = await resolveTargetAndTujuan(message, args);
      if (resolved.error) {
        return message.reply(`⚠️ ${resolved.error}`);
      }

      const { targetUser, tujuan } = resolved;
      const userData = await api.getUser(author.id, author.username);
      if (!userData || typeof userData !== 'object') {
        throw new Error('Data pengguna tidak valid.');
      }

      // 1. Cek penjara
      const jailCheck = await checkAndClearJail(author.id, userData);
      if (jailCheck.jailed) {
        return message.reply(jailCheck.message);
      }

      // 2. Cek job Gojek terlebih dulu + tawarkan tombol daftar instan
      if (normalizeJobKey(userData.job) !== 'gojek') {
        const validTarget = targetUser && targetUser.id !== author.id && !targetUser.bot ? targetUser : null;
        const replyMsg = await message.reply({
          embeds: [buildNeedGojekEmbed(author, userData.job, invoked)],
          components: [buildNeedGojekButtons(false)]
        });
        attachCollector(replyMsg, author, validTarget, tujuan, invoked, {
          view: 'need_gojek',
          userData,
          useRental: false
        });
        return;
      }

      // 3. Jika belum men-tag / reply penumpang -> tampilkan panduan rute
      if (!targetUser) {
        return message.reply({ embeds: [buildHelpEmbed(author, userData, invoked)] });
      }
      if (targetUser.id === author.id) {
        return message.reply('❌ Kamu tidak bisa mengantar diri sendiri!');
      }
      if (targetUser.bot) {
        return message.reply('❌ Kamu tidak bisa mengantar bot!');
      }

      // 4. Cek cooldown SEBELUM membuka menu jarak atau memotong bensin/durability
      const now = Date.now();
      const lastAntar = Number(userData.lastAntar || 0);
      if (now - lastAntar < COOLDOWN_ANTAR) {
        const remainingMs = COOLDOWN_ANTAR - (now - lastAntar);
        const readyUnix = Math.floor((lastAntar + COOLDOWN_ANTAR) / 1000);
        return message.reply(
          `🛵 Kamu baru saja mengantar penumpang. Istirahat sebentar, kembali dalam **${formatTime(remainingMs)}** (<t:${readyUnix}:R>).`
        );
      }

      // 5. Tampilkan menu jarak interaktif (otomatis pakai Motor Dinas jika belum punya motor)
      const motorStatus = getMotorStatus(userData);
      const defaultUseRental = !motorStatus.hasOwnMotor;

      const replyMsg = await message.reply({
        embeds: [buildRouteEmbed(author, targetUser, tujuan, userData, defaultUseRental)],
        components: buildRouteComponents(userData, defaultUseRental, false)
      });

      attachCollector(replyMsg, author, targetUser, tujuan, invoked, {
        view: 'routes',
        userData,
        useRental: defaultUseRental
      });
    } catch (error) {
      console.error('[ANTAR CMD ERROR]', error);
      await message.reply(`❌ Terjadi kesalahan: ${error.message}`).catch(() => {});
    }
  }
};