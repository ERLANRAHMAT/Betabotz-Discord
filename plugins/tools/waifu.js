import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
  StringSelectMenuBuilder,
  MessageFlags
} from 'discord.js';
import axios from 'axios';
import { createCanvas, loadImage } from 'canvas';
import config from '../../config.js';
import waifuLimiter from '../../services/waifu-limit-manager.js';
import api from '../../services/api-handler.js';

const API_BASE = '/features/waifus';
const API_TIMEOUT_MS = 10000;
const IMAGE_TIMEOUT_MS = 7000;

// ==================== ATURAN ASLI (TIDAK DIUBAH) ====================
const CLAIM_COST = 100000;
const MARRY_MONEY_COST = 2000000;
const MARRY_DIAMOND_COST = 3; 
const MAX_GALLERY_IMAGES = 10;
const SELECT_PAGE_SIZE = 25;
// ===================================================================

const COLLECTOR_IDLE_MS = 60 * 1000;
const COLLECTOR_MAX_MS = 5 * 60 * 1000;
const CONFIRM_TIMEOUT_MS = 30 * 1000;

// Lock per userId agar tidak bisa double-click / double-spend saat proses claim/marry/unclaim/unmarry
const activeRequests = new Set();

const waifuApi = axios.create({
  baseURL: config.api.baseUrl,
  timeout: API_TIMEOUT_MS,
  params: { apikey: config.api.apiKey }
});

function toNonNegNum(value, fallback = 0) {
  if (value === undefined || value === null) return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function fmt(value) {
  return Math.floor(Number(value ?? 0)).toLocaleString('id-ID');
}

function isValidHttpUrl(url) {
  return typeof url === 'string' && /^https?:\/\/\S+$/i.test(url.trim());
}

function safeText(raw, maxLen = 100, fallback = '-') {
  const cleaned = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function escapeName(raw, maxLen = 40) {
  return safeText(raw, maxLen, 'Unknown').replace(/([\\*_`~|[\]()])/g, '\\$1');
}

function formatDateId(raw) {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return 'Tidak diketahui';
  return d.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
}

function formatDateShort(raw) {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
}

function getMarryEligibility(claim) {
  const raw = claim?.claimDetails?.marriedAt;
  const d = new Date(raw);
  if (!raw || Number.isNaN(d.getTime())) {
    return { known: false, ready: true, shortText: 'Siap dicek', fullText: 'Mengikuti aturan server' };
  }
  const ts = d.getTime();
  const unix = Math.floor(ts / 1000);
  if (Date.now() >= ts) {
    return { known: true, ready: true, shortText: '✅ Siap dinikahi', fullText: `✅ Siap dinikahi *(sejak ${formatDateId(ts)})*` };
  }
  return {
    known: true,
    ready: false,
    shortText: `⏳ ${formatDateShort(ts)}`,
    fullText: `⏳ Bisa dinikahi pada **${formatDateId(ts)}** (<t:${unix}:R>)`
  };
}

function extractApiError(err, fallback) {
  if (err?.response?.data?.message) return String(err.response.data.message);
  if (err?.code === 'ECONNABORTED') return 'Koneksi ke server waifu timeout.';
  return err?.message || fallback;
}

function acquireLock(userId) {
  if (activeRequests.has(userId)) return false;
  activeRequests.add(userId);
  return true;
}

function releaseLock(userId) {
  activeRequests.delete(userId);
}

async function saveUserWithRetry(userId, userData) {
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await api.updateUser(userId, userData);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt === 1) await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw lastErr || new Error('Gagal menyimpan saldo ke database.');
}

async function getWaifuData(endpoint, params = {}) {
  try {
    const res = await waifuApi.get(`${API_BASE}${endpoint}`, { params });
    if (res.data?.status) return res.data.data;
    throw new Error(res.data?.message || 'Gagal mengambil data waifu.');
  } catch (e) {
    throw new Error(extractApiError(e, 'Gagal mengambil data waifu.'));
  }
}

async function postWaifuData(endpoint, params = {}) {
  try {
    const res = await waifuApi.post(`${API_BASE}${endpoint}`, null, { params });
    if (res.data?.status) return res.data;
    throw new Error(res.data?.message || 'Gagal mengirim data waifu.');
  } catch (e) {
    throw new Error(extractApiError(e, 'Gagal mengirim data waifu.'));
  }
}

async function deleteWaifuData(endpoint, params = {}) {
  try {
    const res = await waifuApi.delete(`${API_BASE}${endpoint}`, { params });
    if (res.data?.status) return res.data;
    throw new Error(res.data?.message || 'Gagal menghapus data waifu.');
  } catch (e) {
    throw new Error(extractApiError(e, 'Gagal menghapus data waifu.'));
  }
}

function drawVectorHeart(ctx, cx, cy, size, fillColor = '#e74c3c') {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, cy - size * 0.28);
  ctx.bezierCurveTo(
    cx, cy - size * 0.52,
    cx - size * 0.52, cy - size * 0.52,
    cx - size * 0.52, cy - size * 0.12
  );
  ctx.bezierCurveTo(
    cx - size * 0.52, cy + size * 0.18,
    cx - size * 0.20, cy + size * 0.34,
    cx, cy + size * 0.48
  );
  ctx.bezierCurveTo(
    cx + size * 0.20, cy + size * 0.34,
    cx + size * 0.52, cy + size * 0.18,
    cx + size * 0.52, cy - size * 0.12
  );
  ctx.bezierCurveTo(
    cx + size * 0.52, cy - size * 0.52,
    cx, cy - size * 0.52,
    cx, cy - size * 0.28
  );
  ctx.closePath();
  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.restore();
}

async function loadImageSafe(url) {
  if (!isValidHttpUrl(url)) throw new Error('URL gambar tidak valid.');
  const res = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: IMAGE_TIMEOUT_MS
  });
  return loadImage(Buffer.from(res.data));
}

async function createMarriedImage(userAvatarUrl, waifuImageUrl) {
  try {
    const [avatar, waifu] = await Promise.all([
      loadImageSafe(userAvatarUrl),
      loadImageSafe(waifuImageUrl)
    ]);

    const half = 320;
    const canvas = createCanvas(half * 2, half);
    const ctx = canvas.getContext('2d');

    const drawImageCover = (img, x, y, w, h) => {
      const imgRatio = img.width / img.height;
      const canvasRatio = w / h;
      let sx, sy, sWidth, sHeight;
      if (imgRatio > canvasRatio) {
        sHeight = img.height;
        sWidth = sHeight * canvasRatio;
        sx = (img.width - sWidth) / 2;
        sy = 0;
      } else {
        sWidth = img.width;
        sHeight = sWidth / canvasRatio;
        sy = (img.height - sHeight) / 2;
        sx = 0;
      }
      ctx.drawImage(img, sx, sy, sWidth, sHeight, x, y, w, h);
    };

    drawImageCover(avatar, 0, 0, half, half);
    drawImageCover(waifu, half, 0, half, half);

    // Garis pemisah & bingkai emas halus
    ctx.strokeStyle = 'rgba(255, 215, 0, 0.9)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(half, 0);
    ctx.lineTo(half, half);
    ctx.stroke();

    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, half * 2 - 8, half - 8);

    // Lencana hati vektor (selalu rapi di VPS Linux tanpa bergantung font emoji)
    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half / 2, 34, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffd700';
    ctx.stroke();
    ctx.restore();

    drawVectorHeart(ctx, half, half / 2, 38, '#e74c3c');

    return canvas.toBuffer('image/png');
  } catch (error) {
    console.warn('[WAIFU] Gagal membuat gambar pernikahan:', error?.message || error);
    return null;
  }
}

function normalizeClaims(rawClaims) {
  if (!Array.isArray(rawClaims)) return [];
  return rawClaims.filter((c) => c?.waifu && c.waifu.waifuid !== undefined && c.waifu.waifuid !== null);
}

function filterClaimsByQuery(claims, query) {
  const clean = String(query || '').trim().toLowerCase();
  if (!clean) return claims;

  const exactId = claims.filter((c) => String(c.waifu.waifuid) === clean);
  if (exactId.length > 0) return exactId;

  return claims.filter((c) => String(c.waifu?.nama || '').toLowerCase().includes(clean));
}

function getClaimImageUrl(claim) {
  const candidates = [claim?.claimDetails?.imgurl, claim?.waifu?.imgurl];
  return candidates.find(isValidHttpUrl) || null;
}

function getMarriageImageUrl(marriage) {
  const candidates = [marriage?.waifu?.imgurl, marriage?.claimDetails?.imgurl, marriage?.imgurl];
  return candidates.find(isValidHttpUrl) || null;
}

function getAnimeSubtitle(waifu) {
  const anime = safeText(waifu?.anime, 120, '');
  if (!anime || anime === 'Discovered') return `**${escapeName(waifu?.nama, 80)}**`;
  return `**${escapeName(waifu?.nama, 80)}** dari/status *${safeText(anime, 100)}*`;
}

// ==================== ACTION EXECUTORS (RULE IDENTIK) ====================
async function executeClaim(author, waifuid, chosenImageUrl) {
  const userData = await api.getUser(author.id, author.username);
  if (!userData || typeof userData !== 'object') {
    throw new Error('Data pengguna tidak valid.');
  }

  const moneyBefore = toNonNegNum(userData.money);
  if (moneyBefore < CLAIM_COST) {
    return {
      ok: false,
      insufficientMoney: true,
      message: `❌ Kamu butuh minimal **Rp ${fmt(CLAIM_COST)}** uang untuk claim waifu (saldomu: \`Rp ${fmt(moneyBefore)}\`). Cek \`!guide\` untuk mendapatkan uang.`
    };
  }

  userData.money = moneyBefore - CLAIM_COST;
  await saveUserWithRetry(author.id, userData);

  try {
    const res = await postWaifuData('/claim', {
      userId: author.id,
      waifuid,
      imgurl: chosenImageUrl
    });
    return {
      ok: true,
      message: res.message,
      moneyBefore,
      moneyAfter: moneyBefore - CLAIM_COST
    };
  } catch (claimErr) {
    // Rollback saldo jika /claim ditolak atau gagal
    userData.money = moneyBefore;
    await saveUserWithRetry(author.id, userData).catch((rbErr) => {
      console.error('[WAIFU CLAIM ROLLBACK FAILED]', author.id, rbErr?.message || rbErr);
    });
    return { ok: false, insufficientMoney: false, message: `❌ Gagal klaim: ${claimErr.message}` };
  }
}

async function executeMarry(author, waifuid) {
  const userData = await api.getUser(author.id, author.username);
  if (!userData || typeof userData !== 'object') {
    throw new Error('Data pengguna tidak valid.');
  }

  const moneyBefore = toNonNegNum(userData.money);
  const diamondBefore = toNonNegNum(userData.diamond);

  if (moneyBefore < MARRY_MONEY_COST) {
    return {
      ok: false,
      message: `❌ Kamu butuh minimal **Rp ${fmt(MARRY_MONEY_COST)}** uang untuk menikahi waifu (saldomu: \`Rp ${fmt(moneyBefore)}\`). Cek \`!guide\` untuk mendapatkan uang.`
    };
  }
  if (diamondBefore < MARRY_DIAMOND_COST) {
    return {
      ok: false,
      message: `❌ Kamu butuh minimal **${MARRY_DIAMOND_COST} diamond** untuk menikahi waifu (Diamondmu: \`${fmt(diamondBefore)}\`). Cek \`!guide\` untuk mendapatkan diamond.`
    };
  }

  userData.money = moneyBefore - MARRY_MONEY_COST;
  userData.diamond = diamondBefore - MARRY_DIAMOND_COST;
  await saveUserWithRetry(author.id, userData);

  try {
    const res = await postWaifuData('/marry', {
      userId: author.id,
      waifuid
    });
    return {
      ok: true,
      message: res.message,
      moneyBefore,
      moneyAfter: moneyBefore - MARRY_MONEY_COST,
      diamondBefore,
      diamondAfter: diamondBefore - MARRY_DIAMOND_COST
    };
  } catch (marryErr) {
    // Rollback money & diamond jika backend menolak pernikahan
    userData.money = moneyBefore;
    userData.diamond = diamondBefore;
    await saveUserWithRetry(author.id, userData).catch((rbErr) => {
      console.error('[WAIFU MARRY ROLLBACK FAILED]', author.id, rbErr?.message || rbErr);
    });
    return { ok: false, message: `❌ Gagal menikah: ${marryErr.message}` };
  }
}

// ==================== PRESENT WAIFU (ROLL / SEARCH) ====================
async function presentWaifu(targetMsg, author, waifuData, remaining) {
  const details = waifuData?.character_details;
  if (!details) {
    return targetMsg.edit({
      content: '❌ Terjadi kesalahan: Data karakter tidak ditemukan.',
      embeds: [],
      components: []
    });
  }

  const galleryImages = (Array.isArray(waifuData?.images) ? waifuData.images : [])
    .filter(isValidHttpUrl)
    .slice(0, MAX_GALLERY_IMAGES);

  if (galleryImages.length === 0) {
    return targetMsg.edit({
      content: `❌ Karakter **${escapeName(details.nama, 60)}** ditemukan, tetapi tidak ada gambar valid.`,
      embeds: [],
      components: []
    });
  }

  let currentIndex = 0;
  const [rankData, userData] = await Promise.all([
    getWaifuData('/ranking').catch(() => []),
    api.getUser(author.id, author.username).catch(() => null)
  ]);

  const rankInfo = Array.isArray(rankData)
    ? rankData.find((w) => String(w?.waifuid) === String(details.waifuid))
    : null;
  const rank = rankInfo?.rankwaifu ?? null;
  const userMoney = userData ? toNonNegNum(userData.money) : null;

  const createEmbed = (index) => {
    const queryStr = `${details.nama || ''} ${details.anime || ''}`.trim();
    const embed = new EmbedBuilder()
      .setColor(0xffb6c1)
      .setTitle(safeText(details.nama, 250, 'Waifu'))
      .setURL(`https://www.google.com/search?q=${encodeURIComponent(queryStr)}`)
      .setDescription(getAnimeSubtitle(details))
      .setImage(galleryImages[index])
      .setFooter({
        text: `Sisa jatah harianmu: ${remaining}/${waifuLimiter.MAX_USES} • Biaya klaim: Rp ${fmt(CLAIM_COST)}`
      });

    if (rank) embed.addFields({ name: '🏆 Peringkat', value: `#${rank}`, inline: true });
    if (galleryImages.length > 1) {
      embed.addFields({ name: '🖼️ Gambar', value: `${index + 1} / ${galleryImages.length}`, inline: true });
    }
    if (userMoney !== null) {
      const icon = userMoney >= CLAIM_COST ? '💰' : '⚠️';
      embed.addFields({ name: `${icon} Saldo Kamu`, value: `Rp ${fmt(userMoney)}`, inline: true });
    }
    return embed;
  };

  const createButtons = (index, disabled = false) => new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('wf_prev_img')
      .setEmoji('◀️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled || index === 0),
    new ButtonBuilder()
      .setCustomId('wf_claim')
      .setLabel(`Klaim (Rp${Math.round(CLAIM_COST / 1000)}rb)`)
      .setEmoji('💖')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('wf_skip')
      .setLabel('Lewati')
      .setEmoji('👋')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('wf_next_img')
      .setEmoji('▶️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled || index >= galleryImages.length - 1)
  );

  const response = await targetMsg.edit({
    content: null,
    embeds: [createEmbed(currentIndex)],
    components: [createButtons(currentIndex)]
  });

  let closed = false;
  let busy = false;

  const collector = response.createMessageComponentCollector({
    time: COLLECTOR_IDLE_MS
  });

  collector.on('collect', async (i) => {
    if (!i.isButton()) return;
    if (i.user.id !== author.id) {
      return i.reply({ content: 'Tombol ini bukan untukmu!', flags: MessageFlags.Ephemeral }).catch(() => {});
    }
    if (busy || closed) {
      return i.reply({ content: '⏳ Masih memproses aksi sebelumnya.', flags: MessageFlags.Ephemeral }).catch(() => {});
    }

    busy = true;
    try {
      if (i.customId === 'wf_prev_img') {
        if (currentIndex > 0) currentIndex--;
        await i.update({ embeds: [createEmbed(currentIndex)], components: [createButtons(currentIndex)] });
        return;
      }

      if (i.customId === 'wf_next_img') {
        if (currentIndex < galleryImages.length - 1) currentIndex++;
        await i.update({ embeds: [createEmbed(currentIndex)], components: [createButtons(currentIndex)] });
        return;
      }

      if (i.customId === 'wf_skip') {
        closed = true;
        collector.stop('skip');
        await i.update({
          content: `😢 **${escapeName(details.nama, 60)}** dilewatkan.`,
          embeds: [],
          components: []
        });
        return;
      }

      if (i.customId === 'wf_claim') {
        if (!acquireLock(author.id)) {
          return i.reply({
            content: '⏳ Akunmu sedang memproses perintah lain, tunggu sebentar.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        await i.deferUpdate();
        try {
          const chosenImageUrl = galleryImages[currentIndex];
          const result = await executeClaim(author, details.waifuid, chosenImageUrl);

          if (!result.ok) {
            if (result.insufficientMoney) {
              // Pertahankan kartu waifu agar user masih bisa lanjut selama waktu belum habis
              await i.followUp({ content: result.message, flags: MessageFlags.Ephemeral }).catch(() => {});
              return;
            }
            closed = true;
            collector.stop('claim_error');
            await response.edit({ content: result.message, embeds: [], components: [] });
            return;
          }

          closed = true;
          collector.stop('claimed');
          const winEmbed = new EmbedBuilder()
            .setColor(0x2ecc71)
            .setTitle('💖 Waifu Berhasil Diklaim!')
            .setDescription(
              `✅ ${result.message}\n\n` +
              `💰 **Saldo:** \`Rp ${fmt(result.moneyBefore)}\` → **\`Rp ${fmt(result.moneyAfter)}\`**`
            )
            .setThumbnail(chosenImageUrl)
            .setFooter({ text: 'Lihat koleksimu dengan !waifu list • Nikahi dengan !waifu marry' });

          await response.edit({ content: null, embeds: [winEmbed], components: [] });
        } finally {
          releaseLock(author.id);
        }
      }
    } catch (err) {
      console.error('[WAIFU PRESENT ERROR]', err?.message || err);
      const msg = `❌ Terjadi kesalahan: ${err?.message || 'Unknown error'}`;
      if (i.deferred || i.replied) await i.followUp({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
      else await i.reply({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
    } finally {
      busy = false;
    }
  });

  collector.on('end', (_, reason) => {
    if (closed || reason !== 'time') return;
    closed = true;
    response.edit({
      content: '⌛ Waktu habis!',
      embeds: [createEmbed(currentIndex)],
      components: [createButtons(currentIndex, true)]
    }).catch(() => {});
  });
}

// ==================== PANEL KOLEKSI (LIST / MARRY / UNCLAIM) ====================
function buildSelectPayload(author, claims, mode, page, filterQuery, disabled = false) {
  const totalPages = Math.max(1, Math.ceil(claims.length / SELECT_PAGE_SIZE));
  const safePage = Math.max(1, Math.min(totalPages, page));
  const start = (safePage - 1) * SELECT_PAGE_SIZE;
  const slice = claims.slice(start, start + SELECT_PAGE_SIZE);

  // Pastikan value unik agar Discord tidak menolak menu
  const seenValues = new Set();
  const options = [];
  for (const c of slice) {
    const val = String(c.waifu.waifuid);
    if (!val || seenValues.has(val)) continue;
    seenValues.add(val);

    let desc;
    if (mode === 'marry') {
      const elig = getMarryEligibility(c);
      desc = `${elig.shortText} • ID: ${val}`;
    } else {
      desc = `Diklaim: ${formatDateShort(c.claimDetails?.claimedAt)} • ID: ${val}`;
    }

    options.push({
      label: safeText(c.waifu?.nama, 100, 'Waifu'),
      description: safeText(desc, 100, `ID: ${val}`),
      value: val.slice(0, 100)
    });
  }

  const modeMeta = {
    list: {
      color: 0xff69b4,
      title: '💖 Koleksi Waifu',
      placeholder: 'Pilih waifu untuk melihat detail & aksi...',
      intro: `Kamu memiliki **${claims.length}** waifu yang di-klaim. Pilih salah satu di bawah untuk melihat detail, menikahi, atau melepaskannya.`
    },
    marry: {
      color: 0xffd700,
      title: '💍 Pilih Waifu untuk Dinikahi',
      placeholder: 'Pilih waifu yang ingin kamu nikahi...',
      intro:
        `**Biaya Nikah:** Rp ${fmt(MARRY_MONEY_COST)} + ${MARRY_DIAMOND_COST} Diamond\n` +
        'Status `✅ Siap` / `⏳ Tanggal` tampil langsung di daftar — pilih untuk melihat kartu konfirmasi sebelum saldo dipotong.'
    },
    unclaim: {
      color: 0xe74c3c,
      title: '💔 Lepaskan Waifu dari Koleksi',
      placeholder: 'Pilih waifu yang ingin dilepaskan...',
      intro: 'Pilih waifu yang ingin kamu lepaskan. Kamu akan diminta **konfirmasi ulang** terlebih dahulu sebelum dihapus.'
    }
  };

  const meta = modeMeta[mode] || modeMeta.list;
  const filterNote = filterQuery ? `\n🔎 Filter pencarian: \`${safeText(filterQuery, 40)}\` (**${claims.length}** hasil)` : '';

  const embed = new EmbedBuilder()
    .setColor(meta.color)
    .setAuthor({ name: author.username, iconURL: author.displayAvatarURL() })
    .setTitle(meta.title)
    .setDescription(`${meta.intro}${filterNote}`)
    .setFooter({
      text: totalPages > 1
        ? `Halaman ${safePage}/${totalPages} • Total ${claims.length} waifu`
        : `Total ${claims.length} waifu`
    });

  const rows = [];
  if (options.length > 0) {
    rows.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('wfc_select')
          .setPlaceholder(meta.placeholder)
          .addOptions(options)
          .setDisabled(disabled)
      )
    );
  }

  const navButtons = [];
  if (totalPages > 1) {
    navButtons.push(
      new ButtonBuilder()
        .setCustomId('wfc_prev_page')
        .setEmoji('◀️')
        .setLabel('Prev')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled || safePage <= 1),
      new ButtonBuilder()
        .setCustomId('wfc_page_info')
        .setLabel(`${safePage}/${totalPages}`)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId('wfc_next_page')
        .setEmoji('▶️')
        .setLabel('Next')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled || safePage >= totalPages)
    );
  }
  navButtons.push(
    new ButtonBuilder()
      .setCustomId('wfc_close')
      .setEmoji('✖️')
      .setLabel('Tutup')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );
  rows.push(new ActionRowBuilder().addComponents(...navButtons));

  return { content: null, embeds: [embed], components: rows, safePage, totalPages };
}

function buildDetailPayload(author, claim, disabled = false) {
  const elig = getMarryEligibility(claim);
  const imgUrl = getClaimImageUrl(claim);

  const embed = new EmbedBuilder()
    .setColor(0xff69b4)
    .setAuthor({ name: `Koleksi • ${author.username}`, iconURL: author.displayAvatarURL() })
    .setTitle(`💖 ${safeText(claim.waifu?.nama, 200, 'Waifu')}`)
    .setDescription(getAnimeSubtitle(claim.waifu))
    .addFields(
      { name: '📅 Diklaim Pada', value: formatDateId(claim.claimDetails?.claimedAt), inline: true },
      { name: '🆔 ID Waifu', value: `\`${claim.waifu.waifuid}\``, inline: true },
      { name: '💍 Status Nikah', value: elig.fullText, inline: false }
    )
    .setFooter({ text: 'Pilih aksi di bawah atau kembali ke daftar koleksi.' });

  if (imgUrl) embed.setImage(imgUrl);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('wfc_ask_marry')
      .setLabel('Nikahi')
      .setEmoji('💍')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('wfc_ask_unclaim')
      .setLabel('Lepaskan')
      .setEmoji('💔')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('wfc_back_select')
      .setLabel('Kembali')
      .setEmoji('↩️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('wfc_close')
      .setLabel('Tutup')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );

  return { content: null, embeds: [embed], components: [row] };
}

function buildConfirmMarryPayload(author, claim, userData, disabled = false) {
  const elig = getMarryEligibility(claim);
  const imgUrl = getClaimImageUrl(claim);
  const money = userData ? toNonNegNum(userData.money) : null;
  const diamond = userData ? toNonNegNum(userData.diamond) : null;

  const balanceLines = [];
  if (money !== null) {
    const okMoney = money >= MARRY_MONEY_COST;
    const afterMoney = Math.max(0, money - MARRY_MONEY_COST);
    balanceLines.push(
      `${okMoney ? '✅' : '❌'} **Money:** \`Rp ${fmt(money)}\` → \`Rp ${fmt(afterMoney)}\` *(biaya Rp ${fmt(MARRY_MONEY_COST)})*`
    );
  } else {
    balanceLines.push(`💰 **Biaya Money:** Rp ${fmt(MARRY_MONEY_COST)}`);
  }

  if (diamond !== null) {
    const okDia = diamond >= MARRY_DIAMOND_COST;
    const afterDia = Math.max(0, diamond - MARRY_DIAMOND_COST);
    balanceLines.push(
      `${okDia ? '✅' : '❌'} **Diamond:** \`${fmt(diamond)}\` → \`${fmt(afterDia)}\` *(biaya ${MARRY_DIAMOND_COST})*`
    );
  } else {
    balanceLines.push(`💎 **Biaya Diamond:** ${MARRY_DIAMOND_COST}`);
  }

  const embed = new EmbedBuilder()
    .setColor(0xffd700)
    .setAuthor({ name: `Konfirmasi Pernikahan • ${author.username}`, iconURL: author.displayAvatarURL() })
    .setTitle(`💍 Nikahi ${safeText(claim.waifu?.nama, 200, 'Waifu')}?`)
    .setDescription(
      `${getAnimeSubtitle(claim.waifu)}\n` +
      `🆔 **ID Waifu:** \`${claim.waifu.waifuid}\`\n` +
      `📅 **Jadwal Nikah:** ${elig.fullText}\n\n` +
      balanceLines.join('\n')
    )
    .setFooter({ text: 'Saldo hanya dipotong jika pernikahan berhasil diproses server.' });

  if (imgUrl) embed.setThumbnail(imgUrl);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('wfc_confirm_marry')
      .setLabel('Ya, Nikahi!')
      .setEmoji('💍')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('wfc_back_prev')
      .setLabel('Kembali')
      .setEmoji('↩️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('wfc_close')
      .setLabel('Batal')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );

  return { content: null, embeds: [embed], components: [row] };
}

function buildConfirmUnclaimPayload(author, claim, disabled = false) {
  const imgUrl = getClaimImageUrl(claim);

  const embed = new EmbedBuilder()
    .setColor(0xe74c3c)
    .setAuthor({ name: `Konfirmasi Lepas Klaim • ${author.username}`, iconURL: author.displayAvatarURL() })
    .setTitle(`💔 Lepaskan ${safeText(claim.waifu?.nama, 200, 'Waifu')}?`)
    .setDescription(
      `${getAnimeSubtitle(claim.waifu)}\n` +
      `🆔 **ID Waifu:** \`${claim.waifu.waifuid}\`\n\n` +
      '⚠️ Waifu yang sudah dilepaskan akan dihapus dari koleksimu dan **tidak bisa dibatalkan**.'
    )
    .setFooter({ text: 'Pastikan kamu sudah yakin sebelum menekan Ya, Lepaskan.' });

  if (imgUrl) embed.setThumbnail(imgUrl);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('wfc_confirm_unclaim')
      .setLabel('Ya, Lepaskan')
      .setEmoji('💔')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('wfc_back_prev')
      .setLabel('Kembali')
      .setEmoji('↩️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('wfc_close')
      .setLabel('Batal')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );

  return { content: null, embeds: [embed], components: [row] };
}

function attachCollectionCollector(replyMsg, author, claims, initialState) {
  const state = {
    mode: initialState.mode,           // 'list' | 'marry' | 'unclaim'
    view: initialState.view,           // 'select' | 'detail' | 'confirm_marry' | 'confirm_unclaim'
    returnView: initialState.returnView || 'select',
    page: initialState.page || 1,
    totalPages: Math.max(1, Math.ceil(claims.length / SELECT_PAGE_SIZE)),
    selectedClaim: initialState.selectedClaim || null,
    userData: initialState.userData || null,
    filterQuery: initialState.filterQuery || '',
    busy: false,
    closed: false
  };

  const renderCurrent = (disabled = false) => {
    if (state.view === 'detail' && state.selectedClaim) {
      return buildDetailPayload(author, state.selectedClaim, disabled);
    }
    if (state.view === 'confirm_marry' && state.selectedClaim) {
      return buildConfirmMarryPayload(author, state.selectedClaim, state.userData, disabled);
    }
    if (state.view === 'confirm_unclaim' && state.selectedClaim) {
      return buildConfirmUnclaimPayload(author, state.selectedClaim, disabled);
    }
    const payload = buildSelectPayload(author, claims, state.mode, state.page, state.filterQuery, disabled);
    state.page = payload.safePage;
    state.totalPages = payload.totalPages;
    return { content: payload.content, embeds: payload.embeds, components: payload.components };
  };

  const collector = replyMsg.createMessageComponentCollector({
    idle: COLLECTOR_IDLE_MS,
    time: COLLECTOR_MAX_MS
  });

  collector.on('collect', async (i) => {
    if (i.user.id !== author.id) {
      return i.reply({ content: 'Panel waifu ini milik pemain lain!', flags: MessageFlags.Ephemeral }).catch(() => {});
    }
    if (state.busy || state.closed) {
      return i.reply({ content: '⏳ Masih memproses aksi sebelumnya.', flags: MessageFlags.Ephemeral }).catch(() => {});
    }

    state.busy = true;
    try {
      const cid = i.customId;

      if (cid === 'wfc_close') {
        state.closed = true;
        collector.stop('closed');
        await i.update({ components: renderCurrent(true).components });
        return;
      }

      if (cid === 'wfc_prev_page' && state.view === 'select') {
        if (state.page > 1) state.page--;
        await i.update(renderCurrent(false));
        return;
      }

      if (cid === 'wfc_next_page' && state.view === 'select') {
        if (state.page < state.totalPages) state.page++;
        await i.update(renderCurrent(false));
        return;
      }

      if (cid === 'wfc_select' && i.isStringSelectMenu()) {
        const chosenId = i.values[0];
        const found = claims.find((c) => String(c.waifu.waifuid) === String(chosenId));
        if (!found) {
          return i.reply({ content: '❌ Waifu tidak ditemukan di daftar.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        state.selectedClaim = found;

        if (state.mode === 'marry') {
          await i.deferUpdate();
          state.userData = await api.getUser(author.id, author.username).catch(() => null);
          state.returnView = 'select';
          state.view = 'confirm_marry';
          await replyMsg.edit(renderCurrent(false));
        } else if (state.mode === 'unclaim') {
          state.returnView = 'select';
          state.view = 'confirm_unclaim';
          await i.update(renderCurrent(false));
        } else {
          state.view = 'detail';
          await i.update(renderCurrent(false));
        }
        return;
      }

      if (cid === 'wfc_back_select') {
        state.view = 'select';
        await i.update(renderCurrent(false));
        return;
      }

      if (cid === 'wfc_back_prev') {
        state.view = state.returnView === 'detail' && state.selectedClaim ? 'detail' : 'select';
        await i.update(renderCurrent(false));
        return;
      }

      if (cid === 'wfc_ask_marry' && state.selectedClaim) {
        await i.deferUpdate();
        state.userData = await api.getUser(author.id, author.username).catch(() => null);
        state.returnView = 'detail';
        state.view = 'confirm_marry';
        await replyMsg.edit(renderCurrent(false));
        return;
      }

      if (cid === 'wfc_ask_unclaim' && state.selectedClaim) {
        state.returnView = 'detail';
        state.view = 'confirm_unclaim';
        await i.update(renderCurrent(false));
        return;
      }

      if (cid === 'wfc_confirm_marry' && state.selectedClaim) {
        if (!acquireLock(author.id)) {
          return i.reply({
            content: '⏳ Akunmu sedang memproses perintah lain, tunggu sebentar.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        await i.deferUpdate();
        try {
          const result = await executeMarry(author, state.selectedClaim.waifu.waifuid);
          closedCleanly();
          if (!result.ok) {
            await replyMsg.edit({ content: result.message, embeds: [], components: [] });
            return;
          }

          const imgUrl = getClaimImageUrl(state.selectedClaim);
          const successEmbed = new EmbedBuilder()
            .setColor(0xffd700)
            .setTitle(`🎉 Selamat! Kamu Menikahi ${safeText(state.selectedClaim.waifu.nama, 100)}`)
            .setDescription(
              `${result.message}\n\n` +
              `💰 **Money:** \`Rp ${fmt(result.moneyBefore)}\` → **\`Rp ${fmt(result.moneyAfter)}\`**\n` +
              `💎 **Diamond:** \`${fmt(result.diamondBefore)}\` → **\`${fmt(result.diamondAfter)}\`**`
            )
            .setFooter({ text: 'Lihat kartu pernikahanmu kapan saja dengan !waifu my' });
          if (imgUrl) successEmbed.setThumbnail(imgUrl);

          await replyMsg.edit({ content: null, embeds: [successEmbed], components: [] });
        } finally {
          releaseLock(author.id);
        }
        return;
      }

      if (cid === 'wfc_confirm_unclaim' && state.selectedClaim) {
        if (!acquireLock(author.id)) {
          return i.reply({
            content: '⏳ Akunmu sedang memproses perintah lain, tunggu sebentar.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        await i.deferUpdate();
        const waifuId = state.selectedClaim.waifu.waifuid;
        const waifuName = escapeName(state.selectedClaim.waifu.nama, 80);
        try {
          await deleteWaifuData('/unclaim', { userId: author.id, waifuid: waifuId });
          closedCleanly();
          await replyMsg.edit({
            content: `💔 Dengan berat hati, kamu telah melepaskan **${waifuName}**. Semoga dia menemukan kebahagiaan baru.`,
            embeds: [],
            components: []
          });
        } catch (err) {
          closedCleanly();
          await replyMsg.edit({
            content: `❌ Gagal melepaskan: ${err.message}`,
            embeds: [],
            components: []
          });
        } finally {
          releaseLock(author.id);
        }
      }
    } catch (err) {
      console.error('[WAIFU COLLECTION ERROR]', err?.message || err);
      const msg = `❌ Terjadi kesalahan: ${err?.message || 'Unknown error'}`;
      if (i.deferred || i.replied) await i.followUp({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
      else await i.reply({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
    } finally {
      state.busy = false;
    }

    function closedCleanly() {
      state.closed = true;
      collector.stop('done');
    }
  });

  collector.on('end', (_, reason) => {
    if (state.closed || reason === 'done' || reason === 'closed') return;
    state.closed = true;
    replyMsg.edit({ components: renderCurrent(true).components }).catch(() => {});
  });
}

// ==================== KONFIRMASI CERAI (REUSABLE) ====================
async function openUnmarryConfirm(replyMsg, author, marriageData) {
  const waifu = marriageData?.waifu;
  if (!waifu) {
    return replyMsg.edit({
      content: '💔 Kamu belum menikah.',
      embeds: [],
      components: [],
      files: []
    });
  }

  const waifuName = escapeName(waifu.nama, 80);
  const imgUrl = getMarriageImageUrl(marriageData);

  const confirmEmbed = new EmbedBuilder()
    .setColor(0xe74c3c)
    .setAuthor({ name: `Konfirmasi Perceraian • ${author.username}`, iconURL: author.displayAvatarURL() })
    .setTitle('❓ Yakin Ingin Bercerai?')
    .setDescription(
      `Apakah kamu benar-benar yakin ingin bercerai dengan **${waifuName}**?\n\n` +
      '⚠️ Tindakan ini tidak bisa dibatalkan.'
    );
  if (imgUrl) confirmEmbed.setThumbnail(imgUrl);

  const buildButtons = (disabled = false) => new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('wf_unmarry_confirm')
      .setLabel('Ya, Ceraikan')
      .setEmoji('💔')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('wf_unmarry_cancel')
      .setLabel('Batal')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );

  await replyMsg.edit({
    content: null,
    embeds: [confirmEmbed],
    components: [buildButtons(false)],
    files: []
  });

  let closed = false;
  let busy = false;
  const collector = replyMsg.createMessageComponentCollector({ time: CONFIRM_TIMEOUT_MS });

  collector.on('collect', async (i) => {
    if (!i.isButton()) return;
    if (i.user.id !== author.id) {
      return i.reply({ content: 'Tombol ini bukan untukmu!', flags: MessageFlags.Ephemeral }).catch(() => {});
    }
    if (busy || closed) return;

    busy = true;
    try {
      if (i.customId === 'wf_unmarry_cancel') {
        closed = true;
        collector.stop('cancel');
        await i.update({
          content: '👍 Perceraian dibatalkan.',
          embeds: [],
          components: []
        });
        return;
      }

      if (i.customId === 'wf_unmarry_confirm') {
        if (!acquireLock(author.id)) {
          return i.reply({
            content: '⏳ Akunmu sedang memproses perintah lain, tunggu sebentar.',
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }
        await i.deferUpdate();
        closed = true;
        collector.stop('done');
        try {
          const res = await deleteWaifuData('/unmarry', { userId: author.id });
          await replyMsg.edit({ content: `✅ ${res.message}`, embeds: [], components: [] });
        } catch (err) {
          await replyMsg.edit({ content: `❌ Gagal bercerai: ${err.message}`, embeds: [], components: [] });
        } finally {
          releaseLock(author.id);
        }
      }
    } finally {
      busy = false;
    }
  });

  collector.on('end', (_, reason) => {
    if (closed || reason !== 'time') return;
    closed = true;
    replyMsg.edit({
      content: '⌛ Waktu konfirmasi habis.',
      embeds: [],
      components: [buildButtons(true)]
    }).catch(() => {});
  });
}

// ==================== SUB-COMMAND HANDLERS ====================
async function runGacha(targetMsg, author) {
  const limit = waifuLimiter.checkLimit(author.id);
  if (!limit.isAllowed) {
    return targetMsg.edit({
      content: `❗ Jatah harianmu habis. Sisa: **${limit.remaining}/${waifuLimiter.MAX_USES}**`,
      embeds: [],
      components: []
    });
  }

  await targetMsg.edit({ content: '🎲 Meroll waifu acak...', embeds: [], components: [] });
  try {
    const waifuData = await getWaifuData('/random');
    const validImages = (Array.isArray(waifuData?.images) ? waifuData.images : []).filter(isValidHttpUrl);
    if (!waifuData?.character_details || validImages.length === 0) {
      return targetMsg.edit({
        content: '❌ Server mengembalikan data waifu tanpa gambar. Jatah harianmu **tidak terpotong**, silakan roll lagi.',
        embeds: [],
        components: []
      });
    }

    waifuLimiter.useLimit(author.id);
    await presentWaifu(targetMsg, author, waifuData, Math.max(0, limit.remaining - 1));
  } catch (e) {
    await targetMsg.edit({ content: `❌ Gagal meroll waifu: ${e.message}`, embeds: [], components: [] });
  }
}

async function handleGacha(message) {
  const limit = waifuLimiter.checkLimit(message.author.id);
  if (!limit.isAllowed) {
    return message.reply(`❗ Jatah harianmu habis. Sisa: **${limit.remaining}/${waifuLimiter.MAX_USES}**`);
  }
  const processingMsg = await message.reply('🎲 Meroll waifu acak...');
  await runGacha(processingMsg, message.author);
}

async function handleSearch(message, args) {
  const userId = message.author.id;
  const name = args.join(' ').trim();
  if (!name) {
    return message.reply('Masukkan nama waifu. Contoh: `!waifu search Minato Aqua`');
  }

  const limit = waifuLimiter.checkLimit(userId);
  if (!limit.isAllowed) {
    return message.reply(`❗ Jatah harianmu habis. Sisa: **${limit.remaining}/${waifuLimiter.MAX_USES}**`);
  }

  const processingMsg = await message.reply(`🔍 Mencari waifu bernama **${safeText(name, 80)}**...`);
  try {
    const res = await waifuApi.get(`${API_BASE}/search`, { params: { nama: name } });
    if (!res.data?.status) {
      throw new Error(res.data?.message || 'API tidak memberikan respons yang valid.');
    }

    const waifuData = {
      character_details: res.data.character_details,
      images: res.data.images
    };
    const validImages = (Array.isArray(waifuData.images) ? waifuData.images : []).filter(isValidHttpUrl);
    if (!waifuData.character_details || validImages.length === 0) {
      return processingMsg.edit(
        '❌ Karakter ditemukan tanpa gambar yang valid. Jatah harianmu **tidak terpotong**.'
      );
    }

    waifuLimiter.useLimit(userId);
    await presentWaifu(processingMsg, message.author, waifuData, Math.max(0, limit.remaining - 1));
  } catch (e) {
    await processingMsg.edit(`❌ Gagal mencari waifu: ${extractApiError(e, 'Terjadi kesalahan tidak diketahui.')}`);
  }
}

async function runCollection(targetMsg, author, mode, filterQuery = '') {
  try {
    const rawClaims = await getWaifuData('/myclaim', { userId: author.id });
    const allClaims = normalizeClaims(rawClaims);

    if (allClaims.length === 0) {
      const emptyMsg = mode === 'marry'
        ? '❌ Kamu harus meng-klaim waifu terlebih dahulu sebelum menikah. Coba `!waifu roll`!'
        : mode === 'unclaim'
          ? '❌ Kamu tidak punya waifu untuk dilepaskan.'
          : '😢 Kamu belum memiliki waifu yang di-klaim. Gunakan `!waifu roll`!';
      return targetMsg.edit({ content: emptyMsg, embeds: [], components: [] });
    }

    const matched = filterQuery ? filterClaimsByQuery(allClaims, filterQuery) : allClaims;
    if (matched.length === 0) {
      return targetMsg.edit({
        content: `❌ Tidak ada waifu di koleksimu yang cocok dengan \`${safeText(filterQuery, 40)}\`. Cek semua dengan \`!waifu list\`.`,
        embeds: [],
        components: []
      });
    }

    // Jika filter !waifu marry/unclaim <nama> tepat 1 hasil, langsung lompat ke kartu konfirmasi
    if (filterQuery && matched.length === 1 && (mode === 'marry' || mode === 'unclaim')) {
      const selected = matched[0];
      const userData = mode === 'marry'
        ? await api.getUser(author.id, author.username).catch(() => null)
        : null;
      const view = mode === 'marry' ? 'confirm_marry' : 'confirm_unclaim';
      const initialPayload = view === 'confirm_marry'
        ? buildConfirmMarryPayload(author, selected, userData, false)
        : buildConfirmUnclaimPayload(author, selected, false);

      await targetMsg.edit(initialPayload);
      attachCollectionCollector(targetMsg, author, allClaims, {
        mode,
        view,
        returnView: 'select',
        page: 1,
        selectedClaim: selected,
        userData,
        filterQuery: ''
      });
      return;
    }

    const initialPayload = buildSelectPayload(author, matched, mode, 1, filterQuery, false);
    await targetMsg.edit({
      content: initialPayload.content,
      embeds: initialPayload.embeds,
      components: initialPayload.components
    });
    attachCollectionCollector(targetMsg, author, matched, {
      mode,
      view: 'select',
      page: initialPayload.safePage,
      filterQuery
    });
  } catch (e) {
    await targetMsg.edit({ content: `❌ Gagal mengambil daftar klaim: ${e.message}`, embeds: [], components: [] });
  }
}

async function handleMyWaifu(targetMsg, author) {
  try {
    const marriage = await getWaifuData('/mymarriage', { userId: author.id });
    const waifu = marriage?.waifu;
    if (!waifu) throw new Error('Belum menikah');

    const marriedDateObj = new Date(marriage.marriageDate);
    const hasValidDate = !Number.isNaN(marriedDateObj.getTime());
    const marriedAt = formatDateId(marriage.marriageDate);
    const daysTogether = hasValidDate
      ? Math.max(0, Math.floor((Date.now() - marriedDateObj.getTime()) / 86400000))
      : null;

    const embed = new EmbedBuilder()
      .setColor(0xffd700)
      .setTitle('💍 Waifu yang Telah Dinikahi')
      .setAuthor({ name: author.username, iconURL: author.displayAvatarURL() })
      .setDescription(getAnimeSubtitle(waifu))
      .addFields({ name: '📅 Dinikahi Pada', value: marriedAt, inline: true })
      .setFooter({ text: `ID Waifu: ${waifu.waifuid}` });

    if (daysTogether !== null) {
      embed.addFields({ name: '💕 Bersama', value: `${fmt(daysTogether)} hari`, inline: true });
    }

    const imgUrl = getMarriageImageUrl(marriage);
    const userAvatar = author.displayAvatarURL({ extension: 'png', size: 256 });
    const marriedImageBuffer = imgUrl ? await createMarriedImage(userAvatar, imgUrl) : null;

    const buildButtons = (disabled = false) => new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('wf_my_list')
        .setLabel('Lihat Koleksi')
        .setEmoji('💖')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId('wf_my_unmarry')
        .setLabel('Ceraikan')
        .setEmoji('💔')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId('wf_my_close')
        .setLabel('Tutup')
        .setEmoji('✖️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    );

    const editPayload = { content: null, embeds: [embed], components: [buildButtons(false)] };
    if (marriedImageBuffer) {
      const attachment = new AttachmentBuilder(marriedImageBuffer, { name: 'waifu-married.png' });
      embed.setImage('attachment://waifu-married.png');
      editPayload.files = [attachment];
    } else if (imgUrl) {
      embed.setImage(imgUrl);
    }

    await targetMsg.edit(editPayload);

    let closed = false;
    const collector = targetMsg.createMessageComponentCollector({ idle: COLLECTOR_IDLE_MS, time: COLLECTOR_MAX_MS });

    collector.on('collect', async (i) => {
      if (!i.isButton()) return;
      if (i.user.id !== author.id) {
        return i.reply({ content: 'Tombol ini bukan untukmu!', flags: MessageFlags.Ephemeral }).catch(() => {});
      }
      if (closed) return;

      if (i.customId === 'wf_my_close') {
        closed = true;
        collector.stop('closed');
        await i.update({ components: [buildButtons(true)] });
        return;
      }

      if (i.customId === 'wf_my_list') {
        closed = true;
        collector.stop('switch');
        await i.deferUpdate();
        await targetMsg.edit({ content: '💖 Mengambil daftar klaim...', embeds: [], components: [], files: [] });
        await runCollection(targetMsg, author, 'list');
        return;
      }

      if (i.customId === 'wf_my_unmarry') {
        closed = true;
        collector.stop('switch');
        await i.deferUpdate();
        await openUnmarryConfirm(targetMsg, author, marriage);
      }
    });

    collector.on('end', (_, reason) => {
      if (closed || reason === 'closed' || reason === 'switch') return;
      closed = true;
      targetMsg.edit({ components: [buildButtons(true)] }).catch(() => {});
    });
  } catch {
    await targetMsg.edit({
      content: '💔 Kamu belum menikah. Gunakan `!waifu marry` untuk menikahi salah satu waifumu yang sudah di-klaim!',
      embeds: [],
      components: []
    });
  }
}

async function runRank(targetMsg) {
  try {
    const ranks = await getWaifuData('/ranking');
    if (!Array.isArray(ranks) || ranks.length === 0) {
      return targetMsg.edit({ content: 'Papan peringkat waifu saat ini masih kosong.', embeds: [], components: [] });
    }

    const medals = ['🥇', '🥈', '🥉'];
    const rankList = ranks.slice(0, 10).map((w, i) => {
      const prefix = medals[i] || `**${i + 1}.**`;
      const count = Array.isArray(w?.claimedBy) ? w.claimedBy.length : 0;
      return `${prefix} **${escapeName(w?.nama, 60)}** — Diklaim oleh **${fmt(count)}** orang`;
    }).join('\n');

    const embed = new EmbedBuilder()
      .setColor(0xffd700)
      .setTitle('🏆 Top 10 Waifu Terpopuler')
      .setDescription(rankList)
      .setFooter({ text: 'Gunakan !waifu roll untuk mulai mengoleksi!' });

    await targetMsg.edit({ content: null, embeds: [embed], components: [] });
  } catch (e) {
    await targetMsg.edit({ content: `❌ Gagal mengambil ranking: ${e.message}`, embeds: [], components: [] });
  }
}

async function handleDashboard(message, unknownSub = null) {
  const author = message.author;
  const userId = author.id;
  const limit = waifuLimiter.checkLimit(userId);

  message.channel?.sendTyping?.().catch(() => {});

  const [userRes, claimsRes, marryRes] = await Promise.allSettled([
    api.getUser(userId, author.username),
    getWaifuData('/myclaim', { userId }),
    getWaifuData('/mymarriage', { userId })
  ]);

  const userData = userRes.status === 'fulfilled' ? userRes.value : null;
  const claimsCount = claimsRes.status === 'fulfilled' ? normalizeClaims(claimsRes.value).length : null;
  const marriageName = marryRes.status === 'fulfilled' && marryRes.value?.waifu?.nama
    ? escapeName(marryRes.value.waifu.nama, 40)
    : null;

  const statusLines = [`🎲 **Jatah Harian:** \`${limit.remaining}/${waifuLimiter.MAX_USES}\``];
  if (claimsCount !== null) statusLines.push(`💖 **Koleksi:** \`${fmt(claimsCount)}\` waifu`);
  statusLines.push(`💍 **Status:** ${marriageName ? `Menikah dengan **${marriageName}**` : 'Belum menikah'}`);
  if (userData) {
    statusLines.push(`💰 **Saldo:** \`Rp ${fmt(toNonNegNum(userData.money))}\` • 💎 \`${fmt(toNonNegNum(userData.diamond))}\` Diamond`);
  }

  const note = unknownSub ? `⚠️ Sub-perintah \`${safeText(unknownSub, 24)}\` tidak dikenali.\n\n` : '';

  const helpEmbed = new EmbedBuilder()
    .setColor(0xffc0cb)
    .setAuthor({ name: `Menu Waifu • ${author.username}`, iconURL: author.displayAvatarURL() })
    .setTitle('💖 Bantuan Perintah Waifu')
    .setDescription(`${note}${statusLines.join('\n')}`)
    .addFields(
      { name: '`!waifu roll`', value: 'Mencari waifu acak.', inline: true },
      { name: '`!waifu search <nama>`', value: 'Mencari waifu spesifik.', inline: true },
      { name: '`!waifu my`', value: 'Lihat waifu yang dinikahi.', inline: true },
      { name: '`!waifu list`', value: 'Lihat & kelola daftar klaim.', inline: true },
      { name: '`!waifu marry [nama]`', value: `Nikahi klaim (Rp ${fmt(MARRY_MONEY_COST)} + ${MARRY_DIAMOND_COST} 💎).`, inline: true },
      { name: '`!waifu unclaim [nama]`', value: 'Lepaskan salah satu klaim.', inline: true },
      { name: '`!waifu unmarry`', value: 'Ceraikan waifu saat ini.', inline: true },
      { name: '`!waifu rank`', value: 'Top 10 waifu terpopuler.', inline: true },
      { name: '`!claim`', value: 'Claim waifu Virtunix langsung.', inline: true }
    )
    .setFooter({ text: `Biaya klaim: Rp ${fmt(CLAIM_COST)} • Biaya nikah: Rp ${fmt(MARRY_MONEY_COST)} + ${MARRY_DIAMOND_COST} Diamond` });

  const buildButtons = (disabled = false) => new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('wf_hub_roll')
      .setLabel('Roll')
      .setEmoji('🎲')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled || !limit.isAllowed),
    new ButtonBuilder()
      .setCustomId('wf_hub_list')
      .setLabel('Koleksi')
      .setEmoji('💖')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('wf_hub_my')
      .setLabel('Istriku')
      .setEmoji('💍')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('wf_hub_rank')
      .setLabel('Ranking')
      .setEmoji('🏆')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('wf_hub_close')
      .setEmoji('✖️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );

  const replyMsg = await message.reply({ embeds: [helpEmbed], components: [buildButtons(false)] });

  let closed = false;
  const collector = replyMsg.createMessageComponentCollector({ idle: COLLECTOR_IDLE_MS, time: COLLECTOR_MAX_MS });

  collector.on('collect', async (i) => {
    if (!i.isButton()) return;
    if (i.user.id !== userId) {
      return i.reply({ content: 'Menu ini milik pemain lain! Ketik `!waifu` untuk membuka milikmu.', flags: MessageFlags.Ephemeral }).catch(() => {});
    }
    if (closed) return;

    if (i.customId === 'wf_hub_close') {
      closed = true;
      collector.stop('closed');
      await i.update({ components: [buildButtons(true)] });
      return;
    }

    closed = true;
    collector.stop('switch');
    await i.deferUpdate();

    if (i.customId === 'wf_hub_roll') {
      await runGacha(replyMsg, author);
    } else if (i.customId === 'wf_hub_list') {
      await replyMsg.edit({ content: '💖 Mengambil daftar klaim...', embeds: [], components: [] });
      await runCollection(replyMsg, author, 'list');
    } else if (i.customId === 'wf_hub_my') {
      await replyMsg.edit({ content: '💍 Memeriksa status pernikahanmu...', embeds: [], components: [] });
      await handleMyWaifu(replyMsg, author);
    } else if (i.customId === 'wf_hub_rank') {
      await replyMsg.edit({ content: '🏆 Mengambil papan peringkat...', embeds: [], components: [] });
      await runRank(replyMsg);
    }
  });

  collector.on('end', (_, reason) => {
    if (closed || reason === 'closed' || reason === 'switch') return;
    closed = true;
    replyMsg.edit({ components: [buildButtons(true)] }).catch(() => {});
  });
}

export default {
  prefix: 'waifu',
  category: 'fun',
  aliases: ['w'],

  async execute(message, args, client) {
    const subCommand = args[0]?.toLowerCase();
    const restArgs = args.slice(1);
    const filterQuery = restArgs.join(' ').trim();

    switch (subCommand) {
      case 'search':
        return handleSearch(message, restArgs);
      case 'roll':
      case 'gacha':
        return handleGacha(message);
      case 'my': {
        const processingMsg = await message.reply('💍 Memeriksa status pernikahanmu...');
        return handleMyWaifu(processingMsg, message.author);
      }
      case 'list':
      case 'koleksi': {
        const processingMsg = await message.reply('💖 Mengambil daftar waifu yang kamu klaim...');
        return runCollection(processingMsg, message.author, 'list', filterQuery);
      }
      case 'unclaim': {
        const processingMsg = await message.reply('🔍 Mengambil daftar klaim-mu...');
        return runCollection(processingMsg, message.author, 'unclaim', filterQuery);
      }
      case 'marry':
      case 'nikah': {
        const processingMsg = await message.reply('🔍 Mengambil daftar klaim-mu...');
        return runCollection(processingMsg, message.author, 'marry', filterQuery);
      }
      case 'unmarry':
      case 'cerai': {
        const processingMsg = await message.reply('💔 Memeriksa status pernikahanmu...');
        try {
          const marriage = await getWaifuData('/mymarriage', { userId: message.author.id });
          return await openUnmarryConfirm(processingMsg, message.author, marriage);
        } catch (e) {
          return processingMsg.edit(`❌ Gagal: ${e.message}`);
        }
      }
      case 'rank':
      case 'top': {
        const processingMsg = await message.reply('🏆 Mengambil papan peringkat...');
        return runRank(processingMsg);
      }
      case undefined:
      case 'help':
      case 'bantuan':
        return handleDashboard(message, null);
      default:
        return handleDashboard(message, subCommand);
    }
  }
};