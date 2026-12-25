import {
  EmbedBuilder,
  AttachmentBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags,
  PermissionsBitField
} from 'discord.js';
import config from '../../config.js';

const DEFAULT_WIDTH = 800; // Rentang API: 50–2000 (API default: 200)
const MIN_WIDTH = 50;
const MAX_WIDTH = 2000;
const WIDTH_PRESETS = [200, 400, 800, 1200, 1600, 2000];
const ECL_ORDER = ['M', 'Q', 'H', 'L'];
const MIN_BLUR = 0;
const MAX_BLUR = 20;
const MAX_BG_SIZE = 5 * 1024 * 1024; // Maks. 5 MB
const REQUEST_TIMEOUT = 30000;
const DOWNLOAD_TIMEOUT = 15000;
const COLLECTOR_TIMEOUT = 2 * 60 * 1000;

const ALLOWED_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp'
};

function normalizeMime(mime) {
  const clean = String(mime || '').toLowerCase().split(';')[0].trim();
  if (clean === 'image/jpg') return 'image/jpeg';
  return clean;
}

function detectImageMime(buffer) {
  if (!buffer || buffer.length < 12) return '';
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'image/png';
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.toString('latin1', 0, 4) === 'RIFF' &&
    buffer.toString('latin1', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return '';
}

function normalizeHex(raw) {
  const clean = String(raw || '').trim().replace(/^#/, '').toUpperCase();
  if (/^[0-9A-F]{3}$/.test(clean)) {
    return clean.split('').map(c => c + c).join('');
  }
  if (/^[0-9A-F]{6}$/.test(clean) || /^[0-9A-F]{8}$/.test(clean)) {
    return clean;
  }
  return null;
}

function parseIntInRange(raw, min, max, label) {
  if (!/^-?\d+(\.\d+)?$/.test(String(raw || '').trim())) {
    return { error: `Nilai **${label}** harus berupa angka (${min}–${max}).` };
  }
  const num = Math.round(Number(raw));
  if (!Number.isFinite(num) || num < min || num > max) {
    return { error: `Nilai **${label}** harus berada di rentang **${min}–${max}**.` };
  }
  return { value: num };
}

function parseQrArgs(args) {
  if (!args.length) return { help: true };

  if (args.length === 1 && /^(help|-h|--help)$/i.test(args[0])) {
    return { help: true };
  }

  let width = DEFAULT_WIDTH;
  let ecl = null;
  let blur = null;
  let colorDark = null;
  let colorLight = null;
  let usedFlags = false;

  const textTokens = [];
  const flagMap = {
    '--width': 'width',
    '--w': 'width',
    '--ecl': 'ecl',
    '--e': 'ecl',
    '--blur': 'blur',
    '--b': 'blur',
    '--dark': 'dark',
    '--colordark': 'dark',
    '--d': 'dark',
    '--light': 'light',
    '--colorlight': 'light',
    '--l': 'light'
  };

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    const eqIdx = token.indexOf('=');
    const rawKey = (eqIdx !== -1 ? token.slice(0, eqIdx) : token).toLowerCase();
    const mapped = flagMap[rawKey];

    if (!mapped) {
      textTokens.push(token);
      continue;
    }

    usedFlags = true;
    let value;
    if (eqIdx !== -1) {
      value = token.slice(eqIdx + 1);
    } else {
      if (i + 1 >= args.length) {
        return { error: `Flag \`${rawKey}\` membutuhkan nilai.` };
      }
      value = args[++i];
    }

    if (mapped === 'width') {
      const parsed = parseIntInRange(value, MIN_WIDTH, MAX_WIDTH, 'width');
      if (parsed.error) return parsed;
      width = parsed.value;
    } else if (mapped === 'blur') {
      const parsed = parseIntInRange(value, MIN_BLUR, MAX_BLUR, 'blur');
      if (parsed.error) return parsed;
      blur = parsed.value;
    } else if (mapped === 'ecl') {
      if (!/^[lmqh]$/i.test(value)) {
        return { error: 'Nilai **ecl** harus salah satu dari: `L`, `M`, `Q`, atau `H`.' };
      }
      ecl = value.toUpperCase();
    } else if (mapped === 'dark') {
      const hex = normalizeHex(value);
      if (!hex) {
        return { error: 'Format **colorDark** harus hex 6/8 digit (contoh: `000000` atau `#1E293B`).' };
      }
      colorDark = hex;
    } else if (mapped === 'light') {
      const hex = normalizeHex(value);
      if (!hex) {
        return { error: 'Format **colorLight** harus hex 6/8 digit (contoh: `FFFFFF` atau `FFFFFF80`).' };
      }
      colorLight = hex;
    }
  }

  let remaining = textTokens.join(' ').trim();
  if (!remaining) {
    return { error: 'Masukkan teks atau URL yang ingin dijadikan QR code!' };
  }

  // Tetap dukung format singkat pakai pipe: <url> | [ecl] | [blur]
  if (!usedFlags && remaining.includes('|')) {
    const parts = remaining.split('|').map(s => s.trim());
    remaining = parts[0] || '';
    const part1 = parts[1] || '';
    const part2 = parts[2] || '';

    if (!remaining) {
      return { error: 'Masukkan teks atau URL sebelum tanda `|`!' };
    }

    if (part1) {
      if (/^[lmqh]$/i.test(part1)) {
        ecl = part1.toUpperCase();
      } else if (!part2 && /^-?\d+(\.\d+)?$/.test(part1)) {
        const parsed = parseIntInRange(part1, MIN_BLUR, MAX_BLUR, 'blur');
        if (parsed.error) return parsed;
        blur = parsed.value;
      } else {
        return { error: 'Nilai **ecl** tidak valid. Gunakan `L`, `M`, `Q`, atau `H`.' };
      }
    }

    if (part2) {
      const parsed = parseIntInRange(part2, MIN_BLUR, MAX_BLUR, 'blur');
      if (parsed.error) return parsed;
      blur = parsed.value;
    }
  }

  if (remaining.length > 2048) {
    return { error: 'Teks atau URL maksimal **2048** karakter.' };
  }

  return {
    targetUrl: remaining,
    width,
    ecl,
    blur,
    colorDark,
    colorLight
  };
}

function isImageAttachment(attachment) {
  if (!attachment) return false;
  const mime = normalizeMime(attachment.contentType);
  if (ALLOWED_MIMES.has(mime)) return true;
  return /\.(png|jpe?g|webp)(\?.*)?$/i.test(String(attachment.name || attachment.url || ''));
}

function findBackgroundCandidate(msg, label) {
  if (!msg) return null;

  const attachment = msg.attachments?.find(isImageAttachment);
  if (attachment) {
    return {
      url: attachment.url,
      size: Number(attachment.size || 0),
      mime: normalizeMime(attachment.contentType),
      label
    };
  }

  const embedImg = msg.embeds?.find(e => e.image?.url || e.thumbnail?.url);
  if (embedImg) {
    const imgObj = embedImg.image || embedImg.thumbnail;
    return {
      url: imgObj.proxyURL || imgObj.url,
      size: 0,
      mime: '',
      label: `${label} (embed)`
    };
  }

  return null;
}

async function resolveBackground(message) {
  let candidate = findBackgroundCandidate(message, 'lampiran');

  if (!candidate && message.reference?.messageId) {
    const replied = await message.fetchReference().catch(() => null);
    candidate = findBackgroundCandidate(replied, 'reply');
  }

  if (!candidate) return null;

  if (candidate.size > MAX_BG_SIZE) {
    throw new Error('Ukuran gambar background melebihi batas maksimal **5 MB**.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT);

  try {
    const res = await fetch(candidate.url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Gagal mengunduh gambar background (HTTP ${res.status}).`);
    }

    const contentLength = Number(res.headers.get('content-length') || 0);
    if (contentLength > MAX_BG_SIZE) {
      throw new Error('Ukuran gambar background melebihi batas maksimal **5 MB**.');
    }

    const buffer = Buffer.from(await res.arrayBuffer());
    if (!buffer.length) {
      throw new Error('Gambar background kosong.');
    }
    if (buffer.length > MAX_BG_SIZE) {
      throw new Error('Ukuran gambar background melebihi batas maksimal **5 MB**.');
    }

    const detectedMime = detectImageMime(buffer);
    const headerMime = normalizeMime(res.headers.get('content-type'));
    const finalMime = ALLOWED_MIMES.has(detectedMime)
      ? detectedMime
      : (ALLOWED_MIMES.has(headerMime) ? headerMime : (ALLOWED_MIMES.has(candidate.mime) ? candidate.mime : ''));

    if (!finalMime) {
      throw new Error('Format gambar background harus **PNG**, **JPG**, atau **WebP**.');
    }

    return { buffer, mime: finalMime, label: candidate.label };
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Waktu unduh gambar background habis (timeout).');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchQrBuffer(state, bgInfo) {
  const baseUrl = String(config.api?.baseUrl || '').replace(/\/+$/, '');
  const apiKey = String(config.api?.apiKey || '').trim();

  if (!baseUrl) throw new Error('`config.api.baseUrl` belum diatur.');
  if (!apiKey) throw new Error('`config.api.apiKey` belum diatur.');

  const params = new URLSearchParams();
  params.set('url', state.targetUrl);
  params.set('apikey', apiKey);
  params.set('width', String(state.width));

  if (state.ecl) params.set('ecl', state.ecl);
  if (state.colorDark) params.set('colorDark', state.colorDark);
  if (state.colorLight) params.set('colorLight', state.colorLight);
  if (bgInfo && state.blur !== null) params.set('blur', String(state.blur));

  const endpoint = `${baseUrl}/tools/qrcode?${params.toString()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

  try {
    const options = {
      method: 'POST',
      signal: controller.signal
    };

    if (bgInfo) {
      const formData = new FormData();
      const ext = MIME_EXT[bgInfo.mime] || 'png';
      formData.append(
        'background',
        new Blob([bgInfo.buffer], { type: bgInfo.mime }),
        `background.${ext}`
      );
      options.body = formData;
    }

    const res = await fetch(endpoint, options);
    const contentType = normalizeMime(res.headers.get('content-type'));

    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      const rawErr = await res.text().catch(() => '');
      if (rawErr) {
        try {
          const parsed = JSON.parse(rawErr);
          detail = parsed.message || parsed.error || detail;
        } catch {
          if (rawErr.length <= 200) detail = rawErr;
        }
      }

      if (res.status === 401 || res.status === 403) {
        throw new Error(`Akses API ditolak (${res.status}). Periksa API key.`);
      }
      if (res.status === 413) {
        throw new Error('Ukuran gambar background melebihi batas server (maks. 5 MB).');
      }
      if (res.status === 429) {
        throw new Error('Terlalu banyak permintaan ke API, coba beberapa saat lagi.');
      }
      throw new Error(detail);
    }

    if (contentType === 'application/json') {
      const parsed = await res.json().catch(() => ({}));
      throw new Error(parsed.message || parsed.error || 'Respons API bukan gambar.');
    }

    const buffer = Buffer.from(await res.arrayBuffer());
    if (!buffer.length) throw new Error('API mengembalikan gambar kosong.');

    return {
      buffer,
      mimetype: contentType.startsWith('image/') ? contentType : 'image/png'
    };
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Permintaan ke API QR timeout.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function getNextEcl(currentEcl) {
  const effective = currentEcl || 'M';
  const idx = ECL_ORDER.indexOf(effective);
  return ECL_ORDER[(idx + 1) % ECL_ORDER.length];
}

function stepWidth(currentWidth, direction) {
  if (direction > 0) {
    return WIDTH_PRESETS.find(w => w > currentWidth) || MAX_WIDTH;
  }
  const smaller = WIDTH_PRESETS.filter(w => w < currentWidth);
  return smaller.length ? smaller[smaller.length - 1] : WIDTH_PRESETS[0];
}

function buildUsageEmbed(invoked) {
  return new EmbedBuilder()
    .setColor(0x3498DB)
    .setTitle('📖 Panduan QR Code Maker')
    .setDescription(
      `Buat QR code kustom — lampirkan atau **reply gambar** (PNG/JPG/WebP, maks. 5 MB) untuk menambahkan background.`
    )
    .addFields(
      {
        name: 'Format Cepat (Pipe)',
        value:
          `\`${invoked} <url/teks> | [ecl] | [blur]\`\n` +
          `└ Skip ECL cukup ketik \`${invoked} <url> | 6\``
      },
      {
        name: 'Format Lengkap (Flags)',
        value:
          `• \`--width\` / \`--w\` : Ukuran \`50–2000\` (default bot: \`800\`)\n` +
          `• \`--ecl\` / \`--e\` : \`L\` (~7%), \`M\` (~15%, default), \`Q\` (~25%), \`H\` (~30%)\n` +
          `• \`--blur\` / \`--b\` : Blur background \`0–20\` (default: \`0\`)\n` +
          `• \`--dark\` / \`--d\` : Warna modul hex (contoh: \`000000\` / \`#1E293B\`)\n` +
          `• \`--light\` / \`--l\` : Warna latar hex 6/8 digit (contoh: \`FFFFFF80\` untuk tint putih saat pakai background)`
      },
      {
        name: 'Contoh Penggunaan',
        value:
          `• **Biasa:** \`${invoked} https://aniqu.site\`\n` +
          `• **Dengan ECL:** \`${invoked} https://aniqu.site | H\`\n` +
          `• **Background + Blur:** *(reply/upload gambar)* \`${invoked} https://aniqu.site | H | 6\`\n` +
          `• **Full Kustom:** *(reply/upload gambar)* \`${invoked} https://aniqu.site --w 1000 --ecl H --blur 5 --dark 0F172A --light FFFFFF80\``
      }
    )
    .setFooter({ text: 'Tip: Gunakan ECL H + tombol Tint Putih agar QR berbackground tetap mudah di-scan.' });
}

function buildQrEmbed(state, message, bgInfo, fileName, controlsActive, blurIgnored) {
  const safeText = state.targetUrl.replace(/```/g, '`\u200b`\u200b`');
  const displayText = safeText.length > 1000 ? `${safeText.slice(0, 1000)}...` : safeText;
  const embedColor = state.colorDark
    ? parseInt(state.colorDark.slice(0, 6), 16)
    : 0x2ECC71;

  const effectiveEcl = state.ecl ? state.ecl : 'M (default)';
  const fields = [
    { name: 'Ukuran', value: `\`${state.width}px\``, inline: true },
    { name: 'ECL', value: `\`${effectiveEcl}\``, inline: true },
    { name: 'Background', value: bgInfo ? `Ya (${bgInfo.label})` : 'Tidak', inline: true }
  ];

  if (bgInfo) {
    fields.push({ name: 'Blur', value: `\`${state.blur ?? 0}\``, inline: true });
  }
  fields.push({
    name: 'Warna Gelap',
    value: `\`#${state.colorDark || '000000'}\``,
    inline: true
  });
  fields.push({
    name: 'Warna Terang',
    value: state.colorLight
      ? `\`#${state.colorLight}\``
      : (bgInfo ? '`transparan`' : '`#FFFFFF`'),
    inline: true
  });

  const notes = [];
  if (blurIgnored) {
    notes.push('Parameter `blur` diabaikan karena tidak ada gambar background.');
  }
  if (bgInfo && (!state.ecl || state.ecl === 'L' || state.ecl === 'M')) {
    notes.push('Background aktif — disarankan pakai **ECL H** / **Tint Putih** jika QR sulit di-scan.');
  }
  if (notes.length) {
    fields.push({ name: 'Catatan', value: notes.map(n => `• ${n}`).join('\n'), inline: false });
  }

  return new EmbedBuilder()
    .setColor(embedColor)
    .setTitle('✅ QR Code Berhasil Dibuat')
    .setDescription(`\`\`\`\n${displayText}\n\`\`\``)
    .addFields(fields)
    .setImage(`attachment://${fileName}`)
    .setTimestamp()
    .setFooter({
      text: controlsActive
        ? `Diminta oleh ${message.author.username} • Kontrol aktif 2 menit`
        : `Diminta oleh ${message.author.username}`
    });
}

function buildControls(state, hasBg, disabled = false) {
  const row = new ActionRowBuilder();
  const nextEcl = getNextEcl(state.ecl);

  if (hasBg) {
    const currentBlur = state.blur ?? 0;
    const isTinted = state.colorLight === 'FFFFFF80';

    row.addComponents(
      new ButtonBuilder()
        .setCustomId('qr_blur_down')
        .setLabel('Blur -2')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled || currentBlur <= MIN_BLUR),
      new ButtonBuilder()
        .setCustomId('qr_blur_up')
        .setLabel('Blur +2')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled || currentBlur >= MAX_BLUR),
      new ButtonBuilder()
        .setCustomId('qr_tint')
        .setLabel(isTinted ? 'Transparan' : 'Tint Putih')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId('qr_ecl')
        .setLabel(`ECL → ${nextEcl}`)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId('qr_delete')
        .setLabel('Hapus')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(disabled)
    );
  } else {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('qr_size_down')
        .setLabel('Size -')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled || state.width <= WIDTH_PRESETS[0]),
      new ButtonBuilder()
        .setCustomId('qr_size_up')
        .setLabel('Size +')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled || state.width >= WIDTH_PRESETS[WIDTH_PRESETS.length - 1]),
      new ButtonBuilder()
        .setCustomId('qr_ecl')
        .setLabel(`ECL → ${nextEcl}`)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId('qr_delete')
        .setLabel('Hapus')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(disabled)
    );
  }

  return row;
}

export default {
  prefix: 'qrcode',
  category: 'tools',
  aliases: ['qr'],

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const invoked = message.content.trim().split(/\s+/)[0] || '!qrcode';
    const parsed = parseQrArgs(args);

    if (parsed.help) {
      return message.reply({ embeds: [buildUsageEmbed(invoked)] });
    }
    if (parsed.error) {
      return message.reply({
        content: `⚠️ ${parsed.error}`,
        embeds: [buildUsageEmbed(invoked)]
      });
    }

    const processingMsg = await message.reply('⏳ Sedang membuat QR Code, mohon tunggu...');

    let bgInfo = null;
    try {
      bgInfo = await resolveBackground(message);
    } catch (err) {
      return processingMsg.edit(`⚠️ ${err.message}`);
    }

    const blurIgnored = !bgInfo && parsed.blur !== null;
    let state = {
      targetUrl: parsed.targetUrl,
      width: parsed.width,
      ecl: parsed.ecl,
      blur: bgInfo ? (parsed.blur ?? 0) : null,
      colorDark: parsed.colorDark,
      colorLight: parsed.colorLight
    };
    const originalLight = parsed.colorLight === 'FFFFFF80' ? null : parsed.colorLight;

    let lastFileName = 'qrcode.png';
    let lastEmbed = null;

    try {
      const result = await fetchQrBuffer(state, bgInfo);
      lastFileName = `qrcode.${MIME_EXT[result.mimetype] || 'png'}`;
      const attachment = new AttachmentBuilder(result.buffer, { name: lastFileName });
      lastEmbed = buildQrEmbed(state, message, bgInfo, lastFileName, true, blurIgnored);

      await processingMsg.edit({
        content: null,
        embeds: [lastEmbed],
        files: [attachment],
        attachments: [],
        components: [buildControls(state, Boolean(bgInfo), false)]
      });
    } catch (error) {
      console.error('[QRCODE ERROR]', error.message);
      return processingMsg.edit(`❌ Gagal membuat QR Code. Penyebab: \`${error.message}\``);
    }

    let isBusy = false;
    let isDeleted = false;

    const collector = processingMsg.createMessageComponentCollector({
      componentType: ComponentType.Button,
      time: COLLECTOR_TIMEOUT,
      max: 15
    });

    collector.on('collect', async (interaction) => {
      const isRequester = interaction.user.id === message.author.id;
      const isModerator = interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageMessages);

      if (interaction.customId === 'qr_delete') {
        if (!isRequester && !isModerator) {
          return interaction.reply({
            content: 'Hanya peminta atau moderator yang bisa menghapus pesan ini.',
            flags: MessageFlags.Ephemeral
          });
        }
        isDeleted = true;
        collector.stop('deleted');
        await interaction.message.delete().catch(() => {});
        return;
      }

      if (!isRequester) {
        return interaction.reply({
          content: 'Hanya pengguna yang meminta QR ini yang bisa mengubah pengaturannya.',
          flags: MessageFlags.Ephemeral
        });
      }

      if (isBusy) {
        return interaction.reply({
          content: '⏳ Masih memproses perubahan sebelumnya, tunggu sebentar.',
          flags: MessageFlags.Ephemeral
        });
      }

      const nextState = { ...state };
      if (interaction.customId === 'qr_blur_down') {
        nextState.blur = Math.max(MIN_BLUR, (state.blur ?? 0) - 2);
      } else if (interaction.customId === 'qr_blur_up') {
        nextState.blur = Math.min(MAX_BLUR, (state.blur ?? 0) + 2);
      } else if (interaction.customId === 'qr_tint') {
        nextState.colorLight = state.colorLight === 'FFFFFF80' ? originalLight : 'FFFFFF80';
      } else if (interaction.customId === 'qr_ecl') {
        nextState.ecl = getNextEcl(state.ecl);
      } else if (interaction.customId === 'qr_size_down') {
        nextState.width = stepWidth(state.width, -1);
      } else if (interaction.customId === 'qr_size_up') {
        nextState.width = stepWidth(state.width, 1);
      } else {
        return;
      }

      isBusy = true;
      try {
        await interaction.deferUpdate();
        const result = await fetchQrBuffer(nextState, bgInfo);
        state = nextState;

        lastFileName = `qrcode.${MIME_EXT[result.mimetype] || 'png'}`;
        const attachment = new AttachmentBuilder(result.buffer, { name: lastFileName });
        lastEmbed = buildQrEmbed(state, message, bgInfo, lastFileName, true, blurIgnored);

        await interaction.editReply({
          embeds: [lastEmbed],
          files: [attachment],
          attachments: [],
          components: [buildControls(state, Boolean(bgInfo), false)]
        });
      } catch (err) {
        console.error('[QRCODE INTERACTION ERROR]', err.message);
        await interaction.followUp({
          content: `❌ Gagal memperbarui QR: \`${err.message}\``,
          flags: MessageFlags.Ephemeral
        }).catch(() => {});
      } finally {
        isBusy = false;
      }
    });

    collector.on('end', async () => {
      if (isDeleted) return;
      try {
        const finalEmbed = lastEmbed
          ? EmbedBuilder.from(lastEmbed).setFooter({ text: `Diminta oleh ${message.author.username}` })
          : undefined;
        await processingMsg.edit({
          ...(finalEmbed ? { embeds: [finalEmbed] } : {}),
          components: [buildControls(state, Boolean(bgInfo), true)]
        });
      } catch {
        // Abaikan jika pesan sudah terhapus manual
      }
    });
  }
};